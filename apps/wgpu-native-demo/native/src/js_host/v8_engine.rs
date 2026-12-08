use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Once;
use std::time::Instant;

use crate::gltf_loader::{load_glb_from_bytes, load_glb_from_path};
use crate::js_host::{
    commit_frame_slices, HostMetricsInput, JsEngine, StepMetrics, MINIMAL_GLOBALS_POLYFILL,
};
use crate::protocol::{SharedFrameState, UiPanelSnapshot};

static V8_INIT: Once = Once::new();

fn ensure_v8_initialized() {
    V8_INIT.call_once(|| {
        let platform = v8::new_default_platform(0, false).make_shared();
        v8::V8::initialize_platform(platform);
        v8::V8::initialize();
    });
}

struct V8HostSlot {
    shared: Rc<RefCell<SharedFrameState>>,
    start_time: Instant,
}

pub struct V8JsEngine {
    isolate: v8::OwnedIsolate,
    context: v8::Global<v8::Context>,
    shared: Rc<RefCell<SharedFrameState>>,
    start_time: Instant,
}

impl V8JsEngine {
    pub fn new(
        bundle_source: &str,
        shared: Rc<RefCell<SharedFrameState>>,
    ) -> Result<Self, String> {
        ensure_v8_initialized();
        let start_time = Instant::now();
        let mut isolate = v8::Isolate::new(v8::CreateParams::default());
        isolate.set_slot(V8HostSlot {
            shared: Rc::clone(&shared),
            start_time,
        });

        let global_context = {
            let handle_scope = &mut v8::HandleScope::new(&mut isolate);
            let context = v8::Context::new(handle_scope, Default::default());
            let scope = &mut v8::ContextScope::new(handle_scope, context);

            install_minimal_globals(scope)?;
            install_wgpu_host_bridge(scope)?;
            eval_script(scope, MINIMAL_GLOBALS_POLYFILL, "minimal-globals.js")?;
            eval_script(scope, bundle_source, "game-bundle.js")?;
            scope.perform_microtask_checkpoint();

            v8::Global::new(scope, context)
        };

        Ok(Self {
            isolate,
            context: global_context,
            shared,
            start_time,
        })
    }
}

impl JsEngine for V8JsEngine {
    fn engine_name(&self) -> &'static str {
        "V8"
    }

    fn shared(&self) -> &Rc<RefCell<SharedFrameState>> {
        &self.shared
    }

    fn boot(
        &mut self,
        width: u32,
        height: u32,
        entity_count: usize,
        load_on_start: bool,
    ) -> Result<(), String> {
        let handle_scope = &mut v8::HandleScope::new(&mut self.isolate);
        let context = v8::Local::new(handle_scope, &self.context);
        let scope = &mut v8::ContextScope::new(handle_scope, context);

        let app = get_native_app_object(scope)?;
        let boot_fn = get_method(scope, app, "boot")?;

        let opts = v8::Object::new(scope);
        set_u32_prop(scope, opts, "width", width);
        set_u32_prop(scope, opts, "height", height);
        set_u32_prop(scope, opts, "entityCount", entity_count as u32);
        set_bool_prop(scope, opts, "loadOnStart", load_on_start);

        let tc = &mut v8::TryCatch::new(scope);
        let res = boot_fn
            .call(tc, app.into(), &[opts.into()])
            .ok_or_else(|| format!("__gamekitsNativeApp.boot failed: {}", format_v8_exception(tc)))?;
        tc.perform_microtask_checkpoint();
        if let Ok(promise) = v8::Local::<v8::Promise>::try_from(res) {
            if promise.state() == v8::PromiseState::Rejected {
                let reason = promise.result(tc).to_rust_string_lossy(tc);
                return Err(format!("__gamekitsNativeApp.boot rejected: {reason}"));
            }
        }
        Ok(())
    }

    fn step(
        &mut self,
        delta_ms: f64,
        host_metrics: Option<HostMetricsInput>,
    ) -> Result<StepMetrics, String> {
        {
            let mut st = self.shared.borrow_mut();
            st.last_sync_ns = 0;
            st.submit_calls_this_step = 0;
        }
        let now_ms = self.start_time.elapsed().as_secs_f64() * 1000.0;
        let t0 = Instant::now();

        {
            let handle_scope = &mut v8::HandleScope::new(&mut self.isolate);
            let context = v8::Local::new(handle_scope, &self.context);
            let scope = &mut v8::ContextScope::new(handle_scope, context);

            let app = get_native_app_object(scope)?;
            let step_fn = get_method(scope, app, "step")?;
            let arg_dt = v8::Number::new(scope, delta_ms).into();
            let arg_now = v8::Number::new(scope, now_ms).into();

            if let Some(m) = host_metrics {
                let obj = v8::Object::new(scope);
                set_f64_prop(scope, obj, "fps", m.fps);
                set_f64_prop(scope, obj, "jsTickMs", m.js_tick_ms);
                set_f64_prop(scope, obj, "syncMs", m.sync_ms);
                set_f64_prop(scope, obj, "gpuMs", m.gpu_ms);
                set_f64_prop(scope, obj, "totalMs", m.total_ms);
                set_u32_prop(scope, obj, "drawCalls", m.draw_calls);
                set_f64_prop(scope, obj, "triangles", m.triangles as f64);
                call_method(
                    scope,
                    app,
                    step_fn,
                    &[arg_dt, arg_now, obj.into()],
                    "__gamekitsNativeApp.step",
                )?;
            } else {
                call_method(
                    scope,
                    app,
                    step_fn,
                    &[arg_dt, arg_now],
                    "__gamekitsNativeApp.step",
                )?;
            }
            scope.perform_microtask_checkpoint();
        }

        let total_step_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let st = self.shared.borrow();
        let sync_ms = (st.last_sync_ns as f64) / 1_000_000.0;
        let js_tick_ms = (total_step_ms - sync_ms).max(0.0);
        Ok(StepMetrics {
            js_tick_ms,
            sync_ms,
            entity_count: st.instance_count,
            submit_calls: st.submit_calls_this_step,
        })
    }

    fn resize(&mut self, width: u32, height: u32) -> Result<(), String> {
        let handle_scope = &mut v8::HandleScope::new(&mut self.isolate);
        let context = v8::Local::new(handle_scope, &self.context);
        let scope = &mut v8::ContextScope::new(handle_scope, context);

        let app = get_native_app_object(scope)?;
        let resize_fn = get_method(scope, app, "resize")?;
        let w = v8::Integer::new_from_unsigned(scope, width).into();
        let h = v8::Integer::new_from_unsigned(scope, height).into();
        call_method(scope, app, resize_fn, &[w, h], "__gamekitsNativeApp.resize")?;
        scope.perform_microtask_checkpoint();
        Ok(())
    }

    fn dispatch_ui_action(&mut self, action_json: &str) -> Result<(), String> {
        let handle_scope = &mut v8::HandleScope::new(&mut self.isolate);
        let context = v8::Local::new(handle_scope, &self.context);
        let scope = &mut v8::ContextScope::new(handle_scope, context);

        let app = get_native_app_object(scope)?;
        let dispatch_fn = get_method(scope, app, "dispatchUiAction")?;
        let arg = v8_str(scope, action_json).into();
        call_method(
            scope,
            app,
            dispatch_fn,
            &[arg],
            "__gamekitsNativeApp.dispatchUiAction",
        )?;
        scope.perform_microtask_checkpoint();
        Ok(())
    }

    fn get_demo_state_json(&mut self) -> Result<String, String> {
        let handle_scope = &mut v8::HandleScope::new(&mut self.isolate);
        let context = v8::Local::new(handle_scope, &self.context);
        let scope = &mut v8::ContextScope::new(handle_scope, context);

        let app = get_native_app_object(scope)?;
        let state_fn = get_method(scope, app, "getDemoStateJson")?;
        let tc = &mut v8::TryCatch::new(scope);
        let val = state_fn.call(tc, app.into(), &[]).ok_or_else(|| {
            format!(
                "__gamekitsNativeApp.getDemoStateJson failed: {}",
                format_v8_exception(tc)
            )
        })?;
        Ok(val.to_rust_string_lossy(tc))
    }

    fn dispose(&mut self) {
        let handle_scope = &mut v8::HandleScope::new(&mut self.isolate);
        let context = v8::Local::new(handle_scope, &self.context);
        let scope = &mut v8::ContextScope::new(handle_scope, context);
        if let Ok(app) = get_native_app_object(scope) {
            if let Ok(dispose_fn) = get_method(scope, app, "dispose") {
                let _ = call_method(scope, app, dispose_fn, &[], "__gamekitsNativeApp.dispose");
                scope.perform_microtask_checkpoint();
            }
        }
    }
}

// --- V8 Helpers ---

fn v8_str<'s>(scope: &mut v8::HandleScope<'s>, s: &str) -> v8::Local<'s, v8::String> {
    v8::String::new(scope, s).expect("v8 string alloc")
}

fn set_prop<'s>(
    scope: &mut v8::HandleScope<'s>,
    obj: v8::Local<'s, v8::Object>,
    name: &str,
    val: v8::Local<'s, v8::Value>,
) {
    let key = v8_str(scope, name);
    obj.set(scope, key.into(), val);
}

fn set_str_prop<'s>(
    scope: &mut v8::HandleScope<'s>,
    obj: v8::Local<'s, v8::Object>,
    name: &str,
    val: &str,
) {
    let v = v8_str(scope, val);
    set_prop(scope, obj, name, v.into());
}

fn set_u32_prop<'s>(
    scope: &mut v8::HandleScope<'s>,
    obj: v8::Local<'s, v8::Object>,
    name: &str,
    val: u32,
) {
    let v = v8::Integer::new_from_unsigned(scope, val);
    set_prop(scope, obj, name, v.into());
}

fn set_f64_prop<'s>(
    scope: &mut v8::HandleScope<'s>,
    obj: v8::Local<'s, v8::Object>,
    name: &str,
    val: f64,
) {
    let v = v8::Number::new(scope, val);
    set_prop(scope, obj, name, v.into());
}

fn set_bool_prop<'s>(
    scope: &mut v8::HandleScope<'s>,
    obj: v8::Local<'s, v8::Object>,
    name: &str,
    val: bool,
) {
    let v = v8::Boolean::new(scope, val);
    set_prop(scope, obj, name, v.into());
}

fn set_fn_prop<'s>(
    scope: &mut v8::HandleScope<'s>,
    obj: v8::Local<'s, v8::Object>,
    name: &str,
    cb: impl v8::MapFnTo<v8::FunctionCallback>,
) -> Result<(), String> {
    let func = v8::Function::new(scope, cb)
        .ok_or_else(|| format!("Failed to create V8 function '{name}'"))?;
    set_prop(scope, obj, name, func.into());
    Ok(())
}

fn format_v8_exception(scope: &mut v8::TryCatch<'_, v8::HandleScope<'_>>) -> String {
    let exc_str = scope
        .exception()
        .map(|e| e.to_rust_string_lossy(scope))
        .unwrap_or_else(|| "Unknown V8 exception".to_string());
    if let Some(stack) = scope.stack_trace() {
        format!("{exc_str}\n{}", stack.to_rust_string_lossy(scope))
    } else {
        exc_str
    }
}

fn eval_script(
    scope: &mut v8::ContextScope<'_, v8::HandleScope<'_>>,
    source: &str,
    filename: &str,
) -> Result<(), String> {
    let tc = &mut v8::TryCatch::new(scope);
    let code = v8_str(tc, source);
    let script = v8::Script::compile(tc, code, None)
        .ok_or_else(|| format!("V8 compile error in {filename}: {}", format_v8_exception(tc)))?;
    script
        .run(tc)
        .ok_or_else(|| format!("V8 runtime error in {filename}: {}", format_v8_exception(tc)))?;
    Ok(())
}

fn get_native_app_object<'s>(
    scope: &mut v8::HandleScope<'s>,
) -> Result<v8::Local<'s, v8::Object>, String> {
    let global = scope.get_current_context().global(scope);
    let key = v8_str(scope, "__gamekitsNativeApp");
    let val = global
        .get(scope, key.into())
        .ok_or_else(|| "Missing globalThis.__gamekitsNativeApp".to_string())?;
    v8::Local::<v8::Object>::try_from(val)
        .map_err(|_| "globalThis.__gamekitsNativeApp is not an object".to_string())
}

fn get_method<'s>(
    scope: &mut v8::HandleScope<'s>,
    obj: v8::Local<'s, v8::Object>,
    name: &str,
) -> Result<v8::Local<'s, v8::Function>, String> {
    let key = v8_str(scope, name);
    let val = obj
        .get(scope, key.into())
        .ok_or_else(|| format!("Missing method '{name}'"))?;
    v8::Local::<v8::Function>::try_from(val)
        .map_err(|_| format!("Property '{name}' is not a function"))
}

fn call_method<'s>(
    scope: &mut v8::HandleScope<'s>,
    recv: v8::Local<'s, v8::Object>,
    func: v8::Local<'s, v8::Function>,
    args: &[v8::Local<'s, v8::Value>],
    label: &str,
) -> Result<(), String> {
    let tc = &mut v8::TryCatch::new(scope);
    if func.call(tc, recv.into(), args).is_none() {
        return Err(format!("{label} failed: {}", format_v8_exception(tc)));
    }
    Ok(())
}

/// Zero-element-copy raw byte view of any V8 TypedArray / ArrayBufferView.
unsafe fn typed_array_bytes<'s>(
    scope: &mut v8::HandleScope<'s>,
    val: v8::Local<'s, v8::Value>,
) -> Option<(v8::SharedRef<v8::BackingStore>, usize, usize)> {
    let view = v8::Local::<v8::ArrayBufferView>::try_from(val).ok()?;
    let byte_offset = view.byte_offset();
    let byte_len = view.byte_length();
    let buf = view.buffer(scope)?;
    let store = buf.get_backing_store();
    if byte_offset + byte_len > store.byte_length() {
        return None;
    }
    Some((store, byte_offset, byte_len))
}

unsafe fn backing_store_slice<'a>(
    info: &'a Option<(v8::SharedRef<v8::BackingStore>, usize, usize)>,
) -> Option<&'a [u8]> {
    let (store, offset, len) = info.as_ref()?;
    if *len == 0 {
        return Some(&[]);
    }
    let ptr = store.data()?.as_ptr().cast::<u8>().add(*offset);
    Some(std::slice::from_raw_parts(ptr, *len))
}

// --- Native Callbacks ---

fn install_minimal_globals(scope: &mut v8::HandleScope<'_>) -> Result<(), String> {
    let global = scope.get_current_context().global(scope);

    let console = v8::Object::new(scope);
    set_fn_prop(scope, console, "log", cb_console_log)?;
    set_fn_prop(scope, console, "info", cb_console_log)?;
    set_fn_prop(scope, console, "warn", cb_console_warn)?;
    set_fn_prop(scope, console, "error", cb_console_error)?;
    set_prop(scope, global, "console", console.into());

    let perf = v8::Object::new(scope);
    set_fn_prop(scope, perf, "now", cb_perf_now)?;
    set_prop(scope, global, "performance", perf.into());

    Ok(())
}

fn cb_console_log(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let mut parts = Vec::with_capacity(args.length() as usize);
    for i in 0..args.length() {
        parts.push(args.get(i).to_rust_string_lossy(scope));
    }
    println!("[js/v8] {}", parts.join(" "));
}

fn cb_console_warn(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let mut parts = Vec::with_capacity(args.length() as usize);
    for i in 0..args.length() {
        parts.push(args.get(i).to_rust_string_lossy(scope));
    }
    eprintln!("[js/v8:warn] {}", parts.join(" "));
}

fn cb_console_error(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let mut parts = Vec::with_capacity(args.length() as usize);
    for i in 0..args.length() {
        parts.push(args.get(i).to_rust_string_lossy(scope));
    }
    eprintln!("[js/v8:error] {}", parts.join(" "));
}

fn cb_perf_now(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let elapsed_ms = scope
        .get_slot::<V8HostSlot>()
        .map(|slot| slot.start_time.elapsed().as_secs_f64() * 1000.0)
        .unwrap_or(0.0);
    rv.set(v8::Number::new(scope, elapsed_ms).into());
}

fn install_wgpu_host_bridge(scope: &mut v8::HandleScope<'_>) -> Result<(), String> {
    let global = scope.get_current_context().global(scope);
    let bridge = v8::Object::new(scope);

    set_fn_prop(scope, bridge, "init", cb_bridge_init)?;
    set_fn_prop(scope, bridge, "resize", cb_bridge_resize)?;
    set_fn_prop(scope, bridge, "submitFrame", cb_bridge_submit_frame)?;
    set_fn_prop(scope, bridge, "submitAnimationPoses", cb_bridge_submit_animation_poses)?;
    set_fn_prop(scope, bridge, "loadMesh", cb_bridge_load_mesh)?;
    set_fn_prop(scope, bridge, "loadMeshBytes", cb_bridge_load_mesh_bytes)?;
    set_fn_prop(scope, bridge, "unloadMesh", cb_bridge_unload_mesh)?;
    set_fn_prop(scope, bridge, "getHostInfo", cb_bridge_get_host_info)?;
    set_fn_prop(scope, bridge, "submitUiSnapshot", cb_bridge_submit_ui_snapshot)?;
    set_fn_prop(scope, bridge, "pollUiActions", cb_bridge_poll_ui_actions)?;
    set_fn_prop(scope, bridge, "setMaterialPreset", cb_bridge_set_material_preset)?;
    set_fn_prop(scope, bridge, "setTitle", cb_bridge_set_title)?;
    set_fn_prop(scope, bridge, "pollInputEvents", cb_bridge_poll_input_events)?;
    set_fn_prop(scope, bridge, "audioCommand", cb_bridge_audio_command)?;
    set_fn_prop(scope, bridge, "pollAudioEvents", cb_bridge_poll_audio_events)?;
    set_fn_prop(scope, bridge, "getAudioStats", cb_bridge_get_audio_stats)?;
    set_fn_prop(scope, bridge, "saveList", cb_bridge_save_list)?;
    set_fn_prop(scope, bridge, "saveRead", cb_bridge_save_read)?;
    set_fn_prop(scope, bridge, "saveWrite", cb_bridge_save_write)?;
    set_fn_prop(scope, bridge, "saveDelete", cb_bridge_save_delete)?;
    set_fn_prop(scope, bridge, "dispose", cb_bridge_dispose)?;
    set_prop(scope, global, "__gamekitsWgpuHost", bridge.into());
    Ok(())
}

fn cb_bridge_init(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let mut width = 1280u32;
    let mut height = 720u32;
    let mut clear_color = [0.035f64, 0.052, 0.088, 1.0];

    if let Ok(cfg) = v8::Local::<v8::Object>::try_from(args.get(0)) {
        let w_key = v8_str(scope, "width");
        if let Some(v) = cfg.get(scope, w_key.into()) {
            if let Some(n) = v.uint32_value(scope) {
                width = n;
            }
        }
        let h_key = v8_str(scope, "height");
        if let Some(v) = cfg.get(scope, h_key.into()) {
            if let Some(n) = v.uint32_value(scope) {
                height = n;
            }
        }
        let cc_key = v8_str(scope, "clearColor");
        if let Some(v) = cfg.get(scope, cc_key.into()) {
            if let Ok(arr) = v8::Local::<v8::Array>::try_from(v) {
                for (i, slot) in clear_color.iter_mut().enumerate() {
                    if let Some(elem) = arr.get_index(scope, i as u32) {
                        if let Some(num) = elem.number_value(scope) {
                            *slot = num;
                        }
                    }
                }
            }
        }
    }

    let backend = {
        let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
        let mut st = shared.borrow_mut();
        st.width = width;
        st.height = height;
        st.clear_color = clear_color;
        st.backend_name.clone()
    };

    let surface = v8::Object::new(scope);
    set_str_prop(scope, surface, "kind", "wgpu-surface");
    set_u32_prop(scope, surface, "surfaceId", 1);
    set_str_prop(scope, surface, "backend", &backend);
    set_u32_prop(scope, surface, "width", width);
    set_u32_prop(scope, surface, "height", height);
    rv.set(surface.into());
}

fn cb_bridge_resize(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let width = args.get(0).uint32_value(scope).unwrap_or(1280);
    let height = args.get(1).uint32_value(scope).unwrap_or(720);
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let mut st = shared.borrow_mut();
    st.width = width;
    st.height = height;
}
fn cb_bridge_submit_frame<'s>(
    scope: &mut v8::HandleScope<'s>,
    args: v8::FunctionCallbackArguments<'s>,
    _rv: v8::ReturnValue<'_>,
) {
    let sync_start = Instant::now();
    // SAFETY: V8 Isolate is single-threaded and no JS runs during this synchronous callback.
    let cam_info = unsafe { typed_array_bytes(scope, args.get(0)) };
    let inst_info = unsafe { typed_array_bytes(scope, args.get(1)) };
    let instance_count = args.get(2).uint32_value(scope).unwrap_or(0) as usize;
    let batch_info = if args.length() >= 4 {
        unsafe { typed_array_bytes(scope, args.get(3)) }
    } else {
        None
    };
    let batch_count = if args.length() >= 5 {
        args.get(4).uint32_value(scope).unwrap_or(0) as usize
    } else {
        0
    };

    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let mut st = shared.borrow_mut();
    let cam_bytes = unsafe { backing_store_slice(&cam_info) };
    let inst_bytes = unsafe { backing_store_slice(&inst_info) };
    let b_bytes = unsafe { backing_store_slice(&batch_info) };

    commit_frame_slices(
        &mut st,
        cam_bytes,
        inst_bytes,
        instance_count,
        b_bytes,
        batch_count,
        sync_start,
    );
}

fn cb_bridge_load_mesh(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let asset_id = args.get(0).to_rust_string_lossy(scope);
    let source_path = args.get(1).to_rust_string_lossy(scope);
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);

    let (mesh_id, assets_dir) = {
        let mut st = shared.borrow_mut();
        (st.alloc_mesh_id(), st.assets_dir.clone())
    };

    match load_glb_from_path(mesh_id, &asset_id, &assets_dir, &source_path) {
        Ok(loaded) => {
            let v_count = loaded.vertices.len() as u32;
            let i_count = loaded.indices.len() as u32;
            let has_tex = loaded.base_color_rgba.is_some();
            let joint_count = loaded
                .skin
                .as_ref()
                .map(|s| s.joint_names.len() as u32)
                .unwrap_or(0);
            let clip_names: Vec<String> = loaded.animations.iter().map(|c| c.name.clone()).collect();
            shared.borrow_mut().pending_mesh_uploads.push(loaded);

            let out = v8::Object::new(scope);
            set_u32_prop(scope, out, "meshId", mesh_id);
            set_u32_prop(scope, out, "vertexCount", v_count);
            set_u32_prop(scope, out, "indexCount", i_count);
            set_bool_prop(scope, out, "hasTexture", has_tex);
            set_u32_prop(scope, out, "jointCount", joint_count);
            let clips_arr = v8::Array::new(scope, clip_names.len() as i32);
            for (idx, name) in clip_names.iter().enumerate() {
                let s = v8_str(scope, name);
                clips_arr.set_index(scope, idx as u32, s.into());
            }
            set_prop(scope, out, "clipNames", clips_arr.into());
            rv.set(out.into());
        }
        Err(msg) => {
            let err_str = v8_str(scope, &msg);
            let exc = v8::Exception::error(scope, err_str);
            scope.throw_exception(exc);
        }
    }
}

fn cb_bridge_load_mesh_bytes<'s>(
    scope: &mut v8::HandleScope<'s>,
    args: v8::FunctionCallbackArguments<'s>,
    mut rv: v8::ReturnValue<'_>,
) {
    let asset_id = args.get(0).to_rust_string_lossy(scope);
    let bytes_info = unsafe { typed_array_bytes(scope, args.get(1)) };
    let raw = unsafe { backing_store_slice(&bytes_info) }.unwrap_or(&[]);
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let mesh_id = shared.borrow_mut().alloc_mesh_id();

    match load_glb_from_bytes(mesh_id, &asset_id, raw) {
        Ok(loaded) => {
            let v_count = loaded.vertices.len() as u32;
            let i_count = loaded.indices.len() as u32;
            let has_tex = loaded.base_color_rgba.is_some();
            let joint_count = loaded
                .skin
                .as_ref()
                .map(|s| s.joint_names.len() as u32)
                .unwrap_or(0);
            let clip_names: Vec<String> = loaded.animations.iter().map(|c| c.name.clone()).collect();
            shared.borrow_mut().pending_mesh_uploads.push(loaded);

            let out = v8::Object::new(scope);
            set_u32_prop(scope, out, "meshId", mesh_id);
            set_u32_prop(scope, out, "vertexCount", v_count);
            set_u32_prop(scope, out, "indexCount", i_count);
            set_bool_prop(scope, out, "hasTexture", has_tex);
            set_u32_prop(scope, out, "jointCount", joint_count);
            let clips_arr = v8::Array::new(scope, clip_names.len() as i32);
            for (idx, name) in clip_names.iter().enumerate() {
                let s = v8_str(scope, name);
                clips_arr.set_index(scope, idx as u32, s.into());
            }
            set_prop(scope, out, "clipNames", clips_arr.into());
            rv.set(out.into());
        }
        Err(msg) => {
            let err_str = v8_str(scope, &msg);
            let exc = v8::Exception::error(scope, err_str);
            scope.throw_exception(exc);
        }
    }
}

fn cb_bridge_unload_mesh(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let mesh_id = args.get(0).uint32_value(scope).unwrap_or(0);
    if mesh_id > 0 {
        let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
        shared.borrow_mut().pending_mesh_unloads.push(mesh_id);
    }
}

fn cb_bridge_get_host_info(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let st = shared.borrow();
    let out = v8::Object::new(scope);
    set_str_prop(scope, out, "jsEngine", &st.engine_name);
    set_str_prop(scope, out, "gpuBackend", &st.backend_name);
    set_str_prop(
        scope,
        out,
        "assetsDir",
        &st.assets_dir.to_string_lossy(),
    );
    let audio_stats = st.audio.stats();
    set_str_prop(scope, out, "audioMode", &audio_stats.mode);
    set_str_prop(
        scope,
        out,
        "saveDir",
        &st.save_store.root_dir().to_string_lossy(),
    );
    rv.set(out.into());
}

fn cb_bridge_submit_ui_snapshot(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let json = args.get(0).to_rust_string_lossy(scope);
    if let Ok(parsed) = serde_json::from_str::<UiPanelSnapshot>(&json) {
        let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
        shared.borrow_mut().ui_snapshot = Some(parsed);
    }
}

fn cb_bridge_poll_ui_actions(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let actions: Vec<String> = {
        let mut st = shared.borrow_mut();
        if st.pending_ui_actions.is_empty() {
            rv.set(v8::Array::new(scope, 0).into());
            return;
        }
        std::mem::take(&mut st.pending_ui_actions)
    };
    let arr = v8::Array::new(scope, actions.len() as i32);
    for (idx, raw) in actions.into_iter().enumerate() {
        let s = v8_str(scope, &raw);
        if let Some(parsed) = v8::json::parse(scope, s) {
            arr.set_index(scope, idx as u32, parsed);
        }
    }
    rv.set(arr.into());
}

fn cb_bridge_set_material_preset(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let preset = args.get(0).to_rust_string_lossy(scope);
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let mut st = shared.borrow_mut();
    st.material_preset = preset;
    st.frame_dirty = true;
}

fn cb_bridge_set_title(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let title = args.get(0).to_rust_string_lossy(scope);
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    shared.borrow_mut().pending_title = Some(title);
}

fn cb_bridge_poll_input_events(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let events = {
        let mut st = shared.borrow_mut();
        if st.pending_inputs.is_empty() {
            rv.set(v8::Array::new(scope, 0).into());
            return;
        }
        std::mem::take(&mut st.pending_inputs)
    };

    let arr = v8::Array::new(scope, events.len() as i32);
    for (idx, ev) in events.into_iter().enumerate() {
        let obj = v8::Object::new(scope);
        set_str_prop(scope, obj, "kind", ev.kind);
        if let Some(code) = ev.code {
            set_str_prop(scope, obj, "code", &code);
        }
        if let Some(button) = ev.button {
            set_u32_prop(scope, obj, "button", button);
        }
        if let Some(x) = ev.x {
            set_f64_prop(scope, obj, "x", x);
        }
        if let Some(y) = ev.y {
            set_f64_prop(scope, obj, "y", y);
        }
        if let Some(dx) = ev.dx {
            set_f64_prop(scope, obj, "dx", dx);
        }
        if let Some(dy) = ev.dy {
            set_f64_prop(scope, obj, "dy", dy);
        }
        if let Some(wheel_delta) = ev.wheel_delta {
            set_f64_prop(scope, obj, "wheelDelta", wheel_delta);
        }
        if ev.shift || ev.ctrl || ev.alt || ev.meta {
            let mods = v8::Object::new(scope);
            set_bool_prop(scope, mods, "shift", ev.shift);
            set_bool_prop(scope, mods, "ctrl", ev.ctrl);
            set_bool_prop(scope, mods, "alt", ev.alt);
            set_bool_prop(scope, mods, "meta", ev.meta);
            set_prop(scope, obj, "modifiers", mods.into());
        }
        set_f64_prop(scope, obj, "timestamp", ev.timestamp);
        arr.set_index(scope, idx as u32, obj.into());
    }
    rv.set(arr.into());
}

fn cb_bridge_dispose(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    shared.borrow_mut().disposed = true;
}

fn cb_bridge_submit_animation_poses(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    _rv: v8::ReturnValue<'_>,
) {
    let json = args.get(0).to_rust_string_lossy(scope);
    if let Ok(poses) = serde_json::from_str::<Vec<crate::animation::AnimationPoseCommand>>(&json) {
        let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
        let mut st = shared.borrow_mut();
        st.animation_poses = poses;
        st.skin_poses_dirty = true;
        st.frame_dirty = true;
    }
}

fn cb_bridge_audio_command(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let json = args.get(0).to_rust_string_lossy(scope);
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let ok = shared
        .borrow()
        .audio
        .handle_command_json(&json)
        .unwrap_or(false);
    rv.set(v8::Boolean::new(scope, ok).into());
}

fn cb_bridge_poll_audio_events(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let events = shared.borrow().audio.drain_events();
    let arr = v8::Array::new(scope, events.len() as i32);
    for (idx, ev) in events.into_iter().enumerate() {
        let obj = v8::Object::new(scope);
        set_str_prop(scope, obj, "type", &ev.event_type);
        set_str_prop(scope, obj, "instanceId", &ev.instance_id);
        set_str_prop(scope, obj, "reason", &ev.reason);
        arr.set_index(scope, idx as u32, obj.into());
    }
    rv.set(arr.into());
}

fn cb_bridge_get_audio_stats(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let stats = shared.borrow().audio.stats();
    let obj = v8::Object::new(scope);
    set_str_prop(scope, obj, "mode", &stats.mode);
    set_bool_prop(scope, obj, "unlocked", stats.unlocked);
    set_bool_prop(scope, obj, "suspended", stats.suspended);
    set_u32_prop(scope, obj, "activeVoices", stats.active_voices as u32);
    set_f64_prop(scope, obj, "eventsStarted", stats.events_started as f64);
    set_f64_prop(scope, obj, "sfxStarted", stats.sfx_started as f64);
    set_f64_prop(scope, obj, "musicStarted", stats.music_started as f64);
    set_f64_prop(scope, obj, "completedEvents", stats.completed_events as f64);
    set_f64_prop(scope, obj, "peakLevel", stats.peak_level as f64);
    rv.set(obj.into());
}

fn cb_bridge_save_list(
    scope: &mut v8::HandleScope<'_>,
    _args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let res = shared.borrow().save_store.list();
    match res {
        Ok(entries) => {
            let arr = v8::Array::new(scope, entries.len() as i32);
            for (idx, entry) in entries.into_iter().enumerate() {
                let obj = v8::Object::new(scope);
                set_str_prop(scope, obj, "slotId", &entry.slot_id);
                set_str_prop(scope, obj, "metadataJson", &entry.metadata_json);
                set_u32_prop(scope, obj, "bytes", entry.bytes as u32);
                arr.set_index(scope, idx as u32, obj.into());
            }
            rv.set(arr.into());
        }
        Err(msg) => {
            let err_str = v8_str(scope, &msg);
            let exc = v8::Exception::error(scope, err_str);
            scope.throw_exception(exc);
        }
    }
}

fn cb_bridge_save_read(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let slot_id = args.get(0).to_rust_string_lossy(scope);
    let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
    let res = shared.borrow().save_store.read(&slot_id);
    match res {
        Ok(Some(bytes)) => {
            let len = bytes.len();
            let store = v8::ArrayBuffer::new_backing_store_from_vec(bytes).make_shared();
            let ab = v8::ArrayBuffer::with_backing_store(scope, &store);
            if let Some(u8_arr) = v8::Uint8Array::new(scope, ab, 0, len) {
                rv.set(u8_arr.into());
            } else {
                rv.set(v8::null(scope).into());
            }
        }
        Ok(None) => {
            rv.set(v8::null(scope).into());
        }
        Err(msg) => {
            let err_str = v8_str(scope, &msg);
            let exc = v8::Exception::error(scope, err_str);
            scope.throw_exception(exc);
        }
    }
}

fn cb_bridge_save_write<'s>(
    scope: &mut v8::HandleScope<'s>,
    args: v8::FunctionCallbackArguments<'s>,
    _rv: v8::ReturnValue<'_>,
) {
    let slot_id = args.get(0).to_rust_string_lossy(scope);
    let bytes_info = unsafe { typed_array_bytes(scope, args.get(1)) };
    let raw = unsafe { backing_store_slice(&bytes_info) }.unwrap_or(&[]);
    let metadata_json = args.get(2).to_rust_string_lossy(scope);
    let res = {
        let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
        let st = shared.borrow();
        st.save_store.write(&slot_id, raw, &metadata_json)
    };
    if let Err(msg) = res {
        let err_str = v8_str(scope, &msg);
        let exc = v8::Exception::error(scope, err_str);
        scope.throw_exception(exc);
    }
}

fn cb_bridge_save_delete(
    scope: &mut v8::HandleScope<'_>,
    args: v8::FunctionCallbackArguments<'_>,
    mut rv: v8::ReturnValue<'_>,
) {
    let slot_id = args.get(0).to_rust_string_lossy(scope);
    let res = {
        let shared = Rc::clone(&scope.get_slot::<V8HostSlot>().unwrap().shared);
        let st = shared.borrow();
        st.save_store.delete(&slot_id)
    };
    match res {
        Ok(deleted) => rv.set(v8::Boolean::new(scope, deleted).into()),
        Err(msg) => {
            let err_str = v8_str(scope, &msg);
            let exc = v8::Exception::error(scope, err_str);
            scope.throw_exception(exc);
        }
    }
}

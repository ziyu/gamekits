use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;

use rquickjs::{
    Array, CatchResultExt, CaughtError, Context, Ctx, Function, Object, Runtime, TypedArray, Value,
};

use crate::gltf_loader::{load_glb_from_bytes, load_glb_from_path};
use crate::js_host::{
    commit_frame_slices, HostMetricsInput, JsEngine, StepMetrics, MINIMAL_GLOBALS_POLYFILL,
};
use crate::protocol::{SharedFrameState, UiPanelSnapshot};

pub struct QuickJsEngine {
    _runtime: Runtime,
    context: Context,
    shared: Rc<RefCell<SharedFrameState>>,
    start_time: Instant,
}

impl QuickJsEngine {
    pub fn new(
        bundle_source: &str,
        shared: Rc<RefCell<SharedFrameState>>,
    ) -> Result<Self, String> {
        let runtime = Runtime::new().map_err(|e| format!("QuickJS Runtime::new failed: {e}"))?;
        // Generous GC / memory limit for up to 20k+ ECS entities.
        runtime.set_memory_limit(512 * 1024 * 1024);
        runtime.set_max_stack_size(8 * 1024 * 1024);

        let context =
            Context::full(&runtime).map_err(|e| format!("QuickJS Context::full failed: {e}"))?;
        let start_time = Instant::now();

        {
            let shared_init = Rc::clone(&shared);
            context.with(|ctx| -> Result<(), String> {
                install_minimal_globals(&ctx, start_time)?;
                install_wgpu_host_bridge(&ctx, shared_init)?;
                ctx.eval::<(), _>(bundle_source)
                    .catch(&ctx)
                    .map_err(|err| format!("Bundle evaluation failed: {}", format_js_error(err)))?;
                ctx.drain_jobs()
                    .map_err(|err| format!("Unhandled JS job error on init: {err:?}"))?;
                Ok(())
            })?;
        }

        Ok(Self {
            _runtime: runtime,
            context,
            shared,
            start_time,
        })
    }
}

impl JsEngine for QuickJsEngine {
    fn engine_name(&self) -> &'static str {
        "QuickJS-NG"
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
        self.context.with(|ctx| -> Result<(), String> {
            let globals = ctx.globals();
            let app: Object = globals
                .get("__gamekitsNativeApp")
                .map_err(|e| format!("Missing globalThis.__gamekitsNativeApp: {e}"))?;
            let boot_fn: Function = app
                .get("boot")
                .map_err(|e| format!("Missing __gamekitsNativeApp.boot: {e}"))?;
            let opts = Object::new(ctx.clone()).map_err(|e| e.to_string())?;
            opts.set("width", width).map_err(|e| e.to_string())?;
            opts.set("height", height).map_err(|e| e.to_string())?;
            opts.set("entityCount", entity_count as u32)
                .map_err(|e| e.to_string())?;
            opts.set("loadOnStart", load_on_start)
                .map_err(|e| e.to_string())?;
            let _: Value = boot_fn
                .call((opts,))
                .catch(&ctx)
                .map_err(|err| format!("__gamekitsNativeApp.boot failed: {}", format_js_error(err)))?;
            ctx.drain_jobs()
                .map_err(|err| format!("Unhandled JS job error on boot: {err:?}"))?;
            Ok(())
        })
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

        self.context.with(|ctx| -> Result<(), String> {
            let globals = ctx.globals();
            let app: Object = globals
                .get("__gamekitsNativeApp")
                .map_err(|e| format!("Missing __gamekitsNativeApp: {e}"))?;
            let step_fn: Function = app
                .get("step")
                .map_err(|e| format!("Missing __gamekitsNativeApp.step: {e}"))?;
            if let Some(m) = host_metrics {
                let metrics_obj = Object::new(ctx.clone()).map_err(|e| e.to_string())?;
                metrics_obj.set("fps", m.fps).map_err(|e| e.to_string())?;
                metrics_obj
                    .set("jsTickMs", m.js_tick_ms)
                    .map_err(|e| e.to_string())?;
                metrics_obj
                    .set("syncMs", m.sync_ms)
                    .map_err(|e| e.to_string())?;
                metrics_obj
                    .set("gpuMs", m.gpu_ms)
                    .map_err(|e| e.to_string())?;
                metrics_obj
                    .set("totalMs", m.total_ms)
                    .map_err(|e| e.to_string())?;
                metrics_obj
                    .set("drawCalls", m.draw_calls)
                    .map_err(|e| e.to_string())?;
                metrics_obj
                    .set("triangles", m.triangles as f64)
                    .map_err(|e| e.to_string())?;
                let _: Value = step_fn
                    .call((delta_ms, now_ms, metrics_obj))
                    .catch(&ctx)
                    .map_err(|err| {
                        format!("__gamekitsNativeApp.step failed: {}", format_js_error(err))
                    })?;
            } else {
                let _: Value = step_fn
                    .call((delta_ms, now_ms))
                    .catch(&ctx)
                    .map_err(|err| {
                        format!("__gamekitsNativeApp.step failed: {}", format_js_error(err))
                    })?;
            }
            ctx.drain_jobs()
                .map_err(|err| format!("Unhandled JS job error on step: {err:?}"))?;
            Ok(())
        })?;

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
        self.context.with(|ctx| -> Result<(), String> {
            let globals = ctx.globals();
            let app: Object = globals
                .get("__gamekitsNativeApp")
                .map_err(|e| format!("Missing __gamekitsNativeApp: {e}"))?;
            let resize_fn: Function = app
                .get("resize")
                .map_err(|e| format!("Missing __gamekitsNativeApp.resize: {e}"))?;
            let _: Value = resize_fn
                .call((width, height))
                .catch(&ctx)
                .map_err(|err| {
                    format!("__gamekitsNativeApp.resize failed: {}", format_js_error(err))
                })?;
            ctx.drain_jobs()
                .map_err(|err| format!("Unhandled JS job error on resize: {err:?}"))?;
            Ok(())
        })
    }

    fn dispatch_ui_action(&mut self, action_json: &str) -> Result<(), String> {
        self.context.with(|ctx| -> Result<(), String> {
            let globals = ctx.globals();
            let app: Object = globals
                .get("__gamekitsNativeApp")
                .map_err(|e| format!("Missing __gamekitsNativeApp: {e}"))?;
            let dispatch_fn: Function = app
                .get("dispatchUiAction")
                .map_err(|e| format!("Missing __gamekitsNativeApp.dispatchUiAction: {e}"))?;
            let _: Value = dispatch_fn
                .call((action_json.to_string(),))
                .catch(&ctx)
                .map_err(|err| {
                    format!(
                        "__gamekitsNativeApp.dispatchUiAction failed: {}",
                        format_js_error(err)
                    )
                })?;
            ctx.drain_jobs()
                .map_err(|err| format!("Unhandled JS job error on dispatchUiAction: {err:?}"))?;
            Ok(())
        })
    }

    fn get_demo_state_json(&mut self) -> Result<String, String> {
        self.context.with(|ctx| -> Result<String, String> {
            let globals = ctx.globals();
            let app: Object = globals
                .get("__gamekitsNativeApp")
                .map_err(|e| format!("Missing globalThis.__gamekitsNativeApp: {e}"))?;
            let state_fn: Function = app
                .get("getDemoStateJson")
                .map_err(|e| format!("Missing __gamekitsNativeApp.getDemoStateJson: {e}"))?;
            let res: String = state_fn
                .call(())
                .catch(&ctx)
                .map_err(|err| {
                    format!(
                        "__gamekitsNativeApp.getDemoStateJson failed: {}",
                        format_js_error(err)
                    )
                })?;
            Ok(res)
        })
    }

    fn dispose(&mut self) {
        let _ = self.context.with(|ctx| -> rquickjs::Result<()> {
            if let Ok(app) = ctx.globals().get::<_, Object>("__gamekitsNativeApp") {
                if let Ok(dispose_fn) = app.get::<_, Function>("dispose") {
                    let _: rquickjs::Result<Value> = dispose_fn.call(());
                    let _ = ctx.drain_jobs();
                }
            }
            Ok(())
        });
    }
}

fn format_js_error(err: CaughtError<'_>) -> String {
    match err {
        CaughtError::Exception(exc) => {
            let msg = exc.message().unwrap_or_else(|| "JS Exception".to_string());
            match exc.stack() {
                Some(stack) if !stack.is_empty() => format!("{msg}\n{stack}"),
                _ => msg,
            }
        }
        CaughtError::Value(v) => format!("JS thrown value: {v:?}"),
        CaughtError::Error(e) => e.to_string(),
    }
}

fn install_minimal_globals(ctx: &Ctx<'_>, start_time: Instant) -> Result<(), String> {
    let globals = ctx.globals();

    let console = Object::new(ctx.clone()).map_err(|e| e.to_string())?;
    let log_fn = Function::new(ctx.clone(), |msg: String| {
        println!("[js/qjs] {msg}");
    })
    .map_err(|e| e.to_string())?;
    let warn_fn = Function::new(ctx.clone(), |msg: String| {
        eprintln!("[js/qjs:warn] {msg}");
    })
    .map_err(|e| e.to_string())?;
    let err_fn = Function::new(ctx.clone(), |msg: String| {
        eprintln!("[js/qjs:error] {msg}");
    })
    .map_err(|e| e.to_string())?;
    console.set("log", log_fn).map_err(|e| e.to_string())?;
    console.set("info", err_fn.clone()).map_err(|e| e.to_string())?;
    console.set("warn", warn_fn).map_err(|e| e.to_string())?;
    console.set("error", err_fn).map_err(|e| e.to_string())?;
    globals.set("console", console).map_err(|e| e.to_string())?;

    let perf = Object::new(ctx.clone()).map_err(|e| e.to_string())?;
    let now_fn = Function::new(ctx.clone(), move || -> f64 {
        start_time.elapsed().as_secs_f64() * 1000.0
    })
    .map_err(|e| e.to_string())?;
    perf.set("now", now_fn).map_err(|e| e.to_string())?;
    globals.set("performance", perf).map_err(|e| e.to_string())?;

    ctx.eval::<(), _>(MINIMAL_GLOBALS_POLYFILL)
        .map_err(|e| format!("minimal globals polyfill failed: {e}"))?;
    Ok(())
}

fn install_wgpu_host_bridge(
    ctx: &Ctx<'_>,
    shared: Rc<RefCell<SharedFrameState>>,
) -> Result<(), String> {
    let bridge = Object::new(ctx.clone()).map_err(|e| e.to_string())?;

    // init(config) -> WgpuSurfaceHandle
    {
        let st_ref = Rc::clone(&shared);
        let init_fn = Function::new(
            ctx.clone(),
            wrap_ctx_obj(move |ctx, config| {
                let width: u32 = config.get("width").unwrap_or(1280);
                let height: u32 = config.get("height").unwrap_or(720);
                let mut clear_color = [0.035f64, 0.052, 0.088, 1.0];
                if let Ok(arr) = config.get::<_, Array>("clearColor") {
                    for (i, slot) in clear_color.iter_mut().enumerate() {
                        if let Ok(v) = arr.get::<f64>(i) {
                            *slot = v;
                        }
                    }
                }
                let backend = {
                    let mut st = st_ref.borrow_mut();
                    st.width = width;
                    st.height = height;
                    st.clear_color = clear_color;
                    st.backend_name.clone()
                };

                let surface = Object::new(ctx)?;
                surface.set("kind", "wgpu-surface")?;
                surface.set("surfaceId", 1u32)?;
                surface.set("backend", backend)?;
                surface.set("width", width)?;
                surface.set("height", height)?;
                Ok(surface)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge.set("init", init_fn).map_err(|e| e.to_string())?;
    }

    // resize(width, height)
    {
        let st_ref = Rc::clone(&shared);
        let resize_fn = Function::new(ctx.clone(), move |width: u32, height: u32| {
            let mut st = st_ref.borrow_mut();
            st.width = width;
            st.height = height;
        })
        .map_err(|e| e.to_string())?;
        bridge.set("resize", resize_fn).map_err(|e| e.to_string())?;
    }

    // submitFrame(cameraData, instanceData, instanceCount, batchData?, batchCount?)
    {
        let st_ref = Rc::clone(&shared);
        let submit_fn = Function::new(
            ctx.clone(),
            move |camera_arr: TypedArray<'_, f32>,
                  instance_arr: TypedArray<'_, f32>,
                  instance_count: u32,
                  batch_arr: Option<TypedArray<'_, u32>>,
                  batch_count: Option<u32>| {
                let sync_start = Instant::now();
                let mut st = st_ref.borrow_mut();
                // SAFETY: QuickJS is single-threaded and no JS executes during this host call.
                let cam_bytes = unsafe { camera_arr.as_bytes() };
                let inst_bytes = unsafe { instance_arr.as_bytes() };
                let b_bytes = batch_arr.as_ref().and_then(|arr| unsafe { arr.as_bytes() });
                commit_frame_slices(
                    &mut st,
                    cam_bytes,
                    inst_bytes,
                    instance_count as usize,
                    b_bytes,
                    batch_count.unwrap_or(0) as usize,
                    sync_start,
                );
            },
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("submitFrame", submit_fn)
            .map_err(|e| e.to_string())?;
    }

    // loadMesh(assetId, sourcePath) -> WgpuMeshRegistration
    {
        let st_ref = Rc::clone(&shared);
        let load_fn = Function::new(
            ctx.clone(),
            wrap_ctx_2s_obj(move |ctx, asset_id, source_path| {
                let (mesh_id, assets_dir) = {
                    let mut st = st_ref.borrow_mut();
                    (st.alloc_mesh_id(), st.assets_dir.clone())
                };
                let loaded = load_glb_from_path(mesh_id, &asset_id, &assets_dir, &source_path)
                    .map_err(|msg| rquickjs::Exception::throw_message(&ctx, &msg))?;
                let v_count = loaded.vertices.len() as u32;
                let i_count = loaded.indices.len() as u32;
                let has_tex = loaded.base_color_rgba.is_some();
                let joint_count = loaded
                    .skin
                    .as_ref()
                    .map(|s| s.joint_names.len() as u32)
                    .unwrap_or(0);
                let clip_names: Vec<String> =
                    loaded.animations.iter().map(|c| c.name.clone()).collect();
                st_ref.borrow_mut().pending_mesh_uploads.push(loaded);

                let out = Object::new(ctx.clone())?;
                out.set("meshId", mesh_id)?;
                out.set("vertexCount", v_count)?;
                out.set("indexCount", i_count)?;
                out.set("hasTexture", has_tex)?;
                out.set("jointCount", joint_count)?;
                let clips_arr = Array::new(ctx)?;
                for (idx, name) in clip_names.iter().enumerate() {
                    clips_arr.set(idx, name.as_str())?;
                }
                out.set("clipNames", clips_arr)?;
                Ok(out)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge.set("loadMesh", load_fn).map_err(|e| e.to_string())?;
    }

    // loadMeshBytes(assetId, bytes: Uint8Array) -> WgpuMeshRegistration
    {
        let st_ref = Rc::clone(&shared);
        let load_bytes_fn = Function::new(
            ctx.clone(),
            wrap_ctx_sb_obj(move |ctx, asset_id, bytes_arr| {
                let mesh_id = st_ref.borrow_mut().alloc_mesh_id();
                let raw = unsafe { bytes_arr.as_bytes() }.unwrap_or(&[]);
                let loaded = load_glb_from_bytes(mesh_id, &asset_id, raw)
                    .map_err(|msg| rquickjs::Exception::throw_message(&ctx, &msg))?;
                let v_count = loaded.vertices.len() as u32;
                let i_count = loaded.indices.len() as u32;
                let has_tex = loaded.base_color_rgba.is_some();
                let joint_count = loaded
                    .skin
                    .as_ref()
                    .map(|s| s.joint_names.len() as u32)
                    .unwrap_or(0);
                let clip_names: Vec<String> =
                    loaded.animations.iter().map(|c| c.name.clone()).collect();
                st_ref.borrow_mut().pending_mesh_uploads.push(loaded);

                let out = Object::new(ctx.clone())?;
                out.set("meshId", mesh_id)?;
                out.set("vertexCount", v_count)?;
                out.set("indexCount", i_count)?;
                out.set("hasTexture", has_tex)?;
                out.set("jointCount", joint_count)?;
                let clips_arr = Array::new(ctx)?;
                for (idx, name) in clip_names.iter().enumerate() {
                    clips_arr.set(idx, name.as_str())?;
                }
                out.set("clipNames", clips_arr)?;
                Ok(out)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("loadMeshBytes", load_bytes_fn)
            .map_err(|e| e.to_string())?;
    }

    // unloadMesh(meshId)
    {
        let st_ref = Rc::clone(&shared);
        let unload_fn = Function::new(ctx.clone(), move |mesh_id: u32| {
            st_ref.borrow_mut().pending_mesh_unloads.push(mesh_id);
        })
        .map_err(|e| e.to_string())?;
        bridge
            .set("unloadMesh", unload_fn)
            .map_err(|e| e.to_string())?;
    }

    // getHostInfo() -> { jsEngine, gpuBackend, assetsDir }
    {
        let st_ref = Rc::clone(&shared);
        let info_fn = Function::new(
            ctx.clone(),
            wrap_ctx_0_obj(move |ctx| {
                let st = st_ref.borrow();
                let audio_stats = st.audio.stats();
                let obj = Object::new(ctx)?;
                obj.set("jsEngine", st.engine_name.as_str())?;
                obj.set("gpuBackend", st.backend_name.as_str())?;
                obj.set("assetsDir", st.assets_dir.to_string_lossy().to_string())?;
                obj.set("audioMode", audio_stats.mode.as_str())?;
                obj.set(
                    "saveDir",
                    st.save_store.root_dir().to_string_lossy().to_string(),
                )?;
                Ok(obj)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("getHostInfo", info_fn)
            .map_err(|e| e.to_string())?;
    }

    // submitUiSnapshot(snapshotJson)
    {
        let st_ref = Rc::clone(&shared);
        let ui_fn = Function::new(ctx.clone(), move |snapshot_json: String| {
            if let Ok(parsed) = serde_json::from_str::<UiPanelSnapshot>(&snapshot_json) {
                st_ref.borrow_mut().ui_snapshot = Some(parsed);
            }
        })
        .map_err(|e| e.to_string())?;
        bridge
            .set("submitUiSnapshot", ui_fn)
            .map_err(|e| e.to_string())?;
    }

    // pollUiActions() -> WgpuUiAction[]
    {
        let st_ref = Rc::clone(&shared);
        let poll_ui_fn = Function::new(
            ctx.clone(),
            wrap_ctx_arr(move |ctx| {
                let actions: Vec<String> = {
                    let mut st = st_ref.borrow_mut();
                    if st.pending_ui_actions.is_empty() {
                        return Array::new(ctx);
                    }
                    std::mem::take(&mut st.pending_ui_actions)
                };
                let arr = Array::new(ctx.clone())?;
                for (i, raw) in actions.into_iter().enumerate() {
                    if let Ok(val) = ctx.json_parse(raw) {
                        arr.set(i, val)?;
                    }
                }
                Ok(arr)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("pollUiActions", poll_ui_fn)
            .map_err(|e| e.to_string())?;
    }

    // setMaterialPreset(preset)
    {
        let st_ref = Rc::clone(&shared);
        let preset_fn = Function::new(ctx.clone(), move |preset: String| {
            let mut st = st_ref.borrow_mut();
            st.material_preset = preset;
            st.frame_dirty = true;
        })
        .map_err(|e| e.to_string())?;
        bridge
            .set("setMaterialPreset", preset_fn)
            .map_err(|e| e.to_string())?;
    }

    // setTitle(title)
    {
        let st_ref = Rc::clone(&shared);
        let title_fn = Function::new(ctx.clone(), move |title: String| {
            st_ref.borrow_mut().pending_title = Some(title);
        })
        .map_err(|e| e.to_string())?;
        bridge.set("setTitle", title_fn).map_err(|e| e.to_string())?;
    }

    // pollInputEvents() -> WgpuNativeInputEvent[]
    {
        let st_ref = Rc::clone(&shared);
        let poll_fn = Function::new(
            ctx.clone(),
            wrap_ctx_arr(move |ctx| {
                let events: Vec<_> = {
                    let mut st = st_ref.borrow_mut();
                    if st.pending_inputs.is_empty() {
                        return Array::new(ctx);
                    }
                    std::mem::take(&mut st.pending_inputs)
                };

                let arr = Array::new(ctx.clone())?;
                for (idx, ev) in events.into_iter().enumerate() {
                    let obj = Object::new(ctx.clone())?;
                    obj.set("kind", ev.kind)?;
                    if let Some(code) = ev.code {
                        obj.set("code", code)?;
                    }
                    if let Some(button) = ev.button {
                        obj.set("button", button)?;
                    }
                    if let Some(x) = ev.x {
                        obj.set("x", x)?;
                    }
                    if let Some(y) = ev.y {
                        obj.set("y", y)?;
                    }
                    if let Some(dx) = ev.dx {
                        obj.set("dx", dx)?;
                    }
                    if let Some(dy) = ev.dy {
                        obj.set("dy", dy)?;
                    }
                    if let Some(wheel_delta) = ev.wheel_delta {
                        obj.set("wheelDelta", wheel_delta)?;
                    }
                    if ev.shift || ev.ctrl || ev.alt || ev.meta {
                        let mods = Object::new(ctx.clone())?;
                        mods.set("shift", ev.shift)?;
                        mods.set("ctrl", ev.ctrl)?;
                        mods.set("alt", ev.alt)?;
                        mods.set("meta", ev.meta)?;
                        obj.set("modifiers", mods)?;
                    }
                    obj.set("timestamp", ev.timestamp)?;
                    arr.set(idx, obj)?;
                }
                Ok(arr)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("pollInputEvents", poll_fn)
            .map_err(|e| e.to_string())?;
    }

    // submitAnimationPoses(posesJson)
    {
        let st_ref = Rc::clone(&shared);
        let anim_fn = Function::new(ctx.clone(), move |poses_json: String| {
            if let Ok(poses) =
                serde_json::from_str::<Vec<crate::animation::AnimationPoseCommand>>(&poses_json)
            {
                let mut st = st_ref.borrow_mut();
                st.animation_poses = poses;
                st.skin_poses_dirty = true;
                st.frame_dirty = true;
            }
        })
        .map_err(|e| e.to_string())?;
        bridge
            .set("submitAnimationPoses", anim_fn)
            .map_err(|e| e.to_string())?;
    }

    // audioCommand(commandJson) -> boolean
    {
        let st_ref = Rc::clone(&shared);
        let audio_cmd_fn = Function::new(ctx.clone(), move |command_json: String| -> bool {
            st_ref
                .borrow()
                .audio
                .handle_command_json(&command_json)
                .unwrap_or(false)
        })
        .map_err(|e| e.to_string())?;
        bridge
            .set("audioCommand", audio_cmd_fn)
            .map_err(|e| e.to_string())?;
    }

    // pollAudioEvents() -> AudioBackendEvent[]
    {
        let st_ref = Rc::clone(&shared);
        let poll_audio_fn = Function::new(
            ctx.clone(),
            wrap_ctx_arr(move |ctx| {
                let events = st_ref.borrow().audio.drain_events();
                let arr = Array::new(ctx.clone())?;
                for (idx, ev) in events.into_iter().enumerate() {
                    let obj = Object::new(ctx.clone())?;
                    obj.set("type", ev.event_type)?;
                    obj.set("instanceId", ev.instance_id)?;
                    obj.set("reason", ev.reason)?;
                    arr.set(idx, obj)?;
                }
                Ok(arr)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("pollAudioEvents", poll_audio_fn)
            .map_err(|e| e.to_string())?;
    }

    // getAudioStats() -> AudioTelemetryStats
    {
        let st_ref = Rc::clone(&shared);
        let stats_fn = Function::new(
            ctx.clone(),
            wrap_ctx_0_obj(move |ctx| {
                let stats = st_ref.borrow().audio.stats();
                let obj = Object::new(ctx)?;
                obj.set("mode", stats.mode)?;
                obj.set("unlocked", stats.unlocked)?;
                obj.set("suspended", stats.suspended)?;
                obj.set("activeVoices", stats.active_voices as u32)?;
                obj.set("eventsStarted", stats.events_started as f64)?;
                obj.set("sfxStarted", stats.sfx_started as f64)?;
                obj.set("musicStarted", stats.music_started as f64)?;
                obj.set("completedEvents", stats.completed_events as f64)?;
                obj.set("peakLevel", stats.peak_level as f64)?;
                Ok(obj)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("getAudioStats", stats_fn)
            .map_err(|e| e.to_string())?;
    }

    // saveList() -> Array<{ slotId, metadataJson, bytes }>
    {
        let st_ref = Rc::clone(&shared);
        let list_fn = Function::new(
            ctx.clone(),
            wrap_ctx_arr(move |ctx| {
                let entries = st_ref
                    .borrow()
                    .save_store
                    .list()
                    .map_err(|msg| rquickjs::Exception::throw_message(&ctx, &msg))?;
                let arr = Array::new(ctx.clone())?;
                for (idx, entry) in entries.into_iter().enumerate() {
                    let obj = Object::new(ctx.clone())?;
                    obj.set("slotId", entry.slot_id)?;
                    obj.set("metadataJson", entry.metadata_json)?;
                    obj.set("bytes", entry.bytes as u32)?;
                    arr.set(idx, obj)?;
                }
                Ok(arr)
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge.set("saveList", list_fn).map_err(|e| e.to_string())?;
    }

    // saveRead(slotId) -> Uint8Array | null
    {
        let st_ref = Rc::clone(&shared);
        let read_fn = Function::new(
            ctx.clone(),
            wrap_ctx_s_val(move |ctx, slot_id| {
                let data = st_ref
                    .borrow()
                    .save_store
                    .read(&slot_id)
                    .map_err(|msg| rquickjs::Exception::throw_message(&ctx, &msg))?;
                match data {
                    Some(bytes) => {
                        let arr = TypedArray::<u8>::new(ctx, bytes)?;
                        Ok(arr.into_value())
                    }
                    None => Ok(Value::new_null(ctx)),
                }
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge.set("saveRead", read_fn).map_err(|e| e.to_string())?;
    }

    // saveWrite(slotId, bytes, metadataJson)
    {
        let st_ref = Rc::clone(&shared);
        let write_fn = Function::new(
            ctx.clone(),
            wrap_ctx_sbs_unit(move |ctx, slot_id, bytes_arr, metadata_json| {
                let raw = unsafe { bytes_arr.as_bytes() }.unwrap_or(&[]);
                st_ref
                    .borrow()
                    .save_store
                    .write(&slot_id, raw, &metadata_json)
                    .map_err(|msg| rquickjs::Exception::throw_message(&ctx, &msg))?;
                Ok(())
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("saveWrite", write_fn)
            .map_err(|e| e.to_string())?;
    }

    // saveDelete(slotId) -> boolean
    {
        let st_ref = Rc::clone(&shared);
        let delete_fn = Function::new(
            ctx.clone(),
            wrap_ctx_s_bool(move |ctx, slot_id| {
                st_ref
                    .borrow()
                    .save_store
                    .delete(&slot_id)
                    .map_err(|msg| rquickjs::Exception::throw_message(&ctx, &msg))
            }),
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("saveDelete", delete_fn)
            .map_err(|e| e.to_string())?;
    }

    // dispose()
    {
        let st_ref = Rc::clone(&shared);
        let dispose_fn = Function::new(ctx.clone(), move || {
            st_ref.borrow_mut().disposed = true;
        })
        .map_err(|e| e.to_string())?;
        bridge
            .set("dispose", dispose_fn)
            .map_err(|e| e.to_string())?;
    }

    ctx.globals()
        .set("__gamekitsWgpuHost", bridge)
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn wrap_ctx_obj<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>, Object<'js>) -> rquickjs::Result<Object<'js>> + 'static,
{
    f
}

fn wrap_ctx_0_obj<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>) -> rquickjs::Result<Object<'js>> + 'static,
{
    f
}

fn wrap_ctx_2s_obj<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>, String, String) -> rquickjs::Result<Object<'js>> + 'static,
{
    f
}

fn wrap_ctx_sb_obj<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>, String, TypedArray<'js, u8>) -> rquickjs::Result<Object<'js>> + 'static,
{
    f
}

fn wrap_ctx_arr<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>) -> rquickjs::Result<Array<'js>> + 'static,
{
    f
}

fn wrap_ctx_s_val<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>, String) -> rquickjs::Result<Value<'js>> + 'static,
{
    f
}

fn wrap_ctx_sbs_unit<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>, String, TypedArray<'js, u8>, String) -> rquickjs::Result<()> + 'static,
{
    f
}

fn wrap_ctx_s_bool<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>, String) -> rquickjs::Result<bool> + 'static,
{
    f
}

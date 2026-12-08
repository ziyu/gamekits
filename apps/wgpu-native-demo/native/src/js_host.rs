use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;

use rquickjs::{
    Array, CatchResultExt, CaughtError, Context, Ctx, Function, Object, Runtime, TypedArray, Value,
};

use crate::protocol::{
    SharedFrameState, CAMERA_STRIDE, INSTANCE_BYTE_SIZE,
};

pub struct JsHost {
    _runtime: Runtime,
    context: Context,
    pub shared: Rc<RefCell<SharedFrameState>>,
    start_time: Instant,
}

pub struct StepMetrics {
    pub js_tick_ms: f64,
    pub sync_ms: f64,
    pub entity_count: usize,
    pub submit_calls: u32,
}

impl JsHost {
    pub fn new(
        bundle_source: &str,
        backend_name: String,
        width: u32,
        height: u32,
    ) -> Result<Self, String> {
        let runtime = Runtime::new().map_err(|e| format!("QuickJS Runtime::new failed: {e}"))?;
        // Generous GC / memory limit for up to 10k+ ECS entities.
        runtime.set_memory_limit(256 * 1024 * 1024);
        runtime.set_max_stack_size(4 * 1024 * 1024);

        let context =
            Context::full(&runtime).map_err(|e| format!("QuickJS Context::full failed: {e}"))?;
        let shared = Rc::new(RefCell::new(SharedFrameState::new(
            backend_name,
            width,
            height,
        )));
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

    pub fn boot(&self, width: u32, height: u32, entity_count: usize) -> Result<(), String> {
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
            let _: Value = boot_fn
                .call((opts,))
                .catch(&ctx)
                .map_err(|err| format!("__gamekitsNativeApp.boot failed: {}", format_js_error(err)))?;
            ctx.drain_jobs()
                .map_err(|err| format!("Unhandled JS job error on boot: {err:?}"))?;
            Ok(())
        })?;
        Ok(())
    }

    pub fn step(&self, delta_ms: f64) -> Result<StepMetrics, String> {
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
            let _: Value = step_fn
                .call((delta_ms, now_ms))
                .catch(&ctx)
                .map_err(|err| format!("__gamekitsNativeApp.step failed: {}", format_js_error(err)))?;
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

    pub fn resize(&self, width: u32, height: u32) -> Result<(), String> {
        self.context.with(|ctx| -> Result<(), String> {
            let globals = ctx.globals();
            if let Ok(app) = globals.get::<_, Object>("__gamekitsNativeApp") {
                if let Ok(resize_fn) = app.get::<_, Function>("resize") {
                    let _: Value = resize_fn
                        .call((width, height))
                        .catch(&ctx)
                        .map_err(|err| format!("resize failed: {}", format_js_error(err)))?;
                    ctx.drain_jobs()
                        .map_err(|err| format!("Unhandled JS job error on resize: {err:?}"))?;
                }
            }
            Ok(())
        })?;
        Ok(())
    }

    pub fn dispose(&self) {
        let _ = self.context.with(|ctx| {
            let globals = ctx.globals();
            if let Ok(app) = globals.get::<_, Object>("__gamekitsNativeApp") {
                if let Ok(dispose_fn) = app.get::<_, Function>("dispose") {
                    let _: Result<Value, _> = dispose_fn.call(());
                }
            }
            let _ = ctx.drain_jobs();
        });
    }

    pub fn now_ms(&self) -> f64 {
        self.start_time.elapsed().as_secs_f64() * 1000.0
    }
}

fn wrap_ctx_obj<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>, Object<'js>) -> rquickjs::Result<Object<'js>> + 'static,
{
    f
}

fn wrap_ctx_arr<F>(f: F) -> F
where
    F: for<'js> Fn(Ctx<'js>) -> rquickjs::Result<Array<'js>> + 'static,
{
    f
}

fn format_js_error(err: CaughtError<'_>) -> String {
    match err {
        CaughtError::Error(e) => e.to_string(),
        CaughtError::Exception(ex) => {
            let msg = ex.message().unwrap_or_default();
            let stack = ex.stack().unwrap_or_default();
            if stack.is_empty() {
                msg
            } else {
                format!("{msg}\n{stack}")
            }
        }
        CaughtError::Value(val) => format!("{val:?}"),
    }
}

fn install_minimal_globals(ctx: &Ctx<'_>, start_time: Instant) -> Result<(), String> {
    let globals = ctx.globals();

    // console.{log, warn, error}
    let console = Object::new(ctx.clone()).map_err(|e| e.to_string())?;
    let make_log = |prefix: &'static str| -> Result<Function<'_>, String> {
        Function::new(
            ctx.clone(),
            move |args: rquickjs::function::Rest<Value<'_>>| {
                let mut parts = Vec::with_capacity(args.0.len());
                for val in args.0 {
                    if let Some(s) = val.as_string() {
                        parts.push(s.to_string().unwrap_or_else(|_| "<str>".to_string()));
                    } else if let Some(n) = val.as_number() {
                        parts.push(format!("{n}"));
                    } else if let Some(b) = val.as_bool() {
                        parts.push(format!("{b}"));
                    } else if val.is_null() {
                        parts.push("null".to_string());
                    } else if val.is_undefined() {
                        parts.push("undefined".to_string());
                    } else {
                        parts.push(format!("{val:?}"));
                    }
                }
                if prefix.is_empty() {
                    eprintln!("[js] {}", parts.join(" "));
                } else {
                    eprintln!("[js:{prefix}] {}", parts.join(" "));
                }
            },
        )
        .map_err(|e| e.to_string())
    };
    console
        .set("log", make_log("")?)
        .map_err(|e| e.to_string())?;
    console
        .set("warn", make_log("warn")?)
        .map_err(|e| e.to_string())?;
    console
        .set("error", make_log("error")?)
        .map_err(|e| e.to_string())?;
    globals.set("console", console).map_err(|e| e.to_string())?;

    // performance.now()
    let perf = Object::new(ctx.clone()).map_err(|e| e.to_string())?;
    let perf_now = Function::new(ctx.clone(), move || -> f64 {
        start_time.elapsed().as_secs_f64() * 1000.0
    })
    .map_err(|e| e.to_string())?;
    perf.set("now", perf_now).map_err(|e| e.to_string())?;
    globals
        .set("performance", perf)
        .map_err(|e| e.to_string())?;

    // Minimal Web/ES runtime shims required by @gamekits/* packages in bare QuickJS-NG.
    ctx.eval::<(), _>(
        r#"
        if (typeof globalThis.queueMicrotask !== "function") {
            globalThis.queueMicrotask = function(cb) { Promise.resolve().then(cb); };
        }
        if (typeof globalThis.TextEncoder !== "function") {
            globalThis.TextEncoder = class TextEncoder {
                encode(input = "") {
                    const str = String(input);
                    const bytes = [];
                    for (let i = 0; i < str.length; i++) {
                        let cp = str.codePointAt(i);
                        if (cp > 0xffff) i++;
                        if (cp < 0x80) bytes.push(cp);
                        else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
                        else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
                        else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
                    }
                    return new Uint8Array(bytes);
                }
            };
        }
        if (typeof globalThis.TextDecoder !== "function") {
            globalThis.TextDecoder = class TextDecoder {
                decode(input) {
                    if (!input) return "";
                    const bytes = input instanceof Uint8Array
                        ? input
                        : ArrayBuffer.isView(input)
                            ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
                            : new Uint8Array(input);
                    let out = "";
                    for (let i = 0; i < bytes.length; ) {
                        const b0 = bytes[i++];
                        if (b0 < 0x80) out += String.fromCharCode(b0);
                        else if (b0 < 0xe0) out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
                        else if (b0 < 0xf0) out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
                        else {
                            const cp = ((b0 & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
                            out += String.fromCodePoint(cp);
                        }
                    }
                    return out;
                }
            };
        }
        if (typeof globalThis.structuredClone !== "function") {
            globalThis.structuredClone = function structuredClone(value, seen = new WeakMap()) {
                if (value === null || typeof value !== "object") return value;
                if (seen.has(value)) return seen.get(value);
                if (value instanceof Date) return new Date(value.getTime());
                if (value instanceof RegExp) return new RegExp(value.source, value.flags);
                if (value instanceof ArrayBuffer) return value.slice(0);
                if (ArrayBuffer.isView(value)) {
                    const Ctor = value.constructor;
                    return new Ctor(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
                }
                if (value instanceof Map) {
                    const m = new Map();
                    seen.set(value, m);
                    for (const [k, v] of value.entries()) m.set(structuredClone(k, seen), structuredClone(v, seen));
                    return m;
                }
                if (value instanceof Set) {
                    const s = new Set();
                    seen.set(value, s);
                    for (const v of value.values()) s.add(structuredClone(v, seen));
                    return s;
                }
                if (Array.isArray(value)) {
                    const arr = [];
                    seen.set(value, arr);
                    for (let i = 0; i < value.length; i++) arr[i] = structuredClone(value[i], seen);
                    return arr;
                }
                const obj = {};
                seen.set(value, obj);
                for (const key of Object.keys(value)) obj[key] = structuredClone(value[key], seen);
                return obj;
            };
        }
        "#,
    )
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
        let init_fn = Function::new(ctx.clone(), wrap_ctx_obj(move |ctx, config| {
            let width: u32 = config.get("width").unwrap_or(1280);
            let height: u32 = config.get("height").unwrap_or(720);
            let mut clear_color = [0.05f64, 0.07, 0.11, 1.0];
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
        }))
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

    // submitFrame(cameraData: Float32Array, instanceData: Float32Array, instanceCount: number)
    {
        let st_ref = Rc::clone(&shared);
        let submit_fn = Function::new(
            ctx.clone(),
            move |camera_arr: TypedArray<'_, f32>,
                  instance_arr: TypedArray<'_, f32>,
                  instance_count: u32| {
                let sync_start = Instant::now();
                let mut st = st_ref.borrow_mut();

                // SAFETY: QuickJS execution is single-threaded and no JS runs while
                // borrowing these TypedArray backing slices inside this synchronous host call.
                if let Some(cam_bytes) = unsafe { camera_arr.as_bytes() } {
                    let needed = CAMERA_STRIDE * std::mem::size_of::<f32>();
                    if cam_bytes.len() >= needed {
                        let floats: &[f32] = bytemuck::cast_slice(&cam_bytes[..needed]);
                        st.camera_floats.copy_from_slice(floats);
                    }
                }

                let count = instance_count as usize;
                let byte_len = count * INSTANCE_BYTE_SIZE;
                st.instance_bytes.clear();
                if byte_len > 0 {
                    if let Some(inst_bytes) = unsafe { instance_arr.as_bytes() } {
                        let copy_len = byte_len.min(inst_bytes.len());
                        st.instance_bytes.extend_from_slice(&inst_bytes[..copy_len]);
                        st.instance_count = copy_len / INSTANCE_BYTE_SIZE;
                    } else {
                        st.instance_count = 0;
                    }
                } else {
                    st.instance_count = 0;
                }

                st.frame_dirty = true;
                st.submit_calls_this_step += 1;
                st.last_sync_ns += sync_start.elapsed().as_nanos() as u64;
            },
        )
        .map_err(|e| e.to_string())?;
        bridge
            .set("submitFrame", submit_fn)
            .map_err(|e| e.to_string())?;
    }

    // setTitle(title)
    {
        let st_ref = Rc::clone(&shared);
        let title_fn = Function::new(ctx.clone(), move |title: String| {
            st_ref.borrow_mut().pending_title = Some(title);
        })
        .map_err(|e| e.to_string())?;
        bridge
            .set("setTitle", title_fn)
            .map_err(|e| e.to_string())?;
    }

    // pollInputEvents() -> WgpuNativeInputEvent[]
    {
        let st_ref = Rc::clone(&shared);
        let poll_fn = Function::new(ctx.clone(), wrap_ctx_arr(move |ctx| {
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
        }))
        .map_err(|e| e.to_string())?;
        bridge
            .set("pollInputEvents", poll_fn)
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

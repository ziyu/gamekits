use std::cell::RefCell;
use std::rc::Rc;
use std::time::Instant;
use crate::protocol::{
    MeshBatch, SharedFrameState, BATCH_STRIDE, BUILTIN_MESH_ID, CAMERA_STRIDE, INSTANCE_BYTE_SIZE,
};

#[cfg(feature = "quickjs-engine")]
pub mod quickjs;
#[cfg(feature = "v8-engine")]
pub mod v8_engine;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JsEngineKind {
    V8,
    QuickJs,
}

impl JsEngineKind {
    pub fn as_str(self) -> &'static str {
        match self {
            JsEngineKind::V8 => "v8",
            JsEngineKind::QuickJs => "quickjs",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            JsEngineKind::V8 => "V8",
            JsEngineKind::QuickJs => "QuickJS-NG",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "v8" => Ok(JsEngineKind::V8),
            "quickjs" | "quickjs-ng" | "qjs" => Ok(JsEngineKind::QuickJs),
            other => Err(format!(
                "Unknown --js-engine '{other}'. Expected 'v8' or 'quickjs'."
            )),
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct HostMetricsInput {
    pub fps: f64,
    pub js_tick_ms: f64,
    pub sync_ms: f64,
    pub gpu_ms: f64,
    pub total_ms: f64,
    pub draw_calls: u32,
    pub triangles: u64,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct StepMetrics {
    pub js_tick_ms: f64,
    pub sync_ms: f64,
    pub entity_count: usize,
    pub submit_calls: u32,
}

pub trait JsEngine {
    fn engine_name(&self) -> &'static str;
    fn shared(&self) -> &Rc<RefCell<SharedFrameState>>;
    fn boot(
        &mut self,
        width: u32,
        height: u32,
        entity_count: usize,
        load_on_start: bool,
    ) -> Result<(), String>;
    fn step(
        &mut self,
        delta_ms: f64,
        host_metrics: Option<HostMetricsInput>,
    ) -> Result<StepMetrics, String>;
    fn resize(&mut self, width: u32, height: u32) -> Result<(), String>;
    fn dispatch_ui_action(&mut self, action_json: &str) -> Result<(), String>;
    fn get_demo_state_json(&mut self) -> Result<String, String>;
    fn dispose(&mut self);
}

pub fn create_js_engine(
    kind: JsEngineKind,
    bundle_source: &str,
    shared: Rc<RefCell<SharedFrameState>>,
) -> Result<Box<dyn JsEngine>, String> {
    match kind {
        JsEngineKind::V8 => {
            #[cfg(feature = "v8-engine")]
            {
                let engine = v8_engine::V8JsEngine::new(bundle_source, shared)?;
                Ok(Box::new(engine))
            }
            #[cfg(not(feature = "v8-engine"))]
            {
                let _ = (bundle_source, shared);
                Err("Binary was compiled without 'v8-engine' feature".to_string())
            }
        }
        JsEngineKind::QuickJs => {
            #[cfg(feature = "quickjs-engine")]
            {
                let engine = quickjs::QuickJsEngine::new(bundle_source, shared)?;
                Ok(Box::new(engine))
            }
            #[cfg(not(feature = "quickjs-engine"))]
            {
                let _ = (bundle_source, shared);
                Err("Binary was compiled without 'quickjs-engine' feature".to_string())
            }
        }
    }
}
/// Shared zero-element-copy frame commit helper used by both QuickJS-NG and V8 bridges.
pub fn commit_frame_slices(
    st: &mut SharedFrameState,
    camera_bytes: Option<&[u8]>,
    instance_bytes: Option<&[u8]>,
    instance_count: usize,
    batch_bytes: Option<&[u8]>,
    batch_count: usize,
    sync_start: Instant,
) {
    if let Some(cam_bytes) = camera_bytes {
        let needed = CAMERA_STRIDE * std::mem::size_of::<f32>();
        if cam_bytes.len() >= needed {
            let floats: &[f32] = bytemuck::cast_slice(&cam_bytes[..needed]);
            st.camera_floats.copy_from_slice(floats);
        }
    }

    let byte_len = instance_count * INSTANCE_BYTE_SIZE;
    st.instance_bytes.clear();
    if byte_len > 0 {
        if let Some(inst_bytes) = instance_bytes {
            let copy_len = byte_len.min(inst_bytes.len());
            st.instance_bytes.extend_from_slice(&inst_bytes[..copy_len]);
            st.instance_count = copy_len / INSTANCE_BYTE_SIZE;
        } else {
            st.instance_count = 0;
        }
    } else {
        st.instance_count = 0;
    }

    st.mesh_batches.clear();
    if batch_count > 0 {
        if let Some(b_bytes) = batch_bytes {
            let needed = batch_count * BATCH_STRIDE * std::mem::size_of::<u32>();
            let avail = needed.min(b_bytes.len());
            let u32_count = avail / std::mem::size_of::<u32>();
            let triples = u32_count / BATCH_STRIDE;
            if triples > 0 {
                let words: &[u32] =
                    bytemuck::cast_slice(&b_bytes[..triples * BATCH_STRIDE * std::mem::size_of::<u32>()]);
                for i in 0..triples {
                    let off = i * BATCH_STRIDE;
                    let count = words[off + 2];
                    if count > 0 {
                        st.mesh_batches.push(MeshBatch {
                            mesh_id: words[off],
                            first_instance: words[off + 1],
                            instance_count: count,
                        });
                    }
                }
            }
        }
    }
    if st.mesh_batches.is_empty() && st.instance_count > 0 {
        st.mesh_batches.push(MeshBatch {
            mesh_id: BUILTIN_MESH_ID,
            first_instance: 0,
            instance_count: st.instance_count as u32,
        });
    }

    st.frame_dirty = true;
    st.submit_calls_this_step += 1;
    st.last_sync_ns += sync_start.elapsed().as_nanos() as u64;
}
/// Shared minimal Web/ES polyfills installed identically on QuickJS-NG and V8.
pub const MINIMAL_GLOBALS_POLYFILL: &str = r#"
if (typeof globalThis.AbortController !== "function") {
    class MinimalAbortSignal {
        constructor() {
            this.aborted = false;
            this.reason = undefined;
            this._listeners = new Set();
        }
        addEventListener(type, fn) {
            if (type === "abort" && typeof fn === "function") this._listeners.add(fn);
        }
        removeEventListener(type, fn) {
            if (type === "abort") this._listeners.delete(fn);
        }
        throwIfAborted() {
            if (this.aborted) {
                throw this.reason ?? new Error("Aborted");
            }
        }
        _abort(reason) {
            if (this.aborted) return;
            this.aborted = true;
            this.reason = reason ?? new Error("Aborted");
            for (const fn of Array.from(this._listeners)) {
                try { fn({ type: "abort", target: this }); } catch {}
            }
        }
    }
    globalThis.AbortSignal = MinimalAbortSignal;
    globalThis.AbortController = class AbortController {
        constructor() {
            this.signal = new MinimalAbortSignal();
        }
        abort(reason) {
            this.signal._abort(reason);
        }
    };
}
if (typeof globalThis.queueMicrotask !== "function") {
    globalThis.queueMicrotask = (fn) => Promise.resolve().then(fn);
}
if (typeof globalThis.setTimeout !== "function") {
    let __nextTimerId = 1;
    globalThis.setTimeout = (fn, _ms, ...args) => {
        const id = __nextTimerId++;
        Promise.resolve().then(() => fn(...args));
        return id;
    };
    globalThis.clearTimeout = () => {};
}
if (typeof globalThis.TextEncoder !== "function") {
    globalThis.TextEncoder = class TextEncoder {
        encode(str = "") {
            const bytes = [];
            for (let i = 0; i < str.length; i++) {
                let cp = str.codePointAt(i);
                if (cp > 0xffff) i++;
                if (cp <= 0x7f) bytes.push(cp);
                else if (cp <= 0x7ff) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
                else if (cp <= 0xffff) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
                else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
            }
            return new Uint8Array(bytes);
        }
    };
}
if (typeof globalThis.TextDecoder !== "function") {
    globalThis.TextDecoder = class TextDecoder {
        decode(buf) {
            if (!buf) return "";
            const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength || 0);
            let out = "";
            for (let i = 0; i < bytes.length; ) {
                const b0 = bytes[i++];
                if (b0 < 0x80) out += String.fromCharCode(b0);
                else if ((b0 & 0xe0) === 0xc0) out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
                else if ((b0 & 0xf0) === 0xe0) out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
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
try {
    "a".localeCompare("b");
} catch {
    String.prototype.localeCompare = function localeCompare(other) {
        const a = String(this);
        const b = String(other);
        return a < b ? -1 : a > b ? 1 : 0;
    };
}
"#;

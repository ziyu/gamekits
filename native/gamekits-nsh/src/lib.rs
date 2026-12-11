#![cfg(feature = "viewport-wgpu")]
use nsh_core::prelude::*;
use nsh_gpu::GpuRegistry;
use std::collections::HashMap;
use std::sync::{
    Arc, LazyLock, Mutex,
    atomic::{AtomicU32, AtomicU64, Ordering},
};

mod renderer;

// Each mount receives a unique mailbox. Only the complete latest pose crosses threads;
// no JS storage, window, surface, queue or per-frame event is retained by the plugin.
static NEXT: AtomicU32 = AtomicU32::new(1);
struct Slot {
    program: String,
    vertices: u32,
    pose: AtomicU64,
}
static VIEWS: LazyLock<Mutex<HashMap<u32, Arc<Slot>>>> = LazyLock::new(Default::default);

/// Mailboxes for the optional native triangle viewport.
#[module]
pub struct Frames;

#[module]
impl Frames {
    /// Binds one immutable draw program to a new viewport generation.
    pub fn open(program: String, vertices: u32) -> u32 {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        VIEWS.lock().unwrap().insert(
            id,
            Arc::new(Slot {
                program,
                vertices,
                pose: AtomicU64::new(0),
            }),
        );
        id
    }
    /// Replaces the complete latest pose without retaining JS storage.
    pub fn submit(id: u32, angle: f64, flags: u32) {
        if let Some(cell) = VIEWS.lock().unwrap().get(&id) {
            cell.pose.store(
                u64::from((angle as f32).to_bits()) | (u64::from(flags) << 32),
                Ordering::Relaxed,
            );
        }
    }
    /// Releases the session's mailbox; the surface owns its render-thread reference.
    pub fn close(id: u32) {
        let mut views = VIEWS.lock().unwrap();
        views.remove(&id);
        eprintln!("gamekits.viewport close id={id} live={}", views.len());
    }
}

#[native_module("gamekits-nsh")]
fn native(registry: &mut Registry) {
    registry
        .module::<Frames>()
        .gpu_renderer("gamekits.viewport", renderer::Viewport::default);
}

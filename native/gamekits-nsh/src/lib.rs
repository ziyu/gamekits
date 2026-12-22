use nsh_core::prelude::*;
#[cfg(feature = "navigation-detour")]
mod detour_projection;
#[cfg(any(feature = "viewport-shader", feature = "viewport-wgpu"))]
use nsh_gpu::GpuRegistry;
#[cfg(feature = "viewport-shader")]
use std::collections::HashMap;
#[cfg(feature = "viewport-shader")]
use std::sync::{
    Arc, LazyLock, Mutex,
    atomic::{AtomicU32, AtomicU64, Ordering},
};

#[cfg(any(feature = "physics-rapier2d", feature = "physics-rapier3d"))]
mod physics;
#[cfg(any(feature = "physics-rapier2d", feature = "physics-rapier3d"))]
use physics::RapierScene;
#[cfg(all(feature = "pcm-output", any(target_os = "macos", target_os = "linux", target_os = "ios")))]
mod pcm;
#[cfg(feature = "slot-files")]
mod slots;

#[cfg(any(feature = "viewport-shader", feature = "viewport-wgpu"))]
mod renderer;
#[cfg(feature = "viewport-wgpu")]
mod viewport_host;

// Each mount receives a unique mailbox. Only the complete latest pose crosses threads;
// no JS storage, window, surface, queue or per-frame event is retained by the plugin.
#[cfg(feature = "viewport-shader")]
static NEXT: AtomicU32 = AtomicU32::new(1);
#[cfg(feature = "viewport-shader")]
struct Slot {
    program: String,
    vertices: u32,
    pose: AtomicU64,
}
#[cfg(feature = "viewport-shader")]
static VIEWS: LazyLock<Mutex<HashMap<u32, Arc<Slot>>>> = LazyLock::new(Default::default);

#[cfg(feature = "viewport-shader")]
/// Mailboxes for the optional native triangle viewport.
#[module]
pub struct Frames;

#[cfg(feature = "viewport-shader")]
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
    #[cfg(all(feature = "pcm-output", any(target_os = "macos", target_os = "linux", target_os = "ios")))]
    registry.class::<pcm::PcmOutput>();
    #[cfg(feature = "slot-files")]
    registry.module::<slots::SlotFiles>();
    #[cfg(any(feature = "physics-rapier2d", feature = "physics-rapier3d"))]
    registry.class::<RapierScene>();
    #[cfg(feature = "navigation-detour")]
    registry.class::<detour_projection::DetourProjection>();
    #[cfg(feature = "viewport-shader")]
    registry.module::<Frames>().gpu_renderer("gamekits.viewport", renderer::Viewport::default);
    #[cfg(feature = "viewport-wgpu")]
    registry
        .module::<viewport_host::ViewportHost>()
        .gpu_renderer("gamekits.wgpu", renderer::WgpuStageRenderer::default);
}

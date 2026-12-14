use nsh_core::JsonValue;
use nsh_gpu::{GpuFrame, GpuRenderer};
use std::sync::Arc;
#[cfg(feature = "viewport-shader")]
use std::sync::atomic::Ordering;
#[cfg(feature = "viewport-shader")]
use viewport_wgpu::Pipeline;
#[cfg(feature = "viewport-wgpu")]
use viewport_wgpu::ViewportRenderer;

#[cfg(feature = "viewport-shader")]
#[derive(Default)]
pub struct Viewport {
    slot: Option<Arc<super::Slot>>,
    pipeline: Option<Pipeline>,
}
#[cfg(feature = "viewport-shader")]
impl Drop for Viewport {
    fn drop(&mut self) {
        eprintln!("gamekits.viewport renderer dropped");
    }
}
#[cfg(feature = "viewport-shader")]
impl GpuRenderer for Viewport {
    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        if name == "slot" {
            self.slot = value
                .and_then(JsonValue::as_u64)
                .and_then(|id| super::VIEWS.lock().unwrap().get(&(id as u32)).cloned());
            self.pipeline = None;
        }
    }
    fn animating(&self) -> bool {
        self.slot.is_some()
    }
    fn render(&mut self, f: &mut GpuFrame<'_>) {
        let Some(slot) = &self.slot else {
            return;
        };
        if self
            .pipeline
            .as_ref()
            .is_none_or(|p| p.format != f.format())
        {
            self.pipeline = Some(Pipeline::new(
                f.device(),
                f.queue(),
                f.format(),
                &slot.program,
            ));
            eprintln!(
                "gamekits.viewport format={:?} pixels={}x{} scale={}",
                f.format(),
                f.width(),
                f.height(),
                f.scale()
            );
        }
        let bits = slot.pose.load(Ordering::Relaxed);
        let uniforms = [
            f32::from_bits(bits as u32),
            f.height() as f32 / f.width().max(1) as f32,
            ((bits >> 32) & 1) as f32,
            ((bits >> 33) & 1) as f32,
        ];
        let view = f.target().clone();
        let queue = f.queue().clone();
        self.pipeline
            .as_ref()
            .unwrap()
            .draw(&queue, &view, f.encoder(), uniforms, slot.vertices);
    }
}

#[cfg(feature = "viewport-wgpu")]
#[derive(Default)]
pub struct WgpuStageRenderer {
    slot: Option<Arc<super::viewport_host::WgpuSlot>>,
    renderer: Option<ViewportRenderer>,
}

#[cfg(feature = "viewport-wgpu")]
impl Drop for WgpuStageRenderer {
    fn drop(&mut self) {
        eprintln!("gamekits.wgpu renderer dropped");
    }
}

#[cfg(feature = "viewport-wgpu")]
impl GpuRenderer for WgpuStageRenderer {
    fn set_prop(&mut self, name: &str, value: Option<&JsonValue>) {
        if name == "slot" {
            self.slot = value
                .and_then(JsonValue::as_u64)
                .and_then(|id| super::viewport_host::WGPU_SLOTS.lock().unwrap().get(&(id as u32)).cloned());
            self.renderer = None;
        }
    }

    fn animating(&self) -> bool {
        self.slot.is_some()
    }

    fn render(&mut self, f: &mut GpuFrame<'_>) {
        let Some(slot) = &self.slot else {
            return;
        };
        if self
            .renderer
            .as_ref()
            .is_none_or(|r| r.format != f.format())
        {
            self.renderer = Some(ViewportRenderer::new(
                f.device(),
                f.queue(),
                f.format(),
                f.width(),
                f.height(),
            ));
            eprintln!(
                "gamekits.wgpu format={:?} pixels={}x{} scale={}",
                f.format(),
                f.width(),
                f.height(),
                f.scale()
            );
        }

        let (resources, frame) = {
            let mut guard = slot.state.lock().unwrap();
            let resources = std::mem::take(&mut guard.pending_resources);
            let frame = guard.frame.clone();
            (resources, frame)
        };

        let device = f.device().clone();
        let queue = f.queue().clone();
        let view = f.target().clone();
        let width = f.width();
        let height = f.height();
        let renderer = self.renderer.as_mut().unwrap();
        for cmd in resources {
            renderer.apply_resource_command(&device, &queue, cmd);
        }
        let stats = renderer.render(&device, &queue, &view, f.encoder(), width, height, &frame);
        slot.state.lock().unwrap().stats = stats;
    }
}

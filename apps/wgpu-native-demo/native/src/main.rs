mod js_host;
mod protocol;
mod renderer;

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use serde_json::json;
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{ElementState, MouseButton, MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{KeyCode, ModifiersState, PhysicalKey};
use winit::window::{Window, WindowId};

use crate::js_host::JsHost;
use crate::protocol::NativeInputEvent;
use crate::renderer::WgpuRenderer;

struct CliOptions {
    bundle: PathBuf,
    headless: bool,
    frames: usize,
    entities: usize,
    width: u32,
    height: u32,
    screenshot_dir: Option<PathBuf>,
    screenshot_frames: Option<BTreeSet<usize>>,
}

fn parse_cli() -> Result<CliOptions, String> {
    let mut args = std::env::args().skip(1);
    let mut bundle: Option<PathBuf> = None;
    let mut headless = false;
    let mut frames = 90usize;
    let mut entities = 2000usize;
    let mut width = 1280u32;
    let mut height = 720u32;
    let mut screenshot_dir: Option<PathBuf> = None;
    let mut screenshot_frames: Option<BTreeSet<usize>> = None;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--bundle" => {
                bundle = Some(PathBuf::from(
                    args.next().ok_or("--bundle requires a path")?,
                ));
            }
            "--headless" => headless = true,
            "--frames" => {
                frames = args
                    .next()
                    .ok_or("--frames requires a number")?
                    .parse()
                    .map_err(|_| "invalid --frames value")?;
            }
            "--entities" => {
                entities = args
                    .next()
                    .ok_or("--entities requires a number")?
                    .parse()
                    .map_err(|_| "invalid --entities value")?;
            }
            "--width" => {
                width = args
                    .next()
                    .ok_or("--width requires a number")?
                    .parse()
                    .map_err(|_| "invalid --width value")?;
            }
            "--height" => {
                height = args
                    .next()
                    .ok_or("--height requires a number")?
                    .parse()
                    .map_err(|_| "invalid --height value")?;
            }
            "--screenshot-dir" => {
                screenshot_dir = Some(PathBuf::from(
                    args.next().ok_or("--screenshot-dir requires a path")?,
                ));
            }
            "--screenshot-frames" => {
                let raw = args
                    .next()
                    .ok_or("--screenshot-frames requires comma-separated indices")?;
                let mut set = BTreeSet::new();
                for part in raw.split(',') {
                    if !part.trim().is_empty() {
                        set.insert(
                            part.trim()
                                .parse::<usize>()
                                .map_err(|_| "invalid --screenshot-frames entry")?,
                        );
                    }
                }
                screenshot_frames = Some(set);
            }
            "--help" | "-h" => {
                println!(
                    "gamekits-wgpu-host\n\
                     Options:\n  \
                     --bundle <path>             Path to bundled JS app (default: auto-detected dist/game-bundle.js)\n  \
                     --headless                  Run real GPU offscreen benchmark & optional PNG capture\n  \
                     --frames <N>                Frames to run in headless mode (default: 90)\n  \
                     --entities <N>              Initial 3D entity count (default: 2000)\n  \
                     --width <W>                 Viewport width (default: 1280)\n  \
                     --height <H>                Viewport height (default: 720)\n  \
                     --screenshot-dir <dir>      Directory for PNG captures in headless mode\n  \
                     --screenshot-frames <a,b>   Zero-based frame indices to capture (default: 5,<frames-1>)"
                );
                std::process::exit(0);
            }
            other => return Err(format!("Unknown argument: {other}")),
        }
    }

    let resolved_bundle = bundle.unwrap_or_else(default_bundle_path);
    Ok(CliOptions {
        bundle: resolved_bundle,
        headless,
        frames: frames.max(1),
        entities: entities.max(1),
        width: width.max(64),
        height: height.max(64),
        screenshot_dir,
        screenshot_frames,
    })
}

fn default_bundle_path() -> PathBuf {
    let candidates = [
        PathBuf::from("apps/wgpu-native-demo/dist/game-bundle.js"),
        PathBuf::from("../dist/game-bundle.js"),
        PathBuf::from("dist/game-bundle.js"),
    ];
    for c in &candidates {
        if c.exists() {
            return c.clone();
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        // target/release/gamekits-wgpu-host -> ../../../dist/game-bundle.js
        if let Some(p) = exe
            .parent()
            .and_then(Path::parent)
            .and_then(Path::parent)
            .and_then(Path::parent)
        {
            let bundled = p.join("dist").join("game-bundle.js");
            if bundled.exists() {
                return bundled;
            }
        }
    }
    candidates[0].clone()
}

fn run_headless(opts: &CliOptions, bundle_source: &str) -> Result<(), String> {
    let mut renderer = WgpuRenderer::new_headless(opts.width, opts.height)?;
    let backend_name = format!("{:?} ({})", renderer.adapter_info.backend, renderer.adapter_info.name);
    let js_host = JsHost::new(bundle_source, backend_name.clone(), opts.width, opts.height)?;
    js_host.boot(opts.width, opts.height, opts.entities)?;

    let capture_frames: BTreeSet<usize> = opts.screenshot_frames.clone().unwrap_or_else(|| {
        let mut set = BTreeSet::new();
        if opts.frames > 6 {
            set.insert(5);
        } else {
            set.insert(0);
        }
        set.insert(opts.frames - 1);
        set
    });

    // Warm up 3 frames so Metal pipeline caches settle before benchmark stats.
    for _ in 0..3 {
        let _ = js_host.step(16.6667)?;
        let st = js_host.shared.borrow();
        let _ = renderer.render_headless_frame(&st, None)?;
    }

    let mut total_js_ms = 0.0f64;
    let mut total_sync_ms = 0.0f64;
    let mut total_gpu_ms = 0.0f64;
    let mut total_frame_ms = 0.0f64;
    let mut max_submit_calls = 0u32;
    let mut observed_instances = 0usize;
    let mut saved_screenshots: Vec<String> = Vec::new();

    for frame_idx in 0..opts.frames {
        let frame_start = Instant::now();
        let step_metrics = js_host.step(16.6667)?;

        let png_path = opts.screenshot_dir.as_ref().and_then(|dir| {
            if capture_frames.contains(&frame_idx) {
                Some(dir.join(format!("entities-{}-frame-{:03}.png", opts.entities, frame_idx)))
            } else {
                None
            }
        });

        let gpu_ms = {
            let st = js_host.shared.borrow();
            renderer.render_headless_frame(&st, png_path.as_deref())?
        };
        let total_ms = frame_start.elapsed().as_secs_f64() * 1000.0;

        if let Some(path) = png_path {
            saved_screenshots.push(path.display().to_string());
        }

        total_js_ms += step_metrics.js_tick_ms;
        total_sync_ms += step_metrics.sync_ms;
        total_gpu_ms += gpu_ms;
        total_frame_ms += total_ms;
        max_submit_calls = max_submit_calls.max(step_metrics.submit_calls);
        observed_instances = step_metrics.entity_count;
    }

    let frames_f = opts.frames as f64;
    let avg_js_ms = total_js_ms / frames_f;
    let avg_sync_ms = total_sync_ms / frames_f;
    let avg_gpu_ms = total_gpu_ms / frames_f;
    // Note: total_ms excludes PNG readback on non-screenshot frames; compute steady-state sum too.
    let avg_steady_total_ms = avg_js_ms + avg_sync_ms + avg_gpu_ms;
    let fps = if avg_steady_total_ms > 0.0 {
        1000.0 / avg_steady_total_ms
    } else {
        0.0
    };

    let report = json!({
        "mode": "headless",
        "backend": backend_name,
        "resolution": [opts.width, opts.height],
        "entityCount": opts.entities,
        "gpuInstanceCount": observed_instances,
        "frames": opts.frames,
        "maxSubmitCallsPerFrame": max_submit_calls,
        "avgJsTickMs": (avg_js_ms * 1000.0).round() / 1000.0,
        "avgSyncMs": (avg_sync_ms * 1000.0).round() / 1000.0,
        "avgGpuMs": (avg_gpu_ms * 1000.0).round() / 1000.0,
        "avgTotalMs": (avg_steady_total_ms * 1000.0).round() / 1000.0,
        "avgWallIncludingReadbackMs": ((total_frame_ms / frames_f) * 1000.0).round() / 1000.0,
        "fps": (fps * 10.0).round() / 10.0,
        "screenshots": saved_screenshots,
    });

    println!(
        "{}",
        serde_json::to_string_pretty(&report).unwrap_or_else(|_| report.to_string())
    );

    js_host.dispose();
    Ok(())
}

struct WindowApp {
    opts: CliOptions,
    bundle_source: String,
    window: Option<Arc<Window>>,
    renderer: Option<WgpuRenderer>,
    js_host: Option<JsHost>,
    last_frame: Instant,
    fps_window_start: Instant,
    fps_frames: u32,
    acc_js_ms: f64,
    acc_sync_ms: f64,
    acc_gpu_ms: f64,
    cursor_pos: (f64, f64),
    modifiers: ModifiersState,
}

impl WindowApp {
    fn push_input(&self, event: NativeInputEvent) {
        if let Some(js_host) = &self.js_host {
            js_host.shared.borrow_mut().pending_inputs.push(event);
        }
    }

    fn now_ms(&self) -> f64 {
        self.js_host.as_ref().map(|h| h.now_ms()).unwrap_or(0.0)
    }
}

impl ApplicationHandler for WindowApp {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }
        let attrs = Window::default_attributes()
            .with_title("GameKits Native wgpu + QuickJS-NG")
            .with_inner_size(LogicalSize::new(self.opts.width, self.opts.height));
        let window = Arc::new(
            event_loop
                .create_window(attrs)
                .expect("Failed to create winit window"),
        );
        let renderer =
            WgpuRenderer::new_windowed(Arc::clone(&window)).expect("Failed to init wgpu renderer");
        let backend_name = format!(
            "{:?} ({})",
            renderer.adapter_info.backend, renderer.adapter_info.name
        );
        let size = window.inner_size();
        let js_host = JsHost::new(
            &self.bundle_source,
            backend_name,
            size.width.max(1),
            size.height.max(1),
        )
        .expect("Failed to init QuickJS host");
        js_host
            .boot(size.width.max(1), size.height.max(1), self.opts.entities)
            .expect("Failed to boot TS game app");

        self.window = Some(window);
        self.renderer = Some(renderer);
        self.js_host = Some(js_host);
        self.last_frame = Instant::now();
        self.fps_window_start = Instant::now();
    }

    fn window_event(
        &mut self,
        event_loop: &ActiveEventLoop,
        _window_id: WindowId,
        event: WindowEvent,
    ) {
        match event {
            WindowEvent::CloseRequested => {
                if let Some(js) = &self.js_host {
                    js.dispose();
                }
                event_loop.exit();
            }
            WindowEvent::Resized(new_size) => {
                if new_size.width > 0 && new_size.height > 0 {
                    if let Some(renderer) = &mut self.renderer {
                        renderer.resize(new_size.width, new_size.height);
                    }
                    if let Some(js) = &self.js_host {
                        let _ = js.resize(new_size.width, new_size.height);
                    }
                }
            }
            WindowEvent::ModifiersChanged(mods) => {
                self.modifiers = mods.state();
            }
            WindowEvent::KeyboardInput { event, .. } => {
                if let PhysicalKey::Code(code) = event.physical_key {
                    if code == KeyCode::Escape && event.state == ElementState::Pressed {
                        if let Some(js) = &self.js_host {
                            js.dispose();
                        }
                        event_loop.exit();
                        return;
                    }
                    let kind = match event.state {
                        ElementState::Pressed => "key_down",
                        ElementState::Released => "key_up",
                    };
                    self.push_input(NativeInputEvent {
                        kind,
                        code: Some(map_key_code(code)),
                        button: None,
                        x: None,
                        y: None,
                        dx: None,
                        dy: None,
                        wheel_delta: None,
                        shift: self.modifiers.shift_key(),
                        ctrl: self.modifiers.control_key(),
                        alt: self.modifiers.alt_key(),
                        meta: self.modifiers.super_key(),
                        timestamp: self.now_ms(),
                    });
                }
            }
            WindowEvent::MouseInput { state, button, .. } => {
                let kind = match state {
                    ElementState::Pressed => "pointer_down",
                    ElementState::Released => "pointer_up",
                };
                let btn = match button {
                    MouseButton::Left => 0,
                    MouseButton::Middle => 1,
                    MouseButton::Right => 2,
                    _ => 3,
                };
                self.push_input(NativeInputEvent {
                    kind,
                    code: None,
                    button: Some(btn),
                    x: Some(self.cursor_pos.0),
                    y: Some(self.cursor_pos.1),
                    dx: None,
                    dy: None,
                    wheel_delta: None,
                    shift: self.modifiers.shift_key(),
                    ctrl: self.modifiers.control_key(),
                    alt: self.modifiers.alt_key(),
                    meta: self.modifiers.super_key(),
                    timestamp: self.now_ms(),
                });
            }
            WindowEvent::CursorMoved { position, .. } => {
                let dx = position.x - self.cursor_pos.0;
                let dy = position.y - self.cursor_pos.1;
                self.cursor_pos = (position.x, position.y);
                self.push_input(NativeInputEvent {
                    kind: "pointer_move",
                    code: None,
                    button: None,
                    x: Some(position.x),
                    y: Some(position.y),
                    dx: Some(dx),
                    dy: Some(dy),
                    wheel_delta: None,
                    shift: self.modifiers.shift_key(),
                    ctrl: self.modifiers.control_key(),
                    alt: self.modifiers.alt_key(),
                    meta: self.modifiers.super_key(),
                    timestamp: self.now_ms(),
                });
            }
            WindowEvent::MouseWheel { delta, .. } => {
                let wheel = match delta {
                    MouseScrollDelta::LineDelta(_, y) => -(y as f64) * 40.0,
                    MouseScrollDelta::PixelDelta(pos) => -pos.y,
                };
                self.push_input(NativeInputEvent {
                    kind: "wheel",
                    code: None,
                    button: None,
                    x: Some(self.cursor_pos.0),
                    y: Some(self.cursor_pos.1),
                    dx: None,
                    dy: None,
                    wheel_delta: Some(wheel),
                    shift: self.modifiers.shift_key(),
                    ctrl: self.modifiers.control_key(),
                    alt: self.modifiers.alt_key(),
                    meta: self.modifiers.super_key(),
                    timestamp: self.now_ms(),
                });
            }
            WindowEvent::RedrawRequested => {
                let now = Instant::now();
                let dt_ms = (now - self.last_frame).as_secs_f64() * 1000.0;
                self.last_frame = now;
                let clamped_dt = dt_ms.clamp(0.5, 50.0);

                if let (Some(js), Some(renderer), Some(window)) =
                    (&self.js_host, &mut self.renderer, &self.window)
                {
                    match js.step(clamped_dt) {
                        Ok(metrics) => {
                            let gpu_res = {
                                let st = js.shared.borrow();
                                renderer.render_window_frame(&st)
                            };
                            match gpu_res {
                                Ok(gpu_ms) => {
                                    self.fps_frames += 1;
                                    self.acc_js_ms += metrics.js_tick_ms;
                                    self.acc_sync_ms += metrics.sync_ms;
                                    self.acc_gpu_ms += gpu_ms;

                                    let elapsed = self.fps_window_start.elapsed().as_secs_f64();
                                    if elapsed >= 0.4 {
                                        let fps = (self.fps_frames as f64) / elapsed;
                                        let n = self.fps_frames.max(1) as f64;
                                        let custom_title =
                                            js.shared.borrow_mut().pending_title.take();
                                        let title = match custom_title {
                                            Some(base) => format!(
                                                "{base} | {:.1} FPS | JS {:.2}ms | Sync {:.2}ms | GPU {:.2}ms",
                                                fps,
                                                self.acc_js_ms / n,
                                                self.acc_sync_ms / n,
                                                self.acc_gpu_ms / n
                                            ),
                                            None => format!(
                                                "GameKits Native wgpu | {} instances | {:.1} FPS | JS {:.2}ms | Sync {:.2}ms | GPU {:.2}ms",
                                                metrics.entity_count,
                                                fps,
                                                self.acc_js_ms / n,
                                                self.acc_sync_ms / n,
                                                self.acc_gpu_ms / n
                                            ),
                                        };
                                        window.set_title(&title);
                                        self.fps_window_start = Instant::now();
                                        self.fps_frames = 0;
                                        self.acc_js_ms = 0.0;
                                        self.acc_sync_ms = 0.0;
                                        self.acc_gpu_ms = 0.0;
                                    }
                                }
                                Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
                                    let size = window.inner_size();
                                    renderer.resize(size.width, size.height);
                                }
                                Err(wgpu::SurfaceError::OutOfMemory) => {
                                    event_loop.exit();
                                }
                                Err(_) => {}
                            }
                        }
                        Err(err) => {
                            eprintln!("[host] step error: {err}");
                            event_loop.exit();
                        }
                    }
                    window.request_redraw();
                }
            }
            _ => {}
        }
    }

    fn about_to_wait(&mut self, _event_loop: &ActiveEventLoop) {
        if let Some(window) = &self.window {
            window.request_redraw();
        }
    }
}

fn map_key_code(code: KeyCode) -> String {
    match code {
        KeyCode::KeyW => "KeyW".into(),
        KeyCode::KeyA => "KeyA".into(),
        KeyCode::KeyS => "KeyS".into(),
        KeyCode::KeyD => "KeyD".into(),
        KeyCode::KeyQ => "KeyQ".into(),
        KeyCode::KeyE => "KeyE".into(),
        KeyCode::ArrowUp => "ArrowUp".into(),
        KeyCode::ArrowDown => "ArrowDown".into(),
        KeyCode::ArrowLeft => "ArrowLeft".into(),
        KeyCode::ArrowRight => "ArrowRight".into(),
        KeyCode::Digit1 => "Digit1".into(),
        KeyCode::Digit2 => "Digit2".into(),
        KeyCode::Digit3 => "Digit3".into(),
        KeyCode::Space => "Space".into(),
        KeyCode::Escape => "Escape".into(),
        other => format!("{other:?}"),
    }
}

fn run_windowed(opts: CliOptions, bundle_source: String) -> Result<(), String> {
    let event_loop = EventLoop::new().map_err(|e| format!("EventLoop::new failed: {e}"))?;
    event_loop.set_control_flow(ControlFlow::Poll);
    let mut app = WindowApp {
        opts,
        bundle_source,
        window: None,
        renderer: None,
        js_host: None,
        last_frame: Instant::now(),
        fps_window_start: Instant::now(),
        fps_frames: 0,
        acc_js_ms: 0.0,
        acc_sync_ms: 0.0,
        acc_gpu_ms: 0.0,
        cursor_pos: (0.0, 0.0),
        modifiers: ModifiersState::empty(),
    };
    event_loop
        .run_app(&mut app)
        .map_err(|e| format!("EventLoop::run_app failed: {e}"))
}

fn main() {
    let opts = match parse_cli() {
        Ok(o) => o,
        Err(err) => {
            eprintln!("Error: {err}");
            std::process::exit(2);
        }
    };

    let bundle_source = match std::fs::read_to_string(&opts.bundle) {
        Ok(src) => src,
        Err(err) => {
            eprintln!(
                "Failed to read JS bundle at '{}': {err}\nRun `corepack pnpm --filter wgpu-native-demo build:bundle` first.",
                opts.bundle.display()
            );
            std::process::exit(1);
        }
    };

    let result = if opts.headless {
        run_headless(&opts, &bundle_source)
    } else {
        run_windowed(opts, bundle_source)
    };

    if let Err(err) = result {
        eprintln!("Fatal: {err}");
        std::process::exit(1);
    }
}

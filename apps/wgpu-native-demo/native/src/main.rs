mod animation;
mod audio;
mod gltf_loader;
mod js_host;
mod protocol;
mod renderer;
mod save_store;
mod ui_overlay;

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;
use std::time::Instant;

use serde_json::json;
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{ElementState, MouseButton, MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{KeyCode, ModifiersState, PhysicalKey};
use winit::window::{Window, WindowId};

use crate::js_host::{create_js_engine, HostMetricsInput, JsEngine, JsEngineKind};
use crate::protocol::{NativeInputEvent, SharedFrameState};
use crate::renderer::WgpuRenderer;

struct CliOptions {
    bundle: PathBuf,
    assets_dir: PathBuf,
    save_dir: PathBuf,
    js_engine: JsEngineKind,
    headless: bool,
    frames: usize,
    warmup: usize,
    entities: usize,
    width: u32,
    height: u32,
    no_ui: bool,
    screenshot_dir: Option<PathBuf>,
    screenshot_frames: Option<BTreeSet<usize>>,
    save_at_frame: Option<usize>,
    load_on_start: bool,
    set_preset: Option<String>,
    set_anim: Option<String>,
    action_at_frame: Option<usize>,
    mute_audio: bool,
    audio_volume: Option<f32>,
}

fn default_js_engine() -> JsEngineKind {
    #[cfg(feature = "v8-engine")]
    {
        JsEngineKind::V8
    }
    #[cfg(not(feature = "v8-engine"))]
    {
        JsEngineKind::QuickJs
    }
}

fn parse_cli() -> Result<CliOptions, String> {
    let mut args = std::env::args().skip(1);
    let mut bundle: Option<PathBuf> = None;
    let mut assets_dir: Option<PathBuf> = None;
    let mut save_dir: Option<PathBuf> = None;
    let mut js_engine = default_js_engine();
    let mut headless = false;
    let mut frames = 120usize;
    let mut warmup = 25usize;
    let mut entities = 2000usize;
    let mut width = 1280u32;
    let mut height = 720u32;
    let mut no_ui = false;
    let mut screenshot_dir: Option<PathBuf> = None;
    let mut screenshot_frames: Option<BTreeSet<usize>> = None;
    let mut save_at_frame: Option<usize> = None;
    let mut load_on_start = false;
    let mut set_preset: Option<String> = None;
    let mut set_anim: Option<String> = None;
    let mut action_at_frame: Option<usize> = None;
    let mut mute_audio = false;
    let mut audio_volume: Option<f32> = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--bundle" => {
                bundle = Some(PathBuf::from(
                    args.next().ok_or("--bundle requires a path")?,
                ));
            }
            "--assets-dir" => {
                assets_dir = Some(PathBuf::from(
                    args.next().ok_or("--assets-dir requires a path")?,
                ));
            }
            "--js-engine" => {
                let raw = args.next().ok_or("--js-engine requires 'v8' or 'quickjs'")?;
                js_engine = JsEngineKind::parse(&raw)?;
            }
            "--headless" => headless = true,
            "--no-ui" => no_ui = true,
            "--frames" => {
                frames = args
                    .next()
                    .ok_or("--frames requires a number")?
                    .parse()
                    .map_err(|_| "invalid --frames value")?;
            }
            "--warmup" => {
                warmup = args
                    .next()
                    .ok_or("--warmup requires a number")?
                    .parse()
                    .map_err(|_| "invalid --warmup value")?;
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
            "--save-dir" => {
                save_dir = Some(PathBuf::from(
                    args.next().ok_or("--save-dir requires a path")?,
                ));
            }
            "--save-at-frame" => {
                save_at_frame = Some(
                    args.next()
                        .ok_or("--save-at-frame requires a frame index")?
                        .parse()
                        .map_err(|_| "invalid --save-at-frame value")?,
                );
            }
            "--load-on-start" => load_on_start = true,
            "--set-preset" => {
                set_preset = Some(args.next().ok_or("--set-preset requires metallic|matte|neon")?);
            }
            "--set-anim" => {
                set_anim = Some(args.next().ok_or("--set-anim requires idle|walk")?);
            }
            "--action-at-frame" => {
                action_at_frame = Some(
                    args.next()
                        .ok_or("--action-at-frame requires a frame index")?
                        .parse()
                        .map_err(|_| "invalid --action-at-frame value")?,
                );
            }
            "--mute-audio" => mute_audio = true,
            "--audio-volume" => {
                audio_volume = Some(
                    args.next()
                        .ok_or("--audio-volume requires a number 0..1")?
                        .parse()
                        .map_err(|_| "invalid --audio-volume value")?,
                );
            }
            "--help" | "-h" => {
                println!(
                    "gamekits-wgpu-host\n\
                     Options:\n  \
                     --js-engine <v8|quickjs>    JS engine backend (default: v8)\n  \
                     --bundle <path>             Path to bundled JS app (default: auto-detected dist/game-bundle.js)\n  \
                     --assets-dir <dir>          Directory containing .glb assets (default: auto-detected assets/)\n  \
                     --save-dir <dir>            Directory for atomic native save slots (default: ./.wgpu-native-saves)\n  \
                     --headless                  Run real GPU offscreen benchmark & optional PNG capture\n  \
                     --no-ui                     Disable egui HUD overlay pass\n  \
                     --frames <N>                Frames to run in headless mode (default: 120)\n  \
                     --warmup <N>                Warmup frames skipped in steady-state average (default: 25)\n  \
                     --entities <N>              Initial 3D entity count (default: 2000)\n  \
                     --width <W>                 Viewport width (default: 1280)\n  \
                     --height <H>                Viewport height (default: 720)\n  \
                     --screenshot-dir <dir>      Directory for PNG captures in headless mode\n  \
                     --screenshot-frames <a,b>   Zero-based frame indices to capture (default: 5,<frames-1>)\n  \
                     --save-at-frame <N>         Trigger save to slot-1 at frame N in headless mode\n  \
                     --load-on-start             Load slot-1 via @gamekits/save immediately after boot\n  \
                     --set-preset <name>         Apply material preset (metallic|matte|neon) at frame 1\n  \
                     --set-anim <idle|walk>      Switch skeletal animator state at frame 1\n  \
                     --action-at-frame <N>       Trigger one-shot salute action at frame N\n  \
                     --mute-audio                Toggle mute at frame 1 in headless mode\n  \
                     --audio-volume <0..1>       Set master volume at frame 1 in headless mode"
                );
                std::process::exit(0);
            }
            other => return Err(format!("Unknown argument: {other}")),
        }
    }

    let resolved_bundle = bundle.unwrap_or_else(auto_detect_bundle_path);
    let resolved_assets_dir =
        assets_dir.unwrap_or_else(|| auto_detect_assets_dir(&resolved_bundle));
    let resolved_save_dir = save_dir.unwrap_or_else(|| PathBuf::from(".wgpu-native-saves"));

    Ok(CliOptions {
        bundle: resolved_bundle,
        assets_dir: resolved_assets_dir,
        save_dir: resolved_save_dir,
        js_engine,
        headless,
        frames: frames.max(1),
        warmup,
        entities: entities.max(1),
        width: width.max(64),
        height: height.max(64),
        no_ui,
        screenshot_dir,
        screenshot_frames,
        save_at_frame,
        load_on_start,
        set_preset,
        set_anim,
        action_at_frame,
        mute_audio,
        audio_volume,
    })
}

fn auto_detect_bundle_path() -> PathBuf {
    let candidates = [
        PathBuf::from("apps/wgpu-native-demo/dist/game-bundle.js"),
        PathBuf::from("dist/game-bundle.js"),
        PathBuf::from("../dist/game-bundle.js"),
    ];
    for c in &candidates {
        if c.exists() {
            return c.clone();
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(app_dir) = exe
            .parent()
            .and_then(Path::parent)
            .and_then(Path::parent)
            .and_then(Path::parent)
        {
            let p = app_dir.join("dist/game-bundle.js");
            if p.exists() {
                return p;
            }
        }
    }
    PathBuf::from("dist/game-bundle.js")
}

fn auto_detect_assets_dir(bundle_path: &Path) -> PathBuf {
    if let Some(app_dir) = bundle_path.parent().and_then(Path::parent) {
        let p = app_dir.join("assets");
        if p.exists() {
            return p;
        }
    }
    let candidates = [
        PathBuf::from("apps/wgpu-native-demo/assets"),
        PathBuf::from("assets"),
        PathBuf::from("../assets"),
    ];
    for c in &candidates {
        if c.exists() {
            return c.clone();
        }
    }
    PathBuf::from("assets")
}

fn run_headless(opts: &CliOptions, bundle_source: &str) -> Result<(), String> {
    let mut renderer = WgpuRenderer::new_headless(opts.width, opts.height, !opts.no_ui)?;
    let backend_name = format!(
        "{:?} ({})",
        renderer.adapter_info.backend, renderer.adapter_info.name
    );

    let shared = Rc::new(RefCell::new(SharedFrameState::new(
        opts.js_engine.display_name().to_string(),
        backend_name.clone(),
        opts.assets_dir.clone(),
        opts.save_dir.clone(),
        true,
        opts.width,
        opts.height,
    )));

    let boot_start = Instant::now();
    let mut js_engine = create_js_engine(opts.js_engine, bundle_source, Rc::clone(&shared))?;
    js_engine.boot(opts.width, opts.height, opts.entities, opts.load_on_start)?;
    let cold_boot_ms = boot_start.elapsed().as_secs_f64() * 1000.0;
    let capture_frames: BTreeSet<usize> = match &opts.screenshot_frames {
        Some(set) => set.clone(),
        None => {
            let mut set = BTreeSet::new();
            set.insert(5.min(opts.frames - 1));
            set.insert(opts.frames - 1);
            set
        }
    };

    let effective_warmup = opts.warmup.min(opts.frames.saturating_sub(1));

    let mut all_js_ms = 0.0f64;
    let mut all_sync_ms = 0.0f64;
    let mut all_gpu_ms = 0.0f64;

    let mut steady_frames = 0usize;
    let mut steady_js_ms = 0.0f64;
    let mut steady_sync_ms = 0.0f64;
    let mut steady_gpu_ms = 0.0f64;
    let mut max_submit_calls = 0u32;
    let mut last_instance_count = 0usize;
    let mut last_draw_calls = 0u32;
    let mut last_triangles = 0u64;
    let mut screenshots: Vec<String> = Vec::new();
    let mut last_metrics: Option<HostMetricsInput> = None;

    for frame_idx in 0..opts.frames {
        if frame_idx == 1 {
            if let Some(preset) = &opts.set_preset {
                js_engine.dispatch_ui_action(
                    &json!({ "type": "ui.set_material_preset", "preset": preset }).to_string(),
                )?;
            }
            if let Some(anim) = &opts.set_anim {
                js_engine.dispatch_ui_action(
                    &json!({ "type": "ui.set_animator_state", "state": anim }).to_string(),
                )?;
            }
            if opts.mute_audio {
                js_engine.dispatch_ui_action(
                    &json!({ "type": "ui.toggle_mute" }).to_string(),
                )?;
            }
            if let Some(vol) = opts.audio_volume {
                js_engine.dispatch_ui_action(
                    &json!({ "type": "ui.set_audio_volume", "volume": vol }).to_string(),
                )?;
            }
        }
        if opts.action_at_frame == Some(frame_idx) {
            js_engine.dispatch_ui_action(
                &json!({ "type": "ui.trigger_animator_action" }).to_string(),
            )?;
        }

        let step_metrics = js_engine.step(16.6667, last_metrics)?;
        shared.borrow().audio.advance_virtual(16.6667 / 1000.0);

        if opts.save_at_frame == Some(frame_idx) {
            js_engine.dispatch_ui_action(
                &json!({ "type": "ui.save_game", "slotId": "slot-1" }).to_string(),
            )?;
        }

        max_submit_calls = max_submit_calls.max(step_metrics.submit_calls);
        last_instance_count = step_metrics.entity_count;
        let png_path = if let Some(dir) = &opts.screenshot_dir {
            if capture_frames.contains(&frame_idx) {
                Some(dir.join(format!(
                    "frame_{frame_idx:04}_{}_{}ent.png",
                    opts.js_engine.as_str(),
                    opts.entities
                )))
            } else {
                None
            }
        } else {
            None
        };

        let render_stats = {
            let mut st = shared.borrow_mut();
            renderer.render_headless_frame(&mut st, png_path.as_deref())?
        };
        last_draw_calls = render_stats.draw_calls;
        last_triangles = render_stats.triangles;

        if let Some(p) = png_path {
            screenshots.push(p.to_string_lossy().to_string());
        }

        all_js_ms += step_metrics.js_tick_ms;
        all_sync_ms += step_metrics.sync_ms;
        all_gpu_ms += render_stats.gpu_ms;

        if frame_idx >= effective_warmup {
            steady_frames += 1;
            steady_js_ms += step_metrics.js_tick_ms;
            steady_sync_ms += step_metrics.sync_ms;
            steady_gpu_ms += render_stats.gpu_ms;
        }

        let frame_total_ms = step_metrics.js_tick_ms + step_metrics.sync_ms + render_stats.gpu_ms;
        last_metrics = Some(HostMetricsInput {
            fps: if frame_total_ms > 0.0 {
                1000.0 / frame_total_ms
            } else {
                0.0
            },
            js_tick_ms: step_metrics.js_tick_ms,
            sync_ms: step_metrics.sync_ms,
            gpu_ms: render_stats.gpu_ms,
            total_ms: frame_total_ms,
            draw_calls: render_stats.draw_calls,
            triangles: render_stats.triangles,
        });
    }
    let demo_state_raw = js_engine.get_demo_state_json().unwrap_or_else(|_| "{}".to_string());
    let demo_state: serde_json::Value =
        serde_json::from_str(&demo_state_raw).unwrap_or_else(|_| json!({}));
    let audio_stats = shared.borrow().audio.stats();

    js_engine.dispose();

    let n_steady = steady_frames.max(1) as f64;
    let avg_js = steady_js_ms / n_steady;
    let avg_sync = steady_sync_ms / n_steady;
    let avg_gpu = steady_gpu_ms / n_steady;
    let avg_total = avg_js + avg_sync + avg_gpu;
    let fps = if avg_total > 0.0 {
        1000.0 / avg_total
    } else {
        0.0
    };

    let n_all = opts.frames as f64;
    let report = json!({
        "mode": "headless-real-gpu",
        "jsEngine": opts.js_engine.as_str(),
        "jsEngineDisplay": opts.js_engine.display_name(),
        "gpuBackend": format!("{:?}", renderer.adapter_info.backend),
        "gpuAdapter": renderer.adapter_info.name,
        "uiEnabled": !opts.no_ui,
        "viewport": { "width": opts.width, "height": opts.height },
        "frames": opts.frames,
        "warmupFrames": effective_warmup,
        "steadyFrames": steady_frames,
        "entitiesRequested": opts.entities,
        "instancesRendered": last_instance_count,
        "drawCalls": last_draw_calls,
        "trianglesPerFrame": last_triangles,
        "maxSubmitCallsPerStep": max_submit_calls,
        "coldBootMs": (cold_boot_ms * 100.0).round() / 100.0,
        "avgJsTickMs": (avg_js * 1000.0).round() / 1000.0,
        "avgSyncMs": (avg_sync * 1000.0).round() / 1000.0,
        "avgGpuMs": (avg_gpu * 1000.0).round() / 1000.0,
        "avgTotalMs": (avg_total * 1000.0).round() / 1000.0,
        "estimatedFps": (fps * 10.0).round() / 10.0,
        "allFramesAvgTotalMs": (((all_js_ms + all_sync_ms + all_gpu_ms) / n_all) * 1000.0).round() / 1000.0,
        "saveDir": opts.save_dir.to_string_lossy(),
        "audioStats": audio_stats,
        "demoState": demo_state,
        "screenshots": screenshots
    });

    println!("{}", serde_json::to_string_pretty(&report).unwrap());
    Ok(())
}

struct WindowApp {
    opts: CliOptions,
    bundle_source: String,
    window: Option<Arc<Window>>,
    renderer: Option<WgpuRenderer>,
    js_engine: Option<Box<dyn JsEngine>>,
    start_time: Instant,
    last_frame: Instant,
    fps_window_start: Instant,
    fps_frames: u32,
    acc_js_ms: f64,
    acc_sync_ms: f64,
    acc_gpu_ms: f64,
    last_metrics: HostMetricsInput,
    cursor_pos: (f64, f64),
    modifiers: ModifiersState,
}

impl WindowApp {
    fn now_ms(&self) -> f64 {
        self.start_time.elapsed().as_secs_f64() * 1000.0
    }

    fn push_input(&self, ev: NativeInputEvent) {
        if let Some(js) = &self.js_engine {
            js.shared().borrow_mut().pending_inputs.push(ev);
        }
    }
}

impl ApplicationHandler for WindowApp {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.window.is_some() {
            return;
        }
        let attrs = Window::default_attributes()
            .with_title(format!(
                "GameKits Native wgpu + {}",
                self.opts.js_engine.display_name()
            ))
            .with_inner_size(LogicalSize::new(self.opts.width, self.opts.height));
        let window = Arc::new(
            event_loop
                .create_window(attrs)
                .expect("Failed to create winit window"),
        );
        let renderer = WgpuRenderer::new_windowed(Arc::clone(&window), !self.opts.no_ui)
            .expect("Failed to init wgpu renderer");
        let backend_name = format!(
            "{:?} ({})",
            renderer.adapter_info.backend, renderer.adapter_info.name
        );
        let size = window.inner_size();
        let shared = Rc::new(RefCell::new(SharedFrameState::new(
            self.opts.js_engine.display_name().to_string(),
            backend_name,
            self.opts.assets_dir.clone(),
            self.opts.save_dir.clone(),
            false,
            size.width.max(1),
            size.height.max(1),
        )));
        let mut js_engine =
            create_js_engine(self.opts.js_engine, &self.bundle_source, shared)
                .expect("Failed to init JS engine");
        js_engine
            .boot(
                size.width.max(1),
                size.height.max(1),
                self.opts.entities,
                self.opts.load_on_start,
            )
            .expect("Failed to boot TS game app");
        self.window = Some(window);
        self.renderer = Some(renderer);
        self.js_engine = Some(js_engine);
        self.last_frame = Instant::now();
        self.fps_window_start = Instant::now();
    }

    fn window_event(
        &mut self,
        event_loop: &ActiveEventLoop,
        _window_id: WindowId,
        event: WindowEvent,
    ) {
        // Let egui inspect window events first so HUD interactions never bleed into 3D camera.
        let egui_consumed = if let (Some(window), Some(renderer)) = (&self.window, &mut self.renderer)
        {
            renderer.ui.on_window_event(window, &event)
        } else {
            false
        };

        match event {
            WindowEvent::CloseRequested => {
                if let Some(js) = &mut self.js_engine {
                    js.dispose();
                }
                event_loop.exit();
            }
            WindowEvent::Resized(new_size) => {
                if new_size.width > 0 && new_size.height > 0 {
                    if let Some(renderer) = &mut self.renderer {
                        renderer.resize(new_size.width, new_size.height);
                    }
                    if let Some(js) = &mut self.js_engine {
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
                        if let Some(js) = &mut self.js_engine {
                            js.dispose();
                        }
                        event_loop.exit();
                        return;
                    }
                    if egui_consumed {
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
                if egui_consumed {
                    return;
                }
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
                if egui_consumed {
                    return;
                }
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
                if egui_consumed {
                    return;
                }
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
                    (&mut self.js_engine, &mut self.renderer, &self.window)
                {
                    match js.step(clamped_dt, Some(self.last_metrics)) {
                        Ok(metrics) => {
                            let gpu_res = {
                                let shared_rc = Rc::clone(js.shared());
                                let mut st = shared_rc.borrow_mut();
                                renderer.render_window_frame(window, &mut st)
                            };
                            match gpu_res {
                                Ok(stats) => {
                                    // Immediately route any clicked native egui button back into TS @gamekits/ui-core!
                                    for action_json in stats.ui_actions {
                                        if let Err(err) = js.dispatch_ui_action(&action_json) {
                                            eprintln!("[host] ui action error: {err}");
                                        }
                                    }

                                    self.fps_frames += 1;
                                    self.acc_js_ms += metrics.js_tick_ms;
                                    self.acc_sync_ms += metrics.sync_ms;
                                    self.acc_gpu_ms += stats.gpu_ms;

                                    let frame_total =
                                        metrics.js_tick_ms + metrics.sync_ms + stats.gpu_ms;
                                    self.last_metrics.js_tick_ms = metrics.js_tick_ms;
                                    self.last_metrics.sync_ms = metrics.sync_ms;
                                    self.last_metrics.gpu_ms = stats.gpu_ms;
                                    self.last_metrics.total_ms = frame_total;
                                    self.last_metrics.draw_calls = stats.draw_calls;
                                    self.last_metrics.triangles = stats.triangles;

                                    let elapsed = self.fps_window_start.elapsed().as_secs_f64();
                                    if elapsed >= 0.4 {
                                        let fps = (self.fps_frames as f64) / elapsed;
                                        let n = self.fps_frames.max(1) as f64;
                                        self.last_metrics.fps = fps;
                                        let custom_title =
                                            js.shared().borrow_mut().pending_title.take();
                                        let title = match custom_title {
                                            Some(base) => format!(
                                                "{base} | {:.1} FPS | JS {:.2}ms | Sync {:.2}ms | GPU {:.2}ms",
                                                fps,
                                                self.acc_js_ms / n,
                                                self.acc_sync_ms / n,
                                                self.acc_gpu_ms / n
                                            ),
                                            None => format!(
                                                "GameKits Native wgpu [{}] | {} instances | {:.1} FPS | JS {:.2}ms | Sync {:.2}ms | GPU {:.2}ms",
                                                js.engine_name(),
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
        KeyCode::KeyF => "KeyF".into(),
        KeyCode::KeyB => "KeyB".into(),
        KeyCode::KeyU => "KeyU".into(),
        KeyCode::KeyM => "KeyM".into(),
        KeyCode::KeyR => "KeyR".into(),
        KeyCode::KeyH => "KeyH".into(),
        KeyCode::F5 => "F5".into(),
        KeyCode::F9 => "F9".into(),
        KeyCode::ArrowUp => "ArrowUp".into(),
        KeyCode::ArrowDown => "ArrowDown".into(),
        KeyCode::ArrowLeft => "ArrowLeft".into(),
        KeyCode::ArrowRight => "ArrowRight".into(),
        KeyCode::Digit1 => "Digit1".into(),
        KeyCode::Digit2 => "Digit2".into(),
        KeyCode::Digit3 => "Digit3".into(),
        KeyCode::Digit4 => "Digit4".into(),
        KeyCode::Space => "Space".into(),
        KeyCode::Escape => "Escape".into(),
        other => format!("{other:?}"),
    }
}

fn run_windowed(opts: CliOptions, bundle_source: String) -> Result<(), String> {
    let event_loop = EventLoop::new().map_err(|e| format!("EventLoop::new failed: {e}"))?;
    event_loop.set_control_flow(ControlFlow::Poll);
    let now = Instant::now();
    let mut app = WindowApp {
        opts,
        bundle_source,
        window: None,
        renderer: None,
        js_engine: None,
        start_time: now,
        last_frame: now,
        fps_window_start: now,
        fps_frames: 0,
        acc_js_ms: 0.0,
        acc_sync_ms: 0.0,
        acc_gpu_ms: 0.0,
        last_metrics: HostMetricsInput::default(),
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

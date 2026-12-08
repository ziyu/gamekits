use egui::{Color32, CornerRadius, Margin, RichText, Stroke};
use serde_json::json;

use crate::protocol::UiPanelSnapshot;

pub struct UiOverlay {
    pub ctx: egui::Context,
    winit_state: Option<egui_winit::State>,
    wgpu_renderer: egui_wgpu::Renderer,
    pub enabled: bool,
}

impl UiOverlay {
    pub fn new(
        device: &wgpu::Device,
        color_format: wgpu::TextureFormat,
        window: Option<&winit::window::Window>,
        enabled: bool,
    ) -> Self {
        let ctx = egui::Context::default();
        configure_hud_style(&ctx);

        let winit_state = window.map(|win| {
            egui_winit::State::new(
                ctx.clone(),
                egui::ViewportId::ROOT,
                win,
                Some(win.scale_factor() as f32),
                None,
                None,
            )
        });

        let wgpu_renderer = egui_wgpu::Renderer::new(device, color_format, None, 1, false);

        Self {
            ctx,
            winit_state,
            wgpu_renderer,
            enabled,
        }
    }

    /// Feeds a winit WindowEvent into egui; returns true if egui consumed it so 3D camera ignores it.
    pub fn on_window_event(
        &mut self,
        window: &winit::window::Window,
        event: &winit::event::WindowEvent,
    ) -> bool {
        if !self.enabled {
            return false;
        }
        let Some(state) = &mut self.winit_state else {
            return false;
        };
        let resp = state.on_window_event(window, event);
        if resp.consumed {
            return true;
        }
        match event {
            winit::event::WindowEvent::MouseInput { .. }
            | winit::event::WindowEvent::CursorMoved { .. }
            | winit::event::WindowEvent::MouseWheel { .. } => {
                self.ctx.wants_pointer_input() || self.ctx.is_pointer_over_area()
            }
            winit::event::WindowEvent::KeyboardInput { .. } => self.ctx.wants_keyboard_input(),
            _ => false,
        }
    }

    /// Runs one declarative egui HUD frame from the TS `@gamekits/ui-core` snapshot,
    /// returning emitted JSON UI actions (empty in headless or when no button clicked)
    /// and paint data ready for the `egui-wgpu` overlay render pass.
    pub fn prepare_frame(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        window: Option<&winit::window::Window>,
        width: u32,
        height: u32,
        snapshot: Option<&UiPanelSnapshot>,
    ) -> (
        Vec<String>,
        Vec<egui::ClippedPrimitive>,
        egui_wgpu::ScreenDescriptor,
        Vec<wgpu::CommandBuffer>,
        Vec<egui::TextureId>,
    ) {
        if !self.enabled {
            let sd = egui_wgpu::ScreenDescriptor {
                size_in_pixels: [width.max(1), height.max(1)],
                pixels_per_point: 1.0,
            };
            return (Vec::new(), Vec::new(), sd, Vec::new(), Vec::new());
        }

        let (raw_input, pixels_per_point) = if let (Some(win), Some(state)) =
            (window, &mut self.winit_state)
        {
            (state.take_egui_input(win), win.scale_factor() as f32)
        } else {
            let mut input = egui::RawInput::default();
            input.screen_rect = Some(egui::Rect::from_min_size(
                egui::Pos2::ZERO,
                egui::vec2(width.max(1) as f32, height.max(1) as f32),
            ));
            input.viewports.insert(
                egui::ViewportId::ROOT,
                egui::ViewportInfo {
                    native_pixels_per_point: Some(1.0),
                    ..Default::default()
                },
            );
            (input, 1.0)
        };

        let mut emitted_actions: Vec<String> = Vec::new();
        let full_output = self.ctx.run(raw_input, |ctx| {
            if let Some(snap) = snapshot {
                draw_declarative_hud(ctx, snap, &mut emitted_actions);
            }
        });

        if let (Some(win), Some(state)) = (window, &mut self.winit_state) {
            state.handle_platform_output(win, full_output.platform_output);
        }

        for (id, delta) in &full_output.textures_delta.set {
            self.wgpu_renderer
                .update_texture(device, queue, *id, delta);
        }

        let paint_jobs = self
            .ctx
            .tessellate(full_output.shapes, full_output.pixels_per_point);
        let screen_descriptor = egui_wgpu::ScreenDescriptor {
            size_in_pixels: [width.max(1), height.max(1)],
            pixels_per_point,
        };
        let extra_cmds = self.wgpu_renderer.update_buffers(
            device,
            queue,
            encoder,
            &paint_jobs,
            &screen_descriptor,
        );

        (
            emitted_actions,
            paint_jobs,
            screen_descriptor,
            extra_cmds,
            full_output.textures_delta.free,
        )
    }

    pub fn render_pass(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        color_view: &wgpu::TextureView,
        paint_jobs: &[egui::ClippedPrimitive],
        screen_descriptor: &egui_wgpu::ScreenDescriptor,
    ) {
        if !self.enabled || paint_jobs.is_empty() {
            return;
        }
        let pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("gamekits-egui-overlay-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: color_view,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Load,
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            occlusion_query_set: None,
            timestamp_writes: None,
        });
        let mut static_pass = pass.forget_lifetime();
        self.wgpu_renderer
            .render(&mut static_pass, paint_jobs, screen_descriptor);
    }

    pub fn free_textures(&mut self, ids: &[egui::TextureId]) {
        for id in ids {
            self.wgpu_renderer.free_texture(id);
        }
    }
}

fn configure_hud_style(ctx: &egui::Context) {
    let mut visuals = egui::Visuals::dark();
    visuals.window_fill = Color32::from_rgba_unmultiplied(12, 18, 29, 218);
    visuals.window_stroke = Stroke::new(1.0, Color32::from_rgba_unmultiplied(78, 132, 198, 160));
    visuals.window_corner_radius = CornerRadius::same(8);
    visuals.widgets.inactive.bg_fill = Color32::from_rgba_unmultiplied(28, 39, 58, 220);
    visuals.widgets.hovered.bg_fill = Color32::from_rgba_unmultiplied(46, 74, 112, 235);
    visuals.widgets.active.bg_fill = Color32::from_rgba_unmultiplied(56, 134, 208, 245);
    ctx.set_visuals(visuals);
}

fn draw_declarative_hud(
    ctx: &egui::Context,
    snap: &UiPanelSnapshot,
    actions: &mut Vec<String>,
) {
    if !snap.visible {
        // Minimal floating restore pill when HUD is hidden via @gamekits/ui-core.
        egui::Area::new(egui::Id::new("hud.restore.pill"))
            .fixed_pos(egui::pos2(14.0, 14.0))
            .show(ctx, |ui| {
                if ui.button("Show HUD [H]").clicked() {
                    actions.push(json!({ "type": "ui.toggle_hud" }).to_string());
                }
            });
        return;
    }

    let is_v8 = snap.engine_name.eq_ignore_ascii_case("v8");
    let engine_color = if is_v8 {
        Color32::from_rgb(76, 224, 152)
    } else {
        Color32::from_rgb(245, 184, 78)
    };

    let frame = egui::Frame::window(&ctx.style())
        .fill(Color32::from_rgba_unmultiplied(11, 17, 28, 222))
        .stroke(Stroke::new(1.0, Color32::from_rgba_unmultiplied(84, 146, 214, 165)))
        .inner_margin(Margin::symmetric(12, 10));

    egui::Area::new(egui::Id::new(&snap.id))
        .fixed_pos(egui::pos2(14.0, 14.0))
        .show(ctx, |ui| {
            frame.show(ui, |ui| {
                ui.set_width(308.0);

                // Header row: title + JS Engine badge
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new(&snap.title)
                            .strong()
                            .size(14.5)
                            .color(Color32::from_rgb(232, 242, 255)),
                    );
                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        egui::Frame::new()
                            .fill(Color32::from_rgba_unmultiplied(24, 38, 56, 240))
                            .stroke(Stroke::new(1.0, engine_color))
                            .corner_radius(CornerRadius::same(4))
                            .inner_margin(Margin::symmetric(6, 2))
                            .show(ui, |ui| {
                                ui.label(
                                    RichText::new(format!("JS: {}", snap.engine_name))
                                        .strong()
                                        .size(11.5)
                                        .color(engine_color),
                                );
                            });
                    });
                });

                ui.label(
                    RichText::new(format!("GPU: {}", snap.gpu_backend))
                        .size(11.0)
                        .color(Color32::from_rgb(148, 176, 210)),
                );

                ui.add_space(5.0);
                ui.separator();
                ui.add_space(4.0);

                // Telemetry grid
                egui::Grid::new("hud_telemetry_grid")
                    .num_columns(2)
                    .spacing([14.0, 3.0])
                    .show(ui, |ui| {
                        ui.label(RichText::new("FPS / Frame").size(11.5).color(Color32::from_rgb(162, 184, 210)));
                        ui.label(
                            RichText::new(format!(
                                "{:.1} FPS  ({:.2} ms)",
                                snap.metrics.fps, snap.metrics.total_ms
                            ))
                            .strong()
                            .size(11.5)
                            .color(Color32::from_rgb(112, 234, 198)),
                        );
                        ui.end_row();

                        ui.label(RichText::new("JS / Sync / GPU").size(11.5).color(Color32::from_rgb(162, 184, 210)));
                        ui.label(
                            RichText::new(format!(
                                "{:.2} / {:.2} / {:.2} ms",
                                snap.metrics.js_tick_ms, snap.metrics.sync_ms, snap.metrics.gpu_ms
                            ))
                            .size(11.5)
                            .color(Color32::from_rgb(224, 236, 250)),
                        );
                        ui.end_row();

                        ui.label(RichText::new("ECS Entities").size(11.5).color(Color32::from_rgb(162, 184, 210)));
                        ui.label(
                            RichText::new(format!(
                                "{}  ({} draws, {} tris)",
                                snap.entity_count, snap.metrics.draw_calls, snap.metrics.triangles
                            ))
                            .size(11.5)
                            .color(Color32::from_rgb(224, 236, 250)),
                        );
                        ui.end_row();
                    });

                ui.add_space(6.0);
                ui.separator();
                ui.add_space(5.0);

                // Entity Scale Preset Buttons
                ui.label(
                    RichText::new("ECS Entity Scale (@gamekits/ui-core -> Koota)")
                        .size(11.0)
                        .color(Color32::from_rgb(156, 186, 220)),
                );
                ui.add_space(3.0);
                ui.horizontal(|ui| {
                    let presets: &[usize] = if snap.entity_presets.is_empty() {
                        &[200, 2000, 5000, 10000]
                    } else {
                        &snap.entity_presets
                    };
                    for &count in presets {
                        let label = if count >= 1000 {
                            format!("{}K", count / 1000)
                        } else {
                            count.to_string()
                        };
                        let selected = snap.entity_count == count;
                        let btn = egui::Button::new(RichText::new(label).size(11.5)).selected(selected);
                        if ui.add(btn).clicked() {
                            actions.push(
                                json!({ "type": "ui.set_entity_count", "count": count }).to_string(),
                            );
                        }
                    }
                });

                ui.add_space(6.0);

                // Model Mode & Playback Controls
                ui.horizontal(|ui| {
                    let pause_label = if snap.paused { "Resume [Space]" } else { "Pause [Space]" };
                    if ui.button(RichText::new(pause_label).size(11.5)).clicked() {
                        actions.push(json!({ "type": "ui.toggle_pause" }).to_string());
                    }
                    if ui.button(RichText::new("Reset Cam [R]").size(11.5)).clicked() {
                        actions.push(json!({ "type": "ui.reset_camera" }).to_string());
                    }
                    if ui.button(RichText::new("Hide [H]").size(11.5)).clicked() {
                        actions.push(json!({ "type": "ui.toggle_hud" }).to_string());
                    }
                });

                ui.add_space(5.0);

                // Geometry & PBR Material Controls
                ui.horizontal(|ui| {
                    ui.label(RichText::new("Mesh:").size(11.0).color(Color32::from_rgb(156, 186, 220)));
                    let is_glb = snap.model_mode == "glb-pbr";
                    if ui
                        .add(egui::Button::new(RichText::new("PBR GLB").size(11.0)).selected(is_glb))
                        .clicked()
                    {
                        actions.push(
                            json!({ "type": "ui.set_model_mode", "mode": "glb-pbr" }).to_string(),
                        );
                    }
                    if ui
                        .add(egui::Button::new(RichText::new("Cube").size(11.0)).selected(!is_glb))
                        .clicked()
                    {
                        actions.push(
                            json!({ "type": "ui.set_model_mode", "mode": "cube-classic" })
                                .to_string(),
                        );
                    }
                });

                ui.add_space(3.0);
                ui.horizontal(|ui| {
                    ui.label(RichText::new("PBR:").size(11.0).color(Color32::from_rgb(156, 186, 220)));
                    for (preset, label) in [
                        ("metallic", "Metallic"),
                        ("matte", "Matte"),
                        ("neon", "Neon"),
                    ] {
                        let active = snap.material_preset == preset;
                        if ui
                            .add(egui::Button::new(RichText::new(label).size(11.0)).selected(active))
                            .clicked()
                        {
                            actions.push(
                                json!({ "type": "ui.set_material_preset", "preset": preset })
                                    .to_string(),
                            );
                        }
                    }
                });

                ui.add_space(5.0);
                ui.separator();
                ui.add_space(4.0);

                // Animator section (@gamekits/animator-core -> GPU Skinning)
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new("Animator:")
                            .strong()
                            .size(11.0)
                            .color(Color32::from_rgb(138, 214, 255)),
                    );
                    let anim_state = if snap.animator_state.is_empty() {
                        "walk"
                    } else {
                        snap.animator_state.as_str()
                    };
                    ui.label(
                        RichText::new(format!("{anim_state} | Steps: {}", snap.footstep_markers))
                            .size(11.0)
                            .color(Color32::from_rgb(220, 236, 250)),
                    );
                });
                ui.add_space(2.0);
                ui.horizontal(|ui| {
                    let is_idle = snap.animator_state == "idle";
                    let is_walk = !is_idle;
                    if ui
                        .add(egui::Button::new(RichText::new("Idle").size(11.0)).selected(is_idle))
                        .clicked()
                    {
                        actions.push(
                            json!({ "type": "ui.set_animator_state", "state": "idle" }).to_string(),
                        );
                    }
                    if ui
                        .add(egui::Button::new(RichText::new("Walk").size(11.0)).selected(is_walk))
                        .clicked()
                    {
                        actions.push(
                            json!({ "type": "ui.set_animator_state", "state": "walk" }).to_string(),
                        );
                    }
                    if ui.button(RichText::new("Action [F]").size(11.0)).clicked() {
                        actions.push(json!({ "type": "ui.trigger_animator_action" }).to_string());
                    }
                });

                ui.add_space(5.0);
                ui.separator();
                ui.add_space(4.0);

                // Audio section (@gamekits/audio-core -> Native cpal / Virtual Mixer)
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new("Audio:")
                            .strong()
                            .size(11.0)
                            .color(Color32::from_rgb(132, 232, 184)),
                    );
                    let mode_label = if snap.audio_mode == "native-cpal" {
                        "Native"
                    } else if snap.audio_mode.is_empty() {
                        "Virtual"
                    } else {
                        "Virtual"
                    };
                    ui.label(
                        RichText::new(format!(
                            "{mode_label} | SFX: {} | Vol: {:.0}%",
                            snap.audio_sfx_count,
                            snap.audio_volume * 100.0
                        ))
                        .size(11.0)
                        .color(Color32::from_rgb(220, 236, 250)),
                    );
                });
                ui.add_space(2.0);
                ui.horizontal(|ui| {
                    let bgm_label = if snap.audio_bgm_enabled {
                        "BGM: On"
                    } else {
                        "BGM: Off"
                    };
                    if ui
                        .add(
                            egui::Button::new(RichText::new(bgm_label).size(11.0))
                                .selected(snap.audio_bgm_enabled),
                        )
                        .clicked()
                    {
                        actions.push(json!({ "type": "ui.toggle_bgm" }).to_string());
                    }
                    let mute_label = if snap.audio_muted { "Unmute" } else { "Mute" };
                    if ui
                        .add(
                            egui::Button::new(RichText::new(mute_label).size(11.0))
                                .selected(snap.audio_muted),
                        )
                        .clicked()
                    {
                        actions.push(json!({ "type": "ui.toggle_mute" }).to_string());
                    }
                    for (vol, label) in [(0.3f32, "30%"), (0.7, "70%"), (1.0, "100%")] {
                        let active = (snap.audio_volume - vol).abs() < 0.08;
                        if ui
                            .add(egui::Button::new(RichText::new(label).size(10.5)).selected(active))
                            .clicked()
                        {
                            actions.push(
                                json!({ "type": "ui.set_audio_volume", "volume": vol }).to_string(),
                            );
                        }
                    }
                });

                ui.add_space(5.0);
                ui.separator();
                ui.add_space(4.0);

                // Save section (@gamekits/save -> Native Atomic File I/O)
                ui.horizontal(|ui| {
                    ui.label(
                        RichText::new("Save:")
                            .strong()
                            .size(11.0)
                            .color(Color32::from_rgb(248, 206, 114)),
                    );
                    if ui.button(RichText::new("Save [F5]").size(11.0)).clicked() {
                        actions.push(
                            json!({ "type": "ui.save_game", "slotId": "slot-1" }).to_string(),
                        );
                    }
                    if ui.button(RichText::new("Load [F9]").size(11.0)).clicked() {
                        actions.push(
                            json!({ "type": "ui.load_game", "slotId": "slot-1" }).to_string(),
                        );
                    }
                    let save_text = snap.save_status.as_deref().unwrap_or("Ready");
                    ui.label(
                        RichText::new(save_text)
                            .size(10.5)
                            .color(Color32::from_rgb(186, 208, 232)),
                    );
                });

                ui.add_space(4.0);
                ui.separator();
                ui.add_space(3.0);

                let action_text = snap
                    .last_action
                    .as_deref()
                    .unwrap_or("WASD+Drag Cam | F Action | F5/F9 Save/Load");
                ui.label(
                    RichText::new(format!(
                        "Scope: {} | {}",
                        snap.focus_scope, action_text
                    ))
                    .size(10.5)
                    .color(Color32::from_rgb(122, 152, 186)),
                );
            });
        });
}

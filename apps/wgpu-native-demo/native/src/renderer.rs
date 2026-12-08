use std::collections::HashMap;
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use wgpu::util::DeviceExt;
use winit::window::Window;

use glam::Mat4;

use crate::animation::{
    evaluate_skin_pose, MeshSkinAsset, MAX_JOINTS_PER_SKIN, MAX_SKIN_POSES,
};
use crate::protocol::{
    camera_uniform_from_floats, unit_cube_geometry, CameraUniform, InstanceRaw, LoadedMeshData,
    MaterialUniform, MeshBatch, SharedFrameState, Vertex, BUILTIN_MESH_ID, INSTANCE_BYTE_SIZE,
};
use crate::ui_overlay::UiOverlay;
const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
const INITIAL_GPU_INSTANCE_CAPACITY: usize = 5120;

struct GpuMesh {
    vertex_buffer: wgpu::Buffer,
    index_buffer: wgpu::Buffer,
    index_count: u32,
    _material_buffer: wgpu::Buffer,
    _texture: wgpu::Texture,
    material_bind_group: wgpu::BindGroup,
}

pub struct RenderFrameStats {
    pub gpu_ms: f64,
    pub draw_calls: u32,
    pub triangles: u64,
    pub ui_actions: Vec<String>,
}

pub struct WgpuRenderer {
    pub adapter_info: wgpu::AdapterInfo,
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
    pub width: u32,
    pub height: u32,
    pub ui: UiOverlay,
    surface: Option<wgpu::Surface<'static>>,
    surface_config: Option<wgpu::SurfaceConfiguration>,
    color_format: wgpu::TextureFormat,
    pipeline: wgpu::RenderPipeline,
    material_bind_group_layout: wgpu::BindGroupLayout,
    default_sampler: wgpu::Sampler,
    meshes: HashMap<u32, GpuMesh>,
    instance_buffer: wgpu::Buffer,
    instance_capacity: usize,
    camera_buffer: wgpu::Buffer,
    joint_buffer: wgpu::Buffer,
    joint_matrices_cpu: Vec<[[f32; 4]; 4]>,
    camera_bind_group: wgpu::BindGroup,
    depth_view: wgpu::TextureView,
    offscreen_texture: Option<wgpu::Texture>,
    offscreen_view: Option<wgpu::TextureView>,
}

impl WgpuRenderer {
    pub fn new_windowed(window: Arc<Window>, ui_enabled: bool) -> Result<Self, String> {
        let size = window.inner_size();
        let width = size.width.max(1);
        let height = size.height.max(1);
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: wgpu::Backends::PRIMARY,
            ..Default::default()
        });
        let surface = instance
            .create_surface(Arc::clone(&window))
            .map_err(|e| format!("create_surface failed: {e}"))?;

        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: Some(&surface),
            force_fallback_adapter: false,
        }))
        .ok_or_else(|| "No suitable GPU adapter found".to_string())?;

        let adapter_info = adapter.get_info();
        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                label: Some("gamekits-wgpu-device"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default(),
                memory_hints: wgpu::MemoryHints::Performance,
            },
            None,
        ))
        .map_err(|e| format!("request_device failed: {e}"))?;

        let caps = surface.get_capabilities(&adapter);
        let color_format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.is_srgb())
            .unwrap_or(caps.formats[0]);

        let present_mode = if caps.present_modes.contains(&wgpu::PresentMode::Fifo) {
            wgpu::PresentMode::Fifo
        } else {
            caps.present_modes[0]
        };

        let surface_config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format: color_format,
            width,
            height,
            present_mode,
            alpha_mode: caps.alpha_modes[0],
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &surface_config);

        Ok(Self::build_pipeline(
            adapter_info,
            device,
            queue,
            width,
            height,
            color_format,
            Some(surface),
            Some(surface_config),
            Some(window.as_ref()),
            false,
            ui_enabled,
        ))
    }

    pub fn new_headless(width: u32, height: u32, ui_enabled: bool) -> Result<Self, String> {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: wgpu::Backends::PRIMARY,
            ..Default::default()
        });
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        }))
        .ok_or_else(|| "No suitable headless GPU adapter found".to_string())?;

        let adapter_info = adapter.get_info();
        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                label: Some("gamekits-wgpu-headless-device"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default(),
                memory_hints: wgpu::MemoryHints::Performance,
            },
            None,
        ))
        .map_err(|e| format!("request_device failed: {e}"))?;

        let color_format = wgpu::TextureFormat::Rgba8UnormSrgb;
        Ok(Self::build_pipeline(
            adapter_info,
            device,
            queue,
            width.max(1),
            height.max(1),
            color_format,
            None,
            None,
            None,
            true,
            ui_enabled,
        ))
    }

    #[allow(clippy::too_many_arguments)]
    fn build_pipeline(
        adapter_info: wgpu::AdapterInfo,
        device: wgpu::Device,
        queue: wgpu::Queue,
        width: u32,
        height: u32,
        color_format: wgpu::TextureFormat,
        surface: Option<wgpu::Surface<'static>>,
        surface_config: Option<wgpu::SurfaceConfiguration>,
        window: Option<&Window>,
        create_offscreen: bool,
        ui_enabled: bool,
    ) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("gamekits-wgpu-pbr-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader.wgsl").into()),
        });

        let camera_uniform = CameraUniform::default();
        let camera_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("camera-uniform-buffer"),
            contents: bytemuck::bytes_of(&camera_uniform),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });

        let total_joint_slots = MAX_SKIN_POSES * MAX_JOINTS_PER_SKIN;
        let joint_matrices_cpu = vec![Mat4::IDENTITY.to_cols_array_2d(); total_joint_slots];
        let joint_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("skin-joint-matrices-buffer"),
            contents: bytemuck::cast_slice(&joint_matrices_cpu),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
        });

        let camera_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("camera-bind-group-layout"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Uniform,
                            has_dynamic_offset: false,
                            min_binding_size: None,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::VERTEX,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Storage { read_only: true },
                            has_dynamic_offset: false,
                            min_binding_size: None,
                        },
                        count: None,
                    },
                ],
            });

        let camera_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("camera-bind-group"),
            layout: &camera_bind_group_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: camera_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: joint_buffer.as_entire_binding(),
                },
            ],
        });
        let material_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("material-bind-group-layout"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Uniform,
                            has_dynamic_offset: false,
                            min_binding_size: None,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 2,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });

        let default_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("pbr-base-color-sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("gamekits-wgpu-pbr-pipeline-layout"),
            bind_group_layouts: &[&camera_bind_group_layout, &material_bind_group_layout],
            push_constant_ranges: &[],
        });

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("gamekits-wgpu-pbr-instanced-pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                buffers: &[Vertex::desc(), InstanceRaw::desc()],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: color_format,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                strip_index_format: None,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: Some(wgpu::Face::Back),
                polygon_mode: wgpu::PolygonMode::Fill,
                unclipped_depth: false,
                conservative: false,
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: true,
                depth_compare: wgpu::CompareFunction::Less,
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        let (cube_verts, cube_indices) = unit_cube_geometry();
        let builtin_mesh = create_gpu_mesh(
            &device,
            &queue,
            &material_bind_group_layout,
            &default_sampler,
            &LoadedMeshData {
                mesh_id: BUILTIN_MESH_ID,
                asset_id: "builtin.cube".to_string(),
                vertices: cube_verts,
                indices: cube_indices,
                material: MaterialUniform::builtin_default(),
                base_color_rgba: None,
                skin: None,
                animations: Vec::new(),
            },
        );
        let mut meshes = HashMap::new();
        meshes.insert(BUILTIN_MESH_ID, builtin_mesh);
        let instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("instance-buffer"),
            size: (INITIAL_GPU_INSTANCE_CAPACITY * INSTANCE_BYTE_SIZE) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let depth_view = create_depth_view(&device, width, height);
        let (offscreen_texture, offscreen_view) = if create_offscreen {
            let (tex, view) = create_offscreen_target(&device, width, height, color_format);
            (Some(tex), Some(view))
        } else {
            (None, None)
        };

        let ui = UiOverlay::new(&device, color_format, window, ui_enabled);

        Self {
            adapter_info,
            device,
            queue,
            width,
            height,
            ui,
            surface,
            surface_config,
            color_format,
            pipeline,
            material_bind_group_layout,
            default_sampler,
            meshes,
            instance_buffer,
            instance_capacity: INITIAL_GPU_INSTANCE_CAPACITY,
            camera_buffer,
            joint_buffer,
            joint_matrices_cpu,
            camera_bind_group,
            depth_view,
            offscreen_texture,
            offscreen_view,
        }
    }

    pub fn resize(&mut self, width: u32, height: u32) {
        let w = width.max(1);
        let h = height.max(1);
        self.width = w;
        self.height = h;
        if let (Some(surface), Some(cfg)) = (&self.surface, &mut self.surface_config) {
            cfg.width = w;
            cfg.height = h;
            surface.configure(&self.device, cfg);
        }
        self.depth_view = create_depth_view(&self.device, w, h);
        if self.offscreen_texture.is_some() {
            let (tex, view) = create_offscreen_target(&self.device, w, h, self.color_format);
            self.offscreen_texture = Some(tex);
            self.offscreen_view = Some(view);
        }
    }

    pub fn sync_pending_meshes(&mut self, state: &mut SharedFrameState) {
        if !state.pending_mesh_unloads.is_empty() {
            for mesh_id in state.pending_mesh_unloads.drain(..) {
                if mesh_id != BUILTIN_MESH_ID {
                    self.meshes.remove(&mesh_id);
                    state.mesh_skins.remove(&mesh_id);
                }
            }
        }
        if !state.pending_mesh_uploads.is_empty() {
            for mesh_data in state.pending_mesh_uploads.drain(..) {
                let gpu_mesh = create_gpu_mesh(
                    &self.device,
                    &self.queue,
                    &self.material_bind_group_layout,
                    &self.default_sampler,
                    &mesh_data,
                );
                self.meshes.insert(mesh_data.mesh_id, gpu_mesh);
                if let Some(skin) = mesh_data.skin {
                    state.mesh_skins.insert(
                        mesh_data.mesh_id,
                        MeshSkinAsset {
                            skin,
                            clips: mesh_data.animations,
                        },
                    );
                }
            }
        }
    }

    fn upload_frame_state(&mut self, state: &mut SharedFrameState) -> Vec<MeshBatch> {
        let cam = camera_uniform_from_floats(
            &state.camera_floats,
            state.clear_color,
            &state.material_preset,
        );
        self.queue
            .write_buffer(&self.camera_buffer, 0, bytemuck::bytes_of(&cam));

        if state.skin_poses_dirty && !state.animation_poses.is_empty() {
            let mut max_slot: usize = 0;
            let mut evaluated_any = false;
            for cmd in &state.animation_poses {
                let slot = cmd.pose_slot as usize;
                if slot >= MAX_SKIN_POSES {
                    continue;
                }
                let Some(asset) = state.mesh_skins.get(&cmd.mesh_id) else {
                    continue;
                };
                let start = slot * MAX_JOINTS_PER_SKIN;
                let end = start + MAX_JOINTS_PER_SKIN;
                evaluate_skin_pose(
                    &asset.skin,
                    &asset.clips,
                    &cmd.layers,
                    &mut self.joint_matrices_cpu[start..end],
                );
                max_slot = max_slot.max(slot);
                evaluated_any = true;
            }
            if evaluated_any {
                let count = (max_slot + 1) * MAX_JOINTS_PER_SKIN;
                self.queue.write_buffer(
                    &self.joint_buffer,
                    0,
                    bytemuck::cast_slice(&self.joint_matrices_cpu[..count]),
                );
            }
            state.skin_poses_dirty = false;
        }

        let count = state.instance_count;
        if count > self.instance_capacity {
            let mut next_cap = self.instance_capacity.max(256);
            while next_cap < count {
                next_cap *= 2;
            }
            self.instance_buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("instance-buffer-resized"),
                size: (next_cap * INSTANCE_BYTE_SIZE) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            self.instance_capacity = next_cap;
        }

        if count > 0 && !state.instance_bytes.is_empty() {
            let byte_len = (count * INSTANCE_BYTE_SIZE).min(state.instance_bytes.len());
            self.queue
                .write_buffer(&self.instance_buffer, 0, &state.instance_bytes[..byte_len]);
        }

        if !state.mesh_batches.is_empty() {
            state.mesh_batches.clone()
        } else if count > 0 {
            vec![MeshBatch {
                mesh_id: BUILTIN_MESH_ID,
                first_instance: 0,
                instance_count: count as u32,
            }]
        } else {
            Vec::new()
        }
    }

    fn encode_3d_pass(
        &self,
        encoder: &mut wgpu::CommandEncoder,
        color_view: &wgpu::TextureView,
        clear_color: [f64; 4],
        batches: &[MeshBatch],
    ) -> (u32, u64) {
        let mut draw_calls = 0u32;
        let mut triangles = 0u64;

        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("gamekits-wgpu-pbr-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: color_view,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color {
                        r: clear_color[0],
                        g: clear_color[1],
                        b: clear_color[2],
                        a: clear_color[3],
                    }),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &self.depth_view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.0),
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            occlusion_query_set: None,
            timestamp_writes: None,
        });

        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.camera_bind_group, &[]);
        pass.set_vertex_buffer(1, self.instance_buffer.slice(..));

        for batch in batches {
            if batch.instance_count == 0 {
                continue;
            }
            let mesh = self
                .meshes
                .get(&batch.mesh_id)
                .or_else(|| self.meshes.get(&BUILTIN_MESH_ID));
            if let Some(mesh) = mesh {
                pass.set_bind_group(1, &mesh.material_bind_group, &[]);
                pass.set_vertex_buffer(0, mesh.vertex_buffer.slice(..));
                pass.set_index_buffer(mesh.index_buffer.slice(..), wgpu::IndexFormat::Uint32);
                let start = batch.first_instance;
                let end = start + batch.instance_count;
                pass.draw_indexed(0..mesh.index_count, 0, start..end);
                draw_calls += 1;
                triangles += ((mesh.index_count / 3) as u64) * (batch.instance_count as u64);
            }
        }

        (draw_calls, triangles)
    }

    pub fn render_window_frame(
        &mut self,
        window: &Window,
        state: &mut SharedFrameState,
    ) -> Result<RenderFrameStats, wgpu::SurfaceError> {
        self.sync_pending_meshes(state);

        let gpu_start = Instant::now();
        let batches = self.upload_frame_state(state);

        let surface = self
            .surface
            .as_ref()
            .expect("render_window_frame requires windowed surface");
        let output = surface.get_current_texture()?;
        let view = output
            .texture
            .create_view(&wgpu::TextureViewDescriptor::default());

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("window-frame-encoder"),
            });

        let (draw_calls, triangles) =
            self.encode_3d_pass(&mut encoder, &view, state.clear_color, &batches);

        let (ui_actions, paint_jobs, screen_desc, extra_cmds, free_tex) = self.ui.prepare_frame(
            &self.device,
            &self.queue,
            &mut encoder,
            Some(window),
            self.width,
            self.height,
            state.ui_snapshot.as_ref(),
        );
        self.ui
            .render_pass(&mut encoder, &view, &paint_jobs, &screen_desc);

        let mut cmd_bufs = extra_cmds;
        cmd_bufs.push(encoder.finish());
        self.queue.submit(cmd_bufs);
        self.ui.free_textures(&free_tex);
        output.present();

        Ok(RenderFrameStats {
            gpu_ms: gpu_start.elapsed().as_secs_f64() * 1000.0,
            draw_calls,
            triangles,
            ui_actions,
        })
    }

    /// Renders offscreen on the real GPU (3D PBR + optional egui HUD) and waits for completion.
    pub fn render_headless_frame(
        &mut self,
        state: &mut SharedFrameState,
        save_png_path: Option<&Path>,
    ) -> Result<RenderFrameStats, String> {
        self.sync_pending_meshes(state);

        let gpu_start = Instant::now();
        let batches = self.upload_frame_state(state);

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("headless-frame-encoder"),
            });

        let color_view = self
            .offscreen_view
            .as_ref()
            .ok_or_else(|| "offscreen_view missing".to_string())?;

        let (draw_calls, triangles) =
            self.encode_3d_pass(&mut encoder, color_view, state.clear_color, &batches);

        let (ui_actions, paint_jobs, screen_desc, extra_cmds, free_tex) = self.ui.prepare_frame(
            &self.device,
            &self.queue,
            &mut encoder,
            None,
            self.width,
            self.height,
            state.ui_snapshot.as_ref(),
        );
        let color_view = self
            .offscreen_view
            .as_ref()
            .ok_or_else(|| "offscreen_view missing".to_string())?;
        self.ui
            .render_pass(&mut encoder, color_view, &paint_jobs, &screen_desc);

        let mut cmd_bufs = extra_cmds;
        cmd_bufs.push(encoder.finish());
        self.queue.submit(cmd_bufs);
        self.device.poll(wgpu::Maintain::Wait);
        self.ui.free_textures(&free_tex);
        let gpu_ms = gpu_start.elapsed().as_secs_f64() * 1000.0;

        if let Some(path) = save_png_path {
            self.readback_and_save_png(path)?;
        }

        Ok(RenderFrameStats {
            gpu_ms,
            draw_calls,
            triangles,
            ui_actions,
        })
    }

    fn readback_and_save_png(&self, path: &Path) -> Result<(), String> {
        let texture = self
            .offscreen_texture
            .as_ref()
            .ok_or_else(|| "offscreen_texture missing".to_string())?;
        let bytes_per_pixel = 4u32;
        let unpadded_bytes_per_row = self.width * bytes_per_pixel;
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let padded_bytes_per_row = unpadded_bytes_per_row.div_ceil(align) * align;
        let buffer_size = (padded_bytes_per_row * self.height) as u64;

        let staging = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("png-readback-buffer"),
            size: buffer_size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("png-readback-encoder"),
            });
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &staging,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded_bytes_per_row),
                    rows_per_image: Some(self.height),
                },
            },
            wgpu::Extent3d {
                width: self.width,
                height: self.height,
                depth_or_array_layers: 1,
            },
        );
        self.queue.submit(std::iter::once(encoder.finish()));

        let slice = staging.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |res| {
            let _ = tx.send(res);
        });
        self.device.poll(wgpu::Maintain::Wait);
        rx.recv()
            .map_err(|e| format!("map_async recv failed: {e}"))?
            .map_err(|e| format!("map_async failed: {e}"))?;

        let mapped = slice.get_mapped_range();
        let mut rgba = Vec::with_capacity((unpadded_bytes_per_row * self.height) as usize);
        for row in 0..self.height as usize {
            let start = row * padded_bytes_per_row as usize;
            let end = start + unpadded_bytes_per_row as usize;
            rgba.extend_from_slice(&mapped[start..end]);
        }
        drop(mapped);
        staging.unmap();

        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("create_dir_all({}) failed: {e}", parent.display()))?;
        }
        let file = File::create(path)
            .map_err(|e| format!("create png {} failed: {e}", path.display()))?;
        let writer = BufWriter::new(file);
        let mut png_encoder = png::Encoder::new(writer, self.width, self.height);
        png_encoder.set_color(png::ColorType::Rgba);
        png_encoder.set_depth(png::BitDepth::Eight);
        let mut png_writer = png_encoder
            .write_header()
            .map_err(|e| format!("png write_header failed: {e}"))?;
        png_writer
            .write_image_data(&rgba)
            .map_err(|e| format!("png write_image_data failed: {e}"))?;
        Ok(())
    }
}

fn create_gpu_mesh(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    material_layout: &wgpu::BindGroupLayout,
    sampler: &wgpu::Sampler,
    data: &LoadedMeshData,
) -> GpuMesh {
    let vertex_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some(&format!("mesh-vb-{}", data.asset_id)),
        contents: bytemuck::cast_slice(&data.vertices),
        usage: wgpu::BufferUsages::VERTEX,
    });
    let index_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some(&format!("mesh-ib-{}", data.asset_id)),
        contents: bytemuck::cast_slice(&data.indices),
        usage: wgpu::BufferUsages::INDEX,
    });
    let material_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some(&format!("mesh-mat-{}", data.asset_id)),
        contents: bytemuck::bytes_of(&data.material),
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
    });

    let (tex_w, tex_h, tex_rgba): (u32, u32, &[u8]) = match &data.base_color_rgba {
        Some((w, h, bytes)) => (*w, *h, bytes.as_slice()),
        None => (1, 1, &[255u8, 255, 255, 255]),
    };

    let size = wgpu::Extent3d {
        width: tex_w,
        height: tex_h,
        depth_or_array_layers: 1,
    };
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(&format!("mesh-tex-{}", data.asset_id)),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        tex_rgba,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(4 * tex_w),
            rows_per_image: Some(tex_h),
        },
        size,
    );
    let tex_view = texture.create_view(&wgpu::TextureViewDescriptor::default());

    let material_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some(&format!("mesh-mat-bg-{}", data.asset_id)),
        layout: material_layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: material_buffer.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::TextureView(&tex_view),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::Sampler(sampler),
            },
        ],
    });

    GpuMesh {
        vertex_buffer,
        index_buffer,
        index_count: data.indices.len() as u32,
        _material_buffer: material_buffer,
        _texture: texture,
        material_bind_group,
    }
}

fn create_depth_view(device: &wgpu::Device, width: u32, height: u32) -> wgpu::TextureView {
    let tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("depth-texture"),
        size: wgpu::Extent3d {
            width: width.max(1),
            height: height.max(1),
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: DEPTH_FORMAT,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    });
    tex.create_view(&wgpu::TextureViewDescriptor::default())
}

fn create_offscreen_target(
    device: &wgpu::Device,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
) -> (wgpu::Texture, wgpu::TextureView) {
    let tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("offscreen-color-target"),
        size: wgpu::Extent3d {
            width: width.max(1),
            height: height.max(1),
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
    (tex, view)
}

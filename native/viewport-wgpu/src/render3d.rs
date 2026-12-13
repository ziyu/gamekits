use std::collections::HashMap;

use glam::Mat4;
use wgpu::util::DeviceExt;

use crate::animation::{
    AnimationPoseCommand, MAX_JOINTS_PER_SKIN, MAX_SKIN_POSES, MeshSkinAsset, evaluate_skin_pose,
};
use crate::protocol::{
    BUILTIN_MESH_ID, CAMERA_STRIDE, CameraUniform, INSTANCE_BYTE_SIZE, InstanceRaw, LoadedMeshData,
    LoadedTextureData, MaterialUniform, MeshBatch, RenderFrameStats, SceneLighting, Vertex,
    camera_uniform_from_floats, unit_cube_geometry, unit_rounded_geometry,
};
use crate::render2d::{DrawList2D, Renderer2D};

const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
const INITIAL_GPU_INSTANCE_CAPACITY: usize = 1024;
const ROUNDED_MESH_ID: u32 = u32::MAX;

struct GpuMesh {
    vertex_buffer: wgpu::Buffer,
    index_buffer: wgpu::Buffer,
    index_count: u32,
    _material_buffer: wgpu::Buffer,
    _texture: wgpu::Texture,
    material_bind_group: wgpu::BindGroup,
}

#[derive(Clone, Debug)]
pub struct FramePacket {
    pub clear_color: [f64; 4],
    pub material_preset: String,
    pub lighting: Option<SceneLighting>,
    pub camera_floats: [f32; CAMERA_STRIDE],
    pub instance_bytes: Vec<u8>,
    pub instance_count: usize,
    pub mesh_batches: Vec<MeshBatch>,
    pub animation_poses: Vec<AnimationPoseCommand>,
    pub draw_list_2d: Option<DrawList2D>,
    pub has_3d: bool,
}

impl Default for FramePacket {
    fn default() -> Self {
        let mut camera_floats = [0.0f32; CAMERA_STRIDE];
        camera_floats[0] = 0.0;
        camera_floats[1] = 10.0;
        camera_floats[2] = 20.0;
        camera_floats[3] = 1.0;
        camera_floats[5] = 1.0;
        camera_floats[7] = 16.0 / 9.0;
        camera_floats[9] = 1.0;
        camera_floats[12] = 46.0_f32.to_radians();
        camera_floats[13] = 0.25;
        camera_floats[14] = 480.0;
        camera_floats[15] = 1280.0;
        Self {
            clear_color: [0.04, 0.06, 0.1, 1.0],
            material_preset: "metallic".to_string(),
            lighting: None,
            camera_floats,
            instance_bytes: Vec::new(),
            instance_count: 0,
            mesh_batches: Vec::new(),
            animation_poses: Vec::new(),
            draw_list_2d: None,
            has_3d: false,
        }
    }
}

pub enum ResourceCommand {
    UploadMesh(LoadedMeshData),
    UnloadMesh(u32),
    UploadTexture(LoadedTextureData),
    UnloadTexture(String),
}

/// Unified 3D PBR + GPU Skinning + 2D DrawList wgpu renderer operating on a borrowed target.
pub struct ViewportRenderer {
    pub format: wgpu::TextureFormat,
    width: u32,
    height: u32,
    pipeline_3d: wgpu::RenderPipeline,
    material_bind_group_layout: wgpu::BindGroupLayout,
    default_sampler: wgpu::Sampler,
    meshes: HashMap<u32, GpuMesh>,
    mesh_skins: HashMap<u32, MeshSkinAsset>,
    instance_buffer: wgpu::Buffer,
    instance_capacity: usize,
    camera_buffer: wgpu::Buffer,
    joint_buffer: wgpu::Buffer,
    joint_matrices_cpu: Vec<[[f32; 4]; 4]>,
    camera_bind_group: wgpu::BindGroup,
    depth_view: wgpu::TextureView,
    renderer_2d: Renderer2D,
    frame_count: u64,
}

impl ViewportRenderer {
    pub fn new(
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        color_format: wgpu::TextureFormat,
        width: u32,
        height: u32,
    ) -> Self {
        let width = width.max(1);
        let height = height.max(1);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("gamekits-wgpu-pbr-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader3d.wgsl").into()),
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
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("gamekits-wgpu-pbr-pipeline-layout"),
            bind_group_layouts: &[
                Some(&camera_bind_group_layout),
                Some(&material_bind_group_layout),
            ],
            immediate_size: 0,
        });

        let pipeline_3d = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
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
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                front_face: wgpu::FrontFace::Ccw,
                cull_mode: Some(wgpu::Face::Back),
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: wgpu::StencilState::default(),
                bias: wgpu::DepthBiasState::default(),
            }),
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });

        let instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("gamekits-instance-buffer"),
            size: (INITIAL_GPU_INSTANCE_CAPACITY * INSTANCE_BYTE_SIZE) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let depth_view = create_depth_view(device, width, height);
        let renderer_2d = Renderer2D::new(device, queue, color_format);

        let mut renderer = Self {
            format: color_format,
            width,
            height,
            pipeline_3d,
            material_bind_group_layout,
            default_sampler,
            meshes: HashMap::new(),
            mesh_skins: HashMap::new(),
            instance_buffer,
            instance_capacity: INITIAL_GPU_INSTANCE_CAPACITY,
            camera_buffer,
            joint_buffer,
            joint_matrices_cpu,
            camera_bind_group,
            depth_view,
            renderer_2d,
            frame_count: 0,
        };

        let (cube_verts, cube_indices) = unit_cube_geometry();
        renderer.upload_mesh(
            device,
            queue,
            LoadedMeshData {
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
        renderer
    }

    pub fn apply_resource_command(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        cmd: ResourceCommand,
    ) {
        match cmd {
            ResourceCommand::UploadMesh(mesh) => self.upload_mesh(device, queue, mesh),
            ResourceCommand::UnloadMesh(mesh_id) => {
                if mesh_id != BUILTIN_MESH_ID && mesh_id != ROUNDED_MESH_ID {
                    self.meshes.remove(&mesh_id);
                    self.mesh_skins.remove(&mesh_id);
                }
            }
            ResourceCommand::UploadTexture(tex) => {
                self.renderer_2d.upload_texture(
                    device,
                    queue,
                    tex.asset_id,
                    tex.width,
                    tex.height,
                    &tex.rgba,
                );
            }
            ResourceCommand::UnloadTexture(asset_id) => {
                self.renderer_2d.unload_texture(&asset_id);
            }
        }
    }

    pub fn upload_mesh(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, mesh: LoadedMeshData) {
        let vertex_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(&mesh.asset_id),
            contents: bytemuck::cast_slice(&mesh.vertices),
            usage: wgpu::BufferUsages::VERTEX,
        });
        let index_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(&mesh.asset_id),
            contents: bytemuck::cast_slice(&mesh.indices),
            usage: wgpu::BufferUsages::INDEX,
        });
        let material_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(&mesh.asset_id),
            contents: bytemuck::bytes_of(&mesh.material),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let (tw, th, rgba) = match mesh.base_color_rgba {
            Some((w, h, data)) => (w, h, data),
            None => (1, 1, vec![255, 255, 255, 255]),
        };
        let texture = device.create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some(&mesh.asset_id),
                size: wgpu::Extent3d {
                    width: tw.max(1),
                    height: th.max(1),
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            &rgba,
        );
        let tex_view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let material_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some(&mesh.asset_id),
            layout: &self.material_bind_group_layout,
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
                    resource: wgpu::BindingResource::Sampler(&self.default_sampler),
                },
            ],
        });

        if let Some(skin) = mesh.skin {
            self.mesh_skins.insert(
                mesh.mesh_id,
                MeshSkinAsset {
                    skin,
                    clips: mesh.animations,
                },
            );
        }

        self.meshes.insert(
            mesh.mesh_id,
            GpuMesh {
                vertex_buffer,
                index_buffer,
                index_count: mesh.indices.len() as u32,
                _material_buffer: material_buffer,
                _texture: texture,
                material_bind_group,
            },
        );
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target: &wgpu::TextureView,
        encoder: &mut wgpu::CommandEncoder,
        width: u32,
        height: u32,
        frame: &FramePacket,
    ) -> RenderFrameStats {
        let width = width.max(1);
        let height = height.max(1);
        if width != self.width || height != self.height {
            self.width = width;
            self.height = height;
            self.depth_view = create_depth_view(device, width, height);
        }

        if !self.meshes.contains_key(&ROUNDED_MESH_ID)
            && frame
                .mesh_batches
                .iter()
                .any(|batch| batch.mesh_id == ROUNDED_MESH_ID)
        {
            let (vertices, indices) = unit_rounded_geometry();
            self.upload_mesh(
                device,
                queue,
                LoadedMeshData {
                    mesh_id: ROUNDED_MESH_ID,
                    asset_id: "builtin.rounded".to_string(),
                    vertices,
                    indices,
                    material: MaterialUniform::builtin_default(),
                    base_color_rgba: None,
                    skin: None,
                    animations: Vec::new(),
                },
            );
        }

        let clear = frame
            .lighting
            .as_ref()
            .map(|l| l.clear)
            .unwrap_or(frame.clear_color);
        let clear_wgpu = wgpu::Color {
            r: clear[0],
            g: clear[1],
            b: clear[2],
            a: clear[3],
        };

        let mut draw_calls_3d = 0u32;
        let mut triangles_3d = 0u64;
        let mut did_clear = false;

        if frame.has_3d && frame.instance_count > 0 {
            let mut cam_floats = frame.camera_floats;
            if cam_floats[7] <= 0.01 || !cam_floats[7].is_finite() {
                cam_floats[7] = width as f32 / height as f32;
            }
            let mut cam = camera_uniform_from_floats(
                &cam_floats,
                clear,
                &frame.material_preset,
                !self.format.is_srgb(),
            );
            if let Some(lighting) = &frame.lighting {
                lighting.apply(&mut cam);
            }
            queue.write_buffer(&self.camera_buffer, 0, bytemuck::bytes_of(&cam));

            if !frame.animation_poses.is_empty() {
                for pose in &frame.animation_poses {
                    let slot = pose.pose_slot as usize;
                    if slot >= MAX_SKIN_POSES {
                        continue;
                    }
                    let Some(skin_asset) = self.mesh_skins.get(&pose.mesh_id) else {
                        continue;
                    };
                    let start = slot * MAX_JOINTS_PER_SKIN;
                    let end = start + MAX_JOINTS_PER_SKIN;
                    evaluate_skin_pose(
                        &skin_asset.skin,
                        &skin_asset.clips,
                        &pose.layers,
                        &mut self.joint_matrices_cpu[start..end],
                    );
                }
                queue.write_buffer(
                    &self.joint_buffer,
                    0,
                    bytemuck::cast_slice(&self.joint_matrices_cpu),
                );
            }

            if frame.instance_count > self.instance_capacity {
                self.instance_capacity = frame.instance_count.next_power_of_two();
                self.instance_buffer = device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("gamekits-instance-buffer"),
                    size: (self.instance_capacity * INSTANCE_BYTE_SIZE) as u64,
                    usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
            }

            let byte_len = (frame.instance_count * INSTANCE_BYTE_SIZE).min(frame.instance_bytes.len());
            if byte_len > 0 {
                queue.write_buffer(&self.instance_buffer, 0, &frame.instance_bytes[..byte_len]);
            }

            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("gamekits-3d-pbr-pass"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: target,
                        resolve_target: None,
                        depth_slice: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(clear_wgpu),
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
                    timestamp_writes: None,
                    occlusion_query_set: None,
                    multiview_mask: None,
                });

                pass.set_pipeline(&self.pipeline_3d);
                pass.set_bind_group(0, &self.camera_bind_group, &[]);
                pass.set_vertex_buffer(1, self.instance_buffer.slice(..));

                if frame.mesh_batches.is_empty() {
                    if let Some(mesh) = self.meshes.get(&BUILTIN_MESH_ID) {
                        pass.set_bind_group(1, &mesh.material_bind_group, &[]);
                        pass.set_vertex_buffer(0, mesh.vertex_buffer.slice(..));
                        pass.set_index_buffer(
                            mesh.index_buffer.slice(..),
                            wgpu::IndexFormat::Uint32,
                        );
                        pass.draw_indexed(0..mesh.index_count, 0, 0..(frame.instance_count as u32));
                        draw_calls_3d += 1;
                        triangles_3d +=
                            (mesh.index_count as u64 / 3) * (frame.instance_count as u64);
                    }
                } else {
                    for batch in &frame.mesh_batches {
                        if batch.instance_count == 0 {
                            continue;
                        }
                        let Some(mesh) = self
                            .meshes
                            .get(&batch.mesh_id)
                            .or_else(|| self.meshes.get(&BUILTIN_MESH_ID))
                        else {
                            continue;
                        };
                        let start = batch.first_instance;
                        let end = (start + batch.instance_count).min(frame.instance_count as u32);
                        if end <= start {
                            continue;
                        }
                        pass.set_bind_group(1, &mesh.material_bind_group, &[]);
                        pass.set_vertex_buffer(0, mesh.vertex_buffer.slice(..));
                        pass.set_index_buffer(
                            mesh.index_buffer.slice(..),
                            wgpu::IndexFormat::Uint32,
                        );
                        pass.draw_indexed(0..mesh.index_count, 0, start..end);
                        draw_calls_3d += 1;
                        triangles_3d += (mesh.index_count as u64 / 3) * ((end - start) as u64);
                    }
                }
            }
            did_clear = true;
        }

        let mut draw_calls_2d = 0u32;
        let mut triangles_2d = 0u64;

        if let Some(draw_list) = &frame.draw_list_2d {
            let clear_opt = if did_clear { None } else { Some(clear_wgpu) };
            let (dc2, tri2) = self.renderer_2d.render(
                device,
                queue,
                target,
                encoder,
                self.format,
                width,
                height,
                clear_opt,
                draw_list,
            );
            draw_calls_2d = dc2;
            triangles_2d = tri2;
            did_clear = true;
        }

        if !did_clear {
            let _pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("gamekits-clear-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(clear_wgpu),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
        }

        self.frame_count += 1;
        RenderFrameStats {
            format: format!("{:?}", self.format),
            width,
            height,
            draw_calls_3d,
            draw_calls_2d,
            triangles_3d,
            triangles_2d,
            loaded_meshes: self.meshes.len()
                - 1
                - usize::from(self.meshes.contains_key(&ROUNDED_MESH_ID)),
            loaded_textures: self.renderer_2d.texture_count(),
            frame_count: self.frame_count,
        }
    }
}

fn create_depth_view(device: &wgpu::Device, width: u32, height: u32) -> wgpu::TextureView {
    let tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("gamekits-depth-texture"),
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

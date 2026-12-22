//! Stateless wgpu rendering core: no NSH, VM, window, egui, or swapchain dependency.
pub mod animation;
pub mod gltf_loader;
pub mod protocol;
pub mod render2d;
pub mod render3d;

pub use animation::{
    AnimationClipData, AnimationPoseCommand, AnimationPoseLayerCommand, MAX_JOINTS_PER_SKIN,
    MAX_SKIN_POSES, MeshSkinAsset, SkinData, evaluate_skin_pose,
};
pub use gltf_loader::{decode_image_rgba, decode_svg_rgba, decode_texture_bytes, load_glb_from_bytes};
pub use protocol::{
    BATCH_STRIDE, BUILTIN_MESH_ID, CAMERA_STRIDE, CameraUniform, INSTANCE_BYTE_SIZE,
    INSTANCE_STRIDE, InstanceRaw, LoadedMeshData, LoadedTextureData, MaterialUniform, MeshBatch,
    RenderFrameStats, SceneLighting, Vertex, camera_uniform_from_floats, unit_cube_geometry,
};
pub use render2d::{BatchBuilder2D, ColorRgba, Draw2DCommand, DrawList2D, Viewport2D, fit_viewport};
pub use render3d::{FramePacket, ResourceCommand, ViewportRenderer};

use wgpu::util::DeviceExt;

/// Minimal shader pipeline retained for F1–F4 conformance fixtures (`fixtures/nsh-conformance`).
pub struct Pipeline {
    pub format: wgpu::TextureFormat,
    render: wgpu::RenderPipeline,
    group: wgpu::BindGroup,
    params: wgpu::Buffer,
}

impl Pipeline {
    pub fn new(
        d: &wgpu::Device,
        q: &wgpu::Queue,
        format: wgpu::TextureFormat,
        shader: &str,
    ) -> Self {
        let module = d.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("gamekits.viewport"),
            source: wgpu::ShaderSource::Wgsl(shader.into()),
        });
        let render = d.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("gamekits.viewport"),
            layout: None,
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs"),
                buffers: &[],
                compilation_options: Default::default(),
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs"),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: Default::default(),
            }),
            multiview_mask: None,
            cache: None,
        });
        let texture = d.create_texture_with_data(
            q,
            &wgpu::TextureDescriptor {
                label: Some("gamekits.viewport.tile"),
                size: wgpu::Extent3d {
                    width: 2,
                    height: 2,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::R8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            &[255, 0, 0, 255],
        );
        let params = d.create_buffer(&wgpu::BufferDescriptor {
            label: Some("gamekits.viewport.params"),
            size: 16,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let group = d.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("gamekits.viewport.group"),
            layout: &render.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: params.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(
                        &texture.create_view(&Default::default()),
                    ),
                },
            ],
        });
        Self {
            format,
            render,
            group,
            params,
        }
    }

    pub fn draw(
        &self,
        q: &wgpu::Queue,
        view: &wgpu::TextureView,
        encoder: &mut wgpu::CommandEncoder,
        uniforms: [f32; 4],
        count: u32,
    ) {
        q.write_buffer(
            &self.params,
            0,
            uniforms.map(f32::to_ne_bytes).as_flattened(),
        );
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("gamekits.viewport"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color {
                        r: 0.07,
                        g: 0.11,
                        b: 0.15,
                        a: 1.0,
                    }),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.render);
        pass.set_bind_group(0, &self.group, &[]);
        pass.draw(0..count, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use glam::{Mat4, Quat, Vec3};

    #[test]
    fn instance_and_vertex_abi_sizes_match_driver_wgpu() {
        assert_eq!(std::mem::size_of::<InstanceRaw>(), INSTANCE_BYTE_SIZE);
        assert_eq!(INSTANCE_BYTE_SIZE, 64);
        let (verts, indices) = unit_cube_geometry();
        assert_eq!(verts.len(), 24);
        assert_eq!(indices.len(), 36);
    }

    #[test]
    fn draw_list_2d_tessellates_primitives_and_concave_polygons() {
        let list = DrawList2D {
            viewport: Viewport2D {
                logical_width: 800.0,
                logical_height: 600.0,
                camera_x: 400.0,
                camera_y: 300.0,
                zoom: 1.0,
                background_color: [0.05, 0.08, 0.12, 1.0],
            },
            commands: vec![
                Draw2DCommand::Rect {
                    x: 20.0,
                    y: 20.0,
                    w: 120.0,
                    h: 60.0,
                    fill: Some([0.2, 0.6, 0.9, 1.0]),
                    stroke: Some([1.0, 1.0, 1.0, 1.0]),
                    stroke_width: Some(2.0),
                    rounding: Some(8.0),
                    rotation: None,
                },
                Draw2DCommand::Circle {
                    x: 220.0,
                    y: 120.0,
                    radius: 30.0,
                    fill: Some([0.9, 0.4, 0.2, 1.0]),
                    stroke: None,
                    stroke_width: None,
                },
                Draw2DCommand::Polygon {
                    points: vec![[300.0, 100.0], [380.0, 100.0], [340.0, 130.0], [380.0, 170.0], [300.0, 170.0]],
                    fill: Some([0.3, 0.8, 0.4, 1.0]),
                    stroke: None,
                    stroke_width: None,
                    closed: Some(true),
                },
                Draw2DCommand::Text {
                    x: 400.0,
                    y: 300.0,
                    text: "TINY CAMP".to_string(),
                    color: [1.0, 1.0, 1.0, 1.0],
                    size: Some(14.0),
                    align: Some("center".to_string()),
                    bold: Some(true),
                    bg_color: Some([0.0, 0.0, 0.0, 0.5]),
                },
                Draw2DCommand::Sprite {
                    asset_id: "worker.atlas".to_string(),
                    uv: Some([0.0, 0.0, 0.5, 0.5]),
                    x: 500.0,
                    y: 200.0,
                    w: 48.0,
                    h: 48.0,
                    tint: None,
                    rotation: Some(0.25),
                },
            ],
        };
        let mut builder = BatchBuilder2D::default();
        let fit = builder.tessellate(1600.0, 1200.0, &list);
        assert!((fit.scale - 2.0).abs() < 1e-4);
        assert!(builder.vertices.len() > 40);
        assert_eq!(builder.batches.len(), 2);
        assert_eq!(builder.batches[0].texture_id, None);
        assert_eq!(builder.batches[1].texture_id.as_deref(), Some("worker.atlas"));
    }

    #[test]
    fn skinning_evaluator_blends_replace_and_additive_layers() {
        let skin = SkinData {
            joint_names: vec!["root".into(), "arm".into()],
            joint_parents: vec![None, Some(0)],
            bind_translations: vec![Vec3::ZERO, Vec3::new(0.0, 2.0, 0.0)],
            bind_rotations: vec![Quat::IDENTITY, Quat::IDENTITY],
            bind_scales: vec![Vec3::ONE, Vec3::ONE],
            inverse_bind_matrices: vec![
                Mat4::IDENTITY,
                Mat4::from_translation(Vec3::new(0.0, -2.0, 0.0)),
            ],
        };
        let clips = vec![AnimationClipData {
            name: "walk".into(),
            duration_sec: 1.0,
            channels: vec![animation::JointChannel {
                joint_index: 1,
                times: vec![0.0, 1.0],
                values: animation::ChannelValues::Translation(vec![
                    Vec3::new(0.0, 2.0, 0.0),
                    Vec3::new(0.0, 4.0, 0.0),
                ]),
            }],
        }];
        let mut out = [Mat4::IDENTITY.to_cols_array_2d(); MAX_JOINTS_PER_SKIN];
        evaluate_skin_pose(
            &skin,
            &clips,
            &[AnimationPoseLayerCommand {
                clip_name: "walk".into(),
                time_sec: 0.5,
                weight: 1.0,
                mode: "replace".into(),
            }],
            &mut out,
        );
        // At t=0.5 translation is y=3.0; multiplied by IBM (-2.0) gives delta y=+1.0.
        assert!((out[1][3][1] - 1.0).abs() < 1e-4);
    }

    #[test]
    fn decodes_svg_and_raw_rgba_textures() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#ff0000"/></svg>"##;
        let tex = decode_texture_bytes("icon.red", svg, "image/svg+xml", 0, 0).expect("svg decode");
        assert_eq!((tex.width, tex.height), (16, 16));
        assert_eq!(&tex.rgba[0..4], &[255, 0, 0, 255]);

        let raw = vec![10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255];
        let raw_tex = decode_texture_bytes("raw.2x2", &raw, "image/rgba", 2, 2).expect("rgba decode");
        assert_eq!(raw_tex.rgba.len(), 16);
    }
}

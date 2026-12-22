use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};
use serde::{Deserialize, Serialize};

use crate::animation::{AnimationClipData, SkinData};

pub const INSTANCE_STRIDE: usize = 16;
pub const INSTANCE_BYTE_SIZE: usize = INSTANCE_STRIDE * std::mem::size_of::<f32>();
pub const CAMERA_STRIDE: usize = 16;
pub const BATCH_STRIDE: usize = 3;
pub const BUILTIN_MESH_ID: u32 = 0;

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct Vertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub uv: [f32; 2],
    pub joints: [u32; 4],
    pub weights: [f32; 4],
}

impl Vertex {
    pub const ATTRIBS: [wgpu::VertexAttribute; 5] = wgpu::vertex_attr_array![
        0 => Float32x3,
        1 => Float32x3,
        2 => Float32x2,
        7 => Uint32x4,
        8 => Float32x4,
    ];

    pub fn desc() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Vertex>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &Self::ATTRIBS,
        }
    }
}

/// Exact 64-byte layout matching TS Float32Array (WGPU_INSTANCE_STRIDE = 16).
#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct InstanceRaw {
    pub pos_kind: [f32; 4],
    pub rot_vis: [f32; 4],
    pub scale_emissive: [f32; 4],
    pub color: [f32; 4],
}

impl InstanceRaw {
    pub const ATTRIBS: [wgpu::VertexAttribute; 4] = wgpu::vertex_attr_array![
        3 => Float32x4,
        4 => Float32x4,
        5 => Float32x4,
        6 => Float32x4,
    ];

    pub fn desc() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: INSTANCE_BYTE_SIZE as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &Self::ATTRIBS,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct CameraUniform {
    pub view_proj: [[f32; 4]; 4],
    pub camera_pos: [f32; 4],
    pub light_dir: [f32; 4],
    pub fill_light_dir: [f32; 4],
    pub sky_color: [f32; 4],
    pub ground_color: [f32; 4],
    pub fog_color: [f32; 4],
    /// x = metallic override (-1 = use material), y = roughness override (-1 = use material),
    /// z = emissive boost multiplier, w = output_srgb_encode (1.0 when target is non-sRGB)
    pub material_override: [f32; 4],
    pub key_radiance: [f32; 4],
    pub fill_radiance: [f32; 4],
    pub fog_range: [f32; 4],
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneLighting {
    pub clear: [f64; 4],
    pub key_direction: [f32; 4],
    pub fill_direction: [f32; 4],
    pub key_color: [f32; 4],
    pub fill_color: [f32; 4],
    pub sky: [f32; 4],
    pub ground: [f32; 4],
    pub fog: [f32; 4],
    pub fog_range: [f32; 4],
}

impl SceneLighting {
    pub fn apply(&self, cam: &mut CameraUniform) {
        cam.light_dir = self.key_direction;
        cam.fill_light_dir = self.fill_direction;
        cam.key_radiance = self.key_color;
        cam.fill_radiance = self.fill_color;
        cam.sky_color = self.sky;
        cam.ground_color = self.ground;
        cam.fog_color = self.fog;
        cam.fog_range = self.fog_range;
    }
}

impl Default for CameraUniform {
    fn default() -> Self {
        let mut floats = [0.0f32; CAMERA_STRIDE];
        floats[1] = 20.0;
        floats[2] = 36.0;
        floats[3] = 1.0;
        floats[5] = 3.4;
        floats[7] = 16.0 / 9.0;
        floats[9] = 1.0;
        floats[12] = 46.0_f32.to_radians();
        floats[13] = 0.25;
        floats[14] = 480.0;
        floats[15] = 1280.0;
        camera_uniform_from_floats(&floats, [0.035, 0.052, 0.088, 1.0], "metallic", false)
    }
}

pub fn material_override_for_preset(preset: &str, encode_srgb: bool) -> [f32; 4] {
    let srgb = if encode_srgb { 1.0 } else { 0.0 };
    match preset {
        "matte" => [0.08, 0.78, 0.7, srgb],
        "neon" => [0.65, 0.18, 2.1, srgb],
        _ => [-1.0, -1.0, 1.0, srgb],
    }
}

pub fn camera_uniform_from_floats(
    data: &[f32; CAMERA_STRIDE],
    clear_color: [f64; 4],
    material_preset: &str,
    encode_srgb: bool,
) -> CameraUniform {
    let eye = Vec3::new(data[0], data[1], data[2]);
    let zoom = data[3].max(0.01);
    let target = Vec3::new(data[4], data[5], data[6]);
    let aspect = if data[7].is_finite() && data[7] > 0.01 {
        data[7]
    } else {
        16.0 / 9.0
    };
    let mut up = Vec3::new(data[8], data[9], data[10]);
    if up.length_squared() < 1e-6 {
        up = Vec3::Y;
    } else {
        up = up.normalize();
    }
    let proj_kind = data[11];
    let fov_or_height = data[12];
    let near = data[13].max(0.01);
    let far = data[14].max(near + 1.0);

    let view = Mat4::look_at_rh(eye, target, up);
    let proj = if proj_kind < 0.5 {
        let base_half_tan = (fov_or_height.clamp(0.05, 3.0) * 0.5).tan();
        let effective_fov = 2.0 * (base_half_tan / zoom).atan();
        Mat4::perspective_rh(effective_fov, aspect, near, far)
    } else {
        let half_h = (fov_or_height.max(0.1) * 0.5) / zoom;
        let half_w = half_h * aspect;
        Mat4::orthographic_rh(-half_w, half_w, -half_h, half_h, near, far)
    };

    let light_dir = Vec3::new(0.48, 0.78, 0.40).normalize();
    let fill_light_dir = Vec3::new(-0.62, 0.35, -0.70).normalize();

    CameraUniform {
        view_proj: (proj * view).to_cols_array_2d(),
        camera_pos: [eye.x, eye.y, eye.z, 1.0],
        light_dir: [light_dir.x, light_dir.y, light_dir.z, 0.0],
        fill_light_dir: [fill_light_dir.x, fill_light_dir.y, fill_light_dir.z, 0.0],
        sky_color: [0.34, 0.50, 0.76, 1.0],
        ground_color: [0.08, 0.10, 0.14, 1.0],
        fog_color: [
            clear_color[0] as f32,
            clear_color[1] as f32,
            clear_color[2] as f32,
            1.0,
        ],
        material_override: material_override_for_preset(material_preset, encode_srgb),
        key_radiance: [3.4, 3.15, 2.85, 0.0],
        fill_radiance: [0.85, 1.35, 1.95, 0.0],
        fog_range: [88.0, 185.0, 0.72, 0.0],
    }
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct MaterialUniform {
    pub base_color_factor: [f32; 4],
    /// x = metallic, y = roughness, z = emissive_strength, w = is_builtin (1.0 or 0.0)
    pub metallic_roughness_flags: [f32; 4],
    pub emissive_factor: [f32; 4],
}

impl MaterialUniform {
    pub fn builtin_default() -> Self {
        Self {
            base_color_factor: [1.0, 1.0, 1.0, 1.0],
            metallic_roughness_flags: [0.32, 0.42, 1.0, 1.0],
            emissive_factor: [0.0, 0.0, 0.0, 0.0],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MeshBatch {
    pub mesh_id: u32,
    pub first_instance: u32,
    pub instance_count: u32,
}

#[derive(Clone, Debug)]
pub struct LoadedMeshData {
    pub mesh_id: u32,
    pub asset_id: String,
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
    pub material: MaterialUniform,
    pub base_color_rgba: Option<(u32, u32, Vec<u8>)>,
    pub skin: Option<SkinData>,
    pub animations: Vec<AnimationClipData>,
}

#[derive(Clone, Debug)]
pub struct LoadedTextureData {
    pub asset_id: String,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderFrameStats {
    pub format: String,
    pub width: u32,
    pub height: u32,
    pub draw_calls_3d: u32,
    pub draw_calls_2d: u32,
    pub triangles_3d: u64,
    pub triangles_2d: u64,
    pub loaded_meshes: usize,
    pub loaded_textures: usize,
    pub frame_count: u64,
}

/// Unit cube with per-face outward normals and UVs (24 vertices, 36 indices).
pub fn unit_cube_geometry() -> (Vec<Vertex>, Vec<u32>) {
    let j = [0u32; 4];
    let w = [1.0f32, 0.0, 0.0, 0.0];
    let faces: [([f32; 3], [[f32; 3]; 4]); 6] = [
        (
            [0.0, 0.0, 1.0],
            [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]],
        ),
        (
            [0.0, 0.0, -1.0],
            [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]],
        ),
        (
            [0.0, 1.0, 0.0],
            [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]],
        ),
        (
            [0.0, -1.0, 0.0],
            [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]],
        ),
        (
            [1.0, 0.0, 0.0],
            [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]],
        ),
        (
            [-1.0, 0.0, 0.0],
            [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]],
        ),
    ];
    let uvs = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
    let mut vertices = Vec::with_capacity(24);
    let mut indices = Vec::with_capacity(36);
    for (face_idx, (normal, corners)) in faces.iter().enumerate() {
        let base = (face_idx * 4) as u32;
        for (corner, uv) in corners.iter().zip(uvs.iter()) {
            vertices.push(Vertex {
                position: *corner,
                normal: *normal,
                uv: *uv,
                joints: j,
                weights: w,
            });
        }
        indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
    (vertices, indices)
}

/// Two hemispheres with separate equators. The vertex shader can separate the
/// equators to make the cylindrical section of a capsule.
pub(crate) fn unit_rounded_geometry() -> (Vec<Vertex>, Vec<u32>) {
    const RINGS: u32 = 14;
    const SEGMENTS: u32 = 24;
    let stride = SEGMENTS + 1;
    let mut vertices = Vec::with_capacity((RINGS * stride) as usize);
    let mut indices = Vec::with_capacity(((RINGS - 1) * SEGMENTS * 6) as usize);
    for ring in 0..RINGS {
        let latitude_step = if ring < 7 {
            ring as f32 - 6.0
        } else {
            ring as f32 - 7.0
        };
        let (y, radius) = (latitude_step * std::f32::consts::FRAC_PI_2 / 6.0).sin_cos();
        for segment in 0..=SEGMENTS {
            let u = segment as f32 / SEGMENTS as f32;
            let (z, x) = (u * std::f32::consts::TAU).sin_cos();
            vertices.push(Vertex {
                position: [0.5 * radius * x, 0.5 * y, 0.5 * radius * z],
                normal: [radius * x, y, radius * z],
                uv: [u, if ring < 7 { 0.0 } else { 1.0 }],
                joints: [0; 4],
                weights: [1.0, 0.0, 0.0, 0.0],
            });
            if ring + 1 < RINGS && segment < SEGMENTS {
                let a = ring * stride + segment;
                let b = a + stride;
                indices.extend_from_slice(&[a, b, a + 1, a + 1, b, b + 1]);
            }
        }
    }
    (vertices, indices)
}

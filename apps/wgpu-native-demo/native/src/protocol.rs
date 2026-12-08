use std::collections::HashMap;
use std::path::PathBuf;

use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};
use serde::Deserialize;

use crate::animation::{AnimationClipData, AnimationPoseCommand, MeshSkinAsset, SkinData};
use crate::audio::NativeAudioHost;
use crate::save_store::NativeSaveStore;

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
    /// z = emissive boost multiplier, w = unused
    pub material_override: [f32; 4],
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
        camera_uniform_from_floats(&floats, [0.035, 0.052, 0.088, 1.0], "metallic")
    }
}

pub fn material_override_for_preset(preset: &str) -> [f32; 4] {
    match preset {
        "matte" => [0.08, 0.78, 0.7, 0.0],
        "neon" => [0.65, 0.18, 2.1, 0.0],
        _ => [-1.0, -1.0, 1.0, 0.0], // "metallic": use glTF PBR material directly
    }
}

pub fn camera_uniform_from_floats(
    data: &[f32; CAMERA_STRIDE],
    clear_color: [f64; 4],
    material_preset: &str,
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
        material_override: material_override_for_preset(material_preset),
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

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiMetricsSnapshot {
    #[serde(default)]
    pub fps: f64,
    #[serde(default)]
    pub js_tick_ms: f64,
    #[serde(default)]
    pub sync_ms: f64,
    #[serde(default)]
    pub gpu_ms: f64,
    #[serde(default)]
    pub total_ms: f64,
    #[serde(default)]
    pub draw_calls: u32,
    #[serde(default)]
    pub triangles: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiPanelSnapshot {
    pub id: String,
    pub title: String,
    pub visible: bool,
    #[serde(default)]
    #[allow(dead_code)]
    pub focused: bool,
    pub engine_name: String,
    pub gpu_backend: String,
    pub entity_count: usize,
    #[serde(default)]
    pub entity_presets: Vec<usize>,
    pub paused: bool,
    pub model_mode: String,
    pub material_preset: String,
    #[serde(default)]
    #[allow(dead_code)]
    pub loaded_meshes: Vec<String>,
    #[serde(default)]
    pub metrics: UiMetricsSnapshot,
    #[serde(default)]
    pub focus_scope: String,
    #[serde(default)]
    pub last_action: Option<String>,
    #[serde(default)]
    pub animator_state: String,
    #[serde(default)]
    pub footstep_markers: u64,
    #[serde(default)]
    pub audio_mode: String,
    #[serde(default)]
    pub audio_sfx_count: u64,
    #[serde(default)]
    pub audio_bgm_enabled: bool,
    #[serde(default)]
    pub audio_muted: bool,
    #[serde(default = "default_audio_volume")]
    pub audio_volume: f32,
    #[serde(default)]
    pub save_status: Option<String>,
}

fn default_audio_volume() -> f32 {
    0.8
}

#[derive(Clone, Debug)]
pub struct NativeInputEvent {
    pub kind: &'static str,
    pub code: Option<String>,
    pub button: Option<u32>,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub dx: Option<f64>,
    pub dy: Option<f64>,
    pub wheel_delta: Option<f64>,
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub meta: bool,
    pub timestamp: f64,
}

pub struct SharedFrameState {
    pub engine_name: String,
    pub backend_name: String,
    pub assets_dir: PathBuf,
    pub width: u32,
    pub height: u32,
    pub clear_color: [f64; 4],
    pub camera_floats: [f32; CAMERA_STRIDE],
    pub instance_bytes: Vec<u8>,
    pub instance_count: usize,
    pub mesh_batches: Vec<MeshBatch>,
    pub next_mesh_id: u32,
    pub pending_mesh_uploads: Vec<LoadedMeshData>,
    pub pending_mesh_unloads: Vec<u32>,
    pub mesh_skins: HashMap<u32, MeshSkinAsset>,
    pub animation_poses: Vec<AnimationPoseCommand>,
    pub skin_poses_dirty: bool,
    pub audio: NativeAudioHost,
    pub save_store: NativeSaveStore,
    pub material_preset: String,
    pub ui_snapshot: Option<UiPanelSnapshot>,
    pub pending_ui_actions: Vec<String>,
    pub frame_dirty: bool,
    pub pending_title: Option<String>,
    pub pending_inputs: Vec<NativeInputEvent>,
    pub last_sync_ns: u64,
    pub submit_calls_this_step: u32,
    pub disposed: bool,
}

impl SharedFrameState {
    pub fn new(
        engine_name: String,
        backend_name: String,
        assets_dir: PathBuf,
        save_dir: PathBuf,
        headless: bool,
        width: u32,
        height: u32,
    ) -> Self {
        let mut camera_floats = [0.0f32; CAMERA_STRIDE];
        camera_floats[0] = 2.8;
        camera_floats[1] = 8.6;
        camera_floats[2] = 24.5;
        camera_floats[3] = 1.0;
        camera_floats[4] = 1.2;
        camera_floats[5] = 3.2;
        camera_floats[6] = 6.0;
        camera_floats[7] = (width as f32) / (height.max(1) as f32);
        camera_floats[9] = 1.0;
        camera_floats[12] = 46.0_f32.to_radians();
        camera_floats[13] = 0.25;
        camera_floats[14] = 480.0;
        camera_floats[15] = width as f32;

        Self {
            engine_name,
            backend_name,
            assets_dir,
            width,
            height,
            clear_color: [0.035, 0.052, 0.088, 1.0],
            camera_floats,
            instance_bytes: Vec::with_capacity(5120 * INSTANCE_BYTE_SIZE),
            instance_count: 0,
            mesh_batches: Vec::with_capacity(8),
            next_mesh_id: 1,
            pending_mesh_uploads: Vec::new(),
            pending_mesh_unloads: Vec::new(),
            mesh_skins: HashMap::new(),
            animation_poses: Vec::new(),
            skin_poses_dirty: false,
            audio: NativeAudioHost::new(headless),
            save_store: NativeSaveStore::new(save_dir),
            material_preset: "metallic".to_string(),
            ui_snapshot: None,
            pending_ui_actions: Vec::new(),
            frame_dirty: false,
            pending_title: None,
            pending_inputs: Vec::with_capacity(64),
            last_sync_ns: 0,
            submit_calls_this_step: 0,
            disposed: false,
        }
    }

    pub fn alloc_mesh_id(&mut self) -> u32 {
        let id = self.next_mesh_id;
        self.next_mesh_id += 1;
        id
    }
}

/// Unit cube with per-face outward normals and UVs (24 vertices, 36 indices).
pub fn unit_cube_geometry() -> (Vec<Vertex>, Vec<u32>) {
    let j = [0u32; 4];
    let w = [1.0f32, 0.0, 0.0, 0.0];
    let vertices = vec![
        // +Z front
        Vertex { position: [-0.5, -0.5,  0.5], normal: [ 0.0,  0.0,  1.0], uv: [0.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5, -0.5,  0.5], normal: [ 0.0,  0.0,  1.0], uv: [1.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5,  0.5,  0.5], normal: [ 0.0,  0.0,  1.0], uv: [1.0, 1.0], joints: j, weights: w },
        Vertex { position: [-0.5,  0.5,  0.5], normal: [ 0.0,  0.0,  1.0], uv: [0.0, 1.0], joints: j, weights: w },
        // -Z back
        Vertex { position: [ 0.5, -0.5, -0.5], normal: [ 0.0,  0.0, -1.0], uv: [0.0, 0.0], joints: j, weights: w },
        Vertex { position: [-0.5, -0.5, -0.5], normal: [ 0.0,  0.0, -1.0], uv: [1.0, 0.0], joints: j, weights: w },
        Vertex { position: [-0.5,  0.5, -0.5], normal: [ 0.0,  0.0, -1.0], uv: [1.0, 1.0], joints: j, weights: w },
        Vertex { position: [ 0.5,  0.5, -0.5], normal: [ 0.0,  0.0, -1.0], uv: [0.0, 1.0], joints: j, weights: w },
        // +X right
        Vertex { position: [ 0.5, -0.5,  0.5], normal: [ 1.0,  0.0,  0.0], uv: [0.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5, -0.5, -0.5], normal: [ 1.0,  0.0,  0.0], uv: [1.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5,  0.5, -0.5], normal: [ 1.0,  0.0,  0.0], uv: [1.0, 1.0], joints: j, weights: w },
        Vertex { position: [ 0.5,  0.5,  0.5], normal: [ 1.0,  0.0,  0.0], uv: [0.0, 1.0], joints: j, weights: w },
        // -X left
        Vertex { position: [-0.5, -0.5, -0.5], normal: [-1.0,  0.0,  0.0], uv: [0.0, 0.0], joints: j, weights: w },
        Vertex { position: [-0.5, -0.5,  0.5], normal: [-1.0,  0.0,  0.0], uv: [1.0, 0.0], joints: j, weights: w },
        Vertex { position: [-0.5,  0.5,  0.5], normal: [-1.0,  0.0,  0.0], uv: [1.0, 1.0], joints: j, weights: w },
        Vertex { position: [-0.5,  0.5, -0.5], normal: [-1.0,  0.0,  0.0], uv: [0.0, 1.0], joints: j, weights: w },
        // +Y top
        Vertex { position: [-0.5,  0.5,  0.5], normal: [ 0.0,  1.0,  0.0], uv: [0.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5,  0.5,  0.5], normal: [ 0.0,  1.0,  0.0], uv: [1.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5,  0.5, -0.5], normal: [ 0.0,  1.0,  0.0], uv: [1.0, 1.0], joints: j, weights: w },
        Vertex { position: [-0.5,  0.5, -0.5], normal: [ 0.0,  1.0,  0.0], uv: [0.0, 1.0], joints: j, weights: w },
        // -Y bottom
        Vertex { position: [-0.5, -0.5, -0.5], normal: [ 0.0, -1.0,  0.0], uv: [0.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5, -0.5, -0.5], normal: [ 0.0, -1.0,  0.0], uv: [1.0, 0.0], joints: j, weights: w },
        Vertex { position: [ 0.5, -0.5,  0.5], normal: [ 0.0, -1.0,  0.0], uv: [1.0, 1.0], joints: j, weights: w },
        Vertex { position: [-0.5, -0.5,  0.5], normal: [ 0.0, -1.0,  0.0], uv: [0.0, 1.0], joints: j, weights: w },
    ];

    let mut indices = Vec::with_capacity(36);
    for face in 0..6u32 {
        let base = face * 4;
        indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
    (vertices, indices)
}

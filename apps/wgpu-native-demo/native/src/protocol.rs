use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};

pub const INSTANCE_STRIDE: usize = 16;
pub const INSTANCE_BYTE_SIZE: usize = INSTANCE_STRIDE * std::mem::size_of::<f32>();
pub const CAMERA_STRIDE: usize = 16;

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct Vertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
}

impl Vertex {
    pub const ATTRIBS: [wgpu::VertexAttribute; 2] = wgpu::vertex_attr_array![
        0 => Float32x3,
        1 => Float32x3,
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
        2 => Float32x4,
        3 => Float32x4,
        4 => Float32x4,
        5 => Float32x4,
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
    pub sky_color: [f32; 4],
    pub fog_color: [f32; 4],
}

impl Default for CameraUniform {
    fn default() -> Self {
        let mut floats = [0.0f32; CAMERA_STRIDE];
        floats[0] = 0.0;
        floats[1] = 22.0;
        floats[2] = 36.0;
        floats[3] = 1.0;
        floats[7] = 16.0 / 9.0;
        floats[9] = 1.0;
        floats[12] = 50.0_f32.to_radians();
        floats[13] = 0.1;
        floats[14] = 500.0;
        floats[15] = 1280.0;
        camera_uniform_from_floats(&floats, [0.05, 0.07, 0.11, 1.0])
    }
}

pub fn camera_uniform_from_floats(data: &[f32; CAMERA_STRIDE], clear_color: [f64; 4]) -> CameraUniform {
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

    let light_dir = Vec3::new(0.45, 0.82, 0.36).normalize();

    CameraUniform {
        view_proj: (proj * view).to_cols_array_2d(),
        camera_pos: [eye.x, eye.y, eye.z, 1.0],
        light_dir: [light_dir.x, light_dir.y, light_dir.z, 0.0],
        sky_color: [0.36, 0.48, 0.68, 1.0],
        fog_color: [
            clear_color[0] as f32,
            clear_color[1] as f32,
            clear_color[2] as f32,
            1.0,
        ],
    }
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
    pub backend_name: String,
    pub width: u32,
    pub height: u32,
    pub clear_color: [f64; 4],
    pub camera_floats: [f32; CAMERA_STRIDE],
    pub instance_bytes: Vec<u8>,
    pub instance_count: usize,
    pub frame_dirty: bool,
    pub pending_title: Option<String>,
    pub pending_inputs: Vec<NativeInputEvent>,
    pub last_sync_ns: u64,
    pub submit_calls_this_step: u32,
    pub disposed: bool,
}

impl SharedFrameState {
    pub fn new(backend_name: String, width: u32, height: u32) -> Self {
        let mut camera_floats = [0.0f32; CAMERA_STRIDE];
        camera_floats[1] = 22.0;
        camera_floats[2] = 36.0;
        camera_floats[3] = 1.0;
        camera_floats[7] = (width as f32) / (height.max(1) as f32);
        camera_floats[9] = 1.0;
        camera_floats[12] = 50.0_f32.to_radians();
        camera_floats[13] = 0.1;
        camera_floats[14] = 500.0;
        camera_floats[15] = width as f32;

        Self {
            backend_name,
            width,
            height,
            clear_color: [0.05, 0.07, 0.11, 1.0],
            camera_floats,
            instance_bytes: Vec::with_capacity(5120 * INSTANCE_BYTE_SIZE),
            instance_count: 0,
            frame_dirty: false,
            pending_title: None,
            pending_inputs: Vec::with_capacity(64),
            last_sync_ns: 0,
            submit_calls_this_step: 0,
            disposed: false,
        }
    }
}

/// Unit cube with per-face outward normals (24 vertices, 36 indices).
pub fn unit_cube_geometry() -> (Vec<Vertex>, Vec<u16>) {
    let vertices = vec![
        // +Z front
        Vertex { position: [-0.5, -0.5,  0.5], normal: [ 0.0,  0.0,  1.0] },
        Vertex { position: [ 0.5, -0.5,  0.5], normal: [ 0.0,  0.0,  1.0] },
        Vertex { position: [ 0.5,  0.5,  0.5], normal: [ 0.0,  0.0,  1.0] },
        Vertex { position: [-0.5,  0.5,  0.5], normal: [ 0.0,  0.0,  1.0] },
        // -Z back
        Vertex { position: [ 0.5, -0.5, -0.5], normal: [ 0.0,  0.0, -1.0] },
        Vertex { position: [-0.5, -0.5, -0.5], normal: [ 0.0,  0.0, -1.0] },
        Vertex { position: [-0.5,  0.5, -0.5], normal: [ 0.0,  0.0, -1.0] },
        Vertex { position: [ 0.5,  0.5, -0.5], normal: [ 0.0,  0.0, -1.0] },
        // +X right
        Vertex { position: [ 0.5, -0.5,  0.5], normal: [ 1.0,  0.0,  0.0] },
        Vertex { position: [ 0.5, -0.5, -0.5], normal: [ 1.0,  0.0,  0.0] },
        Vertex { position: [ 0.5,  0.5, -0.5], normal: [ 1.0,  0.0,  0.0] },
        Vertex { position: [ 0.5,  0.5,  0.5], normal: [ 1.0,  0.0,  0.0] },
        // -X left
        Vertex { position: [-0.5, -0.5, -0.5], normal: [-1.0,  0.0,  0.0] },
        Vertex { position: [-0.5, -0.5,  0.5], normal: [-1.0,  0.0,  0.0] },
        Vertex { position: [-0.5,  0.5,  0.5], normal: [-1.0,  0.0,  0.0] },
        Vertex { position: [-0.5,  0.5, -0.5], normal: [-1.0,  0.0,  0.0] },
        // +Y top
        Vertex { position: [-0.5,  0.5,  0.5], normal: [ 0.0,  1.0,  0.0] },
        Vertex { position: [ 0.5,  0.5,  0.5], normal: [ 0.0,  1.0,  0.0] },
        Vertex { position: [ 0.5,  0.5, -0.5], normal: [ 0.0,  1.0,  0.0] },
        Vertex { position: [-0.5,  0.5, -0.5], normal: [ 0.0,  1.0,  0.0] },
        // -Y bottom
        Vertex { position: [-0.5, -0.5, -0.5], normal: [ 0.0, -1.0,  0.0] },
        Vertex { position: [ 0.5, -0.5, -0.5], normal: [ 0.0, -1.0,  0.0] },
        Vertex { position: [ 0.5, -0.5,  0.5], normal: [ 0.0, -1.0,  0.0] },
        Vertex { position: [-0.5, -0.5,  0.5], normal: [ 0.0, -1.0,  0.0] },
    ];

    let mut indices = Vec::with_capacity(36);
    for face in 0..6u16 {
        let base = face * 4;
        indices.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
    (vertices, indices)
}

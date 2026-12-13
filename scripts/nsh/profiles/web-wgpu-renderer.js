// WebGPU 3D PBR + Skinning + 2D DrawList renderer for NSH Web (`gamekits.wgpu`).
// Shares exact WGSL lighting/skinning math and DrawList2D projection with `native/viewport-wgpu`.

const SHADER_3D = `
struct CameraUniform {
    view_proj: mat4x4<f32>,
    camera_pos: vec4<f32>,
    light_dir: vec4<f32>,
    fill_light_dir: vec4<f32>,
    sky_color: vec4<f32>,
    ground_color: vec4<f32>,
    fog_color: vec4<f32>,
    material_override: vec4<f32>,
    key_radiance: vec4<f32>,
    fill_radiance: vec4<f32>,
    fog_range: vec4<f32>,
}
struct MaterialUniform {
    base_color_factor: vec4<f32>,
    metallic_roughness_flags: vec4<f32>,
    emissive_factor: vec4<f32>,
}
@group(0) @binding(0) var<uniform> camera: CameraUniform;
@group(0) @binding(1) var<storage, read> joint_matrices: array<mat4x4<f32>>;
@group(1) @binding(0) var<uniform> material: MaterialUniform;
@group(1) @binding(1) var base_color_tex: texture_2d<f32>;
@group(1) @binding(2) var base_color_sampler: sampler;

struct VertexInput {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(7) joints: vec4<u32>,
    @location(8) weights: vec4<f32>,
}
struct InstanceInput {
    @location(3) pos_kind: vec4<f32>,
    @location(4) rot_vis: vec4<f32>,
    @location(5) scale_emissive: vec4<f32>,
    @location(6) color: vec4<f32>,
}
struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) world_normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) color: vec4<f32>,
    @location(4) surface_info: vec4<f32>,
}
const PI: f32 = 3.14159265359;
fn euler_xyz_matrix(r: vec3<f32>) -> mat3x3<f32> {
    let cx = cos(r.x); let sx = sin(r.x);
    let cy = cos(r.y); let sy = sin(r.y);
    let cz = cos(r.z); let sz = sin(r.z);
    let rx = mat3x3<f32>(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, cx, sx), vec3<f32>(0.0, -sx, cx));
    let ry = mat3x3<f32>(vec3<f32>(cy, 0.0, -sy), vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(sy, 0.0, cy));
    let rz = mat3x3<f32>(vec3<f32>(cz, sz, 0.0), vec3<f32>(-sz, cz, 0.0), vec3<f32>(0.0, 0.0, 1.0));
    return rz * ry * rx;
}
@vertex
fn vs_main(v: VertexInput, inst: InstanceInput) -> VertexOutput {
    var out: VertexOutput;
    if (inst.rot_vis.w < 0.5) {
        out.clip_position = vec4<f32>(0.0, 0.0, 2.0, 1.0);
        out.world_pos = vec3<f32>(0.0);
        out.world_normal = vec3<f32>(0.0, 1.0, 0.0);
        out.uv = vec2<f32>(0.0);
        out.color = vec4<f32>(0.0);
        out.surface_info = vec4<f32>(0.0);
        return out;
    }
    let packed = u32(max(0.0, -inst.pos_kind.w - 1.0));
    let mesh_kind = select(inst.pos_kind.w, f32(packed >> 16u), inst.pos_kind.w < 0.0);
    let pbr = select(vec2<f32>(-1.0), vec2<f32>(f32((packed >> 8u) & 255u), f32(packed & 255u)) / 255.0, inst.pos_kind.w < 0.0);
    var local_pos = v.position;
    var local_normal = v.normal;
    if (inst.rot_vis.w >= 1.5) {
        let pose_slot = u32(round(inst.rot_vis.w)) - 2u;
        let base = pose_slot * 64u;
        let w_sum = v.weights.x + v.weights.y + v.weights.z + v.weights.w;
        if (w_sum > 0.0001) {
            let skin_mat =
                v.weights.x * joint_matrices[base + v.joints.x] +
                v.weights.y * joint_matrices[base + v.joints.y] +
                v.weights.z * joint_matrices[base + v.joints.z] +
                v.weights.w * joint_matrices[base + v.joints.w];
            local_pos = (skin_mat * vec4<f32>(local_pos, 1.0)).xyz;
            let skin_mat3 = mat3x3<f32>(skin_mat[0].xyz, skin_mat[1].xyz, skin_mat[2].xyz);
            let skinned_n = skin_mat3 * local_normal;
            if (length(skinned_n) > 0.0001) { local_normal = normalize(skinned_n); }
        }
    }
    if (material.metallic_roughness_flags.w > 0.5 && mesh_kind > 0.5 && mesh_kind < 1.5 && local_pos.y > 0.0) {
        local_pos.x = local_pos.x * 0.78;
        local_pos.z = local_pos.z * 0.78;
    }
    var scale = max(abs(inst.scale_emissive.xyz), vec3<f32>(0.0001));
    var cap_offset = 0.0;
    if (mesh_kind == 5.0) {
        let diameter = min(scale.y, min(scale.x, scale.z));
        cap_offset = (scale.y - diameter) * (v.uv.y - 0.5);
        scale.y = diameter;
    }
    let rot_mat = euler_xyz_matrix(inst.rot_vis.xyz);
    let world_pos = rot_mat * (local_pos * scale + vec3<f32>(0.0, cap_offset, 0.0)) + inst.pos_kind.xyz;
    let world_normal = normalize(rot_mat * (local_normal / scale));
    out.clip_position = camera.view_proj * vec4<f32>(world_pos, 1.0);
    out.world_pos = world_pos;
    out.world_normal = world_normal;
    out.uv = v.uv;
    out.color = inst.color;
    out.surface_info = vec4<f32>(mesh_kind, inst.scale_emissive.w, pbr.x, pbr.y);
    return out;
}
fn distribution_ggx(ndoth: f32, roughness: f32) -> f32 {
    let a = roughness * roughness;
    let a2 = a * a;
    let denom = ndoth * ndoth * (a2 - 1.0) + 1.0;
    return a2 / max(PI * denom * denom, 0.0001);
}
fn geometry_schlick_ggx(ndotv: f32, roughness: f32) -> f32 {
    let r = roughness + 1.0;
    let k = (r * r) / 8.0;
    return ndotv / max(ndotv * (1.0 - k) + k, 0.0001);
}
fn fresnel_schlick(cos_theta: f32, f0: vec3<f32>) -> vec3<f32> {
    return f0 + (vec3<f32>(1.0) - f0) * pow(clamp(1.0 - cos_theta, 0.0, 1.0), 5.0);
}
fn fresnel_schlick_roughness(cos_theta: f32, f0: vec3<f32>, roughness: f32) -> vec3<f32> {
    return f0 + (max(vec3<f32>(1.0 - roughness), f0) - f0) * pow(clamp(1.0 - cos_theta, 0.0, 1.0), 5.0);
}
fn eval_directional_pbr(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, radiance: vec3<f32>, albedo: vec3<f32>, metallic: f32, roughness: f32, f0: vec3<f32>) -> vec3<f32> {
    let ndotl = max(dot(n, l), 0.0);
    if (ndotl <= 0.0) { return vec3<f32>(0.0); }
    let h = normalize(v + l);
    let ndotv = max(dot(n, v), 0.001);
    let ndoth = max(dot(n, h), 0.0);
    let hdotv = max(dot(h, v), 0.0);
    let d = distribution_ggx(ndoth, roughness);
    let g = geometry_schlick_ggx(ndotv, roughness) * geometry_schlick_ggx(ndotl, roughness);
    let f = fresnel_schlick(hdotv, f0);
    let spec = (d * g * f) / max(4.0 * ndotv * ndotl, 0.001);
    let kd = (vec3<f32>(1.0) - f) * (1.0 - metallic);
    return (kd * albedo / PI + spec) * radiance * ndotl;
}
fn aces_tonemap(x: vec3<f32>) -> vec3<f32> {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}
fn linear_to_srgb(c: vec3<f32>) -> vec3<f32> {
    let low = c * 12.92;
    let high = 1.055 * pow(max(c, vec3<f32>(0.00001)), vec3<f32>(1.0 / 2.4)) - 0.055;
    return select(high, low, c <= vec3<f32>(0.0031308));
}
@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let n = normalize(in.world_normal);
    let v = normalize(camera.camera_pos.xyz - in.world_pos);
    let ndotv = max(dot(n, v), 0.001);
    let tex_sample = textureSample(base_color_tex, base_color_sampler, in.uv);
    let tint_linear = pow(max(in.color.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
    var albedo = tex_sample.rgb * material.base_color_factor.rgb * tint_linear;
    var metallic = material.metallic_roughness_flags.x;
    var roughness = clamp(material.metallic_roughness_flags.y, 0.05, 0.98);
    let emissive_boost = camera.material_override.z;
    let is_ground = material.metallic_roughness_flags.w > 0.5 && in.surface_info.x > 1.5 && in.surface_info.x < 2.5;
    let cell = in.world_pos.xz * 0.25;
    let cell_fw = max(fwidth(cell), vec2<f32>(0.001));
    let major_cell = in.world_pos.xz * 0.05;
    let major_fw = max(fwidth(major_cell), vec2<f32>(0.001));
    if (!is_ground) {
        if (camera.material_override.x >= 0.0) { metallic = camera.material_override.x; }
        if (camera.material_override.y >= 0.0) { roughness = clamp(camera.material_override.y, 0.05, 0.98); }
    } else {
        metallic = 0.18; roughness = 0.58;
        let minor_grid = abs(fract(cell - 0.5) - 0.5) / cell_fw;
        let minor_line = 1.0 - min(min(minor_grid.x, minor_grid.y), 1.0);
        let major_grid = abs(fract(major_cell - 0.5) - 0.5) / major_fw;
        let major_line = 1.0 - min(min(major_grid.x, major_grid.y), 1.0);
        let grid_fade = clamp(1.0 - length(in.world_pos.xz) / 145.0, 0.0, 1.0);
        albedo = mix(albedo, vec3<f32>(0.07, 0.14, 0.24), minor_line * 0.55 * grid_fade);
        albedo = mix(albedo, vec3<f32>(0.18, 0.42, 0.68), major_line * 0.85 * grid_fade);
    }
    if (in.surface_info.z >= 0.0) { metallic = in.surface_info.z; roughness = clamp(in.surface_info.w, 0.05, 0.98); }
    let f0 = mix(vec3<f32>(0.04), albedo, metallic);
    let key_dir = normalize(camera.light_dir.xyz);
    let fill_dir = normalize(camera.fill_light_dir.xyz);
    var lo = eval_directional_pbr(n, v, key_dir, camera.key_radiance.rgb, albedo, metallic, roughness, f0);
    lo = lo + eval_directional_pbr(n, v, fill_dir, camera.fill_radiance.rgb, albedo, metallic, roughness, f0);
    let hemi_up = n.y * 0.5 + 0.5;
    let env_diffuse = mix(camera.ground_color.rgb, camera.sky_color.rgb, hemi_up);
    let r_vec = reflect(-v, n);
    let r_up = clamp(r_vec.y * 0.5 + 0.5, 0.0, 1.0);
    let horizon_glow = exp(-abs(r_vec.y) * 5.0) * vec3<f32>(0.22, 0.36, 0.56);
    let sun_lobe = pow(max(dot(r_vec, key_dir), 0.0), mix(64.0, 4.0, roughness)) * vec3<f32>(1.8, 1.65, 1.45);
    let env_spec_raw = mix(camera.ground_color.rgb * 1.4, camera.sky_color.rgb * 1.85, r_up) + horizon_glow + sun_lobe * (1.0 - roughness);
    let f_env = fresnel_schlick_roughness(ndotv, f0, roughness);
    let kd_env = (vec3<f32>(1.0) - f_env) * (1.0 - metallic);
    let ambient = kd_env * albedo * env_diffuse * 0.68 + f_env * env_spec_raw * (1.0 - roughness * 0.65);
    let emissive = (material.emissive_factor.rgb + albedo * in.surface_info.y * 0.85) * emissive_boost;
    var hdr = ambient + lo + emissive;
    let cam_dist = length(camera.camera_pos.xyz - in.world_pos);
    let fog_factor = clamp((cam_dist - camera.fog_range.x) / max(0.001, camera.fog_range.y), 0.0, camera.fog_range.z);
    let fog_linear = pow(max(camera.fog_color.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
    hdr = mix(hdr, fog_linear, fog_factor);
    let mapped = aces_tonemap(hdr * 1.05);
    let encoded = select(mapped, linear_to_srgb(mapped), camera.material_override.w > 0.5);
    let alpha = clamp(in.color.a, 0.0, 1.0);
    return vec4<f32>(encoded * alpha, alpha);
}
`;

const SHADER_2D = `
struct Uniform2D { viewport: vec4<f32> }
@group(0) @binding(0) var<uniform> u2d: Uniform2D;
@group(1) @binding(0) var sprite_tex: texture_2d<f32>;
@group(1) @binding(1) var sprite_sampler: sampler;
struct Vertex2DIn {
    @location(0) pos: vec2<f32>,
    @location(1) uv: vec2<f32>,
    @location(2) color: vec4<f32>,
}
struct Vertex2DOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) color: vec4<f32>,
}
fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
    let low = c / 12.92;
    let high = pow((c + 0.055) / 1.055, vec3<f32>(2.4));
    return select(high, low, c <= vec3<f32>(0.04045));
}
@vertex
fn vs_main(v: Vertex2DIn) -> Vertex2DOut {
    var out: Vertex2DOut;
    out.clip = vec4<f32>(
        (v.pos.x / max(u2d.viewport.x, 1.0)) * 2.0 - 1.0,
        1.0 - (v.pos.y / max(u2d.viewport.y, 1.0)) * 2.0,
        0.0,
        1.0
    );
    out.uv = v.uv;
    out.color = v.color;
    return out;
}
@fragment
fn fs_main(in: Vertex2DOut) -> @location(0) vec4<f32> {
    let tex = textureSample(sprite_tex, sprite_sampler, in.uv);
    let col = in.color * tex;
    let rgb = select(col.rgb, srgb_to_linear(col.rgb), u2d.viewport.z > 0.5);
    let a = clamp(col.a, 0.0, 1.0);
    return vec4<f32>(rgb * a, a);
}
`;

const GLYPHS_5X7 = {
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  0: [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  1: [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  2: [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  3: [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  4: [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  5: [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  6: [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  7: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  8: [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  9: [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  "-": [0, 0, 0, 0x1f, 0, 0, 0],
  "+": [0, 0x04, 0x04, 0x1f, 0x04, 0x04, 0],
  ".": [0, 0, 0, 0, 0, 0x0c, 0x0c],
  ":": [0, 0x0c, 0x0c, 0, 0x0c, 0x0c, 0],
  "/": [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  "%": [0x19, 0x19, 0x02, 0x04, 0x08, 0x13, 0x13],
  "(": [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ")": [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  _: [0, 0, 0, 0, 0, 0, 0x1f],
  " ": [0, 0, 0, 0, 0, 0, 0]
};

function makeUnitCube() {
  const faces = [
    [
      [0, 0, 1],
      [
        [-0.5, -0.5, 0.5],
        [0.5, -0.5, 0.5],
        [0.5, 0.5, 0.5],
        [-0.5, 0.5, 0.5]
      ]
    ],
    [
      [0, 0, -1],
      [
        [0.5, -0.5, -0.5],
        [-0.5, -0.5, -0.5],
        [-0.5, 0.5, -0.5],
        [0.5, 0.5, -0.5]
      ]
    ],
    [
      [0, 1, 0],
      [
        [-0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5],
        [0.5, 0.5, -0.5],
        [-0.5, 0.5, -0.5]
      ]
    ],
    [
      [0, -1, 0],
      [
        [-0.5, -0.5, -0.5],
        [0.5, -0.5, -0.5],
        [0.5, -0.5, 0.5],
        [-0.5, -0.5, 0.5]
      ]
    ],
    [
      [1, 0, 0],
      [
        [0.5, -0.5, 0.5],
        [0.5, -0.5, -0.5],
        [0.5, 0.5, -0.5],
        [0.5, 0.5, 0.5]
      ]
    ],
    [
      [-1, 0, 0],
      [
        [-0.5, -0.5, -0.5],
        [-0.5, -0.5, 0.5],
        [-0.5, 0.5, 0.5],
        [-0.5, 0.5, -0.5]
      ]
    ]
  ];
  const uvs = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1]
  ];
  // Stride = 16 floats/u32s (64 bytes): pos(3), norm(3), uv(2), joints(4 u32), weights(4 f32)
  const buf = new ArrayBuffer(24 * 64);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  const idx = new Uint32Array(36);
  let v = 0,
    ic = 0;
  for (let f = 0; f < 6; f++) {
    const [norm, corners] = faces[f];
    const base = v;
    for (let c = 0; c < 4; c++) {
      const o = v * 16;
      f32[o] = corners[c][0];
      f32[o + 1] = corners[c][1];
      f32[o + 2] = corners[c][2];
      f32[o + 3] = norm[0];
      f32[o + 4] = norm[1];
      f32[o + 5] = norm[2];
      f32[o + 6] = uvs[c][0];
      f32[o + 7] = uvs[c][1];
      u32[o + 8] = 0;
      u32[o + 9] = 0;
      u32[o + 10] = 0;
      u32[o + 11] = 0;
      f32[o + 12] = 1;
      f32[o + 13] = 0;
      f32[o + 14] = 0;
      f32[o + 15] = 0;
      v++;
    }
    idx[ic++] = base;
    idx[ic++] = base + 1;
    idx[ic++] = base + 2;
    idx[ic++] = base;
    idx[ic++] = base + 2;
    idx[ic++] = base + 3;
  }
  return { vertices: new Uint8Array(buf), indices: idx };
}

const ROUNDED_MESH_ID = 0xffffffff;

function makeUnitRounded() {
  const rings = 14;
  const segments = 24;
  const stride = segments + 1;
  const vertices = new Float32Array(rings * stride * 16);
  const indices = new Uint32Array((rings - 1) * segments * 6);
  let index = 0;
  for (let ring = 0; ring < rings; ring += 1) {
    const latitude = ((ring < 7 ? ring - 6 : ring - 7) * Math.PI) / 12;
    const y = Math.sin(latitude);
    const radius = Math.cos(latitude);
    for (let segment = 0; segment <= segments; segment += 1) {
      const u = segment / segments;
      const x = radius * Math.cos(u * 2 * Math.PI);
      const z = radius * Math.sin(u * 2 * Math.PI);
      const vertex = ring * stride + segment;
      const offset = vertex * 16;
      vertices.set([0.5 * x, 0.5 * y, 0.5 * z, x, y, z, u, ring < 7 ? 0 : 1], offset);
      vertices[offset + 12] = 1;
      if (ring + 1 < rings && segment < segments) {
        const next = vertex + stride;
        indices.set([vertex, next, vertex + 1, vertex + 1, next, next + 1], index);
        index += 6;
      }
    }
  }
  return { vertices, indices };
}

function mulMat4(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function lookAtRh(eye, target, up) {
  let fx = target[0] - eye[0],
    fy = target[1] - eye[1],
    fz = target[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl;
  fy /= fl;
  fz /= fl;
  let sx = fy * up[2] - fz * up[1],
    sy = fz * up[0] - fx * up[2],
    sz = fx * up[1] - fy * up[0];
  const sl = Math.hypot(sx, sy, sz) || 1;
  sx /= sl;
  sy /= sl;
  sz /= sl;
  const ux = sy * fz - sz * fy,
    uy = sz * fx - sx * fz,
    uz = sx * fy - sy * fx;
  return new Float32Array([
    sx,
    ux,
    -fx,
    0,
    sy,
    uy,
    -fy,
    0,
    sz,
    uz,
    -fz,
    0,
    -(sx * eye[0] + sy * eye[1] + sz * eye[2]),
    -(ux * eye[0] + uy * eye[1] + uz * eye[2]),
    fx * eye[0] + fy * eye[1] + fz * eye[2],
    1
  ]);
}

function perspectiveRh(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    far * nf,
    -1,
    0,
    0,
    far * near * nf,
    0
  ]);
}

function orthoRh(left, right, bottom, top, near, far) {
  const rl = 1 / (right - left),
    tb = 1 / (top - bottom),
    fn = 1 / (near - far);
  return new Float32Array([
    2 * rl,
    0,
    0,
    0,
    0,
    2 * tb,
    0,
    0,
    0,
    0,
    fn,
    0,
    -(right + left) * rl,
    -(top + bottom) * tb,
    near * fn,
    1
  ]);
}

function buildCameraUniform(camFloats, clearColor, preset, lighting, encodeSrgb) {
  const out = new Float32Array(56);
  const eye = [camFloats[0], camFloats[1], camFloats[2]];
  const zoom = Math.max(0.01, camFloats[3] || 1);
  const target = [camFloats[4], camFloats[5], camFloats[6]];
  const aspect = Number.isFinite(camFloats[7]) && camFloats[7] > 0.01 ? camFloats[7] : 16 / 9;
  const uLen = Math.hypot(camFloats[8], camFloats[9], camFloats[10]);
  const up =
    uLen > 1e-6 ? [camFloats[8] / uLen, camFloats[9] / uLen, camFloats[10] / uLen] : [0, 1, 0];
  const projKind = camFloats[11];
  const fovOrH = camFloats[12] || (46 * Math.PI) / 180;
  const near = Math.max(0.01, camFloats[13] || 0.25);
  const far = Math.max(near + 1, camFloats[14] || 480);
  const view = lookAtRh(eye, target, up);
  let proj;
  if (projKind < 0.5) {
    const baseHalfTan = Math.tan(Math.min(3, Math.max(0.05, fovOrH)) * 0.5);
    proj = perspectiveRh(2 * Math.atan(baseHalfTan / zoom), aspect, near, far);
  } else {
    const hh = (Math.max(0.1, fovOrH) * 0.5) / zoom;
    const hw = hh * aspect;
    proj = orthoRh(-hw, hw, -hh, hh, near, far);
  }
  out.set(mulMat4(proj, view), 0);
  out.set([eye[0], eye[1], eye[2], 1], 16);
  const kd = lighting?.keyDirection ?? [0.48, 0.78, 0.4, 0];
  const fd = lighting?.fillDirection ?? [-0.62, 0.35, -0.7, 0];
  const srgbFlag = encodeSrgb ? 1 : 0;
  const matOverride =
    preset === "matte"
      ? [0.08, 0.78, 0.7, srgbFlag]
      : preset === "neon"
        ? [0.65, 0.18, 2.1, srgbFlag]
        : [-1, -1, 1, srgbFlag];
  out.set(kd, 20);
  out.set(fd, 24);
  out.set(lighting?.sky ?? [0.34, 0.5, 0.76, 1], 28);
  out.set(lighting?.ground ?? [0.08, 0.1, 0.14, 1], 32);
  out.set(lighting?.fog ?? [clearColor[0], clearColor[1], clearColor[2], 1], 36);
  out.set(matOverride, 40);
  out.set(lighting?.keyColor ?? [3.4, 3.15, 2.85, 0], 44);
  out.set(lighting?.fillColor ?? [0.85, 1.35, 1.95, 0], 48);
  out.set(lighting?.fogRange ?? [88, 185, 0.72, 0], 52);
  return out;
}

function tessellateDrawList2D(surfaceW, surfaceH, list) {
  const v = list.viewport;
  const lw = Math.max(1, v.logicalWidth),
    lh = Math.max(1, v.logicalHeight);
  const scale = Math.min(surfaceW / lw, surfaceH / lh);
  const fw = lw * scale,
    fh = lh * scale;
  const left = (surfaceW - fw) * 0.5,
    top = (surfaceH - fh) * 0.5;
  const cx = left + fw * 0.5,
    cy = top + fh * 0.5;
  const k = scale * Math.max(0.001, v.zoom);
  const pt = (x, y) => [cx + (x - v.cameraX) * k, cy + (y - v.cameraY) * k];
  const rot = (p, c, a) => {
    const s = Math.sin(a),
      cs = Math.cos(a),
      dx = p[0] - c[0],
      dy = p[1] - c[1];
    return [c[0] + cs * dx - s * dy, c[1] + s * dx + cs * dy];
  };

  const verts = [];
  const indices = [];
  const batches = [];
  const pushIndices = (texId, arr) => {
    if (!arr.length) return;
    const first = indices.length;
    for (let i = 0; i < arr.length; i++) indices.push(arr[i]);
    const last = batches[batches.length - 1];
    if (last && last.texId === texId) last.count += arr.length;
    else batches.push({ texId, first, count: arr.length });
  };
  const pushQuad = (corners, uvs, color, texId = null) => {
    if (!color || color[3] <= 0) return;
    const base = verts.length / 8;
    for (let i = 0; i < 4; i++) {
      verts.push(
        corners[i][0],
        corners[i][1],
        uvs[i][0],
        uvs[i][1],
        color[0],
        color[1],
        color[2],
        color[3]
      );
    }
    pushIndices(texId, [base, base + 1, base + 2, base, base + 2, base + 3]);
  };
  const pushRect = (x, y, w, h, color) => {
    if (w <= 0 || h <= 0) return;
    pushQuad(
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h]
      ],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1]
      ],
      color,
      null
    );
  };
  const pushSeg = (a, b, w, color) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      len = Math.hypot(dx, dy);
    if (len < 1e-4 || w <= 0) return;
    const half = w * 0.5,
      nx = (-dy / len) * half,
      ny = (dx / len) * half;
    pushQuad(
      [
        [a[0] + nx, a[1] + ny],
        [b[0] + nx, b[1] + ny],
        [b[0] - nx, b[1] - ny],
        [a[0] - nx, a[1] - ny]
      ],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1]
      ],
      color,
      null
    );
  };
  const pushPoly = (pts, closed, w, color) => {
    for (let i = 0; i + 1 < pts.length; i++) pushSeg(pts[i], pts[i + 1], w, color);
    if (closed && pts.length >= 3) pushSeg(pts[pts.length - 1], pts[0], w, color);
  };
  const pushFillPoly = (pts, color) => {
    if (pts.length < 3 || !color || color[3] <= 0) return;
    const base = verts.length / 8;
    for (const p of pts) verts.push(p[0], p[1], 0.5, 0.5, color[0], color[1], color[2], color[3]);
    const order = pts.map((_, i) => i);
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    if (area < 0) order.reverse();
    const tris = [];
    while (order.length >= 3) {
      const n = order.length;
      let ear = -1;
      for (let i = 0; i < n; i++) {
        const a = order[(i + n - 1) % n],
          b = order[i],
          c = order[(i + 1) % n];
        if (cross(pts[a], pts[b], pts[c]) <= 0) continue;
        let ok = true;
        for (const j of order) {
          if (j === a || j === b || j === c) continue;
          if (
            cross(pts[a], pts[b], pts[j]) >= 0 &&
            cross(pts[b], pts[c], pts[j]) >= 0 &&
            cross(pts[c], pts[a], pts[j]) >= 0
          ) {
            ok = false;
            break;
          }
        }
        if (ok) {
          ear = i;
          break;
        }
      }
      if (ear < 0) break;
      tris.push(base + order[(ear + n - 1) % n], base + order[ear], base + order[(ear + 1) % n]);
      order.splice(ear, 1);
    }
    pushIndices(null, tris);
  };

  pushRect(left, top, fw, fh, v.backgroundColor);

  for (const cmd of list.commands) {
    if (cmd.op === "rect") {
      const p0 = pt(cmd.x, cmd.y),
        rw = cmd.w * k,
        rh = cmd.h * k;
      const r = Math.min(Math.max(0, (cmd.rounding ?? 0) * k), rw * 0.5, rh * 0.5);
      let poly;
      if (r < 0.5)
        poly = [
          [p0[0], p0[1]],
          [p0[0] + rw, p0[1]],
          [p0[0] + rw, p0[1] + rh],
          [p0[0], p0[1] + rh]
        ];
      else {
        poly = [];
        const cs = [
          [[p0[0] + rw - r, p0[1] + r], -Math.PI * 0.5, 0],
          [[p0[0] + rw - r, p0[1] + rh - r], 0, Math.PI * 0.5],
          [[p0[0] + r, p0[1] + rh - r], Math.PI * 0.5, Math.PI],
          [[p0[0] + r, p0[1] + r], Math.PI, Math.PI * 1.5]
        ];
        for (const [c, a0, a1] of cs) {
          for (let s = 0; s <= 4; s++) {
            const a = a0 + ((a1 - a0) * s) / 4;
            poly.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
          }
        }
      }
      if (Math.abs(cmd.rotation ?? 0) > 1e-5) {
        const ctr = [p0[0] + rw * 0.5, p0[1] + rh * 0.5];
        poly = poly.map((p) => rot(p, ctr, cmd.rotation));
      }
      if (cmd.fill) pushFillPoly(poly, cmd.fill);
      if (cmd.stroke) pushPoly(poly, true, (cmd.strokeWidth ?? 1) * k, cmd.stroke);
    } else if (cmd.op === "circle") {
      const c = pt(cmd.x, cmd.y),
        r = cmd.radius * k;
      const segs = Math.min(48, Math.max(16, Math.round(r * 0.75)));
      const ring = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        ring.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
      }
      if (cmd.fill) pushFillPoly(ring, cmd.fill);
      if (cmd.stroke) pushPoly(ring, true, (cmd.strokeWidth ?? 1) * k, cmd.stroke);
    } else if (cmd.op === "line") {
      const a = pt(cmd.x1, cmd.y1),
        b = pt(cmd.x2, cmd.y2),
        w = (cmd.width ?? 1) * k;
      if (cmd.dashed) {
        const dx = b[0] - a[0],
          dy = b[1] - a[1],
          len = Math.hypot(dx, dy);
        if (len > 1e-4) {
          const dash = 5 * k,
            gap = 4 * k,
            ux = dx / len,
            uy = dy / len;
          for (let d = 0; d < len; d += dash + gap) {
            const e = Math.min(len, d + dash);
            pushSeg([a[0] + ux * d, a[1] + uy * d], [a[0] + ux * e, a[1] + uy * e], w, cmd.color);
          }
        }
      } else pushSeg(a, b, w, cmd.color);
    } else if (cmd.op === "polygon") {
      const pts = cmd.points.map(([x, y]) => pt(x, y));
      if (cmd.fill) pushFillPoly(pts, cmd.fill);
      if (cmd.stroke) pushPoly(pts, cmd.closed ?? true, (cmd.strokeWidth ?? 1) * k, cmd.stroke);
    } else if (cmd.op === "arc") {
      const c = pt(cmd.x, cmd.y),
        r = cmd.radius * k;
      const steps = Math.min(
        64,
        Math.max(4, Math.ceil((Math.abs(cmd.endAngle - cmd.startAngle) / (Math.PI * 2)) * 40))
      );
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const a = cmd.startAngle + ((cmd.endAngle - cmd.startAngle) * i) / steps;
        pts.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
      }
      pushPoly(pts, false, (cmd.width ?? 2) * k, cmd.color);
    } else if (cmd.op === "progress_bar") {
      const p0 = pt(cmd.x, cmd.y),
        rw = cmd.w * k,
        rh = cmd.h * k;
      const f = Math.min(1, Math.max(0, cmd.progress));
      pushRect(p0[0], p0[1], rw, rh, cmd.bgColor);
      if (f > 0) pushRect(p0[0], p0[1], rw * f, rh, cmd.fillColor);
      if (cmd.borderColor) {
        pushPoly(
          [
            [p0[0], p0[1]],
            [p0[0] + rw, p0[1]],
            [p0[0] + rw, p0[1] + rh],
            [p0[0], p0[1] + rh]
          ],
          true,
          k,
          cmd.borderColor
        );
      }
    } else if (cmd.op === "text" && cmd.text) {
      const p = pt(cmd.x, cmd.y);
      const cell = Math.max(1, ((cmd.size ?? 11) * k) / 7);
      const adv = cell * 6,
        lhPx = cell * 7;
      const totalW = cmd.text.length * adv - cell;
      const sx =
        cmd.align === "center" ? p[0] - totalW * 0.5 : cmd.align === "right" ? p[0] - totalW : p[0];
      const sy = p[1] - lhPx * 0.5;
      if (cmd.bgColor)
        pushRect(sx - cell * 2, sy - cell * 1.5, totalW + cell * 4, lhPx + cell * 3, cmd.bgColor);
      for (let ci = 0; ci < cmd.text.length; ci++) {
        const glyph = GLYPHS_5X7[cmd.text[ci].toUpperCase()] ?? [
          0x1f, 0x11, 0x15, 0x15, 0x15, 0x11, 0x1f
        ];
        const gx = sx + ci * adv;
        for (let row = 0; row < 7; row++) {
          const bits = glyph[row];
          if (!bits) continue;
          for (let col = 0; col < 5; col++) {
            if ((bits >> (4 - col)) & 1)
              pushRect(gx + col * cell, sy + row * cell, cell, cell, cmd.color);
          }
        }
      }
    } else if (cmd.op === "sprite") {
      const p0 = pt(cmd.x, cmd.y),
        rw = cmd.w * k,
        rh = cmd.h * k;
      const [u0, v0, u1, v1] = cmd.uv ?? [0, 0, 1, 1];
      let corners = [
        [p0[0], p0[1]],
        [p0[0] + rw, p0[1]],
        [p0[0] + rw, p0[1] + rh],
        [p0[0], p0[1] + rh]
      ];
      if (Math.abs(cmd.rotation ?? 0) > 1e-5) {
        const ctr = [p0[0] + rw * 0.5, p0[1] + rh * 0.5];
        corners = corners.map((p) => rot(p, ctr, cmd.rotation));
      }
      pushQuad(
        corners,
        [
          [u0, v0],
          [u1, v0],
          [u1, v1],
          [u0, v1]
        ],
        cmd.tint ?? [1, 1, 1, 1],
        cmd.assetId
      );
    }
  }
  return {
    fit: { left, top, width: fw, height: fh },
    vertices: new Float32Array(verts),
    indices: new Uint32Array(indices),
    batches
  };
}

export function registerWebWgpuViewport(player) {
  let nextSlotId = 1;
  const states = new Map();
  const mounted = new Map();

  function ensureState(id) {
    let s = states.get(id);
    if (!s) {
      s = {
        camera: new Float32Array(16),
        instances: new Uint8Array(0),
        instanceCount: 0,
        batches: new Uint32Array(0),
        batchCount: 0,
        drawList2d: null,
        lighting: null,
        preset: "metallic",
        pendingTextures: [],
        removedTextures: [],
        stats: { format: "pending", drawCalls3d: 0, drawCalls2d: 0, frameCount: 0 },
        status: { state: "pending", backend: "webgpu" }
      };
      states.set(id, s);
    }
    return s;
  }

  const decodeBase64 = (b64) => {
    if (!b64) return new Uint8Array(0);
    const raw = atob(b64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  };

  const handlePost = (name, msg) => {
    if (!msg || typeof msg.slot !== "number") return false;
    const id = msg.slot;
    if (name === "wgpu.open") {
      ensureState(id);
      return true;
    }
    if (name === "wgpu.close") {
      mounted.get(id)?.destroy();
      mounted.delete(id);
      states.delete(id);
      return true;
    }
    if (name === "wgpu.frame") {
      const s = ensureState(id);
      const camBytes = decodeBase64(msg.cameraB64);
      if (camBytes.byteLength >= 64) {
        s.camera = new Float32Array(camBytes.buffer, camBytes.byteOffset, 16);
      }
      s.instances = decodeBase64(msg.instancesB64);
      s.instanceCount = msg.instanceCount ?? 0;
      const batchBytes = decodeBase64(msg.batchesB64);
      s.batches = new Uint32Array(
        batchBytes.buffer,
        batchBytes.byteOffset,
        Math.floor(batchBytes.byteLength / 4)
      );
      s.batchCount = msg.batchCount ?? 0;
      mounted.get(id)?.render();
      return true;
    }
    if (name === "wgpu.draw2d") {
      const s = ensureState(id);
      s.drawList2d = msg.json ? JSON.parse(msg.json) : null;
      mounted.get(id)?.render();
      return true;
    }
    if (name === "wgpu.lighting") {
      ensureState(id).lighting = msg.json ? JSON.parse(msg.json) : null;
      return true;
    }
    if (name === "wgpu.preset") {
      ensureState(id).preset = msg.preset ?? "metallic";
      return true;
    }
    if (name === "wgpu.texture.load") {
      ensureState(id).pendingTextures.push({
        assetId: msg.assetId,
        bytes: decodeBase64(msg.bytesB64),
        mimeHint: msg.mimeHint ?? "",
        width: msg.width ?? 0,
        height: msg.height ?? 0
      });
      return true;
    }
    if (name === "wgpu.texture.unload") {
      ensureState(id).removedTextures.push(msg.assetId);
      return true;
    }
    return name.startsWith("wgpu.");
  };
  player.registerComponent("gamekits.wgpu", () => {
    const element = document.createElement("canvas");
    element.setAttribute("aria-hidden", "true");
    element.style.width = "100%";
    element.style.height = "100%";
    element.style.display = "block";

    let slotId = 0;
    let dead = false;
    let device = null;
    let context = null;
    let format = "bgra8unorm";
    let pipeline3d = null;
    let pipeline2d = null;
    let camBuf = null;
    let camBg = null;
    let cubeMesh = null;
    let roundedMesh = null;
    let cubeMatBg = null;
    let instBuf = null,
      instCap = 256;
    let depthTex = null,
      depthW = 0,
      depthH = 0;
    let u2dBuf = null,
      u2dBg = null,
      texBgl2d = null,
      sampler2d = null,
      whiteBg2d = null;
    let vb2d = null,
      vb2dCap = 4096,
      ib2d = null,
      ib2dCap = 8192;
    const textures2d = new Map();
    const uploadMesh = ({ vertices, indices }) => {
      const vertex = device.createBuffer({
        size: vertices.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
      });
      const index = device.createBuffer({
        size: indices.byteLength,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
      });
      device.queue.writeBuffer(vertex, 0, vertices);
      device.queue.writeBuffer(index, 0, indices);
      return { vertex, index, count: indices.length };
    };

    const makeTex2d = (w, h, rgba) => {
      const tex = device.createTexture({
        size: [Math.max(1, w), Math.max(1, h), 1],
        format: "rgba8unorm",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
      });
      device.queue.writeTexture({ texture: tex }, rgba, { bytesPerRow: Math.max(1, w) * 4 }, [
        Math.max(1, w),
        Math.max(1, h),
        1
      ]);
      const bg = device.createBindGroup({
        layout: texBgl2d,
        entries: [
          { binding: 0, resource: tex.createView() },
          { binding: 1, resource: sampler2d }
        ]
      });
      return { tex, bg };
    };

    const initGpu = async () => {
      const s = states.get(slotId);
      if (!navigator.gpu) {
        const reason = "WebGPU API (navigator.gpu) is unavailable in this browser";
        element.dataset.gpuStatus = "unavailable";
        element.dataset.gpuError = reason;
        if (s) s.status = { state: "unavailable", backend: "none", reason };
        player.hostEvent("wgpu.status", {
          slot: slotId,
          state: "unavailable",
          backend: "none",
          reason
        });
        return;
      }
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        const reason = "No WebGPU hardware or fallback adapter available";
        element.dataset.gpuStatus = "unavailable";
        element.dataset.gpuError = reason;
        if (s) s.status = { state: "unavailable", backend: "none", reason };
        player.hostEvent("wgpu.status", {
          slot: slotId,
          state: "unavailable",
          backend: "none",
          reason
        });
        return;
      }
      const d = await adapter.requestDevice();
      if (dead) {
        d.destroy();
        return;
      }
      device = d;
      context = element.getContext("webgpu");
      format = navigator.gpu.getPreferredCanvasFormat();
      context.configure({ device, format, alphaMode: "premultiplied" });

      // 3D PBR + Skinning pipeline
      const mod3d = device.createShaderModule({ code: SHADER_3D });
      camBuf = device.createBuffer({
        size: 56 * 4,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      });
      const jointData = new Float32Array(64 * 64 * 16);
      for (let i = 0; i < 64 * 64; i++) {
        jointData[i * 16] = 1;
        jointData[i * 16 + 5] = 1;
        jointData[i * 16 + 10] = 1;
        jointData[i * 16 + 15] = 1;
      }
      const jointBuf = device.createBuffer({
        size: jointData.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
      });
      device.queue.writeBuffer(jointBuf, 0, jointData);
      const camBgl = device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" }
          },
          { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } }
        ]
      });
      camBg = device.createBindGroup({
        layout: camBgl,
        entries: [
          { binding: 0, resource: { buffer: camBuf } },
          { binding: 1, resource: { buffer: jointBuf } }
        ]
      });
      const matBgl = device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" }
          },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } }
        ]
      });
      const matBuf = device.createBuffer({
        size: 48,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      });
      device.queue.writeBuffer(
        matBuf,
        0,
        new Float32Array([1, 1, 1, 1, 0.32, 0.42, 1, 1, 0, 0, 0, 0])
      );
      const white3d = device.createTexture({
        size: [1, 1, 1],
        format: "rgba8unorm-srgb",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
      });
      device.queue.writeTexture(
        { texture: white3d },
        new Uint8Array([255, 255, 255, 255]),
        { bytesPerRow: 4 },
        [1, 1, 1]
      );
      const sampler3d = device.createSampler({ magFilter: "linear", minFilter: "linear" });
      cubeMatBg = device.createBindGroup({
        layout: matBgl,
        entries: [
          { binding: 0, resource: { buffer: matBuf } },
          { binding: 1, resource: white3d.createView() },
          { binding: 2, resource: sampler3d }
        ]
      });
      pipeline3d = await device.createRenderPipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [camBgl, matBgl] }),
        vertex: {
          module: mod3d,
          entryPoint: "vs_main",
          buffers: [
            {
              arrayStride: 64,
              stepMode: "vertex",
              attributes: [
                { shaderLocation: 0, offset: 0, format: "float32x3" },
                { shaderLocation: 1, offset: 12, format: "float32x3" },
                { shaderLocation: 2, offset: 24, format: "float32x2" },
                { shaderLocation: 7, offset: 32, format: "uint32x4" },
                { shaderLocation: 8, offset: 48, format: "float32x4" }
              ]
            },
            {
              arrayStride: 64,
              stepMode: "instance",
              attributes: [
                { shaderLocation: 3, offset: 0, format: "float32x4" },
                { shaderLocation: 4, offset: 16, format: "float32x4" },
                { shaderLocation: 5, offset: 32, format: "float32x4" },
                { shaderLocation: 6, offset: 48, format: "float32x4" }
              ]
            }
          ]
        },
        fragment: {
          module: mod3d,
          entryPoint: "fs_main",
          targets: [
            {
              format,
              blend: {
                color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
                alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
              }
            }
          ]
        },
        primitive: { topology: "triangle-list", cullMode: "back", frontFace: "ccw" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" }
      });
      cubeMesh = uploadMesh(makeUnitCube());
      instBuf = device.createBuffer({
        size: instCap * 64,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
      });

      // 2D DrawList pipeline
      const mod2d = device.createShaderModule({ code: SHADER_2D });
      u2dBuf = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
      });
      const u2dBgl = device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" }
          }
        ]
      });
      u2dBg = device.createBindGroup({
        layout: u2dBgl,
        entries: [{ binding: 0, resource: { buffer: u2dBuf } }]
      });
      texBgl2d = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } }
        ]
      });
      sampler2d = device.createSampler({ magFilter: "linear", minFilter: "linear" });
      whiteBg2d = makeTex2d(1, 1, new Uint8Array([255, 255, 255, 255])).bg;
      pipeline2d = await device.createRenderPipelineAsync({
        layout: device.createPipelineLayout({ bindGroupLayouts: [u2dBgl, texBgl2d] }),
        vertex: {
          module: mod2d,
          entryPoint: "vs_main",
          buffers: [
            {
              arrayStride: 32,
              stepMode: "vertex",
              attributes: [
                { shaderLocation: 0, offset: 0, format: "float32x2" },
                { shaderLocation: 1, offset: 8, format: "float32x2" },
                { shaderLocation: 2, offset: 16, format: "float32x4" }
              ]
            }
          ]
        },
        fragment: {
          module: mod2d,
          entryPoint: "fs_main",
          targets: [
            {
              format,
              blend: {
                color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
                alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
              }
            }
          ]
        },
        primitive: { topology: "triangle-list", cullMode: "none" }
      });
      vb2d = device.createBuffer({
        size: vb2dCap * 32,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
      });
      ib2d = device.createBuffer({
        size: ib2dCap * 4,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
      });

      element.dataset.gpu = format;
      element.dataset.gpuStatus = "ready";
      if (s) s.status = { state: "ready", backend: "webgpu", format };
      player.hostEvent("wgpu.status", { slot: slotId, state: "ready", backend: "webgpu", format });
      render();
    };

    const render = () => {
      if (dead || !device || !pipeline3d || !pipeline2d) return;
      const s = states.get(slotId);
      if (!s) return;
      const w = Math.max(1, Math.round(element.clientWidth * devicePixelRatio));
      const h = Math.max(1, Math.round(element.clientHeight * devicePixelRatio));
      if (!element.clientWidth || !element.clientHeight) return;
      if (element.width !== w) element.width = w;
      if (element.height !== h) element.height = h;
      if (!depthTex || depthW !== w || depthH !== h) {
        depthTex?.destroy();
        depthTex = device.createTexture({
          size: [w, h, 1],
          format: "depth32float",
          usage: GPUTextureUsage.RENDER_ATTACHMENT
        });
        depthW = w;
        depthH = h;
      }

      while (s.removedTextures.length) {
        const assetId = s.removedTextures.pop();
        textures2d.get(assetId)?.tex.destroy();
        textures2d.delete(assetId);
      }
      while (s.pendingTextures.length) {
        const pending = s.pendingTextures.shift();
        if (pending.mimeHint === "image/rgba" && pending.width > 0 && pending.height > 0) {
          textures2d.set(pending.assetId, makeTex2d(pending.width, pending.height, pending.bytes));
        }
      }

      const targetView = context.getCurrentTexture().createView();
      const encoder = device.createCommandEncoder();
      const clear = s.lighting?.clear ?? [0.04, 0.06, 0.1, 1.0];
      const isSrgb = format.includes("srgb");
      let didClear = false,
        dc3 = 0,
        dc2 = 0,
        tri3 = 0,
        tri2 = 0;

      if (s.instanceCount > 0 && s.instances.byteLength >= s.instanceCount * 64) {
        if (s.instanceCount > instCap) {
          instBuf.destroy();
          while (instCap < s.instanceCount) instCap *= 2;
          instBuf = device.createBuffer({
            size: instCap * 64,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
          });
        }
        const camCopy = new Float32Array(s.camera);
        if (!Number.isFinite(camCopy[7]) || camCopy[7] <= 0.01) camCopy[7] = w / h;
        device.queue.writeBuffer(
          camBuf,
          0,
          buildCameraUniform(camCopy, clear, s.preset, s.lighting, !isSrgb)
        );
        device.queue.writeBuffer(instBuf, 0, s.instances, 0, s.instanceCount * 64);
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            { view: targetView, loadOp: "clear", storeOp: "store", clearValue: clear }
          ],
          depthStencilAttachment: {
            view: depthTex.createView(),
            depthLoadOp: "clear",
            depthStoreOp: "store",
            depthClearValue: 1.0
          }
        });
        pass.setPipeline(pipeline3d);
        pass.setBindGroup(0, camBg);
        pass.setBindGroup(1, cubeMatBg);
        const draw = (mesh, start, count) => {
          if (count <= 0) return;
          pass.setVertexBuffer(0, mesh.vertex);
          pass.setIndexBuffer(mesh.index, "uint32");
          pass.drawIndexed(mesh.count, count, 0, 0, start);
          dc3 += 1;
          tri3 += (mesh.count / 3) * count;
        };
        pass.setVertexBuffer(1, instBuf);
        const batchCount = Math.min(s.batchCount, Math.floor(s.batches.length / 3));
        if (batchCount === 0) draw(cubeMesh, 0, s.instanceCount);
        for (let batch = 0; batch < batchCount; batch += 1) {
          const offset = batch * 3;
          const start = s.batches[offset + 1];
          const count = Math.min(s.batches[offset + 2], s.instanceCount - start);
          const mesh =
            s.batches[offset] === ROUNDED_MESH_ID
              ? (roundedMesh ??= uploadMesh(makeUnitRounded()))
              : cubeMesh;
          draw(mesh, start, count);
        }
        pass.end();
        didClear = true;
      }

      if (s.drawList2d) {
        const tess = tessellateDrawList2D(w, h, s.drawList2d);
        if (tess.vertices.length / 8 > vb2dCap) {
          vb2d.destroy();
          while (vb2dCap < tess.vertices.length / 8) vb2dCap *= 2;
          vb2d = device.createBuffer({
            size: vb2dCap * 32,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
          });
        }
        if (tess.indices.length > ib2dCap) {
          ib2d.destroy();
          while (ib2dCap < tess.indices.length) ib2dCap *= 2;
          ib2d = device.createBuffer({
            size: ib2dCap * 4,
            usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST
          });
        }
        device.queue.writeBuffer(u2dBuf, 0, new Float32Array([w, h, isSrgb ? 1 : 0, 0]));
        if (tess.vertices.byteLength > 0) device.queue.writeBuffer(vb2d, 0, tess.vertices);
        if (tess.indices.byteLength > 0) device.queue.writeBuffer(ib2d, 0, tess.indices);
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: targetView,
              loadOp: didClear ? "load" : "clear",
              storeOp: "store",
              clearValue: clear
            }
          ]
        });
        const sx = Math.min(w, Math.max(0, Math.floor(tess.fit.left)));
        const sy = Math.min(h, Math.max(0, Math.floor(tess.fit.top)));
        const sw = Math.min(w - sx, Math.max(1, Math.ceil(tess.fit.width)));
        const sh = Math.min(h - sy, Math.max(1, Math.ceil(tess.fit.height)));
        if (sw > 0 && sh > 0 && tess.indices.length > 0) {
          pass.setScissorRect(sx, sy, sw, sh);
          pass.setPipeline(pipeline2d);
          pass.setBindGroup(0, u2dBg);
          pass.setVertexBuffer(0, vb2d);
          pass.setIndexBuffer(ib2d, "uint32");
          for (const b of tess.batches) {
            const bg = b.texId ? (textures2d.get(b.texId)?.bg ?? whiteBg2d) : whiteBg2d;
            pass.setBindGroup(1, bg);
            pass.drawIndexed(b.count, 1, b.first, 0, 0);
            dc2++;
            tri2 += b.count / 3;
          }
        }
        pass.end();
        didClear = true;
      }

      if (!didClear) {
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            { view: targetView, loadOp: "clear", storeOp: "store", clearValue: clear }
          ]
        });
        pass.end();
      }

      device.queue.submit([encoder.finish()]);
      const nextFrame = (s.stats.frameCount ?? 0) + 1;
      s.stats = {
        format,
        width: w,
        height: h,
        drawCalls3d: dc3,
        drawCalls2d: dc2,
        triangles3d: tri3,
        triangles2d: tri2,
        loadedMeshes: 0,
        loadedTextures: textures2d.size,
        frameCount: nextFrame
      };
      if (nextFrame === 1 || nextFrame % 30 === 0) {
        player.hostEvent("wgpu.stats", { slot: slotId, stats: s.stats });
      }
    };

    const resizeObserver = new ResizeObserver(() => render());
    resizeObserver.observe(element);

    const destroy = () => {
      if (dead) return;
      dead = true;
      resizeObserver.disconnect();
      if (mounted.get(slotId)?.destroy === destroy) mounted.delete(slotId);
      depthTex?.destroy();
      for (const t of textures2d.values()) t.tex.destroy();
      textures2d.clear();
      device?.destroy();
      device = null;
    };

    return {
      element,
      setProp(name, value) {
        if (name !== "slot" || typeof value !== "number") return;
        slotId = value;
        ensureState(slotId);
        mounted.set(slotId, { render, destroy });
        if (!device) {
          void initGpu().catch((e) => {
            const reason = String(e?.message ?? e);
            element.dataset.gpuStatus = "unavailable";
            element.dataset.gpuError = reason;
            const s = states.get(slotId);
            if (s) s.status = { state: "unavailable", backend: "none", reason };
            player.hostEvent("wgpu.status", {
              slot: slotId,
              state: "unavailable",
              backend: "none",
              reason
            });
          });
        } else {
          render();
        }
      },
      destroy
    };
  });
  return handlePost;
}

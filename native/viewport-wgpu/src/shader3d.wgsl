struct CameraUniform {
    view_proj: mat4x4<f32>,
    camera_pos: vec4<f32>,
    light_dir: vec4<f32>,
    fill_light_dir: vec4<f32>,
    sky_color: vec4<f32>,
    ground_color: vec4<f32>,
    fog_color: vec4<f32>,
    material_override: vec4<f32>, // x = metallic override, y = roughness override, z = emissive boost, w = encode_srgb
    key_radiance: vec4<f32>,
    fill_radiance: vec4<f32>,
    fog_range: vec4<f32>,
}

struct MaterialUniform {
    base_color_factor: vec4<f32>,
    metallic_roughness_flags: vec4<f32>, // x = metallic, y = roughness, z = emissive_strength, w = is_builtin
    emissive_factor: vec4<f32>,
}

@group(0) @binding(0)
var<uniform> camera: CameraUniform;
@group(0) @binding(1)
var<storage, read> joint_matrices: array<mat4x4<f32>>;

@group(1) @binding(0)
var<uniform> material: MaterialUniform;
@group(1) @binding(1)
var base_color_tex: texture_2d<f32>;
@group(1) @binding(2)
var base_color_sampler: sampler;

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
    @location(4) surface_info: vec4<f32>, // x = meshKind, y = emissive, z = metallic override, w = roughness override
}

const PI: f32 = 3.14159265359;

fn euler_xyz_matrix(r: vec3<f32>) -> mat3x3<f32> {
    let cx = cos(r.x);
    let sx = sin(r.x);
    let cy = cos(r.y);
    let sy = sin(r.y);
    let cz = cos(r.z);
    let sz = sin(r.z);

    let rx = mat3x3<f32>(
        vec3<f32>(1.0, 0.0, 0.0),
        vec3<f32>(0.0, cx, sx),
        vec3<f32>(0.0, -sx, cx)
    );
    let ry = mat3x3<f32>(
        vec3<f32>(cy, 0.0, -sy),
        vec3<f32>(0.0, 1.0, 0.0),
        vec3<f32>(sy, 0.0, cy)
    );
    let rz = mat3x3<f32>(
        vec3<f32>(cz, sz, 0.0),
        vec3<f32>(-sz, cz, 0.0),
        vec3<f32>(0.0, 0.0, 1.0)
    );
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
            let skin_mat3 = mat3x3<f32>(
                skin_mat[0].xyz,
                skin_mat[1].xyz,
                skin_mat[2].xyz
            );
            let skinned_n = skin_mat3 * local_normal;
            if (length(skinned_n) > 0.0001) {
                local_normal = normalize(skinned_n);
            }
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

fn geometry_smith(ndotv: f32, ndotl: f32, roughness: f32) -> f32 {
    return geometry_schlick_ggx(ndotv, roughness) * geometry_schlick_ggx(ndotl, roughness);
}

fn fresnel_schlick(cos_theta: f32, f0: vec3<f32>) -> vec3<f32> {
    return f0 + (vec3<f32>(1.0) - f0) * pow(clamp(1.0 - cos_theta, 0.0, 1.0), 5.0);
}

fn fresnel_schlick_roughness(cos_theta: f32, f0: vec3<f32>, roughness: f32) -> vec3<f32> {
    return f0 + (max(vec3<f32>(1.0 - roughness), f0) - f0) * pow(clamp(1.0 - cos_theta, 0.0, 1.0), 5.0);
}

fn eval_directional_pbr(
    n: vec3<f32>,
    v: vec3<f32>,
    l: vec3<f32>,
    radiance: vec3<f32>,
    albedo: vec3<f32>,
    metallic: f32,
    roughness: f32,
    f0: vec3<f32>
) -> vec3<f32> {
    let ndotl = max(dot(n, l), 0.0);
    if (ndotl <= 0.0) {
        return vec3<f32>(0.0);
    }
    let h = normalize(v + l);
    let ndotv = max(dot(n, v), 0.001);
    let ndoth = max(dot(n, h), 0.0);
    let hdotv = max(dot(h, v), 0.0);

    let d = distribution_ggx(ndoth, roughness);
    let g = geometry_smith(ndotv, ndotl, roughness);
    let f = fresnel_schlick(hdotv, f0);

    let spec = (d * g * f) / max(4.0 * ndotv * ndotl, 0.001);
    let kd = (vec3<f32>(1.0) - f) * (1.0 - metallic);
    return (kd * albedo / PI + spec) * radiance * ndotl;
}

fn aces_tonemap(x: vec3<f32>) -> vec3<f32> {
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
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
        if (camera.material_override.x >= 0.0) {
            metallic = camera.material_override.x;
        }
        if (camera.material_override.y >= 0.0) {
            roughness = clamp(camera.material_override.y, 0.05, 0.98);
        }
    } else {
        metallic = 0.18;
        roughness = 0.58;

        let minor_grid = abs(fract(cell - 0.5) - 0.5) / cell_fw;
        let minor_line = 1.0 - min(min(minor_grid.x, minor_grid.y), 1.0);

        let major_grid = abs(fract(major_cell - 0.5) - 0.5) / major_fw;
        let major_line = 1.0 - min(min(major_grid.x, major_grid.y), 1.0);

        let dist = length(in.world_pos.xz);
        let grid_fade = clamp(1.0 - dist / 145.0, 0.0, 1.0);
        albedo = mix(albedo, vec3<f32>(0.07, 0.14, 0.24), minor_line * 0.55 * grid_fade);
        albedo = mix(albedo, vec3<f32>(0.18, 0.42, 0.68), major_line * 0.85 * grid_fade);
    }

    if (in.surface_info.z >= 0.0) {
        metallic = in.surface_info.z;
        roughness = clamp(in.surface_info.w, 0.05, 0.98);
    }
    let f0 = mix(vec3<f32>(0.04), albedo, metallic);

    let key_dir = normalize(camera.light_dir.xyz);
    let fill_dir = normalize(camera.fill_light_dir.xyz);
    let key_radiance = camera.key_radiance.rgb;
    let fill_radiance = camera.fill_radiance.rgb;

    var lo = eval_directional_pbr(n, v, key_dir, key_radiance, albedo, metallic, roughness, f0);
    lo = lo + eval_directional_pbr(n, v, fill_dir, fill_radiance, albedo, metallic, roughness, f0);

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

struct CameraUniform {
    view_proj: mat4x4<f32>,
    camera_pos: vec4<f32>,
    light_dir: vec4<f32>,
    fill_light_dir: vec4<f32>,
    sky_color: vec4<f32>,
    ground_color: vec4<f32>,
    fog_color: vec4<f32>,
    material_override: vec4<f32>, // x = metallic override, y = roughness override, z = emissive boost
};

struct MaterialUniform {
    base_color_factor: vec4<f32>,
    metallic_roughness_flags: vec4<f32>, // x = metallic, y = roughness, z = emissive_strength, w = is_builtin
    emissive_factor: vec4<f32>,
};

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
};
struct InstanceInput {
    @location(3) pos_kind: vec4<f32>,
    @location(4) rot_vis: vec4<f32>,
    @location(5) scale_emissive: vec4<f32>,
    @location(6) color: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) world_normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) color: vec4<f32>,
    @location(4) surface_info: vec2<f32>, // x = meshKind, y = emissive
};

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
        out.surface_info = vec2<f32>(0.0, 0.0);
        return out;
    }

    let mesh_kind = inst.pos_kind.w;
    var local_pos = v.position;
    var local_normal = v.normal;

    // 4-bone GPU Linear-Blend Skinning when rot_vis.w >= 1.5 (poseSlot = round(rot_vis.w) - 2).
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

    // Built-in pillar kind (1.0): subtle tapered top when in Classic Cube mode.
    if (material.metallic_roughness_flags.w > 0.5 && mesh_kind > 0.5 && mesh_kind < 1.5 && local_pos.y > 0.0) {
        local_pos.x = local_pos.x * 0.78;
        local_pos.z = local_pos.z * 0.78;
    }

    let scale = max(abs(inst.scale_emissive.xyz), vec3<f32>(0.0001));
    let rot_mat = euler_xyz_matrix(inst.rot_vis.xyz);

    let scaled_pos = local_pos * inst.scale_emissive.xyz;
    let world_pos = rot_mat * scaled_pos + inst.pos_kind.xyz;
    let world_normal = normalize(rot_mat * (local_normal / scale));
    out.clip_position = camera.view_proj * vec4<f32>(world_pos, 1.0);
    out.world_pos = world_pos;
    out.world_normal = world_normal;
    out.uv = v.uv;
    out.color = inst.color;
    out.surface_info = vec2<f32>(mesh_kind, inst.scale_emissive.w);
    return out;
}

// --- Cook-Torrance Metallic-Roughness PBR ---
fn distribution_ggx(ndoth: f32, roughness: f32) -> f32 {
    let a = roughness * roughness;
    let a2 = a * a;
    let denom = (ndoth * ndoth) * (a2 - 1.0) + 1.0;
    return a2 / max(PI * denom * denom, 0.00001);
}

fn geometry_schlick_ggx(ndotv: f32, roughness: f32) -> f32 {
    let r = roughness + 1.0;
    let k = (r * r) / 8.0;
    return ndotv / max(ndotv * (1.0 - k) + k, 0.00001);
}

fn geometry_smith(ndotv: f32, ndotl: f32, roughness: f32) -> f32 {
    return geometry_schlick_ggx(ndotv, roughness) * geometry_schlick_ggx(ndotl, roughness);
}

fn fresnel_schlick(cos_theta: f32, f0: vec3<f32>) -> vec3<f32> {
    return f0 + (1.0 - f0) * pow(clamp(1.0 - cos_theta, 0.0, 1.0), 5.0);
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
    f0: vec3<f32>,
) -> vec3<f32> {
    let ndotl = max(dot(n, l), 0.0);
    if (ndotl <= 0.0) {
        return vec3<f32>(0.0);
    }
    let ndotv = max(dot(n, v), 0.001);
    let h = normalize(v + l);
    let ndoth = max(dot(n, h), 0.0);
    let hdotv = max(dot(h, v), 0.0);

    let ndf = distribution_ggx(ndoth, roughness);
    let g = geometry_smith(ndotv, ndotl, roughness);
    let f = fresnel_schlick(hdotv, f0);

    let spec = (ndf * g * f) / max(4.0 * ndotv * ndotl, 0.001);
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

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let n = normalize(in.world_normal);
    let v = normalize(camera.camera_pos.xyz - in.world_pos);
    let ndotv = max(dot(n, v), 0.001);

    let tex_sample = textureSample(base_color_tex, base_color_sampler, in.uv);
    // Convert sRGB-authored instance tint to approximate linear so metallic PBR stays punchy.
    let tint_linear = pow(max(in.color.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
    var albedo = tex_sample.rgb * material.base_color_factor.rgb * tint_linear;

    var metallic = material.metallic_roughness_flags.x;
    var roughness = clamp(material.metallic_roughness_flags.y, 0.05, 0.98);
    let emissive_boost = camera.material_override.z;

    let is_ground = material.metallic_roughness_flags.w > 0.5 && in.surface_info.x > 1.5 && in.surface_info.x < 2.5;

    if (!is_ground) {
        if (camera.material_override.x >= 0.0) {
            metallic = camera.material_override.x;
        }
        if (camera.material_override.y >= 0.0) {
            roughness = clamp(camera.material_override.y, 0.05, 0.98);
        }
    } else {
        // Ground plane: crisp procedural reference grid with subtle specular sheen.
        metallic = 0.18;
        roughness = 0.58;

        let cell = in.world_pos.xz * 0.25;
        let minor_grid = abs(fract(cell - 0.5) - 0.5) / max(fwidth(cell), vec2<f32>(0.001));
        let minor_line = 1.0 - min(min(minor_grid.x, minor_grid.y), 1.0);

        let major_cell = in.world_pos.xz * 0.05;
        let major_grid = abs(fract(major_cell - 0.5) - 0.5) / max(fwidth(major_cell), vec2<f32>(0.001));
        let major_line = 1.0 - min(min(major_grid.x, major_grid.y), 1.0);

        let dist = length(in.world_pos.xz);
        let grid_fade = clamp(1.0 - dist / 145.0, 0.0, 1.0);
        albedo = mix(albedo, vec3<f32>(0.07, 0.14, 0.24), minor_line * 0.55 * grid_fade);
        albedo = mix(albedo, vec3<f32>(0.18, 0.42, 0.68), major_line * 0.85 * grid_fade);
    }

    let f0 = mix(vec3<f32>(0.04), albedo, metallic);

    // Primary warm sun key light + cool cyan rim/fill light
    let key_dir = normalize(camera.light_dir.xyz);
    let fill_dir = normalize(camera.fill_light_dir.xyz);
    let key_radiance = vec3<f32>(3.4, 3.15, 2.85);
    let fill_radiance = vec3<f32>(0.85, 1.35, 1.95);

    var lo = eval_directional_pbr(n, v, key_dir, key_radiance, albedo, metallic, roughness, f0);
    lo = lo + eval_directional_pbr(n, v, fill_dir, fill_radiance, albedo, metallic, roughness, f0);

    // Hemisphere diffuse + analytical specular IBL reflection so metallic facets gleam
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

    // Self-emissive (glTF emissiveFactor + instance emissive slot)
    let emissive = (material.emissive_factor.rgb + albedo * in.surface_info.y * 0.85) * emissive_boost;

    var hdr = ambient + lo + emissive;

    // Atmospheric distance fog in linear space
    let cam_dist = length(camera.camera_pos.xyz - in.world_pos);
    let fog_factor = clamp((cam_dist - 88.0) / 185.0, 0.0, 0.72);
    let fog_linear = pow(max(camera.fog_color.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
    hdr = mix(hdr, fog_linear, fog_factor);

    // ACES Filmic Tone Mapping (hardware sRGB render target applies gamma encoding)
    let mapped = aces_tonemap(hdr * 1.05);
    return vec4<f32>(mapped, in.color.a);
}

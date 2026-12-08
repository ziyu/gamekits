struct CameraUniform {
    view_proj: mat4x4<f32>,
    camera_pos: vec4<f32>,
    light_dir: vec4<f32>,
    sky_color: vec4<f32>,
    fog_color: vec4<f32>,
};

@group(0) @binding(0)
var<uniform> camera: CameraUniform;

struct VertexInput {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
};

struct InstanceInput {
    @location(2) pos_kind: vec4<f32>,
    @location(3) rot_vis: vec4<f32>,
    @location(4) scale_emissive: vec4<f32>,
    @location(5) color: vec4<f32>,
};

struct VertexOutput {
    @builtin(position) clip_position: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) world_normal: vec3<f32>,
    @location(2) color: vec4<f32>,
    @location(3) surface_info: vec2<f32>, // x = meshKind, y = emissive
};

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
        out.color = vec4<f32>(0.0);
        out.surface_info = vec2<f32>(0.0, 0.0);
        return out;
    }

    let mesh_kind = inst.pos_kind.w;
    var local_pos = v.position;
    // Pillar kind (1.0): subtle tapered top for visual distinction from cubes.
    if (mesh_kind > 0.5 && mesh_kind < 1.5 && local_pos.y > 0.0) {
        local_pos.x = local_pos.x * 0.78;
        local_pos.z = local_pos.z * 0.78;
    }

    let scale = max(abs(inst.scale_emissive.xyz), vec3<f32>(0.0001));
    let rot_mat = euler_xyz_matrix(inst.rot_vis.xyz);

    let scaled_pos = local_pos * inst.scale_emissive.xyz;
    let world_pos = rot_mat * scaled_pos + inst.pos_kind.xyz;
    let world_normal = normalize(rot_mat * (v.normal / scale));

    out.clip_position = camera.view_proj * vec4<f32>(world_pos, 1.0);
    out.world_pos = world_pos;
    out.world_normal = world_normal;
    out.color = inst.color;
    out.surface_info = vec2<f32>(mesh_kind, inst.scale_emissive.w);
    return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let n = normalize(in.world_normal);
    let l = normalize(camera.light_dir.xyz);
    let v = normalize(camera.camera_pos.xyz - in.world_pos);
    let h = normalize(l + v);

    let ndotl = max(dot(n, l), 0.0);
    let hemi = n.y * 0.5 + 0.5;
    let ambient = mix(vec3<f32>(0.12, 0.14, 0.18), camera.sky_color.rgb * 0.55, hemi);
    let sun_color = vec3<f32>(1.05, 0.98, 0.90);
    let spec = pow(max(dot(n, h), 0.0), 36.0) * 0.28;

    var base_color = in.color.rgb;

    // Ground plane (meshKind == 2.0): crisp procedural reference grid.
    if (in.surface_info.x > 1.5) {
        let cell = in.world_pos.xz * 0.25;
        let minor_grid = abs(fract(cell - 0.5) - 0.5) / max(fwidth(cell), vec2<f32>(0.001));
        let minor_line = 1.0 - min(min(minor_grid.x, minor_grid.y), 1.0);

        let major_cell = in.world_pos.xz * 0.05;
        let major_grid = abs(fract(major_cell - 0.5) - 0.5) / max(fwidth(major_cell), vec2<f32>(0.001));
        let major_line = 1.0 - min(min(major_grid.x, major_grid.y), 1.0);

        let dist = length(in.world_pos.xz);
        let grid_fade = clamp(1.0 - dist / 140.0, 0.0, 1.0);
        base_color = mix(base_color, vec3<f32>(0.24, 0.34, 0.46), minor_line * 0.45 * grid_fade);
        base_color = mix(base_color, vec3<f32>(0.42, 0.64, 0.85), major_line * 0.70 * grid_fade);
    }

    let lit = base_color * (ambient + sun_color * ndotl * 0.88) + vec3<f32>(spec) + base_color * in.surface_info.y * 0.65;

    // Gentle distance fog to emphasize 3D depth.
    let cam_dist = length(camera.camera_pos.xyz - in.world_pos);
    let fog_factor = clamp((cam_dist - 85.0) / 180.0, 0.0, 0.72);
    let final_rgb = mix(lit, camera.fog_color.rgb, fog_factor);

    return vec4<f32>(final_rgb, in.color.a);
}

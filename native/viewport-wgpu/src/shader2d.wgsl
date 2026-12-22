struct Uniform2D {
    viewport: vec4<f32>, // x = width_px, y = height_px, z = target_is_srgb (1.0 if hardware srgb), w = unused
}

@group(0) @binding(0)
var<uniform> u2d: Uniform2D;

@group(1) @binding(0)
var sprite_tex: texture_2d<f32>;
@group(1) @binding(1)
var sprite_sampler: sampler;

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
    let nx = (v.pos.x / max(u2d.viewport.x, 1.0)) * 2.0 - 1.0;
    let ny = 1.0 - (v.pos.y / max(u2d.viewport.y, 1.0)) * 2.0;
    out.clip = vec4<f32>(nx, ny, 0.0, 1.0);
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

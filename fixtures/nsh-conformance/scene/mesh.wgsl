// Conformance mesh + translucent navigation beacon. Both renderers compile these bytes.
@group(0) @binding(0) var<uniform> pose: vec4f; // angle, aspect correction, palette, selected
@group(0) @binding(1) var tile: texture_2d<f32>;
struct Vertex { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) shade: f32, @location(2) sprite: f32 }
const uv = array<vec2f,6>(vec2f(0,0), vec2f(1,0), vec2f(1,1), vec2f(0,0), vec2f(1,1), vec2f(0,1));
@vertex fn vs(@builtin(vertex_index) i: u32) -> Vertex {
  let t = uv[i % 6u]; let p = t * 2.0 - 1.0;
  if (i >= 36u) { return Vertex(vec4f((p.x * 0.35 + 0.35) * pose.y, p.y * 0.23 - 0.16, 0, 1), t, 1, 1); }
  let face = i / 6u;
  var xyz = vec3f(p,1); var n = vec3f(0,0,1);
  switch face {
    case 1u: { xyz = vec3f(1,p.y,-p.x); n = vec3f(1,0,0); }
    case 2u: { xyz = vec3f(-p.x,p.y,-1); n = vec3f(0,0,-1); }
    case 3u: { xyz = vec3f(-1,p.y,p.x); n = vec3f(-1,0,0); }
    case 4u: { xyz = vec3f(p.x,1,-p.y); n = vec3f(0,1,0); }
    case 5u: { xyz = vec3f(p.x,-1,p.y); n = vec3f(0,-1,0); }
    default: {}
  }
  let a = pose.x; let x = xyz.x*cos(a) + xyz.z*sin(a); let z = -xyz.x*sin(a) + xyz.z*cos(a);
  let y = xyz.y*0.90 - z*0.435;
  let light = dot(n,vec3f(-sin(a)*0.65,0.65,cos(a)*0.65));
  return Vertex(vec4f(x*0.42*pose.y,y*0.42,0.5,1),t,0.73+light*0.25,0);
}
@fragment fn fs(v: Vertex) -> @location(0) vec4f {
  let tex = textureLoad(tile, vec2i(fract(v.uv * 4.0) * 2.0), 0).r;
  if (v.sprite > 0.5) {
    let d = length((v.uv-0.5)*2.0); if (d > 1.0) { discard; }
    return vec4f(1.0,0.72,0.29,select(0.42,0.88,d>0.80));
  }
  let color = select(vec3f(0.26,0.85,0.79),vec3f(0.96,0.47,0.36),pose.z>0.5);
  let rim = min(min(v.uv.x,1.0-v.uv.x),min(v.uv.y,1.0-v.uv.y));
  return vec4f(select(color * v.shade * (0.67+0.33*tex), vec3f(1.0,0.90,0.54),pose.w>0.5 && rim<0.035),1);
}

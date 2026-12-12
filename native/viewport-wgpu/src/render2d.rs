use std::collections::HashMap;
use std::f32::consts::{PI, TAU};

use bytemuck::{Pod, Zeroable};
use serde::{Deserialize, Serialize};
use wgpu::util::DeviceExt;

pub type ColorRgba = [f32; 4];

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Viewport2D {
    pub logical_width: f32,
    pub logical_height: f32,
    pub camera_x: f32,
    pub camera_y: f32,
    pub zoom: f32,
    pub background_color: ColorRgba,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawList2D {
    pub viewport: Viewport2D,
    pub commands: Vec<Draw2DCommand>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Draw2DCommand {
    Rect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        fill: Option<ColorRgba>,
        stroke: Option<ColorRgba>,
        stroke_width: Option<f32>,
        rounding: Option<f32>,
        rotation: Option<f32>,
    },
    Circle {
        x: f32,
        y: f32,
        radius: f32,
        fill: Option<ColorRgba>,
        stroke: Option<ColorRgba>,
        stroke_width: Option<f32>,
    },
    Line {
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        color: ColorRgba,
        width: Option<f32>,
        dashed: Option<bool>,
    },
    Polygon {
        points: Vec<[f32; 2]>,
        fill: Option<ColorRgba>,
        stroke: Option<ColorRgba>,
        stroke_width: Option<f32>,
        closed: Option<bool>,
    },
    Arc {
        x: f32,
        y: f32,
        radius: f32,
        start_angle: f32,
        end_angle: f32,
        color: ColorRgba,
        width: Option<f32>,
    },
    ProgressBar {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        progress: f32,
        bg_color: ColorRgba,
        fill_color: ColorRgba,
        border_color: Option<ColorRgba>,
    },
    Text {
        x: f32,
        y: f32,
        text: String,
        color: ColorRgba,
        size: Option<f32>,
        align: Option<String>,
        bold: Option<bool>,
        bg_color: Option<ColorRgba>,
    },
    Sprite {
        asset_id: String,
        uv: Option<[f32; 4]>,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        tint: Option<ColorRgba>,
        rotation: Option<f32>,
    },
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
pub struct Vertex2D {
    pub pos: [f32; 2],
    pub uv: [f32; 2],
    pub color: [f32; 4],
}

impl Vertex2D {
    const ATTRIBS: [wgpu::VertexAttribute; 3] = wgpu::vertex_attr_array![
        0 => Float32x2,
        1 => Float32x2,
        2 => Float32x4,
    ];

    pub fn desc() -> wgpu::VertexBufferLayout<'static> {
        wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Vertex2D>() as wgpu::BufferAddress,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &Self::ATTRIBS,
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Pod, Zeroable)]
struct Uniform2D {
    viewport: [f32; 4],
}

#[derive(Clone, Debug)]
pub struct DrawBatch2D {
    pub texture_id: Option<String>,
    pub first_index: u32,
    pub index_count: u32,
}

#[derive(Clone, Copy, Debug)]
pub struct FittedViewport {
    pub left: f32,
    pub top: f32,
    pub width: f32,
    pub height: f32,
    pub scale: f32,
}

pub fn fit_viewport(surface_w: f32, surface_h: f32, v: &Viewport2D) -> FittedViewport {
    let lw = v.logical_width.max(1.0);
    let lh = v.logical_height.max(1.0);
    let scale = (surface_w / lw).min(surface_h / lh);
    let width = lw * scale;
    let height = lh * scale;
    FittedViewport {
        left: (surface_w - width) * 0.5,
        top: (surface_h - height) * 0.5,
        width,
        height,
        scale,
    }
}

#[derive(Default)]
pub struct BatchBuilder2D {
    pub vertices: Vec<Vertex2D>,
    pub indices: Vec<u32>,
    pub batches: Vec<DrawBatch2D>,
}

impl BatchBuilder2D {
    pub fn clear(&mut self) {
        self.vertices.clear();
        self.indices.clear();
        self.batches.clear();
    }

    fn push_indices(&mut self, texture_id: Option<&str>, idx_slice: &[u32]) {
        if idx_slice.is_empty() {
            return;
        }
        let first_index = self.indices.len() as u32;
        self.indices.extend_from_slice(idx_slice);
        let count = idx_slice.len() as u32;
        if let Some(last) = self.batches.last_mut()
            && last.texture_id.as_deref() == texture_id
        {
            last.index_count += count;
            return;
        }
        self.batches.push(DrawBatch2D {
            texture_id: texture_id.map(str::to_string),
            first_index,
            index_count: count,
        });
    }

    fn push_quad(
        &mut self,
        corners: [[f32; 2]; 4],
        uvs: [[f32; 2]; 4],
        color: ColorRgba,
        texture_id: Option<&str>,
    ) {
        if color[3] <= 0.0 {
            return;
        }
        let base = self.vertices.len() as u32;
        for i in 0..4 {
            self.vertices.push(Vertex2D {
                pos: corners[i],
                uv: uvs[i],
                color,
            });
        }
        self.push_indices(
            texture_id,
            &[base, base + 1, base + 2, base, base + 2, base + 3],
        );
    }

    fn push_rect_aligned(&mut self, x: f32, y: f32, w: f32, h: f32, color: ColorRgba) {
        if w <= 0.0 || h <= 0.0 || color[3] <= 0.0 {
            return;
        }
        self.push_quad(
            [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
            [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
            color,
            None,
        );
    }

    fn push_segment(&mut self, a: [f32; 2], b: [f32; 2], width: f32, color: ColorRgba) {
        if color[3] <= 0.0 || width <= 0.0 {
            return;
        }
        let dx = b[0] - a[0];
        let dy = b[1] - a[1];
        let len = (dx * dx + dy * dy).sqrt();
        if len < 1e-4 {
            return;
        }
        let half = width * 0.5;
        let nx = (-dy / len) * half;
        let ny = (dx / len) * half;
        self.push_quad(
            [
                [a[0] + nx, a[1] + ny],
                [b[0] + nx, b[1] + ny],
                [b[0] - nx, b[1] - ny],
                [a[0] - nx, a[1] - ny],
            ],
            [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
            color,
            None,
        );
    }

    fn push_polyline(&mut self, pts: &[[f32; 2]], closed: bool, width: f32, color: ColorRgba) {
        if pts.len() < 2 || color[3] <= 0.0 || width <= 0.0 {
            return;
        }
        for pair in pts.windows(2) {
            self.push_segment(pair[0], pair[1], width, color);
        }
        if closed && pts.len() >= 3 {
            self.push_segment(*pts.last().unwrap(), pts[0], width, color);
        }
    }

    fn push_filled_polygon(&mut self, pts: &[[f32; 2]], color: ColorRgba) {
        if pts.len() < 3 || color[3] <= 0.0 {
            return;
        }
        let base = self.vertices.len() as u32;
        for &p in pts {
            self.vertices.push(Vertex2D {
                pos: p,
                uv: [0.5, 0.5],
                color,
            });
        }
        let mut order: Vec<usize> = (0..pts.len()).collect();
        let cross = |a: [f32; 2], b: [f32; 2], c: [f32; 2]| {
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        };
        let area: f32 = pts
            .iter()
            .zip(pts.iter().cycle().skip(1))
            .map(|(a, b)| a[0] * b[1] - b[0] * a[1])
            .sum();
        if area < 0.0 {
            order.reverse();
        }
        let mut tris = Vec::with_capacity((pts.len() - 2) * 3);
        while order.len() >= 3 {
            let n = order.len();
            let ear = (0..n).find(|&i| {
                let a = order[(i + n - 1) % n];
                let b = order[i];
                let c = order[(i + 1) % n];
                cross(pts[a], pts[b], pts[c]) > 0.0
                    && order.iter().all(|&j| {
                        j == a
                            || j == b
                            || j == c
                            || cross(pts[a], pts[b], pts[j]) < 0.0
                            || cross(pts[b], pts[c], pts[j]) < 0.0
                            || cross(pts[c], pts[a], pts[j]) < 0.0
                    })
            });
            let Some(i) = ear else { break };
            tris.push(base + order[(i + n - 1) % n] as u32);
            tris.push(base + order[i] as u32);
            tris.push(base + order[(i + 1) % n] as u32);
            order.remove(i);
        }
        self.push_indices(None, &tris);
    }

    fn push_circle_fill(&mut self, center: [f32; 2], radius: f32, color: ColorRgba) {
        if radius <= 0.0 || color[3] <= 0.0 {
            return;
        }
        let segments = ((radius * 0.75).clamp(12.0, 48.0)) as usize;
        let base = self.vertices.len() as u32;
        self.vertices.push(Vertex2D {
            pos: center,
            uv: [0.5, 0.5],
            color,
        });
        for i in 0..segments {
            let angle = (i as f32 / segments as f32) * TAU;
            self.vertices.push(Vertex2D {
                pos: [
                    center[0] + angle.cos() * radius,
                    center[1] + angle.sin() * radius,
                ],
                uv: [0.5, 0.5],
                color,
            });
        }
        let mut tris = Vec::with_capacity(segments * 3);
        for i in 0..segments {
            let next = (i + 1) % segments;
            tris.push(base);
            tris.push(base + 1 + i as u32);
            tris.push(base + 1 + next as u32);
        }
        self.push_indices(None, &tris);
    }

    fn push_rounded_rect_points(
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        rounding: f32,
    ) -> Vec<[f32; 2]> {
        let r = rounding.min(w * 0.5).min(h * 0.5).max(0.0);
        if r < 0.5 {
            return vec![[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
        }
        let steps = 4usize;
        let corners = [
            ([x + w - r, y + r], -PI * 0.5, 0.0),
            ([x + w - r, y + h - r], 0.0, PI * 0.5),
            ([x + r, y + h - r], PI * 0.5, PI),
            ([x + r, y + r], PI, PI * 1.5),
        ];
        let mut pts = Vec::with_capacity(corners.len() * (steps + 1));
        for (c, a0, a1) in corners {
            for s in 0..=steps {
                let t = s as f32 / steps as f32;
                let a = a0 + (a1 - a0) * t;
                pts.push([c[0] + a.cos() * r, c[1] + a.sin() * r]);
            }
        }
        pts
    }

    fn push_text(
        &mut self,
        x: f32,
        y: f32,
        text: &str,
        color: ColorRgba,
        size_px: f32,
        align: Option<&str>,
        bg_color: Option<ColorRgba>,
    ) {
        if text.is_empty() {
            return;
        }
        let cell = (size_px / 7.0).max(1.0);
        let char_adv = cell * 6.0;
        let line_h = cell * 7.0;
        let char_count = text.chars().count();
        let total_w = (char_count as f32) * char_adv - cell;
        let start_x = match align.unwrap_or("left") {
            "center" => x - total_w * 0.5,
            "right" => x - total_w,
            _ => x,
        };
        let start_y = y - line_h * 0.5;

        if let Some(bg) = bg_color
            && bg[3] > 0.0
        {
            let pad_x = cell * 2.0;
            let pad_y = cell * 1.5;
            self.push_rect_aligned(
                start_x - pad_x,
                start_y - pad_y,
                total_w + pad_x * 2.0,
                line_h + pad_y * 2.0,
                bg,
            );
        }

        for (idx, ch) in text.chars().enumerate() {
            let glyph = glyph_5x7(ch);
            let gx = start_x + (idx as f32) * char_adv;
            for (row, &bits) in glyph.iter().enumerate() {
                if bits == 0 {
                    continue;
                }
                for col in 0..5 {
                    if (bits >> (4 - col)) & 1 != 0 {
                        self.push_rect_aligned(
                            gx + (col as f32) * cell,
                            start_y + (row as f32) * cell,
                            cell,
                            cell,
                            color,
                        );
                    }
                }
            }
        }
    }

    pub fn tessellate(&mut self, surface_w: f32, surface_h: f32, list: &DrawList2D) -> FittedViewport {
        self.clear();
        let v = &list.viewport;
        let fit = fit_viewport(surface_w, surface_h, v);
        let cx = fit.left + fit.width * 0.5;
        let cy = fit.top + fit.height * 0.5;
        let k = fit.scale * v.zoom.max(0.001);
        let pt = |x: f32, y: f32| -> [f32; 2] { [cx + (x - v.camera_x) * k, cy + (y - v.camera_y) * k] };
        let rot = |p: [f32; 2], center: [f32; 2], angle: f32| -> [f32; 2] {
            let (s, c) = angle.sin_cos();
            let dx = p[0] - center[0];
            let dy = p[1] - center[1];
            [center[0] + c * dx - s * dy, center[1] + s * dx + c * dy]
        };

        // Paint logical stage background.
        self.push_rect_aligned(fit.left, fit.top, fit.width, fit.height, v.background_color);

        for cmd in &list.commands {
            match cmd {
                Draw2DCommand::Rect {
                    x,
                    y,
                    w,
                    h,
                    fill,
                    stroke,
                    stroke_width,
                    rounding,
                    rotation,
                } => {
                    let p0 = pt(*x, *y);
                    let rw = *w * k;
                    let rh = *h * k;
                    let sw = stroke_width.unwrap_or(1.0) * k;
                    let angle = rotation.unwrap_or(0.0);
                    let mut poly = Self::push_rounded_rect_points(
                        p0[0],
                        p0[1],
                        rw,
                        rh,
                        rounding.unwrap_or(0.0) * k,
                    );
                    if angle.abs() > 1e-5 {
                        let center = [p0[0] + rw * 0.5, p0[1] + rh * 0.5];
                        for p in &mut poly {
                            *p = rot(*p, center, angle);
                        }
                    }
                    if let Some(c) = fill {
                        self.push_filled_polygon(&poly, *c);
                    }
                    if let Some(c) = stroke {
                        self.push_polyline(&poly, true, sw, *c);
                    }
                }
                Draw2DCommand::Circle {
                    x,
                    y,
                    radius,
                    fill,
                    stroke,
                    stroke_width,
                } => {
                    let center = pt(*x, *y);
                    let r = *radius * k;
                    if let Some(c) = fill {
                        self.push_circle_fill(center, r, *c);
                    }
                    if let Some(c) = stroke {
                        let segments = ((r * 0.75).clamp(16.0, 48.0)) as usize;
                        let ring: Vec<[f32; 2]> = (0..segments)
                            .map(|i| {
                                let a = (i as f32 / segments as f32) * TAU;
                                [center[0] + a.cos() * r, center[1] + a.sin() * r]
                            })
                            .collect();
                        self.push_polyline(&ring, true, stroke_width.unwrap_or(1.0) * k, *c);
                    }
                }
                Draw2DCommand::Line {
                    x1,
                    y1,
                    x2,
                    y2,
                    color,
                    width,
                    dashed,
                } => {
                    let a = pt(*x1, *y1);
                    let b = pt(*x2, *y2);
                    let w = width.unwrap_or(1.0) * k;
                    if dashed.unwrap_or(false) {
                        let dx = b[0] - a[0];
                        let dy = b[1] - a[1];
                        let len = (dx * dx + dy * dy).sqrt();
                        if len > 1e-4 {
                            let dash = 5.0 * k;
                            let gap = 4.0 * k;
                            let ux = dx / len;
                            let uy = dy / len;
                            let mut d = 0.0;
                            while d < len {
                                let end = (d + dash).min(len);
                                self.push_segment(
                                    [a[0] + ux * d, a[1] + uy * d],
                                    [a[0] + ux * end, a[1] + uy * end],
                                    w,
                                    *color,
                                );
                                d += dash + gap;
                            }
                        }
                    } else {
                        self.push_segment(a, b, w, *color);
                    }
                }
                Draw2DCommand::Polygon {
                    points,
                    fill,
                    stroke,
                    stroke_width,
                    closed,
                } => {
                    let projected: Vec<[f32; 2]> = points.iter().map(|p| pt(p[0], p[1])).collect();
                    if let Some(c) = fill {
                        self.push_filled_polygon(&projected, *c);
                    }
                    if let Some(c) = stroke {
                        self.push_polyline(
                            &projected,
                            closed.unwrap_or(true),
                            stroke_width.unwrap_or(1.0) * k,
                            *c,
                        );
                    }
                }
                Draw2DCommand::Arc {
                    x,
                    y,
                    radius,
                    start_angle,
                    end_angle,
                    color,
                    width,
                } => {
                    let center = pt(*x, *y);
                    let r = *radius * k;
                    let span = (*end_angle - *start_angle).abs();
                    let steps = ((span / TAU * 40.0).ceil() as usize).clamp(4, 64);
                    let arc_pts: Vec<[f32; 2]> = (0..=steps)
                        .map(|i| {
                            let t = i as f32 / steps as f32;
                            let a = *start_angle + (*end_angle - *start_angle) * t;
                            [center[0] + a.cos() * r, center[1] + a.sin() * r]
                        })
                        .collect();
                    self.push_polyline(&arc_pts, false, width.unwrap_or(2.0) * k, *color);
                }
                Draw2DCommand::ProgressBar {
                    x,
                    y,
                    w,
                    h,
                    progress,
                    bg_color,
                    fill_color,
                    border_color,
                } => {
                    let p0 = pt(*x, *y);
                    let rw = *w * k;
                    let rh = *h * k;
                    let frac = progress.clamp(0.0, 1.0);
                    self.push_rect_aligned(p0[0], p0[1], rw, rh, *bg_color);
                    if frac > 0.0 {
                        self.push_rect_aligned(p0[0], p0[1], rw * frac, rh, *fill_color);
                    }
                    if let Some(border) = border_color {
                        let corners = [
                            [p0[0], p0[1]],
                            [p0[0] + rw, p0[1]],
                            [p0[0] + rw, p0[1] + rh],
                            [p0[0], p0[1] + rh],
                        ];
                        self.push_polyline(&corners, true, 1.0 * k, *border);
                    }
                }
                Draw2DCommand::Text {
                    x,
                    y,
                    text,
                    color,
                    size,
                    align,
                    bg_color,
                    ..
                } => {
                    let p = pt(*x, *y);
                    self.push_text(
                        p[0],
                        p[1],
                        text,
                        *color,
                        size.unwrap_or(11.0) * k,
                        align.as_deref(),
                        *bg_color,
                    );
                }
                Draw2DCommand::Sprite {
                    asset_id,
                    uv,
                    x,
                    y,
                    w,
                    h,
                    tint,
                    rotation,
                } => {
                    let p0 = pt(*x, *y);
                    let rw = *w * k;
                    let rh = *h * k;
                    let [u0, v0, u1, v1] = uv.unwrap_or([0.0, 0.0, 1.0, 1.0]);
                    let mut corners = [
                        [p0[0], p0[1]],
                        [p0[0] + rw, p0[1]],
                        [p0[0] + rw, p0[1] + rh],
                        [p0[0], p0[1] + rh],
                    ];
                    let angle = rotation.unwrap_or(0.0);
                    if angle.abs() > 1e-5 {
                        let center = [p0[0] + rw * 0.5, p0[1] + rh * 0.5];
                        for c in &mut corners {
                            *c = rot(*c, center, angle);
                        }
                    }
                    self.push_quad(
                        corners,
                        [[u0, v0], [u1, v0], [u1, v1], [u0, v1]],
                        tint.unwrap_or([1.0, 1.0, 1.0, 1.0]),
                        Some(asset_id.as_str()),
                    );
                }
            }
        }
        fit
    }
}

pub struct GpuTexture2D {
    pub _texture: wgpu::Texture,
    pub bind_group: wgpu::BindGroup,
}

pub struct Renderer2D {
    pipeline: wgpu::RenderPipeline,
    uniform_buffer: wgpu::Buffer,
    uniform_bind_group: wgpu::BindGroup,
    texture_bind_group_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    white_texture: GpuTexture2D,
    textures: HashMap<String, GpuTexture2D>,
    vertex_buffer: wgpu::Buffer,
    vertex_capacity: usize,
    index_buffer: wgpu::Buffer,
    index_capacity: usize,
    builder: BatchBuilder2D,
}

impl Renderer2D {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue, color_format: wgpu::TextureFormat) -> Self {
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("gamekits-wgpu-2d-shader"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader2d.wgsl").into()),
        });

        let uniform_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("gamekits-2d-uniform"),
            contents: bytemuck::bytes_of(&Uniform2D {
                viewport: [1.0, 1.0, 0.0, 0.0],
            }),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });

        let uniform_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("gamekits-2d-uniform-bgl"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });

        let uniform_bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("gamekits-2d-uniform-bg"),
            layout: &uniform_bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform_buffer.as_entire_binding(),
            }],
        });

        let texture_bind_group_layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("gamekits-2d-tex-bgl"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("gamekits-2d-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        let white_texture = create_gpu_texture(
            device,
            queue,
            &texture_bind_group_layout,
            &sampler,
            "white-1x1",
            1,
            1,
            &[255, 255, 255, 255],
        );

        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("gamekits-2d-pipeline-layout"),
            bind_group_layouts: &[Some(&uniform_bgl), Some(&texture_bind_group_layout)],
            immediate_size: 0,
        });

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("gamekits-2d-pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                buffers: &[Vertex2D::desc()],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                targets: &[Some(wgpu::ColorTargetState {
                    format: color_format,
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
                compilation_options: wgpu::PipelineCompilationOptions::default(),
            }),
            primitive: wgpu::PrimitiveState {
                topology: wgpu::PrimitiveTopology::TriangleList,
                cull_mode: None,
                ..Default::default()
            },
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });

        let vertex_capacity = 4096;
        let index_capacity = 8192;
        let vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("gamekits-2d-vb"),
            size: (vertex_capacity * std::mem::size_of::<Vertex2D>()) as u64,
            usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("gamekits-2d-ib"),
            size: (index_capacity * std::mem::size_of::<u32>()) as u64,
            usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        Self {
            pipeline,
            uniform_buffer,
            uniform_bind_group,
            texture_bind_group_layout,
            sampler,
            white_texture,
            textures: HashMap::new(),
            vertex_buffer,
            vertex_capacity,
            index_buffer,
            index_capacity,
            builder: BatchBuilder2D::default(),
        }
    }

    pub fn upload_texture(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        asset_id: String,
        width: u32,
        height: u32,
        rgba: &[u8],
    ) {
        let tex = create_gpu_texture(
            device,
            queue,
            &self.texture_bind_group_layout,
            &self.sampler,
            &asset_id,
            width,
            height,
            rgba,
        );
        self.textures.insert(asset_id, tex);
    }

    pub fn unload_texture(&mut self, asset_id: &str) {
        self.textures.remove(asset_id);
    }

    pub fn texture_count(&self) -> usize {
        self.textures.len()
    }

    #[allow(clippy::too_many_arguments)]
    pub fn render(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        target: &wgpu::TextureView,
        encoder: &mut wgpu::CommandEncoder,
        color_format: wgpu::TextureFormat,
        width: u32,
        height: u32,
        clear_color: Option<wgpu::Color>,
        draw_list: &DrawList2D,
    ) -> (u32, u64) {
        let fit = self
            .builder
            .tessellate(width.max(1) as f32, height.max(1) as f32, draw_list);

        if self.builder.vertices.len() > self.vertex_capacity {
            self.vertex_capacity = self.builder.vertices.len().next_power_of_two();
            self.vertex_buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("gamekits-2d-vb"),
                size: (self.vertex_capacity * std::mem::size_of::<Vertex2D>()) as u64,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
        }
        if self.builder.indices.len() > self.index_capacity {
            self.index_capacity = self.builder.indices.len().next_power_of_two();
            self.index_buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("gamekits-2d-ib"),
                size: (self.index_capacity * std::mem::size_of::<u32>()) as u64,
                usage: wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
        }

        queue.write_buffer(
            &self.uniform_buffer,
            0,
            bytemuck::bytes_of(&Uniform2D {
                viewport: [
                    width.max(1) as f32,
                    height.max(1) as f32,
                    if color_format.is_srgb() { 1.0 } else { 0.0 },
                    0.0,
                ],
            }),
        );
        if !self.builder.vertices.is_empty() {
            queue.write_buffer(
                &self.vertex_buffer,
                0,
                bytemuck::cast_slice(&self.builder.vertices),
            );
        }
        if !self.builder.indices.is_empty() {
            queue.write_buffer(
                &self.index_buffer,
                0,
                bytemuck::cast_slice(&self.builder.indices),
            );
        }

        let load_op = match clear_color {
            Some(c) => wgpu::LoadOp::Clear(c),
            None => wgpu::LoadOp::Load,
        };
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("gamekits-2d-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target,
                resolve_target: None,
                depth_slice: None,
                ops: wgpu::Operations {
                    load: load_op,
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });

        let sx = (fit.left.floor().max(0.0) as u32).min(width.max(1));
        let sy = (fit.top.floor().max(0.0) as u32).min(height.max(1));
        let sw = (fit.width.ceil().max(1.0) as u32).min(width.max(1).saturating_sub(sx));
        let sh = (fit.height.ceil().max(1.0) as u32).min(height.max(1).saturating_sub(sy));
        if sw == 0 || sh == 0 || self.builder.indices.is_empty() {
            return (0, 0);
        }

        pass.set_scissor_rect(sx, sy, sw, sh);
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &self.uniform_bind_group, &[]);
        pass.set_vertex_buffer(0, self.vertex_buffer.slice(..));
        pass.set_index_buffer(self.index_buffer.slice(..), wgpu::IndexFormat::Uint32);

        let mut draw_calls = 0u32;
        let mut triangles = 0u64;
        for batch in &self.builder.batches {
            let tex = batch
                .texture_id
                .as_deref()
                .and_then(|id| self.textures.get(id))
                .unwrap_or(&self.white_texture);
            pass.set_bind_group(1, &tex.bind_group, &[]);
            pass.draw_indexed(batch.first_index..(batch.first_index + batch.index_count), 0, 0..1);
            draw_calls += 1;
            triangles += (batch.index_count / 3) as u64;
        }
        (draw_calls, triangles)
    }
}

#[allow(clippy::too_many_arguments)]
fn create_gpu_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    layout: &wgpu::BindGroupLayout,
    sampler: &wgpu::Sampler,
    label: &str,
    width: u32,
    height: u32,
    rgba: &[u8],
) -> GpuTexture2D {
    let texture = device.create_texture_with_data(
        queue,
        &wgpu::TextureDescriptor {
            label: Some(label),
            size: wgpu::Extent3d {
                width: width.max(1),
                height: height.max(1),
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        },
        wgpu::util::TextureDataOrder::LayerMajor,
        rgba,
    );
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some(label),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&view),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::Sampler(sampler),
            },
        ],
    });
    GpuTexture2D {
        _texture: texture,
        bind_group,
    }
}

/// Compact 5x7 uppercase/ASCII bitmap glyphs for world-space 2D labels without egui.
fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch.to_ascii_uppercase() {
        'A' => [0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'B' => [0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E],
        'C' => [0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E],
        'D' => [0x1C, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1C],
        'E' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F],
        'F' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
        'G' => [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
        'H' => [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
        'J' => [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0C],
        'K' => [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
        'L' => [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F],
        'M' => [0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11],
        'N' => [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
        'O' => [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
        'Q' => [0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D],
        'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
        'S' => [0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E],
        'T' => [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
        'U' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'V' => [0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04],
        'W' => [0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11],
        'X' => [0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11],
        'Y' => [0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04],
        'Z' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F],
        '0' => [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
        '1' => [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
        '2' => [0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F],
        '3' => [0x1E, 0x01, 0x01, 0x0E, 0x01, 0x01, 0x1E],
        '4' => [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
        '5' => [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
        '6' => [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
        '7' => [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
        '8' => [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
        '9' => [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
        '-' => [0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00],
        '+' => [0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00],
        '.' => [0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C],
        ':' => [0x00, 0x0C, 0x0C, 0x00, 0x0C, 0x0C, 0x00],
        '/' => [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
        '%' => [0x19, 0x19, 0x02, 0x04, 0x08, 0x13, 0x13],
        '(' => [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
        ')' => [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
        '_' => [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F],
        ' ' => [0x00; 7],
        _ => [0x1F, 0x11, 0x15, 0x15, 0x15, 0x11, 0x1F],
    }
}

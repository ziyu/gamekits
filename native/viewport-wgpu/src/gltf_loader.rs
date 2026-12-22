use std::collections::HashMap;

use glam::{Mat4, Quat, Vec3};

use crate::animation::{
    AnimationClipData, ChannelValues, JointChannel, MAX_JOINTS_PER_SKIN, SkinData,
};
use crate::protocol::{LoadedMeshData, LoadedTextureData, MaterialUniform, Vertex};

pub fn load_glb_from_bytes(
    mesh_id: u32,
    asset_id: &str,
    bytes: &[u8],
) -> Result<LoadedMeshData, String> {
    let gltf_data = gltf::Gltf::from_slice(bytes)
        .map_err(|e| format!("Invalid GLB binary for '{asset_id}': {e}"))?;
    let document = gltf_data.document;
    let bin = gltf_data
        .blob
        .as_deref()
        .ok_or_else(|| format!("GLB '{asset_id}' missing binary chunk"))?;

    let mut vertices: Vec<Vertex> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    let mut material_uniform = MaterialUniform {
        base_color_factor: [1.0, 1.0, 1.0, 1.0],
        metallic_roughness_flags: [0.7, 0.25, 1.0, 0.0],
        emissive_factor: [0.0, 0.0, 0.0, 0.0],
    };
    let mut base_color_rgba: Option<(u32, u32, Vec<u8>)> = None;

    for mesh in document.meshes() {
        for primitive in mesh.primitives() {
            let reader =
                primitive.reader(|buffer| if buffer.index() == 0 { Some(bin) } else { None });

            let positions: Vec<[f32; 3]> = reader
                .read_positions()
                .ok_or_else(|| format!("GLB '{asset_id}' primitive missing POSITION"))?
                .collect();

            let normals: Vec<[f32; 3]> = match reader.read_normals() {
                Some(iter) => iter.collect(),
                None => vec![[0.0, 1.0, 0.0]; positions.len()],
            };

            let uvs: Vec<[f32; 2]> = match reader.read_tex_coords(0) {
                Some(coords) => coords.into_f32().collect(),
                None => vec![[0.0, 0.0]; positions.len()],
            };

            let joints: Vec<[u32; 4]> = match reader.read_joints(0) {
                Some(iter) => iter
                    .into_u16()
                    .map(|j| {
                        [
                            (j[0] as u32).min((MAX_JOINTS_PER_SKIN - 1) as u32),
                            (j[1] as u32).min((MAX_JOINTS_PER_SKIN - 1) as u32),
                            (j[2] as u32).min((MAX_JOINTS_PER_SKIN - 1) as u32),
                            (j[3] as u32).min((MAX_JOINTS_PER_SKIN - 1) as u32),
                        ]
                    })
                    .collect(),
                None => vec![[0, 0, 0, 0]; positions.len()],
            };

            let weights: Vec<[f32; 4]> = match reader.read_weights(0) {
                Some(iter) => iter
                    .into_f32()
                    .map(|w| {
                        let sum = w[0] + w[1] + w[2] + w[3];
                        if sum > 1e-5 {
                            [w[0] / sum, w[1] / sum, w[2] / sum, w[3] / sum]
                        } else {
                            [1.0, 0.0, 0.0, 0.0]
                        }
                    })
                    .collect(),
                None => vec![[1.0, 0.0, 0.0, 0.0]; positions.len()],
            };

            let base_vertex = vertices.len() as u32;
            for i in 0..positions.len() {
                vertices.push(Vertex {
                    position: positions[i],
                    normal: normals.get(i).copied().unwrap_or([0.0, 1.0, 0.0]),
                    uv: uvs.get(i).copied().unwrap_or([0.0, 0.0]),
                    joints: joints.get(i).copied().unwrap_or([0, 0, 0, 0]),
                    weights: weights.get(i).copied().unwrap_or([1.0, 0.0, 0.0, 0.0]),
                });
            }

            if let Some(read_indices) = reader.read_indices() {
                for idx in read_indices.into_u32() {
                    indices.push(base_vertex + idx);
                }
            } else {
                for i in 0..positions.len() as u32 {
                    indices.push(base_vertex + i);
                }
            }

            if base_color_rgba.is_none() {
                let mat = primitive.material();
                let pbr = mat.pbr_metallic_roughness();
                let em = mat.emissive_factor();
                material_uniform = MaterialUniform {
                    base_color_factor: pbr.base_color_factor(),
                    metallic_roughness_flags: [
                        pbr.metallic_factor(),
                        pbr.roughness_factor().clamp(0.04, 1.0),
                        1.0,
                        0.0,
                    ],
                    emissive_factor: [em[0], em[1], em[2], 0.0],
                };

                if let Some(tex_info) = pbr.base_color_texture()
                    && let gltf::image::Source::View { view, mime_type } =
                        tex_info.texture().source().source()
                {
                    let start = view.offset();
                    let end = start + view.length();
                    if end <= bin.len()
                        && (mime_type == "image/png" || mime_type == "image/jpeg")
                    {
                        base_color_rgba = Some(decode_image_rgba(&bin[start..end])?);
                    }
                }
            }
        }
    }

    if vertices.is_empty() || indices.is_empty() {
        return Err(format!("GLB '{asset_id}' contained no renderable geometry"));
    }

    let (skin, node_to_joint) = parse_primary_skin(&document, bin);
    let animations = if !node_to_joint.is_empty() {
        parse_animations(&document, bin, &node_to_joint)
    } else {
        Vec::new()
    };

    Ok(LoadedMeshData {
        mesh_id,
        asset_id: asset_id.to_string(),
        vertices,
        indices,
        material: material_uniform,
        base_color_rgba,
        skin,
        animations,
    })
}

pub fn decode_texture_bytes(
    asset_id: &str,
    bytes: &[u8],
    mime_hint: &str,
    raw_width: u32,
    raw_height: u32,
) -> Result<LoadedTextureData, String> {
    if mime_hint == "image/rgba" {
        let expected = (raw_width as usize)
            .checked_mul(raw_height as usize)
            .and_then(|n| n.checked_mul(4))
            .ok_or_else(|| format!("Invalid RGBA dimensions for '{asset_id}'"))?;
        if raw_width == 0 || raw_height == 0 || bytes.len() != expected {
            return Err(format!(
                "RGBA byte length mismatch for '{asset_id}': got {}, expected {expected}",
                bytes.len()
            ));
        }
        return Ok(LoadedTextureData {
            asset_id: asset_id.to_string(),
            width: raw_width,
            height: raw_height,
            rgba: bytes.to_vec(),
        });
    }

    let is_svg = mime_hint == "image/svg+xml"
        || bytes
            .iter()
            .copied()
            .skip_while(|b| b.is_ascii_whitespace())
            .take(4)
            .collect::<Vec<_>>()
            == b"<svg";
    if is_svg {
        let source = std::str::from_utf8(bytes)
            .map_err(|e| format!("SVG '{asset_id}' is not valid UTF-8: {e}"))?;
        let (width, height, rgba) = decode_svg_rgba(source)?;
        return Ok(LoadedTextureData {
            asset_id: asset_id.to_string(),
            width,
            height,
            rgba,
        });
    }

    let (width, height, rgba) = decode_image_rgba(bytes)?;
    Ok(LoadedTextureData {
        asset_id: asset_id.to_string(),
        width,
        height,
        rgba,
    })
}

pub fn decode_image_rgba(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    let img = image::load_from_memory(bytes)
        .map_err(|e| format!("Failed to decode image bytes: {e}"))?
        .to_rgba8();
    let (width, height) = img.dimensions();
    if width == 0 || height == 0 || width > 4096 || height > 4096 {
        return Err(format!("Unsupported texture dimensions {width}x{height}"));
    }
    Ok((width, height, img.into_raw()))
}

pub fn decode_svg_rgba(source: &str) -> Result<(u32, u32, Vec<u8>), String> {
    let opt = resvg::usvg::Options::default();
    let tree = resvg::usvg::Tree::from_str(source, &opt)
        .map_err(|e| format!("Failed to parse SVG: {e}"))?;
    let size = tree.size().to_int_size();
    let width = size.width();
    let height = size.height();
    if width == 0 || height == 0 || width > 4096 || height > 4096 {
        return Err(format!("Unsupported SVG dimensions {width}x{height}"));
    }
    let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)
        .ok_or_else(|| "Failed to allocate SVG pixmap".to_string())?;
    resvg::render(&tree, resvg::tiny_skia::Transform::default(), &mut pixmap.as_mut());
    // Convert tiny_skia premultiplied RGBA into straight RGBA for texture upload.
    let mut rgba = Vec::with_capacity((width * height * 4) as usize);
    for px in pixmap.pixels() {
        let c = px.demultiply();
        rgba.extend_from_slice(&[c.red(), c.green(), c.blue(), c.alpha()]);
    }
    Ok((width, height, rgba))
}

fn parse_primary_skin(
    document: &gltf::Document,
    bin: &[u8],
) -> (Option<SkinData>, HashMap<usize, usize>) {
    let Some(skin) = document.skins().next() else {
        return (None, HashMap::new());
    };

    let joint_nodes: Vec<gltf::Node<'_>> = skin.joints().take(MAX_JOINTS_PER_SKIN).collect();
    if joint_nodes.is_empty() {
        return (None, HashMap::new());
    }

    let mut node_to_joint = HashMap::with_capacity(joint_nodes.len());
    for (joint_idx, node) in joint_nodes.iter().enumerate() {
        node_to_joint.insert(node.index(), joint_idx);
    }

    let mut node_parent: HashMap<usize, usize> = HashMap::new();
    for node in document.nodes() {
        for child in node.children() {
            node_parent.insert(child.index(), node.index());
        }
    }

    let mut joint_names = Vec::with_capacity(joint_nodes.len());
    let mut joint_parents = Vec::with_capacity(joint_nodes.len());
    let mut bind_translations = Vec::with_capacity(joint_nodes.len());
    let mut bind_rotations = Vec::with_capacity(joint_nodes.len());
    let mut bind_scales = Vec::with_capacity(joint_nodes.len());

    for (joint_idx, node) in joint_nodes.iter().enumerate() {
        joint_names.push(
            node.name()
                .map(str::to_string)
                .unwrap_or_else(|| format!("joint_{joint_idx}")),
        );
        let parent_joint = node_parent
            .get(&node.index())
            .and_then(|parent_node_idx| node_to_joint.get(parent_node_idx).copied());
        joint_parents.push(parent_joint);

        let (t, r, s) = node.transform().decomposed();
        bind_translations.push(Vec3::from_array(t));
        bind_rotations.push(Quat::from_xyzw(r[0], r[1], r[2], r[3]).normalize());
        bind_scales.push(Vec3::from_array(s));
    }

    let reader = skin.reader(|buffer| if buffer.index() == 0 { Some(bin) } else { None });
    let mut inverse_bind_matrices: Vec<Mat4> = match reader.read_inverse_bind_matrices() {
        Some(iter) => iter
            .take(joint_nodes.len())
            .map(|cols| Mat4::from_cols_array_2d(&cols))
            .collect(),
        None => vec![Mat4::IDENTITY; joint_nodes.len()],
    };
    while inverse_bind_matrices.len() < joint_nodes.len() {
        inverse_bind_matrices.push(Mat4::IDENTITY);
    }

    (
        Some(SkinData {
            joint_names,
            joint_parents,
            bind_translations,
            bind_rotations,
            bind_scales,
            inverse_bind_matrices,
        }),
        node_to_joint,
    )
}

fn parse_animations(
    document: &gltf::Document,
    bin: &[u8],
    node_to_joint: &HashMap<usize, usize>,
) -> Vec<AnimationClipData> {
    let mut clips = Vec::new();
    for (idx, anim) in document.animations().enumerate() {
        let name = anim
            .name()
            .map(str::to_string)
            .unwrap_or_else(|| format!("clip_{idx}"));
        let mut duration_sec = 0.0f32;
        let mut channels = Vec::new();

        for channel in anim.channels() {
            let target_node_idx = channel.target().node().index();
            let Some(&joint_index) = node_to_joint.get(&target_node_idx) else {
                continue;
            };
            let reader =
                channel.reader(|buffer| if buffer.index() == 0 { Some(bin) } else { None });
            let Some(inputs) = reader.read_inputs() else {
                continue;
            };
            let times: Vec<f32> = inputs.collect();
            if let Some(&last_t) = times.last()
                && last_t > duration_sec
            {
                duration_sec = last_t;
            }
            let Some(outputs) = reader.read_outputs() else {
                continue;
            };
            let values = match outputs {
                gltf::animation::util::ReadOutputs::Translations(iter) => {
                    ChannelValues::Translation(iter.map(Vec3::from_array).collect())
                }
                gltf::animation::util::ReadOutputs::Rotations(rot) => ChannelValues::Rotation(
                    rot.into_f32()
                        .map(|q| Quat::from_xyzw(q[0], q[1], q[2], q[3]).normalize())
                        .collect(),
                ),
                gltf::animation::util::ReadOutputs::Scales(iter) => {
                    ChannelValues::Scale(iter.map(Vec3::from_array).collect())
                }
                _ => continue,
            };
            channels.push(JointChannel {
                joint_index,
                times,
                values,
            });
        }

        clips.push(AnimationClipData {
            name,
            duration_sec,
            channels,
        });
    }
    clips
}

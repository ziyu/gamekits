use std::io::Cursor;
use std::path::{Path, PathBuf};

use crate::protocol::{LoadedMeshData, MaterialUniform, Vertex};

pub fn resolve_asset_path(assets_dir: &Path, source_path: &str) -> PathBuf {
    let raw = Path::new(source_path);
    if raw.is_absolute() && raw.exists() {
        return raw.to_path_buf();
    }
    let joined = assets_dir.join(source_path);
    if joined.exists() {
        return joined;
    }
    raw.to_path_buf()
}

pub fn load_glb_from_path(
    mesh_id: u32,
    asset_id: &str,
    assets_dir: &Path,
    source_path: &str,
) -> Result<LoadedMeshData, String> {
    let resolved = resolve_asset_path(assets_dir, source_path);
    let bytes = std::fs::read(&resolved).map_err(|e| {
        format!(
            "Failed to read glTF/GLB asset '{}' at '{}': {e}",
            asset_id,
            resolved.display()
        )
    })?;
    load_glb_from_bytes(mesh_id, asset_id, &bytes)
}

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
            let reader = primitive.reader(|buffer| {
                if buffer.index() == 0 {
                    Some(bin)
                } else {
                    None
                }
            });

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

            let base_vertex = vertices.len() as u32;
            for i in 0..positions.len() {
                vertices.push(Vertex {
                    position: positions[i],
                    normal: normals.get(i).copied().unwrap_or([0.0, 1.0, 0.0]),
                    uv: uvs.get(i).copied().unwrap_or([0.0, 0.0]),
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

                if let Some(tex_info) = pbr.base_color_texture() {
                    if let gltf::image::Source::View { view, mime_type } =
                        tex_info.texture().source().source()
                    {
                        if mime_type == "image/png" {
                            let start = view.offset();
                            let end = start + view.length();
                            if end <= bin.len() {
                                base_color_rgba = Some(decode_png_rgba(&bin[start..end])?);
                            }
                        }
                    }
                }
            }
        }
    }

    if vertices.is_empty() || indices.is_empty() {
        return Err(format!("GLB '{asset_id}' contained no renderable geometry"));
    }

    Ok(LoadedMeshData {
        mesh_id,
        asset_id: asset_id.to_string(),
        vertices,
        indices,
        material: material_uniform,
        base_color_rgba,
    })
}

fn decode_png_rgba(png_bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    let mut decoder = png::Decoder::new(Cursor::new(png_bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder
        .read_info()
        .map_err(|e| format!("Failed to decode embedded PNG header: {e}"))?;
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let info = reader
        .next_frame(&mut buf)
        .map_err(|e| format!("Failed to decode embedded PNG pixels: {e}"))?;
    let raw = &buf[..info.buffer_size()];

    let rgba = match info.color_type {
        png::ColorType::Rgba => raw.to_vec(),
        png::ColorType::Rgb => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for chunk in raw.chunks_exact(3) {
                out.extend_from_slice(&[chunk[0], chunk[1], chunk[2], 255]);
            }
            out
        }
        png::ColorType::GrayscaleAlpha => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for chunk in raw.chunks_exact(2) {
                out.extend_from_slice(&[chunk[0], chunk[0], chunk[0], chunk[1]]);
            }
            out
        }
        png::ColorType::Grayscale => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for &v in raw {
                out.extend_from_slice(&[v, v, v, 255]);
            }
            out
        }
        other => return Err(format!("Unsupported PNG color type: {other:?}")),
    };

    Ok((info.width, info.height, rgba))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_checked_in_pbr_glb_assets() {
        let assets_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../assets");

        let monument = load_glb_from_path(
            1,
            "model.beacon-monument",
            &assets_dir,
            "beacon-monument.glb",
        )
        .expect("beacon-monument.glb should load cleanly");
        assert!(monument.vertices.len() >= 100);
        assert!(monument.indices.len() >= 100);
        assert!(monument.material.metallic_roughness_flags[0] > 0.5);
        let (w, h, rgba) = monument
            .base_color_rgba
            .expect("beacon-monument.glb should embed PNG texture");
        assert_eq!(w, 128);
        assert_eq!(h, 128);
        assert_eq!(rgba.len(), (w * h * 4) as usize);

        let drone = load_glb_from_path(2, "model.orbital-drone", &assets_dir, "orbital-drone.glb")
            .expect("orbital-drone.glb should load cleanly");
        assert!(drone.vertices.len() >= 36);
        assert!(drone.indices.len() >= 36);
        assert!(drone.base_color_rgba.is_some());
    }
}

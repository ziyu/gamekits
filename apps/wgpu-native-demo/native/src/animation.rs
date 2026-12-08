use glam::{Mat4, Quat, Vec3};
use serde::Deserialize;

pub const MAX_JOINTS_PER_SKIN: usize = 64;
pub const MAX_SKIN_POSES: usize = 64;

#[derive(Clone, Debug)]
pub struct SkinData {
    pub joint_names: Vec<String>,
    pub joint_parents: Vec<Option<usize>>,
    pub bind_translations: Vec<Vec3>,
    pub bind_rotations: Vec<Quat>,
    pub bind_scales: Vec<Vec3>,
    pub inverse_bind_matrices: Vec<Mat4>,
}

#[derive(Clone, Debug)]
pub enum ChannelValues {
    Translation(Vec<Vec3>),
    Rotation(Vec<Quat>),
    Scale(Vec<Vec3>),
}

#[derive(Clone, Debug)]
pub struct JointChannel {
    pub joint_index: usize,
    pub times: Vec<f32>,
    pub values: ChannelValues,
}

#[derive(Clone, Debug)]
pub struct AnimationClipData {
    pub name: String,
    pub duration_sec: f32,
    pub channels: Vec<JointChannel>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimationPoseLayerCommand {
    pub clip_name: String,
    pub time_sec: f32,
    #[serde(default = "default_weight")]
    pub weight: f32,
    #[serde(default = "default_mode")]
    pub mode: String,
}

fn default_weight() -> f32 {
    1.0
}

fn default_mode() -> String {
    "replace".to_string()
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimationPoseCommand {
    pub pose_slot: u32,
    pub mesh_id: u32,
    #[serde(default)]
    pub layers: Vec<AnimationPoseLayerCommand>,
}

#[derive(Clone, Debug)]
pub struct MeshSkinAsset {
    pub skin: SkinData,
    pub clips: Vec<AnimationClipData>,
}

fn find_keyframe_segment(times: &[f32], t: f32) -> (usize, usize, f32) {
    if times.is_empty() {
        return (0, 0, 0.0);
    }
    if times.len() == 1 || t <= times[0] {
        return (0, 0, 0.0);
    }
    let last = times.len() - 1;
    if t >= times[last] {
        return (last, last, 0.0);
    }
    let idx = times.partition_point(|&kt| kt <= t);
    let i0 = idx.saturating_sub(1);
    let i1 = idx.min(last);
    let t0 = times[i0];
    let t1 = times[i1];
    let span = t1 - t0;
    let alpha = if span > 1e-6 {
        ((t - t0) / span).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (i0, i1, alpha)
}

fn sample_vec3(times: &[f32], values: &[Vec3], t: f32) -> Vec3 {
    if values.is_empty() {
        return Vec3::ZERO;
    }
    let (i0, i1, alpha) = find_keyframe_segment(times, t);
    let a = values[i0.min(values.len() - 1)];
    let b = values[i1.min(values.len() - 1)];
    a.lerp(b, alpha)
}

fn sample_quat(times: &[f32], values: &[Quat], t: f32) -> Quat {
    if values.is_empty() {
        return Quat::IDENTITY;
    }
    let (i0, i1, alpha) = find_keyframe_segment(times, t);
    let a = values[i0.min(values.len() - 1)].normalize();
    let mut b = values[i1.min(values.len() - 1)].normalize();
    if a.dot(b) < 0.0 {
        b = -b;
    }
    a.slerp(b, alpha).normalize()
}

fn find_clip<'a>(clips: &'a [AnimationClipData], clip_name: &str) -> Option<&'a AnimationClipData> {
    clips
        .iter()
        .find(|c| c.name == clip_name)
        .or_else(|| clips.iter().find(|c| c.name.eq_ignore_ascii_case(clip_name)))
        .or_else(|| clips.first())
}

/// Evaluates layered `@gamekits/animator-core` playback frames onto a glTF skeleton,
/// producing GPU skinning matrices (`world * inverseBindMatrix`) in `out_matrices`.
pub fn evaluate_skin_pose(
    skin: &SkinData,
    clips: &[AnimationClipData],
    layers: &[AnimationPoseLayerCommand],
    out_matrices: &mut [[[f32; 4]; 4]],
) {
    let joint_count = skin.joint_names.len().min(MAX_JOINTS_PER_SKIN).min(out_matrices.len());
    if joint_count == 0 {
        return;
    }

    let mut translations = skin.bind_translations[..joint_count].to_vec();
    let mut rotations = skin.bind_rotations[..joint_count].to_vec();
    let mut scales = skin.bind_scales[..joint_count].to_vec();

    for layer in layers {
        let weight = layer.weight.clamp(0.0, 1.0);
        if weight <= 1e-5 {
            continue;
        }
        let Some(clip) = find_clip(clips, &layer.clip_name) else {
            continue;
        };
        let t = if clip.duration_sec > 1e-5 {
            layer.time_sec.clamp(0.0, clip.duration_sec)
        } else {
            0.0
        };
        let is_additive = layer.mode.eq_ignore_ascii_case("additive");

        for ch in &clip.channels {
            let j = ch.joint_index;
            if j >= joint_count {
                continue;
            }
            match &ch.values {
                ChannelValues::Translation(vals) => {
                    let sampled = sample_vec3(&ch.times, vals, t);
                    if is_additive {
                        let delta = sampled - skin.bind_translations[j];
                        translations[j] += delta * weight;
                    } else if weight >= 0.999 {
                        translations[j] = sampled;
                    } else {
                        translations[j] = translations[j].lerp(sampled, weight);
                    }
                }
                ChannelValues::Rotation(vals) => {
                    let sampled = sample_quat(&ch.times, vals, t);
                    if is_additive {
                        let bind_inv = skin.bind_rotations[j].normalize().inverse();
                        let mut delta = (sampled * bind_inv).normalize();
                        if delta.w < 0.0 {
                            delta = -delta;
                        }
                        let weighted = Quat::IDENTITY.slerp(delta, weight).normalize();
                        rotations[j] = (weighted * rotations[j]).normalize();
                    } else if weight >= 0.999 {
                        rotations[j] = sampled;
                    } else {
                        let cur = rotations[j].normalize();
                        let mut target = sampled;
                        if cur.dot(target) < 0.0 {
                            target = -target;
                        }
                        rotations[j] = cur.slerp(target, weight).normalize();
                    }
                }
                ChannelValues::Scale(vals) => {
                    let sampled = sample_vec3(&ch.times, vals, t);
                    if is_additive {
                        let delta = sampled - skin.bind_scales[j];
                        scales[j] += delta * weight;
                    } else if weight >= 0.999 {
                        scales[j] = sampled;
                    } else {
                        scales[j] = scales[j].lerp(sampled, weight);
                    }
                }
            }
        }
    }

    // Forward kinematics with safe topological resolution regardless of joint ordering.
    let mut local_mats = Vec::with_capacity(joint_count);
    for j in 0..joint_count {
        local_mats.push(Mat4::from_scale_rotation_translation(
            scales[j],
            rotations[j],
            translations[j],
        ));
    }

    let mut world_mats = vec![Mat4::IDENTITY; joint_count];
    let mut resolved = vec![false; joint_count];

    fn resolve_world(
        j: usize,
        parents: &[Option<usize>],
        local: &[Mat4],
        world: &mut [Mat4],
        resolved: &mut [bool],
        depth: usize,
    ) -> Mat4 {
        if resolved[j] {
            return world[j];
        }
        let mat = if depth < MAX_JOINTS_PER_SKIN {
            if let Some(parent) = parents[j] {
                if parent < local.len() && parent != j {
                    let p_world = resolve_world(parent, parents, local, world, resolved, depth + 1);
                    p_world * local[j]
                } else {
                    local[j]
                }
            } else {
                local[j]
            }
        } else {
            local[j]
        };
        world[j] = mat;
        resolved[j] = true;
        mat
    }

    for j in 0..joint_count {
        let w = resolve_world(
            j,
            &skin.joint_parents,
            &local_mats,
            &mut world_mats,
            &mut resolved,
            0,
        );
        let ibm = skin
            .inverse_bind_matrices
            .get(j)
            .copied()
            .unwrap_or(Mat4::IDENTITY);
        out_matrices[j] = (w * ibm).to_cols_array_2d();
    }

    // Fill unused joint slots with identity.
    let id = Mat4::IDENTITY.to_cols_array_2d();
    for slot in &mut out_matrices[joint_count..] {
        *slot = id;
    }
}

use std::collections::HashMap;
use std::sync::{
    Arc, LazyLock, Mutex,
    atomic::{AtomicU32, Ordering},
};

use nsh_core::prelude::*;
use serde::Serialize;
use viewport_wgpu::{
    AnimationPoseCommand, BATCH_STRIDE, CAMERA_STRIDE, DrawList2D, FramePacket, MeshBatch,
    RenderFrameStats, ResourceCommand, SceneLighting, decode_texture_bytes, load_glb_from_bytes,
};

static NEXT_WGPU_SLOT: AtomicU32 = AtomicU32::new(1);

pub struct WgpuSlotState {
    pub frame: FramePacket,
    pub pending_resources: Vec<ResourceCommand>,
    pub next_mesh_id: u32,
    pub stats: RenderFrameStats,
}

impl Default for WgpuSlotState {
    fn default() -> Self {
        Self {
            frame: FramePacket::default(),
            pending_resources: Vec::new(),
            next_mesh_id: 1,
            stats: RenderFrameStats::default(),
        }
    }
}

pub struct WgpuSlot {
    pub state: Mutex<WgpuSlotState>,
}

pub static WGPU_SLOTS: LazyLock<Mutex<HashMap<u32, Arc<WgpuSlot>>>> = LazyLock::new(Default::default);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MeshRegistrationReply {
    mesh_id: u32,
    vertex_count: usize,
    index_count: usize,
    has_texture: bool,
    has_skin: bool,
    animation_clips: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TextureRegistrationReply {
    asset_id: String,
    width: u32,
    height: u32,
}

/// Binary mailbox for `@gamekits/driver-wgpu` (3D PBR + GPU Skinning + 2D DrawList + Assets).
#[module]
pub struct ViewportHost;

#[module]
impl ViewportHost {
    pub fn open() -> u32 {
        let id = NEXT_WGPU_SLOT.fetch_add(1, Ordering::Relaxed);
        let slot = Arc::new(WgpuSlot {
            state: Mutex::new(WgpuSlotState::default()),
        });
        WGPU_SLOTS.lock().unwrap().insert(id, slot);
        id
    }

    pub fn close(id: u32) {
        let mut slots = WGPU_SLOTS.lock().unwrap();
        slots.remove(&id);
        eprintln!("gamekits.wgpu close id={id} live={}", slots.len());
    }

    pub fn live_count() -> u32 {
        WGPU_SLOTS.lock().unwrap().len() as u32
    }

    pub fn submit_frame(
        id: u32,
        camera_bytes: Vec<u8>,
        instance_bytes: Vec<u8>,
        instance_count: u32,
        batch_bytes: Vec<u8>,
        batch_count: u32,
    ) {
        let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() else {
            return;
        };
        let mut guard = slot.state.lock().unwrap();
        if camera_bytes.len() >= CAMERA_STRIDE * 4 {
            for (i, chunk) in camera_bytes
                .chunks_exact(4)
                .take(CAMERA_STRIDE)
                .enumerate()
            {
                guard.frame.camera_floats[i] =
                    f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            }
        }
        guard.frame.instance_bytes = instance_bytes;
        guard.frame.instance_count = instance_count as usize;
        guard.frame.mesh_batches.clear();
        let stride_bytes = BATCH_STRIDE * 4;
        for chunk in batch_bytes
            .chunks_exact(stride_bytes)
            .take(batch_count as usize)
        {
            let mesh_id = u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            let first_instance = u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
            let count = u32::from_le_bytes([chunk[8], chunk[9], chunk[10], chunk[11]]);
            guard.frame.mesh_batches.push(MeshBatch {
                mesh_id,
                first_instance,
                instance_count: count,
            });
        }
        guard.frame.has_3d = instance_count > 0;
    }

    pub fn submit_draw_list_2d(id: u32, draw_list_json: String) -> Result<(), String> {
        let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() else {
            return Ok(());
        };
        let parsed = if draw_list_json.trim().is_empty() {
            None
        } else {
            Some(
                serde_json::from_str::<DrawList2D>(&draw_list_json)
                    .map_err(|e| format!("Invalid DrawList2D JSON: {e}"))?,
            )
        };
        slot.state.lock().unwrap().frame.draw_list_2d = parsed;
        Ok(())
    }

    pub fn submit_animation_poses(id: u32, poses_json: String) -> Result<(), String> {
        let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() else {
            return Ok(());
        };
        let poses: Vec<AnimationPoseCommand> = if poses_json.trim().is_empty() {
            Vec::new()
        } else {
            serde_json::from_str(&poses_json)
                .map_err(|e| format!("Invalid AnimationPoseCommand JSON: {e}"))?
        };
        slot.state.lock().unwrap().frame.animation_poses = poses;
        Ok(())
    }

    pub fn set_lighting(id: u32, lighting_json: String) -> Result<(), String> {
        let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() else {
            return Ok(());
        };
        let lighting = if lighting_json.trim().is_empty() {
            None
        } else {
            Some(
                serde_json::from_str::<SceneLighting>(&lighting_json)
                    .map_err(|e| format!("Invalid SceneLighting JSON: {e}"))?,
            )
        };
        slot.state.lock().unwrap().frame.lighting = lighting;
        Ok(())
    }

    pub fn set_material_preset(id: u32, preset: String) {
        if let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() {
            slot.state.lock().unwrap().frame.material_preset = preset;
        }
    }

    pub fn load_mesh_bytes(id: u32, asset_id: String, bytes: Vec<u8>) -> Result<String, String> {
        let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() else {
            return Err(format!("Unknown viewport slot {id}"));
        };
        let mesh_id = {
            let mut guard = slot.state.lock().unwrap();
            let allocated = guard.next_mesh_id;
            guard.next_mesh_id += 1;
            allocated
        };
        let loaded = load_glb_from_bytes(mesh_id, &asset_id, &bytes)?;
        let reply = MeshRegistrationReply {
            mesh_id,
            vertex_count: loaded.vertices.len(),
            index_count: loaded.indices.len(),
            has_texture: loaded.base_color_rgba.is_some(),
            has_skin: loaded.skin.is_some(),
            animation_clips: loaded.animations.iter().map(|c| c.name.clone()).collect(),
        };
        slot.state
            .lock()
            .unwrap()
            .pending_resources
            .push(ResourceCommand::UploadMesh(loaded));
        serde_json::to_string(&reply).map_err(|e| e.to_string())
    }

    pub fn unload_mesh(id: u32, mesh_id: u32) {
        if let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() {
            slot.state
                .lock()
                .unwrap()
                .pending_resources
                .push(ResourceCommand::UnloadMesh(mesh_id));
        }
    }

    pub fn load_texture_bytes(
        id: u32,
        asset_id: String,
        bytes: Vec<u8>,
        mime_hint: String,
        width: u32,
        height: u32,
    ) -> Result<String, String> {
        let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() else {
            return Err(format!("Unknown viewport slot {id}"));
        };
        let tex = decode_texture_bytes(&asset_id, &bytes, &mime_hint, width, height)?;
        let reply = TextureRegistrationReply {
            asset_id: tex.asset_id.clone(),
            width: tex.width,
            height: tex.height,
        };
        slot.state
            .lock()
            .unwrap()
            .pending_resources
            .push(ResourceCommand::UploadTexture(tex));
        serde_json::to_string(&reply).map_err(|e| e.to_string())
    }

    pub fn unload_texture(id: u32, asset_id: String) {
        if let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() {
            slot.state
                .lock()
                .unwrap()
                .pending_resources
                .push(ResourceCommand::UnloadTexture(asset_id));
        }
    }

    pub fn stats(id: u32) -> String {
        let Some(slot) = WGPU_SLOTS.lock().unwrap().get(&id).cloned() else {
            return "{}".to_string();
        };
        let stats = slot.state.lock().unwrap().stats.clone();
        serde_json::to_string(&stats).unwrap_or_else(|_| "{}".to_string())
    }
}

import type { AnimatorBindingDefinition } from "@gamekits/animator-core";
import type {
  AnimationPlaybackAdapter,
  AnimationPlaybackAdapterSnapshot,
  AnimationPlaybackFrame
} from "@gamekits/animator-core/playback";
import { GameError } from "@gamekits/core";
import type { RenderObjectId } from "@gamekits/renderer-core";
import type { WgpuAnimationPoseCommand, WgpuNativeHostBridge, WgpuRendererAdapter } from "./types";

const MAX_POSE_SLOTS = 64;

type BoundControllerRecord = {
  controllerId: string;
  renderObjectId: RenderObjectId;
  poseSlot: number;
  generation: number;
  binding: AnimatorBindingDefinition;
  latestPose?: WgpuAnimationPoseCommand | undefined;
};

export type CreateWgpuAnimationPlaybackAdapterOptions = {
  id?: string | undefined;
  renderer: WgpuRendererAdapter;
  bridge: () => WgpuNativeHostBridge | undefined;
};

/**
 * Native wgpu skeletal playback adapter implementing `@gamekits/animator-core/playback`.
 *
 * Architecture & ownership split:
 * - `@gamekits/animator-core` is the sole owner of state machines, layer weights/modes,
 *   transitions, playback clocks (`framePolicy: "continuous"`), and animation markers.
 * - This adapter allocates a compact GPU pose slot (`0..63`) per bound skinned render object
 *   and batches evaluated `AnimationPlaybackFrame` layer descriptors into a single per-frame
 *   `submitAnimationPoses` call.
 * - Rust parses `.glb` `skins` + `animations`, evaluates layered TRS SLERP/LERP + forward
 *   kinematics + inverseBindMatrices natively, and uploads joint matrices directly into the
 *   WGSL GPU Storage Buffer — avoiding per-joint FFI traffic and JS Float32 mat4 churn.
 */
export function createWgpuAnimationPlaybackAdapter(
  options: CreateWgpuAnimationPlaybackAdapterOptions
): AnimationPlaybackAdapter {
  const id = options.id ?? "animator.wgpu";
  const controllers = new Map<string, BoundControllerRecord>();
  const usedSlots = new Set<number>();
  let appliedFrames = 0;
  let appliedBatches = 0;
  let disposed = false;

  const allocPoseSlot = (): number => {
    for (let slot = 0; slot < MAX_POSE_SLOTS; slot += 1) {
      if (!usedSlots.has(slot)) {
        usedSlots.add(slot);
        return slot;
      }
    }
    throw new GameError(
      "animator.wgpu.pose_slot_exhausted",
      `Wgpu animation adapter supports at most ${MAX_POSE_SLOTS} concurrent skinned controllers`,
      { adapterId: id, maxPoseSlots: MAX_POSE_SLOTS }
    );
  };

  const flushPosesToHost = (): void => {
    const bridge = options.bridge();
    if (!bridge?.submitAnimationPoses) {
      return;
    }
    const commands: WgpuAnimationPoseCommand[] = [];
    for (const rec of controllers.values()) {
      if (rec.latestPose) {
        commands.push(rec.latestPose);
      }
    }
    bridge.submitAnimationPoses(JSON.stringify(commands));
  };

  const buildPoseCommand = (
    record: BoundControllerRecord,
    frame: AnimationPlaybackFrame
  ): WgpuAnimationPoseCommand => {
    const nativeObj = options.renderer.native().object(record.renderObjectId);
    return {
      poseSlot: record.poseSlot,
      meshId: nativeObj.meshId,
      layers: frame.layers.map((layer) => ({
        clipName: layer.backendClip ?? layer.clipId,
        timeSec: Math.max(0, layer.timeMs) / 1000,
        weight: Math.max(0, Math.min(1, layer.weight)),
        mode: layer.mode
      }))
    };
  };

  const ingestFrame = (controllerId: string, frame: AnimationPlaybackFrame): boolean => {
    const record = controllers.get(controllerId);
    if (!record) {
      return false;
    }
    if (!Number.isInteger(frame.generation) || frame.generation < 0) {
      throw new GameError(
        "animator.wgpu.invalid_generation",
        "Invalid animation frame generation",
        {
          adapterId: id,
          controllerId,
          generation: frame.generation
        }
      );
    }
    if (frame.generation < record.generation) {
      return false;
    }
    if (frame.controllerId !== controllerId || frame.renderObjectId !== record.renderObjectId) {
      throw new GameError(
        "animator.wgpu.frame_mismatch",
        "Animation playback frame does not match controller binding",
        {
          adapterId: id,
          controllerId,
          expectedObjectId: record.renderObjectId,
          actualObjectId: frame.renderObjectId
        }
      );
    }
    record.generation = frame.generation;
    record.latestPose = buildPoseCommand(record, frame);
    appliedFrames += 1;
    return true;
  };

  return {
    id,
    framePolicy: "continuous",
    bind(controllerId, binding, renderObjectId) {
      if (disposed) {
        throw new GameError("animator.wgpu.disposed", "Wgpu animation adapter is disposed", {
          adapterId: id
        });
      }
      const existing = controllers.get(controllerId);
      if (existing) {
        usedSlots.delete(existing.poseSlot);
      }
      const poseSlot = allocPoseSlot();
      options.renderer.native().setObjectPoseSlot(renderObjectId, poseSlot);
      controllers.set(controllerId, {
        controllerId,
        renderObjectId,
        poseSlot,
        generation: 0,
        binding: structuredClone(binding)
      });
    },
    apply(controllerId, frame) {
      if (ingestFrame(controllerId, frame)) {
        flushPosesToHost();
      }
    },
    applyBatch(frames) {
      appliedBatches += 1;
      let changed = false;
      for (const frame of frames) {
        if (ingestFrame(frame.controllerId, frame)) {
          changed = true;
        }
      }
      if (changed) {
        flushPosesToHost();
      }
    },
    reset(controllerId, generation) {
      const record = controllers.get(controllerId);
      if (!record) {
        return;
      }
      record.generation = Math.max(record.generation, generation);
      record.latestPose = undefined;
      flushPosesToHost();
    },
    unbind(controllerId) {
      const record = controllers.get(controllerId);
      if (!record) {
        return;
      }
      controllers.delete(controllerId);
      usedSlots.delete(record.poseSlot);
      try {
        options.renderer.native().setObjectPoseSlot(record.renderObjectId, undefined);
      } catch {
        // Render object may already be destroyed during teardown.
      }
      flushPosesToHost();
    },
    snapshot(): AnimationPlaybackAdapterSnapshot {
      let retainedFrames = 0;
      for (const rec of controllers.values()) {
        if (rec.latestPose) retainedFrames += 1;
      }
      return {
        id,
        boundControllers: controllers.size,
        retainedFrames,
        appliedFrames,
        disposed,
        details: {
          appliedBatches,
          activePoseSlots: usedSlots.size
        }
      };
    },
    dispose() {
      if (disposed) {
        return;
      }
      for (const rec of controllers.values()) {
        try {
          options.renderer.native().setObjectPoseSlot(rec.renderObjectId, undefined);
        } catch {
          // Ignore already-destroyed objects on shutdown.
        }
      }
      controllers.clear();
      usedSlots.clear();
      flushPosesToHost();
      disposed = true;
    }
  };
}

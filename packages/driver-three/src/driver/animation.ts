import type {
  AnimationPlaybackAdapter,
  AnimationPlaybackFrame
} from "@gamekits/animator-core/playback";
import { GameError } from "@gamekits/core";
import type { RenderCommand, RenderNodePath } from "@gamekits/renderer-core";
import type { AnimationClip, Object3D } from "three";
import { createThreeAnimationMixers, type ThreeAnimationSample } from "./animation-mixer";
import { resolveNodePath, type ThreeRenderRecord } from "./object-registry";
import type { ThreeAnimationSnapshot } from "./types";

type BoundController = {
  owner: string;
  objectId: string;
  target: RenderNodePath | undefined;
  generation: number;
};

type PreparedFrame = {
  controller: BoundController;
  generation: number;
  targets: Map<Object3D, ThreeAnimationSample[]>;
};

export type ThreeAnimationRuntime = ReturnType<typeof createThreeAnimationRuntime>;

/** Renderer and playback adapter share this owner; neither creates an independent native clock. */
export function createThreeAnimationRuntime(options: {
  id: string;
  record(objectId: string): ThreeRenderRecord;
  requestRender(): void;
  batch<T>(callback: () => T): T;
}) {
  const mixers = createThreeAnimationMixers((objectId) => options.record(objectId).native);
  const controllers = new Map<string, BoundController>();
  let appliedFrames = 0;
  let appliedBatches = 0;

  function prepare(controllerId: string, frame: AnimationPlaybackFrame): PreparedFrame | undefined {
    const controller = controllers.get(controllerId);
    if (!controller) return undefined;
    assertNumber("generation", frame.generation);
    if (frame.generation < controller.generation) return undefined;
    if (
      !Number.isInteger(frame.generation) ||
      frame.controllerId !== controllerId ||
      frame.renderObjectId !== controller.objectId
    ) {
      throw new GameError(
        "renderer.three.animation_frame_mismatch",
        "Animation frame does not match its controller binding",
        { controllerId, objectId: controller.objectId }
      );
    }
    const record = options.record(controller.objectId);
    const targets = new Map<Object3D, ThreeAnimationSample[]>();
    const keys = new Set<string>();
    for (const layer of frame.layers) {
      assertNumber("timeMs", layer.timeMs);
      assertNumber("normalizedTime", layer.normalizedTime, 1);
      assertNumber("speed", layer.speed);
      assertNumber("weight", layer.weight, 1);
      if ((layer.mode !== "replace" && layer.mode !== "additive") || keys.has(layer.layerId)) {
        throw new GameError(
          "renderer.three.invalid_animation_layer",
          "Animation layers need unique ids and a supported blending mode",
          { layerId: layer.layerId, mode: layer.mode }
        );
      }
      keys.add(layer.layerId);
      const root = resolveTarget(record, layer.target ?? controller.target);
      const clip = resolveClip(record, root, layer.backendClip ?? layer.clipId);
      if (
        layer.mode === "additive" &&
        clip.tracks.some(
          (track) => track.ValueTypeName === "bool" || track.ValueTypeName === "string"
        )
      ) {
        throw new GameError(
          "renderer.three.unsupported_animation_blend",
          "Additive layers require numeric, vector, color, or quaternion tracks",
          { layerId: layer.layerId, clip: clip.name }
        );
      }
      const samples = targets.get(root) ?? [];
      samples.push({
        key: layer.layerId,
        clip,
        mode: layer.mode,
        // Semantic duration can differ from the imported native duration. Core owns progress.
        time: layer.normalizedTime * clip.duration,
        weight: layer.weight
      });
      targets.set(root, samples);
    }
    mixers.assertAvailable(controller.owner, [...targets.keys()]);
    return { controller, generation: frame.generation, targets };
  }

  function applyPrepared(prepared: PreparedFrame): void {
    const { controller, generation, targets } = prepared;
    if (generation > controller.generation) mixers.releaseOwner(controller.owner);
    mixers.sample(controller.owner, controller.objectId, targets);
    controller.generation = generation;
    appliedFrames += 1;
    options.requestRender();
  }

  const adapter: AnimationPlaybackAdapter = {
    id: options.id,
    framePolicy: "continuous",
    bind(controllerId, binding, objectId) {
      // Validate the new binding before releasing an existing controller.
      resolveTarget(options.record(objectId), binding.target);
      const owner = `controller:${controllerId}`;
      const changed = mixers.releaseOwner(owner);
      controllers.set(controllerId, {
        owner,
        objectId,
        target: Array.isArray(binding.target) ? [...binding.target] : binding.target,
        generation: 0
      });
      if (changed) options.requestRender();
    },
    apply(controllerId, frame) {
      const prepared = prepare(controllerId, frame);
      if (prepared) applyPrepared(prepared);
    },
    applyBatch(frames) {
      const prepared: PreparedFrame[] = [];
      const seen = new Set<string>();
      const roots = new Set<Object3D>();
      const ancestors = new Set<Object3D>();
      // Validate the entire batch before changing any pose or releasing any existing action.
      for (const frame of frames) {
        if (seen.has(frame.controllerId)) {
          throw new GameError(
            "renderer.three.duplicate_animation_frame",
            "An animation batch can contain only one frame per controller",
            { controllerId: frame.controllerId }
          );
        }
        seen.add(frame.controllerId);
        const plan = prepare(frame.controllerId, frame);
        if (!plan) continue;
        for (const root of plan.targets.keys()) {
          claimBatchTarget(root, roots, ancestors);
        }
        prepared.push(plan);
      }
      options.batch(() => {
        for (const plan of prepared) applyPrepared(plan);
      });
      appliedBatches += 1;
    },
    reset(controllerId, generation) {
      assertNumber("generation", generation);
      if (!Number.isInteger(generation)) {
        throw new GameError(
          "renderer.three.invalid_animation_value",
          "Generation must be an integer"
        );
      }
      const controller = controllers.get(controllerId);
      if (!controller || generation < controller.generation) return;
      const changed = mixers.releaseOwner(controller.owner);
      controller.generation = generation;
      if (changed) options.requestRender();
    },
    unbind(controllerId) {
      const controller = controllers.get(controllerId);
      if (!controller) return;
      const changed = mixers.releaseOwner(controller.owner);
      controllers.delete(controllerId);
      if (changed) options.requestRender();
    },
    snapshot() {
      return {
        id: options.id,
        boundControllers: controllers.size,
        retainedFrames: 0,
        appliedFrames,
        details: { ...mixers.snapshot(), appliedBatches }
      };
    },
    dispose() {
      const changed = mixers.snapshot().mixers > 0;
      mixers.clear();
      controllers.clear();
      if (changed) options.requestRender();
    }
  };

  return {
    adapter,
    command(record: ThreeRenderRecord, command: RenderCommand) {
      const root = resolveTarget(record, command.target);
      const owner = `command:${JSON.stringify([record.id, command.target === undefined ? "" : resolveNodePath(command.target)])}`;
      if (command.type === "animation.stop") {
        mixers.releaseOwner(owner);
        return;
      }
      const args = command.args ?? {};
      const clipName = args.clip ?? args.animationId;
      if (clipName !== undefined && typeof clipName !== "string") {
        throw new GameError(
          "renderer.three.invalid_animation_value",
          "Animation clip must be a string"
        );
      }
      const clip = resolveClip(record, root, clipName);
      const timeMs = readNumber(args, "timeMs", 0);
      const speed = readNumber(args, "speed", 1);
      const weight = readNumber(args, "weight", 1);
      assertNumber("weight", weight, 1);
      const loop = args.loop ?? command.type === "animation.play";
      if (typeof loop !== "boolean") {
        throw new GameError(
          "renderer.three.invalid_animation_value",
          "Animation loop must be a boolean"
        );
      }
      const seconds = timeMs / 1000;
      const sample: ThreeAnimationSample = {
        key: "command",
        clip,
        mode: "replace",
        time:
          loop && clip.duration > 0 ? seconds % clip.duration : Math.min(seconds, clip.duration),
        weight
      };
      mixers.assertAvailable(owner, [root]);
      if (command.type === "animation.play") {
        mixers.play(owner, record.id, root, sample, { speed, loop: loop && clip.duration > 0 });
      } else {
        mixers.sample(owner, record.id, new Map([[root, [sample]]]));
      }
    },
    update(deltaMs: number) {
      assertNumber("deltaMs", deltaMs);
      if (deltaMs > 0 && mixers.update(deltaMs)) options.requestRender();
    },
    releaseObject(objectId: string) {
      mixers.releaseObject(objectId);
      for (const [id, controller] of controllers) {
        if (controller.objectId === objectId) controllers.delete(id);
      }
    },
    clear() {
      mixers.clear();
      controllers.clear();
    },
    snapshot(): ThreeAnimationSnapshot {
      return { ...mixers.snapshot(), boundControllers: controllers.size };
    }
  };
}

function resolveTarget(record: ThreeRenderRecord, target: RenderNodePath | undefined): Object3D {
  if (target === undefined) return record.native;
  const path = resolveNodePath(target);
  const native = record.nodes.get(path);
  if (native) return native;
  throw new GameError("renderer.missing_node", `Missing render node: ${path}`, {
    objectId: record.id,
    nodePath: path
  });
}

function resolveClip(
  record: ThreeRenderRecord,
  target: Object3D,
  name: string | undefined
): AnimationClip {
  let current: Object3D | null = target;
  while (current) {
    const imported: unknown = current.userData?.assetAnimations;
    const clips = current.animations?.length
      ? current.animations
      : Array.isArray(imported)
        ? (imported as AnimationClip[])
        : [];
    if (clips.length > 0) {
      const matches =
        name === undefined && clips.length === 1
          ? clips
          : clips.filter((clip) => clip.name === name);
      if (matches.length === 1) {
        const clip = matches[0]!;
        assertNumber("clip.duration", clip.duration);
        if (typeof clip.clone !== "function" || !Array.isArray(clip.tracks)) {
          throw new GameError(
            "renderer.three.invalid_animation_clip",
            "Animation requires a native AnimationClip"
          );
        }
        return clip;
      }
      throw new GameError(
        "renderer.three.animation_clip_missing",
        `Animation clip is missing or ambiguous: ${name ?? "(unspecified)"}`,
        { objectId: record.id, clip: name, availableClips: clips.map((clip) => clip.name) }
      );
    }
    if (current === record.native) break;
    current = current.parent;
  }
  throw new GameError("renderer.three.animation_clip_missing", "Animation target has no clips", {
    objectId: record.id,
    clip: name
  });
}

function readNumber(args: Record<string, unknown>, key: string, fallback: number): number {
  const value = args[key] ?? fallback;
  assertNumber(key, value);
  return value;
}

function assertNumber(name: string, value: unknown, max = Infinity): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
    throw new GameError("renderer.three.invalid_animation_value", `Invalid animation ${name}`, {
      name,
      value
    });
  }
}

function claimBatchTarget(root: Object3D, roots: Set<Object3D>, ancestors: Set<Object3D>): void {
  let current: Object3D | null = root;
  let conflict = ancestors.has(root);
  while (current) {
    conflict ||= roots.has(current);
    current = current.parent;
  }
  if (conflict) {
    throw new GameError(
      "renderer.three.animation_target_owned",
      "Controllers in an animation batch must have independent targets"
    );
  }
  roots.add(root);
  current = root.parent;
  while (current) {
    ancestors.add(current);
    current = current.parent;
  }
}

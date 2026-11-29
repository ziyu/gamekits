import { GameError } from "@gamekits/core";
import {
  AdditiveAnimationBlendMode,
  AnimationClip,
  AnimationMixer,
  AnimationUtils,
  LoopOnce,
  LoopRepeat,
  NormalAnimationBlendMode,
  type AnimationAction,
  type Box3,
  type Object3D,
  type SkinnedMesh,
  type Sphere
} from "three";

export type ThreeAnimationSample = {
  key: string;
  clip: AnimationClip;
  mode: "replace" | "additive";
  time: number;
  weight: number;
};

type ManagedAction = {
  source: AnimationClip;
  mode: ThreeAnimationSample["mode"];
  action: AnimationAction;
};

type ManagedMixer = {
  root: Object3D;
  owner: string;
  objectId: string;
  objectRoot: Object3D;
  skinnedMeshes: SkinnedMesh[];
  mixer: AnimationMixer;
  actions: Map<string, ManagedAction>;
  clock: "host" | "frame";
};

/** Owns native mixers and actions only; state selection and gameplay time belong to animator-core. */
export function createThreeAnimationMixers(resolveObject: (objectId: string) => Object3D) {
  const mixers = new Map<Object3D, ManagedMixer>();
  const ownerRoots = new Map<string, Set<Object3D>>();
  const objectRoots = new Map<string, Set<Object3D>>();
  const additiveClips = new WeakMap<AnimationClip, AnimationClip>();

  function assertAvailable(owner: string, roots: Object3D[]): void {
    for (let index = 0; index < roots.length; index += 1) {
      const root = roots[index]!;
      if (root.isObject3D !== true) {
        throw new GameError(
          "renderer.three.invalid_animation_target",
          "Animation requires an Object3D"
        );
      }
      for (const previous of roots.slice(0, index)) {
        if (overlaps(root, previous)) {
          throw new GameError(
            "renderer.three.animation_target_overlap",
            "Animation targets in one frame must not contain one another"
          );
        }
      }
      if (mixers.get(root)?.owner === owner) continue;
      for (const current of mixers.values()) {
        if (current.owner !== owner && overlaps(root, current.root)) {
          throw new GameError(
            "renderer.three.animation_target_owned",
            "Animation target already has a playback owner; stop or unbind it first",
            { owner, currentOwner: current.owner, objectId: current.objectId }
          );
        }
      }
    }
  }

  function getMixer(root: Object3D, owner: string, objectId: string): ManagedMixer {
    let state = mixers.get(root);
    if (!state) {
      const objectRoot = resolveObject(objectId);
      state = {
        root,
        owner,
        objectId,
        objectRoot,
        skinnedMeshes: findAffectedSkinnedMeshes(objectRoot, root),
        mixer: new AnimationMixer(root),
        actions: new Map(),
        clock: "frame"
      };
      mixers.set(root, state);
      addRoot(ownerRoots, owner, root);
      addRoot(objectRoots, objectId, root);
    }
    return state;
  }

  function removeAction(state: ManagedMixer, key: string): void {
    const managed = state.actions.get(key);
    if (!managed) return;
    managed.action.stop();
    state.mixer.uncacheAction(managed.action.getClip(), state.root);
    state.actions.delete(key);
  }

  function getAction(state: ManagedMixer, sample: ThreeAnimationSample): AnimationAction {
    let managed = state.actions.get(sample.key);
    if (managed && (managed.source !== sample.clip || managed.mode !== sample.mode)) {
      removeAction(state, sample.key);
      managed = undefined;
    }
    if (!managed) {
      let source = sample.clip;
      if (sample.mode === "additive" && source.blendMode !== AdditiveAnimationBlendMode) {
        let additive = additiveClips.get(source);
        if (!additive) {
          additive = AnimationUtils.makeClipAdditive(source.clone());
          additiveClips.set(source, additive);
        }
        source = additive;
      }
      // Distinct clip identities give each layer an independent action while sharing immutable
      // keyframe buffers across instances. Only additive conversion needs a copy of those buffers.
      const clip = new AnimationClip(source.name, source.duration, source.tracks, source.blendMode);
      const action = state.mixer.clipAction(
        clip,
        state.root,
        sample.mode === "additive" ? AdditiveAnimationBlendMode : NormalAnimationBlendMode
      );
      managed = { source: sample.clip, mode: sample.mode, action };
      state.actions.set(sample.key, managed);
    }
    return managed.action;
  }

  function release(root: Object3D): boolean {
    const state = mixers.get(root);
    if (!state) return false;
    state.mixer.stopAllAction();
    state.mixer.uncacheRoot(root);
    state.actions.clear();
    mixers.delete(root);
    removeRoot(ownerRoots, state.owner, root);
    removeRoot(objectRoots, state.objectId, root);
    updatePoseBounds(state);
    return true;
  }

  return {
    assertAvailable,
    sample(owner: string, objectId: string, plan: Map<Object3D, ThreeAnimationSample[]>) {
      for (const root of ownerRoots.get(owner) ?? []) {
        if (!plan.has(root)) release(root);
      }
      for (const [root, samples] of plan) {
        const state = getMixer(root, owner, objectId);
        state.clock = "frame";
        const keys = new Set(samples.map((sample) => sample.key));
        for (const key of state.actions.keys()) {
          if (!keys.has(key)) removeAction(state, key);
        }
        for (const sample of samples) {
          const action = getAction(state, sample);
          action.enabled = true;
          action.paused = true;
          action.clampWhenFinished = true;
          action.setLoop(LoopOnce, 1);
          action.setEffectiveWeight(sample.weight);
          action.time = sample.time;
          action.play();
        }
        // Absolute frames never advance a second clock, including seeks and layer switches.
        state.mixer.update(0);
        updatePoseBounds(state);
      }
    },
    play(
      owner: string,
      objectId: string,
      root: Object3D,
      sample: ThreeAnimationSample,
      options: {
        speed: number;
        loop: boolean;
      }
    ) {
      assertAvailable(owner, [root]);
      const state = getMixer(root, owner, objectId);
      state.clock = "host";
      for (const key of state.actions.keys()) {
        if (key !== sample.key) removeAction(state, key);
      }
      const action = getAction(state, sample);
      action.reset();
      action.clampWhenFinished = true;
      action.setLoop(options.loop ? LoopRepeat : LoopOnce, options.loop ? Infinity : 1);
      action.setEffectiveTimeScale(options.speed);
      action.setEffectiveWeight(sample.weight);
      action.time = sample.time;
      action.play();
      state.mixer.update(0);
      updatePoseBounds(state);
    },
    update(deltaMs: number): boolean {
      const delta = deltaMs / 1000;
      const pending: ManagedMixer[] = [];
      for (const state of mixers.values()) {
        if (state.clock !== "host" || !hasRunningAction(state)) continue;
        assertFiniteAdvance(state, delta);
        pending.push(state);
      }
      for (const state of pending) {
        state.mixer.update(delta);
        updatePoseBounds(state);
      }
      return pending.length > 0;
    },
    releaseOwner(owner: string): boolean {
      let changed = false;
      for (const root of ownerRoots.get(owner) ?? []) {
        changed = release(root) || changed;
      }
      return changed;
    },
    releaseObject(objectId: string) {
      for (const root of objectRoots.get(objectId) ?? []) release(root);
    },
    clear() {
      for (const root of mixers.keys()) release(root);
    },
    snapshot() {
      let actions = 0;
      let playingActions = 0;
      for (const state of mixers.values()) {
        actions += state.actions.size;
        for (const { action } of state.actions.values()) {
          if (state.clock === "host" && action.isRunning()) playingActions += 1;
        }
      }
      return { mixers: mixers.size, actions, playingActions };
    }
  };
}

function findAffectedSkinnedMeshes(objectRoot: Object3D, animationRoot: Object3D): SkinnedMesh[] {
  const meshes: SkinnedMesh[] = [];
  objectRoot.traverse((object) => {
    const mesh = object as SkinnedMesh;
    if (mesh.isSkinnedMesh !== true) return;
    // GLTF rigs and skinned meshes are often sibling branches. Hierarchy descent from the
    // mixer root alone misses those meshes; skeleton bone ownership supplies that relation.
    if (
      isAncestor(animationRoot, mesh) ||
      mesh.skeleton?.bones.some((bone) => isAncestor(animationRoot, bone))
    ) {
      meshes.push(mesh);
    }
  });
  return meshes;
}

function updatePoseBounds(state: ManagedMixer): void {
  state.objectRoot.parent?.updateWorldMatrix(true, false);
  state.objectRoot.updateMatrixWorld(true);
  for (const mesh of state.skinnedMeshes) {
    // Three only recomputes these when null. Invalidate instance bounds so culling, raycasts
    // and Box3 queries see the new pose lazily, without changing shared geometry bounds.
    // Runtime r181 uses nullable caches; newer @types/three declares them as non-null.
    const bounds: { boundingSphere: Sphere | null; boundingBox: Box3 | null } = mesh;
    bounds.boundingSphere = null;
    bounds.boundingBox = null;
  }
}

function overlaps(left: Object3D, right: Object3D): boolean {
  return isAncestor(left, right) || isAncestor(right, left);
}

function hasRunningAction(state: ManagedMixer): boolean {
  for (const { action } of state.actions.values()) {
    if (action.isRunning()) return true;
  }
  return false;
}

function assertFiniteAdvance(state: ManagedMixer, delta: number): void {
  let valid = Number.isFinite(state.mixer.time + delta);
  for (const { action } of state.actions.values()) {
    const time = action.time + delta * action.getEffectiveTimeScale();
    valid &&= Number.isFinite(time);
    if (action.loop === LoopRepeat && action.getClip().duration > 0) {
      valid &&= Number.isFinite(time / action.getClip().duration);
    }
  }
  if (!valid) {
    throw new GameError(
      "renderer.three.invalid_animation_value",
      "Animation delta and speed exceed the native clock range",
      { objectId: state.objectId }
    );
  }
}

function addRoot(index: Map<string, Set<Object3D>>, key: string, root: Object3D): void {
  const roots = index.get(key) ?? new Set<Object3D>();
  roots.add(root);
  index.set(key, roots);
}

function removeRoot(index: Map<string, Set<Object3D>>, key: string, root: Object3D): void {
  const roots = index.get(key);
  if (!roots) return;
  roots.delete(root);
  if (roots.size === 0) index.delete(key);
}

function isAncestor(ancestor: Object3D, target: Object3D): boolean {
  let current: Object3D | null = target;
  while (current) {
    if (current === ancestor) return true;
    current = current.parent;
  }
  return false;
}

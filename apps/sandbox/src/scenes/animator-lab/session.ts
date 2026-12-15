import type { AnimatorBindingDefinition } from "@gamekits/animator-core";
import type { AnimationPlaybackAdapter } from "@gamekits/animator-core/playback";
import { createConfiguredAppHost, type AppHost } from "@gamekits/app-host";
import type { GameWorld } from "@gamekits/world";
import type { NshWgpuHostBridge } from "@gamekits/driver-wgpu";
import { createWorldSession } from "../world-session";
import type { AssetDefinition } from "@gamekits/asset";
import {
  compileWgpuSpritesheet,
  createNshWgpuHostBridge,
  createWgpu2DSceneRenderer,
  createWgpuDriver,
  type NshWgpuViewportApi,
  type Wgpu2DSceneNodeRecord,
  type WgpuSpritesheet
} from "@gamekits/driver-wgpu";
import { prepareWgpuImageAsset } from "@gamekits/nsh-profile/wgpu";
import type { RenderObjectId } from "@gamekits/renderer-core";
import type { UiRuntime } from "@gamekits/ui-core";
import { ANIMATOR_LAB_RENDER_SIZE, animatorLabAppDefinition } from "./app-definition";
import { createAnimatorLabProfile, type AnimatorLabAppContext } from "./app-profile";
import type { AnimatorLabController } from "./runtime";
import type { DevToolsRuntime } from "@gamekits/devtools";

type SpritePlayback = {
  sheet: WgpuSpritesheet;
  clip: string;
  startTime: number;
  clipTime: number;
  speed: number;
  weight: number;
  revision: number;
};

export type AnimatorLabNshSession = {
  scene: AnimatorLabController;
  devtools: DevToolsRuntime | undefined;
  host: AppHost;
  slot: number;
  beforeTick(delta: number): void;
  afterTick(): void;
  frames(): Readonly<Record<string, readonly number[] | undefined>>;
  release(): void;
};

export function openAnimatorLab(
  viewportApi: NshWgpuViewportApi,
  uiRuntime: UiRuntime
): AnimatorLabNshSession {
  return createWorldSession((world) => {
    const bridge = createNshWgpuHostBridge(viewportApi);
    try {
      return createMotionSession(world, bridge, uiRuntime);
    } catch (error) {
      bridge.dispose?.();
      throw error;
    }
  });
}

function createMotionSession(
  world: GameWorld,
  bridge: NshWgpuHostBridge,
  uiRuntime: UiRuntime
): Omit<AnimatorLabNshSession, "release"> {
  const driver = createWgpuDriver({ id: "sandbox.animator-lab.wgpu", bridge });
  const renderer = createWgpu2DSceneRenderer("sandbox.animator-lab.renderer");
  const native = renderer.native();
  const assets = driver.adapters().assetLoader;
  const atlas = new Map<string, WgpuSpritesheet>();
  const bound = new Map<
    string,
    {
      binding: AnimatorBindingDefinition;
      id: RenderObjectId;
      nodes: Map<Wgpu2DSceneNodeRecord, SpritePlayback>;
    }
  >();
  let time = 0;
  let appliedFrames = 0;
  const playback: AnimationPlaybackAdapter = {
    id: "sandbox.animator-lab.wgpu.playback",
    bind(controllerId, binding, id) {
      bound.set(controllerId, { binding, id, nodes: new Map() });
    },
    apply(controllerId, frame) {
      const controller = bound.get(controllerId);
      if (!controller) return;
      const revision = ++appliedFrames;
      for (const layer of frame.layers) {
        const node = native.getNode(controller.id, layer.target ?? controller.binding.target);
        const sheet = atlas.get(layer.asset.assetId);
        if (!node || node.type !== "animated-sprite" || !sheet) {
          throw new Error(
            `Missing spritesheet playback target for ${layer.layerId}: ${layer.asset.assetId}`
          );
        }
        if (layer.mode !== "replace")
          throw new Error(`Unsupported spritesheet layer mode: ${layer.mode}`);
        node.textureId = layer.asset.assetId;
        const clip = layer.backendClip ?? layer.clipId;
        const previous = controller.nodes.get(node);
        const clipTime = layer.seek
          ? sheet.seekTime(clip, layer.normalizedTime)
          : previous?.clip === clip && previous.sheet === sheet
            ? previous.clipTime + (time - previous.startTime) * previous.speed
            : 0;
        controller.nodes.set(node, {
          sheet,
          clip,
          startTime: time,
          clipTime,
          speed: layer.speed,
          weight: layer.weight,
          revision
        });
      }
      for (const [node, pose] of controller.nodes) {
        if (pose.revision === revision) continue;
        delete node.spriteFrame;
        controller.nodes.delete(node);
      }
    },
    reset(controllerId) {
      const nodes = bound.get(controllerId)?.nodes;
      if (!nodes) return;
      for (const node of nodes.keys()) delete node.spriteFrame;
      nodes.clear();
    },
    unbind(controllerId) {
      const nodes = bound.get(controllerId)?.nodes;
      if (nodes) for (const node of nodes.keys()) delete node.spriteFrame;
      bound.delete(controllerId);
    },
    snapshot() {
      return { id: playback.id, boundControllers: bound.size, retainedFrames: 0, appliedFrames };
    }
  };
  const { width, height } = ANIMATOR_LAB_RENDER_SIZE;
  const context: AnimatorLabAppContext = { uiRuntime };
  const { host } = createConfiguredAppHost({
    app: animatorLabAppDefinition,
    profile: createAnimatorLabProfile({
      world,
      uiRuntime,
      driver,
      renderer,
      playback,
      boot: () => ({ width, height }),
      assetAdapter: {
        id: assets.id,
        supports: (asset) => asset.type === "spritesheet",
        async load(asset, options) {
          const prepared = await prepareWgpuImageAsset(asset);
          const metadata = prepared.metadata;
          const sheet = compileWgpuSpritesheet(
            prepared,
            Number(metadata?.width),
            Number(metadata?.height)
          );
          await assets.load(prepared, options);
          atlas.set(asset.id, sheet);
        },
        async unload(asset: AssetDefinition) {
          atlas.delete(asset.id);
          await assets.unload?.(asset);
        }
      }
    }),
    context
  });
  const scene = context.scene;
  if (!scene) throw new Error("Animator Lab controller was not exposed");
  host.services.register({
    key: { id: "animator-lab.scene" },
    service: scene,
    lifecycle: {
      id: "animator-lab.scene",
      dependencies: ["game"],
      boot: scene.start,
      dispose: scene.dispose
    }
  });
  const camera = { x: width / 2, y: height / 2, zoom: 1, viewport: ANIMATOR_LAB_RENDER_SIZE };
  const submit = driver.adapters().renderer.native().submitDrawList2d;
  return {
    host,
    slot: bridge.slot,
    scene,
    devtools: context.devtools,
    beforeTick(delta) {
      time += Math.max(0, delta);
      scene.advance(delta);
    },
    afterTick() {
      for (const controller of bound.values()) {
        for (const [node, pose] of controller.nodes) {
          const uv = pose.sheet.frame(
            pose.clip,
            pose.clipTime + (time - pose.startTime) * pose.speed
          );
          if (node.spriteFrame?.uv !== uv || node.spriteFrame.weight !== pose.weight) {
            node.spriteFrame = { uv, weight: pose.weight };
          }
        }
      }
      submit(
        native.buildDrawList2D(camera, {
          backgroundColor: [7 / 255, 17 / 255, 21 / 255, 1],
          isTextureLoaded: (id) => atlas.has(id)
        })
      );
    },
    frames() {
      return Object.fromEntries(
        [...bound.values()].flatMap(({ nodes }) =>
          [...nodes.keys()].map((node) => [node.path, node.spriteFrame?.uv])
        )
      );
    }
  };
}

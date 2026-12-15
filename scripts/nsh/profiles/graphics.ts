import type { GameDriver } from "@gamekits/driver-core";
import type { RendererAdapter } from "@gamekits/renderer-core";
import type { ViewportSurface } from "@gamekits/ui-kit/contract";
import {
  createWgpuDriver,
  createWgpu2DSceneRenderer,
  compileWgpuSpritesheet
} from "@gamekits/driver-wgpu";
import {
  ViewportApi,
  subscribeViewportStatus,
  prepareWgpuImageAsset
} from "@gamekits/nsh-profile/wgpu";
import { createNshWgpuHostBridge } from "./wgpu-bridge";

function openViewport(id: string) {
  const bridge = createNshWgpuHostBridge(ViewportApi);
  try {
    const driver = createWgpuDriver({ id, bridge });
    const { renderer, camera3D, assetLoader } = driver.adapters();
    const { flush, applyObjectState, submitDrawList2d, setLighting } = renderer.native();
    const surface: ViewportSurface & { slot: number } = {
      kind: "viewport",
      slot: bridge.slot,
      subscribeStatus: (listener) => subscribeViewportStatus(bridge.slot, listener)
    };
    return {
      driver: driver as GameDriver,
      surface: surface as Required<ViewportSurface>,
      renderer: renderer as RendererAdapter,
      camera3D,
      assetLoader,
      flush,
      applyObjectState,
      submitDrawList2d,
      setLighting
    };
  } catch (error) {
    bridge.dispose?.();
    throw error;
  }
}

function createScene2D(id: string) {
  const renderer = createWgpu2DSceneRenderer(id);
  const { getNode, buildDrawList2D, nodeCount, inspectNodes } = renderer.native();
  return {
    renderer: renderer as RendererAdapter,
    getNode,
    buildDrawList2D,
    nodeCount,
    inspectNodes
  };
}

export const graphics = {
  openViewport,
  createScene2D,
  compileSpritesheet: compileWgpuSpritesheet,
  prepareImage: prepareWgpuImageAsset
};

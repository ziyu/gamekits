import { gpuView, platform } from "nsh";
import { ViewportHost } from "gamekits-nsh";
import type { AssetDefinition } from "@gamekits/asset";
import type { NshWgpuViewportApi, WgpuRendererStatus } from "@gamekits/driver-wgpu";

export const WgpuSurface = gpuView<{ slot: number }>("gamekits.wgpu", { props: ["slot"] });
const backendName =
  platform.os === "macos" || platform.os === "ios" ? "wgpu-metal" : `wgpu-${platform.os}`;

export async function prepareWgpuImageAsset(asset: AssetDefinition): Promise<AssetDefinition> {
  const prefix = "data:image/svg+xml,";
  if (
    (asset.type !== "image" && asset.type !== "spritesheet") ||
    asset.source.type !== "url" ||
    !asset.source.url.startsWith(prefix)
  )
    return asset;
  return {
    ...asset,
    source: {
      type: "memory",
      data: new TextEncoder().encode(decodeURIComponent(asset.source.url.slice(prefix.length)))
    },
    metadata: { ...asset.metadata, mimeType: "image/svg+xml" }
  };
}

export const ViewportApi: NshWgpuViewportApi & { liveCount(): number } = {
  backendName,
  jsEngine: "quickjs-ng",
  open() {
    const slot = ViewportHost.open();
    console.info(`gamekits.wgpu open id=${slot} live=${ViewportHost.liveCount()}`);
    return slot;
  },
  close: (slot) => ViewportHost.close(slot),
  liveCount: () => ViewportHost.liveCount(),
  submitFrame: (slot, cam, inst, count, batches, batchCount) =>
    ViewportHost.submitFrame(slot, cam, inst, count, batches, batchCount),
  submitDrawList2d: (slot, json) => ViewportHost.submitDrawList2d(slot, json),
  submitAnimationPoses: (slot, json) => ViewportHost.submitAnimationPoses(slot, json),
  setLighting: (slot, json) => ViewportHost.setLighting(slot, json),
  setMaterialPreset: (slot, preset) => ViewportHost.setMaterialPreset(slot, preset),
  loadMeshBytes: (slot, assetId, bytes) => ViewportHost.loadMeshBytes(slot, assetId, bytes),
  unloadMesh: (slot, meshId) => ViewportHost.unloadMesh(slot, meshId),
  loadTextureBytes: (slot, assetId, bytes, mime, w, h) =>
    ViewportHost.loadTextureBytes(slot, assetId, bytes, mime, w, h),
  unloadTexture: (slot, assetId) => ViewportHost.unloadTexture(slot, assetId),
  stats: (slot) => ViewportHost.stats(slot)
};

export function subscribeViewportStatus(
  _slot: number,
  listener: (status: WgpuRendererStatus) => void
): () => void {
  listener({ state: "ready", backend: backendName });
  return () => {};
}

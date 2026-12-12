import { gpuView } from "nsh";
import { ViewportHost } from "gamekits-nsh";
import type { NshWgpuViewportApi, WgpuRendererStatus } from "@gamekits/driver-wgpu";

export const WgpuSurface = gpuView<{ slot: number }>("gamekits.wgpu", { props: ["slot"] });

export const ViewportApi: NshWgpuViewportApi & { liveCount(): number } = {
  backendName: "wgpu-metal",
  jsEngine: "quickjs-ng",
  open: () => ViewportHost.open(),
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
  listener({ state: "ready", backend: "wgpu-metal" });
  return () => {};
}

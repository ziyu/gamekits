import { host, nativeComponent } from "nsh";
import type { AssetDefinition } from "@gamekits/asset";
import type { NshWgpuViewportApi, WgpuFrameStats, WgpuRendererStatus } from "@gamekits/driver-wgpu";

export const WgpuSurface = nativeComponent<{ slot: number }>("gamekits.wgpu", { props: ["slot"] });

let nextSlot = 0;
const liveSlots = new Set<number>();
const latestStats = new Map<number, WgpuFrameStats>();
const latestStatus = new Map<number, WgpuRendererStatus>();

function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return "";
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    const slice = bytes.subarray(i, Math.min(bytes.byteLength, i + chunk));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function prepareWgpuImageAsset(asset: AssetDefinition): Promise<AssetDefinition> {
  if (
    (asset.type !== "image" && asset.type !== "spritesheet") ||
    asset.source.type !== "url" ||
    !asset.source.url.startsWith("data:image/svg+xml,")
  )
    return asset;
  const result = (await host.call("wgpu.texture.decode", { url: asset.source.url })) as {
    rgba: string;
    width: number;
    height: number;
  };
  return {
    ...asset,
    source: {
      type: "memory",
      data: Uint8Array.from(atob(result.rgba), (byte) => byte.charCodeAt(0))
    },
    metadata: {
      ...asset.metadata,
      mimeType: "image/rgba",
      width: result.width,
      height: result.height
    }
  };
}

let hostListenerInstalled = false;
function ensureHostListeners(): void {
  if (hostListenerInstalled) return;
  hostListenerInstalled = true;
  host.on("wgpu.stats", (payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    const p = payload as { slot?: number; stats?: WgpuFrameStats };
    if (typeof p.slot === "number" && p.stats) {
      latestStats.set(p.slot, p.stats);
    }
  });
}

export const ViewportApi: NshWgpuViewportApi & { liveCount(): number } = {
  backendName: "webgpu",
  jsEngine: "browser-js",
  open() {
    ensureHostListeners();
    const id = ++nextSlot;
    liveSlots.add(id);
    host.post("wgpu.open", { slot: id });
    return id;
  },
  close(slot) {
    liveSlots.delete(slot);
    latestStats.delete(slot);
    latestStatus.delete(slot);
    host.post("wgpu.close", { slot });
  },
  liveCount() {
    return liveSlots.size;
  },
  submitFrame(slot, cam, inst, count, batches, batchCount) {
    host.post("wgpu.frame", {
      slot,
      cameraB64: bytesToBase64(cam),
      instancesB64: bytesToBase64(inst),
      instanceCount: count,
      batchesB64: bytesToBase64(batches),
      batchCount
    });
  },
  submitDrawList2d(slot, json) {
    host.post("wgpu.draw2d", { slot, json });
  },
  submitAnimationPoses(slot, json) {
    host.post("wgpu.poses", { slot, json });
  },
  setLighting(slot, json) {
    host.post("wgpu.lighting", { slot, json });
  },
  setMaterialPreset(slot, preset) {
    host.post("wgpu.preset", { slot, preset });
  },
  loadTextureBytes(slot, assetId, bytes, mime, width, height) {
    host.post("wgpu.texture.load", {
      slot,
      assetId,
      bytesB64: bytesToBase64(bytes),
      mimeHint: mime,
      width,
      height
    });
    return JSON.stringify({ assetId, width: width || 1, height: height || 1 });
  },
  unloadTexture(slot, assetId) {
    host.post("wgpu.texture.unload", { slot, assetId });
  },
  stats(slot) {
    return JSON.stringify(latestStats.get(slot) ?? {});
  }
};

export function subscribeViewportStatus(
  slot: number,
  listener: (status: WgpuRendererStatus) => void
): () => void {
  ensureHostListeners();
  const cached = latestStatus.get(slot);
  if (cached) listener(cached);
  return host.on("wgpu.status", (payload: unknown) => {
    if (!payload || typeof payload !== "object") return;
    const p = payload as {
      slot?: number;
      state?: string;
      backend?: string;
      format?: string;
      reason?: string;
    };
    if (p.slot !== slot) return;
    if (p.state === "ready") {
      const next: WgpuRendererStatus = {
        state: "ready",
        backend: p.backend ?? "webgpu",
        ...(p.format ? { format: p.format } : {})
      };
      latestStatus.set(slot, next);
      listener(next);
    } else if (p.state === "unavailable") {
      const next: WgpuRendererStatus = {
        state: "unavailable",
        backend: "none",
        reason: p.reason ?? "WebGPU unavailable"
      };
      latestStatus.set(slot, next);
      listener(next);
    }
  });
}

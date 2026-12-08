import type { AssetDefinition, AssetLoaderAdapter } from "@gamekits/asset";
import { GameError } from "@gamekits/core";
import type { WgpuMeshRegistration, WgpuNativeHostBridge } from "./types";

export type WgpuMeshRegistry = {
  register(assetId: string, registration: WgpuMeshRegistration): void;
  get(assetId: string): WgpuMeshRegistration | undefined;
  getMeshId(assetId: string): number | undefined;
  requireMeshId(assetId: string): number;
  unregister(assetId: string): WgpuMeshRegistration | undefined;
  assetIds(): string[];
  clear(): void;
};

export function createWgpuMeshRegistry(ownerId: string): WgpuMeshRegistry {
  const byAssetId = new Map<string, WgpuMeshRegistration>();

  return {
    register(assetId, registration) {
      byAssetId.set(assetId, registration);
    },
    get: (assetId) => byAssetId.get(assetId),
    getMeshId: (assetId) => byAssetId.get(assetId)?.meshId,
    requireMeshId(assetId) {
      const reg = byAssetId.get(assetId);
      if (!reg) {
        throw new GameError("renderer.wgpu.missing_mesh_asset", `Unloaded mesh asset: ${assetId}`, {
          ownerId,
          assetId
        });
      }
      return reg.meshId;
    },
    unregister(assetId) {
      const existing = byAssetId.get(assetId);
      if (existing) {
        byAssetId.delete(assetId);
      }
      return existing;
    },
    assetIds: () => [...byAssetId.keys()],
    clear() {
      byAssetId.clear();
    }
  };
}

export function createWgpuAssetLoaderAdapter(options: {
  id: string;
  bridge: () => WgpuNativeHostBridge | undefined;
  registry: WgpuMeshRegistry;
}): AssetLoaderAdapter {
  const { id, bridge: getBridge, registry } = options;

  return {
    id,
    supports(asset) {
      if (asset.type !== "model") {
        return false;
      }
      return (
        asset.source.type === "resource" ||
        asset.source.type === "platform-file" ||
        asset.source.type === "url" ||
        asset.source.type === "memory"
      );
    },
    async load(asset, loadOptions) {
      loadOptions?.signal?.throwIfAborted();
      if (!this.supports(asset)) {
        throw unsupportedAsset(id, asset);
      }
      const bridge = getBridge();
      if (!bridge) {
        throw new GameError(
          "asset.wgpu.bridge_unavailable",
          "Wgpu native host bridge is unavailable for mesh loading",
          { adapterId: id, assetId: asset.id }
        );
      }

      if (asset.source.type === "memory") {
        if (!bridge.loadMeshBytes) {
          throw new GameError(
            "asset.wgpu.unsupported_bridge",
            "Wgpu host bridge does not implement loadMeshBytes",
            { adapterId: id, assetId: asset.id }
          );
        }
        const registration = bridge.loadMeshBytes(asset.id, asset.source.data);
        registry.register(asset.id, registration);
        return;
      }

      const sourcePath = resolveAssetPath(asset);
      if (!bridge.loadMesh) {
        throw new GameError(
          "asset.wgpu.unsupported_bridge",
          "Wgpu host bridge does not implement loadMesh",
          { adapterId: id, assetId: asset.id, sourcePath }
        );
      }
      const registration = bridge.loadMesh(asset.id, sourcePath);
      registry.register(asset.id, registration);
    },
    unload(asset) {
      const removed = registry.unregister(asset.id);
      if (!removed) {
        return;
      }
      getBridge()?.unloadMesh?.(removed.meshId);
    }
  };
}

function resolveAssetPath(asset: AssetDefinition): string {
  switch (asset.source.type) {
    case "resource":
      return asset.source.path;
    case "platform-file":
      return asset.source.baseDir
        ? `${asset.source.baseDir.replace(/\/$/, "")}/${asset.source.path}`
        : asset.source.path;
    case "url":
      return asset.source.url;
    case "memory":
      return asset.id;
  }
}

function unsupportedAsset(adapterId: string, asset: AssetDefinition): GameError {
  return new GameError("asset.wgpu.unsupported", `Unsupported Wgpu asset: ${asset.id}`, {
    adapterId,
    assetId: asset.id,
    assetType: asset.type,
    sourceType: asset.source.type
  });
}

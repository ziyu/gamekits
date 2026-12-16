import type { AssetDefinition, AssetLoaderAdapter } from "@gamekits/asset";
import { GameError } from "@gamekits/core";
import type { WgpuMeshRegistration, WgpuNativeHostBridge, WgpuTextureRegistration } from "./types";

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

export type WgpuTextureRegistry = {
  register(assetId: string, registration: WgpuTextureRegistration): void;
  get(assetId: string): WgpuTextureRegistration | undefined;
  unregister(assetId: string): WgpuTextureRegistration | undefined;
  assetIds(): string[];
  clear(): void;
};

export function createWgpuTextureRegistry(): WgpuTextureRegistry {
  const byAssetId = new Map<string, WgpuTextureRegistration>();
  return {
    register(assetId, registration) {
      byAssetId.set(assetId, registration);
    },
    get: (assetId) => byAssetId.get(assetId),
    unregister(assetId) {
      const existing = byAssetId.get(assetId);
      byAssetId.delete(assetId);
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
  textureRegistry?: WgpuTextureRegistry | undefined;
}): AssetLoaderAdapter {
  const { id, bridge: getBridge, registry } = options;
  const textureRegistry = options.textureRegistry ?? createWgpuTextureRegistry();

  return {
    id,
    supports(asset) {
      if (asset.type === "model") {
        return (
          asset.source.type === "resource" ||
          asset.source.type === "platform-file" ||
          asset.source.type === "url" ||
          asset.source.type === "memory"
        );
      }
      if (asset.type === "image" || asset.type === "spritesheet") {
        return asset.source.type === "memory";
      }
      return false;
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
          "Wgpu native host bridge is unavailable for asset loading",
          { adapterId: id, assetId: asset.id }
        );
      }

      if (asset.type === "image" || asset.type === "spritesheet") {
        if (asset.source.type !== "memory" || !bridge.loadTextureBytes) {
          throw new GameError(
            "asset.wgpu.unsupported_bridge",
            "Wgpu host bridge does not implement loadTextureBytes",
            { adapterId: id, assetId: asset.id }
          );
        }
        const mimeType =
          typeof asset.metadata?.mimeType === "string" ? asset.metadata.mimeType : undefined;
        const width = typeof asset.metadata?.width === "number" ? asset.metadata.width : undefined;
        const height =
          typeof asset.metadata?.height === "number" ? asset.metadata.height : undefined;
        const registration = bridge.loadTextureBytes(asset.id, asset.source.data, {
          ...(mimeType === undefined ? {} : { mimeType }),
          ...(width === undefined ? {} : { width }),
          ...(height === undefined ? {} : { height })
        });
        textureRegistry.register(asset.id, registration);
        return;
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
      if (asset.type === "image" || asset.type === "spritesheet") {
        const removedTex = textureRegistry.unregister(asset.id);
        if (removedTex) {
          getBridge()?.unloadTexture?.(removedTex.assetId);
        }
        return;
      }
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

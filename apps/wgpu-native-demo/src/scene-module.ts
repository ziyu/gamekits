import { defineGameModule, type GameModule } from "@gamekits/core";
import {
  WGPU_BUILTIN_MESH_ID,
  WGPU_INSTANCE_STRIDE,
  type WgpuMaterialPreset,
  type WgpuModelMode,
  type WgpuNativeObject,
  type WgpuRendererAdapter
} from "@gamekits/driver-wgpu";
import type { GameInstallContext } from "@gamekits/game-runtime";
import type { EntityId, GameWorld } from "@gamekits/world";
import {
  GUARDIAN_ASSET_ID,
  HERO_WALKER_OBJECT_ID,
  WING_LEFT_OBJECT_ID,
  WING_RIGHT_OBJECT_ID
} from "./animator-setup";
import {
  OrbitalMotion,
  Transform3D,
  VisualBinding,
  type OrbitalMotionData,
  type Transform3DData
} from "./components";

export const MONUMENT_ASSET_ID = "model.beacon-monument";
export const DRONE_ASSET_ID = "model.orbital-drone";
export { GUARDIAN_ASSET_ID };

export type OrbitalSceneHandle = {
  initialize(): void;
  setEntityCount(count: number): void;
  getEntityCount(): number;
  setPaused(paused: boolean): void;
  togglePaused(): boolean;
  isPaused(): boolean;
  setModelMode(mode: WgpuModelMode): void;
  getModelMode(): WgpuModelMode;
  setMaterialPreset(preset: WgpuMaterialPreset): void;
  getMaterialPreset(): WgpuMaterialPreset;
  hasGuardianSquad(): boolean;
  getHeroPosition(): { x: number; y: number; z: number };
  simTimeSeconds(): number;
};
export type CreateOrbitalSceneModuleOptions = {
  renderer: WgpuRendererAdapter;
  initialEntityCount: number;
  onStateChange?: () => void;
  onTitleChange?: (title: string) => void;
};

type ActiveEntityRecord = {
  entityId: EntityId;
  objectId: string;
  nativeObj: WgpuNativeObject;
  isPillar: boolean;
  transform: Transform3DData;
  motion: OrbitalMotionData;
};

const GOLDEN_ANGLE = 2.399963229728653;

export function createOrbitalSceneModule(options: CreateOrbitalSceneModuleOptions): {
  module: GameModule<GameInstallContext>;
  handle: OrbitalSceneHandle;
} {
  const { renderer } = options;
  let worldRef: GameWorld | undefined;
  let simTime = 0;
  let paused = false;
  let modelMode: WgpuModelMode = "glb-pbr";
  let materialPreset: WgpuMaterialPreset = "metallic";
  let targetEntityCount = Math.max(1, Math.trunc(options.initialEntityCount));
  let nextSerial = 0;
  let staticCreated = false;
  let guardianSquadCreated = false;
  let monumentObj: WgpuNativeObject | undefined;
  const activeRecords: ActiveEntityRecord[] = [];
  const heroPosition = { x: 2.2, y: 1.5, z: 12.2 };
  const resolveEngineLabel = (): string => {
    const info = renderer.native().hostInfo();
    return info?.jsEngine ?? "JS";
  };

  const updateTitle = (): void => {
    const status = paused ? "PAUSED" : "LIVE";
    const engine = resolveEngineLabel();
    const modeLabel = modelMode === "glb-pbr" ? "PBR GLB" : "Classic Cube";
    const title = `GameKits wgpu [${engine}] | ${activeRecords.length} ECS (${modeLabel}, ${status})`;
    renderer.native().setTitle(title);
    options.onTitleChange?.(title);
    options.onStateChange?.();
  };

  const resolveSwarmTarget = (
    isPillar: boolean
  ): { meshId: number; assetId?: string; meshKind: "cube" | "pillar" | "mesh" } => {
    if (modelMode === "glb-pbr") {
      const droneMeshId = renderer.native().resolveMeshId(DRONE_ASSET_ID);
      if (droneMeshId !== undefined) {
        return { meshId: droneMeshId, assetId: DRONE_ASSET_ID, meshKind: "mesh" };
      }
    }
    return {
      meshId: WGPU_BUILTIN_MESH_ID,
      meshKind: isPillar ? "pillar" : "cube"
    };
  };

  const ensureStaticEnvironment = (): void => {
    if (staticCreated) {
      return;
    }
    staticCreated = true;

    // Ground reference plane with procedural shader grid (meshKind = plane).
    renderer.createObject({
      id: "env.ground",
      type: "plane",
      transform: {
        position: { x: 0, y: -0.25, z: 0 },
        scale: { x: 260, y: 0.4, z: 260 }
      },
      props: {
        mesh: "plane",
        color: [0.09, 0.12, 0.17, 1.0],
        emissive: 0.0
      }
    });

    // Central hero PBR .glb monument (or classic fallback if asset not loaded).
    const monumentMeshId = renderer.native().resolveMeshId(MONUMENT_ASSET_ID);
    const useMonumentGlb = modelMode === "glb-pbr" && monumentMeshId !== undefined;
    renderer.createObject({
      id: "env.beacon.monument",
      type: useMonumentGlb ? "model" : "pillar",
      transform: {
        position: { x: 0, y: 0.0, z: 0 },
        scale: useMonumentGlb ? { x: 1.75, y: 1.75, z: 1.75 } : { x: 2.2, y: 8.5, z: 2.2 }
      },
      props: useMonumentGlb
        ? {
            assetId: MONUMENT_ASSET_ID,
            color: [1.0, 1.0, 1.0, 1.0],
            emissive: 0.22
          }
        : {
            mesh: "pillar",
            color: [0.38, 0.86, 1.0, 1.0],
            emissive: 0.4
          }
    });
    monumentObj = renderer.native().object("env.beacon.monument");

    // Foreground skinned bipedal Guardian Walker squad driven by @gamekits/animator-core.
    const guardianMeshId = renderer.native().resolveMeshId(GUARDIAN_ASSET_ID);
    if (guardianMeshId !== undefined) {
      guardianSquadCreated = true;
      renderer.createObject({
        id: HERO_WALKER_OBJECT_ID,
        type: "model",
        transform: {
          position: { x: heroPosition.x, y: 0.0, z: heroPosition.z },
          rotation: { x: 0, y: -0.62, z: 0 },
          scale: { x: 1.75, y: 1.75, z: 1.75 }
        },
        props: {
          assetId: GUARDIAN_ASSET_ID,
          color: [1.0, 1.0, 1.0, 1.0],
          emissive: 0.16
        }
      });
      renderer.createObject({
        id: WING_LEFT_OBJECT_ID,
        type: "model",
        transform: {
          position: { x: -2.2, y: 0.0, z: 8.6 },
          rotation: { x: 0, y: 0.42, z: 0 },
          scale: { x: 1.25, y: 1.25, z: 1.25 }
        },
        props: {
          assetId: GUARDIAN_ASSET_ID,
          color: [0.82, 0.94, 1.0, 1.0],
          emissive: 0.14
        }
      });
      renderer.createObject({
        id: WING_RIGHT_OBJECT_ID,
        type: "model",
        transform: {
          position: { x: 6.4, y: 0.0, z: 9.0 },
          rotation: { x: 0, y: -0.92, z: 0 },
          scale: { x: 1.25, y: 1.25, z: 1.25 }
        },
        props: {
          assetId: GUARDIAN_ASSET_ID,
          color: [1.0, 0.9, 0.78, 1.0],
          emissive: 0.14
        }
      });
    }
  };

  const spawnDynamicEntity = (world: GameWorld, index: number, total: number): void => {
    const t = (index + 0.5) / Math.max(1, total);
    const maxRadius = total <= 300 ? 28 : total <= 2500 ? 40 : total <= 6000 ? 50 : 62;
    const minRadius = 11.2;
    const ringRadius = minRadius + Math.sqrt(t) * (maxRadius - minRadius);
    const baseAngle = index * GOLDEN_ANGLE;
    const isPillar = index % 3 === 0;
    const scaleBase = total <= 300 ? 1.15 : total <= 2500 ? 0.8 : total <= 6000 ? 0.64 : 0.52;
    const sx = isPillar ? scaleBase * 0.82 : scaleBase;
    const sy = isPillar ? scaleBase * (1.35 + (index % 5) * 0.2) : scaleBase * 1.1;
    const sz = sx;
    const baseY = sy * 0.65 + 1.0 + (index % 7) * 0.22;
    const angularSpeed = (0.55 / Math.sqrt(ringRadius * 0.18)) * (index % 2 === 0 ? 1 : -0.82);
    const waveAmp = 0.65 + (index % 5) * 0.28;
    const waveFreq = 1.6 + (index % 4) * 0.45;
    const wavePhase = ringRadius * 0.32 + baseAngle * 0.5;
    const spinX = isPillar ? 0.18 : 0.85 + (index % 5) * 0.22;
    const spinY = 0.75 + (index % 7) * 0.22;

    const x = Math.cos(baseAngle) * ringRadius;
    const z = Math.sin(baseAngle) * ringRadius;
    const y = baseY + Math.sin(wavePhase) * waveAmp;

    const [r, g, b] = paletteColor(t, isPillar);
    const emissive = isPillar ? 0.18 : 0.08;

    const entityId = world.spawn();
    const objectId = `swarm-${nextSerial}`;
    nextSerial += 1;

    const swarmTarget = resolveSwarmTarget(isPillar);

    world.add(entityId, Transform3D, { x, y, z, rx: 0, ry: baseAngle, rz: 0, sx, sy, sz });
    world.add(entityId, OrbitalMotion, {
      ringRadius,
      baseAngle,
      angularSpeed,
      baseY,
      waveAmp,
      waveFreq,
      wavePhase,
      spinX,
      spinY
    });
    world.add(entityId, VisualBinding, {
      objectId,
      meshKind: swarmTarget.meshKind,
      assetId: swarmTarget.assetId
    });

    renderer.createObject({
      id: objectId,
      type: swarmTarget.assetId ? "model" : swarmTarget.meshKind,
      transform: {
        position: { x, y, z },
        rotation: { x: 0, y: baseAngle, z: 0 },
        scale: { x: sx, y: sy, z: sz }
      },
      props: swarmTarget.assetId
        ? {
            assetId: swarmTarget.assetId,
            color: [r, g, b, 1.0],
            emissive
          }
        : {
            mesh: swarmTarget.meshKind,
            color: [r, g, b, 1.0],
            emissive
          }
    });

    const transform = world.get(entityId, Transform3D);
    const motion = world.get(entityId, OrbitalMotion);
    const nativeObj = renderer.native().object(objectId);
    if (transform && motion) {
      activeRecords.push({
        entityId,
        objectId,
        nativeObj,
        isPillar,
        transform,
        motion
      });
    }
  };

  const reconcileEntityCount = (world: GameWorld, desiredCount: number): void => {
    const nextCount = Math.max(1, Math.trunc(desiredCount));
    targetEntityCount = nextCount;

    renderer.native().batch(() => {
      ensureStaticEnvironment();

      if (activeRecords.length !== nextCount) {
        while (activeRecords.length > 0) {
          const rec = activeRecords.pop();
          if (rec) {
            renderer.destroyObject(rec.objectId);
            if (world.has(rec.entityId)) {
              world.despawn(rec.entityId);
            }
          }
        }
        for (let i = 0; i < nextCount; i += 1) {
          spawnDynamicEntity(world, i, nextCount);
        }
      }
    });
    updateTitle();
  };

  const applyModelMode = (nextMode: WgpuModelMode): void => {
    if (modelMode === nextMode) {
      return;
    }
    modelMode = nextMode;
    const native = renderer.native();
    const monumentMeshId = native.resolveMeshId(MONUMENT_ASSET_ID);
    const droneMeshId = native.resolveMeshId(DRONE_ASSET_ID);

    native.batch(() => {
      if (monumentObj) {
        if (nextMode === "glb-pbr" && monumentMeshId !== undefined) {
          native.setObjectMesh(monumentObj.id, { assetId: MONUMENT_ASSET_ID, meshKind: "mesh" });
          native.applyObjectState(monumentObj.id, {
            position: { x: 0, y: 0.0, z: 0 },
            scale: { x: 1.75, y: 1.75, z: 1.75 },
            color: [1.0, 1.0, 1.0, 1.0],
            emissive: 0.22
          });
        } else {
          native.setObjectMesh(monumentObj.id, {
            meshId: WGPU_BUILTIN_MESH_ID,
            meshKind: "pillar"
          });
          native.applyObjectState(monumentObj.id, {
            position: { x: 0, y: 4.2, z: 0 },
            scale: { x: 2.2, y: 8.5, z: 2.2 },
            color: [0.38, 0.86, 1.0, 1.0],
            emissive: 0.4
          });
        }
      }

      const len = activeRecords.length;
      for (let i = 0; i < len; i += 1) {
        const rec = activeRecords[i]!;
        if (nextMode === "glb-pbr" && droneMeshId !== undefined) {
          native.setObjectMesh(rec.objectId, { assetId: DRONE_ASSET_ID, meshKind: "mesh" });
        } else {
          native.setObjectMesh(rec.objectId, {
            meshId: WGPU_BUILTIN_MESH_ID,
            meshKind: rec.isPillar ? "pillar" : "cube"
          });
        }
      }
      native.markDirty();
    });
    updateTitle();
  };

  const syncAllToTypedArray = (dtSec: number): void => {
    if (!paused) {
      simTime += dtSec;
    }

    const native = renderer.native();
    const t = simTime;
    const len = activeRecords.length;

    native.batch(() => {
      // Gently pulse/rotate the central hero monument.
      if (monumentObj && monumentObj.slot >= 0) {
        const monBuf = native.meshInstanceBuffer(monumentObj.meshId);
        const monBase = monumentObj.slot * WGPU_INSTANCE_STRIDE;
        monBuf[monBase + 5] = t * 0.42;
        monBuf[monBase + 11] = 0.2 + (Math.sin(t * 2.4) * 0.5 + 0.5) * 0.28;
      }

      if (len > 0) {
        // Fast path: all swarm entities live in one contiguous mesh bucket.
        const swarmMeshId = activeRecords[0]!.nativeObj.meshId;
        const buf = native.meshInstanceBuffer(swarmMeshId);

        for (let i = 0; i < len; i += 1) {
          const rec = activeRecords[i]!;
          const tr = rec.transform;
          const m = rec.motion;

          const angle = m.baseAngle + t * m.angularSpeed;
          const radialPulse = m.ringRadius + Math.sin(t * 1.1 + m.wavePhase) * 0.85;
          const x = Math.cos(angle) * radialPulse;
          const z = Math.sin(angle) * radialPulse;
          const y = m.baseY + Math.sin(t * m.waveFreq + m.wavePhase) * m.waveAmp;
          const rx = t * m.spinX;
          const ry = angle + t * m.spinY;
          const rz = Math.sin(t * 0.9 + m.wavePhase) * 0.22;

          tr.x = x;
          tr.y = y;
          tr.z = z;
          tr.rx = rx;
          tr.ry = ry;
          tr.rz = rz;

          const base = rec.nativeObj.slot * WGPU_INSTANCE_STRIDE;
          buf[base] = x;
          buf[base + 1] = y;
          buf[base + 2] = z;
          buf[base + 4] = rx;
          buf[base + 5] = ry;
          buf[base + 6] = rz;
        }
      }

      native.markDirty();
    });
  };

  const module = defineGameModule<GameInstallContext>({
    id: "wgpu.demo.orbital_scene",
    install(ctx) {
      worldRef = ctx.world;

      ctx.systems.register({
        id: "wgpu.demo.orbital_sim",
        update(step) {
          if (!staticCreated && worldRef) {
            reconcileEntityCount(worldRef, targetEntityCount);
          }
          syncAllToTypedArray(step.delta / 1000);
        }
      });

      return () => {
        while (activeRecords.length > 0) {
          const rec = activeRecords.pop();
          if (rec && ctx.world.has(rec.entityId)) {
            ctx.world.despawn(rec.entityId);
          }
        }
        worldRef = undefined;
        monumentObj = undefined;
        staticCreated = false;
        guardianSquadCreated = false;
      };
    }
  });

  const handle: OrbitalSceneHandle = {
    initialize() {
      if (worldRef && !staticCreated) {
        reconcileEntityCount(worldRef, targetEntityCount);
        syncAllToTypedArray(0);
      }
    },
    setEntityCount(count: number) {
      if (!worldRef) {
        targetEntityCount = Math.max(1, Math.trunc(count));
        return;
      }
      reconcileEntityCount(worldRef, count);
      syncAllToTypedArray(0);
    },
    getEntityCount: () => activeRecords.length,
    setPaused(next: boolean) {
      paused = next;
      updateTitle();
    },
    togglePaused() {
      paused = !paused;
      updateTitle();
      return paused;
    },
    isPaused: () => paused,
    setModelMode(mode) {
      applyModelMode(mode);
      syncAllToTypedArray(0);
    },
    getModelMode: () => modelMode,
    setMaterialPreset(preset) {
      materialPreset = preset;
      renderer.native().setMaterialPreset(preset);
      options.onStateChange?.();
    },
    getMaterialPreset: () => materialPreset,
    hasGuardianSquad: () => guardianSquadCreated,
    getHeroPosition: () => ({ ...heroPosition }),
    simTimeSeconds: () => simTime
  };
  return { module, handle };
}

function paletteColor(t: number, isPillar: boolean): [number, number, number] {
  // Vivid sapphire -> cyan -> amber -> coral metallic palette across orbital radius.
  const hue = (0.54 + t * 0.44 + (isPillar ? 0.06 : 0)) % 1.0;
  const sat = isPillar ? 0.72 : 0.82;
  const val = isPillar ? 0.96 : 0.9;
  return hsvToRgb(hue, sat, val);
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  switch (i % 6) {
    case 0:
      return [v, t, p];
    case 1:
      return [q, v, p];
    case 2:
      return [p, v, t];
    case 3:
      return [p, q, v];
    case 4:
      return [t, p, v];
    default:
      return [v, p, q];
  }
}

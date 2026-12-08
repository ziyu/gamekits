import { defineGameModule, type GameModule } from "@gamekits/core";
import { WGPU_INSTANCE_STRIDE, type WgpuRendererAdapter } from "@gamekits/driver-wgpu";
import type { GameInstallContext } from "@gamekits/game-runtime";
import type { EntityId, GameWorld } from "@gamekits/world";
import {
  OrbitalMotion,
  Transform3D,
  VisualBinding,
  type OrbitalMotionData,
  type Transform3DData
} from "./components";

export type OrbitalSceneHandle = {
  setEntityCount(count: number): void;
  getEntityCount(): number;
  setPaused(paused: boolean): void;
  togglePaused(): boolean;
  isPaused(): boolean;
  simTimeSeconds(): number;
};

export type CreateOrbitalSceneModuleOptions = {
  renderer: WgpuRendererAdapter;
  initialEntityCount: number;
  onTitleChange?: (title: string) => void;
};

type ActiveEntityRecord = {
  entityId: EntityId;
  objectId: string;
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
  let targetEntityCount = Math.max(1, Math.trunc(options.initialEntityCount));
  let nextSerial = 0;
  let staticCreated = false;
  const activeRecords: ActiveEntityRecord[] = [];

  const updateTitle = (): void => {
    const status = paused ? "PAUSED" : "LIVE";
    const title = `GameKits Native wgpu + QuickJS-NG | ${activeRecords.length} ECS entities (${status}) | [1/2/3] Scale [WASD+Drag] Cam [Space] Pause`;
    renderer.native().setTitle(title);
    options.onTitleChange?.(title);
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
        scale: { x: 240, y: 0.4, z: 240 }
      },
      props: {
        mesh: "plane",
        color: [0.1, 0.13, 0.18, 1.0],
        emissive: 0.0
      }
    });

    // Central luminous monument pillar to anchor depth perception.
    renderer.createObject({
      id: "env.beacon.base",
      type: "cube",
      transform: {
        position: { x: 0, y: 0.45, z: 0 },
        scale: { x: 4.4, y: 0.9, z: 4.4 }
      },
      props: {
        mesh: "cube",
        color: [0.22, 0.28, 0.38, 1.0],
        emissive: 0.08
      }
    });
    renderer.createObject({
      id: "env.beacon.spire",
      type: "pillar",
      transform: {
        position: { x: 0, y: 3.9, z: 0 },
        scale: { x: 1.8, y: 6.2, z: 1.8 }
      },
      props: {
        mesh: "pillar",
        color: [0.35, 0.85, 1.0, 1.0],
        emissive: 0.42
      }
    });
  };

  const spawnDynamicEntity = (world: GameWorld, index: number, total: number): void => {
    const t = (index + 0.5) / Math.max(1, total);
    const maxRadius = total <= 300 ? 24 : total <= 2500 ? 36 : 46;
    const minRadius = 5.2;
    const ringRadius = minRadius + Math.sqrt(t) * (maxRadius - minRadius);
    const baseAngle = index * GOLDEN_ANGLE;
    const isPillar = index % 3 === 0;
    const scaleBase = total <= 300 ? 0.95 : total <= 2500 ? 0.68 : 0.52;
    const sx = isPillar ? scaleBase * 0.72 : scaleBase;
    const sy = isPillar ? scaleBase * (1.7 + (index % 5) * 0.35) : scaleBase;
    const sz = sx;
    const baseY = sy * 0.5 + 0.65 + (index % 7) * 0.14;
    const angularSpeed = (0.55 / Math.sqrt(ringRadius * 0.18)) * (index % 2 === 0 ? 1 : -0.82);
    const waveAmp = 0.65 + (index % 5) * 0.28;
    const waveFreq = 1.6 + (index % 4) * 0.45;
    const wavePhase = ringRadius * 0.32 + baseAngle * 0.5;
    const spinX = isPillar ? 0.12 : 0.9 + (index % 5) * 0.25;
    const spinY = 0.7 + (index % 7) * 0.22;

    const x = Math.cos(baseAngle) * ringRadius;
    const z = Math.sin(baseAngle) * ringRadius;
    const y = baseY + Math.sin(wavePhase) * waveAmp;

    const [r, g, b] = paletteColor(t, isPillar);
    const emissive = isPillar ? 0.16 : 0.08;

    const entityId = world.spawn();
    const objectId = `swarm-${nextSerial}`;
    nextSerial += 1;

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
      meshKind: isPillar ? "pillar" : "cube"
    });

    renderer.createObject({
      id: objectId,
      type: isPillar ? "pillar" : "cube",
      transform: {
        position: { x, y, z },
        rotation: { x: 0, y: baseAngle, z: 0 },
        scale: { x: sx, y: sy, z: sz }
      },
      props: {
        mesh: isPillar ? "pillar" : "cube",
        color: [r, g, b, 1.0],
        emissive
      }
    });

    const transform = world.get(entityId, Transform3D);
    const motion = world.get(entityId, OrbitalMotion);
    if (transform && motion) {
      activeRecords.push({ entityId, objectId, transform, motion });
    }
  };

  const reconcileEntityCount = (world: GameWorld, desired: number): void => {
    const nextCount = Math.max(1, Math.trunc(desired));
    targetEntityCount = nextCount;
    const native = renderer.native();

    native.batch(() => {
      ensureStaticEnvironment();

      // Despawn all existing dynamic entities when rescaling so spatial spiral stays balanced.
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

  const syncAllToTypedArray = (dtSec: number): void => {
    if (!paused) {
      simTime += dtSec;
    }

    const native = renderer.native();
    const buf = native.instanceBuffer();
    const t = simTime;
    const len = activeRecords.length;

    native.batch(() => {
      // Gently pulse/rotate the central beacon spire.
      const spireSlot = native.getSlot("env.beacon.spire");
      const spireBase = spireSlot * WGPU_INSTANCE_STRIDE;
      buf[spireBase + 1] = 3.9 + Math.sin(t * 2.2) * 0.35;
      buf[spireBase + 5] = t * 0.75;
      buf[spireBase + 11] = 0.35 + (Math.sin(t * 3.0) * 0.5 + 0.5) * 0.35;

      // Update every ECS entity's real Transform3D component and pack directly into the reused Float32Array.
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

        // Direct packed Float32Array write via slot index (zero object allocations, single submit at batch end).
        const slot = native.getSlot(rec.objectId);
        const base = slot * WGPU_INSTANCE_STRIDE;
        buf[base] = x;
        buf[base + 1] = y;
        buf[base + 2] = z;
        buf[base + 4] = rx;
        buf[base + 5] = ry;
        buf[base + 6] = rz;
      }

      native.markDirty();
    });
  };

  const module = defineGameModule<GameInstallContext>({
    id: "wgpu.demo.orbital_scene",
    install(ctx) {
      worldRef = ctx.world;
      reconcileEntityCount(ctx.world, targetEntityCount);

      ctx.systems.register({
        id: "wgpu.demo.orbital_sim",
        update(step) {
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
        staticCreated = false;
      };
    }
  });

  const handle: OrbitalSceneHandle = {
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
    simTimeSeconds: () => simTime
  };

  return { module, handle };
}

function paletteColor(t: number, isPillar: boolean): [number, number, number] {
  // Vivid teal -> cyan -> amber -> coral gradient across orbital radius.
  const hue = (0.52 + t * 0.42 + (isPillar ? 0.08 : 0)) % 1.0;
  const sat = isPillar ? 0.78 : 0.85;
  const val = isPillar ? 0.96 : 0.88;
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

import { worldToScreen, type CameraController } from "@gamekits/camera-core";
import type { WgpuDraw2DCommand } from "@gamekits/driver-wgpu";
import { SANDBOX_RENDER_SIZE, type SandboxRuntime, type SandboxSnapshot } from "./game";
import type { TinyCampSelectionCardState } from "./session-types";

type EntityId = string | number | undefined;
export const campBackdrop = ((): WgpuDraw2DCommand[] => {
  const cmds: WgpuDraw2DCommand[] = [
    {
      op: "rect",
      x: 16,
      y: 16,
      w: SANDBOX_RENDER_SIZE.width - 32,
      h: SANDBOX_RENDER_SIZE.height - 32,
      fill: [0.068, 0.102, 0.125, 0.94],
      stroke: [0.22, 0.36, 0.42, 0.55],
      strokeWidth: 1.5,
      rounding: 14
    }
  ];
  for (let x = 80; x < SANDBOX_RENDER_SIZE.width; x += 80) {
    cmds.push({
      op: "line",
      x1: x,
      y1: 20,
      x2: x,
      y2: SANDBOX_RENDER_SIZE.height - 20,
      color: [0.16, 0.25, 0.3, 0.32],
      width: 1
    });
  }
  for (let y = 65; y < SANDBOX_RENDER_SIZE.height; y += 65) {
    cmds.push({
      op: "line",
      x1: 20,
      y1: y,
      x2: SANDBOX_RENDER_SIZE.width - 20,
      y2: y,
      color: [0.16, 0.25, 0.3, 0.32],
      width: 1
    });
  }
  return cmds;
})();
export function buildSelectionReticleCommands(
  snap: SandboxSnapshot,
  selId: EntityId
): WgpuDraw2DCommand[] {
  const entity = snap.entities.find((e) => e.id === selId);
  if (!entity) return [];
  const wx = (entity.x / 100) * SANDBOX_RENDER_SIZE.width;
  const wy = (entity.y / 100) * SANDBOX_RENDER_SIZE.height;
  const radius = entity.role === "campfire" ? 42 : entity.role === "worker" ? 24 : 33;
  return [
    {
      op: "circle",
      x: wx,
      y: wy,
      radius,
      stroke: [0.46, 0.88, 0.72, 0.92],
      strokeWidth: 2
    },
    {
      op: "text",
      x: wx - 28,
      y: wy - radius - 14,
      text: (entity.label ?? entity.objectId ?? String(entity.id)).toUpperCase(),
      size: 10,
      color: [0.92, 0.96, 0.98, 0.95]
    }
  ];
}
export function buildSelectionCard(
  snap: SandboxSnapshot,
  selId: EntityId,
  followedEntityId: EntityId,
  sandbox: SandboxRuntime | undefined,
  camera: CameraController
): TinyCampSelectionCardState | undefined {
  if (selId === undefined) return undefined;
  const entity = snap.entities.find((e) => e.id === selId);
  if (!entity) return undefined;
  const livePos = sandbox?.resolveEntityPosition(entity.id);
  const screen = worldToScreen(camera.getState(), {
    x: ((livePos?.x ?? entity.x) / 100) * SANDBOX_RENDER_SIZE.width,
    y: ((livePos?.y ?? entity.y) / 100) * SANDBOX_RENDER_SIZE.height
  });
  const leftPercent = Math.max(8, Math.min(72, (screen.x / SANDBOX_RENDER_SIZE.width) * 100));
  const topPercent = Math.max(10, Math.min(72, (screen.y / SANDBOX_RENDER_SIZE.height) * 100));
  const storage =
    entity.capacity !== undefined
      ? `${Math.round(entity.resource ?? 0)}/${entity.capacity} res${entity.materials !== undefined ? ` · ${Math.round(entity.materials)} mat` : ""}`
      : "none";
  const building = entity.building
    ? `${entity.building.mode} · hp ${Math.round(entity.building.health)} · heat ${Math.round(entity.building.heat)}`
    : "n/a";
  const task = entity.task
    ? `${entity.task} · cargo ${Math.round(entity.cargo ?? 0)} · bat ${Math.round(entity.battery ?? 0)}%`
    : "idle";
  return {
    entityId: String(entity.id),
    label: entity.label ?? entity.objectId ?? String(entity.id),
    role: entity.role ?? "object",
    leftPercent,
    topPercent,
    storage,
    building,
    task,
    isFollowed: followedEntityId === entity.id
  };
}

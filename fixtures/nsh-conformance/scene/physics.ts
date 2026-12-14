import type { PhysicsScene, PhysicsQuaternion } from "@gamekits/physics-core";
import type { SurveyPhysics } from "@gamekits/nsh-profile/physics";

export const FIXED_MS = 1000 / 60;
export function instrumentPhysics(physics: SurveyPhysics) {
  const space = physics.three.createScene({ id: "turntable", gravity: { x: 0, y: 0, z: 0 } });
  let drop: PhysicsScene | undefined;
  try {
    space.createBody({
      id: "beacon",
      kind: "dynamic",
      angularVelocity: { x: 0, y: 0.55, z: 0 },
      rotation: { x: 0, y: Math.sin(0.2), z: 0, w: Math.cos(0.2) }
    });
    space.createCollider({
      id: "beacon.shell",
      bodyId: "beacon",
      shape: { type: "box", width: 2, height: 2, depth: 2 },
      filter: { categoryBits: 1, maskBits: 0xffff }
    });
    drop = physics.two.createScene({ id: "drop", gravity: { x: 0, y: -9.81 } });
    drop.createBody({ id: "bed", kind: "static" });
    drop.createCollider({
      id: "deck",
      bodyId: "bed",
      shape: { type: "box", width: 8, height: 0.1 }
    });
    drop.createBody({
      id: "gauge",
      kind: "dynamic",
      position: { x: 0, y: 1.2 },
      continuousCollisionDetection: true
    });
    drop.createCollider({ id: "puck", bodyId: "gauge", shape: { type: "circle", radius: 0.2 } });
    // A real step initializes Rapier's broad phase before a click in an inactive window.
    space.step(FIXED_MS);
    drop.step(FIXED_MS);
  } catch (e) {
    space.dispose();
    drop?.dispose();
    throw e;
  }
  const gauge = drop;
  let contacts = 0,
    height = gauge.getBodyState("gauge")!.position.y,
    lastHit = "—";
  return {
    step() {
      space.step(FIXED_MS);
      const frame = gauge.step(FIXED_MS);
      for (const e of frame.contacts) if (e.phase === "enter") contacts++;
      height = gauge.getBodyState("gauge")!.position.y;
      const q = space.getBodyState("beacon")!.rotation as PhysicsQuaternion;
      return 2 * Math.atan2(q.y, q.w);
    },
    turn(held: boolean) {
      space.updateBody("beacon", { angularVelocity: { x: 0, y: held ? 3 : 0.55, z: 0 } });
    },
    launch() {
      gauge.updateBody("gauge", {
        position: { x: 0, y: 2 },
        linearVelocity: { x: 0, y: -80 },
        sleeping: false
      });
    },
    pick(x: number, y: number) {
      const v = y / 0.42,
        co = 0.9,
        si = 0.435,
        k = co * co + si * si;
      const hits = space.query({
        type: "raycast",
        origin: { x: x / 0.42, y: (co * v + si * 4) / k, z: (-si * v + co * 4) / k },
        direction: { x: 0, y: -si, z: -co },
        maxDistance: 10,
        options: { mode: "closest", filter: { categoryBits: 1, maskBits: 1 } }
      });
      lastHit = hits[0]?.colliderId ?? "—";
      return lastHit === "beacon.shell";
    },
    read() {
      return `2D 高度 ${height.toFixed(2)} m · 接触 ${contacts}   /   3D 射线 ${lastHit}`;
    },
    dispose() {
      space.dispose();
      gauge.dispose();
    }
  };
}

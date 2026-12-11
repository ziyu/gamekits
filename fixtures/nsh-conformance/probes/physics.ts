import type { PhysicsBackendAdapter } from "@gamekits/physics-core";

export async function rapier(which: "2d" | "3d") {
  const is3 = which === "3d";
  // The probe tests module loading in a VM without WebAssembly: isolate each glue failure.
  const backend: PhysicsBackendAdapter = is3
    ? await (await import("@gamekits/physics-rapier3d")).initRapier3dPhysicsBackend()
    : await (await import("@gamekits/physics-rapier2d")).initRapier2dPhysicsBackend();
  const v = (x: number, y: number) => (is3 ? { x, y, z: 0 } : { x, y });
  const scene = backend.createScene({ gravity: v(0, -9.81) });
  try {
    scene.createBody({ id: "floor", kind: "static", position: v(0, 0) });
    scene.createCollider({
      id: "ground",
      bodyId: "floor",
      shape: { type: "box", width: 20, height: 0.15, ...(is3 ? { depth: 20 } : {}) }
    });
    scene.createBody({
      id: "probe",
      kind: "dynamic",
      position: v(0, 2),
      linearVelocity: v(0, is3 ? -140 : -5),
      continuousCollisionDetection: true
    });
    scene.createCollider({
      id: "marker",
      bodyId: "probe",
      shape: is3 ? { type: "sphere", radius: 0.2 } : { type: "circle", radius: 0.2 }
    });
    let contacts = 0;
    for (let i = 0; i < 60; i++)
      contacts += scene.step(1000 / 60).contacts.filter((c) => c.phase === "enter").length;
    const y = scene.getBodyState("probe")!.position.y,
      hits = scene
        .query({ type: "raycast", origin: v(0, 4), direction: v(0, -1), maxDistance: 10 })
        .map((h) => h.colliderId);
    if (!contacts || y <= 0 || !hits.includes("marker"))
      throw Error(`no contact/ray or tunneled: ${JSON.stringify({ contacts, y, hits })}`);
    return { contacts, y, hits };
  } finally {
    scene.dispose();
  }
}

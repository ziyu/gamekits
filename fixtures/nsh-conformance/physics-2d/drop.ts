import { loadPhysics2d } from "@gamekits/nsh-profile/physics2d";

export async function drop() {
  const { two } = await loadPhysics2d();
  const scene = two.createScene({ id: "drop", gravity: { x: 0, y: -10 } });
  try {
    scene.createBody({ id: "ball", kind: "dynamic", position: { x: 0, y: 2 } });
    scene.createCollider({ id: "disk", bodyId: "ball", shape: { type: "circle", radius: 0.2 } });
    for (let i = 0; i < 30; i++) scene.step(1000 / 60);
    return scene.getBodyState("ball")!.position.y;
  } finally {
    scene.dispose();
  }
}

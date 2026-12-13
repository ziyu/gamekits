import type { DriverRegistry } from "@gamekits/driver-core";
import type { ThreeGameDriver } from "@gamekits/driver-three";
import { CAMP_PREVIEW, sampleCampPreview } from "./game/camp-preview";

const THREE_PREVIEW_DRIVER_ID = "sandbox.three";

export type SandboxThreePreview = {
  update(deltaMs: number): void;
  destroy(): void;
};

export function createSandboxThreePreview(drivers: DriverRegistry): SandboxThreePreview {
  const driver = drivers.require<ThreeGameDriver>(THREE_PREVIEW_DRIVER_ID);
  const { renderer, camera } = driver.adapters();
  const native = renderer.native();
  const objectId = renderer.createObject({
    id: "sandbox.three.preview",
    type: "group",
    children: [
      {
        id: "floor",
        type: "debug.square",
        transform: {
          position: CAMP_PREVIEW.floor.position,
          rotation: { x: CAMP_PREVIEW.floor.tilt },
          scale: CAMP_PREVIEW.floor.scale
        },
        props: {
          width: CAMP_PREVIEW.floor.size,
          height: CAMP_PREVIEW.floor.size,
          color: CAMP_PREVIEW.floor.color,
          opacity: CAMP_PREVIEW.floor.opacity
        }
      },
      {
        id: "cube",
        type: "debug.cube",
        transform: {
          position: CAMP_PREVIEW.cube.position,
          rotation: CAMP_PREVIEW.cube.rotation,
          scale: { x: 1, y: 1, z: 1 }
        },
        props: {
          width: CAMP_PREVIEW.cube.size,
          height: CAMP_PREVIEW.cube.size,
          depth: CAMP_PREVIEW.cube.size,
          color: CAMP_PREVIEW.cube.color,
          opacity: CAMP_PREVIEW.cube.opacity
        }
      },
      {
        id: "signal",
        type: "debug.cube",
        transform: {
          position: CAMP_PREVIEW.signal.position,
          rotation: CAMP_PREVIEW.signal.rotation,
          scale: {
            x: CAMP_PREVIEW.signal.scale,
            y: CAMP_PREVIEW.signal.scale,
            z: CAMP_PREVIEW.signal.scale
          }
        },
        props: {
          width: CAMP_PREVIEW.signal.size,
          height: CAMP_PREVIEW.signal.size,
          depth: CAMP_PREVIEW.signal.size,
          color: CAMP_PREVIEW.signal.color
        }
      },
      {
        id: "key-light",
        type: "light",
        transform: { position: { x: 60, y: 70, z: 120 } },
        props: { kind: "directional", intensity: 1.8, color: "#f1eee7" }
      },
      {
        id: "fill-light",
        type: "light",
        props: { kind: "ambient", intensity: 0.85, color: "#8cd6a3" }
      }
    ]
  });
  let elapsed = 0;

  camera.applyCameraState({
    mode: "free",
    x: 0,
    y: 0,
    zoom: 1,
    rotation: 0,
    viewport: CAMP_PREVIEW.viewport,
    minZoom: 0.5,
    maxZoom: 2
  });

  return {
    update(deltaMs) {
      elapsed += deltaMs;
      const frame = sampleCampPreview(elapsed);
      native.applyNodeState(objectId, "cube", {
        transform: { rotation: frame.cubeRotation },
        props: { opacity: frame.cubeOpacity }
      });
      native.applyNodeState(objectId, "signal", {
        transform: { position: frame.signalPosition, rotation: frame.signalRotation }
      });
    },
    destroy() {
      renderer.destroyObject(objectId);
    }
  };
}

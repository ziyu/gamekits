import { describe, expect, it } from "vitest";
import {
  createCameraController3D,
  intersectCameraRayPlane3D,
  normalizeCameraState3D,
  type CameraState3D
} from "../src";

const viewport = { width: 800, height: 400 };
function camera(state: Partial<CameraState3D> = {}) {
  return createCameraController3D({
    viewport,
    state: {
      position: { x: 0, y: 0, z: 10 },
      target: { x: 0, y: 0, z: 0 },
      projection: { kind: "perspective", fovDegrees: 90, near: 1, far: 100 },
      ...state
    }
  });
}

describe("spatial camera contracts", () => {
  it("projects perspective points and unprojects through an explicit world plane", () => {
    const controller = camera();
    const point = { x: 5, y: 2, z: 0 };
    const screen = controller.worldToScreen(point)!;
    expect(screen.x).toBeCloseTo(500);
    expect(screen.y).toBeCloseTo(160);
    expect(screen.depth).toBe(10);
    expect(screen.visible).toBe(true);
    const hit = controller.screenToWorld(screen, { normal: { x: 0, y: 0, z: 2 }, constant: 0 })!;
    expect(hit.x).toBeCloseTo(point.x);
    expect(hit.y).toBeCloseTo(point.y);
    expect(hit.z).toBeCloseTo(point.z);
    expect(controller.worldToScreen({ x: 0, y: 0, z: 11 })).toBeUndefined();
    expect(controller.worldToScreen({ x: 0, y: 0, z: 9.5 })?.visible).toBe(false);
    expect(controller.worldToScreen({ x: 100, y: 0, z: 0 })?.visible).toBe(false);
  });

  it("uses parallel orthographic rays and honors zoom and aspect ratio", () => {
    const controller = camera({
      projection: { kind: "orthographic", height: 20, near: 1, far: 100 },
      zoom: 2
    });
    expect(controller.worldToScreen({ x: 5, y: 2, z: 0 })).toEqual({
      x: 600,
      y: 120,
      depth: 10,
      visible: true
    });
    const left = controller.screenToRay({ x: 0, y: 200 });
    const right = controller.screenToRay({ x: 800, y: 200 });
    expect(left.direction).toEqual(right.direction);
    expect(left.origin).toEqual({ x: -10, y: 0, z: 10 });
    expect(right.origin).toEqual({ x: 10, y: 0, z: 10 });
    expect(
      controller.screenToWorld({ x: 600, y: 120 }, { normal: { x: 0, y: 0, z: 1 }, constant: -2 })
    ).toEqual({ x: 5, y: 2, z: 2 });
  });

  it("supports Z-up orbit and keeps the orbit radius through pole clamping", () => {
    const controller = camera({ position: { x: 0, y: -10, z: 0 }, up: { x: 0, y: 0, z: 2 } });
    controller.orbit(Math.PI / 2, Math.PI / 6);
    const position = controller.getState().position;
    expect(position.x).toBeCloseTo(Math.sqrt(75));
    expect(position.y).toBeCloseTo(0);
    expect(position.z).toBeCloseTo(5);
    controller.orbit(0, 100);
    const clamped = controller.getState();
    expect(Math.hypot(clamped.position.x, clamped.position.y, clamped.position.z)).toBeCloseTo(10);
    expect(clamped.position.z).toBeLessThan(10);
    expect(controller.worldToScreen(clamped.target)?.visible).toBe(true);
  });

  it("follows by identity, preserves offset while tracking, and releases on pan", () => {
    const controller = camera();
    controller.follow("actor-1");
    controller.track({ x: 10, y: 20, z: 3 });
    expect(controller.getState()).toMatchObject({
      mode: "follow",
      targetEntity: "actor-1",
      position: { x: 10, y: 20, z: 13 },
      target: { x: 10, y: 20, z: 3 }
    });
    controller.pan({ x: -2, y: 1, z: 0 });
    expect(controller.getState()).toMatchObject({
      mode: "free",
      position: { x: 8, y: 21, z: 13 },
      target: { x: 8, y: 21, z: 3 }
    });
    expect(controller.getState().targetEntity).toBeUndefined();
    controller.dolly(0.5);
    expect(controller.getState().position.z).toBe(8);
  });

  it("isolates caller state and rejects invalid updates without partial mutation", () => {
    const controller = camera();
    const before = controller.getState();
    const copy = controller.getState();
    copy.position.x = 99;
    copy.viewport.width = 1;
    copy.projection.near = 500;
    expect(controller.getState()).toEqual(before);
    for (const patch of [
      { viewport: { width: 0, height: 400 } },
      { position: before.target },
      { up: { x: 0, y: 0, z: 1 } },
      { projection: { kind: "perspective", fovDegrees: 180, near: 1, far: 100 } },
      { zoom: Number.NaN },
      { zoom: Number.MIN_VALUE },
      { viewport: { width: Number.MIN_VALUE, height: Number.MAX_VALUE } },
      {
        projection: {
          kind: "orthographic",
          height: 20,
          near: Number.MAX_VALUE / 2,
          far: Number.MAX_VALUE
        }
      }
    ] as Partial<CameraState3D>[]) {
      expect(() => controller.setState(patch)).toThrow();
      expect(controller.getState()).toEqual(before);
    }
    expect(() => controller.zoom(0)).toThrow();
    expect(() => controller.dolly(-1)).toThrow();
    expect(() =>
      normalizeCameraState3D({
        ...before,
        projection: { kind: "orthographic", height: 10, near: 10, far: 1 }
      })
    ).toThrow();
  });

  it("distinguishes no intersection from an origin hit and rejects a degenerate plane", () => {
    const ray = { origin: { x: 0, y: 2, z: 0 }, direction: { x: 0, y: -3, z: 0 } };
    expect(
      intersectCameraRayPlane3D(ray, { normal: { x: 1, y: 0, z: 0 }, constant: -1 })
    ).toBeUndefined();
    expect(
      intersectCameraRayPlane3D(ray, { normal: { x: 0, y: 1, z: 0 }, constant: -3 })
    ).toBeUndefined();
    expect(intersectCameraRayPlane3D(ray, { normal: { x: 0, y: 2, z: 0 }, constant: -4 })).toEqual(
      ray.origin
    );
    expect(() =>
      intersectCameraRayPlane3D(ray, { normal: { x: 0, y: 0, z: 0 }, constant: 0 })
    ).toThrow();
  });
});

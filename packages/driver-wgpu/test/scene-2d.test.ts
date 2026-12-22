import { describe, expect, it } from "vitest";
import { RENDER_TARGET_STATE_COMMAND } from "@gamekits/renderer-core";
import { compileWgpuSpritesheet, createWgpu2DSceneRenderer } from "../src";

describe("createWgpu2DSceneRenderer", () => {
  it("builds hierarchical RenderObject trees, applies target.state commands, and emits depth-sorted WgpuDrawList2D", () => {
    const renderer = createWgpu2DSceneRenderer("test.wgpu.2d");
    const id = renderer.createObject({
      id: "worker.0",
      type: "container",
      transform: { position: { x: 200, y: 150 } },
      children: [
        {
          id: "aura",
          type: "sprite",
          alpha: 0.4,
          props: {
            textureId: "asset.sandbox.status_ring",
            width: 48,
            height: 48,
            tint: 0x7fd16b,
            depth: -1
          }
        },
        {
          id: "body",
          type: "sprite",
          props: {
            textureId: "asset.sandbox.entity_square",
            width: 24,
            height: 18,
            tint: 0x7fd16b,
            depth: 2
          }
        },
        {
          id: "charge",
          type: "container",
          transform: { position: { x: 0, y: 24 } },
          children: [
            {
              id: "fill",
              type: "sprite",
              props: {
                textureId: "asset.sandbox.entity_square",
                width: 8,
                height: 4,
                tint: 0xd9b35f,
                depth: 5
              }
            }
          ]
        }
      ]
    });

    expect(renderer.native().objectCount()).toBe(1);
    expect(renderer.native().nodeCount()).toBe(5);

    renderer.command?.(id, {
      type: RENDER_TARGET_STATE_COMMAND,
      target: "charge/fill",
      args: { props: { width: 36, tint: 0xff3322 }, alpha: 0.9 }
    });

    const list = renderer.native().buildDrawList2D({
      x: 480,
      y: 260,
      zoom: 1,
      viewport: { width: 960, height: 520 }
    });

    expect(list.commands).toHaveLength(3);
    expect(list.commands[0]?.op).toBe("circle");
    expect(list.commands[1]?.op).toBe("rect");
    expect(list.commands[2]).toMatchObject({
      op: "rect",
      w: 36,
      h: 4
    });
    expect(list.commands[2]?.op === "rect" ? list.commands[2].fill?.[0] : 0).toBeCloseTo(1, 3);
  });

  it("samples distinct atlas cells over time and preserves body/action draw order and opacity", () => {
    const sheet = compileWgpuSpritesheet(
      {
        id: "runner",
        type: "spritesheet",
        source: { type: "memory", data: new Uint8Array() },
        frame: { width: 64, height: 64 },
        animations: [
          { id: "idle", frames: [0, 1], frameRate: 2, repeat: -1, yoyo: true },
          { id: "phase", frames: { start: 9, end: 11 }, durationMs: 1200 }
        ]
      },
      832,
      64
    );
    const idle0 = sheet.frame("idle", 0);
    const idle1 = sheet.frame("idle", 500);
    expect(idle0[0]).toBeCloseTo(0.5 / 832, 7);
    expect(idle1[0]).toBeCloseTo(64.5 / 832, 7);
    expect(sheet.frame("idle", 1000)).toEqual(idle0);
    const seek = sheet.seekTime("phase", 0.65);
    const overlay = sheet.frame("phase", seek);
    expect(overlay[0]).toBeCloseTo(640.5 / 832, 7);
    expect(sheet.frame("phase", seek + 400)[0]).toBeCloseTo(704.5 / 832, 7);

    const renderer = createWgpu2DSceneRenderer();
    const id = renderer.createObject({
      type: "container",
      children: [
        {
          id: "action",
          type: "animated-sprite",
          alpha: 0.92,
          props: { textureId: "runner", depth: 3 }
        },
        { id: "body", type: "animated-sprite", props: { textureId: "runner", depth: 2 } }
      ]
    });
    const scene = renderer.native();
    scene.getNode(id, "body")!.spriteFrame = { uv: idle1, weight: 1 };
    scene.getNode(id, "action")!.spriteFrame = { uv: overlay, weight: 0.5 };
    const draws = scene.buildDrawList2D(
      { x: 360, y: 200, zoom: 1, viewport: { width: 720, height: 400 } },
      { isTextureLoaded: (assetId) => assetId === "runner" }
    );
    expect(draws.commands).toMatchObject([
      { op: "sprite", assetId: "runner", uv: idle1, tint: [1, 1, 1, 1] },
      { op: "sprite", assetId: "runner", uv: overlay, tint: [1, 1, 1, 0.46] }
    ]);
  });
});

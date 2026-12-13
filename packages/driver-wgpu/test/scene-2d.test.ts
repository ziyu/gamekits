import { describe, expect, it } from "vitest";
import { RENDER_TARGET_STATE_COMMAND } from "@gamekits/renderer-core";
import { createWgpu2DSceneRenderer } from "../src";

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
});

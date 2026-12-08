import { describe, expect, it } from "vitest";
import type {
  RenderObjectDefinition,
  RenderObjectId,
  RendererAdapter,
  RendererBootContext
} from "../src";

type NativeSurfaceHandle = {
  kind: "native-surface";
  surfaceId: number;
};

describe("@gamekits/renderer-core surface generalization", () => {
  it("supports non-DOM native surfaces without forging HTMLElement", async () => {
    const surface: NativeSurfaceHandle = { kind: "native-surface", surfaceId: 7 };
    let bootedContext: RendererBootContext<NativeSurfaceHandle> | undefined;
    const objects = new Map<RenderObjectId, RenderObjectDefinition>();

    const nativeRenderer: RendererAdapter<
      { surface: NativeSurfaceHandle },
      RenderObjectDefinition,
      NativeSurfaceHandle
    > = {
      id: "renderer.native-test",
      kind: "native",
      async boot(ctx) {
        bootedContext = ctx;
      },
      destroy() {
        objects.clear();
      },
      getView() {
        return surface;
      },
      resize() {},
      createObject(definition) {
        const id = definition.id ?? `obj-${objects.size}`;
        objects.set(id, definition);
        return id;
      },
      destroyObject(id) {
        objects.delete(id);
      },
      native() {
        return { surface };
      }
    };

    // Assignable to default RendererAdapter without casts.
    const genericRef: RendererAdapter = nativeRenderer;
    await nativeRenderer.boot({ container: surface, width: 1280, height: 720 });

    expect(bootedContext?.container).toEqual(surface);
    expect(nativeRenderer.getView().surfaceId).toBe(7);
    expect(genericRef.getView()).toEqual(surface);
  });

  it("allows omitting container for headless or host-owned surfaces", async () => {
    let bootedWidth = 0;
    const bootContext: RendererBootContext = { width: 800, height: 600 };
    const headless: RendererAdapter = {
      id: "renderer.headless-test",
      async boot(ctx) {
        bootedWidth = ctx.width;
      },
      destroy() {},
      getView() {
        return { kind: "headless" };
      },
      resize() {},
      createObject(definition) {
        return definition.id ?? "obj-0";
      },
      destroyObject() {},
      native() {
        return {};
      }
    };

    await headless.boot(bootContext);
    expect(bootedWidth).toBe(800);
  });
});

import { describe, expect, it } from "vitest";
import { createInputRouter } from "@gamekits/input-core";
import {
  configureSandboxInputRouter,
  SANDBOX_SCENE_CLICK_ACTION_ID,
  type SandboxInputContext
} from "./app-input";

describe("sandbox input", () => {
  it("routes viewport primary clicks through the scene click action", () => {
    const router = createInputRouter();
    const context: SandboxInputContext = {
      ui: createFakeUi(),
      activeInputScope: "game"
    };
    const observed: string[] = [];

    configureSandboxInputRouter(context, router);
    router.onAction((event) => {
      observed.push(`${event.contextId}:${event.actionId}:${event.phase}`);
    });

    router.handle({
      id: "pointer",
      device: "mouse",
      button: "primary",
      phase: "released",
      scope: "game",
      x: 24,
      y: 32,
      timestamp: 1
    });

    expect(observed).toContain(`scene:${SANDBOX_SCENE_CLICK_ACTION_ID}:released`);
    expect(context.ui.inputAction.textContent).toContain(SANDBOX_SCENE_CLICK_ACTION_ID);
    expect(context.ui.inputContext.textContent).toBe("scene");
  });
});

function createFakeUi(): SandboxInputContext["ui"] {
  const element = createFakeElement();
  return {
    uiRuntime: {
      setFocus: () => undefined
    },
    stage: {
      ...element,
      contains: (node: Node) => node === element,
      getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, top: 0 })
    } as unknown as HTMLElement,
    rendererRoot: {
      ...element,
      focus: () => undefined,
      getBoundingClientRect: () => ({ width: 100, height: 100, left: 0, top: 0 })
    } as unknown as HTMLElement,
    inputAction: createFakeElement(),
    inputContext: createFakeElement()
  };
}

function createFakeElement(): HTMLElement {
  return {
    textContent: "",
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => []
  } as unknown as HTMLElement;
}

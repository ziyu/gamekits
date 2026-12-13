import { createConfiguredAppHost } from "@gamekits/app-host";
import type { DevToolsRuntime } from "@gamekits/devtools";
import { createPhaserDriver } from "@gamekits/driver-phaser";
import type { UiRuntime } from "@gamekits/ui-core";
import { ANIMATOR_LAB_RENDER_SIZE, animatorLabAppDefinition } from "./app-definition";
import { createAnimatorLabProfile, type AnimatorLabAppContext } from "./app-profile";
import type { AnimatorLabController } from "./runtime";

export type AnimatorLabAppSession = {
  scene: AnimatorLabController;
  devtools?: DevToolsRuntime | undefined;
  tick(deltaMs: number, elapsedMs: number): void;
  dispose(): Promise<void>;
};

export async function createAnimatorLabAppSession(options: {
  stageRoot: HTMLElement;
  uiRuntime: UiRuntime;
}): Promise<AnimatorLabAppSession> {
  const context: AnimatorLabAppContext = {
    uiRuntime: options.uiRuntime
  };
  const driver = createPhaserDriver({
    id: "sandbox.animator-lab.phaser",
    backgroundColor: "#071115",
    render: { pixelRatio: 1, antialias: false, roundPixels: true }
  });
  const { host } = createConfiguredAppHost({
    app: animatorLabAppDefinition,
    profile: createAnimatorLabProfile({
      uiRuntime: options.uiRuntime,
      driver,
      boot: () => ({ container: options.stageRoot, ...ANIMATOR_LAB_RENDER_SIZE, debug: true }),
      playback: driver.adapters().animation
    }),
    context
  });

  await host.boot();
  const scene = requireScene(context);
  scene.start();
  await host.start();

  return {
    scene,
    devtools: context.devtools,
    tick(deltaMs, elapsedMs) {
      host.tick(deltaMs, elapsedMs);
    },
    async dispose() {
      scene.dispose();
      await host.dispose();
    }
  };
}

function requireScene(context: AnimatorLabAppContext): AnimatorLabController {
  if (!context.scene) {
    throw new Error("Animator Lab controller was not exposed by App Host");
  }
  return context.scene;
}

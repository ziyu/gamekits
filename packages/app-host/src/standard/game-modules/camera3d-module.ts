import { defineGameModule } from "@gamekits/core";
import type { CameraController3D, CameraState3D, CameraVector3 } from "@gamekits/camera-core";
import type { GameInstallContext } from "@gamekits/game-runtime";

export type StandardCameraAction3D =
  | { type: "pan"; offset: CameraVector3 }
  | { type: "orbit"; yawRadians: number; pitchRadians: number }
  | { type: "dolly"; factor: number }
  | { type: "zoom"; factor: number }
  | { type: "follow"; entity: string | number }
  | { type: "stopFollow" };

export type StandardCameraActionBinding3D = {
  actionId: string;
  phases?: string[];
  command:
    | StandardCameraAction3D
    | ((payload: Record<string, unknown>) => StandardCameraAction3D | undefined);
};

export type CreateStandardCamera3DModuleOptions = {
  id?: string;
  controller: CameraController3D;
  inputEventType?: string;
  actions?: StandardCameraActionBinding3D[];
  /** Resolve entities in the host's world; camera-core never imports an ECS. */
  resolveFollowTarget?(
    entity: string | number,
    context: GameInstallContext
  ): CameraVector3 | undefined;
  /** Called during a simulation update, never during module installation or an input callback. */
  sync?(state: CameraState3D): void;
};

/** Thin GameRuntime binding for normalized input, follow resolution, and driver state sync. */
export function createStandardCamera3DModule(options: CreateStandardCamera3DModuleOptions) {
  return defineGameModule<GameInstallContext>({
    id: options.id ?? "gamekits.camera3d",
    install(ctx) {
      ctx.systems.register({
        id: `${options.id ?? "gamekits.camera3d"}.sync`,
        update() {
          const state = options.controller.getState();
          if (state.mode === "follow" && state.targetEntity !== undefined) {
            const target = options.resolveFollowTarget?.(state.targetEntity, ctx);
            if (target) options.controller.track(target);
          }
          options.sync?.(options.controller.getState());
        }
      });
      const unsubscribe = ctx.eventBus.on(options.inputEventType ?? "input.action", (event) => {
        if (!event.payload || typeof event.payload !== "object" || Array.isArray(event.payload))
          return;
        const payload = event.payload as Record<string, unknown>;
        for (const binding of options.actions ?? []) {
          if (payload.actionId !== binding.actionId) continue;
          if (
            binding.phases &&
            (typeof payload.phase !== "string" || !binding.phases.includes(payload.phase))
          )
            continue;
          const command =
            typeof binding.command === "function" ? binding.command(payload) : binding.command;
          if (command) applyAction(options.controller, command);
        }
      });
      return unsubscribe;
    }
  });
}

function applyAction(controller: CameraController3D, action: StandardCameraAction3D): void {
  switch (action.type) {
    case "pan":
      controller.pan(action.offset);
      break;
    case "orbit":
      controller.orbit(action.yawRadians, action.pitchRadians);
      break;
    case "dolly":
      controller.dolly(action.factor);
      break;
    case "zoom":
      controller.zoom(action.factor);
      break;
    case "follow":
      controller.follow(action.entity);
      break;
    case "stopFollow":
      controller.stopFollow();
      break;
  }
}

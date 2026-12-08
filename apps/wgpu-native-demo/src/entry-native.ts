import type { WgpuUiAction, WgpuUiMetrics } from "@gamekits/driver-wgpu";
import { createWgpuNativeDemoApp, type WgpuDemoAppInstance } from "./create-demo-app";

type NativeBootArgs = {
  width?: number;
  height?: number;
  entityCount?: number;
  loadOnStart?: boolean;
};

type NativeAppHook = {
  boot(opts?: NativeBootArgs): Promise<void>;
  step(deltaMs: number, nowMs?: number, hostMetrics?: Partial<WgpuUiMetrics>): void;
  resize(width: number, height: number): void;
  setEntityCount(count: number): void;
  dispatchUiAction(actionOrJson: WgpuUiAction | string): void;
  getDemoStateJson(): string;
  dispose(): Promise<void>;
};
let instance: WgpuDemoAppInstance | undefined;

const nativeApp: NativeAppHook = {
  async boot(opts = {}) {
    try {
      if (instance) {
        await instance.dispose();
      }
      instance = createWgpuNativeDemoApp({
        width: opts.width ?? 1280,
        height: opts.height ?? 720,
        entityCount: opts.entityCount ?? 2000,
        ...(opts.loadOnStart === undefined ? {} : { loadOnStart: opts.loadOnStart })
      });
      await instance.boot();
    } catch (err) {
      const detail = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err);
      console.error(`[entry-native] boot failed: ${detail}`);
      throw err;
    }
  },
  step(deltaMs, nowMs, hostMetrics) {
    instance?.step(deltaMs, nowMs, hostMetrics);
  },
  resize(width, height) {
    instance?.resize(width, height);
  },
  setEntityCount(count) {
    instance?.setEntityCount(count);
  },
  dispatchUiAction(actionOrJson) {
    if (!instance) {
      return;
    }
    const action: WgpuUiAction =
      typeof actionOrJson === "string" ? (JSON.parse(actionOrJson) as WgpuUiAction) : actionOrJson;
    instance.dispatchUiAction(action);
  },
  getDemoStateJson() {
    if (!instance) {
      return "{}";
    }
    return JSON.stringify(instance.getDemoState());
  },
  async dispose() {
    if (instance) {
      await instance.dispose();
      instance = undefined;
    }
  }
};

Reflect.set(globalThis, "__gamekitsNativeApp", nativeApp);

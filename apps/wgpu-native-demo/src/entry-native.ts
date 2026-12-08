import { createWgpuNativeDemoApp, type WgpuDemoAppInstance } from "./create-demo-app";

type NativeBootArgs = {
  width?: number;
  height?: number;
  entityCount?: number;
};

type NativeAppHook = {
  boot(opts?: NativeBootArgs): Promise<void>;
  step(deltaMs: number, nowMs?: number): void;
  resize(width: number, height: number): void;
  setEntityCount(count: number): void;
  dispose(): Promise<void>;
};

let instance: WgpuDemoAppInstance | undefined;

const nativeApp: NativeAppHook = {
  async boot(opts = {}) {
    if (instance) {
      await instance.dispose();
    }
    instance = createWgpuNativeDemoApp({
      width: opts.width ?? 1280,
      height: opts.height ?? 720,
      entityCount: opts.entityCount ?? 2000
    });
    await instance.boot();
  },
  step(deltaMs, nowMs) {
    instance?.step(deltaMs, nowMs);
  },
  resize(width, height) {
    instance?.resize(width, height);
  },
  setEntityCount(count) {
    instance?.setEntityCount(count);
  },
  async dispose() {
    if (instance) {
      await instance.dispose();
      instance = undefined;
    }
  }
};

Reflect.set(globalThis, "__gamekitsNativeApp", nativeApp);

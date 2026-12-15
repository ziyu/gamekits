import { createNshPlatformSaveStore } from "../../../scripts/nsh/profiles/file-store";
import { describe, expect, it } from "vitest";
import {
  createNshFileSystem,
  createNshPlatform,
  createNshWindowObserver,
  defaultNshBaseDirs,
  type NshFsPromisesLike,
  type NshPlatformEvent
} from "@gamekits/platform-nsh";

function createFakeNshFs() {
  const files = new Map<string, string | Uint8Array>();
  const dirs = new Set<string>(["/", "/data"]);
  const replaced: Array<[string, string]> = [];

  const fsPromises: NshFsPromisesLike = {
    async readFile(path: string, encoding?: "utf8"): Promise<any> {
      const value = files.get(path);
      if (value === undefined) {
        const err = Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
        throw err;
      }
      if (encoding === "utf8") {
        return typeof value === "string" ? value : new TextDecoder().decode(value);
      }
      return typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value);
    },
    async writeFile(path, data) {
      files.set(path, typeof data === "string" ? data : new Uint8Array(data));
    },
    async lstat(path) {
      if (files.has(path) || dirs.has(path)) return { isDirectory: () => dirs.has(path) };
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
    },
    async unlink(path) {
      if (!files.delete(path)) {
        throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      }
    },
    async mkdir(path) {
      dirs.add(path);
    },
    async readdir(path) {
      const prefix = path.endsWith("/") ? path : `${path}/`;
      const names = new Set<string>();
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        if (!rest.includes("/")) names.add(rest);
      }
      return [...names].map((name) => ({ name, isDirectory: () => false }));
    }
  };

  const replaceFile = (src: string, dst: string) => {
    const value = files.get(src);
    if (value === undefined) throw new Error(`missing source ${src}`);
    files.set(dst, value);
    files.delete(src);
    replaced.push([src, dst]);
  };

  return { files, dirs, replaced, fsPromises, replaceFile };
}

describe("@gamekits/platform-nsh", () => {
  it("reports accurate capabilities and delegates storage, clipboard, shell, and lifecycle events", async () => {
    const kv = new Map<string, string>();
    let clipboardText = "initial";
    const openedUrls: string[] = [];
    const titles: string[] = [];
    const events: NshPlatformEvent[] = [];

    const platform = createNshPlatform({
      os: "macos",
      appInfo: { id: "org.gamekits.sandbox", name: "Sandbox", version: "0.1.0" },
      dimensions: () => ({ width: 1280, height: 720, scale: 2 }),
      setTitle: (title) => {
        titles.push(title);
      },
      storage: {
        get: (k) => kv.get(k) ?? null,
        set: (k, v) => {
          kv.set(k, v);
        },
        delete: (k) => {
          kv.delete(k);
        },
        keys: () => [...kv.keys()]
      },
      clipboard: {
        readText: async () => clipboardText,
        writeText: async (value) => {
          clipboardText = value;
        }
      },
      openUrl: async (url) => {
        openedUrls.push(url);
        return { opened: true };
      }
    });

    expect(platform.id).toBe("nsh-macos");
    expect(await platform.services.app.name()).toBe("Sandbox");
    expect(await platform.services.app.version()).toBe("0.1.0");
    expect(await platform.services.window.getSize()).toEqual({ width: 1280, height: 720 });
    await platform.services.window.setTitle("Tiny Camp");
    expect(titles).toEqual(["Tiny Camp"]);

    await platform.services.storage.setItem("theme", "dark");
    expect(await platform.services.storage.getItem("theme")).toBe("dark");
    await platform.services.storage.clear();
    expect(await platform.services.storage.getItem("theme")).toBeUndefined();

    await platform.services.clipboard.writeText("copied");
    expect(await platform.services.clipboard.readText()).toBe("copied");
    await platform.services.shell.open("https://example.com");
    expect(openedUrls).toEqual(["https://example.com"]);

    expect((await platform.capabilities.query("fs.read")).available).toBe(false);
    expect((await platform.capabilities.query("clipboard")).available).toBe(true);
    await expect(platform.services.fs.readText("/nope")).rejects.toMatchObject({
      code: "platform.unsupported_capability"
    });

    const unsub = platform.subscribe((event) => events.push(event));
    platform.emitEvent({ type: "resize", size: { width: 960, height: 600, scale: 2 } });
    platform.emitEvent({ type: "suspend", state: "background" });
    expect(platform.lifecycleState()).toBe("background");
    platform.emitEvent({ type: "resume", state: "active" });
    expect(platform.lifecycleState()).toBe("active");
    expect(events).toHaveLength(3);
    unsub();
    platform.dispose();
  });

  it("uses desktop keyboard focus while GTK reports inactive, but never overrides background", () => {
    const platform = createNshPlatform({ os: "linux" });
    const update = createNshWindowObserver(platform);
    const size = { width: 640, height: 480 };
    const focused = { focused: true, visible: true, minimized: false };
    update("inactive", focused, size);
    expect(platform.lifecycleState()).toBe("active");
    expect(platform.windowSnapshot().focused).toBe(true);
    update("inactive", { ...focused, focused: false }, size);
    expect(platform.lifecycleState()).toBe("inactive");
    update("inactive", focused, size);
    expect(platform.lifecycleState()).toBe("active");
    update("background", focused, size);
    expect(platform.lifecycleState()).toBe("background");
    expect(platform.windowSnapshot().focused).toBe(false);
  });

  it("normalizes focus, visibility, size, scale and window disconnect exactly once", async () => {
    const platform = createNshPlatform({
      os: "linux",
      dimensions: () => ({ width: 1, height: 1 })
    });
    const update = createNshWindowObserver(platform);
    const events: NshPlatformEvent[] = [];
    platform.subscribe((event) => events.push(event));
    const size = { width: 800, height: 600, scale: 2 };
    update("active", null, size);
    update("active", null, size);
    expect(events.map((event) => event.type)).toEqual(["window", "ready"]);
    const blurred = { visible: true, focused: false, minimized: false };
    update("active", blurred, size);
    expect(platform.lifecycleState()).toBe("inactive");
    update("inactive", blurred, size);
    update("active", { ...blurred, minimized: true }, size);
    expect(platform.lifecycleState()).toBe("background");
    update("background", { ...blurred, visible: false }, size);
    update("active", null, { ...size, width: 1024 });
    expect(await platform.services.window.getSize()).toEqual({ width: 1024, height: 600 });
    expect(platform.windowSnapshot()).toEqual({
      ...size,
      width: 1024,
      visible: true,
      focused: true,
      minimized: false
    });
    expect(events.filter((event) => event.type === "suspend")).toEqual([
      { type: "suspend", state: "inactive" },
      { type: "suspend", state: "background" }
    ]);
    expect(events.filter((event) => event.type === "resize")).toHaveLength(1);
    expect(events.filter((event) => event.type === "resume")).toHaveLength(1);
    platform.dispose();
    platform.dispose();
    update("active", null, size);
    expect(events.filter((event) => event.type === "disconnect")).toHaveLength(1);
    expect(platform.lifecycleState()).toBe("background");
    expect(platform.windowSnapshot()).toMatchObject({
      width: 1024,
      focused: false,
      visible: false
    });
  });

  it("wires capability-scoped fs + atomic replace into PlatformFileSaveStore and skips corrupt slots", async () => {
    const fake = createFakeNshFs();
    const diagnostics: string[] = [];
    const store = createNshPlatformSaveStore({
      fs: fake.fsPromises,
      replaceFile: fake.replaceFile,
      directory: "/data/saves",
      onDiagnostic: (event) => diagnostics.push(`${event.code}:${event.slotId}`)
    });

    await store.write("slot-a", new Uint8Array([10, 20, 30]), { id: "slot-a", label: "Camp A" });
    expect(fake.replaced.length).toBe(1);
    expect(await store.read("slot-a")).toEqual(new Uint8Array([10, 20, 30]));

    fake.files.set("/data/saves/corrupt.slot", "{broken");
    const listed = await store.list();
    expect(listed).toEqual([{ id: "slot-a", label: "Camp A" }]);
    expect(diagnostics).toEqual(["save.corrupted:corrupt"]);

    const fs = createNshFileSystem({
      fs: fake.fsPromises,
      baseDirs: defaultNshBaseDirs()
    });
    expect(await fs.exists("/data/saves/slot-a.slot")).toBe(true);
    expect(await fs.exists("/data/saves/missing.slot")).toBe(false);
  });
});

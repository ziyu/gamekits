import { createAppHost } from "@gamekits/app-host";
import { createNshPlatform, createNshWindowObserver } from "@gamekits/platform-nsh";
import { expect, it, vi } from "vitest";
import { createSessionDriver, type AppSession } from "../src/app-session";

function gate() {
  return Promise.withResolvers<void>();
}

function setup() {
  const platform = createNshPlatform({ os: "web" });
  const update = createNshWindowObserver(platform);
  const log: string[] = [];
  const frames = new Map<number, (now: number) => void>();
  let next = 0;
  const driver = createSessionDriver(platform, {
    request(frame) {
      frames.set(++next, frame);
      return next;
    },
    cancel(id) {
      frames.delete(id);
    }
  });
  function frame() {
    expect(frames.size).toBe(1);
    const callback = frames.get(next)!;
    frames.delete(next);
    return callback;
  }
  function session(
    id: string,
    handlers: Partial<Record<"boot" | "start" | "dispose", () => void | Promise<void>>> = {}
  ) {
    const host = createAppHost({
      id,
      services: [
        {
          key: { id },
          service: {},
          lifecycle: {
            id,
            boot() {
              log.push(`${id}.boot`);
              return handlers.boot?.();
            },
            start() {
              log.push(`${id}.start`);
              return handlers.start?.();
            },
            tick(_, { delta }) {
              log.push(`${id}.tick ${delta}`);
            },
            stop() {
              log.push(`${id}.stop`);
            },
            dispose() {
              log.push(`${id}.dispose`);
              return handlers.dispose?.();
            }
          }
        }
      ]
    });
    return {
      host,
      release() {
        log.push(`${id}.release`);
      }
    };
  }
  const errors: unknown[] = [];
  function mount(open: () => AppSession | Promise<AppSession>) {
    return driver.mount(
      open,
      ({ host }) => log.push(`${host.id}.ready`),
      ({ host }) => log.push(`${host.id}.draw`),
      (error) => errors.push(error)
    );
  }
  return { platform, update, driver, log, frames, frame, session, mount, errors };
}

const size = { width: 640, height: 480, scale: 1 };

it("keeps one clock across blur and resize, stops in background and resumes without elapsed debt", async () => {
  const { driver, platform, update, session, mount, frame, frames, log } = setup();
  update("background", null, size);
  const app = session("app");
  const unmount = mount(() => app);
  await driver.settled();
  expect(log).toEqual([]);
  update("active", null, size);
  await driver.settled();
  frame()(100);
  update("inactive", null, size);
  update("active", { focused: false, visible: true, minimized: false }, { ...size, width: 900 });
  await driver.settled();
  frame()(116);
  const stale = frame();
  update("background", null, size);
  await driver.settled();
  expect(app.host.snapshot().phase).toBe("stopped");
  expect(log).toEqual([
    "app.boot",
    "app.start",
    "app.ready",
    "app.tick 0",
    "app.draw",
    "app.tick 16",
    "app.draw",
    "app.stop"
  ]);
  update("active", null, size);
  await driver.settled();
  stale(999);
  frame()(5000);
  platform.dispose();
  unmount();
  driver.disconnect();
  await driver.settled();
  expect(log.slice(8)).toEqual([
    "app.start",
    "app.ready",
    "app.tick 0",
    "app.draw",
    "app.stop",
    "app.dispose",
    "app.release"
  ]);
  expect(frames.size).toBe(0);
  expect(app.host.snapshot().phase).toBe("disposed");
});

it("awaits disposal before opening the replacement and rejects obsolete frames and unmounts", async () => {
  const { driver, mount, session, log, frame } = setup();
  const disposing = gate(),
    finish = gate();
  const remove = mount(() =>
    session("a", {
      dispose() {
        disposing.resolve();
        return finish.promise;
      }
    })
  );
  await driver.settled();
  const stale = frame();
  mount(() => {
    log.push("b.open");
    return session("b");
  });
  remove();
  await disposing.promise;
  stale(10);
  expect(log).toEqual(["a.boot", "a.start", "a.ready", "a.stop", "a.dispose"]);
  finish.resolve();
  await driver.settled();
  frame()(12);
  expect(log.slice(5)).toEqual([
    "a.release",
    "b.open",
    "b.boot",
    "b.start",
    "b.ready",
    "b.tick 0",
    "b.draw"
  ]);
  driver.disconnect();
  await driver.settled();
});

it("disposes a late open without booting it or publishing into an unmounted view", async () => {
  const { driver, mount, session, log, frames } = setup();
  const opening = gate(),
    finish = gate();
  const remove = mount(async () => {
    opening.resolve();
    await finish.promise;
    return session("a");
  });
  await opening.promise;
  remove();
  finish.resolve();
  await driver.settled();
  expect(log).toEqual(["a.dispose", "a.release"]);
  expect(frames.size).toBe(0);
});

it("does not start or publish a boot that completes in the background", async () => {
  const { driver, mount, update, session, log, frames } = setup();
  const booting = gate(),
    finish = gate();
  mount(() =>
    session("a", {
      boot() {
        booting.resolve();
        return finish.promise;
      }
    })
  );
  await booting.promise;
  update("background", null, size);
  finish.resolve();
  await driver.settled();
  expect(log).toEqual(["a.boot", "a.stop"]);
  expect(frames.size).toBe(0);
  update("active", null, size);
  await driver.settled();
  expect(log.slice(2)).toEqual(["a.start", "a.ready"]);
  driver.disconnect();
  await driver.settled();
});

it.each(["boot", "start"] as const)(
  "releases all resources once on %s failure and accepts the next scene",
  async (phase) => {
    const { driver, mount, session, log, frames, errors } = setup();
    const app = session("bad", {
      [phase]() {
        throw Error(phase);
      }
    });
    const remove = mount(() => app);
    await driver.settled();
    remove();
    expect(errors).toHaveLength(1);
    expect(app.host.snapshot().phase).toBe("disposed");
    expect(frames.size).toBe(0);
    mount(() => session("good"));
    await driver.settled();
    expect(log.filter((entry) => entry === "bad.release")).toHaveLength(1);
    expect(log.slice(-5)).toEqual([
      "bad.dispose",
      "bad.release",
      "good.boot",
      "good.start",
      "good.ready"
    ]);
    driver.disconnect();
    await driver.settled();
  }
);

it("reports a rejected open, cancels failed frames and releases even when service teardown throws", async () => {
  const { driver, mount, session, log, frames, errors, frame } = setup();
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mount(async () => {
      throw Error("open");
    });
    await driver.settled();
    mount(() => ({
      ...session("a", {
        dispose() {
          throw Error("dispose");
        }
      }),
      beforeTick() {
        throw Error("frame");
      }
    }));
    await driver.settled();
    frame()(0);
    await driver.settled();
    expect(errors).toEqual([Error("open"), Error("frame")]);
    expect(frames.size).toBe(0);
    expect(log.slice(-3)).toEqual(["a.stop", "a.dispose", "a.release"]);
    expect(report).toHaveBeenCalledOnce();
  } finally {
    report.mockRestore();
  }
});

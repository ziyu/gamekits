import type { AppHost } from "@gamekits/app-host";
import type { NshPlatformRuntime } from "@gamekits/platform-nsh";

export type AppSession = {
  host: AppHost;
  beforeTick?(deltaMs: number): void;
  advance?(deltaMs: number, elapsedMs: number): { deltaMs: number; elapsedMs: number } | undefined;
  afterTick?(deltaMs: number): void;
  release?: (() => void | Promise<void>) | undefined;
};

export type SessionObserver = (event: "started" | "disposed", host: AppHost) => void;

type FrameClock = {
  request(frame: (now: number) => void): number;
  cancel(id: number): void;
};

export interface SessionDriver {
  mount<T extends AppSession>(
    open: () => T | Promise<T>,
    ready: (session: T) => void,
    draw: (session: T) => void,
    fail: (error: unknown) => void
  ): () => void;
  disconnect(): void;
  settled(): Promise<void>;
}

export function tickSession(session: AppSession, deltaMs: number, elapsedMs: number) {
  if (session.advance) {
    const step = session.advance(deltaMs, elapsedMs);
    if (!step) return;
    deltaMs = step.deltaMs;
    elapsedMs = step.elapsedMs;
  }
  session.beforeTick?.(deltaMs);
  session.host.tick(deltaMs, elapsedMs);
  session.afterTick?.(deltaMs);
}

export async function disposeSession(session: AppSession) {
  try {
    await session.host.stop();
  } finally {
    try {
      await session.host.dispose();
    } finally {
      await session.release?.();
    }
  }
}

/** One serial handoff and one presentation clock per window. AppHost owns service phases. */
export function createSessionDriver(
  platform: NshPlatformRuntime,
  clock: FrameClock,
  observe?: SessionObserver
): SessionDriver {
  type Mount = {
    open(): AppSession | Promise<AppSession>;
    ready(session: AppSession): void;
    draw(session: AppSession): void;
    fail(error: unknown): void;
  };
  let selected: Mount | undefined;
  let owner: Mount | undefined;
  let session: AppSession | undefined;
  let queue = Promise.resolve();
  let frame: number | undefined;
  let generation = 0;
  let disconnected = false;
  let visible = platform.lifecycleState() !== "background";

  function cancelFrame() {
    generation++;
    if (frame !== undefined) clock.cancel(frame);
    frame = undefined;
  }

  async function close() {
    const previous = session;
    session = undefined;
    owner = undefined;
    if (!previous) return;
    try {
      await disposeSession(previous);
    } catch (error) {
      console.error("NSH session teardown failed", previous.host.id, String(error));
    } finally {
      observe?.("disposed", previous.host);
    }
  }

  function fail(mount: Mount, error: unknown) {
    if (selected === mount) {
      selected = undefined;
      cancelFrame();
      mount.fail(error);
    }
  }

  function pump(mount: Mount, running: AppSession, token: number) {
    let previous: number | undefined;
    const run = (now: number) => {
      if (generation !== token) return;
      frame = undefined;
      try {
        const delta = previous === undefined ? 0 : Math.max(0, Math.min(now - previous, 64));
        previous = now;
        tickSession(running, delta, now);
        if (generation === token) mount.draw(running);
        if (generation === token) frame = clock.request(run);
      } catch (error) {
        fail(mount, error);
        schedule();
      }
    };
    frame = clock.request(run);
  }

  function schedule() {
    cancelFrame();
    const token = generation;
    const mount = selected;
    const foreground = visible;
    queue = queue.then(async () => {
      if (owner !== selected) await close();
      if (!mount || mount !== selected) return;
      try {
        if (!foreground) {
          await session?.host.stop();
          return;
        }
        if (generation !== token) return;
        if (!session) {
          session = await mount.open();
          owner = mount;
          if (generation !== token) {
            await close();
            return;
          }
          await session.host.boot();
        }
        if (generation !== token) return;
        await session.host.start();
        if (generation !== token) return;
        observe?.("started", session.host);
        mount.ready(session);
        if (generation === token) pump(mount, session, token);
      } catch (error) {
        fail(mount, error);
        await close();
      }
    });
  }

  function disconnect() {
    if (disconnected) return;
    disconnected = true;
    unsubscribe();
    selected = undefined;
    schedule();
  }

  const unsubscribe = platform.subscribe((event) => {
    if (event.type === "disconnect") return disconnect();
    const next = platform.lifecycleState() !== "background";
    if (next === visible) return;
    visible = next;
    schedule();
  });

  return {
    mount<T extends AppSession>(
      open: () => T | Promise<T>,
      ready: (session: T) => void,
      draw: (session: T) => void,
      fail: (error: unknown) => void
    ) {
      if (disconnected) throw new Error("NSH window is disconnected");
      const mount: Mount = { open, ready, draw, fail };
      selected = mount;
      schedule();
      return () => {
        if (selected !== mount) return;
        selected = undefined;
        schedule();
      };
    },
    disconnect,
    settled: () => queue
  };
}

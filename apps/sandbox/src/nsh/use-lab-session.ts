import { cleanup, signal } from "nsh";

export type LabLifecycle = (event: "boot" | "start" | "stop" | "dispose") => void;

type LabSession = {
  tick(delta: number, now: number): void;
  dispose(): Promise<void>;
};

export function useLabSession<TSession extends LabSession>(
  open: () => Promise<TSession>,
  draw: (session: TSession) => void,
  onLifecycle: LabLifecycle
) {
  const error = signal("");
  const ready = signal(false);
  let session: TSession | undefined;
  let animation: number | undefined;
  let closed = false;
  let previous: number | undefined;

  const frame = (now: number) => {
    if (closed || !session) return;
    session.tick(previous === undefined ? 0 : Math.max(0, Math.min(now - previous, 64)), now);
    previous = now;
    draw(session);
    animation = requestAnimationFrame(frame);
  };
  const close = async (instance: TSession) => {
    onLifecycle("stop");
    try {
      await instance.dispose();
    } finally {
      onLifecycle("dispose");
    }
  };
  const fail = (cause: unknown) =>
    error.set(cause instanceof Error ? cause.message : String(cause));
  onLifecycle("boot");
  void open()
    .then(
      (instance) => {
        onLifecycle("start");
        if (closed) return close(instance);
        session = instance;
        ready.set(true);
        animation = requestAnimationFrame(frame);
      },
      (cause: unknown) => {
        onLifecycle("dispose");
        fail(cause);
      }
    )
    .catch(fail);
  cleanup(() => {
    closed = true;
    if (animation !== undefined) cancelAnimationFrame(animation);
    if (session) void close(session).catch(fail);
  });

  return { error, ready, current: () => session };
}

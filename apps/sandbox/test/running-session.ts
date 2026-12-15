import {
  disposeSession,
  tickSession,
  type AppSession,
  type SessionObserver
} from "@gamekits/nsh-ui/session";

/** Replay runs in fixed steps without a window or an animation clock. */
export async function startSession<T extends AppSession>(session: T, observe?: SessionObserver) {
  try {
    await session.host.boot();
    await session.host.start();
    observe?.("started", session.host);
  } catch (error) {
    await disposeSession(session);
    throw error;
  }
  return Object.assign(session, {
    tick(delta: number, now = 0) {
      tickSession(session, delta, now);
    },
    async dispose() {
      await disposeSession(session);
      observe?.("disposed", session.host);
    }
  });
}

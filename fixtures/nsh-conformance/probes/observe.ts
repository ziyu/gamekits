import type { PhysicsBackendAdapter, PhysicsScene } from "@gamekits/physics-core";
import type { BridgeTiming } from "../../../packages/physics-rapier-native/src";

/** The scene modules don't use the concrete native() escape hatch. Hide it and observe
 * the real adapter. Do not substitute a memory backend or implement a query in the test. */
export function observed(backend: PhysicsBackendAdapter, native: boolean) {
  const queryCounts: Record<string, number> = {},
    steps: number[] = [],
    calls: number[] = [],
    nativeMs: number[] = [];
  let opened = 0,
    closed = 0,
    allCalls = 0;
  const adapter: PhysicsBackendAdapter<never> = {
    ...backend,
    createScene(config) {
      const s = backend.createScene(config),
        { native: escape, ...rest } = s;
      opened++;
      let disposed = false;
      // Both factories are injected by the already-selected profile; the Web escape is never called here.
      const diagnostic = native ? escape?.() : undefined;
      const stats =
        diagnostic && typeof diagnostic === "object" && "lastStep" in diagnostic
          ? (diagnostic.lastStep as BridgeTiming)
          : undefined;
      if (native && !stats) throw Error("Missing native bridge diagnostics");
      const out: PhysicsScene<never> = {
        ...rest,
        query(q) {
          queryCounts[q.type] = (queryCounts[q.type] ?? 0) + 1;
          return s.query(q);
        },
        step(dt, o) {
          const before = stats?.calls ?? 0,
            start = performance.now(),
            r = s.step(dt, o);
          steps.push(performance.now() - start);
          if (stats) {
            calls.push(stats.calls - before);
            nativeMs.push(stats.callMs);
          }
          return r;
        },
        dispose() {
          s.dispose();
          if (!disposed) {
            disposed = true;
            closed++;
            allCalls += stats?.calls ?? 0;
          }
        }
      };
      return out;
    }
  };
  const percentile = (a: number[]) => {
    const b = a.slice(32).sort((x, y) => x - y);
    return {
      n: b.length,
      p50: b[Math.ceil(b.length * 0.5) - 1] ?? null,
      p95: b[Math.ceil(b.length * 0.95) - 1] ?? null
    };
  };
  return {
    adapter,
    report() {
      return {
        opened,
        closed,
        queries: queryCounts,
        steps: percentile(steps),
        call: percentile(nativeMs),
        allNativeCalls: native ? allCalls : null,
        stepNativeCalls: native ? calls.reduce((a, b) => a + b, 0) : null,
        maxCalls: native ? calls.reduce((a, b) => Math.max(a, b), 0) : null
      };
    }
  };
}

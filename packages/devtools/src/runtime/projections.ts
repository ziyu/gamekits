import type {
  DevToolsDataSourceKind,
  DevToolsPanelDefinition,
  DevToolsProfilerSummary,
  DevToolsSnapshot,
  DevToolsSourceSnapshot,
  DevToolsTraceEntry
} from "./types";

export type DevToolsPanelProjection = {
  panel: DevToolsPanelDefinition;
  sourceKinds: Set<DevToolsDataSourceKind>;
  sources: DevToolsSourceSnapshot[];
  traces: DevToolsTraceEntry[];
  diagnostics: DevToolsSnapshot["diagnostics"];
};

export type DevToolsPerformanceProjection = {
  latestFrame: DevToolsSnapshot["profilerFrames"][number] | undefined;
  lifecycleSpans: DevToolsProfilerSummary[];
  lifecycleWarnings: DevToolsProfilerSummary[];
  liveHotSpots: DevToolsProfilerSummary[];
  liveSpans: DevToolsProfilerSummary[];
  liveWarnings: DevToolsProfilerSummary[];
  maxFrameTime: number;
  overBudgetSpans: DevToolsProfilerSummary[];
};

export function createDevToolsPanelProjection(
  snapshot: DevToolsSnapshot,
  panel: DevToolsPanelDefinition
): DevToolsPanelProjection {
  const sourceKinds = new Set(
    panel.sourceKinds ?? snapshot.dataSources.map((source) => source.kind)
  );
  const sources = (snapshot.sourceSnapshots ?? []).filter((source) => sourceKinds.has(source.kind));
  const sourceIds = new Set(sources.map((source) => source.id));
  const traces = snapshot.traces.filter(
    (trace) =>
      sourceKinds.has(trace.kind as DevToolsDataSourceKind) ||
      sourceIds.has(trace.source) ||
      trace.source.startsWith("devtools")
  );
  const diagnostics = snapshot.diagnostics.filter(
    (diagnostic) =>
      diagnostic.dataSourceId === undefined ||
      sourceIds.has(diagnostic.dataSourceId) ||
      sourceKinds.has(diagnostic.source as DevToolsDataSourceKind)
  );
  return { panel, sourceKinds, sources, traces, diagnostics };
}

export function createDevToolsPerformanceProjection(
  snapshot: DevToolsSnapshot
): DevToolsPerformanceProjection {
  const latestFrame = snapshot.profilerFrames.at(-1);
  const overBudgetSpans = snapshot.profiler.filter((sample) => sample.overBudget);
  const lifecycleSpans = snapshot.profiler
    .filter(isDevToolsLifecycleSpan)
    .sort((left, right) => lifecycleOrder(left.name) - lifecycleOrder(right.name));
  const liveSpans = snapshot.profiler.filter((sample) => !isDevToolsLifecycleSpan(sample));
  const liveHotSpots = [...liveSpans].sort(
    (left, right) => right.p95DurationMs - left.p95DurationMs
  );
  const lifecycleWarnings = overBudgetSpans.filter(isDevToolsLifecycleSpan);
  const liveWarnings = overBudgetSpans.filter((sample) => !isDevToolsLifecycleSpan(sample));
  const maxFrameTime = Math.max(20, ...snapshot.profilerFrames.map((frame) => frame.deltaMs));

  return {
    latestFrame,
    lifecycleSpans,
    lifecycleWarnings,
    liveHotSpots,
    liveSpans,
    liveWarnings,
    maxFrameTime,
    overBudgetSpans
  };
}

export function isDevToolsLifecycleSpan(sample: DevToolsProfilerSummary): boolean {
  return /\.(boot|start|stop|dispose)$/.test(sample.name);
}

export function readDevToolsLifecycleStage(name: string): string {
  return name.split(".").at(-1) ?? name;
}

function lifecycleOrder(name: string): number {
  const stage = readDevToolsLifecycleStage(name);
  if (stage === "boot") return 0;
  if (stage === "start") return 1;
  if (stage === "stop") return 2;
  if (stage === "dispose") return 3;
  return 4;
}

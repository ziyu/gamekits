# ADR 0072 — Recast AOT in NSH desktop applications

Status: Accepted

Linux field projection is refined by [ADR 0074](0074-native-nsh-detour-field-projection.md).

## Context

The Navigation Lab’s Blackglass Basin uses Recast/Detour for its triangle bake, projection, paths, area filters and polygon route fields. NSH native hosts execute JavaScript in QuickJS-NG without WebAssembly. NSH Web and the Vite application can run the Recast WASM release directly.

## Decision

An NSH application that includes Recast enables `recastAot` in its build manifest. Native staging translates the locked Recast WASM binary to JavaScript with Binaryen `wasm2js` 133. The stage alias binds the result through the original Emscripten `instantiateWasm` hook. The build records the translator version and the input and generated kernel SHA-256 digests. Browser builds resolve the package’s normal WASM entry.

The `@gamekits/navigation-recast` adapter owns both kernel variants’ bake, queries and resources. GameKits Navigation Core owns request queues, retention, cache and scheduling. Scene data, dynamic area and portal definitions, query policy and controls stay in TypeScript and use the same adapter. The native bundle carries the generated JavaScript with no runtime installation step.

## Consequences

- Native NSH builders need Binaryen 133 in `PATH` or `BINARYEN_WASM2JS` pointed at its executable. An npm package consumer’s default Recast entry and the Web release workflow have no new tool requirement.
- The output uses a JavaScript interpreter on native NSH. Cold baking and live route-field sampling require independent performance measurements. Test tolerances should distinguish exact discrete decisions and route costs from small floating-point differences in derived JavaScript geometry.
- Static workload authors can use the adapter’s existing prebuilt artifact and avoid runtime baking. If runtime performance requires a native kernel, the change belongs at the adapter and host integration boundary and must preserve the same Navigation Core contract and scene input replay.

References [Navigation module](../modules/navigation.md) and [Recast backend](0039-recast-navmesh-backend-and-authored-graph-boundary.md).

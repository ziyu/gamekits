# ADR 0074 — Native Detour field projection in NSH

Status: Accepted

## Context

A shared polygon route field uses a Detour nearest-polygon projection for every agent position. NSH Linux uses QuickJS-NG, where the AOT kernel from [ADR 0072](0072-recast-aot-for-nsh.md) makes that query too expensive to sample for a crowd each tick. The projection uses the same immutable mesh and traversal flags for a batch of points on one field.

## Decision

Navigation Core exposes ordered `sampleRouteBatch` through the runtime and handle. It retains the public route and revision checks, manages one route touch per batch, and uses the scalar sampler for backends without the optional batch port. Path and field results use the same public sample contracts.

The NSH Linux build can opt into `recastDetour` and link the Detour source pinned by the matching `recast-navigation-js` WASM release. The Recast adapter uses its existing MSET artifact and current include flags for both kernels. The native plugin makes one projection call per field batch using a fixed-width packet. The adapter continues to own the field tree, traversal, costs, and filtering state. Navigation Core continues to own requests, revision and retention. The native class owns its imported mesh and query until adapter disposal. An import failure aborts backend creation with a Navigation error.

The scope is field projection. Linux retains the pinned AOT kernel for baking, topology and point paths. Web continues to use the published WASM release. The shared Sandbox uses the same batch API and movement logic on both targets.

## Consequences

- Linux builders enabling the feature need a C++17 compiler and the digest-checked Detour archive. The build manifest records the upstream commit, artifact digest and compiler flags.
- The native kernel uses 32-bit Detour references and the upstream float geometry operations with contraction disabled. Changing the WASM release requires verifying its source pin and repeating the serialized artifact and projection comparison.
- Both kernel objects have session lifetime. Projected references and packet storage stay private to the adapter, and the public result remains owned by the caller.

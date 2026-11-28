# ADR 0060: Composable Runtime Foundations

Status: Proposed on 2026-11-29.

## Context

A game and its authoring tools need to share more than type declarations. Content
must cross an explicit validation boundary, simulation time must survive a save,
and renderer adapters must execute the capabilities they advertise. Otherwise an
application ends up maintaining its own data lifecycle, simulation loop, camera
math, and animation player alongside the framework.

The existing package boundaries are appropriate. The missing behavior belongs in
the corresponding core or driver, without introducing game-specific domain types.

## Decision

### Content publication

`@gamekits/data` publishes a candidate registry in one synchronous commit. Batch
registration, replacement, and removal validate the final document set, reference
graph, indexes, and pack dependencies before advancing the revision. Failed
validation leaves all committed read models unchanged. Callback reentry cannot
mutate the registry during validation.

Pack `version` identifies a published data pack. Entry/type `schemaVersion`
identifies its data shape. Registered one-version migration steps only run with
explicit migration opt-in. Pack dependency versions are exact strings, not semver
ranges. Dependencies constrain availability, rather than imposing an execution
order; mutually referencing packs can be registered together.

Committed definitions are isolated and recursively frozen. Editors work on
`exportPack()` or `snapshot()` copies and submit a transaction. Plain objects,
arrays, and scalar payloads form the data boundary. Memory-asset `Uint8Array`
values are the explicit binary exception: committed byte properties return
independent real byte arrays on access, including to validation/index hooks.
Other native objects and executable payloads are rejected. Nonempty `patches`
are rejected until an actual patch protocol exists.

The standard AppHost data service submits its content packs in one transaction,
so failure does not leave a partially booted content set. Type registration
remains separate from this content transaction.

This commit boundary covers definitions only. It does not migrate live entities,
compiled TCA/AI graphs, assets, or active effects. Applications that require an
atomic running-session update must build and validate a candidate session, then
switch ownership at their own session boundary.

### Simulation time

`Clock` owns variable or explicitly configured fixed simulation time. GameRuntime
executes systems once per committed step and introduces no scheduler or private
timer. All deltas use milliseconds. A work budget limits steps in one host call;
unconsumed time remains in the accumulator. It is never silently dropped.

Pause, time scale, and stopped single stepping are explicit. A fixed snapshot
contains step size, accumulator, and time scale in addition to elapsed time and
tick count. Save codecs validate this state before writing it. The application
restores the complete clock and its domain contributors before resuming.

A system error stops advancement. Effects already performed by that step are not
rolled back or replayed automatically. Profiler failures are observer failures
and cannot interrupt or duplicate gameplay execution.

### Spatial cameras

`@gamekits/camera-core` owns a separate, validated `CameraState3D` and controller.
Projection is an explicit perspective/orthographic union; the view is represented
by position, target, and up. Projection, rays, and ray-plane intersection remain
renderer independent. A screen coordinate alone does not determine a 3D point.

The Three driver applies this state to a native camera. Its `camera3D` adapter
shares the renderer's presentation scheduler. An injected runtime must explicitly
support native camera replacement to switch projection. The existing 2D API and
default pixel-space camera remain available.

AppHost's standard 3D camera module only binds normalized input, entity resolution,
and state sync. It does not create another camera controller or render loop.

### Three presentation

The Three driver implements Animator's existing playback contract using real
`AnimationMixer` actions. Core frames provide absolute sample times and layer
weights. Explicit `animation.play` commands can be advanced by host milliseconds;
they cannot also own a target currently controlled by Animator. No hidden animation
clock is introduced.

Playback adapters can request `framePolicy: "continuous"` when native sampling
requires a frame on every core update. Three opts in; adapters that omit the
option retain change-driven delivery. Core still advances state and emits markers
once, so continuous presentation does not create a second gameplay time source.

Immediate presentation remains the default. Synchronous batches and explicit
manual `flush()` let the host submit a coherent frame. Native escape hatches and
lifecycle resize/render operations remain explicit driver responsibilities.

Model instances use skeleton-aware cloning. Nodes have deterministic paths, and
ambiguous named paths fail explicitly. Animation bindings and instance-owned
resources are released when their render object is removed.

## Compatibility and consequences

- Existing variable-step callers and the 2D camera API keep their default behavior
  and snapshot shapes. Unversioned entry/document schema shapes remain unchanged;
  `DataSnapshot` adds the required `revision` field.
- Applications that mutate `getValue()` results must use editable exports and
  transactions. This is an intentional tightening of the data read contract.
- Pack versions are now checked at runtime, as already required by `DataPack`.
  Missing versions and previously ignored nonempty patch lists fail explicitly.
- A missing animation clip produces an error rather than a successful no-op.
- A fixed clock is a scheduling guarantee, not proof of cross-platform floating
  point determinism, deterministic physics, or a complete replay recorder.
- Large backlogs stay observable. Hosts must choose a suitable work budget and
  decide their application-specific background/offline catch-up policy.
- Framework adoption does not move game rules, content schemas, or editor UX into
  GameKits. Those remain in the game's domain layer.

## References

- [Core-first ownership](0026-core-first-domain-semantic-ownership.md)
- [Data](../modules/data.md)
- [Core Runtime](../modules/core-runtime.md)
- [Camera](../modules/camera.md)
- [Driver](../modules/driver.md)
- [Adoption execution record](../implementation/lingshan-framework-adoption.md)

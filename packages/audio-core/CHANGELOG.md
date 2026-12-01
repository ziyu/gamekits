# @gamekits/audio-core

## 0.1.0-alpha.12

### Minor Changes

- 51bb169: Add renderer-independent distance and stereo mixing for point, spherical and continuous polyline audio emitters. Use the same source extent for SFX culling and Phaser playback, with continuous far-distance attenuation and listener-oriented stereo. Add a reusable native Web Audio backend for GameAudio with prepared AudioBuffer assets and authored objects, bounded voices, smooth mixing, pause, seek and disposal.

## 0.1.0-alpha.11

### Patch Changes

- @gamekits/core@0.1.0-alpha.11
- @gamekits/asset@0.1.0-alpha.11

## 0.1.0-alpha.10

### Patch Changes

- Updated dependencies [3aa7266]
  - @gamekits/core@0.1.0-alpha.10
  - @gamekits/asset@0.1.0-alpha.10

## 0.1.0-alpha.9

### Patch Changes

- Updated dependencies [e181325]
  - @gamekits/core@0.1.0-alpha.9
  - @gamekits/asset@0.1.0-alpha.9

## 0.1.0-alpha.8

### Patch Changes

- Updated dependencies [0326356]
  - @gamekits/asset@0.1.0-alpha.8
  - @gamekits/core@0.1.0-alpha.8

## 0.1.0-alpha.7

### Patch Changes

- Updated dependencies [398165e]
  - @gamekits/asset@0.1.0-alpha.7
  - @gamekits/core@0.1.0-alpha.7

## 0.1.0-alpha.6

### Minor Changes

- c6fdda9: Add a backend-neutral `GameAudio` facade with separate Music, SFX, Dialogue, Mix, and Spatial
  control surfaces. Support music state and transitions, layered and weighted SFX variations,
  backend-authored objects, dialogue queue and interrupt policy, controllable playback handles,
  scheduled playback, lifecycle and marker events, typed global/instance parameters, stable
  listeners and batch emitters, hierarchical buses, volume ramps, stackable mix snapshots, named
  global/owner/emitter concurrency policies, retrigger windows, multiplayer deduplication, browser
  unlock state, bounded diagnostics, and distinct logical-instance/native-playback snapshots.

  Add an isolated backend contract subpath, memory and null backends, and a reusable conformance
  suite that verifies the same playback-control, spatial, mix, lifecycle, ownership, and dispose
  contracts used by production backends.

### Patch Changes

- Updated dependencies [c6fdda9]
  - @gamekits/asset@0.1.0-alpha.6
  - @gamekits/core@0.1.0-alpha.6

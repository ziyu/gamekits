# ADR 0073 — One NSH entry for Sandbox

Status: Accepted

## Context

Sandbox verifies the same gameplay, content, commands and state in the browser and in desktop packages. Keeping a Vite React scene host alongside the NSH scene host made layout and focus behavior diverge and required two migrations for each scene. The original browser build is still needed as a parity reference.

## Decision

`apps/sandbox/nsh.app.json` selects `src/nsh/App.tsx` for Web and Native. `src/nsh/SandboxShell.tsx` switches keyed mounts from `src/nsh/scene-registry.tsx`. Each entry binds the scene catalog to a view in `src/scenes/<id>/`, its session and the corresponding DevTools commands. Tiny Camp owns its gameplay modules in `src/scenes/tiny-camp/game/`. Host tests, probes, comparison scripts and their domain entry live under `apps/sandbox/test/`. The Web launch profile reads `?scene=` from the containing page, and the native app starts with Tiny Camp. `scripts/nsh/build.mjs` stages the domain bundle, pins the NSH toolchain, and selects target implementations for rendering, physics, storage, text export and audio. App-specific compilation remains TypeScript and TSX. Reusable native components are linked through `native/gamekits-nsh`.

The normal `dev:sandbox` starts NSH Web on loopback at port 5173. The Sandbox build publishes the NSH static site at `apps/sandbox/dist`. The NSH package operation also produces native platform packages. Staging resolves generated PCM and authored AI textures, and packaging copies the runtime and content into the output. Web development watches the domain bundle and TSX dependencies. Edits to application manifests or staged asset sources are applied by restarting the development command.

Any directory with `nsh.app.json` can use `corepack pnpm nsh <dev|build|package|test> --app <name|directory> --target <web|linux|macos>`. `corepack pnpm dev` accepts the same flags. A manifest with `window` exports a default TSX component. The host mounts it and reads live OS and window metrics from NSH. `runtime` selects the viewport, physics dimensions, navigation, storage namespace and text export. NSH capabilities grant window, audio and clipboard access. Native filesystem grants are limited to the declared namespace. Each target writes its own SDK declarations, `types.json`, `graph.json` and `build-manifest.json` under `.nsh-cache/apps/<target>/<name>/`. Tests use `.nsh-cache/tests/` and can select a separate domain entry and probe pages. Use `corepack …

The original browser app is built for comparison from `451c53657cbd2ecb9cef4d27c4a4179fee2e153a` through `apps/sandbox/test/baseline-sandbox.mjs`. Other apps continue to consume the existing public React UI, DevTools UI, Web platform, Phaser and Three packages. Sandbox retains its shared domain, camera comparison tests and third-party adapter contracts where they have consumers.

On the same origin, Tiny Camp loads the original Web slot through the existing browser storage adapter when the NSH slot is absent. The original slot keeps its `sandbox` game identity. New saves use the NSH profile store and take precedence on subsequent loads.

The application owns scenario-specific probes. Run `node scripts/nsh/probe.mjs apps/sandbox/test/blackglass.ts web` to package the browser probe or select `native` to execute the native probe. The host suite imports the same implementation through `test/test-domain.ts`. See [ADR 0069](0069-native-rapier-scenes.md) for cross-target replay commands.

## Consequences

- A production Sandbox change is exercised through the same TSX controls on both targets.
- The Web build requires the pinned NSH SDK. A cold build obtains the digest-checked release through the bootstrap script. Amazon Linux 2023 requires the local SDK loader setup documented in the AWS validation record.
- Resource import, window and input delivery, physical audio, render submission and save/clipboard capability remain profile responsibilities. The WGPU Web and desktop rendering paths have independent presentation gates.
- Standard DevTools sections use the App Host panel definitions and the DevTools snapshot and command APIs. NSH provides scope, dock controls, drill-down and clipboard interaction over those models.

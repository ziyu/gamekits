# ADR 0073 — One NSH entry for Sandbox

Status: Accepted

## Context

Sandbox verifies the same gameplay, content, commands and state in the browser and in desktop packages. Keeping a Vite React scene host alongside the NSH scene host made layout and focus behavior diverge and required two migrations for each scene. The original browser build is still needed as a parity reference.

## Decision

`apps/sandbox/nsh.app.json` selects `src/app/AppShell.tsx` for Web and Native. The builder generates a separate `App.tsx` in the target staging directory and owns the NSH mount and window. The shell switches keyed mounts from `src/app/scene-registry.tsx` using `src/scenes/catalog.ts`. Each entry binds the scene catalog to a view in `src/scenes/<id>/`, its session and the corresponding DevTools commands. Tiny Camp owns its gameplay in `src/scenes/tiny-camp/game/`. The Web launch profile reads `?scene=` from the containing page. Native starts with Tiny Camp. Application code stays in TypeScript and TSX. Reusable native components are linked through `native/gamekits-nsh`.

### Target assembly and shared views

The builder resolves the target profile, SDK declarations and native plugins for the capabilities declared in the manifest. The generated entry owns the window. The profile provides the platform and selected implementations. Each application keeps its own view composition, commands, styling and content. Window observation and session handoff follow [ADR 0075](0075-nsh-session-lifecycle.md).

For applications with a separate domain bundle, `domain` selects the production source for `@app/domain`. Sandbox uses `src/app/controller.ts`. The build handles Koota isolation, dynamic solver loading and native Recast substitution. Only `test` selects `testDomainEntry`, `testEntry` and `probeEntries`. `test/test-domain.ts` adds replay and observation exports to the same bundle so probes see the live world registry. Test and probe inputs must stay out of production domain, UI and Web host graphs.

The generated `@app/profile` module provides a typed `AppProfile.adapters` registry. Scene factories consume the selected capabilities in their own App Host profiles and service bindings. The window root injects a `PlatformRuntime` and launch parameters. Only the framework subscribes to window changes. Audio output and storage are independent. The target composes the file save store from platform filesystem operations and binds the viewport transport to `WgpuNativeHostBridge`. This moves the NSH integration described in ADRs 0070 and 0071 out of the reusable platform and driver packages.

The private `@gamekits/ui-kit` contract lists the available TSX bindings and defines session, viewport and overlay props. The builder emits target bindings and matching type paths. `runtime.sessions` selects the window context and controls. `runtime.devtools` selects the overlay and requires clipboard permission and sessions. A plain window can use the elements alone. Separating these bindings from the domain factories keeps host dependencies out of shared view types.

Web and Native share one NSH compiler and view model. The compiler supplies the control flow for `Each` and `If`. Running both targets verifies this shared entry. Portability to another UI host requires separate evidence for component, input and compiler semantics. See [ADR 0076](0076-window-ui-extension-boundaries.md).

The normal `dev:sandbox` starts NSH Web on loopback at port 5173. The Sandbox build publishes the NSH static site at `apps/sandbox/dist`. The NSH package operation also produces native platform packages. Staging resolves generated PCM and authored AI textures, and packaging copies the runtime and content into the output. Web development watches the domain bundle and TSX dependencies. Edits to application manifests or staged asset sources are applied by restarting the development command.

Any directory with `nsh.app.json` can use `corepack pnpm nsh <dev|build|package|test> --app <name|directory> --target <web|linux|macos>`. `corepack pnpm dev` accepts the same flags. A manifest with `window` exports a default TSX component. The host mounts it and reads live OS and window metrics from NSH. `runtime` selects window sessions, DevTools, viewport, physics dimensions, navigation, storage namespace and text export. NSH capabilities grant window, audio and clipboard access. Native filesystem grants are limited to the declared namespace. Each target writes its own SDK declarations, `types.json`, `graph.json` and `build-manifest.json` under `.nsh-cache/apps/<target>/<name>/`. Tests use `.nsh-cache/tests/` and can select a separate domain entry and probe pages.

The original browser app is built for comparison from `451c53657cbd2ecb9cef4d27c4a4179fee2e153a` through `apps/sandbox/test/baseline-sandbox.mjs`. Other apps continue to consume the existing public React UI, DevTools UI, Web platform, Phaser and Three packages. Sandbox retains its shared domain, camera comparison tests and third-party adapter contracts where they have consumers.

On the same origin, Tiny Camp loads the original Web slot through the existing browser storage adapter when the NSH slot is absent. The original slot keeps its `sandbox` game identity. New saves use the NSH profile store and take precedence on subsequent loads.

The application owns scenario-specific probes. Run `node scripts/nsh/probe.mjs apps/sandbox/test/blackglass.ts web` to package the browser probe or select `native` to execute the native probe. The host suite imports the same implementation through `test/test-domain.ts`. See [ADR 0069](0069-native-rapier-scenes.md) for cross-target replay commands.

## Consequences

- A production Sandbox change is exercised through the same TSX controls on both targets.
- The Web build requires the pinned NSH SDK. A cold build obtains the digest-checked release through the bootstrap script. Amazon Linux 2023 requires the local SDK loader setup documented in the AWS validation record.
- Resource import, window and input delivery, physical audio, render submission and save/clipboard capability remain profile responsibilities. The WGPU Web and desktop rendering paths have independent presentation gates.
- Standard DevTools sections use the App Host panel definitions and the DevTools snapshot and command APIs. NSH provides scope, dock controls, drill-down and clipboard interaction over those models.

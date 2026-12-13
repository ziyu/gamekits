# W0 框架基座验收报告（NSH + wgpu 跨平台迁移）

- 状态：Passed（W0 门禁已过，对应提交 `0514ff0a2d366f5ab5d32cea32affd3505451515`，基于 `c11f476b76` / main `451c53657cbd2ecb9cef4d27c4a4179fee2e153a`）
- 日期：2026-12-12
- 架构决策：[ADR 0070：NSH + wgpu 跨平台框架基础层（W0）](../adr/0070-nsh-wgpu-framework-foundation.md)
- 说明：W0 落地时未发送 `worker_done` 书面报告，本文件补齐 W0 交付清单、依赖图、检查结果与未测项。

## 1. 新增与改造包清单

| 包 / 路径 | 类型 | 职责与核心改动 |
| --- | --- | --- |
| `packages/platform-nsh` (`@gamekits/platform-nsh`, private) | 新增 | 实现 `@gamekits/platform-core` 的 `PlatformRuntime`、`PlatformFileSystem`（含原子 `replaceFile`）、`PlatformPath`、`PlatformStorage`、`PlatformWindow`、`PlatformClipboard`、`PlatformShell`、`PlatformCapabilityRegistry` 与 `createNshPlatformSaveStore`。 |
| `packages/save` (`@gamekits/save`) | 改造 | 修复 `PlatformFileSaveStore.list()` 遇损坏 `.slot`/遗留 `.json` 抛错问题：改为通过可选 `onDiagnostic` 回调跳过，与 `IndexedDbSaveStore.list()` 一致；`read(corruptedId)` 仍显式失败。 |
| `packages/nsh-ui` (`@gamekits/nsh-ui`, `@gamekits/nsh-ui/input`) | 改造/升级 | 从 fixture 升级为正式框架包：覆盖 Sandbox 所需主题与控件（`Stack`、`Panel`、`Button`、`Badge`、`Metric`、`TextField`（支持中文 IME）、`Checkbox`、`Slider`、`Collapsible`、`ScrollList`、`Tabs`、`Modal`、`DockPanel`）；强化 `GameViewport`（ADR 0068 隔离，桌面非激活态生命周期兼容、失焦清键）；新增 `createNshInputSource`（`InputSourceAdapter`）与 `projectViewportPoint`（letterbox 坐标映射，不重复乘 DPR）。 |
| `packages/driver-wgpu` (`@gamekits/driver-wgpu`) | 改造 | 新增 2D `DrawList` 命令提交、4-bone 蒙皮 `poseSlot` + `submitAnimationPoses`、光照 `setLighting`、纹理加载/卸载、十六进制颜色字符串解析以及 `createNshWgpuHostBridge`。 |
| `native/viewport-wgpu` | 改造 | 升级至 `wgpu 29`（零 NSH/winit/egui 依赖）：实现 3D Cook-Torrance PBR、4-bone GPU 蒙皮、glTF/GLB 加载与动画求值、纯 wgpu 批处理 2D DrawList（Rect/Circle/Line/Polygon 耳切/Arc/ProgressBar/Bitmap Text/Sprite + PNG/JPEG/SVG/RGBA 纹理）、自动 sRGB/预乘 alpha 适配。 |
| `native/gamekits-nsh` | 改造 | 新增 `ViewportHost`（`#[module]`）与 `"gamekits.wgpu"` `GpuRenderer`，热路径直接传二进制 `Uint8Array`；保留 `"gamekits.viewport"` 与 `Frames` 确保 F1–F4 不回归。 |
| `packages/devtools` (`@gamekits/devtools`) | 改造 | 导出纯无 React/DOM/CSS 的投影函数（`createDevToolsPanelProjection`、`createDevToolsPerformanceProjection`、`formatDevToolsPerformanceSummary` 等）。 |
| `packages/devtools-ui` (`@gamekits/devtools-ui/nsh`) | 改造 | 新增 `./nsh` 出口（独立 `tsconfig.nsh.json`，排除在 React `tsconfig.json` 之外），提供 7 面板可停靠 NSH DevTools 骨架（Launcher、Pin Dock、面板切换）。 |
| `scripts/nsh/{build.mjs,type-config.mjs,baseline-sandbox.mjs}` 与 `scripts/nsh/profiles/{wgpu.web.ts,wgpu.native.ts,web-wgpu-renderer.js,web-host.js,slot-store.native.ts}` | 改造/新增 | 支持工作区 `nsh.app.json` 清单与禁用依赖强检；Web 宿主经 `esbuild` 打包 `web-wgpu-renderer.js`（Worker 侧 `host.post("wgpu.*", ...)` / `host.on("wgpu.status"|"wgpu.stats")`，无 WebGPU 时显式上报 `unavailable`）；新增 `baseline-sandbox.mjs` 从固定提交 `451c53657cbd2ecb9cef4d27c4a4179fee2e153a` 构建迁移前 Web 基线。 |
| `apps/sandbox/{nsh.app.json,tsconfig.nsh.json,src/nsh/*}` | 新增 | W0 8 场景空壳切换器（`App.tsx`、`SandboxShell.tsx`、`domain.ts`、`scene-catalog.ts`、`sandbox-shell.test.tsx`），Web 与 macOS 共用同一份 TSX。 |

## 2. 依赖图与边界验证

### 2.1 包依赖方向

```
apps/sandbox/src/nsh/{App.tsx,SandboxShell.tsx}
  ├── @gamekits/nsh-ui                  → nsh, @gamekits/ui-core, @gamekits/app-host (无 driver-wgpu / WebGPU)
  ├── @gamekits/nsh-ui/input            → @gamekits/input-core
  ├── @gamekits/devtools-ui/nsh         → nsh, @gamekits/devtools, @gamekits/nsh-ui, @gamekits/ui-core (无 React)
  └── apps/sandbox/src/nsh/domain.ts
        ├── @gamekits/app-host, @gamekits/game-runtime, @gamekits/world-koota, @gamekits/event-bus
        ├── @gamekits/devtools, @gamekits/ui-core, @gamekits/input-core
        ├── @gamekits/platform-nsh      → @gamekits/platform-core, @gamekits/save
        └── @gamekits/driver-wgpu       → @gamekits/driver-core, @gamekits/renderer-core, @gamekits/camera-core
              ├── Web profile (`wgpu.web.ts`)     → host.post("wgpu.*") → web-wgpu-renderer.js (WebGPU)
              └── Native profile (`wgpu.native.ts`) → gamekits-nsh ViewportHost → native/viewport-wgpu (wgpu 29)
```

### 2.2 产物依赖图审计结果（`0514ff0` 构建产物）

- **Web 依赖图**（`.nsh-cache/apps/web/sandbox/graph.json`）：`domain` 输入模块 **421** 个，覆盖 27 个 workspace 包（`ai-core`、`animator-core`、`app-host`、`asset`、`audio-core`、`camera-core`、`combat`、`core`、`data`、`devtools`、`driver-core`、`driver-wgpu`、`event-bus`、`game-runtime`、`gas`、`input-core`、`multiplayer-core`、`navigation-core`、`nsh-ui`、`physics-core`、`platform-core`、`platform-nsh`、`save`、`tca`、`ui-core`、`world`、`world-koota`）。
- **macOS 依赖图**（`.nsh-cache/apps/macos/sandbox/graph.json`）：`domain` 输入模块 **422** 个，同上 27 个 workspace 包。
- **禁用依赖检查**：`react`、`react-dom`、`@gamekits/react-ui`、`@gamekits/driver-phaser`、`@gamekits/driver-three`、`egui`、`eframe`、`winit`、`wgpu-native-demo` 在 Web 与 macOS 图及 macOS `cargo tree` 中均为 **0**。
- **Native Rust `cargo tree`**（`.nsh-cache/apps/macos/sandbox/.nsh/rust/Cargo.toml`）：仅含 `gamekits-nsh v0.1.0`、`viewport-wgpu v0.1.0`、`wgpu v29.0.4`，无 `egui`/`eframe`/`winit`。

## 3. W0 已运行检查与结果

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| 定向 Vitest 单测 | `corepack pnpm exec vitest run packages/save/test/save-stores.test.ts packages/platform-nsh/test/platform-nsh.test.ts packages/driver-wgpu/test/driver-wgpu.test.ts packages/nsh-ui/test/nsh-input-source.test.ts packages/devtools/test/*.test.ts` | **PASS**（11 files / 72 tests） |
| Rust 单元测试 | `cargo test --manifest-path native/viewport-wgpu/Cargo.toml`、`cargo test --manifest-path native/gamekits-audio/Cargo.toml` | **PASS**（`viewport-wgpu` 4/4，`gamekits-audio` 2/2） |
| TypeScript 类型检查 | `tsc --noEmit` 覆盖 `packages/platform-nsh`、`packages/nsh-ui`、`packages/devtools-ui/tsconfig.nsh.json`、`apps/sandbox/tsconfig.nsh.json`、`packages/driver-wgpu`、`packages/save`、`packages/devtools` | **PASS**（0 error） |
| 现有 Sandbox 构建不回归 | `corepack pnpm exec turbo run build --filter=sandbox...` | **PASS**（42/42 tasks） |
| 迁移前冻结基线构建验证 | `node scripts/nsh/baseline-sandbox.mjs build`（commit `451c53657cbd2ecb9cef4d27c4a4179fee2e153a`） | **PASS**（`distSha256: 8a683d6ec06f1664668721d660121ee33fca27f1bb85497261d7f2562551ecbc`） |
| F1–F4 夹具不回归（Survey） | `node scripts/nsh/build.mjs survey web test` & `node scripts/nsh/build.mjs survey macos test` | **PASS**（Web 3/3，macOS 3/3） |
| W0 Sandbox 空壳测试（Web & macOS） | `node scripts/nsh/build.mjs sandbox web test --browser '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'` & `node scripts/nsh/build.mjs sandbox macos test` | **PASS**（Web 4/4，macOS 4/4：8 场景切换 `dispose -> boot` 零泄漏、2D/3D 切换、Inspector/Controls/Events 面板、中文输入进模态框、DevTools 7 面板切换） |
| 打包产物与视觉证据 | `node scripts/nsh/build.mjs sandbox web` & `node scripts/nsh/build.mjs sandbox macos` | **PASS**（`.nsh-cache/out/web/GameKitsSandbox`、`.nsh-cache/out/macos/GameKitsSandbox.app`，实机截图 8 张 + 录屏 1 份存放于 `docs/implementation/nsh-w0-framework/`） |

## 4. W0 证据清单

- Web 截图：[Tiny Camp 2D](nsh-w0-framework/web-tiny-camp-2d.png)、[Character 3D](nsh-w0-framework/web-character-3d.png)、[中文模态框](nsh-w0-framework/web-modal-chinese.png)、[DevTools 骨架](nsh-w0-framework/web-devtools-shell.png)
- macOS 原生截图：[Tiny Camp 2D](nsh-w0-framework/macos-tiny-camp-2d.png)、[Character 3D](nsh-w0-framework/macos-character-3d.png)、[中文模态框](nsh-w0-framework/macos-modal-chinese.png)、[DevTools 骨架](nsh-w0-framework/macos-devtools-shell.png)
- Web 操作录屏：[web-walkthrough.mp4](nsh-w0-framework/web-walkthrough.mp4)

## 5. W0 未测项（Explicitly Untested）

- **真机与非桌面目标**：真 iPhone、iOS 模拟器（未在 W0 跑 sandbox 空壳）、Android、Windows、Linux — **未测**。
- **Web 无 WebGPU 降级方案**：当前按 ADR 0070 显式显示 `unavailable` 诊断条；无 WebGPU 环境的业务降级策略（方案 A/B/C）尚未经主人最终拍板 — **待决/未测降级**。
- **真实玩法场景与存读档/物理/音频端到端**：W0 仅验证空壳框架与基座能力；真实 Tiny Camp 与 Character Controller Lab 留至 W1，Combat/Animator/Audio 留至 W2，AI/Navigation/Multiplayer 留至 W3，DevTools 完整操作与旧遗留清理留至 W4 — **未测（按波次计划）**。
- **长时运行压力与内存稳定性**（>30 分钟持续切场景/高实体数）— **未测**。
- **全仓测试套件**（按规范在最终波次 W4 执行）— **未测**。

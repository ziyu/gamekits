# ADR 0070：NSH + wgpu 跨平台框架基础层（W0）

- 状态：Accepted（W0 框架基座已落地，按波次推进应用迁移）
- 日期：2026-12-12
- 相关：[ADR 0068](0068-optional-nsh-viewport.md)、[ADR 0069](0069-native-rapier-scenes.md)、[架构评审稿](/Users/ziyu/orca/artifacts/gamekits-nsh-architecture-2026-12-11.md)

## 背景

F0–F4 验证证明了同源 NSH TSX 在 Web 与 Apple 原生上可组合视口、输入、Rapier 原生后端、真实设备音频和原子文件存档，但试验代码仍停留在 `fixtures/nsh-conformance/` 与 `scripts/nsh/`，且缺乏统一 UI 控件、平台适配器、完整 3D PBR + 2D DrawList + 蒙皮渲染链路以及 DevTools 的 NSH 入口。

## 决策

1. **私有 `@gamekits/platform-nsh`**：实现 `@gamekits/platform-core` 的 `PlatformRuntime`、`PlatformFileSystem`（含原子 `replaceFile`）、`PlatformPath`、`PlatformStorage`、`PlatformWindow`、`PlatformClipboard`、`PlatformShell`、`PlatformCapabilityRegistry` 与生命周期/resize 事件，取代 fixture 内的临时 `slot-store.native.ts` 胶水。
2. **修复 `@gamekits/save` `PlatformFileSaveStore.list()` 损坏容错**：当目录中存在损坏 `.slot` 或旧 `.json` 时不再抛错中断 `list()`，改为触发可选 `onDiagnostic({ code: "save.corrupted", slotId, message, cause })` 并跳过，保持与 `IndexedDbSaveStore.list()` 一致，同时 `read(corruptedId)` 仍显式失败。
3. **升级 `@gamekits/nsh-ui` 与 `@gamekits/nsh-ui/input`**：
   - 提供覆盖 Sandbox 全控件的主题、布局与可访问组件（`Stack`/`Panel`/`Button`/`Badge`/`Metric`/`TextField`（支持中文 IME）/`Checkbox`/`Slider`/`Collapsible`/`ScrollList`/`Tabs`/`Modal`/`DockPanel`），严格只依赖 `nsh`、`@gamekits/ui-core`、`@gamekits/app-host`、`@gamekits/input-core`，遵守 ADR 0068 不引入 `driver-wgpu`、`gpuView` 或 WebGPU。
   - `GameViewport` 在 `lifecycle() !== "background"` 时保持渲染与生命周期（兼容桌面非激活窗口/测试窗口），在 `lifecycle() !== "active"` 时立刻清理输入焦点与持键。
   - 在 `@gamekits/nsh-ui/input` 提供 `createNshInputSource`（实现 `input-core` 的 `InputSourceAdapter`）与 `projectViewportPoint`（处理 letterbox 坐标，避免重复乘 DPR），在 blur/失焦/模态切换时统一取消持键与指针。
4. **对齐 `native/viewport-wgpu`、`native/gamekits-nsh`、`@gamekits/driver-wgpu` 与 Web WebGPU 宿主**：
   - `native/viewport-wgpu` 升级为基于 `wgpu 29`、无 NSH/winit/egui 依赖的统一渲染库：3D Cook-Torrance PBR + 4-bone GPU 蒙皮 + glTF/GLB 解析与动画求值 + 纯 wgpu 批处理 2D DrawList（Rect/Circle/Line/Polygon 耳切/Arc/ProgressBar/Bitmap Text/Sprite，支持 PNG/JPEG/SVG/RGBA 纹理）+ 自动 sRGB/预乘 alpha 适配。
   - `native/gamekits-nsh` 新增 `ViewportHost`（`#[module]`）与 `"gamekits.wgpu"` `GpuRenderer`，热路径直接传二进制 `Uint8Array`（`Float32Array`/`Uint32Array` 字节切片），不做逐实体 JSON 跨桥；保留原有 `"gamekits.viewport"` 与 `Frames` 以确保 F1–F4 夹具不回归。
   - `@gamekits/driver-wgpu` 扩展 2D DrawList、蒙皮 `poseSlot` + `submitAnimationPoses`、场景光照 `setLighting`、纹理加载/卸载及 `createNshWgpuHostBridge`。
   - Web 宿主（`web-wgpu-renderer.js` 经 `esbuild` 打包进 `web-host.js`）在 `"gamekits.wgpu"` 注册与原生一致的 WebGPU 3D PBR + 2D DrawList 管线；因 NSH Web 应用代码运行在 Web Worker，`wgpu.web.ts` 通过 `host.post("wgpu.*", ...)` 下发渲染指令并监听 `wgpu.status`/`wgpu.stats` 事件；当浏览器无 WebGPU（`!navigator.gpu` 或 `requestAdapter() === null`）时显式发出 `wgpu.status: unavailable` 并在 `GameViewport` 显示可诊断提示条，不静默白屏，降级策略留待产品/主人确认。
5. **共享 `@gamekits/devtools` 纯投影模型与私有 NSH 覆盖层**：
   - 在 `@gamekits/devtools` 导出无 React/DOM/CSS 依赖的面板/性能投影函数。
   - NSH TSX 需要宿主编译器，公开 tarball 禁止包含 `src/`。将 Launcher、Pin Dock 和面板放入 `scripts/nsh/profiles/devtools`，由 `runtime.devtools` 和剪贴板权限选择。仅复用纯 TS 焦点桥，避免 React 进入 NSH 依赖图或向 React 消费者分发宿主源码。
6. **通用构建约定与基线脚本**：
   - `scripts/nsh/build.mjs` 支持工作区 App 清单 `nsh.app.json`（如 `apps/sandbox/nsh.app.json`），构建时强制拦截 `react`/`react-dom`/`egui`/`@gamekits/react-ui`/`driver-phaser`/`driver-three` 进入 NSH 依赖图。
   - 新增 `scripts/nsh/baseline-sandbox.mjs` 从固定基线提交 `451c53657cbd2ecb9cef4d27c4a4179fee2e153a` 独立构建并托管迁移前 Web Sandbox，不并行维护两套业务代码。

## 共用 2D 表现与 PCM 输出

- 使用立即模式 Canvas2D 的场景可以将绘制函数直接交给 NSH `Canvas` 使用。Web 与 Native 通过 NSH 执行同一组图元、渐变、文字和 cue 绘制；`Canvas` 表现与游戏模块、物理 adapter 和输入焦点独立。
- WGPU 2D 的规则图集根据 `AssetDefinition.frame`、纹理实际尺寸及动画帧序列生成带半 texel 内缩的 UV。Renderer Adapter 从 `AnimationPlaybackFrame` 的目标路径、clip、seek、speed 和 weight 投影到独立 RenderNode。播放时钟推进 backend 帧，Animator Core 持有状态、marker 和 authority。合成按 node depth 使用 sprite 的透明度，后端需显式拒绝不支持的层模式。
- NSH 音频由可选 App Host Audio Service 消费共享 backend 协议。Web profile 通过原有 Web Audio Backend 使用浏览器输出，Linux 与 macOS 通过共享 Rust 插件连接 Kira 与 CPAL。AssetManager 拥有 PCM 请求和释放，系统无可用设备时 `unlock` 上报错误。

## Web 无 WebGPU 情形的待定取舍

W0 当前行为：显式探测 WebGPU 能力并向 `GameViewport` 上报 `unavailable` 诊断横幅，不静默失败、不宣称降级等价。后续可选方案（待主人拍板）：

- **方案 A（推荐）**：Web 端要求支持 WebGPU 的现代浏览器（Chrome/Edge/Safari 26+/Firefox Nightly），不支持时展示明确提示，不维护双渲染后端。
- **方案 B**：为 2D DrawList 在 `web-wgpu-renderer.js` 增加 Canvas2D 渲染分支（覆盖 7 个 2D 场景），3D 场景仍要求 WebGPU 或提示。
- **方案 C**：在无 WebGPU 浏览器按 profile 回退至 WebGL2（需要额外维护一套 WebGL2 3D/2D 渲染后端，成本最高）。

## 后果

- `apps/sandbox` 可在 W0 通过唯一 TSX 入口在 Web + macOS 跑起 8 场景空壳切换器并验证 `dispose → boot` 生命周期零泄漏，为 W1–W4 逐场景迁入真实玩法与资产提供稳定地基。
- 旧公开 React/Phaser/Three 包出口暂保留供未迁应用使用，在 W4 完成后统一评估清理清单。

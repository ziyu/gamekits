# Sandbox W1 AWS 接续与 Web 回归

AWS 接续记录状态为 `Closed`。W1 真机验收门禁仍开放。

## 恢复和提交边界

- 原 Web `451c53657cbd2ecb9cef4d27c4a4179fee2e153a`，W0 `0514ff0a2d366f5ab5d32cea32affd3505451515`，现有独立恢复提交 `9cc647cea046120f9c554b6572853e481cb4cddd`。
- 核验 `w0.bundle`、`w1.patch`、`w1-untracked.tar.gz` 和 `transfer.tar` 的 SHA-256。临时目录从 W0 执行 `git apply --check` 再应用补丁，并在拒绝绝对路径、上级路径、非普通文件和覆盖已有文件后解压。忽略 AppleDouble，14 个补丁路径及 27 个归档普通文件与 `9cc647c` 逐字节一致。
- `ff39eae5aa0542c15426ab64deea9ba46abf9f80` 加入 NSH v0.9.0 的 Linux x86_64 SDK 和目标。`e621bce65190ff01a65ac0affb4d7d8a06e24bf0` 加入冻结 Web 与 NSH 的共用平台输入重放。`c1143470aaa88c61b7de68e4b4560806668f20c4` 恢复两个原 SVG 的真实加载、共用预览、角色球体/胶囊和标牌，并在 NSH 端断言资源和搭乘。
- `f0375961c64df34220fb1d8c03fa07621ec793aa` 包含真实浏览器交互、录像及固定步进对照采集器。
- `3453f8a6e8e727f8a249368876e5dc646b5aa028` 保留原 macOS PCM 选择，Linux workspace 可设置独立数据目录。
- `2e06438ee4cb851190bd605ac093e0d66c34592a` 在共享 NSH 入口声明 `Window`，默认内容尺寸为 1280×800，与本轮 W1 桌面测试尺寸一致。
- Winbook 的 `febbfe3ced70394daab867bddf754821d3cdac17` 和 `aa5d356f27dfd3fae7436cdb769bbaacfe42a819` 两个对象、本机最后一轮 Windows 正式包及升降台 WIP 均未转出。交接目录内的复核报告、JSON 和录像是参考材料。AWS 提交可按上述边界 cherry-pick。NSH 默认版本仍为 `0.9.0 (24aaed6)`，提交仅在本地。

## 复现

环境使用 Node 24.19.0、Corepack pnpm 11.1.2、Rust 1.100.1。AWS 上 stock Linux NSH CLI 需要 `GLIBC_2.35`/`GLIBC_2.39`，系统为 glibc 2.34。将 digest 校验后的 SDK 副本用 `patchelf` 指向本地解包的 Ubuntu Noble glibc 2.39，使用 `NSH_BIN` 指向副本并设 `NSH_RUNTIME` 为 SDK 的 `runtime` 目录。系统 libc 和 NSH pin 保持原版本。Chromium 包装器添加 `--enable-unsafe-webgpu --use-angle=swiftshader --enable-unsafe-swiftshader --disable-dev-shm-usage`，浏览器 Vulkan ICD 指向 `/usr/share/vulkan/icd.d/lvp_icd.x86_64.json`。

```sh
corepack enable pnpm
corepack pnpm install --frozen-lockfile
mkdir -p .nsh-cache/w1/aws
node scripts/nsh/bootstrap.mjs
node scripts/nsh/baseline-sandbox.mjs build
# AL2023 需要给已校验 SDK 的工作副本指定解包的 Noble glibc。
cp .nsh-cache/release/nsh/bin/nsh .nsh-cache/release/nsh/bin/nsh-al2023
patchelf --set-interpreter "$NOBLE_LIB/ld-linux-x86-64.so.2" --set-rpath "$NOBLE_LIB" .nsh-cache/release/nsh/bin/nsh-al2023
export NSH_BIN="$PWD/.nsh-cache/release/nsh/bin/nsh-al2023"
export NSH_RUNTIME="$PWD/.nsh-cache/release/nsh/runtime"
export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json
node scripts/nsh/baseline-sandbox.mjs serve 4181
node scripts/nsh/build.mjs sandbox web test --browser "$CHROMIUM" -v > .nsh-cache/w1/aws/window-nsh-web.log 2>&1
node scripts/nsh/build.mjs sandbox web package
python3 -m http.server 4180 --bind 127.0.0.1 --directory .nsh-cache/out/web/GameKitsSandbox
node scripts/nsh/w1-frozen-replay.mjs
node scripts/nsh/w1-web-smoke.mjs "$PLAYWRIGHT_ENTRY" "$CHROMIUM" http://127.0.0.1:4181/ http://127.0.0.1:4180/ .nsh-cache/w1/aws/window-nsh-web.log
export GDK_BACKEND=x11 GSK_RENDERER=cairo LIBGL_ALWAYS_SOFTWARE=1
mkdir -p -m 700 .nsh-cache/linux-xdg
export XDG_RUNTIME_DIR="$PWD/.nsh-cache/linux-xdg"
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' node scripts/nsh/build.mjs sandbox linux test --filter W1 -v > .nsh-cache/w1/aws/nsh-linux-window.log 2>&1
node scripts/nsh/compare-w1-parity.mjs .nsh-cache/w1/aws/window-nsh-web.log .nsh-cache/w1/aws/nsh-linux-window.log .nsh-cache/w1/aws/nsh-linux-comparison.json
```

两个 HTTP 命令各用独立终端。冻结 Vite 产物目录 SHA-256 为 `8d8a5d6067f1b0ad847ae76b24240dff174a168aeccde6f486a6754e0ad9c3f5`。候选 NSH Web 包 12.3 MB，应用 JS SHA-256 为 `94bd8a892aa5641c131dde8af955d2ca8b86f1d093bbda8373f18bd733ed71b2`。可复现采样放在 `.nsh-cache/w1/aws/`，未将生成物提交入库。

## 同输入、固定步进

浏览器中的冻结探针仅从已核对的原提交装配 Tiny Camp domain 和真实 Rapier3D。真实的冻结页面单独测试。冻结探针在独立浏览器 realm 运行，以隔离 Koota 的全局状态。NSH 探针通过 NSH 平台物理 profile 运行课程。步长 1000/60 ms，两条搭乘轨迹从原 Motion Yard 地面起点出发。

- Tiny Camp 在 tick 1 为 19 实体和 8 actors，tick 21 选中 `entity-8`，tick 31 发确认指令，tick 41 目标进度 15%，TCA/GAS trace 分别为 16 和 8。原版与 NSH 的这些数值和离散字段一致。NSH 有 213 个 render nodes。探针保存 tick 41，推进 15 tick 后恢复，并在新会话回读 tick 41。探针完成 13 次启动和 13 次销毁，最后为 0 活动会话及 0 视口。
- 横移平台 tick 50 登台，tick 62 至 139 连续支撑 78 tick。平台横移 1.080 m，角色横移 1.090 m，最大相对漂移 0.010 m。离台前支撑速度 0.296 m/s，角色 0.273 m/s。tick 140 起跳离台，tick 222 回到园区地面。
- 升降平台 tick 378 登台，tick 390 至 467 连续支撑 78 tick。平台升高 1.067 m，角色升高 0.990 m，最大相对漂移 0.078 m。离台前支撑速度 1.170 m/s，角色 1.145 m/s。tick 468 起跳离台，tick 560 回到园区地面。
- NSH Web 与冻结 Web 的两组搭乘记录逐字段相同，含位置、平台位置、轴向速度、继承速度、离台序号和落地。搭乘中完全复用了原课程运动、角色 motor 和 Rapier3D。

## 运行边界

- 冻结版角色 ready 检查等待场景根 `data-grounded`、tick 和 query 数、实际 canvas 与五站控件。标题采用不区分大小写查找。通过浏览器键盘检查移动与离地。NSH suite 通过场景切换、五站、相机拖动、冲击、工作台、资源、存读档、中文输入和固定步进。
- `w1-web-smoke.mjs` 通过两个打包页面的交互和固定回归。最终 NSH 实玩在 tick 42 保存并回读 tick 42。焦点移入中文备注后经 CDP 组合输入“营地测试”并输入 `wasd`，简报回显，镜头保持 `500,262`。初次营地挂载的预览设备报 `A valid external Instance reference no longer exists`，回到营地后两个画布均报告 `ready`，截图中的像素合成仍受下项限制。
- 浏览器 WebGPU 枚举 Google SwiftShader，`isFallbackAdapter=true`。NSH Web UI 与 domain 可交互，Chromium 146 和 160 的软件合成下仍发生画面空白、`SharedImageBackingFactory`/`Invalid Texture`，切回营地的部分运行报告 `A valid external Instance reference no longer exists`。独立 300×200 WebGPU canvas 清红同样不能呈现稳定画面。录屏有效范围为 UI、输入与状态。Linux Vulkan `vulkaninfo --summary` 只枚举 CPU 型 llvmpipe（Mesa 24.2.6、LLVM 15.0.7），设备目录没有 DRM 或 NVIDIA 节点。
- 同机 Firefox 162 的 `navigator.gpu.requestAdapter({ forceFallbackAdapter: true })` 返回 `null`，两个画布报告无适配器。Mesa EGL 1.5 独立上下文报告 OpenGL 4.5、`llvmpipe (LLVM 15.0.7, 256 bits)`。GTK 原生宿主通过 Xvfb 测试，环境设 `GDK_BACKEND=x11 GSK_RENDERER=cairo LIBGL_ALWAYS_SOFTWARE=1` 和上述 Vulkan ICD。
- Linux GTK 原生测试 5/5 通过，使用 QuickJS-NG、Rust Rapier3D 和文件存档。与 NSH Web 固定探针比对 596 个数值及 121 个离散字段，最大差为 0。详见 `nsh-linux-comparison.json`。对照脚本沿用 `macos` JSON 字段名，对应记录实际为 `wgpu-linux`。
- 运行 `nsh dev .nsh-cache/apps/linux/sandbox --target linux -v` 可观察到命名的 1280×800 GTK 窗口。Xvfb 实屏采集 `linux-dev-root.png` 显示内容只绘制于左侧 390 px，原生测试截图也未绘制 GPU 场景。固定版本的 Linux GPU 帧回调挂在隐藏宿主根，而普通动画回调会选择可见窗口。测试日志没有 wgpu renderer 的目标纹理格式记录，Linux 原生 GPU 呈现未通过。
- 在同一个已编译 GTK 宿主上，用只有 `Window`、普通 `View` 和 `Text` 的探针复现裁切。X11 报告窗口 1280×800，`onLayout` 先报 1280×800，随后变为 390×844。最小复现截图为 `linux-window-only.png`。同机运行 SDK 自带 GTK 宿主缺少 `libwebkitgtk-6.0.so.4`，Sandbox 使用本机构建的宿主。
- `node scripts/nsh/build.mjs sandbox linux package -v` 生成 `.nsh-cache/out/linux/GameKitsSandbox.tar.gz`，SHA-256 为 `33194bfaea13eb6d26dabaf097c39200bbaeab8520b9e6c7c1ba5820b8fd1fed`。从打包目录直接运行可见 1280×800 GTK 窗口，NSH wgpu 日志确认选用 `Gl` 后端的 CPU llvmpipe（Mesa 24.2.6、LLVM 15.0.7）。点击场景栏可切到角色实验室。两场景仍裁切至左侧 390 px，场景纹理未呈现。实屏为 `linux-package-tiny-camp.png` 和 `linux-package-character.png`。
- Windows 默认包、macOS Metal、平台系统 IME 候选窗与真实 GPU 仍待在对应设备验证。AWS 仅验证浏览器的组合输入注入，W1 门禁保持开放。
- 最新录屏与 JSON 位于 `.nsh-cache/w1/aws/`。`frozen-play.webm` SHA-256 `142fb48a53fa3302e4bb8b422b4ee2f5c5fdb1143a70b26e5f3b7bc501be703e`，`nsh-play.webm` SHA-256 `79931a1ae3543c848e72d265066f447e29147085964eec0327c78e75830164b4`，`fixed-comparison.json` SHA-256 `af214285a18b9dfc0db0549a4b30ccb2d2b8797c2e3cd64e0538f1bd9b8d7dd2`。原生测试截图在 `.nsh-cache/apps/linux/sandbox/`。

## 定向命令

- `node scripts/nsh/baseline-sandbox.mjs build` 与 `corepack pnpm exec turbo run build --filter=sandbox... --env-mode=loose --concurrency=3` 各完成 42/42 构建任务。最终 `corepack pnpm --filter sandbox build` 和 NSH Web `package` 成功。
- `corepack pnpm exec tsc -p <tsconfig> --noEmit` 通过 `apps/sandbox/tsconfig.nsh.json`、`packages/driver-wgpu/tsconfig.json`、`packages/devtools-ui/tsconfig.nsh.json`。Sandbox 原 Web 的 TS 包含在其 build 命令中。
- Linux 定向生成配置检查 `node scripts/nsh/build.mjs survey linux stage` 通过，fixture 的插件 feature 为 `viewport-wgpu` 和 `physics-rapier`。`corepack pnpm exec tsc -p .nsh-cache/linux-w1-profile-check.json --noEmit` 用 GTK 宿主生成声明检查 `wgpu.native.ts`、`physics.native.ts`、`save.native.ts` 和 `slot-store.native.ts`，通过。全 profile 配置会包含 macOS 专属 `PcmOutput`，Linux 生成声明没有该组件。
- `corepack pnpm exec vitest run --maxWorkers=1 apps/sandbox/src/nsh/w1-parity.test.ts apps/sandbox/src/scenes/character-controller-lab/{character-controller-lab,camera}.test.ts packages/driver-wgpu/test/{driver-wgpu,scene-2d}.test.ts` 通过 5 文件、28 项。NSH Web 测试 5 项全部通过。
- `cargo test --manifest-path native/<crate>/Cargo.toml` 下 `viewport-wgpu` 4 项、`gamekits-audio` 2 项通过。`gamekits-rapier` 编译成功，无独立 Rust 单测。`viewport-wgpu` 报已有 glam 弃用警告。
- 定向 `oxfmt --check` 通过。定向 `oxlint` 0 错误，记录 `web-wgpu-renderer.js` 的原有未使用变量。GitNexus 对 `9cc647c` 的对照覆盖 31 文件、154 符号、36 条流程，含共享 wgpu draw、相机和 2D renderer，风险为 `critical`。`createWgpuRenderer` 有 1 个直接调用者 `createWgpuDriver`，影响 4 个模块，分级 `HIGH`。索引无 FTS，变更分析完成。

## Linux 正式包接续

- NSH SDK 仍固定 `0.9.0`／`24aaed6`。`nsh-platform-linux` 0.9.0 发布 crate 的 `gpu.rs`、`window.rs`、`surface.rs` 与该 SDK 提交一致。对照 `368bc965` 已包含 [`424d073`](https://github.com/longbridge/nsh/commit/424d0731c31960a47129e52d83c42aee8af6183f)。首次显示的 GTK allocation 恰好等于 `defaultSize` 时，`window::resize` 会跳过重复尺寸，核心曾按隐藏主根的尺寸布局的 `<Window>` 内容就收不到纠正。后续 [`96136cf`](https://github.com/longbridge/nsh/commit/96136cf5e58b548bd21e5ad86c319ef2b7eb0cf5) 才让 GPU 跟随可见窗口的帧时钟，并在显式窗口布局时唤醒首次渲染。两处修复分别回移到同一个 GTK crate。
- `scripts/nsh/build.mjs` 在 Linux staging 为 Cargo 安装同版本源码覆盖。它验证 crates.io 归档的 SHA-256，再应用 `scripts/nsh/patches/` 中的补丁，构建清单记录补丁摘要。Cargo 依赖图、SDK、Web 和 Apple pins 沿用原锁。两个补丁都可随未来包含这两项修复的 NSH 版本升级删除。Sandbox 的清单显式授予 `application`，让 NSH 执行最后一个窗口关闭时的退出命令。这个 capability 也允许 NSH 的其他应用级操作。
- 使用上方记录的 AL2023、GTK 4.16.13、Xvfb/X11 环境运行 `node scripts/nsh/build.mjs sandbox linux package -v`。发布归档 `.nsh-cache/out/linux/GameKitsSandbox.tar.gz` 的 SHA-256 为 `5a52149bff8e08430b3ce98a36b9e95bb47b38c28fd0a4d5821921b56bf678d7`。从解包目录启动并将窗口由 1280×800 缩到 1100×720。点击画面上的 Forest 选中 `entity-1`，切到角色园区后用滚轮将相机距离从 8.40 m 调到 7.66 m。恢复 1280×800 后点击 Motion Yard，切回营地，再发送 `WM_DELETE_WINDOW`。进程返回 0，渲染槽归零。wgpu 日志记录 `Gl` CPU llvmpipe 和 `Rgba8Unorm`，初始营地主视口为 832×570，预览为 214×121。软件呈现已经过验收，实机 GPU 和性能仍待对应设备确认。
- 实屏、复现用的 X11 smoke 和日志在 `.nsh-cache/w1/aws/`。`linux-candidate-camp-first.png` 是启动画面，`linux-candidate-camp-pick.png` 包含营地纹理、同屏预览和缩窗后的 Forest 选中态，`linux-candidate-character-motion-yard.png` 是 3D 园区。`linux-candidate-character.png` 与 `linux-candidate-character-zoom.png` 记录滚轮前后，`linux-candidate-smoke.log` 记录进程退出，`linux-candidate-adapter.log` 记录实际设备。
- 真实 X11 鼠标拖拽在角色园区的相机 yaw 未观察到变化。NSH 0.9.0 GTK 的 `motion` 在移动超过 `PRESS_SLOP` 后取消 `onPress` 序列并发出 `onPressUp`。当前共享输入桥用该事件清理拖拽状态。滚轮与点击的坐标验证独立通过。
- 仅含 `Window`、`View`、`Text` 的独立包使用同一个候选 runner，`linux-candidate-window-package.log` 只报 1280×800 和缩窗后的 1100×720。相同探针在 `nsh dev` 的启动交换期间仍短暂报告旧值，随后恢复 1280×800 并跟随 1100×720。窗口尺寸检查和像素证据分别在 `linux-candidate-window-probe.log` 与 `linux-candidate-window-package*.png`。
- Linux 和 NSH Web 的 `sandbox` W1 测试各通过 5 项，含 Tiny Camp 中文文本冒烟、存读档、场景切换和固定步进。`linux-candidate-parity.json` 比对 596 个数值和 121 个离散字段，最大偏差 0。冻结 Web 与候选 NSH Web 的 Playwright 交互、中文组合输入焦点冒烟和固定回放在 Xvfb 下通过，见 `final-web-smoke-x11/`。同机无 Sandbox 的 300×200 WebGPU 清红探针在 Xvfb 返回 `A valid external Instance reference no longer exists`，脱离 Xvfb 时无适配器。候选 Web 的 GPU 画面和切回时的一路 `unavailable` 仍无法在该环境验收。
- macOS/Metal、Windows 默认包以及系统 IME 候选窗仍待对应设备验证。Winbook 尚未转出的两条提交、本机 Windows 正式包和升降台 WIP 独立保留，见上方恢复边界。

## 正式包指针回归

- 共享 `GameViewport` 将 NSH 原始指针流传给输入桥。点击继续由 `onPress` 负责，指针释放和取消各自对应一个归一化阶段。桌面视口跟随所属窗口的焦点。在独立正式探针中，转移 X11 焦点时 `onFocusChange` 先后报告 `false` 和 `true`，同一时段的应用 `lifecycle()` 一直报告 `inactive`。现有 Linux GTK 源码覆盖、SDK 版本和其他平台 pin 沿用原值。
- 正式包中的 Tiny Camp 从 1280×800 缩到 1100×720 后仍可点击 Forest 并选中 `entity-1`。角色实验室按住左键分段右拖，yaw 从 0.72 变为 0.31 和 −0.10 rad，反向拖动回到 0.38 rad。拖出视口后 yaw 继续变化，在外部松键后停止。窗口失焦时 yaw 停在 0.66 rad，重新聚焦且左键仍处于按下状态时继续移动也保持该值。滚轮将相机距离从 8.40 m 缩到 7.66 m。备注框收到 `wasd`，Tiny Camp 相机仍位于 `360,262`。
- 实测使用 AWS Xvfb/X11 与 Mesa llvmpipe OpenGL 软件渲染。日志、拖拽前后及窗口焦点截图在 `.nsh-cache/w1/aws/pointer-regression/`。正式 Sandbox 的满宽视口和缩窗检测都通过，开发态短暂的 390×844 保留为 dev 观察记录。

从仓库根目录运行，沿用上文的 `NSH_BIN`、`NSH_RUNTIME` 与 Vulkan ICD，使用有 AT-SPI 的 D-Bus 会话。

```sh
export GDK_BACKEND=x11 GSK_RENDERER=cairo LIBGL_ALWAYS_SOFTWARE=1 GTK_A11Y=atspi
export RUST_LOG=nsh_engine::gpu=debug
evidence="$PWD/.nsh-cache/w1/aws/pointer-regression"
mkdir -p "$evidence/linux"
export XDG_DATA_HOME="$(mktemp -d "$evidence/linux-data.XXXXXXXX")"
node scripts/nsh/build.mjs sandbox linux package -v
tar -xzf .nsh-cache/out/linux/GameKitsSandbox.tar.gz -C "$evidence/linux"
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' \
  python3 scripts/nsh/w1-linux-pointer-smoke.py "$evidence/linux/GameKitsSandbox/GameKitsSandbox" "$evidence"
```

NSH Linux 与 Web 的 W1 套件各通过 5 项。`compare-w1-parity.mjs` 比对 596 个数值和 121 个离散字段，最大偏差为 0。`w1-web-smoke.mjs` 对两个 Web 包运行 Playwright 交互和固定步进对照，并在 NSH Web 上额外断言按住跨阈值的双向拖拽和松键后的 yaw。AWS 浏览器使用 SwiftShader，WebGPU 画面仍受上述软件合成限制。

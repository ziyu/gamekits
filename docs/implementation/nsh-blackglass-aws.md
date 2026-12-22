# Sandbox Blackglass Linux 导航复验

状态 `Closed`。事项 247 的继续工作，基线 `60ab8b53755faad9eddd2774d8621814ab0881e3`。本地提交号记录在 `.nsh-cache/blackglass/aws/commit.txt`。原 W4 失败证据保存在 [W4 记录](nsh-w4-aws.md) 及 `.nsh-cache/w4/aws/`。GTK 长回放旧结果为 p95 777.53 ms，门槛为 4 ms。W4 的 Node WASM 对照仍单独记录。

## 实现和小样本

Linux NSH 在现有框架插件内使用同源 Detour 执行每个 field 的有序批量投影。烘焙、路径、路线场、成本、revision、取消和释放复用原适配器和 Core。Web 继续使用同一版本的 Recast WASM。Sandbox 的 TSX 入口和导航控制器是共享的。边界见 [ADR 0074](../adr/0074-native-nsh-detour-field-projection.md)。

`recast-navigation-js` 0.43.1 的源码提交 `8769e8b9995f127033af9f6e6eeac3fad7d66201` 在 `packages/recast-navigation-wasm/build.sh` 固定 Detour 为 `599fd0f023181c0a484df2a18cf1d75a3553852e`。原生使用 GCC 11.5、C++17、`-O3 -ffp-contract=off` 和 32 位 polygon reference。Linux stage 的 `build-manifest.json` 保存源归档、WASM 输入和 AOT 输出摘要。

独立 AWS 探针用 WASM 烘焙生成 177 多边形、27,160 字节的同一 artifact，SHA-256 `81a07a0d8ff67030abd90f2d4facb008865e54d45aaa9d84ec6c29f9340a9f3d`。四组 include flags 共 72 条结果中，polygon reference、投影点和无可用投影的状态逐项相同。原生 250 点的首次独立探针通常为 0.21–0.28 ms，保留一次 10.39 ms 墙钟尖峰。最终重新编译也得到 72 项逐项相等，调度尖峰保留在 `layout-probe-final.log`。这一独立探针覆盖 C++ 调用和同 artifact 布局。GTK NSH 测试另计 JS 与原生插件批调用。

GTK 短探针确认原生 batch 实际启用，普通烘焙和预制 artifact 的路线点及成本相同。四种开门、关门、沼泽成本和 relay 状态下，逐点与批量的 72 条路线采样逐项相等，超出地图返回 missing，取消和释放通过。原生 16 批各 250 点，端到端墙钟 p95 1.54 ms。短探针日志为 `linux-batch-after-orca-restart.log`，包含宿主从缓存恢复后 8 分 23 秒的构建及 6.1 秒测试。

GTK W4 拆分探针 1/1，命令墙钟 23.09 秒。冷烘焙 329.28 ms，会话启动 30.75 ms。八步各 250 次取样，backend query p95 1.49 ms，完整 tick p95 2.83 ms，snapshot p95 0.46 ms。八次 Canvas 绘制 p95 3.59 ms，等待下一个绘制帧的墙钟 p95 19.92 ms。墙钟 p95 使用排序后向上取整的 P95 位次。见 `linux-timing.log`。

## 完整 GTK 门禁

原 Blackglass 完整回放只在候选实现的短探针通过后运行。两轮各 40 步，每步 250 次取样，原 simulation p95 分别为 **2.545 ms 和 2.614 ms**，均低于 4 ms。完整 tick 墙钟 p95 分别为 2.689 和 2.797 ms。40 步墙钟合计 166.14 和 167.62 ms，完整 tick 最大值分别为 64.58 和 64.83 ms，包含启动 250 个单位。W3 GTK 回放与八场景切换合计 5/5，命令墙钟 55.05 秒。

GTK 从实际 `App.tsx` 进入 Blackglass Recast，执行 Rally Party 后显示 `Shared field complete · cost 34.63 · cache miss.`、177 个生成多边形和 358 个调试三角形。实屏和输入日志为 `gtk-blackglass.png`、`linux-gtk-screenshot.log`。原 Tiny Camp Save/Load 与 DevTools 七面板分别通过 1/1，命令墙钟 17.58 和 14.16 秒，见 `linux-save.log`、`linux-devtools.log`。

正式 Linux NSH 包构建成功，命令墙钟 34.21 秒。归档 SHA-256 为 `eb6063fc7b22da9c5065084b7c483a89cc30d131c8357d17f0a7196e5846ee02`。构建日志、平台和 kernel pins、归档与可执行文件摘要分别见 `linux-package.log`、`linux-build-manifest.json` 和 `linux-package.sha256`。

正式 Linux 包的 `w3-linux-smoke.py --w4` 实屏复验通过，命令墙钟 72.34 秒。五种导航组合、Blackglass 集结、DevTools、弹体、AI、Combat、Audio、Animator 和 Character Controller 均通过原交互流程，回到 Tiny Camp 时为 `boot 14 · dispose 13 · live 1` 与 `slots 2 · Rgba8Unorm`。见 `linux-package-smoke.log` 和 `gtk-packaged/`。

Web 与 GTK 的 Blackglass 对比有 178 个离散字段全等，828 个数值字段的最大绝对差为 `3.55e-15`。AI 和 Navigation 的离散字段全等，最大数值差为 `7.11e-15`。Projectile 的离散字段全等，保留 W4 已记录的后端 checkpoint 字节数及角度诊断差异。冻结 Web 与候选 Web 的 AI、Navigation、Projectile 非计时字段全等。原始数据见 `linux-replay.log`、`web-replay.log`、`comparison.json` 和 `timing-summary.jsonl`。

测量在 AWS 的 2 vCPU KVM 软件环境中执行。Linux 使用 X11/Xvfb、GTK/Cairo 和 Mesa 软件渲染。硬件 GPU、其他机器和系统原生输入/音频仍需各自验证。

## Web 及仓库复验

- W4 首次 Web 整套 14/15。八场景释放用例报宿主 10 秒未完成单步。W4 同一用例单独运行 1/1。保留 `web-suite.log` 和 `web-lifecycle-final.log`。候选 Web 再次单独通过 1/1，测试 31.4 秒，命令墙钟 41.50 秒。用例保留九次启动、八次释放、一个会话和两个视口的断言。
- Web Blackglass 小样本、Tiny Camp 正常 Save/Load 均通过。正式 Web 包构建成功，使用原 `w4-web-smoke.mjs` 检查七个 DevTools 面板、JSON 复制、停靠与调整大小、暂停命令和弹体键盘焦点。原 `w3-web-smoke.mjs` 复验五个导航组合。证据为 `web-batch.log`、`web-save.log`、`web-build.log`、`web-checked/` 和 `web-navigation/`。
- 正式 Web 存读兼容复验从冻结 Web 的 Host 面板实际保存 tick 6，将两条原始本地存储记录导入候选 Web 同源存储后，在 UI 加载出同一 tick。空槽报缺失。新 IndexedDB 槽保存 tick 21，即使旧记录损坏仍加载 tick 21。记录为 `web-legacy-save.json` 和 `web-legacy-save.png`。
- 候选 Web 的 W3 回放和八场景释放合计 5/5，测试 60 秒，命令墙钟 69.25 秒。AI、Navigation、Projectile 和 Blackglass 的非计时字段与 W4 Web 全等。两轮 Blackglass 各 40 步，simulation p95 为 7.30 和 9.20 ms，完整 tick 墙钟 p95 为 11.40 和 9.30 ms。这一 Web 正确性回放与 GTK 宿主编译并行。原始证据见 `web-replay.log` 和 `web-w4-comparison.log`。
- Web W4 拆分探针 1/1，命令墙钟 21.05 秒。八步均为 250 次采样，backend query p95 2.30 ms，完整 tick p95 7.90 ms，snapshot p95 0.40 ms，七次 Canvas 绘制 p95 19.00 ms，八次等待绘制帧墙钟 p95 380.30 ms。记录为 `web-timing.log`。Chrome/SwiftShader 在软件宿主继续报告 W4 已知的 WebGPU mailbox 合成故障，Canvas 导航画面可见。
- 定向 Vitest 3 文件 41 项，Sandbox 正式构建中的两套 TypeScript 检查，NSH profile TypeScript 检查，定向 oxlint 19 文件和原生 Rust 格式检查通过。仓库 `format` 仍报告与 W4 同一批 18 个既有文件，见 `root-format.log`。
- GitNexus 将 Recast 和 Navigation Core 的建构入口标为 `CRITICAL`。静态检查核对了 Core 的 handle、route registry、progress tracker、Recast backend 和 Sandbox controller。变更扫描报告六条受影响流程和 `high`，详见 `impact-*.log` 与 `detect-changes-first.log`。

## 复现

日志、trace 和截图默认保存在 `.nsh-cache/blackglass/aws/`。沿用 [W1 的 AWS SDK 与 Chromium](nsh-w1-aws.md) 和 [W3 的 GTK/Xvfb 环境](nsh-w3-aws.md)。`GAMEKITS_DETOUR_ARCHIVE` 可指向已下载且校验过的同源归档，未指定时 staging 从固定上游提交下载。

```sh
export NSH_BIN="$PWD/.nsh-cache/release/nsh/bin/nsh-al2023"
export NSH_RUNTIME="$PWD/.nsh-cache/release/nsh/runtime"
export BINARYEN_WASM2JS="$PWD/.nsh-cache/tools/binaryen-133/bin/wasm2js"
export GAMEKITS_DETOUR_ARCHIVE="$PWD/.nsh-cache/blackglass/recastnavigation.tar.gz"
export GDK_BACKEND=x11 GSK_RENDERER=cairo LIBGL_ALWAYS_SOFTWARE=1 GTK_A11Y=atspi
export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json
export XDG_RUNTIME_DIR="$PWD/.nsh-cache/linux-xdg"

corepack pnpm --filter @gamekits/navigation-core build
corepack pnpm --filter @gamekits/navigation-recast build
corepack pnpm --filter sandbox build
corepack pnpm exec vitest run packages/navigation-core/test/navigation-core.test.ts \
  packages/navigation-recast/test/navigation-recast.test.ts \
  apps/sandbox/src/scenes/navigation-lab/navigation-lab.test.ts --maxWorkers=1
corepack pnpm exec tsc -p scripts/nsh/profiles/tsconfig.json --noEmit
corepack pnpm bench:world

xvfb-run -a node scripts/nsh/build.mjs sandbox web test --filter 'Blackglass batch matches' --browser "$CHROMIUM" -v
xvfb-run -a node scripts/nsh/build.mjs sandbox web test --filter 'W3 all scenes' --browser "$CHROMIUM" -v
xvfb-run -a node scripts/nsh/build.mjs sandbox web test --filter 'W1 Tiny Camp gameplay' --browser "$CHROMIUM" -v
xvfb-run -a node scripts/nsh/build.mjs sandbox web test --filter 'W4 separates' --browser "$CHROMIUM" -v
xvfb-run -a node scripts/nsh/build.mjs sandbox web test --filter W3 --browser "$CHROMIUM" -v
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' \
  node scripts/nsh/build.mjs sandbox linux test --filter 'Blackglass batch matches' -v
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' \
  node scripts/nsh/build.mjs sandbox linux test --filter 'W4 separates' -v
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' \
  node scripts/nsh/build.mjs sandbox linux test --filter W3 -v
xvfb-run -a node scripts/nsh/build.mjs sandbox linux test --filter 'W1 Tiny Camp gameplay' -v
xvfb-run -a node scripts/nsh/build.mjs sandbox linux test --filter 'W1 DevTools' -v
node scripts/nsh/build.mjs sandbox linux package -v
node scripts/nsh/compare-w3-parity.mjs .nsh-cache/blackglass/aws
```

正式包实屏沿用 W3 的独立 `XDG_DATA_HOME` 和 AT-SPI DBus 会话。

```sh
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' \
  python3 -B scripts/nsh/w3-linux-smoke.py \
  .nsh-cache/out/linux/GameKitsSandbox/GameKitsSandbox \
  .nsh-cache/blackglass/aws/gtk-packaged --w4
```

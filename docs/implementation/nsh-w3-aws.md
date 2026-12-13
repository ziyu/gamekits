# Sandbox W3 AWS 迁移与验证

状态 `Active`。工作起点 `dbcf3664035d4c4f44db9f5ce60e559750d00241`，冻结 Web `451c53657cbd2ecb9cef4d27c4a4179fee2e153a`。AWS 工具链和 W1/W2 记录见 [W1](nsh-w1-aws.md) 和 [W2](nsh-w2-aws.md)。

## 场景和输入回放

- AI Lab 复用原 App Host、ECS、AI、Navigation、物理障碍、叶印和近 10 秒行为日志。暂停时连续 4 次 tick 保持时钟；单步推进 250 ms。叶印恢复个体位置、饥渴和资源，场景时钟继续前进。复用原文案和诊断。17 张纹理由冻结页面的原 CSS 地形、资源图符、障碍与 SVG 动物生成，来源和 SHA-256 见 `apps/sandbox/src/scenes/ai-lab/art/manifest.json`。NSH Web 和 GTK 包加载相同文件；运行时绘制经 NSH Canvas。
- Navigation Lab 保留 Ashen Ford Graph/Grid、Blackglass Basin Graph/Grid/Recast。回放包含原地形、起点/终点变更、关桥、全封锁、relay 恢复、Rally Party、缓存、取消、18 条请求与 250 个共享路线场单位。Blackglass 原地图烘焙得到 177 个多边形、358 个调试三角形、27,160 字节 artifact。两轮真实后端打开/释放验证通过。Linux GTK 正式包有五种组合的实屏，含 Recast 集结与 `cost 34.63`。AOT 决策见 [ADR 0072](../adr/0072-recast-aot-for-nsh.md)。
- Multiplayer Projectile Lab 共享原战场、目标和五种武器定义、owner/authority/remote 运行时及真实 Rapier2D。七组回放覆盖 120–400 ms RTT、轨迹采样、碰撞结果、校正和重置。无分歧的 Carbine 造成 23 伤害；authority-only 掩体产生 1 次纠正、0 伤害。两组 Rook Physics Round 分别重演 243 和 423 tick，造成 46 伤害，产生 6 和 4 次刚体接触，最终 QuickJS 侧 Rapier 句柄计数为 `[0,0,0]`。三个 peer 原样为同进程 loopback。

## 对照数据

`frozen-replay.json`、`web-replay.json`、`linux-replay.json` 和 `comparison.json` 位于 `.nsh-cache/w3/aws/`。冻结 Web 与 NSH Web 对照 15,202 个数值和 7,081 个离散字段，全等。Linux 的 7,081 个离散字段全等。AI 和导航最大偏差 `7.11e-15`，独立 Blackglass Recast 探针最大偏差 `3.55e-15`。弹体位置、命中、伤害、岛重演及事件相关诊断计数相同。排除 Rapier 快照编码尺寸后，弹体唯一数值差异为 5 个射击角误差字段，最大 `2.11e-8` rad。刚体回放最高保留字节分别为 Web 2,570,080、Linux 3,960,160。

同机软件渲染并发样本中，Blackglass Recast Web 冷烘焙 91 ms，Linux QuickJS AOT 约 1.95 秒。两轮 250 单位采样的步进 p95 为 Web 6.4/5.6 ms、Linux 615.5/359.8 ms。AI 压力档上限设为 128，回放推进到首档 32 只、45 帧，模拟 p95 为 Web 1.9 ms、Linux 77.4 ms。这些是软件 VPS 并发数据，Linux 样本高于交互实时预算。压力模式能运行，性能门禁仍开放。

## 复现

沿用 W1 的 `NSH_BIN`、`NSH_RUNTIME`、`CHROMIUM`、`PLAYWRIGHT_ENTRY`、Node 24 与 AL2023 本地 GTK host。Binaryen 为 [version_133 x86_64 Linux](https://github.com/WebAssembly/binaryen/releases/tag/version_133)，归档 SHA-256 `2dc9c7813f5375db93d96ead4b78222fcc3e2677bbb832297af4797782a37489`。生成清单中的 Recast WASM SHA-256 为 `008696e1a67df34aa3c830417a520034a2a358c838fc631084681f7f8f1f7a38`，AOT kernel 为 `e730b5ec1f6c70754824c1208611a8397e20e3d131d34a45c7cf40fc754ec7ee`。

```sh
export evidence="$PWD/.nsh-cache/w3/aws"
export BINARYEN_WASM2JS="$PWD/.nsh-cache/tools/binaryen-133/bin/wasm2js"
export GDK_BACKEND=x11 GSK_RENDERER=cairo LIBGL_ALWAYS_SOFTWARE=1 GTK_A11Y=atspi
export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json
mkdir -p "$evidence"
node scripts/nsh/baseline-sandbox.mjs serve 4381
node scripts/nsh/build.mjs sandbox web package
python3 -m http.server 4380 --bind 127.0.0.1 --directory .nsh-cache/out/web/GameKitsSandbox
node scripts/nsh/build.mjs sandbox linux package -v
node scripts/nsh/w3-frozen-replay.mjs "$PLAYWRIGHT_ENTRY" "$CHROMIUM" http://127.0.0.1:4381/
xvfb-run -a node scripts/nsh/build.mjs sandbox web test --filter 'W3 fixed replay' --browser "$CHROMIUM" -v > "$evidence/web-replay.log" 2>&1
xvfb-run -a node scripts/nsh/build.mjs sandbox linux test --filter 'W3 fixed replay' -v > "$evidence/linux-replay.log" 2>&1
node scripts/nsh/compare-w3-parity.mjs "$evidence"
xvfb-run -a node scripts/nsh/w3-web-smoke.mjs "$PLAYWRIGHT_ENTRY" "$CHROMIUM" http://127.0.0.1:4381/ http://127.0.0.1:4380/
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' \
  python3 -B scripts/nsh/w3-linux-smoke.py .nsh-cache/out/linux/GameKitsSandbox/GameKitsSandbox "$evidence/native"
```

HTTP 服务各使用独立终端。Playwright 录像用 `PLAYWRIGHT_BROWSERS_PATH` 选择已下载的 FFmpeg。GTK 登录环境需有可用 AT-SPI registry；AWS 从签名的 AL2023 `dbus-daemon` RPM 解包运行 `dbus-run-session`，令 `AT_SPI_BUS_ADDRESS=$DBUS_SESSION_BUS_ADDRESS` 并启动 `/usr/libexec/at-spi2-registryd`。中文素材重生成与实屏复验用 Chromium `160.0.8195.19`、系统字体和 Noto Sans CJK SC `Sans2.004`，OTF SHA-256 为 `2c76254f6fc379fddfce0a7e84fb5385bb135d3e399294f6eeb6680d0365b74b`。将字体目录加入本地 `FONTCONFIG_FILE`，再运行 `node scripts/nsh/w3-ai-art.mjs "$PLAYWRIGHT_ENTRY" "$CHROMIUM" http://127.0.0.1:4381/`。

## 验收边界

- 定向 Vitest 5 文件、52 项通过。Vite Sandbox build、NSH Web/GTK package、Sandbox NSH 与 Vite TypeScript 配置、定向 oxfmt 和 oxlint 通过。GitNexus 对已追踪变更报告 24 条流程及 `critical`，包括共享场景生命周期与绘制。现有 Vite 场景入口仍复用同一玩法与绘制模块，保留浏览器原 UI 作为当前 Vite 开发表面。两个 NSH 目标编译同一份场景 TSX。
- NSH Web 13/13，包括 W1/W2。Linux 软件环境第一轮 9/13，4 个 W3 固定回放均通过。定向复跑 Linux W1 4/5、W2 2/4，固定回放已通过。Tiny Camp 测试找不到 `tc-pause-btn`，Combat 和 Animator 各有一项 UI 等待失败，分别见 `linux-w1-regression.log` 和 `linux-w2-regression.log`。
- W1 固定回放复归比较 596 个数值、121 个离散字段，最大差为 0。W2 固定回放比较 299 个数值、464 个离散字段，最大差为 0，有 6 个 Combat 动作、12 个在途弹体 tick、12 个 Animator 样本，结束时 viewport slot 为 0。分别见 `w1-comparison.json` 和 `w2-regression-fixed/comparison.json`。
- `--filter 'W3 all scenes'` 在 NSH Web 和 Linux GTK 测试宿主各通过 1 项。依次进入八个场景并回到 Tiny Camp 后，计数为 9 次启动、8 次释放、1 个会话及 2 个视口。见 `web-all-scenes.log` 与 `linux-all-scenes.log`。
- GTK 确认为 X11/Xvfb、Mesa llvmpipe OpenGL 4.5、`Rgba8Unorm` 软件画面。浏览器的 WGPU 仍使用软件适配器并存在 W1/W2 已记录的合成故障。W3 场景画面由 Canvas2D 绘制。Windows 默认包、macOS/Metal、硬件 GPU、系统 IME、真实扬声器、跨机器网络和长时压力独立验收。
- 冻结 Web 的三个场景与 NSH Web 的三个场景均有真实输入录像、截图和 `interaction.json`。冻结结果在 `frozen-ai-browser/` 和 `browser-final/`，NSH 结果在 `nsh-browser/` 和 `nsh-projectile-browser/`。弹体浏览器复测通过五种武器和 authority cover 纠正。
- Linux 正式包实屏在 `native/`（AI 与五种导航）和 `native-projectile/`（弹体、Combat、Audio、Animator）。AI 在地图选择蒲公英、执行干预、恢复叶印，并通过宿主文件 API 导出 JSON。Rook 的实际战场截图读出 223 tick 岛重演及 8 次刚体接触。GTK 桌面快捷键、全部弹体事件的单独导出和软件主机实时性能仍有验收缺口。
- 最终 Linux 正式归档 SHA-256 为 `0f4a8a26cfe7c1d40370f486949be8ea0cbd359a524be4eb230cd12948ee1f3a`。该归档的 `--projectile-only` 真实 GTK 测试通过，记录在 `native-final/`。

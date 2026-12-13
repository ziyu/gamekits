# Sandbox W2 AWS 验证记录

候选从 `26104883029b2fedae9979786b3db6510d9be18d` 迁入三个场景。冻结 Web commit `451c53657cbd2ecb9cef4d27c4a4179fee2e153a` 的构建目录摘要为 `8d8a5d6067f1b0ad847ae76b24240dff174a168aeccde6f486a6754e0ad9c3f5`。W1 环境与验收边界见 [W1 AWS 记录](nsh-w1-aws.md)。

## 场景结果

- **Combat Range** 使用原 App Host 配置、DataPack、GAS、Combat 控制器及 Canvas2D 绘制。固定 60 Hz 回放中，近战、射线和命中的在途弹体均将 Close Drone 从 100 打到 82，Shock Ring 按原顺序命中三名敌方且友方保持 64，掩体射线命中原 cover collider，治疗将 Support 从 64 提到 80。记录了 12 个在途采样、第 12 tick 结算和 GAS cue 的次序。冻结 Web 与 NSH Web 的实玩截图都包含真实战场，Playwright 逐项比对了六个结果文案、六名角色生命值及弹体数量。
- **Animator Lab** 加载原 832×64 图集的 13 格，保留独立 body/action 节点与 action 的 0.92 alpha。固定回放检查 idle 从第 0 格到第 1 格、0.65 seek 选第 10 格、取消回透明第 12 格、Burst 后 Hit 及保留的一次 Fire 回放、marker、自动序列和 generation reset。冻结 Web 与 NSH Web 的真浏览器输入均完成。Linux GTK 正式包的运行和 phase 截图显示原图集与叠层。完整 Phaser 对 WGPU 的逐像素帧对照未验收。
- **Audio Lab** 恢复原 catalog、四首曲目、14 项 PCM、公共 GameAudio 会话和原控制器。通过 AssetManager 校验并加载 14/14。冻结 Web 与 NSH Web 在真实浏览器驱动 unlock、换曲、暂停/继续、SFX 排队/抢占、对白和空间控制。NSH Web 观测到运行的 AudioContext、活跃实例、播放诊断与 48 kHz 输出帧计数。GTK 正式包经 CPAL/ALSA → PipeWire 虚拟 sink 解锁与播放，验证了 Music、SFX、Dialogue、suspend/resume 和真实双声道 PCM 回采。`/dev/snd` 无节点，物理扬声器没有验收。离线 Kira 测试另验证 PCM 解码、loop、pause、pan、volume 与 mute。
  左右各回采 46,080 个 48 kHz 双声道帧。左置 RMS 为 `[0.12997, 0.00921]`，右置为 `[0.00922, 0.13006]`。原始 PCM 与 WAV 在 `native/linux-pan-{left,right}.*`。

## 对照与回归

- `compare-w2-parity.mjs` 比对生产 NSH App Host 的固定输入。299 个数值与 464 个离散字段，最大差 0，六项 Combat 与冻结 Web 记录相同。NSH Web 与 Linux 的 12 个 Animator 样本和在途弹体序列相同，回放退出时槽位均为 0。原始输出为 `.nsh-cache/w2/aws/fixed/{web-app,linux-app}.json`，摘要为 `app-comparison.json`。
- NSH Web 和 Linux CLI 的 W1 各通过 5 项，W2 各通过 3 个 UI 测试及 1 个固定步进测试。W1 固定回放比较 596 个数值与 121 个离散字段，最大差 0。候选 Web 上复跑 W1 Playwright，包含角色相机拖拽、营地存读档和中文备注输入焦点，均通过。正式 GTK W1 脚本也验证了场景点击、拖拽捕获与释放、窗口失焦、滚轮和备注焦点，见 `native-w1-serial.log`。
- `w2-web-smoke.mjs` 的六个真实浏览器场景运行完成。`browser/interaction.json` 保存文本、输入结果和 WebGPU 状态，`browser/` 保存带输入的 WebM 与截图。Linux 正式包实屏及可见文本在 `native/`，含 Combat、Animator、Audio、两个 W1 回归场景及各阶段输出。
- GTK/WGPU 使用 CPU llvmpipe、OpenGL 4.5、`Rgba8Unorm`。AWS Chromium 即使一度上报 WebGPU `ready`，Animator 视口仍为空白。同机独立 300×200 清红 canvas 得到 `OperationError: A valid external Instance reference no longer exists`。见 `webgpu-control.log` 和同名 PNG。Animator 浏览器记录用于 UI、输入与状态。Combat 的 NSH Canvas2D 独立于 WebGPU，有可见像素。
- Windows 默认包、macOS/Metal、硬件 GPU、系统 IME 与未转出的 Winbook 源码仍单列发货验收。AWS 上的浏览器 IME 仅为组合输入注入，Linux 音频为软件输出设备。

## 运行命令

沿用 W1 的 NSH 0.9.0 Linux SDK 副本、Node 24、Xvfb/X11 和本地 Chromium 包装器。Linux 编译 CPAL 需要 `alsa-lib-devel`，虚拟回采使用本机 PipeWire、ALSA Pulse 插件和 `parec`。环境变量 `CHROMIUM` 与 `PLAYWRIGHT_ENTRY` 分别指本地包装器和 Playwright 模块 `index.mjs`。各 `nsh` 测试或 smoke 命令在独立 Xvfb 中运行。

```sh
export evidence="$PWD/.nsh-cache/w2/aws"
export RAPIER_EVIDENCE="$evidence/fixed"
export NSH_BROWSER="$CHROMIUM"
export VK_DRIVER_FILES=/usr/share/vulkan/icd.d/lvp_icd.x86_64.json
export GDK_BACKEND=x11 GSK_RENDERER=cairo LIBGL_ALWAYS_SOFTWARE=1 GTK_A11Y=atspi
mkdir -p "$RAPIER_EVIDENCE"
node scripts/nsh/build.mjs sandbox web package
node scripts/nsh/build.mjs sandbox linux package -v
node scripts/nsh/baseline-sandbox.mjs serve 4281
python3 -m http.server 4280 --bind 127.0.0.1 --directory .nsh-cache/out/web/GameKitsSandbox
xvfb-run -a node scripts/nsh/w2-web-smoke.mjs "$PLAYWRIGHT_ENTRY" "$CHROMIUM" http://127.0.0.1:4281/ http://127.0.0.1:4280/
xvfb-run -a node scripts/nsh/replay.mjs sandbox web
xvfb-run -a node scripts/nsh/build.mjs sandbox web test --filter 'W2 fixed-step' --browser "$CHROMIUM" -v > "$RAPIER_EVIDENCE/web-app.log" 2>&1
xvfb-run -a node scripts/nsh/build.mjs sandbox linux test --filter 'W2 fixed-step' -v > "$RAPIER_EVIDENCE/linux-app.log" 2>&1
node scripts/nsh/compare-w2-parity.mjs "$RAPIER_EVIDENCE/web-app.log" "$RAPIER_EVIDENCE/linux-app.log" "$RAPIER_EVIDENCE/app-comparison.json"
export W2_AUDIO_MONITOR="$(pactl get-default-sink).monitor"
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' python3 -B scripts/nsh/w2-linux-smoke.py .nsh-cache/out/linux/GameKitsSandbox/GameKitsSandbox "$evidence/native"
```

- `corepack pnpm --filter sandbox build` 通过旧 Web 的 TS 和 Vite 构建，保留既有 Three 动静态导入和大 chunk 提示。`tsc --noEmit` 通过 Sandbox NSH、NSH profiles 与 `driver-wgpu` 三个配置。定向 `oxfmt --check` 通过，`oxlint` 为 0 warning、0 error。
- 定向 Vitest 7 文件、25 项通过。并行运行多个 Rust/NSH 作业时两项原 PCM 大样本测试超出 5 秒，降为单 worker 并等图形构建结束后通过，测试阈值未改。`cargo test --manifest-path native/gamekits-audio/Cargo.toml --locked --features device` 2/2。
- Linux 正式归档 SHA-256 为 `7ad593a7739c97320dcf18140777719e8353ecce2e886413b331cce47f7ac300`。GitNexus 工作区变更分析分级 `critical`，涉及共享绘制、场景壳和宿主 profile。点状回归、宿主和对照日志共存于证据目录。生成资源、构建产物和录像保留在本地。

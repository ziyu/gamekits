# NSH 双消费方实测（F0–F3）

状态：Closed（首批框架实验结束，不是平台支持声明）。**不进入应用迁移**。同一台 Apple Silicon 上分别跑了发布版浏览器页面、AppKit 应用和 UIKit 模拟器应用。真 iPhone 没有连接，设备包未签名。

实现提交：`0ccb60cf2b86c4d0bf93958877b7c385e5658919`。单独的无 renderer 消费方 `cargo tree` 里没有 `wgpu` 或 `nsh-gpu`；单独消费 `viewport-wgpu` 的图里没有 NSH crate。两图留在 `.nsh-cache/evidence/{host-only,renderer-only}.tree`，实际组合应用的图由 `scripts/nsh/evidence.mjs` 检查。LSP 对 `GameViewport` 只解析到组件定义和 `Survey.tsx` 的导入/使用；GitNexus 名字查询给出 CRITICAL，指定文件又给出 UNKNOWN，不作为真实调用证据。

## 复现和试玩

在仓库根目录执行。仅 Apple Silicon 验证机需要这些 NSH 工具；原项目的 Web 命令未改变。Corepack/pnpm 11.1.2；实跑 Node 26.11.1、Xcode 27.0 (27A266a)、macOS 27.2.1、M2 Max 38 核 GPU、Retina。`bootstrap.mjs` 校验三份官方归档的 SHA256；不会向 PATH 或用户目录安装 CLI。

```sh
corepack pnpm install --frozen-lockfile
node scripts/nsh/bootstrap.mjs
# 仅原生包；rustup 本身须已安装。工具链和苹果 target 留在工作树。
RUSTUP_HOME="$PWD/.nsh-cache/rustup" rustup toolchain install 1.97.0 --profile minimal \
  --target aarch64-apple-ios-sim --target aarch64-apple-ios --no-self-update
for app in survey relay; do
  for target in web macos ios-simulator ios; do
    node scripts/nsh/build.mjs "$app" "$target" || exit 1
  done
done
node scripts/nsh/evidence.mjs
python3 -m http.server 4178 --bind 127.0.0.1 --directory .nsh-cache/out/web
```

浏览器：[Survey](http://127.0.0.1:4178/Survey/) · [Relay](http://127.0.0.1:4178/Relay/)。桌面：`open .nsh-cache/out/macos/Survey.app`。模拟器：`xcrun simctl install booted .nsh-cache/out/ios-simulator/Survey.app`，再 `xcrun simctl launch booted org.gamekits.survey`。点「暂停」「青瓷」后点网格中心：变成珊瑚色、出现高亮和「已选中 · 航标」，操作计数只增加一次。输入笔记后「记录」展示笔记；「断开会话」卸载游戏世界和 GPU 资源，「重新接入」启动新的会话。

## F0：来源和依赖

- `git ls-remote origin refs/heads/main`：`451c53657cbd2ecb9cef4d27c4a4179fee2e153a`。PR #54 是 open/unmerged 的 `c777884515e62695404c3cc66968dc8a2384649d`；`sandbox-web-native` 的报告候选 `b3d6e27feeff68f2bd91466063fc436ca97b1a24` 是独立本地对象，二者均未引入。
- 实跑 `nsh 0.9.0 (24aaed6)`，`v0.9.0^{}` = `24aaed6cad66d4456cbaae5145694dd9c1aafae0`。报告固定的另一条上游 main `368bc9652e918114f949dc9b941b44b63263eab0` 已按对象核实，**未在该版本运行**；Apple 三个目标无需改用移动分支或浮动 main。
- `fixtures/nsh-conformance/{survey,relay}` 各只有 App 入口和应用元数据；Relay 另声明自己的 Web history 配置。两者直接导入同一组件、游戏模块、内容和 profile。生产 TSX 由 NSH 编译，不使用 React JSX transform。每个目标的两个 App 都能独立构建；Relay 在浏览器、Mac 和模拟器均显示自己的标题。
- 整个矩阵使用同一游戏模块产物 `b3e8824681075972e7b9aa89131b65a685fae1d4dbc4b0b59496020a796ef813`，原生 runner Cargo.lock `1031768010e4fb91479fea20f96210bb23fec73d3ce0e2b658bfa9be8cf71edf`。八份产物的文件树 SHA256 见 `.nsh-cache/evidence/matrix.txt`。生成的 `nsh.json`、`nsh.lock`、源 import graph、类型和 Cargo 工程在 `.nsh-cache/apps/<target>/<app>/`。构建时拒绝 React/React DOM；`cargo tree` 按 target 核对可选插件及后端在图内，egui/eframe/winit 不在正常运行依赖中。SDK 归档哈希见 `scripts/nsh/pins.json`。
- Koota 0.6.6 直接给 `Number.prototype` 加方法、给结果数组覆盖 `sort`，而发布 VM 冻结内建原型，且缺少 `structuredClone`。`isolated-koota.mjs` 对两份按 SHA256 锁定的源码在内存中做模块局部适配，保留真实 Koota。它不修改宿主、node_modules 或旧包，升级时拒绝静默重写未知源码。原生 conformance runner 保留符号：上游默认优化组合在此机编译 `encoding_rs` 的构建脚本时出现 E0463；本次不是优化发布包的性能测量。

## F1、F2：图形、输入和生命周期

| 实跑平台                                   | F1 画面                                                                                                                               | F2 已观测                                                                                                                                                                                                                                                           | 未通过或未测                                                                                                                                                                                                                                                                                        |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chromium / macOS                           | NSH player 注册 canvas；Apple `metal-3` WebGPU。棋盘纹理网格、半透明金色精灵、HUD、选中描边同屏。                                     | 同一点击恰好一次；HUD 不穿透。ArrowRight 持键时「转向」，点输入框未松键即回「待命」。CDP marked text + commit 得到「航标」，模态内读取相同；断开后 canvas 移除，新 session 恢复初值。DPR 3 模拟触屏：394×636 CSS 像素，1182×1908 backing，一次 touch 产生一次选择。 | 触屏记录是浏览器输入仿真，不是真手机；不是系统输入法候选操作。未测无 WebGPU（没有 WebGL fallback）、Safari/Firefox、屏幕阅读器。                                                                                                                                                                    |
| AppKit / Mac 实机                          | `Bgra8Unorm`，1448×752，scale 2。采样栈直接出现 `GpuViews::with_surface → shader::show_surface`，即 IOSurface 合成。                  | 窗口实点 HUD、选择、中文文本与键盘；Right 发出一对 pressed/released。现用系统输入法 `n i h a o Space` 从 `ni'hao` 提交成「你好」，期间游戏操作数不变。失去活动状态记录 stop。断开时 mailbox `live=0`、world disposed、renderer dropped；未退出进程即可重新接入。    | 没有第二个物理 DPI 显示器；没有每帧回读计数或 VoiceOver 人工验收。                                                                                                                                                                                                                                  |
| UIKit / iPhone 18 Pro **模拟器**，iOS 27.0 | `Bgra8Unorm`，1098×1785，scale 3。实为模拟器 GPU；宿主报告 downlevel capabilities。采样见 `nsh_platform_ios::gpu` 的 `with_surface`。 | tap 按钮、网格、中文字段和模态，计数 1；横屏重新布局。Home→回到同一进程时 stop/start 均在 tick 5549，未补跑后台时间。断开时同样释放 world、renderer、mailbox，重接从 0 开始。                                                                                       | 中文为模拟器粘贴，未验系统拼音候选、真机键盘、内存压力/真实 Metal 带宽。                                                                                                                                                                                                                            |
| iPhone **真机**                            | 双 arm64 设备 `.app` 已构建；**未运行**。                                                                                             | 未测。                                                                                                                                                                                                                                                              | `devicectl list devices` 只有 simulated；`security find-identity -v -p codesigning` 为 0；`codesign -dv` 确认为 unsigned。需配对已解锁且开启开发者模式的 iPhone、开发签名身份和包含设备及对应 bundle ID 的 profile。传给构建命令 `package --sign "$IDENTITY" --profile "$PROFILE"` 后才能安装复验。 |

同一场景的真实合成截图：[浏览器](nsh-conformance/web.png) · [macOS](nsh-conformance/macos.png) · [iOS 模拟器](nsh-conformance/ios-simulator.png)。原始记录在 `.nsh-cache/evidence/`：`web.json`、`mac-pinyin.txt`、`mac-final-run.txt`、`ios.stderr`、`ios-final-run.txt`、`ios-landscape.png`、`{mac,ios}-present.txt`。本次 GPU 上传是每 surface 创建一张 2×2 R8 纹理，绘制时写 16 字节 uniform；Native JS 提交标量，跨线程交换一个完整原子 pose，不传屏幕像素。插件本身没有 readback。采样只证实样本走了共享表面，不能推出所有帧都没有平台回读、驱动拷贝或跳帧。

## F3：相同二进制与替代路径

```sh
node scripts/nsh/probe.mjs wasm native       # NSH headless，但应用代码在 QuickJS VM，不是 Node
node scripts/nsh/probe.mjs wasm web          # 打开 http://127.0.0.1:4178/wasm/Probe/
node scripts/nsh/probe.mjs recast-aot native # 可选实验，要求 Binaryen wasm2js 133
# 同一测试文件可在真实平台 runner 重跑；cwd 切到生成的探针工程：
# <release>/bin/nsh test probe.test.tsx --target macos -v
# <release>/bin/nsh test probe.test.tsx --target ios --device <simulator-UDID> -v
```

`F3_RESULT` 是判据；探针测试进程成功仅表示完成记录。独立 `.wasm` 与 compat glue 内嵌字节 SHA256 相同（`embedded-wasm.txt`）：

| 已锁定库               | SHA256                                                             | Chromium：20 次建立、步进/查询、销毁                      | Native QuickJS（headless、AppKit、iOS 模拟器）                      |
| ---------------------- | ------------------------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------- |
| Rapier2D compat 0.20.0 | `9cc0885ce9d3dfb96ef9e95db2c8fdfb355ee8d3c4e5229081605f57cb3c1dbd` | 接触 1 次、射线命中 ground/marker，最终 y=0.27493009      | **失败**：实际初始化抛 `ReferenceError: WebAssembly is not defined` |
| Rapier3D compat 0.20.0 | `4d621b86d803ce9922ac44c1829902f1b60fd02d3c8b364e05374938af15ead4` | 高速 CCD 球未穿地，接触 1 次、同样命中，y=0.27493018      | **失败**，同上                                                      |
| Recast 0.43.1          | `008696e1a67df34aa3c830417a520034a2a358c838fc631084681f7f8f1f7a38` | 烘焙 9 多边形、3 个直线路点，禁行后 `start-unprojectable` | **失败**：原 backend 报初始化失败，cause 为缺少 WebAssembly         |

候选只试一种：Binaryen 把**同一 Recast 二进制**预编译为 JS，在构建时通过原 Emscripten `instantiateWasm` 钩子装配。不是 QuickJS 原生运行 WASM，不向全局挂假的 WebAssembly，也不是另一套 gameplay/backend。仍由 `@gamekits/navigation-recast` 烘焙、加载和查询。20 次释放重建：全部路点坐标、禁行结果、多边形数和 Web WASM 深相等。AppKit 样本 p95 35.0 ms；iOS 模拟器 29.1 ms；Web WASM 0.9 ms。这是每轮含烘焙、重建、查询、释放的 wall time，不是每帧预算；未测真机、RSS 回落、大场景和全部导航协议。Rapier 尚无已验证 Native 替代。原始结果为 `f3-{wasm,recast-aot}-{native,appkit,simulator}.txt`、`f3-web.json`、`f3-compare.txt`。

## 定向复查

- `node scripts/nsh/build.mjs survey web test --browser '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'` 与 `node scripts/nsh/build.mjs survey macos test`：HUD/点选、笔记/模态、销毁/重新接入，Chrome 与 AppKit 各 3/3 通过，见 `nsh-test-web.txt`、`mac-controls-test.txt`。AppKit 另一次冷启动构建超时，未产生测试结果；不计为通过。
- `corepack pnpm exec tsc -p fixtures/nsh-conformance/tsconfig.json --noEmit` 和 `corepack pnpm exec oxfmt --check packages/nsh-ui scripts/nsh fixtures/nsh-conformance` 通过。没有以旧 App 全量测试代替这些验证。
- 在可见活动页比较间隔至少 450 ms 的中心 500×300 区域，旋转时变化、暂停时零变化（`frame-change.txt`）。Mac 实际窗口从 760×592 改到 685×539 后，点舞台中心仍只选中一次。再次切入 Mac 窗口，`survey.stop 1357` 对应 `survey.start 1357`（`mac-resize.txt`、`mac-final-run.txt`）。
- 可携带的证据包 `.nsh-cache/nsh-conformance-evidence.tar.gz` 包含八份构建记录、产物/入口哈希、输入日志、同场景截图、GPU 采样摘要及三类原生 VM 的实际探针结果。

## F4/F5 的决定

F1 首批图形烟测通过，F2 已测操作通过，**F2 全门禁和 F3 整体未过**。没有测手柄、多指、VoiceOver、全浏览器/降级、长时帧耗、完整的高 DPI 切换和真机。不能用模拟器包、无签名设备包或 Recast 子集结果放行迁移。先决定是否维护独立的原生 Rapier backend／无 JIT 执行器，并在真机对同一 replay、释放和吞吐给出预算；否则评估整包 WebView 或保留 Web，不建立第二套 UI。服务 F4 仍需音频设备、存档耐久性与内容验证；F5 仍需每平台实机和正式包。本轮没有迁移任何 `apps/*`，没有推送、开 PR 或发布。

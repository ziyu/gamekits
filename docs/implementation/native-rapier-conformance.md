# 原生 Rapier 与 Web WASM 的同源夹具对照

状态：Closed。**原生 Rapier F3 在已测的 2D/3D 契约子集通过；不代表完整 Sandbox 替换、iPhone 真机或发货门禁通过。** 起点 `bd22cd78819e19f6510dc62ed38fbb363bc3e1d8`，未迁移 `apps/*`。物理与绘制是独立的装配选项，见 [ADR 0069](../adr/0069-native-rapier-scenes.md)。

原 Sandbox 角色、战斗和多人投射体消费路径的后续验证见[物理回归矩阵](sandbox-physics-parity.md)。本文以下限制和测量仅对应本次历史基线。

## 固定的实际实现

| 组件                                | 固定依据                                                                                                                                                                                                                        | 选择及差异                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NSH                                 | `v0.9.0` / `24aaed6cad66d4456cbaae5145694dd9c1aafae0`                                                                                                                                                                           | AppKit 应用 VM 直接同步调用 Rust；没有伪 `WebAssembly`、第二个 VM 或第二个 physics loop。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| npm `@dimforge/rapier{2,3}d-compat` | 两个 [npm 版本](https://registry.npmjs.org/@dimforge%2Frapier3d-compat/0.20.0) 都是 `0.20.0`，`gitHead=3e12c2679cb1940a876bde93af9cec0cf2f57944`                                                                                | 这是 **dimforge/rapier 单仓**的 [v0.35.1 源](https://github.com/dimforge/rapier/tree/3e12c2679cb1940a876bde93af9cec0cf2f57944)，不是同名 `rapier.js` 分支。WASM SHA256：2D `9cc0885ce9d3dfb96ef9e95db2c8fdfb355ee8d3c4e5229081605f57cb3c1dbd`，3D `4d621b86d803ce9922ac44c1829902f1b60fd02d3c8b364e05374938af15ead4`。                                                                                                                                                                                                                                                                                  |
| Rust `rapier2d` / `rapier3d`        | 两个 crate 均固定 `=0.35.1`。crate `.cargo_vcs_info.json` 与 npm gitHead 一致；虽然含 `dirty:true`，对发布 3D crate 的 `src/` 与固定上游 `src/` 做了目录 diff，无差异。                                                         | [绑定模板](https://github.com/dimforge/rapier/blob/3e12c2679cb1940a876bde93af9cec0cf2f57944/typescript/builds/prepare_builds/templates/Cargo.toml.tera) 的兼容范围不是精确版本；[workspace patch](https://github.com/dimforge/rapier/blob/3e12c2679cb1940a876bde93af9cec0cf2f57944/typescript/Cargo.toml) 指回仓内 solver。普通 compat 与 Rust 均为 f32，2D 有默认 `block-solver`，3D 无；原生开启 `serde-serialize`，不启用 parallel、enhanced-determinism、simd8。WASM wrapper 还使用 profiler、debug-render、wasm-bindgen、wasm-opt；本地 crate 不需要这两个工具 feature。并非相同机器码或位确定性。 |
| Parry 与数学依赖                    | 原生 lock 与编入 WASM 的源路径：`parry2d/3d 0.30.2`、`glamx 0.3.0`、`glam 0.33.3`、`nalgebra 0.35.0`。Parry 的 crate 元数据与 [v0.30.2](https://github.com/dimforge/parry/tree/1be4b1a7cd0a090bd7efb1207b7bc0d453f4132e) 一致。 | WASM 中的版本字符串和发布来源不是逐指令等价证明，以实际回放为准。源码模板里的额外 Parry `0.29` 约束不能覆盖 solver 本身的 `0.30.2` 依赖。                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

两端均用 `IntegrationParameters::default()`：1/60 秒，4 次 solver iteration，1 次 internal PGS、1 次 stabilization、1 个 CCD substep，warm-start 系数和 length unit 为 1。场景指定重力 −9.81、薄地板厚 0.15、球半径 0.2、CCD 初速 −150；材质使用 compat 默认 friction 0.5、restitution 0、density 1。fixed tick 由同一 TS 驱动，不使用 GPU 帧时间作为求解结果。

## 复现

使用[原工作树引导步骤](nsh-viewport-conformance.md#复现和试玩)与本地 Rust 1.97.0、Xcode 27.0。用 `corepack pnpm install --frozen-lockfile` 安装 JS 依赖。

```sh
# 同一 App 模块；Web 用原 WASM，macOS 与 iOS 模拟器用同一共享插件
for app in survey relay; do
  for target in web macos ios-simulator; do node scripts/nsh/build.mjs "$app" "$target" || exit 1; done
done
python3 -m http.server 4178 --bind 127.0.0.1 --directory .nsh-cache/out/web
# 另一个 shell：
open .nsh-cache/out/macos/Survey.app
RAPIER_EVIDENCE=.nsh-cache/f3-final node scripts/nsh/replay.mjs run
node scripts/nsh/build.mjs survey web test --browser '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
node scripts/nsh/build.mjs survey macos test
node scripts/nsh/probe.mjs recast-aot native
corepack pnpm exec tsc -p fixtures/nsh-conformance/tsconfig.json --noEmit
corepack pnpm exec tsc -p packages/physics-rapier-native/tsconfig.json --noEmit
corepack pnpm exec oxfmt --check fixtures/nsh-conformance packages/physics-rapier-native scripts/nsh
```

[试玩 Survey](http://127.0.0.1:4178/Survey/) · [Relay](http://127.0.0.1:4178/Relay/) · [5 秒实际互动录屏](native-rapier/web-controls.mp4) · [Web](native-rapier/web.png) / [Apple Silicon Mac](native-rapier/macos.png) / [iOS 模拟器](native-rapier/ios-simulator.png)。点击「投放探针」令 2D 动态球带向下速度从 2 m 落向地板；HUD 显示 solver 高度及累计 enter。3D 网格角度来自动态刚体，点击以带 filter 的 Rapier ray 做选择。HUD 不穿透，暂停不 step；重新接入重建两套维度的场景。图上累计接触不同是两份人工操作时间不同，不用于数值比对。

## 比较口径与桥接成本

`fixtures/nsh-conformance/probes/rapier-replay.ts` 通过既有 `PhysicsBackendAdapter` 创建同 seed 的场景，记录逐 tick 输入、body ID、位置/速度/旋转/角速度、sleeping、事件及 ray 命中。未排序接触事件或对调 collider A/B；用引擎的 distance 排序比较 all-ray。轨迹含屏蔽碰撞的实体及 sensor，closest ray 应只有 `weight.shell`，而不过滤能命中 `ignored` 和 `antenna`。一个步长可越过整个地板，须有真实接触且球不能落到地板下方。

- **同端 checkpoint**：tick 12 正在接触时捕获 backend bytes 和稳定 ID 表，13 施加冲量；修改 collider 拓扑，拒绝异 backend 标识，再 restore 重放相同输入。原生序列化真正的 Rapier world（含 broad/narrow phase、islands），不从 pose 假装还原接触缓存。字节是维度、版本、backend 私有，不与 WASM 互读，也不是正式存档。
- **跨端应用状态**：只在明确的空中 tick 22 导出 plain TS JSON。比较脚本把 Web 导出的实际文件送入 macOS 的新世界，再把 Mac 导出的文件送回浏览器，分别继续到 tick 42，中途再次施加速度。不能推广到接触中的岛、关节、休眠堆栈、网络回滚或不同版本的数据迁移。
- **独立依赖**：两个 fixture 都用同一个 TSX 和模块；目标图中 Web 有 2 个 compat JS 输入，每个 Native 图有 0 个。`gamekits-nsh/physics-rapier` 的单独消费图有两个 Rapier solver **没有 wgpu**。`native/gamekits-rapier` 没有窗口、NSH、GPU 或 gameplay 依赖。
- **传输**：创建/修改按序入 VM 侧可复用命令缓冲；同一世界每次 `step()` 调 `advance` 一次。标准交互夹具活跃时两个世界共 2 次 physics 调用/模拟 tick；图形提交走原独立通道。离散 ray 另 1 次，读取未 flush 的修改需要额外 `advance`；无逐实体 `get` 跨桥。NSH 在引擎线程将 Uint8Array 复制进 `Vec<u8>`，Rust 编码结果、QuickJS 复制成新的 Uint8Array；物理这条路径跨线程复制 **0 次**，不是跨语言零拷贝。快照和建立/释放不在热路径。每次 N 个速度 patch 输入 20N B；输出 12 B header + 每个 body（含固定地板）60 B + 每个 contact 12 B。
- **计量**：同一世界 1/16/64 个动态刚体落在固定地板上，逐实体下发交替横向速度；预热 32 tick，32 个测量块、每块 32 tick。p50/p95 是块均值的分位数（避免浏览器计时分辨率淹没小输入），不是单帧尾延迟保证。`nativeCallMs` 是整次同步 bridge wall time（含拷贝、Rust solver 和编码）；`solverMs` 是其中单独计量的 solver 段。浏览器无 NSH 物理桥，不把它的 WASM 调用误计为零开销。性能不据此承诺发货。

## 实际结果（M2 Max / macOS 27.2.1）

| 目标                               | 运行与证明                                                                                                                                                                                      | 结论                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Chromium / Web                     | 两个 App 构建并显示各自标题；真实 WASM、GPU、键盘持键/失焦清理、中文 composition 提交、模态隔离和物理交互；3/3 定向 UI 检查。                                                                   | 夹具通过                                    |
| AppKit / arm64 Mac                 | 两个 App 均启动；同一 TSX 投放、选中、变色、暂停、断开/重接，Metal Bgra8Unorm、scale 2。真实 QuickJS→Rust 求解与跨端 replay；3/3 定向 UI 检查。                                                 | 夹具通过                                    |
| iPhone 18 Pro / iOS 27.0 Simulator | 两个 arm64 模拟器包安装、启动；UIKit 截图和可访问性树显示真实球已落到 0.25 m、接触计数 1，GPU surface 1098×1701、scale 3。此轮通用点击工具报告 Device Hub 接管输入，未把被拒绝的 tap 算作成功。 | 启动、绘制、2D 接触补证；不并入桌面回放计量 |
| iPhone 真机                        | `devicectl` 仅有 simulated，签名身份 0。需配对已解锁且启用 Developer Mode 的 iPhone、有效开发签名和覆盖设备及 bundle ID 的 profile。                                                            | 未测                                        |

两维均在 tick 2/14/30 出现 ground–weight.shell 的 enter/exit/enter；稳定 ID、事件顺序和过滤射线一致。CCD 首步高度 0.195 m，未越过薄板。逐字段比较 2,321 个数值、1,732 个离散叶子（包含同端及跨端分支），最大绝对差 `1.38283e-5`，预设绝对容差 `1e-4`。20 次新建/销毁 **每个维度**：原生实测 live `[world,body,collider]` 从 `[1,3,4]` 回到 `[0,0,0]`；Web 的 scene owner 计数从 `[3,4]` 回到 `[0,0]`，不是 WASM/RSS 回收量。WASM 快照 2D/3D 为 3,855/4,594 B，原生为 3,863/4,602 B，大小接近不证明互读。Recast AOT 20 次：9 多边形、3 路点、禁行后 `start-unprojectable`，与原基线一致；不扩张导航门禁。

| 维度 / 动态体数 | Web fixed p50 / p95 (ms) | Mac fixed p50 / p95 (ms) | Mac 整次 native call p50 / p95 (ms) | Mac solver p50 / p95 (ms) | 输入 / 输出 B |
| --------------- | -----------------------: | -----------------------: | ----------------------------------: | ------------------------: | ------------: |
| 2D / 1          |            .0125 / .0250 |            .0043 / .0118 |                       .0024 / .0055 |             .0019 / .0046 |      20 / 132 |
| 2D / 16         |            .0187 / .0531 |            .0199 / .0257 |                       .0063 / .0103 |             .0049 / .0076 |   320 / 1,032 |
| 2D / 64         |            .0531 / .0844 |            .0737 / .0900 |                       .0232 / .0313 |             .0193 / .0262 | 1,280 / 3,912 |
| 3D / 1          |            .0187 / .0469 |            .0048 / .0050 |                       .0029 / .0030 |             .0025 / .0025 |      20 / 132 |
| 3D / 16         |            .0375 / .1000 |            .0234 / .0292 |                       .0100 / .0127 |             .0085 / .0109 |   320 / 1,032 |
| 3D / 64         |            .1187 / .1687 |            .0919 / .1080 |                       .0416 / .0527 |             .0374 / .0467 | 1,280 / 3,912 |

原始 JSON（含每轮采样和 20 轮计数）：[Web 首次](native-rapier/web.json)、[Mac 吃 Web 快照](native-rapier/macos.json)、[Web 吃 Mac 快照](native-rapier/web-return.json)、[比较摘要](native-rapier/comparison-macos.json)。离线复查已有证据：`RAPIER_EVIDENCE=docs/implementation/native-rapier node scripts/nsh/replay.mjs compare`。原始本机包、CLI 日志、完整依赖树及签名/设备探测在 `.nsh-cache/out/`、`.nsh-cache/f3-final/`。本机 runner 的 Rust Cargo.lock SHA256 为 `771dac48e23b72891a22f5e6fe1e026a06faeb33ec6617b748523ccf0c0319c0`。

本机证据包 `.nsh-cache/f3-rapier-evidence.tar.gz` 含构建记录、Chrome/AppKit 测试日志、导入的实际 portable JSON、输入和 GPU/设备记录、依赖树、采样及原图。定向类型检查和格式检查通过；未运行与夹具无关的整仓 suite。

## 范围

私有后端支持动态/固定/位置型运动学体，ball/box/capsule collider、sensor、material、位掩码和命名组，以及批量变换/速度、冲量、离散接触、射线、私有 checkpoint；只把 `raycast` 声明为可用 query。不是公开 `@gamekits/physics-rapier{2,3}d` 的完整替代：未接 shape-cast/overlap/point/bounds/check、polygon/polyline/mesh、locked axes 等；未覆盖完整 conformance、持续的 native 内存/热降频或多平台性能。真 iPhone 未连接且签名身份 0，不用模拟器顶替。F4/F5、文件存档和现有应用迁移不在本次改动中。

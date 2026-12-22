# Sandbox 物理门禁：原 Rapier WASM 与 NSH / Rust

状态：Closed（桌面物理对照）。**原 Sandbox 三个实际选用 Rapier 的场景，在本次同输入回放中通过。** Chromium 与 Apple Silicon / AppKit 各跑了真实 solver；九组比较、3,697 个数值及 1,774 个离散叶子，没有超差或顺序差异。不是八场景整 App 迁移，不是 iPhone 或发货许可。

## 基准和运行边界

- 起点 `67e90f8ebb8e0243b70b7929757742fcb93bf3c5`；GameKits 主线基准 `451c53657cbd2ecb9cef4d27c4a4179fee2e153a`。原 `physics-core` / Rapier2D / Rapier3D 包目录的 Git tree 分别为 `92bdbad3db9e430aa6487656cbf884fa3e13094f`、`9d078c6023951af9b10235773395d00866df466b`、`e056209cc4ad52c9d4252a84fd6aa768903ccb7b`。角色 / 战斗 / 多人投射体三个场景 tree 分别为 `3a93588a253b0f49cd6bd447a706fca8f8b47911`、`39a7003391e9031cd538a763a5f6e5086dc599b5`、`44619fd1d2804045eec4c488963489867047b45a`。没有改 `apps/*`、公开后端或原 pnpm lock。
- 实跑 NSH `0.9.0` / `24aaed6`，npm compat `0.20.0`、Rust Rapier `=0.35.1` 均源自 `dimforge/rapier@3e12c2679cb1940a876bde93af9cec0cf2f57944`。两份 WASM 的 SHA256、数值精度、Parry / 构建 feature 差异沿用[冻结基准](native-rapier-conformance.md#固定的实际实现)。本次重复核对 WASM 摘要；新原生依赖只有已在 lock 中的 `crc32fast` 的直接引用。
- `fixtures/nsh-conformance/sandbox/` 驱动原 `createCharacterControllerLab`、Combat Range 的 data/controller/bootstrap/presentation + GAS/Physics/Combat modules，以及 `createMultiplayerProjectileLabRuntime`（三个真实 loopback peer）。测试只投送操作、观测公开状态和计量，不把求解、伤害或预测写成另一份。Web 用原 WASM；Mac 的 NSH 应用 VM 同步调用共享插件。只在 Native 的本回放 profile 为用到的 plain data、Map/Set、buffer/Uint8Array 注入模块局部 clone；不安装伪浏览器全局函数。
- native/gamekits-rapier 只有求解与二进制边界；native/gamekits-nsh 只暴露宿主接口。单独 `physics-rapier` 的 `cargo tree` 有 rapier2d/3d、没有 wgpu、viewport-wgpu、egui。游戏 UI、物理、GPU 仍独立选择；AI Lab 原 profile 用 memory physics，不把它改成 Rapier 来扩大通过数。

## 消费矩阵

以下列的每种行为，使用 `scripts/nsh/replay.mjs sandbox compare` 比较两份 app VM 输出。**已测**不等于任意 inputs 或第三方 native escape hatch 均可替换。

| 维度、契约                    | 原 Web 消费方与既有行为                                                                                                                                         | Native 路径和对照结果                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2D / 3D body commands         | `physics-core/testing` 的同一份八项断言：缺 body、非动态体、线/角冲量、偏心冲量、wake/preserve、checkpoint 续跑及 capability                                    | 两个目标直接执行原 helper；原生批处理通过。位置型 kinematic 的 next target 与立即 teleport 分开；另测 rotation、offset、sleep→preserve→wake。                                                                                                                                                                                                                                                                                                          |
| 2D / 3D 查询                  | 场景使用 closest sweep、ray/overlap/check；后端原测试另有 point / bounds。保留 ID、sensor、命中点/法线/距离/fraction、模式、排序及数量                          | `query.ts` 将选项打成一次查询，Rust 调 Rapier/Parry；维度各有 11 个显式请求，另测形状、补丁及销毁。包括倒序 AABB、include/ignore、命名组和位掩码、指定 sensor、offset、closest/all、带 targetDistance 的扫掠。原 Web 的保守 AABB 不应用 trigger flags，因此 bounds/exclude 仍返回 `radar.co`；没有把它“修正”成另一种行为。                                                                                                                             |
| 形状、轴与销毁                | 2D circle / 3D sphere，box、capsule；协议的 polygon 取凸包，polyline 取线；角色锁 X/Z 旋转。Projectile world 有质量、阻尼、CCD 与材质 combine                   | 两维用真实 hull、polyline 进行命中；`locked` 的 y 平动为零，冲量的自由轴仍移动；禁用、挪动、改 sensor/mask、重启用、销毁与复用逻辑 ID 均对照。`mesh(assetId)`、`custom`、shape-cast `all` 在原 Web 和 Native 都显式失败。未实现资源 ID 到三角网格的暗中转换。                                                                                                                                                                                          |
| 3D Character Controller Lab   | 原 27 个 course 对象、原 motor 和 fixed step：平地、斜坡、三级台阶和平台、撞墙起跳、低顶拒绝下潜、开阔处下潜、stagger/recovery、外力、coyote 和 144 Hz 输入缓冲 | 平台上 **50 tick** 同时命中 `moving-platform` 且继承非零横向速度。两端 908 次 shape-cast、873 次 ray、11 次 check；比较 106 个采样、50 次模式/地面切换、27 个含接触事件的 tick（保留事件原顺序）。角色绝对容差 0.002，实测最大差 0。                                                                                                                                                                                                                   |
| 2D Combat Range               | 原射程、关系、ability、GAS、障碍和范围定义；近战、射线、AOE、治疗、掩体、飞行投射体                                                                             | 两端 2 overlap、14 ray。近战/命中打至 82 HP；AOE 击中原三名敌人；治疗 64→80；掩体命中 `sandbox.combat-range.collider.cover-wall` 且未伤敌；飞行投射体在 12 tick 后结算。命中 ID/顺序、受击/治疗和 cue 相同，容差 0.0001，实测差 0。                                                                                                                                                                                                                    |
| 2D Multiplayer Projectile Lab | 原五个武器定义，240 ms 延迟，owner→authority→remote；180 ms 故障注入，600 ms 下发射后 reset                                                                     | 比较 13 个时点、715 次 sweep 和 896 次 ray；步枪 23 伤、plasma 44、scattergun 22，火箭本次输入未伤敌；`gravity-ricochet` 产生刚体接触、46 伤、靶 x=104→104.831，正常组累计重演 155 tick。故障步枪 owner x≈100.620、authority x≈64.720；刚体故障组记录 corrections 和重演，最后一次 island 状态为 confirmed。第 11 代三 peer 无 pending/残余 shot；这不是传输端 stale counter 必须非零的测试。ID、伤害、命中、纠正及结果轨迹一致，容差 0.01，实测差 0。 |
| 2D / 3D 接触岛回滚            | 3 个动态箱在固定地面产生 3 个持续接触，tick 32 捕获；冲量后逐 tick 记录 24 步所有动态体和事件                                                                   | 双端分别还原自己的完整 solver、broad/narrow phase、岛和 ID 表；同端两个分支逐值相同。两个 NSH profile 对 foreign、wrong scene、截断、元数据/solver/校验区损坏六种输入均拒绝；拒绝后再跑一段轨迹，与未受损分支一致。双端 2D 最大差 0；3D 为 2.28×10⁻¹³，容差 0.0001。                                                                                                                                                                                   |

原生快照 v2 是同端可信回滚格式，不兼容 v1。原 Web adapter 没有快照校验，切换 world 后才逐个解析私有 handle；为不改既有公开包，NSH Web profile 在调用原 restore 前验证 FNV-1a 校验值，覆盖原始 solver 字节和 JSON 领域元数据。两端校验仅防意外损坏，不是对外部文件的认证。`sandbox compare` 同时逐值检查[加校验之前的原 Web 基准](sandbox-physics/unsealed-web-baseline.json)：全部九组保持原结果，只有新增拒绝测试列表不参与该基准比较。非 JSON 业务对象、接触中的跨后端恢复、关节业务接口、任意三角网格、全局确定性、第三方 WASM/Rust 对象互换均不在保证内。

## 状态续接、资源和开销

独立重复既有 CCD/可移植回放：Web→Mac→Web 仅交换空中场景 plain TS 状态，回放另比同端 checkpoint；2,321 数值、1,732 离散叶子，最大差 0.00001383（容差 0.0001），不与接触岛混报。Native 每维各 20 轮建销均从 `[world,body,collider]=[1,1,1]` 到 `[0,0,0]`；Web 检查 owner body/collider 清零，不是 JS heap/RSS 证明。

每次 `scene.step()` 只做一次 `advance`，不是每个**游戏 tick 总共一次**跨桥。场景还会查询、flush 修改、capture/restore。角色所有 917 次 step 共 917 次 step 内调用，整个场景 3,618 次；Combat 为 13 / 133；多人投射体为 3,388 / 8,380。统计不含构造、dispose 和独立 counts 采样。命令/返回缓冲跨 VM 边界复制、没有每实体 IPC 或去渲染线程取结果。

M2 Max / macOS 27.2.1；预热 32 step 后，角色 Mac 单步 p50/p95 为 0.010/0.023 ms，同步调用 0.009/0.020 ms（885 样本）；多人投射体 0.004/0.007 ms、同步调用 0.002/0.005 ms（3,356 样本）。这两组 Chromium 单步 p95 均约 0.1 ms，p50 低于时钟分辨率。Combat 只有 13 step，没有可报的热身后分位数。这里测的是 `PhysicsScene.step` 而非完整游戏帧；核验 checkpoint 时还要线性扫描其 solver 字节与元数据，未计入 step p95。

| 独立受控负载（32×32 tick 块，毫秒；块均值 p95） |              1 动态体 |                    16 |                    64 |
| ----------------------------------------------- | --------------------: | --------------------: | --------------------: |
| 2D Web step / Mac step / Mac 同步调用           | .0375 / .0043 / .0024 | .0188 / .0222 / .0073 | .0875 / .0780 / .0247 |
| 3D Web step / Mac step / Mac 同步调用           | .0219 / .0051 / .0032 | .0688 / .0260 / .0110 | .1688 / .0940 / .0423 |

## 复现和证据

准备环境沿用[工作树本地 bootstrap](nsh-viewport-conformance.md#复现和试玩)。只有 Apple Native 构建使用系统 `lockf`：NSH CLI 在共享 `CARGO_TARGET_DIR` 写同名 test host；原先并发的 physics-only 构建可在多用例 UI 测试中间覆盖带 viewport 的 host，导致 `Could not find export 'Frames'`。现在整个 native 构建/测试持锁，两个回放模式的生成目录也独立；Web 不获取原生锁。

```sh
export RAPIER_EVIDENCE=.nsh-cache/sandbox-gate
node scripts/nsh/replay.mjs sandbox web
node scripts/nsh/replay.mjs sandbox macos
node scripts/nsh/replay.mjs sandbox compare
node scripts/nsh/replay.mjs run                  # 基线 CCD、空中续接、规模计量
corepack pnpm exec vitest run apps/sandbox/src/scenes/{character-controller-lab/character-controller-lab,combat/combat-range,multiplayer-projectile-lab/multiplayer-projectile-lab}.test.ts packages/physics-rapier{2d,3d}/test/*.test.ts
for app in survey relay; do
  node scripts/nsh/build.mjs "$app" web
  node scripts/nsh/build.mjs "$app" macos
  node scripts/nsh/build.mjs "$app" web test --browser '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  node scripts/nsh/build.mjs "$app" macos test
done
corepack pnpm exec tsc -p fixtures/nsh-conformance/tsconfig.json --noEmit
corepack pnpm exec tsc -p packages/physics-rapier-native/tsconfig.json --noEmit
corepack pnpm exec oxfmt --check fixtures/nsh-conformance packages/physics-rapier-native scripts/nsh
```

[Web 原场景输出](sandbox-physics/sandbox-web.json) · [Mac 原场景输出](sandbox-physics/sandbox-macos.json) · [逐项差异](sandbox-physics/sandbox-comparison.json) · [CCD/续接对照](sandbox-physics/comparison-macos.json) · [Web](sandbox-physics/web.json) / [Mac](sandbox-physics/macos.json) / [回到 Web](sandbox-physics/web-return.json) 的逐步和计量原始数据。无需设备即可复查：`RAPIER_EVIDENCE=docs/implementation/sandbox-physics node scripts/nsh/replay.mjs sandbox compare`；同样设定 `RAPIER_EVIDENCE` 后用 `node scripts/nsh/replay.mjs compare` 复核 CCD/续接。

本机启动：`python3 -m http.server 4178 --bind 127.0.0.1 --directory .nsh-cache/out/web`，打开 [Survey](http://127.0.0.1:4178/Survey/) 或 [Relay](http://127.0.0.1:4178/Relay/)；AppKit 用 `open .nsh-cache/out/macos/{Survey,Relay}.app`。两个 App 不带 Rust，不必启动或迁移 Sandbox 来复查。截图：[Web 选中/暂停](sandbox-physics/survey-web.png) · [AppKit 选中/暂停](sandbox-physics/survey-macos.png)。两张人工图不是同步物理轨迹。

原场景及原 adapter 的 10 个定向 Vitest 文件 **36/36**。Survey/Web、Relay/Web、Survey/AppKit、Relay/AppKit 各 **3/3**：HUD 不穿透、中文文本进模态、断开重连。Web 实际按住方向键出现「转向」，不松键转到文本框即回「待命」，模态读回「双端复核」。AppKit 自动操作外，前台 [Relay 原生截图](sandbox-physics/relay-macos.png) 记录探针落至 0.25 m、接触 1。一次后台 Survey 尝试在 6 秒内未等到接触更新，不计作后台持续 tick 或 OS 恢复通过。两项定向 tsc、TS/JS 格式和 Rust 格式检查通过；没有运行全仓 suite。原始 NSH CLI、焦点、依赖、设备和失败重试记录在 `.nsh-cache/sandbox-gate/`；整理包为 `.nsh-cache/sandbox-physics-evidence.tar.gz`。

GitNexus 对工作树报告 CRITICAL（52 个符号、1,102 个可能受影响流程，含大量同名 `Checkpoint`）；不能从图推出全仓无回归。实际入口依赖图中 Web 有两份 compat、零个原生适配模块；AppKit 无 compat、无 React DOM/egui。该门禁以冻结的 Web 原始输出和实际双端消费路径为准。

设备范围：Web 和 Apple Silicon 原生；未在本次修改上重测 iOS 模拟器。真机探测只有 simulated，签名身份 0；真 iPhone、Android、Windows、Linux、长时内存/热降频均未测。不解锁 F4/F5、正式存档、现有 App 迁移或发布。

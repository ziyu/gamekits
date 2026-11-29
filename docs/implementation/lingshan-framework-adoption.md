# Lingshan 全面接入 GameKits

日期：2026-11-29。

状态：首批框架基础改造已完成；第二批推进领域内容契约、真实恢复会话与编辑器消费，并补齐发布类型检查和世界释放。全量发布仍受 Colyseus SDK 上游声明错误阻塞，不能把已通过的领域消费路径等同于全部包可发布。

首批基准：GameKits `96c6ad65182675356703f21d141721921c8281e4`。首批仅修改 GameKits；第二批在各自仓库推进 LingshanCore 与两个编辑器，领域私有实现仍留在其所属仓库。各批均通过可审阅分支交付，不直接发布 npm。

## 目标与所有权

长期目标是让 Lingshan 的通用基础能力由 GameKits 提供。LingshanCore 保留修仙规则、角色/战斗内容 schema、业务模块和兼容迁移。游戏、角色编辑器和战斗编辑器消费相同的领域契约和框架运行时；预览与正式游戏的区别应来自内容、控制入口和表现设置，而不是各自实现一套规则。

| 所有者       | 应拥有的内容                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------- |
| GameKits     | AppHost、World 协议、模拟时钟、数据生命周期、通用 GAS/TCA/Combat、导航/物理/动画协议、Driver、Asset、Save、诊断 |
| LingshanCore | 游戏内容 schema、升级迁移、属性与战斗规则、世界规则、AI 决策、内容到通用模块的编译与装配                        |
| 游戏与编辑器 | 场景装配、输入上下文、UI、编辑体验、发布/预览入口，以及显式的 native 表现扩展                                   |

“全面接入”不要求业务代码不能调用 Three 的 typed native API，也不要求把所有 Lingshan 概念改名搬进框架。它要求通用生命周期和事实来源各有一个所有者：同一会话使用一个 World、一条模拟时间线、一套内容发布协议和一条资源释放链路。

## 首批改造与验收位置

长期契约见 [ADR 0060](../adr/0060-composable-runtime-foundations.md) 及各模块文档。

| 缺口                                         | 本批实现                                                                                | 直接验收                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 编辑后只能清空重载数据，跨包引用无法一起提交 | 原子 register/replace/remove，最终依赖/引用/索引校验，revision，显式 schema migration   | `packages/data/test/`                                                                         |
| 读出定义可绕过校验直接修改                   | 深度隔离和冻结，export/snapshot 编辑副本，拒绝未实现的 patches                          | Data 事务回归；GAS 防御测试使用故意可损坏的测试 provider                                      |
| 模拟依赖 host delta，存档无法保留剩余时间    | opt-in fixed step、预算与 backlog、pause/time scale/step、完整快照、Save codec 校验     | `packages/core/test/`、`packages/game-runtime/test/`、`packages/save/test/clock-save.test.ts` |
| Profiler 错误能打断玩法推进                  | observer 隔离和可选错误通知，system 错误保留已执行步并停止                              | GameRuntime 异常与恢复测试                                                                    |
| 3D camera 只有设计描述                       | renderer-independent 3D controller、投影与射线、Three adapter、标准 module              | Camera 数学测试；与真实 Three projection/Raycaster 对照                                       |
| 动画命令不实际播放                           | AnimationMixer、Animator frame 采样、weighted/additive 层、显式 host 推进、生命周期清理 | Three 实际变换/骨骼/播放协议测试                                                              |
| 每次对象更新即绘制                           | immediate 兼容默认、同步 batch、manual flush、camera/animation 共享调度                 | 多对象一个提交边界的 render count 测试                                                        |
| 蒙皮实例和模型子节点缺少可靠边界             | skeleton-aware clone、独立实例资源释放、稳定节点路径、歧义拒绝、动画后实例 bounds 失效  | Three 模型实例、挂点及真实 Frustum/SkinnedMesh 对照                                           |
| teardown 异常跳过后续清理                    | 诊断观察者隔离、逐项清理、owned runtime 最终释放、单错原样及多错保留                    | Three teardown 异常与重复 dispose 测试                                                        |

`packages/app-host/test/runtime-foundation.test.ts` 连接真实 Koota、Data、GAS、GameRuntime 和 SaveManager，验证以下具体场景：

1. 相同输入在不同 host frame 切分下具有相同的技能阶段、周期效果和最终 clock snapshot。
2. 带有未消费时间、准备中技能的存档，在独立会话中恢复后得到相同结果；不同执行预算不改变结果。
3. 编辑数据并替换成功后，新会话读到新规则；移除仍被依赖的包失败且 revision/内容不变。
4. 3D camera 不在安装时访问 renderer，按 tick 同步，dispose 后不再响应输入。
5. 标准 AppHost 数据服务整批提交内容；互相引用的包可以一起启动，任一包非法时保持此前注册表不变。

## 接入顺序与完成条件

以下完成条件覆盖全面迁移；第二批的具体推进见文末，不能把一个领域模块或编辑器内容接入视为整条迁移已经结束。每一步应以实际游戏/编辑器 fixture 验收，不能只靠 API 名称对齐。

### 1. 统一领域内容契约

把角色、装备、技能、效果和战斗项目的 canonical schema 放在 LingshanCore；游戏与两个编辑器导入同一个 normalizer/validator。通过 GameKits 的 `schemaVersion` 和显式 migration 处理旧文件，不把 pack 发布版本当作 schema 版本。

完成条件：现有角色文件、嵌入角色的战斗文件、战斗项目均可导入、编辑、导出并再次导入；必要字段没有静默丢失；不支持的未来版本有定位清楚的错误；游戏能消费同一份产物。

### 2. 建立可恢复的统一会话

选择唯一 World 与模拟时间来源，把启动、暂停、单步、销毁和 Save contributors 通过 AppHost/GameRuntime 装配。游戏实体身份、RNG、任务/AI 状态、GAS/TCA、导航、物理和必要世界状态均纳入恢复策略。

完成条件：固定 seed/input 的直接运行与中途保存后独立恢复，在规定的 gameplay 状态上等价；加载失败不会破坏当前会话；重开/重复预览后实体、订阅与资源数量回到预期基线。跨平台浮点确定性另行定义，不能由 fixed step 推断。

### 3. 角色编辑器先接通表现闭环

使用 Three Driver 完成模型加载、骨骼动画、材质编辑、挂点、相机与选择；编辑器继续通过 typed native path 处理后端专属表现。导出协议仍来自 LingshanCore。若实际资产暴露动画蒙版、重定向、root motion 或特殊材质缺口，应以真实资产 fixture 推动对应的 framework contract。

完成条件：真实角色能加载、播放、拖动时间、切换动画/材质和卸载；两份同模型实例的骨骼与材质互不污染；错误资源不会留下半安装状态；预览循环没有重复时钟。

### 4. 战斗编辑器与正式战斗共享执行器

把 Lingshan 战斗规则映射到 GAS/Combat/TCA 能表达的概念；无法忠实表达的规则先用具体案例设计扩展，不为了适配而丢失玩法。预览只改变输入和时间控制，不复制技能执行、伤害计算和状态效果推进。

完成条件：选定代表性战斗，比较旧执行器与新执行器的阶段、命中、属性变化、Buff、死亡和结果；差异必须是明确接受的规则变更。准备中技能、周期效果和取消路径均需覆盖。

### 5. 迁移正式游戏的世界与导航

在真实地图上验证道路、桥梁、建筑入口、门、动态阻挡和不同移动方式。复用 navigation-core 的查询/路径/route/失效协议，再决定需要增强 graph/grid/navmesh 的哪一层。渲染世界、物理世界和导航世界可以有各自 native 表示，但必须由同一份游戏事实更新。

完成条件：代表地图的可达性和动态变更正确，寻路/更新/内存达到实际游戏目标；不能以实验台平面路径通过代替游戏地图验收。

### 6. 收敛旧框架与发布消费路径

在新路径达到行为与性能门槛后逐项删除 LingshanCore 中被取代的通用 runtime。统一正式发布包/锁定版本及编辑器消费方式，避免长期并存的手工 vendor、源码别名和多份依赖。

完成条件：游戏与编辑器各自只有一套受支持的 GameKits 消费入口；没有两个同时推进的 world/clock/combat executor；干净消费者安装与构建通过，并有明确的版本升级和回退记录。

## 本批明确不承诺的内容

- Data 原子提交不自动迁移 live entities、资源、编译缓存或正在执行的技能；需要会话级原子切换时使用独立 candidate session。
- fixed step 不等于完整输入录制、联网 rollback 或跨平台确定性。
- GPU/WebGL 驱动、浏览器模型加载及 Lingshan 的实际美术资产仍须在真实目标环境验收；CPU Three 对照不能替代它们。
- 不自动把整个 LingshanCore 搬进 GameKits，也不在该公共仓库存放游戏私有源码或内容。

## 首批验证记录（历史）

环境：Node 24、仓库锁定的 pnpm 11.1.2。所有性能门槛保留仓库原预算。

| 检查                                                   | 结果                                                                                                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `corepack pnpm build --concurrency=2`                  | 52/52 tasks 通过，包含所有 package 和 app 构建                                                                                                                  |
| `corepack pnpm test --concurrency=2 -- --maxWorkers=2` | 95/95 tasks 通过；48 个包/应用、203 个测试文件共 1,230 项 Vitest 测试通过，另有 5 项 root release-state 测试通过                                                |
| `corepack pnpm lint --concurrency=2`                   | 95/95 tasks 通过，无 errors；保留既有 warnings                                                                                                                  |
| `corepack pnpm format`                                 | 全仓格式检查通过                                                                                                                                                |
| World benchmark 原脚本                                 | 10,000 entities / 5,000 moving；spawn/add 47.39 ms，query/update 23.16 ms，为本环境单次记录，不作跨机器性能保证                                                 |
| Outpost content 原性能预算                             | 149 documents / 247 references / 500 boots；平均 4.7200 ms/boot，小于原 5 ms 门槛，8/8 budgets 通过                                                             |
| 发布产物检查                                           | 原 Release Verify 已完成 43/43 可发布包的重建、tarball 生成及内容/manifest/lockstep 校验                                                                        |
| 定向 tarball 独立消费者                                | 10 个直接 API 包、26 个 GameKits 包闭包使用实际发布 tarball；独立目录和临时 store 安装、runtime smoke、strict TypeScript Bundler smoke 均通过                   |
| 完整 fresh registry install                            | 本环境未完成：离线缓存缺少 Colyseus 间接依赖 `@noble/hashes` 的 metadata；缩小闭包后也缺少 koota 的原始离线 tarball。由 PR 的既有 Release Verify 在联网环境复核 |

全仓回归使用 Turbo 的有效缓存；新改动及依赖受影响的任务重新执行。World benchmark 的 `tsx` CLI 在该环境无法建立 IPC socket，因此使用 `TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx scripts/world-benchmark.ts` 执行同一个脚本。没有修改 benchmark、提高预算或发布 npm 包。

定向消费验证中的外部依赖来自当前已安装的相同版本：koota 0.6.6、Three 0.181.2，满足原声明范围；将它们在临时目录离线重打包，不运行安装钩子、不改仓库依赖版本或全局缓存。所有 GameKits 包仍来自刚构建的实际发布 tarball，没有使用源码 alias。这证明本批产物的公共 API 可被独立消费，不代表完整 fresh registry install 已通过。运行 smoke 覆盖 fixed simulation、保存/恢复 timing、Data 事务与字节隔离、3D camera，以及 Three continuous adapter 的公共出口。

类型消费采用与仓库一致的 ESNext + Bundler、strict + skipLibCheck。额外的 NodeNext 探测未通过：AppHost 当前 `bundleDts=false` 的声明使用无扩展名目录 re-export，导致 `createStandardCamera3DModule` 类型出口无法解析；JS 出口及 Bundler 模式正常。需要直接以 NodeNext 消费类型的应用，应先补齐声明打包兼容，不能把本次 Bundler smoke 当作该模式的验收。

最终源码已重建 GitNexus 索引，`detect_changes(scope: "all")` 完整返回 81 个变更文件、934 个 symbols、74 条受影响 flows，风险为 CRITICAL，`partial=false`、`truncated=false`。重点复核了 Data、Clock/GameRuntime、Save、Animator、Three 和标准 AppHost 的调用范围。当前环境的 FTS 扩展不可用，不影响本次图查询；静态 flow 提取本身仍有上限，动态属性分派和 UNKNOWN 结果通过文本调用链与实际运行测试补证，不能把未列出的调用理解为无影响。

## 第二批：真实消费与生命周期

### 实现边界

- 声明产物按 AST 定位真实相对模块引用，解析到已生成的包内声明后写入 Node 兼容扩展名，并同步调整 declaration map。共享构建脚本进入 Turbo 的全局依赖，避免复用旧声明。发布验收在独立 tarball 项目对公开入口运行 NodeNext 与 Bundler strict 检查，`skipLibCheck=false`。具体策略见 ADR 0061。
- 发布包补齐实际公开类型引用需要的 Three、React 与 Colyseus 环境声明依赖。Rapier 使用官方 0.20.0 包，保留 native 类型身份，并在公开声明显式引入其需要的标准 `esnext.disposable` 类型库；两维 adapter 原有 19 项测试通过。
- Outpost 状态投影的集合参数只约束实际使用的 `keys/delete/set`，不再错误要求 Colyseus `MapSchema` 实现原生 `Map` 的全部迭代器能力；同步算法不变。
- `KootaGameWorld.dispose()` 由创建方显式调用，清理 native world 和 adapter 索引；释放后的旧引用不能访问后来复用的世界 ID。GameRuntime 仍借用注入的 world，所有权见 ADR 0062。
- LingshanCore 统一角色 v5、战斗项目 v3 和历史迁移；原游戏模拟作为真正的 GameKits GameModule/SaveContributor 接入，不创建第二个 Core Runtime。编辑器从同一固定 Core 包消费内容、规范化与战斗执行器，实际角色 envelope 进入战斗预览和导出。

### 真实领域验收

正常安装的独立项目消费 25 个实际 GameKits 候选 tarball 和 Core 包，12 项运行场景、NodeNext 与 Bundler 两种严格类型检查均通过。营造中途存档保留 850 ms 未消费时间，在不同工作预算的独立候选会话恢复后，完整领域状态、命令序号与 RNG 精确延续。损坏或缺失 section、后置 restore、activate、RNG 和 timing 失败均保留当前会话。

该验收实际暴露了原 Koota adapter 缺少释放入口的问题：第 17 次创建失败。修复后，40 次交替成功/失败恢复及 24 次候选安装失败全部归还 world；adapter 自身另有 40 次创建/释放与旧引用隔离回归。独立重构前旧 v1 存档的暂停、倍速、采集、营造全状态结果也通过对比，不使用新实现生成自己的预期值。

角色/战斗 canonical、编辑器操作和 UI 验收保存在所属私有仓库。该进展不代表正式游戏宿主、Three Driver 表现或正式战斗都已完成切换；战斗预览 read-model snapshot 仍不能代替完整续战 checkpoint。

### 第二批全库回归

以下检查在同一最终实现上顺序执行，避免并行构建清理彼此的 `dist`。子任务也使用仓库固定的 pnpm 11.1.2。

| 检查                   | 结果                                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `corepack pnpm build`  | 52/52 tasks 通过                                                                                                                                                  |
| `corepack pnpm test`   | 95/95 tasks 通过；48 个包/应用、203 个文件中的 1,232 项 Vitest 测试通过，另有 11 项 root 测试通过；无失败或跳过                                                   |
| `corepack pnpm lint`   | 95/95 tasks 通过                                                                                                                                                  |
| `corepack pnpm format` | 全仓格式检查通过                                                                                                                                                  |
| world 基准             | 10,000 实体、5,000 移动实体：spawn/add 24.09 ms，query/update 10.06 ms；仅为当前环境单次观测                                                                      |
| Outpost 实际页面       | dev server 与 Colyseus 启动、HTTP 200、React 大厅与操作按钮正常；Chromium/WebGL2，无 page error、console error、请求失败或 Vite error overlay；范围不包含对战流程 |

当前执行环境限制 tsx CLI 的 IPC socket，world 基准使用 `TSX_TSCONFIG_PATH=tsconfig.base.json node --import tsx scripts/world-benchmark.ts` 运行相同脚本，没有修改基准代码或预算。

第二批提交前已重建 GitNexus 索引，并对全部已暂存改动执行 `detect_changes(scope: "all")`；结果无 `partial` 或 `truncated`，检测到的流程风险为 medium。另行检查的 `createKootaWorld` upstream 影响范围为 CRITICAL，已在实现前报告并覆盖生命周期回归。静态流程提取仍存在候选和分支上限，不能把未列出的动态调用视为无影响；声明消费、真实会话和全库测试为其提供运行证据。

### 发布状态

本批不会以 `skipLibCheck`、环境中的第三方声明修改或删除失败包来伪造完整发布通过。Colyseus SDK 的 `HTTP.del` 生成声明存在两处上游 TS2344，普通完整消费者仍会遇到；严格全包 Release Verify 保留该失败。已修复的包、明确标注的定向诊断及上游最小修复建议见 [声明消费验收记录](declaration-consumer-acceptance.md)。

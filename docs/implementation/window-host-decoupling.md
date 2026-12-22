# 窗口应用与宿主解耦评审

状态为 Active。窗口应用已切换到按清单生成的目标入口。下文分别记录宿主迁移、独立背包候选和原始评审范围。

长期分层见[架构设计](../architecture.md#包结构)。决策和调研来源见 [ADR 0076](../adr/0076-window-ui-extension-boundaries.md)，交互与扩展契约见 [UI 模块](../modules/ui.md#共享视图与自定义表现)。

## 宿主解耦

本轮基线为 `a52907b`，其中包含基于 `7c8bfee` 的草案。保留 `src/app/AppShell.tsx`、挂载表、`src/scenes/catalog.ts`、场景目录、资源注入和生产与测试分图。移除整个 `packages/app-kit`，原聚合入口把平台、存档、物理、导航、绘制和 UI 转发到一起，还让应用依赖宿主类型。

- `scripts/nsh/assembly.mjs` 根据声明生成 `@app/profile`、窗口和 UI 绑定。生产 `@app/domain` 来自 `src/app/controller.ts`，测试入口在 `test/test-domain.ts`。两种入口使用同一套绑定规则。实现取舍见 [ADR 0073](../adr/0073-shared-nsh-sandbox-entry.md)。
- Sandbox、Survey、Relay、WindowOnly、Physics2D 使用同一个构建器。Survey 与 Relay 共享场景代码。原生 WGPU 演示的桥和启动代码移到 `apps/wgpu-native-demo/native/ts`，继续使用独立原生桥。
- `apps/sandbox/test/lifecycle-boundary.test.ts` 检查应用源码和窗口生命周期边界。`fixtures/nsh-conformance/verify-graphs.mjs` 在 Web 和 Linux 各五个生产目标生成后核对输入、权限、插件与最小 Cargo 依赖。
- 使用 `sandbox` 的工作区构建先建立包依赖。运行 `corepack pnpm nsh test --app sandbox --target web` 和 Linux 对应命令，覆盖真实场景、固定回放、八场景切换及二十轮回收。验证日志和限制随本轮任务报告保存。

## 独立背包候选

PR #55 基线 `01eb708`。`apps/field-pack` 的生产清单只声明窗口能力。背包、物品图形和操作来自该应用，样例有九个带稳定 ID 的物品堆。Web 与 Linux 使用同一生产入口。启动命令为 `corepack pnpm nsh field-pack web dev`，原生构建使用 `corepack pnpm nsh field-pack linux build`。

- `corepack pnpm exec tsc -p apps/field-pack` 检查无 SDK 的消费端。`apps/field-pack/test/dom-consumer.test.mjs` 用独立 DOM Button 运行生产 `PackActions.tsx`，并检验 DOM 表格的键控节点、焦点、导航、空态和清理。该实现覆盖命令栏及集合契约。
- `corepack pnpm nsh field-pack web test` 和对应的 `linux test` 覆盖拖放与键盘交换、消费冷却、模态输入、焦点恢复和卸载重挂。Gallery 验证两种主题下的恢复操作及 Team 滚动区域最后一项。
- 变更涉及的公开入口及宿主装配决定见 [ADR 0078](../adr/0078-ui-kit-public-entry.md)。

## 原始 UI 评审范围

1. **焦点与生命周期**。从 `packages/ui-core/src/runtime/runtime.ts` 和 `packages/ui-core/test/ui-runtime.test.ts` 开始。`close` 会将当前目标清为 `none`，`unregisterPanel` 会移除面板但没有恢复焦点。覆盖嵌套弹窗、重复打开、非栈顶卸载、迟到的失焦事件、窗口失焦和 `clear`。同时检查 `openPanels[].focused`、`focus()`、缓存快照与通知次数。
2. **两套视图绑定**。`packages/nsh-ui/src/primitives.tsx` 的 `Button` 固定渲染 `label`，`Panel` 的操作区依赖标题。保留文字用法，加入自定义子内容与可替换区域。`TextField` 和 `Modal` 要在关闭、受控隐藏和卸载时释放各自的焦点。`packages/react-ui/src/runtime/components.tsx` 的 `renderPanel` 只替换正文，增加完整外框替换路径，覆盖面板、窗口和弹窗。验证自定义根节点的关闭行为、焦点和键盘操作。
3. **应用扩展与目标装配**。应用声明组件所需的数据与事件，由各目标装配实现。对照 `scripts/nsh/app.mjs`、`build.mjs`、`type-config.mjs` 检查类型与实际构建选择一致。移除一个必需实现时报告目标与能力名称，移除可选实现时执行应用选择的替代表现。基础窗口的依赖图应保持最小。
4. **真实场景**。`apps/abyss-delve/src/ui/AbyssApp.tsx` 的背包展示金币、最近掉落和战斗属性。`recentLoot` 只是标签历史，不能用它模拟可移动物品。验证拖放与键盘移动时使用带稳定物品和格位标识的模型，比较确认一次、取消零次和重排后的选中状态。`CharacterControllerLabView.tsx` 验证角色视口，`TinyCampView.tsx` 验证第二个 GPU 预览、中文备注和简报弹窗。分别检查输入法组合、按键隔离、焦点恢复、视口释放与单一时钟。
5. **决定提取范围**。比较 React 与 NSH 实际复用的行为和类型，按 ADR 0076 的条件决定是否提取独立包。先保留各自的订阅机制和编译器。无需为验证新方案恢复旧聚合入口。

优先运行 `corepack pnpm exec vitest run packages/ui-core/test/ui-runtime.test.ts packages/react-ui/test/react-ui.test.ts packages/nsh-ui/test packages/devtools-ui/test/devtools-ui.test.ts packages/app-host/test/app-host.test.ts`。这些测试不覆盖实际 NSH 控件的全部交互。运行 `corepack pnpm dev:game` 检查背包，通过 `corepack pnpm nsh test --app sandbox --target web` 与 `corepack pnpm nsh test --app sandbox --target linux` 检查窗口应用，补充真实输入法与绘制验证。

## 其余分层建议

- 显式后端实验保留其专用实现。导航网格表示与 Recast 求解器已有独立边界，内存联机后端已有 `MultiplayerBackendAdapter` 协议。
- 另一种 UI 编译器仍需单独验证控件、事件与控制流语义。共享 Web 与 Linux 入口无法覆盖这项验证。
- 输入确认键映射及 DevTools 子路径的发布清单分别跟踪。

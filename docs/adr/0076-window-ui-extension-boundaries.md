# ADR 0076 共享视图的可移植性与应用扩展边界

## 状态

Accepted。采用可选的视图组合与交互协议层。`ui-view` 在本文中指这组职责。独立的 `@gamekits/ui-view` 包、公共 API 和新增 UI 宿主均需另行决策。

## 问题

窗口应用希望复用 TSX，同时保留自由布局、自定义控件、输入法、无障碍、自绘与图形特效。两个目标都使用 NSH 时，编译器可以为 `Each`、`If`、JSX 和响应式表达式提供相同语义。换成其他宿主时，列表项身份、状态更新时机、焦点迁移与清理顺序都可能变化。仅把模块名换成中性名称无法保证这些行为。

如果共享层规定唯一的布局引擎、控件集合、事件模型和动画时钟，应用能使用的能力就会收缩到各宿主的交集。反过来，每增加一种原生控件就扩充公共 API，会让框架长期追随每个 SDK。

## 决策

应用共享业务模型与命令，按组件选择复用范围。`ui-view` 只承载可脱离宿主验证的交互规则、组合约定和扩展契约。应用可直接使用选定的 UI 适配器，无需经过统一控件库。具体交互约束见 [UI 模块](../modules/ui.md#共享视图与自定义表现)。

- `ui-core` 继续拥有面板、命令、焦点和快照。保留 React、NSH 各自的布局、样式、状态订阅和优化方式。已有 React 应用可以继续使用 React 组件树。
- 目标装配入口静态选择实现。共享组件只声明需要的属性、事件和生命周期。应用专属扩展由集成侧实现，允许调用原生 API，但不把宿主句柄、SDK 类型或全局服务查找器交给共享视图。
- 只有多个消费者确实共享一组视图语义、且独立实现能满足相同约定时，才考虑提取独立包。共享视图和对应适配器分别依赖契约。契约不导入具体适配器、目标脚本或第三方 JSX 声明，不托管平台、游戏会话或渲染后端。
- 同一宿主的 Web 与原生目标继续共用应用的 TSX。需要不同系统能力时只替换相应的组件实现。若另一种宿主无法保持某段 TSX 的语义，就明确限定该组件的支持范围，复用其模型与命令，避免复制整套应用。

## 调研依据

- **编译与状态更新**。仓库锁定的 [NSH 0.9.0 JSX 编译器](https://github.com/longbridge/nsh/blob/v0.9.0/crates/nsh-bundler/src/jsx.rs#L132-L156) 按模块和导出名识别原语，[单独处理未被遮蔽的 `If` 和 `Each`](https://github.com/longbridge/nsh/blob/v0.9.0/crates/nsh-bundler/src/jsx.rs#L606-L618)。[NSH 组件](https://nsh.dev/docs/jsx-and-components) 在创建时执行，动态属性可通过 getter 保持更新。[React 外部状态订阅](https://react.dev/reference/react/useSyncExternalStore) 则要求状态未变时返回稳定快照。适配器各自负责订阅与清理，统一转发 SDK 无法保证两者的更新行为一致。
- **行为与表现**。[NSH 无样式按钮](https://github.com/longbridge/nsh/blob/v0.9.0/crates/nsh-base/src/button.rs) 接受任意子内容。[React Aria](https://react-aria.adobe.com/customization) 提供插槽、渲染函数和底层行为接口。[Zag](https://zagjs.com/guides/framework-adapters) 分开状态转换与框架绑定。可借鉴选择、确认和取消规则，DOM 属性、原生事件与可访问性节点仍交给各自适配器。
- **游戏输入**。[Unreal CommonUI](https://dev.epicgames.com/documentation/unreal-engine/input-fundamentals-for-commonui-in-unreal-engine?lang=en-US) 按激活的界面选择输入配置，退出时恢复先前配置。GameKits 将逻辑焦点交给 UI Core，输入路由仍由 Input Scope 和 Context 处理。
- **应用扩展**。[React Native Fabric](https://reactnative.dev/docs/fabric-native-components-introduction) 用类型声明连接原生组件，[Compose Multiplatform](https://www.jetbrains.com/help/kotlin-multiplatform-dev/compose-uikit-integration.html) 允许在共享界面嵌入原生视图。[NSH 原生组件](https://nsh.dev/docs/native-components) 未注册时可能只显示空视图。因此必需扩展要在装配时检查，不能依赖首次绘制发现缺失。

## 候选方案与代价

1. **统一转发包。** 可以缩短导入路径，但导出的类型、编译器语法和资源所有权仍由具体实现决定。跨领域聚合还会让最小窗口解析不相关的后端。
2. **完整跨宿主运行时。** [Vue 自定义渲染器](https://vuejs.org/api/custom-renderer.html) 展示了宿主需要支持的节点创建、插入、更新和删除操作。统一运行时还需协调两套更新调度和释放顺序，超出 GameKits 的薄内核职责。
3. **跨宿主编译同一份 TSX。** [Mitosis](https://mitosis.builder.io/docs/overview) 使用静态 JSX 子集和各目标代码生成器。采用这条路线需要维护语法限制、编译转换和每个目标的行为测试。同一 NSH 的多平台构建无需这套工具链。
4. **共享交互与可选的视图契约。** 采用此方案。专属效果保留完整实现能力。应用需要为不同宿主分别维护视图绑定，明确专属组件支持的目标并验证交互一致性。

## 如何判断是否值得独立成包

- **契约独立性**。移除宿主 SDK 类型、全局声明和目标别名后，共享契约与声明可移植的示例仍能独立类型检查。用独立实现验证列表重排时的组件身份、响应式更新、条件切换和清理。单独通过类型检查或同一 NSH 的双端构建只能提供部分证据。
- **应用自由度**。在不修改框架或增加全局组件枚举的前提下，将默认背包替换为支持拖放、键盘和自绘的版本。比较移动命令、选中状态与焦点，允许两种实现具有完全不同的外观。
- **专属能力**。接入有组合输入的原生编辑器和独立 GPU 预览。验证输入不会穿透到游戏，关闭预览只释放其资源，多视口共用会话时钟。删除可选实现后，应用能选择替代表现。缺少必需实现时，目标构建给出明确错误。
- **最小依赖**。基础窗口无需解析游戏、图形、存储、音频或物理实现。检查公开类型、目标构建输入和原生特性，防止测试代码或未选择的能力被带入发布产物。

## 相关决策

- [ADR 0006 React 样式与组件基础](0006-react-ui-style-and-animation-foundation.md)
- [ADR 0009 渲染器的原生控制边界](0009-renderer-native-control-and-minimal-core.md)
- [ADR 0068 可选 UI 宿主与绘制后端](0068-optional-nsh-viewport.md)
- [ADR 0073 共享窗口入口](0073-shared-nsh-sandbox-entry.md)
- [ADR 0075 窗口与会话交接](0075-nsh-session-lifecycle.md)

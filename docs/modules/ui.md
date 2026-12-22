# UI 模块设计

## 定位

UI Core 描述窗口、面板、命令、焦点和快照。React UI 与 NSH UI 分别实现各自的组件、布局、样式、输入和状态订阅。应用决定屏幕结构、视觉语言、交互方式，以及哪些视图需要跨目标共享。

UI 是应用层能力，不是 GameRuntime 的一部分。它负责低频 HUD、Inspector、Timeline、窗口、弹窗、编辑器面板和玩家界面，不进入 world tick、renderer patch 或 ECS 高频数据路径。DevTools 可复用 UI runtime 和 React UI 基础设施，但 DevTools 专用 launcher、pin surface、shell 和面板属于 `@gamekits/devtools-ui`，不内置在 `@gamekits/react-ui`。

相关包：

- `@gamekits/ui-core`
- `@gamekits/react-ui`
- `@gamekits/devtools-ui`
- `@gamekits/ui-kit`（共享窗口视图、主题与交互行为）。
- `@gamekits/nsh-ui`（私有 NSH 控件、窗口会话和视口绑定，见[后端装配边界](../adr/0068-optional-nsh-viewport.md)）。

核心原则：

- `@gamekits/ui-core` 不依赖 React、DOM、Renderer、World、Physics、TCA、GAS 或具体 app。
- `@gamekits/react-ui` 是 UI adapter / implementation，不能成为 gameplay 公共 API。
- React 不进入主循环，不订阅每帧 ECS position，不直接驱动 renderer object patch。
- UI 通过低频 snapshot、selector、command 和 EventBus fact 理解游戏状态。
- gameplay packages 不直接 import React、shadcn/ui、Base UI 或 app-specific UI component。
- UI focus 必须能影响 Input Context / Scope，避免文本输入、Inspector、DevTools 中误触发 gameplay input。
- `ui-core` 不定义主题或样式 token。应用可以使用、替换或完全绕开默认控件，主题与组件实现由应用及所选 UI 技术栈维护。
- 应用、demo、Editor 和 DevTools UI 应复用同一套 UI runtime / panel / window 协议。

## UI Core

UI Core 是 headless 协议层。它只定义 UI 状态、命令和运行时，不负责 DOM 渲染。

职责：

- register / unregister panel definition
- open / close / toggle window
- dispatch UI command
- manage focus state
- expose layout / window snapshot
- expose UI diagnostics for Host / DevTools
- provide test-friendly memory runtime

示意类型：

```ts
export type UiPanelDefinition<TProps = unknown> = {
  id: string;
  title: string;
  kind: "panel" | "window" | "modal" | "overlay" | "hud" | "devtools";
  tags?: string[];
  defaultProps?: TProps;
};

export type UiWindowDefinition<TProps = unknown> = UiPanelDefinition<TProps> & {
  defaultSize?: { width: number; height: number };
  defaultPosition?: { x: number; y: number };
  closable?: boolean;
  movable?: boolean;
  resizable?: boolean;
  minimizable?: boolean;
  singleton?: boolean;
  layer?: UiLayer;
};

export type UiCommand = {
  type: string;
  target?: string;
  payload?: unknown;
  source?: string;
};

export type UiRuntime = {
  registerPanel<TProps>(definition: UiPanelDefinition<TProps>): void;
  unregisterPanel(id: string): void;
  open(id: string, props?: unknown): void;
  close(id: string): void;
  toggle(id: string, props?: unknown): void;
  dispatch(command: UiCommand): void;
  focus(): UiFocusState;
  setFocus(focus: UiFocusState): void;
  snapshot(): UiRuntimeSnapshot;
  subscribe(subscriber: () => void): () => void;
};
```

UI Core 可以提供常见 manager 概念，但不要先把 `WindowManager`、`ModalManager`、`ToastManager`、`ShortcutManager` 做成彼此割裂的全局单例。长期更重要的是统一 runtime、command、focus 和 snapshot 协议。

## 共享视图与自定义表现

共享的最低要求是用户操作产生相同的命令、状态变化和可观察结果。共用一个组件的多个目标还要约定其布局约束、输入行为和释放时机。字体、皮肤、控件内部结构、动效和绘制技术由视图作者选择。

应用可以使用默认组件、换主题、替换局部内容、只复用交互行为或提供完整的目标专属实现。每个组件独立选择复用方式，同一个页面可以混用。`ui-view` 的设计取舍见 [ADR 0076](../adr/0076-window-ui-extension-boundaries.md)。

### 交互状态归属

- 应用模型持有跨视图保留的业务标识、选择与命令。框架可复用的部分限于与业务无关的状态转换，例如从选中来源到确认目标或取消。输入设备到动作的映射由 Input 处理。
- 视图持有悬停、按压反馈、拖动轨迹、动画进度和绘制缓存。列表复用节点时按稳定业务标识关联状态，不能用行号或临时视图实例代表物品。目标消失时取消未完成的操作，确认和取消互斥。
- 同一份快照在状态不变时保持引用稳定。React 通过 `useSyncExternalStore` 订阅，NSH 在绑定内读取动态属性并在组件释放时清理订阅。共享契约不返回 React 节点、NSH 信号或 DOM 事件。

### 组件组合

- 应用可以从布局、文字、图片、交互区域等基础能力直接组合新组件，也可以通过子内容、插槽或渲染函数替换控件的部分或全部外观。新增一种物品格、技能轮盘或编辑器面板无需修改框架的组件枚举。
- 默认按钮既支持文字，也允许组合图标、进度和自绘内容。替换内容时保留禁用、激活、取消、焦点和可访问名称。面板允许分别替换标题栏、操作区、正文与页脚。整棵视图替换后由应用决定根节点、布局和关闭控件，宿主不再额外绘制默认外框。
- 将可复用交互与外观分开。例如背包定义物品标识、选中状态和移动命令。列表、网格、自绘画布都能呈现同一模型。拖动与键盘操作提交同一个移动命令，命中区域、过渡动画和高亮由各视图决定。
- 自绘 HUD 可以使用画布或已装配的渲染表面。高频绘制由表现层或宿主绘制回调负责，UI 通过快照与命令连接玩法。视图不为动画或第二个视口另起游戏时钟。

### 目标扩展

需要原生输入法、复杂手势、图形特效或专属控件时，由目标集成代码提供有类型的组件或绘制接口。共享视图声明所需的值、事件、焦点与清理约定。实现可在内部使用完整 SDK，SDK 类型、平台判断和原生句柄留在实现侧。应用通过目标入口获得扩展，扩展无需先加入通用控件库。

应用可以在自己的集成目录内实现扩展。例如角色预览的共享接口只接收角色标识、装备摘要与朝向，发出旋转意图。目标入口注入对应的视图实现，集成代码在内部绑定绘制表面。每个应用独立定义扩展名称与类型，不需要向框架注册全局组件清单，也不需要为其余应用引入图形依赖。

例如富文本编辑器可以提交文本、选区和确认事件，目标实现负责组合输入、光标定位和系统菜单。必需能力缺失时，装配阶段明确报告目标和缺失能力。可选能力由应用选择替代表现并说明差异。不能把输入法组合中的按键当成已确认的文本或玩法快捷键。

所有实现都遵循相同的输入和资源约束。交互组件提供可访问名称、可见焦点和适用的键盘路径，尊重减少动效设置。失焦时取消捕获和持续输入，保留可见视图。卸载时还要解除订阅、释放自己创建的资源并归还借用的表面。

## React Style / Component Library

主题和样式不进入 `@gamekits/ui-core`。对大多数游戏来说，核心问题不是“框架抽象出一个统一 theme runtime”，而是如何清晰地定义自己的游戏视觉语言、交互密度和组件库，并且不让这些样式反向污染 gameplay、runtime 或 adapter 边界。

职责边界：

- `@gamekits/react-ui` 提供样式基础设施、shell/panel/window 的默认样式、可替换组件库组织方式、React-only theme provider 和 UI 动效基础。
- `@gamekits/devtools-ui` 提供 DevTools 专用 launcher、pin surface、shell、面板和调试视图；它可以复用 `@gamekits/react-ui` 的通用基础设施，但 DevTools 专用组件不回流进 `react-ui`。
- 游戏 app 定义自己的视觉主题、设计 token、组件 recipes、HUD/Inspector/Editor 组件和品牌皮肤。
- `@gamekits/ui-core` 只提供 panel/window/command/focus/snapshot，不知道 theme、CSS variables、className 或 ReactNode。
- App Host/Profile 可以把 React UI 所需的 style preset、CSS variables、className 或 provider props 作为 UI service 参数传入，但 Host 不解释它们。
- gameplay module 不感知 UI 样式；玩法数据只产生状态、标签、cue 或 snapshot，由 UI 映射成视觉表现。

### React UI 技术基础

`@gamekits/react-ui` 的默认实现以 Tailwind CSS 和 GSAP 为基础：

- Tailwind CSS 是默认样式基础，用于组织 shell、panel、window、layout primitive 和通用组件样式。
- GSAP 是默认 UI 动效基础，用于窗口、modal、toast、tooltip、timeline highlight、inspector transition 等低频 UI 动画。
- shadcn/ui 是推荐最佳实践：优先把 shadcn 风格的组件 recipe 复制、封装和维护在 GameKits 或具体游戏的 React UI 层，而不是让业务 app 到处直接依赖第三方 primitive。

这些技术选择只属于 React UI / app UI 层。`ui-core` 不依赖 Tailwind、GSAP、shadcn/ui、Radix、Base UI 或 DOM 类型。GameRuntime、World、Physics、TCA、GAS、Renderer sync 和 gameplay module 也不能依赖这些 UI 实现细节。

Tailwind 和 GSAP 应被当作实现基础，而不是业务协议：

- Tailwind class 不进入 `UiPanelDefinition`、`UiCommand`、DataType、TCA action 或 GAS cue 的公共协议。
- GSAP timeline / tween 不进入 `ui-core` snapshot，也不用于 gameplay 时间线或 renderer object 生命周期。
- 需要跨模块表达的“播放提示”“打开窗口”“突出显示 actor”等行为，应使用 UI command、EventBus fact 或 app UI adapter，再由 React UI 内部决定是否用 GSAP 表现。

### Game UI Theme

游戏可以在 React 层定义自己的 theme shape。GameKits 不强制统一字段，只建议遵守可维护的组织方式：

```ts
export type GameUiTheme = {
  id: string;
  label: string;
  mode?: "light" | "dark" | "high-contrast";
  tokens: {
    color: Record<string, string>;
    space: Record<string, string>;
    radius: Record<string, string>;
    typography: Record<string, string>;
    motion?: Record<string, string>;
    layer?: Record<string, number>;
  };
  components?: Record<string, unknown>;
};
```

这只是推荐形状，不是 `ui-core` 公共协议。真实游戏可以按自己的业务组织，例如：

- `gameplayTheme`
- `editorTheme`
- `devtoolsTheme`
- `highContrastTheme`

不同游戏的 token 可以完全不同，但应该避免把 CSS 值散落在每个组件里。游戏主题最好集中放在 app 或 game UI package 中，再由组件库消费。

### Style Organization

React UI 样式建议按以下层次组织：

1. React UI base：由 `@gamekits/react-ui` 通过 Tailwind CSS 提供 shell、panel、window、modal、focus ring、layout primitive 的最低可用样式。
2. Game theme：游戏自己的 token、CSS variables、字体、色彩、密度、动效策略。
3. Game component library：Button、IconButton、Tabs、HUDPanel、ActorCard、AbilityButton、ResourceMeter 等组件。
4. Feature UI：具体系统的 HUD、Inspector、Timeline、Inventory、QuestLog、BuildMenu。
5. One-off style：只允许用于局部 demo 或过渡，不作为长期模式。

如果一个游戏逐渐变大，推荐把 UI 拆成独立 app 内部目录或包：

```txt
src/ui/
  theme/
    tokens.ts
    variables.ts
    provider.tsx
  components/
    button.tsx
    panel.tsx
    tabs.tsx
    stat-bar.tsx
  features/
    actor-inspector/
    build-menu/
    timeline/
  shell/
    game-shell.tsx
```

或者在多 app 复用时拆成：

```txt
packages/<game>-ui/
  theme/
  components/
  features/
```

### React UI Defaults

`@gamekits/react-ui` 可以提供默认工具型样式，但它们只是启动点：

- 默认 CSS variables，例如 `--gk-surface-panel`、`--gk-text-primary`、`--gk-focus-ring`。
- `GameKitsStyleProvider` / `GameKitsThemeProvider`，只属于 React 层。
- shell、panel、window、modal、tip、toolbar、split view 的基础 class。
- `UiPanelHost`、`UiWindowHost`、`UiModalHost` 和轻量 `UiTip` primitive，用于验证 UI runtime 到 React 渲染层的默认路径。
- GSAP-backed animation helpers，用于低频 UI 进入、退出、强调和布局过渡。
- 常用组件的 semantic props，例如 `tone="danger"`、`density="compact"`、`variant="primary"`。

这些默认样式不定义游戏最终美术风格。真实游戏应该通过自己的 theme provider、CSS variables 或组件替换来表达独特风格。

### Component Library Principles

游戏组件库比抽象 theme runtime 更重要。长期建议：

- 先定义组件用途，再定义视觉 token。
- 把游戏语义组件化，例如 `AbilityButton`、`ResourceMeter`、`ActorPortrait`、`BuildSlot`，而不是在业务页面里重复拼样式。
- 通用组件接收语义 props，不接收 gameplay model。
- Feature 组件可以读取 snapshot / selector，但不直接订阅每帧 world state。
- 组件库默认使用 Tailwind CSS 组织样式，可以结合 CSS variables 表达游戏主题。
- shadcn/ui 是组件结构和可访问性实践的推荐来源；采用时应把 recipe 收敛到 `@gamekits/react-ui` 或游戏 UI 包，而不是把第三方 primitive 类型扩散到 gameplay。
- 可复用组件可以暴露 `className` 或 `slotProps` escape hatch，但基础样式不应要求调用方每次手写 class。

长期禁止：

- 在 gameplay module 中写 React style、CSS selector、className 或 CSS variable。
- 在 `ui-core` 中暴露 CSS className、HTMLElement、ReactNode、Tailwind class、shadcn/ui 类型。
- 在 `ui-core`、GameRuntime、World、TCA 或 GAS 中导入 Tailwind、GSAP、shadcn/ui、Radix 或 Base UI。
- 让 GameRuntime、World system、GAS/TCA runtime 依赖 UI 组件或样式。
- 在多个 feature 中复制同一组 panel/window/button 基础样式。
- 把某个游戏的视觉 token 上推成 GameKits 框架 token。

### Accessibility / Responsiveness

React UI 和游戏组件库必须保留可访问性和多终端能力：

- focus ring 是必须样式，不允许被主题静默移除。
- 对比度、字号和 hit target 由游戏主题负责，但 React UI 默认组件应提供合理下限。
- reduced motion 应由 React UI / app theme provider 支持。
- GSAP 动效必须尊重 reduced motion；不允许为了表现动画阻塞 UI 命令或 gameplay tick。
- 响应式布局由 React UI layout primitives 和 app shell 处理，不把 viewport 断点写入 gameplay。
- Editor、DevTools、game HUD 可以使用不同密度，但应共享同一套基础交互语义。

## Focus / Input 边界

UI focus、modal、text input 会影响 Input Context 和 Input Scope。

- Text input focused：阻断 gameplay hotkeys。
- Modal opened：modal context 优先。
- Window focused：Esc / Ctrl+W 等快捷键由 UI context 处理。
- Game viewport focused：gameplay/camera action 使用 `game` scope。
- UI panel focused：gameplay/camera action 不应响应，除非该 action 明确允许对应 scope。
- DevTools focused：debug shortcuts 归 DevTools/UI，不穿透到 gameplay。

UI Core 按窗口维护逻辑焦点的占用和恢复顺序。适配器同步真实焦点、捕获与可访问性状态，应用将生效的 scope 交给 Input 路由。

`ui.holdFocus(state)` 返回与该次占用绑定的释放函数。弹窗和输入框各自持有它，关闭、失焦或卸载时调用。面板由 `open`、`close` 和 `unregisterPanel` 管理。宿主按窗口保存存活的焦点引用，嵌套弹窗乱序卸载时继续跟踪外层触发器。

- 打开临时界面时记录先前的有效目标。关闭、卸载或注销时只释放本次占用，重复释放无副作用。已移除的目标不能重新获得焦点，较早组件的迟到失焦事件不能清除新焦点。
- 例如从背包打开确认弹窗，再进入文本输入。退出输入时返回弹窗，关闭弹窗时返回背包。若背包已经被卸载，跳过该目标。没有有效目标时回到 `none`，由应用决定何时重新激活视口。
- 窗口失焦或切入阻断玩法的交互域时取消已有的按键与指针操作。恢复焦点不会重放旧输入。宿主释放真实捕获，Input 处理持续动作的取消，UI Core 无需持有原生节点。

## React UI

职责：

- GameShell
- PanelHost
- WindowHost
- ModalHost
- OverlayHost
- ToastHost
- TooltipHost
- ContextMenuHost
- StyleProvider / ThemeProvider
- RuntimeProvider
- FocusBridge
- snapshot / selector bridge
- common utility components for tools and game UI

底层 Tailwind、shadcn/ui、Base UI、Radix 等实现细节不应散落到业务 app。若引入这些库，应封装进 `@gamekits/react-ui`，并避免把第三方组件类型变成 GameKits 公共协议。

React UI 可以提供一组通用组件：

- Button / IconButton
- Panel / Window
- Tabs / SegmentedControl
- ScrollArea
- StatBar
- TagList
- Timeline
- InspectorTable
- JsonView
- ActorCard
- AbilityIcon
- EffectBadge

这些组件是 UI 实现便利层，不定义 gameplay 数据模型。具体游戏可以用自己的组件替换它们，只要仍通过 UI runtime / panel / command 协议接入。

组件样式应来自 React UI 默认样式或游戏自己的 theme/component library。组件可以接受 `variant="primary"`、`tone="danger"`、`density="compact"` 这类语义 props，但不应要求调用方传入底层 className 才能获得基础样式。允许提供 escape hatch，但它是 app 层定制能力，不是标准用法。

## 与 TCA 的关系

UI action 可以由 TCA 调用：

```json
{
  "type": "ui.open_window",
  "args": {
    "window": "actor-detail",
    "props": {
      "actorId": "$event.actorId"
    }
  }
}
```

TCA 只能触发低频 UI command，例如打开窗口、显示 toast、切换 inspector tab。TCA 不应驱动每帧 UI layout 或直接操作 React component state。

## 与 App Host 的关系

UI 可以作为可选 App Service 进入 App Host lifecycle：

- `boot`：建立 UI runtime、注册面板，将视图绑定到所选实现和主题。
- `start`：开始订阅低频 snapshot / diagnostics。
- `stop`：停止订阅和用户输入桥接，但保留 shell where appropriate。
- `dispose`：解除视图绑定、订阅和输入桥接，清理本服务创建的句柄。窗口级宿主资源由窗口所有者释放。

App Host 可以在 snapshot 中展示 UI shell 状态、已注册 panel、打开窗口、focus scope 和 UI diagnostics。GameRuntime 不直接拥有 UI service。React UI 的 theme/style 状态可以由 app shell 或 DevTools 额外展示，但不属于 `ui-core` snapshot。

### 窗口控件与主题

`@gamekits/ui-kit` 提供布局、文本、图片、绘图、受控输入、键控列表、信号与清理。共享 TSX 使用 `jsxImportSource: "@gamekits/ui-kit"`，从包导入 `If`、`Each` 和组件所需的 Props、事件或引用类型。应用本地组件无需登记。`/controls` 提供默认控件，`/theme` 与 `/behavior` 可独立使用。`/sessions` 和 `/devtools` 的运行绑定按窗口清单装配。见 [ADR 0078](../adr/0078-ui-kit-public-entry.md)。

`ThemeProvider.value` 接受主题对象或返回主题的访问器。未提供时使用 `GAMEKITS_DARK_THEME`。`ThemeContext.Provider.value` 接受已解析的 `ThemeTokens`。`useTheme()` 返回当前上下文的稳定对象，在样式绑定内读取 `colors`、`space`、`radius`、`fontSize`、`controlHeight` 和 `disabledOpacity`。替换主题值时保留窗口、会话、焦点和控件本地状态。

`Button.renderRoot` 将焦点、激活、忙碌和禁用绑定交给自定义根，独立控件也可直接使用 `createPressBehavior`。`Panel` 可分别组合 `header`、`actions`、子内容和 `footer`。`Table` 接受 `renderRow`、`renderCell` 和 `renderEmpty`，排序读取列值，选择和键盘焦点按行 ID 保留。自定义布局可直接使用 `createTableBehavior`。`Select` 与 `ComboBox` 支持渲染选项，弹窗的 `renderHeader` 接受关闭函数。

`TextField`、`TextArea` 和 `NumberField` 在传入 `uiRuntime` 时同步文本焦点。`Modal`、`AlertDialog` 和 `Drawer` 使用宿主对话框限制 Tab 范围和恢复触发器焦点，`onClose` 负责同步受控开关。`Select`、`ComboBox`、`RadioGroup`、`Tabs`、菜单和 `Tree` 复用宿主键盘语义。表格按行键选择，排序保留业务行身份。`createToastQueue()` 的实例归窗口或页面，`Toast` 只为可见通知计时，`durationMs: 0` 表示手动关闭。

### NSH 会话与视口

目标入口在窗口内绑定平台观察接口与表面组件。应用在窗口内提供一个 `AppSessions`，只传入可选的 UI Runtime 与子视图。`SessionView` 和 `useAppSession` 共用它的驱动器。驱动器等待旧会话释放后创建新会话，启动成功才交给视图。失焦取消游戏输入，后台暂停帧并停止服务，恢复时重新计算首帧时间。视口布局变化只更新输入坐标和渲染尺寸。

会话窗口可以只使用 `SessionView`。使用 `GameViewport` 或 `ViewportImage` 的窗口须同时声明 `runtime.viewport`，由所选图形实现创建对应表面。目标构建通过实际绑定检查包契约，普通消费项目直接使用包内类型。

NSH 编译器只将直接从 SDK 导入的原语编译为内建节点。目标绑定 `View`、`Text`、`Image` 和 `Scroll` 时，属性展开须保留响应式访问器并排除 `children`。子树只由内建节点插入一次，否则读取属性时也会挂载会话，切换后可见视图和活动会话可能分离。

场景提供未启动的 AppHost 和业务状态。`advance` 可变换模拟步长或跳过模拟，`beforeTick` 与 `afterTick` 围绕一次逻辑更新运行，视图按帧读取快照。`GameViewport` 通过 `ViewportSession` 借用 `ViewportSurface` 和可选的输入源，`ViewportImage` 只显示表面。业务无需传递平台槽号或读取窗口状态。创建槽的 driver 负责关闭槽，多视口共享同一会话。测试可以通过 `SessionObserverContext` 观察实际 Host 的启动和释放。

## 状态边界

应用可用本地状态、宿主响应式机制或 Zustand 管理以下展示状态：

- Window state
- Editor state
- selected entity/tile
- DevTools panel state
- debug flags
- user settings

不用于：

- ECS world state
- 每帧 position
- 大规模 component 数据

UI 可以缓存为展示服务的派生状态，但 source of truth 应留在对应系统中：

- World / GAS / TCA / Data / Asset / Host 产生事实或 snapshot。
- UI 通过 selector 订阅低频 summary。
- 高频舞台表现仍由 Renderer / Camera / World system 处理。

## App / DevTools / Editor

应用、demo、DevTools 和 Editor 应复用同一套窗口、面板、focus 和 command 协议，而不是各自手写互不兼容的 UI runtime。具体应用如何在场景中使用 focus 框、对象摘要、modal、tip、Inspector 或 Timeline，属于 `docs/apps/` 下的应用设计文档，不在 UI 模块文档中维护。

DevTools 和 Editor 可以复用同一套窗口、面板、focus 和 command 协议，但它们的复杂业务状态应留在各自模块或 app 内，不上推到 UI Core。

## 最佳实践

### 模块集成

- 窗口应用在清单中声明所需能力并导出根组件。目标入口挂载窗口、建立平台观察和会话上下文，按需提供视口、输入与诊断组件。应用不负责创建平台或订阅宿主生命周期。
- 使用 `corepack pnpm nsh test --app fixtures/ui-kit-gallery --target web` 或 `--target linux` 验证目标实现、主题和交互。共享组件另用标准 TypeScript 配置和独立实现验证公开契约。测试宿主 API 仅从测试入口导入。
- UI Core 定义窗口、面板、modal、tip、focus、command 和 snapshot 协议；React UI 负责组件、主题、样式和动画实现。不要把 Tailwind、GSAP、shadcn、Radix 等概念放进 UI Core。
- UI service 集成应由 App Host/app shell 负责 mount/unmount、style provider、focus bridge、input scope bridge、panel registration 和 diagnostics。
- UI focus 必须反馈给 Input Scope。modal、text input、DevTools、Inspector 聚焦时，gameplay/camera action 不应穿透。
- 测试应覆盖 runtime store snapshot 稳定性、subscribe/unsubscribe、React `useSyncExternalStore` snapshot 缓存、focus bridge、modal/panel lifecycle 和 reduced motion。
- 对共享组件验证控件替换、自定义布局、自绘、输入法、键盘导航、失焦和卸载。相同交互应提交相同命令。目标专属效果单独验证，避免以截图相同代替行为验证。

### 模块使用

- 优先复用选择、命令与焦点语义。只在需要相同界面时共享组件。默认控件无法表达目标体验时，可直接组合基础原语、自绘或使用已注入的专属组件。
- `UiValue` 接受受控属性或读取函数。用稳定 ID 表示选项和表行，在回调内更新业务状态。`ScrollArea` 和 `ScrollList` 通过 `ref` 的 `scrollTo` 定位。`ProgressBar` 接受 0 到 100，省略值时显示不确定进度。
- 交互 UI 使用 React/组件系统或显式 DOM builder。不要用 `innerHTML`、HTML 字符串模板或 `insertAdjacentHTML` 实现游戏 UI、Editor UI 或 DevTools UI。
- UI 状态保存选择、展开、筛选、窗口位置和用户偏好；World/GAS/TCA/Data/Asset 的 source of truth 留在对应系统，通过 snapshot 或 selector 读取。
- GSAP 只用于低频 UI 动效，例如 modal、panel、toast、timeline 强调；不要用 UI 动画时钟驱动 gameplay tick 或 renderer object movement。
- 组件库优先提供语义组件和 props，例如 `AbilityButton`、`ResourceMeter`、`ActorPortrait`、`InspectorTable`，不要要求业务到处传底层 class string。

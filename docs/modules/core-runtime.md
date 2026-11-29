# Core / Runtime 模块设计

## 定位

Core / Runtime 是 GameKits 的薄内核。它只提供稳定协议、低层工具和生命周期组合，不承载具体玩法、渲染、资源加载、输入或 UI 实现。

相关包：

- `@gamekits/core`
- `@gamekits/event-bus`
- `@gamekits/game-runtime`

## `@gamekits/core`

职责：

- `Registry<T>`
- `GameModule` / `defineGameModule`
- `Clock`
- Seeded RNG
- `GameError`
- `Result`
- 通用 ID / logger 等基础工具

原则：

- 不依赖具体游戏 app。
- 不依赖 Koota、Phaser、React、Tauri 等第三方实现。
- 错误需要稳定 `code` 和上下文。
- Registry 默认重复注册和缺失读取都抛明确错误。

## `@gamekits/event-bus`

职责：低频 gameplay/runtime event。

事件结构：

```ts
export type GameEvent<TPayload = unknown> = {
  type: string;
  payload: TPayload;
  timestamp: number;
  source?: string;
  correlationId?: string;
  parentId?: string;
};
```

`correlationId` 连接同一次低频因果链，`parentId` 指向直接产生当前 fact 的 trace 或操作。Correlation metadata 属于事件 envelope，不要求每个 gameplay payload 重复定义调试字段；TCA、GAS、Multiplayer 和 DevTools 可以在派生 fact 中继续传播它。它只用于解释关系，不能改变事件顺序或玩法结果。

适合进入 EventBus：

- actor.created
- actor.died
- hero.enter_tile
- ability.activated
- effect.applied
- clue.revealed
- asset.loaded
- runtime.started

不适合进入 EventBus：

- 每帧 position 更新。
- 每帧 render object patch。
- 高频 pointer move。
- 大量 input raw event。

## `@gamekits/game-runtime`

职责：

- 安装 GameModule。
- 管理 world、eventBus、clock、rng。
- 注册和执行 systems。
- 提供 `start()`、`stop()`、`tick(delta)` 和暂停时的固定步长 `step()`。
- 释放 GameModule 安装时注册的订阅、桥接和内部 runtime。

长期方向：

```ts
export type GameRuntime = {
  world: GameWorld;
  eventBus: EventBus;
  clock: Clock;
  rng: Rng;

  start(): void;
  stop(): void;
  tick(delta: number): void;
  step(): void;
  dispose(): void;
};
```

应用级能力：

- `input`
- `platform`
- `assets`
- `data`
- `ui`
- `devtools`

这些能力不进入 `game-runtime` 顶层，也不让 `game-runtime` 直接绑定具体实现。它们由 App Host 通过 service registry、lifecycle 和 bridge module 组合到应用中。长期设计见 `docs/modules/app-host.md`。

游戏会话能力：

- `camera`
- `tca`
- `gas`
- gameplay save capture / restore
- gameplay-specific UI binding

这些能力不进入 `game-runtime` 顶层，但应优先通过标准 GameModule helper 安装，而不是让每个 app 手写 EventBus 订阅、system 注册和 cleanup。

## GameModule

GameModule 是功能安装单位。

模块可以注册：

- Components
- Systems
- TCA triggers / conditions / actions
- GAS definitions
- Data loaders
- UI windows
- Asset loaders
- DevTools panels

长期安装协议：

```ts
export type GameModule<TInstallContext = unknown> = {
  id: string;
  install(ctx: TInstallContext): void | GameModuleCleanup | GameModuleDisposable;
};

export type GameModuleCleanup = () => void;

export type GameModuleDisposable = {
  dispose(): void;
};
```

`install()` 可以返回 cleanup。GameRuntime 在 `dispose()` 时按模块安装反序执行 cleanup。`stop()` 只停止 tick，不释放模块订阅；`dispose()` 释放 EventBus 订阅、adapter bridge、trace runtime、camera controller runtime 等长期句柄。

模块原则：

- 模块安装应可测试、可重复推理。
- 模块不得直接导入底层 adapter 私有类型。
- 模块注册顺序影响运行时行为时，必须通过文档或测试固定。
- 标准模块 helper 应隐藏重复装配，例如 TCA 的 EventBus 订阅和 trace store lifecycle、Camera 的 input action 绑定和 renderer adapter sync。

## Tick 边界

Clock 和 system 的时间单位统一为毫秒。GameRuntime 只消费外部传入的时间，不创建 RAF、interval 或第二条主循环；App Host、Driver 或 headless harness 负责调用 `tick(deltaMs)`。

每个模拟步先提交 clock 的 `elapsed` / `ticks`，再按注册顺序同步执行全部 systems。一个 host tick 可以产生零个、一个或多个模拟步；system 的 `delta`、`elapsed`、`tick` 始终描述当前模拟步。

要求：

- `stop()` 后 system 不执行。
- 高频逻辑放 system。
- 中低频事实通过 EventBus。
- React 不进入主循环。

### 可选固定步长

未提供 `timing` 时保持 variable 模式：每次 running 状态下的 `tick(delta)` 执行一次 systems，包括 `tick(0)`；默认 Clock snapshot 仍是 `{ elapsed, delta, ticks, running }`。需要稳定模拟、编辑器预演或可重复测试时显式选择 fixed 模式：

```ts
const game = createGame({
  world,
  eventBus,
  modules,
  seed: "session-seed",
  timing: {
    mode: "fixed",
    stepMs: 1000 / 60,
    maxStepsPerTick: 8,
    timeScale: 1
  }
});

game.start();
game.tick(hostDeltaMs);
game.clock.setTimeScale(2);
game.stop();
game.step();
```

Fixed Clock 将 `deltaMs * timeScale` 加入 accumulator，只有累积时间足够时才执行一个 `stepMs`。没有产生模拟步的 host tick 不改变最近一次模拟步的 `delta`；暂停或零倍速冻结时 `delta` 归零。`maxStepsPerTick` 默认 `8`，限制一次 host tick 的同步工作量。预算耗尽后所有尚未处理的时间继续保留；后续 `tick(0)` 也可以继续追赶。这里没有自动 clamp、丢帧时间或隐式跳过模拟步的策略。持续超载需要组合层降低负载或明确实施产品级时间策略。

| 操作                           | 时间与执行语义                                                                                             |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `stop()` / `start()`           | 暂停与继续；已有 accumulator 保留，暂停期间传入的 host delta 丢弃。                                        |
| `clock.setTimeScale(n)`        | `n` 必须有限且不小于零，只影响随后输入的 host delta，已经积压的模拟时间不重新缩放。                        |
| `timeScale = 0`                | 冻结模拟；不累积新时间，也不消费已有 backlog。Clock 的 running 状态不改变。                                |
| `game.step()`                  | 只允许 stopped fixed runtime；执行完整的一个固定步，忽略 timeScale，不消费既有 accumulator，完成后仍暂停。 |
| `clock.reset()`                | 清空 elapsed、ticks、delta、accumulator 并停止；速度回到构造时配置。                                       |
| `clock.advance(delta, onStep)` | 供低层消费者使用，每个模拟步同步调用一次 `onStep`。GameRuntime 用该入口执行 systems。                      |

`stepMs` 必须是有限正数，预算必须是正安全整数，输入 delta 必须有限且不小于零。非法输入抛带稳定 code 的 `GameError`，在提交状态前拒绝。不能在正在执行的模拟步内再次 advance、step、reset 或 restore；暂停单步的 callback 也不能启动 Clock。System/callback 必须同步完成，不能通过异步任务补做一个已结束的模拟步。

System 在当前步调用 `stop()` 时，当前步的其余 systems 仍按顺序完成，后续追赶步停止。System 抛错则立即中断当前步并停机，原始错误继续抛给调用方。该步已经提交的 clock 和已发生的 world 副作用不回滚，该步消耗的时间不会重新入队；其后的 backlog 保留。继续输入 host tick 不会自动重放半执行的步。应用应恢复一致 checkpoint 或替换会话；显式再次 `start()` 则从下一个 tick 继续。失败停机不追加 lifecycle event，错误传播和 `isRunning()` 是该路径的观察入口。

### Clock 快照与继续游戏

Fixed snapshot 在既有四个字段之外携带完整 `timing`：

```ts
type ClockTimingSnapshot =
  | { mode: "variable"; timeScale: number }
  | {
      mode: "fixed";
      stepMs: number;
      timeScale: number;
      accumulatorMs: number;
    };
```

保存继续游戏状态时，必须将 `game.clock.snapshot()` 整体放入 `SaveOptions.runtime.clock`。只保存 elapsed/ticks 会丢失尚未执行的时间和当前倍速；单独恢复玩法 contributor 也不会恢复 Clock。组合层在一致的暂停边界捕获 world、RNG、gameplay contributors 和 Clock，恢复完成后再启动会话。App Host 的标准 game diagnostic snapshot 公开完整 clock，但标准 save service 不会替调用方自动填充 `SaveOptions.runtime`。

`clock.restore(snapshot)` 原子校验全部字段，然后恢复 clock；提供 `timing` 时要求与目标 Clock 的 mode / stepMs 一致。`maxStepsPerTick` 是宿主每次调用的工作预算，不进入存档，可在恢复目标上使用不同预算。旧 `{ elapsed, ticks }` 存档仍被接受，缺省 delta 为零、accumulator 为零、timeScale 为一，缺省 running 保留目标 Clock 当前状态。需要暂停加载时使用 `clock.restore({ ...savedClock, running: false })`，保留其余字段。

`assertClockRestoreInput(unknown)` 提供复用的形状校验；Save JSON codec 在编码和解码边界调用它，并以 `save.corrupted` 报告非法 clock。编码前校验避免非法 timing 覆盖已有 slot。形状校验与目标 Clock 的 mode / stepMs 兼容性校验分离；兼容性由 `clock.restore()` 在恢复目标上保证。

## Runtime Profiling 边界

GameRuntime 不直接依赖 DevTools，但必须保留可被外部包装和观察的 system 执行边界。Runtime profiler 的职责是测量运行时结构，不改变运行时语义。

Runtime 层应暴露或保留这些可观察事实：

- tick id / runtime clock。
- system id。
- module id where available。
- system registration order。
- system duration。
- tick total duration。
- system error 与原始抛错路径。

Profiler 接入规则：

- profiler 可以由 App Host、test harness 或标准 runtime wrapper 注入。
- profiler disabled 时不应在每帧创建大量对象、闭包或数组。
- `stop()` 后 system 不执行，也不记录 system sample。
- system 抛错时，profiler 可以记录 diagnostic/span failure，但必须继续按原路径抛出错误。
- profiler hook 自身抛错不会改变模拟执行、顺序、停机状态或原始 system error；可通过 `CreateGameConfig.onProfilerError` 观察，错误观察器自身的异常同样隔离。
- fixed 模式的 profiler frame 对应一个模拟步，包含暂停单步；没有产生模拟步的 host frame 不创建 profiler sample。Profiler 未安装时不读取墙钟。
- profiler 不改变 system 顺序，不合并 system，不吞掉 system，不修改 world/eventBus。
- 每帧完整 world snapshot、component dump 或 render object tree 不属于 Runtime profiler；这些只能通过 DevTools pause/detail 或模块专属 source 读取。

## 最佳实践

### 模块集成

- GameModule install 成功返回的 cleanup 在后续模块安装失败时反序执行；install 内部在返回 cleanup 前失败的局部资源由该模块自己释放。dispose 尝试全部 cleanup，即使 runtime.stopped listener 抛错也不跳过资源释放；错误在全部尝试后报告。

- GameRuntime 集成只负责模块安装、clock、system tick、start/stop/dispose 和低频 runtime event，不负责 boot App Service 或创建外部 runtime。
- 标准 GameModule helper 应隐藏重复装配，例如 TCA 的 EventBus 订阅和 trace store lifecycle、Camera 的 input action 绑定和 renderer adapter sync。
- GameRuntime 的 system 注册顺序是行为契约。新增标准模块 helper 时，如果顺序影响结果，必须用测试固定，并在模块设计中说明依赖。
- 游戏与编辑器预演应复用相同的 GameModule / system 装配与 fixed timing 配置；编辑器通过 stop、step、snapshot/restore 控制同一个模拟内核。不要为预演复制一套玩法时钟或额外启动 timer。
- GameModule `install()` 应只做注册和订阅，不隐式启动外部 runtime；订阅、interval、adapter bridge 和 trace store cleanup 必须在 GameRuntime dispose 时释放。
- Runtime profiler wrapper 属于集成层；它可以测 system/tick，但不能把 DevToolsRuntime 变成 GameRuntime 的必需依赖。

### 模块使用

- `@gamekits/core` 只放低层通用工具，例如 Registry、Clock、Result、GameError、seeded rng 和 GameModule 类型；不要把 renderer、input、asset、platform、Physics、TCA、GAS 或具体游戏概念塞进 Core。
- Registry、Clock、GameError 等基础工具的错误消息要稳定、可测试、可定位，避免为了方便返回 `undefined` 后让调用方在更远处失败。
- EventBus 事件应表达已经发生的低频事实，事件 payload 保持小而可序列化；跨模块链路通过 envelope 的 `correlationId` / `parentId` 传播，不把调试关系塞进每种业务 payload。不要用 EventBus 广播每帧 transform、raw pointer move、held input 或 render patch。
- EventBus envelope 或 listener dispatch 发生变化时，应运行 `corepack pnpm bench:gameplay:check` 的 correlated fan-out 场景，观察突发低频事实的数量级退化；该预算不是允许把 EventBus 当成逐帧状态总线。
- `start()`、`stop()`、`tick()`、`dispose()` 的边界要清楚：`stop()` 不释放模块，`dispose()` 释放长期句柄，`tick()` 不应该悄悄 boot app service。
- 固定步长测试应比较不同 host delta 分割产生的 system 序列，并覆盖超预算追赶、暂停/倍速、包含 accumulator 的存档续跑和失败后不重放。固定时钟不自动使输入、RNG、外部 IO 或不稳定 system 顺序确定化，这些仍由各自契约约束。
- 需要定位性能问题时，优先读取 Runtime profiler 的 system/tick summary，再决定是否开启更深的模块级 trace；不要把高频数据塞进 EventBus 或 React UI。
- 测试优先覆盖 lifecycle、重复安装、system 顺序、stop 后不执行、dispose cleanup、clock restore 和错误路径。

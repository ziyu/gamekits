# ADR 0062: 创建方显式释放 Koota world

## 状态

Accepted

## 背景

Koota 为同时存在的世界分配有限实例 ID。原 adapter 仅暴露 entity 操作，应用销毁 GameRuntime 或 despawn 全部实体后，仍无法释放 native world。真实候选存档恢复反复建立独立世界，会耗尽底层实例容量。

GameRuntime 的 world 由应用注入，既可能是会话独占实例，也可能被其他组合层借用。让 GameRuntime 无条件销毁注入 world 会破坏所有权边界。

## 决策

- `createKootaWorld()` 返回扩展 `CheckpointGameWorld` 的 `KootaGameWorld`，公开 `dispose()` 与 `isDisposed()`，不暴露 Koota native 类型。
- `dispose()` 幂等，先封闭 adapter，再销毁 native world，最后清空索引。释放后所有 world 数据操作抛出 `world.disposed`。
- app/session 创建方负责释放，顺序为模块/runtime cleanup 后 world cleanup。候选构造或恢复失败也必须清理自己的世界。
- 基础 `GameWorld` 不增加必需方法，GameRuntime 的借用语义不变。

## 后果

新能力兼容已有 `GameWorld` 与 checkpoint 消费者。拥有世界的应用需要显式接入释放逻辑；既有宿主不会因为 API 新增而自动释放。生命周期测试覆盖超过底层同时世界上限的重复创建/释放，以及 native ID 被复用后旧 adapter 无法读写新世界。

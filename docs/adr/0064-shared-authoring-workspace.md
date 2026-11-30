# ADR 0064：共享作者目录与原生内容候选

## 状态

Accepted。

## 背景

多个编辑器和游戏需要使用同一份作者内容。一次文件导入或各应用保留一个 JSON 副本，无法持续加载、保存和发现外部修改。DataRegistry 已拥有定义事务与引用图，AssetManager 已拥有引擎资源加载生命周期；在业务 Core 再创建 ResourceManager 会形成第二份权威状态。

## 决策

新增独立的 @gamekits/workspace 应用服务包。根入口维护可移植的 I/O contract、manifest 与候选加载，Node 与浏览器实现通过独立入口提供。领域类型、引用提取及编译继续由游戏项目注册到原生 DataRegistry。

以文件内容 hash 为 revision，每次保存显式携带 expectedRevision。默认跨编辑器方案是一个 loopback Node authority，由该 authority 串行化客户端写操作并执行文件原子替换。原始文件可以被外部工具修改；provider 观察变化并拒绝已经过期的保存。该约束不伪装为任意外部程序之间的全局文件事务。

浏览器目录 handle 是可选 provider；其权限、可写能力和本 realm 冲突范围显式声明。需要跨 Origin、标签页共同编辑时，使用同一 Node authority，而不把独立目录 picker 视作共享写锁。

数据刷新创建独立的原生 registry，统一验证 pack 集合并检查读取期间的目录 revision。宿主只在候选验证和资产解码成功后切换视图。活动 gameplay 的迁移由领域生命周期决定，文件 watch 不直接修改模拟状态。

## 候选方案

- 在每个编辑器维护本地数据库并手动导出：不能满足同一目录的持续读写，产生多份作者权威。
- 在业务 Core 增加资源管理器：重复现有 GameKits data/asset 语义，无法供其他项目复用。
- 仅使用直接浏览器目录 handle：适合单编辑器，但无法承诺跨 Origin 的强并发控制。
- 将工作区放入 GameRuntime：把低频文件 I/O 与编辑器生命周期引入模拟内核，违反应用服务边界。

## 后果

工作区服务不内建领域 schema，也不拥有模型实例。保存冲突、断连、文件变化和候选失败都有稳定可观察接口。资源使用稳定 ID，文件位置由 manifest 和领域资产描述关联。

新包遵守 GameKits fixed group 和 Version PR 规则。可在明确记录源码 commit 与 hash 的前提下分发真实构建 tarball；这种分发不代表 npm 已发布，不能以手工版本改写绕过常规 release 状态检查。

协议和使用约束见 [Workspace 模块](../modules/workspace.md)。

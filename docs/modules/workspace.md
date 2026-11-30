# Workspace 模块设计

## 定位与边界

Workspace 是应用层作者文件服务。编辑器可以挂载同一目录，按文件读取并持有内容修订，使用预期修订保存，订阅外部变更。目录描述、传输、权限和冲突状态归 provider；领域 schema、编译及引用提取归游戏项目；定义注册、验证与索引归原生 DataRegistry；引擎对象加载与生命周期归 AssetManager/Driver。

Workspace 不进入 GameRuntime 的 tick/context，不解释角色、技能、世界或游戏存档，不把 DataPack 定义复制到新的资源注册表。

## 包内入口与依赖

- 根入口：provider contract、稳定错误、相对路径与 manifest 校验、loadWorkspace。
- browser 入口：HTTP provider 与用户选择的目录 handle provider，不导入 Node 模块。
- node 入口：目录 provider、只绑定 loopback 的 HTTP 服务和 CLI。
- test 目录：共享 provider conformance、真实文件 I/O、HTTP 多客户端、浏览器目录边界测试。

根入口只依赖 core 的 GameError 与 data 的原生创建函数。具体 I/O 实现位于对应入口。通用 provider 不暴露 Node FileHandle；浏览器目录入口可以显式接收该平台的 FileSystemDirectoryHandle。

## Manifest 与资源身份

workspace.json 使用 schemaVersion 1，并声明 id、name、packRoots、assetRoots，可带项目 metadata。根目录均为非空、可移植的相对路径，不能相互包含。packRoots 下 JSON 文件是原生 DataPack；assetRoots 下保留原始文件。文件位置和资源 ID 分离，业务类型、命名空间和引用由领域类型定义。

Provider 的目录 revision 代表该目录的已观察内容快照；文件 revision 为内容 SHA-256。根 revision 用于候选加载稳定性检查，不是文件 CAS 的替代品。操作路径不接受绝对路径、父目录、控制字符或内部目录。

## Provider 契约

connect 返回 manifest、revision、capabilities。refresh 主动观察目录。list 返回直接子项；read/readText 返回内容与同一份内容的 revision；write/writeText 必须传 expectedRevision，null 仅表示新建；remove 必须传现有文件 revision。subscribe 返回取消函数；disconnect 停止订阅轮询并释放 provider 自有临时 URL。

冲突使用 WorkspaceConflictError，稳定 code 为 workspace.conflict，包含 path、expectedRevision、actualRevision。调用方草稿属于编辑器，provider 不替调用方丢弃、覆盖或合并草稿。错误、断连及变更通过可观察事件传播。监听器抛错不能改变文件提交结果。

变更事件包含目录 revision 与 created/updated/deleted 文件路径。reset 表示客户端必须重建目录视图。轮询是低频 I/O，不接入游戏主循环；断连后 HTTP provider 保留重试，显式 disconnect 结束重试。

## 权限与提交保证

Node 服务固定绑定 127.0.0.1，启动参数选择唯一根目录。HTTP 请求带会话 token，额外编辑器 Origin 必须显式允许。静态编辑器挂载是单独的只读根，不能成为任意路径读取入口。目录与静态文件服务拒绝跟随 symlink。

HTTP 客户端通过同一个 Node authority 串行化文件 CAS；同进程的目录 provider 也共享根目录写队列。写入先检查内容修订，将完整内容写入并同步同目录临时文件，再检查修订后替换。新建使用不覆盖已有路径的操作。该保证不扩展到无协调的系统程序或另一个独立 authority；普通文件系统没有跨任意外部写者的 compare-and-swap 原语。

浏览器目录 provider 的 conflictScope 为 provider、atomicReplace 为 false。它可以检测已发生的外部修改并协调同一 handle 的本 realm 写操作，不能宣称跨标签页、Origin 或外部程序的强 CAS。多人或多编辑器共享编辑使用 Node authority。目录选择、授权交互和 handle 持久化由宿主 UI 负责；只读挂载不得允许写入。

文件 CAS 不等于多个作者文件的事务。涉及跨文件引用变更时，项目应显式准备并验证最终文档集合，不把中间状态解释为有效的已发布内容。

## 原生内容候选

loadWorkspace 读取 manifest 与所有 pack 文件，调用 configureRegistry 注册项目类型，然后使用原生 registerPacks 一次验证和提交。它不自动注册未知领域类型，不覆盖已有 validator/reference extractor。可选 validateRegistry 负责项目的跨文档语义。

加载前后的目录 revision 必须一致；不一致时返回 workspace.changed_during_read。每次加载构造独立候选 registry。无效 JSON、悬空引用、领域校验失败或文件变化不能污染调用方保留的上一份有效 registry。

文件变化不直接迁移正在运行的 gameplay。宿主负责决定预览替换、显式重启或拒绝变更的语义，并在候选验证及资源解码成功后切换。

## 资产 URL

HTTP assetUrl 可绑定确切文件 revision；服务读取当前文件并验证 hash，版本不一致返回冲突。未绑定 revision 的响应不缓存。浏览器目录 provider 必须先 read，再返回对应不可变 bytes 的 blob URL；disconnect 撤销这些 URL。宿主应在预览资源释放后卸载 provider。

Workspace 不持有 Three renderer、场景、材质或模型实例。资源 URL、bytes 与 revision 是加载 adapter 的输入，scope/引用数/预算仍由 AssetManager 维护。

## 最佳实践

### 模块集成

- 在 app/host 生命周期创建 provider，注入项目类型注册与完整领域验证。
- 默认将需要同时编辑的客户端接到同一 authority；显式展示不同 provider 的冲突保证。
- 保留源码 commit、tarball hash 和内容 commit，区分源码归档分发与 npm registry 发布。
- 浏览器与 Node 从各自入口导入；browser bundle 不应包含 fs/http 或服务 token 生成代码。
- 新 provider 必须通过共同 CAS/read/list/remove conformance，并验证其平台能力边界。

### 模块使用

- 草稿记录读取时的文件 revision；保存失败保留草稿，让用户选择重新加载或另存。
- 收到外部变更时，干净文档可重载，dirty 文档进入冲突状态。
- 以独立候选完成数据验证和资源解码后切换预览；失败保留上次有效状态。
- 不把文件名当资源 ID，不扫描任意字符串猜引用，不复制 DataRegistry 的双向引用图。
- 不把 token 写入内容文件、localStorage、日志或提交。CLI 输出 launcher 地址，连接由本地启动页提供。

# ADR 0061：发布声明同时兼容 NodeNext 与 Bundler

## Status

Accepted

## Context

GameKits 的源码使用 Bundler module resolution。部分复杂包按照 ADR 0008 保留 `tsc`
生成的 declaration tree，入口 JavaScript 仍由 `tsdown` 打包。这种组合能保留复杂类型、
多入口和项目引用，但 `tsc` 不会把声明中的相对模块引用改为 Node ESM 可解析的路径。
例如 `export * from "./standard"` 在 Bundler 下可用，在严格 NodeNext 消费方中不能解析目录，
导致 App Host 的公共类型和 helper 出口消失。

workspace 的源码 aliases、`skipLibCheck` 和只执行 JavaScript 的 tarball smoke 都不能证明
下游 TypeScript 项目能正确消费发布包。发布声明需要独立于源码组织方式接受验证。

## Decision

保留 bundled declarations 和 declaration tree 两种构建策略，根据实际类型产物的完整性选择
`gamekitsBuild.bundleDts`，不强制将已有 declaration tree 重新打包。共享 library build 在 `tsc`、`tsdown`
和配置文件复制结束后，对当前包 `dist` 中的 `.d.ts`、`.d.mts`、`.d.cts` 统一执行声明产物规范化。

规范化使用 TypeScript AST 识别静态 import/export、`import()` 类型表达式、外部模块的
import-equals 和相对 module augmentation。它只修改这些节点中的相对模块引用，不改源码、
注释、普通字符串、外部包名或 JavaScript 产物。

每个目标必须能在当前 `dist` 的实际声明文件中定位。文件引用转换为对应的 `.js`、`.mjs`
或 `.cjs` 路径；目录引用明确指向 `index`。这些路径按 TypeScript 的声明扩展名替换规则解析，
不要求把已经打包的 JavaScript 再拆成声明目录对应的文件。找不到目标、越出 `dist` 或存在
无法消歧的声明扩展名时，构建明确失败，不能退回源码路径或猜测目标。

所有声明和已有 declaration map 先完成解析和修改计划，再写入产物。声明文本使用最小范围编辑，
已有 `.d.*.map` 的 generated positions 同步调整，保留原始 source positions、sources 和 names。
source map 编解码使用固定版本的 `@jridgewell/sourcemap-codec`，不自行实现 VLQ。

共享 build 脚本及声明处理 helper 必须进入 Turbo `globalDependencies`，避免工具链修改后命中旧
`dist` 缓存。Release Verify 的触发路径覆盖这两个文件、类型消费 helper 和相关配置。

## Consumer Contract

Release Verify 安装实际 tarball 后，从安装结果的 manifest 发现全部公开类型入口和子入口，
在独立 consumer 中分别以以下配置编译：

- `module: NodeNext` / `moduleResolution: NodeNext`。
- `module: ESNext` / `moduleResolution: Bundler`。

两种配置都启用 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes` 和
`skipLibCheck: false`，不继承 workspace tsconfig，不配置源码 aliases。consumer 使用与构建
相同版本的 TypeScript 和 Node 环境声明；包的公开声明所需的其他依赖必须由发布 manifest 或
明确的宿主 peer contract 提供。

公共入口的命名空间类型导入覆盖声明依赖图；Clock、Data、Camera3D、App Host helper 和
Three driver 的具体调用验证关键类型不会退化为 `any`。两种配置编译得到的 consumer 都在 Node
中执行，与已有 runtime、React peer 和 Vitest consumer smoke 共同构成发布门槛。

## Native Type Dependencies

公共声明引用第三方 runtime 类型时，其类型包属于发布依赖，不能只存在于 workspace 的
devDependencies。例如 Three driver 的 `@types/three`、React UI 的 `@types/react`，以及
Colyseus server 类型需要的 `@types/express`、`@types/debug`。React 和 ReactDOM runtime
继续保持宿主 peer dependency。

Rapier 0.19.3 的官方包将声明作为 ESM 处理，但仍使用无扩展名相对引用；它的 Native World、
EventQueue、RigidBody 和 Collider 因此不能被 NodeNext 正确解析。
[上游 issue #369](https://github.com/dimforge/rapier.js/issues/369) 记录了同一问题。
0.19 系列没有修复版本；选择官方 0.20.0 作为最小兼容升级，其声明使用 CommonJS 解析语义，
保留原生类型身份，运行时仍通过官方 ESM 入口加载。两个 adapter 使用 `^0.20.0`，不扩大到
0.21 系列，也不复制或重新定义第三方 class 声明。

0.20.0 的 WASM 类型还引用标准 `Symbol.dispose`。两个 adapter 的公共入口必须显式声明
`esnext.disposable` 标准 lib reference。`tsdown` 0.22.2 会丢弃该 reference，因此这两个包
保留 `tsc` declaration tree，再执行相对引用规范化。消费者不需要把编译目标改成 ESNext。

发布验证另设纯浏览器类型 fixture：`types: []`、`lib: [ES2022, DOM, DOM.Iterable]`，分别
运行严格 NodeNext 和 Bundler，不能借用 Node 的环境声明补齐标准库。fixture 安装 adapter
manifest 声明的同范围 Rapier runtime，从两边互相赋值真实 native World，检查 EventQueue、
RigidBody、Collider 类型和 runtime class identity，执行 scene step 与资源释放。版本升级还需
通过两个维度现有的 physics conformance、checkpoint/replay 和使用 adapter 的验证应用回归。

## Alternatives

- 全仓库改用 NodeNext 源码导入路径：会扩大源码迁移范围，不能替代实际发布产物验证。
- 所有包强制 bundled declarations：放弃复杂类型和多入口包已有的稳定回退策略。
- 消费方添加源码 aliases 或跳过 library checking：让下游承担构建缺陷，无法证明 tarball 完整。
- 仅用字符串正则追加 `.js`：会误改普通字符串，并且无法区分文件、目录、类型表达式和已存在扩展名。

## Consequences

应用可以继续采用 Bundler 源码工作流，同时向 NodeNext 消费方提供完整的发布类型。
共享构建会更早发现不完整的声明树；严格 consumer 还会暴露仅在 workspace devDependencies
中存在的公开类型依赖。这些问题应修复在发布边界，不能通过降低 consumer 检查强度绕过。

声明处理带来少量构建时间，且需要随新的声明语法和公开 exports 形式维护回归。现有单元回归
覆盖 AST 引用、目录解析、声明映射、幂等和失败前不写入；实际 tarball consumer 负责端到端证明。

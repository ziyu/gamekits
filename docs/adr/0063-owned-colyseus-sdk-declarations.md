# ADR 0063：Colyseus adapter 维护可分发的 SDK 类型入口

## Status

Accepted

## Context

严格 tarball 消费暴露了官方 `@colyseus/sdk@0.17.43` 的 `HTTP.del` 声明错误。源码中的
`public del = this.delete` 被声明生成器展开，两个 overload 的条件类型默认值不满足其保留的
`Prettify<...>` 约束，NodeNext 和 Bundler 都报告 TS2344。官方 `0.18.10` 仍有相同形态，
回退到没有 `del` 的版本则会丢失已有 native API。

GameKits 不能让发布消费者配置源码 alias、跳过库检查或修改安装后的依赖。只修改本仓库的
pnpm patch 也不能修复普通 npm 消费者。另一方面，复制整个 SDK runtime 会增加不必要的维护
成本，并可能破坏官方 class identity。

Colyseus Client、HTTP 和 Room 的声明包含 protected/private 成员。独立生成的声明树拥有
自己的 nominal origin，不能在保持严格检查的同时宣称它与官方另一份 class 声明完全相同。
这个类型边界必须成为明确的 adapter contract，而不是隐藏在构建脚本里。

## Decision

`@gamekits/multiplayer-colyseus/sdk` 是 client SDK 的受支持 native 入口。它导出官方 SDK root
entry 的完整 API；adapter 的公共类型也从此入口引用 Client、Room 和相关类型。Gameplay、Data、Save
和 `multiplayer-core` 继续只使用 GameKits 协议，不依赖该入口。

JavaScript 入口只 re-export 官方 `@colyseus/sdk`。不复制 SDK 实现、不创建替代 class、不包裹或
重写网络方法。SDK 作为 adapter dependency 保持 external，并固定为精确的 `0.17.43`。
同一个官方依赖实例的全部 runtime exports 与 `/sdk` 严格相等。

Adapter 的构造器值直接从官方依赖导入，公开签名通过 `/sdk` 引用类型；这样 bundler 不会把
被内部消费的 `export *` namespace 作为额外内部符号泄漏到 SDK 公共入口。

包构建在普通 library build 后生成专用声明：

1. 读取安装的官方 SDK manifest、全部 23 个声明文件和 MIT LICENSE。
2. 校验精确版本、声明集合及其 SHA-256、许可证 SHA-256。校验记录在
   `packages/multiplayer-colyseus/colyseus-sdk-types.json`，同时记录原始 tarball integrity。
3. 通过 TypeScript AST 确认 `HTTP<R>` 的 `del` 属性和两条 `delete` overload 仍是已审阅形态。
   只把 `del` 属性类型改为 `HTTP<R>["delete"]`，保留所有原生方法、泛型、私有成员和约束。
4. 在临时目录生成声明树，按 ADR 0061 规范化相对引用。生成过程不写入依赖的安装目录。
5. 将声明、原始 LICENSE 和 `PROVENANCE.json` 放入本包的 `dist/vendor/colyseus-sdk`，让
   `/sdk` 的类型入口指向该树。原始上游声明没有 source map；生成的入口也不保留被替换的
   `tsc` entry map，其他 GameKits 声明映射不变。

发布归档包含修复后的完整声明，因此普通 `npm install` 或 `pnpm install` 不需要安装脚本或
本地 patch。声明引用的 Better Call、Shared Types、Msgpackr 和 WebSocket 类型依赖由 adapter
manifest 显式声明，不能依赖 workspace 的提升行为。

## Native Type Contract and Migration

需要 native API 的 app/provider 代码统一从 `/sdk` 导入值和类型：

```ts
import { createColyseusMultiplayerBackend } from "@gamekits/multiplayer-colyseus";
import { Client, type Room } from "@gamekits/multiplayer-colyseus/sdk";

const client = new Client("http://localhost:2567");
const backend = createColyseusMultiplayerBackend({
  endpoint: "http://localhost:2567",
  roomName: "game",
  client
});
const sameClient: Client = backend.native().client;
const room: Room | undefined = backend.native().currentRoom();
```

已有 typed native 调用方应将 client SDK import 从 `@colyseus/sdk` 改为这个入口。服务端
`@colyseus/core` 类型仍从服务端包导入。没有使用原生类型的 GameKits 调用方无需修改。

Adapter 的输入、输出和 `/sdk` 使用同一声明源，支持 Client、Room 的双向类型赋值和继承。
直接 type-import 官方包仍会加载其有缺陷的声明；两份独立声明中的 protected/private 类型
也不承诺 nominal 等同。不能用强制转换来掩盖这个迁移要求。

JavaScript 对象仍然是官方 SDK 对象。存在多个 SDK 版本或不同 peer context 时，应比较
adapter 实际持有的官方模块实例，不能假设 Node 会将不同安装实例合并为同一个 constructor。

## Verification and Maintenance

完整 Release Verify 继续检查全部 43 个 public package 和所有类型入口，包括新增的 `/sdk`。
两个独立编译模式都保持 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`
和 `skipLibCheck: false`，不配置消费者源码 aliases。

Colyseus consumer 必须同时证明：

- Client 和 Room 可在 adapter native API 与 `/sdk` 之间双向赋值，返回类型没有退化为 `any`。
- `http.del` 与 `http.delete` 的完整类型等价，合法 route 保留精确返回值，未知 route 和错误
  返回值假设被 TypeScript 拒绝。
- 原生 HTTP 实现通过注入的 fetch 发出真实 DELETE 请求，保留原生响应形状。
- 独立 JavaScript smoke 对比官方 SDK 与 `/sdk` 的完整 export 集合及每个值的严格身份，
  并验证从官方模块创建的 Client 在 adapter 中原样保留。
- Colyseus 现有 room/server/backend 集成回归继续通过。

来源、版本或修补点变化时构建必须失败。升级 SDK 应重新审阅官方发布、更新来源记录，并运行
上述完整门槛；不能仅更新哈希使检查变绿。官方声明修复后，可以移除声明派生步骤，同时保留
稳定的 `/sdk` 导入路径，并通过同一消费契约验证恢复直接类型转发。

构建脚本与来源记录通过 `gamekitsBuild.releaseInputs` 声明为生产发布输入。即使只修改这些
文件，Auto Changeset 也会生成该包的版本变更；未声明的测试脚本不会单独触发发布版本。

## Alternatives

- 等待上游发布：维护成本最小，但当前无法完成严格发布验收；没有可靠的已修复版本。
- 修改消费方 `node_modules`、执行 postinstall 或依赖仓库级 patchedDependencies：不构成
  独立、普通安装可用的发布包。
- 手写一组缩减版 Client/Room 接口：容易丢失原生能力、泛型和 nominal 约束。
- 复制或重新编译整个 SDK runtime：当前问题只在声明，增加实现维护和运行时身份风险。
- 隐式替换声明却保留混用原始类型的承诺：会隐藏 protected/private origin 的真实变化。

## Consequences

GameKits 承担这份小范围、来源可审计的声明兼容维护，普通消费者得到完整可检查的产物。
现有 typed native 用户需要统一 import 路径；这项迁移成本是明确的公共边界变化。运行时继续
由官方 SDK 负责，GameKits 没有新增一套多人实现。

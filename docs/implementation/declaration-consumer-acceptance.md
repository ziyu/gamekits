# 发布声明与独立消费验收

## Status

Blocked：本项目的声明路径、类型依赖和 Rapier 消费问题已修复；完整发布门槛仍被官方
`@colyseus/sdk@0.17.43` 的两处声明错误阻塞。不能把本记录解释为全部发布检查通过。

验收日期：2026-11-29。工具链：Node 24.22.3、pnpm 11.1.2、TypeScript 5.9.3。
GameKits public package 版本仍为 `0.1.0-alpha.9`，没有手动 bump 或手写 Changeset。
长期构建与消费契约见 [ADR 0061](../adr/0061-node-compatible-declaration-artifacts.md)。

## 已完成的修复

- 共享 library build 规范化实际 `dist` 声明中的相对模块引用，保留 declaration tree 和 Bundler
  工作流，并同步 declaration map 的 generated positions。解析失败时在写入前终止。
- Turbo 的全局依赖包含共享 build 与声明 helper；Release Verify 的 workflow paths 覆盖新增
  helper 和相关配置，避免缓存与 CI 触发遗漏。
- Three driver、React UI、DevTools UI 将公开声明所需的已有类型包移入发布 dependencies，
  保留原版本范围和锁版本；Colyseus adapter 补齐 server 类型需要的 Express、Debug 类型包。
- 两个 Rapier adapter 使用官方 `0.20.0` 系列，保留完整 native 类型身份。公共入口显式引用
  `esnext.disposable`；由于 declaration bundler 会丢失该 reference，这两个包保留 `tsc`
  declaration tree。没有改写官方依赖的安装内容，也没有复制第三方 class 声明。
- 独立 consumer 继承仓库固定的 package manager 版本，从真实 tarball 安装包，使用自己的
  TypeScript 和 Node 环境声明。编译配置没有 workspace aliases，始终使用 `skipLibCheck: false`。

## 验收结果

| 检查                        | 范围                                                                         | 结果                                      |
| --------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------- |
| 声明产物 helper 回归        | AST 引用、目录/文件解析、映射、幂等、失败前不写入、真实双模式编译            | 6/6 通过                                  |
| 官方 Rapier 包探针          | 原始 0.20.0 tarball，2D/3D native World/EventQueue 与 step/free              | 通过                                      |
| 两个物理 adapter 的现有回归 | conformance、body command、kinematic sweep、checkpoint                       | 7 文件、19 测试通过                       |
| 完整发布准备                | 所有 43 个 public package 重建、打包、外部安装                               | 通过                                      |
| 浏览器类型与 native 互操作  | 2D/3D，NodeNext 与 Bundler；`types: []`、ES2022/DOM                          | 两种模式编译及运行通过                    |
| 完整严格声明消费            | 43 包、52 个 public 类型入口，NodeNext                                       | 失败，仅剩 SDK `HTTP.d.ts` 两处 TS2344    |
| 完整严格声明消费补充诊断    | 同一 43 包安装，Bundler                                                      | 失败，同样两处 TS2344                     |
| 单独的排除诊断              | 新独立目录安装 42 包，明确排除 `multiplayer-colyseus`；50 个 public 类型入口 | NodeNext/Bundler 编译与生成代码运行均通过 |
| 既有 runtime smoke          | 同一完整 43 包安装环境，wave 2/base 与 wave 3 smoke                          | 通过                                      |
| 既有 Vitest consumer smoke  | 同一完整 43 包安装环境的 test-utils                                          | 1/1 通过                                  |

浏览器 fixture 从官方 Rapier import native 类型，并与 GameKits 返回的 World 双向赋值，
同时检查 EventQueue、RigidBody、Collider、runtime class identity 和 scene 释放。两个模式的
`--listFilesOnly` 结果都没有 `@types/node`；`lib.esnext.disposable.d.ts` 由包的 reference 提供，
没有借用 Node ambient declarations。

42 包诊断不是 Release Verify 的替代门槛。仓库中的 Release Verify 仍检查全部 43 包；没有
加入过滤、错误豁免、`skipLibCheck`、consumer source alias 或安装后补丁。完整脚本因严格
类型错误退出后，既有 runtime/Vitest smoke 在同一组已安装的真实产物上单独执行；这些成功
结果不改变完整发布检查的失败状态。

## 官方 SDK 发布阻塞

官方 `@colyseus/sdk@0.17.43/build/HTTP.d.ts` 的第 93、94 行为 `HTTP.del` 声明两个泛型
overload。默认的 `OPT` 类型被展开为 conditional mapped type，而约束保留 `Prettify<...>`，
TypeScript 无法证明默认类型满足约束，报告 TS2344。

原因可追溯到官方源码中的未标注 alias：

```ts
public del = this.delete;
```

候选最小上游修复是为 alias 显式保留原方法类型，避免声明生成器展开其泛型默认值：

```ts
public del: HTTP<R>["delete"] = this.delete;
```

独立候选补丁见 [colyseus-sdk-http-declarations.patch](patches/colyseus-sdk-http-declarations.patch)。
该补丁以官方 SDK package 目录为基准，`git apply --check` 已通过；没有应用到 GameKits 的
依赖、发布 staging 或验收 consumer，也没有发送上游 PR。它尚未进入官方发布版本。

另一个独立最小复现用 TypeScript 5.9.3、严格 NodeNext 和 `skipLibCheck: false` 验证了该
annotation 会生成 `del: HTTP<R>["delete"];`，严格消费时保留合法 route 的精确返回类型、
`del` 与 `delete` 的类型等价，并拒绝非法 route。这只证明候选修复的声明与约束方向有效，
没有完整重建官方 SDK，不计入 43 包正式门槛。

对原始官方产物的调查还确认：

- `0.17.24`、`0.17.25`、`0.17.28`、`0.17.29`、`0.17.30`、`0.17.36`、`0.17.40`、
  `0.17.41`、`0.17.42` 以及 `0.18.0`、`0.18.10` 都包含相同的 `del` 声明形态；普通 patch
  或 minor 升级不能证明问题已经修复。
- `0.17.20` 没有该 alias，回退会移除现有 native client 的 `http.del` 能力，不能作为无损修复。
- TypeScript 6.0.3、7.0.2 的独立探针仍报告相同的 TS2344，升级 consumer compiler 无法消除根因。

解除阻塞需要官方兼容版本包含修复，或另行审阅完整的上游依赖发布方案，然后重新执行完整
43 包 Release Verify。不能仅凭局部诊断或本地 patch 宣称发布就绪。

## 复验与证据

正常发布门槛仍为：

```bash
corepack pnpm test:declarations
corepack pnpm verify:release:gamekits
```

本轮完整 staging 与实际安装保留在 `/tmp/gamekits-release-next-types`，单独的 42 包诊断
consumer 在 `/tmp/gamekits-release-diagnostic-42`。这些目录不提交到仓库。

本轮日志：

- `/tmp/gamekits-release-next-types.log`：43 包构建、pack、安装、纯浏览器互操作及 NodeNext 阻塞。
- `/tmp/gamekits-release-next-bundler-43.log`：完整 43 包 Bundler 的同一阻塞。
- `/tmp/gamekits-types-diagnostic-42.log`：42 包、50 个入口的双模式类型与运行验证。
- `/tmp/gamekits-release-next-runtime-43.log`：完整安装环境的既有 runtime smoke。
- `/tmp/gamekits-release-next-testutils-43.log`：test-utils consumer smoke。
- `/tmp/gamekits-physics-nodenext-files.log`、`/tmp/gamekits-physics-bundler-files.log`：无 Node ambient 的文件列表。
- `/tmp/gamekits-rapier-next-tests.log`：两个物理 adapter 的 19 项回归。

仓库完整 build/test/lint/format、World lifecycle 和私有 Lingshan 组合验收在本轮对应工作流中
另行记录；本文件只负责发布声明与包消费证据。

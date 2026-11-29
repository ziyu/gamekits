# 发布声明与独立消费验收

## Status

Closed：完整 43 包发布验证已通过。官方 SDK 本身的声明仍有缺陷，GameKits 通过经过审阅、
随包分发的 `/sdk` 类型入口解决消费阻塞；运行时继续使用原官方 SDK。

验收日期：2026-11-29。工具链：Node 24.22.3、pnpm 11.1.2、TypeScript 5.9.3。
GameKits public package 版本仍为 `0.1.0-alpha.9`，没有手动 bump 或手写 Changeset。
长期构建与消费契约见 [ADR 0061](../adr/0061-node-compatible-declaration-artifacts.md)。
Colyseus 类型来源、原生身份和迁移契约见 [ADR 0063](../adr/0063-owned-colyseus-sdk-declarations.md)。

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
- Colyseus adapter 提供 `/sdk` 入口，运行时原样转发固定的官方 `0.17.43`；构建校验全部 23 个
  上游声明及许可证的哈希，只修正 `HTTP.del` 的属性类型，再分发完整声明、MIT LICENSE 和
  来源记录。所有公开 native 类型从同一入口引用，没有改写依赖的安装内容。
- 包内兼容构建脚本和来源记录通过 `gamekitsBuild.releaseInputs` 纳入自动 Changeset；只修改
  生产输入也会进入正常版本流程，未声明的测试脚本不单独触发版本。

## 验收结果

| 检查                       | 范围                                                                      | 结果                                  |
| -------------------------- | ------------------------------------------------------------------------- | ------------------------------------- |
| 声明产物与 SDK 生成回归    | AST、映射、幂等、真实双模式编译、来源漂移拒绝、依赖不变、修补点校验       | 10/10 通过                            |
| 自动 Changeset 回归        | 真实临时 git 仓库中的独立构建脚本/来源变更、测试排除、无效输入拒绝        | 4/4 通过                              |
| 完整发布准备               | 所有 43 个 public package 重新构建、打包、普通外部安装                    | 通过                                  |
| 完整严格声明消费           | 全部 43 包、53 个公开入口，包含新的 `/sdk`                                | NodeNext/Bundler 编译与生成代码均通过 |
| 浏览器物理类型与 native    | 2D/3D，NodeNext 与 Bundler；`types: []`、ES2022/DOM                       | 两种模式编译及运行通过                |
| Colyseus 原生类型          | Client/Room 双向赋值、非 any、DELETE 精确 route/返回值、错误类型负例      | 两种模式通过                          |
| Colyseus 原生运行时        | 全部 14 项官方 SDK export 与 `/sdk` 集合和值相同，Client 原样注入 adapter | 通过                                  |
| 既有 runtime smoke         | 同一完整 43 包安装，wave 2/base 与 wave 3                                 | 通过                                  |
| 既有 Vitest consumer smoke | 同一完整 43 包安装的 test-utils                                           | 1/1 通过                              |

浏览器 fixture 从官方 Rapier import native 类型，并与 GameKits 返回的 World 双向赋值，
同时检查 EventQueue、RigidBody、Collider、runtime class identity 和 scene 释放。两个模式的
`--listFilesOnly` 结果都没有 `@types/node`；`lib.esnext.disposable.d.ts` 由包的 reference 提供，
没有借用 Node ambient declarations。

首轮验收曾在 43 包消费中复现官方 SDK 的两处 TS2344，并用排除 Colyseus 的独立 42 包环境
定位问题。那次诊断不构成发布通过。本轮最终结果来自完整 Release Verify 同一次执行：重新
构建、打包、安装全部 43 包，完成两种严格类型检查和全部 runtime/Vitest smoke 后正常退出。
没有过滤失败包、错误豁免、`skipLibCheck`、consumer source alias 或安装后补丁。

## 官方 SDK 差异与发行边界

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
该补丁以官方 SDK package 目录为基准，`git apply --check` 已通过，没有发送上游 PR，也没有
改写官方安装目录。正式构建对经过哈希验证的声明副本执行对应的 AST 修正；修正后的完整类型
作为 GameKits 自身的发布产物进入 staging 和 consumer。

首轮独立最小复现用 TypeScript 5.9.3、严格 NodeNext 和 `skipLibCheck: false` 验证了该
annotation 会生成 `del: HTTP<R>["delete"];`，严格消费时保留合法 route 的精确返回类型、
`del` 与 `delete` 的类型等价，并拒绝非法 route。这只证明候选修复的声明与约束方向有效，
没有完整重建官方 SDK，当时没有计入正式门槛。本轮另外直接验证了真实 SDK 的 Router 泛型、
HTTP DELETE 运行行为，以及正式打包后的全部 53 个类型入口。

对原始官方产物的调查还确认：

- `0.17.24`、`0.17.25`、`0.17.28`、`0.17.29`、`0.17.30`、`0.17.36`、`0.17.40`、
  `0.17.41`、`0.17.42` 以及 `0.18.0`、`0.18.10` 都包含相同的 `del` 声明形态；普通 patch
  或 minor 升级不能证明问题已经修复。
- `0.17.20` 没有该 alias，回退会移除现有 native client 的 `http.del` 能力，不能作为无损修复。
- TypeScript 6.0.3、7.0.2 的独立探针仍报告相同的 TS2344，升级 consumer compiler 无法消除根因。

采用 ADR 0063 的正式声明分发方案后，GameKits 发布阻塞已解除。已有 typed native 调用方必须
将 client SDK 的值和类型 import 统一到 `@gamekits/multiplayer-colyseus/sdk`；独立原始 SDK
声明中的 protected/private class 不承诺 nominal 等同。官方 SDK runtime 没有被复制或替换。

## 复验与证据

正常发布门槛仍为：

```bash
corepack pnpm test:declarations
node --test scripts/create-auto-changeset.test.mjs
corepack pnpm verify:release:gamekits
```

最终完整 staging 与普通安装保留在 `/tmp/gamekits-release-sdk-compat`。来源检查、自动版本
fixture 和消费者测试没有修改上游依赖，也没有生成手写 changeset。这些临时目录不提交到仓库。

本轮日志：

- `/tmp/gamekits-release-sdk-compat.log`：最终 43 包完整发布验证，53 个入口双模式严格编译、
  原生类型/运行时身份、既有 runtime 与 test-utils smoke 全部通过。
- `/tmp/gamekits-sdk-declarations-tests.log`：声明 helper 与 SDK 来源/修补回归，10/10。
- `/tmp/gamekits-sdk-auto-tests.log`：真实 git fixture 的自动 Changeset 回归，4/4。

仓库完整 build/test/lint/format、World lifecycle 和私有 Lingshan 组合验收在本轮对应工作流中
另行记录；本文件只负责发布声明与包消费证据。

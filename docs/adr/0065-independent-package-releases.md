# ADR 0065：独立包版本与按需发布

## Status

Accepted. Supersedes the lockstep version policy in ADR 0008.

## Context

GameKits 的包按领域独立组合，新增工具包不需要让无关的 runtime、driver 和 adapter 同时升版。
原 Changesets fixed group、全包相同版本断言、统一 staging 版本和整体 Git tag 把独立模块绑定成一次全量发布。
新包与主分支版本不同还会在构建前使 PR 检查失败。

只删除 fixed group 无法解决问题：打包、依赖解析、registry 检测、上传集合和发布记录都必须保留每包版本。
验证一个包需要构建内部依赖，但验证闭包不能决定 npm 上传范围。

## Decision

- 使用 Changesets 原生独立版本，`fixed` 和 `linked` 均为空。Changesets 根据实际 changeset 及内部依赖关系生成 Version PR。
- 保留 prerelease 的 `initialVersions` 和已消费 changeset；迁移发布策略时不重新执行历史 changeset。
- 每包 `package.json.version` 是版本的唯一来源。明确传入的版本只用于校验选择，不允许 staging 隐式改写源码版本。
- `workspace:*` 在发布产物中解析为被依赖包的版本，`workspace:^` / `workspace:~` 保留相应范围语义。需要变更精确依赖的消费者由 Changesets 联动升版；无关包不变。
- 自动 changeset 依据 PR 与 base 的 merge-base，覆盖源码、发布静态文件和声明的构建输入；只改版本、源内测试或开发文档不会生成业务包发布记录。手写 changeset 只覆盖它声明的包。
- registry 预检生成明确的每包发布计划：上传缺失版本、修复过期标签或跳过。默认检查所有公开包，但只对待上传包构建、只对待更新包执行 npm 写操作。
- 显式选包不隐式扩大发布集合。缺失的精确内部依赖必须已发布或包含在选择中。验证闭包可以更大，并使用真实安装的 tarball 检查 API、声明、CLI 与静态资源。
- 版本存在时不重复上传，部分失败可以重跑；主标签不得回退到较旧版本。alpha/beta/rc 不覆盖 latest。
- 每包使用 `@gamekits/<slug>@<version>` Git tag 和 GitHub Release。保存源提交，npm 成功而 GitHub 记录失败时可恢复；保留历史整体版本 tag，不移动现有版本记录。

## Consequences

新增叶子包和局部修复不会触发无关包升版或上传。修改被许多包精确依赖的基础包仍可能带动多个消费者，
这些发布对应实际依赖清单变化，不能通过跳过消费者更新来隐藏兼容关系。

消费者应按使用的包及依赖约束选择版本，不能再假设所有 GameKits 包的 alpha 序号相同。
完整 PR 验证继续覆盖所有公开包；实际发布只验证待上传包及其依赖闭包，减少没有产物变化的工作。
操作步骤与恢复方式统一维护于 [发布手册](../release.md)。

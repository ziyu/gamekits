# W1 迁移包来源与 AWS 接续记录

- 接续起点：`0514ff0a2d366f5ab5d32cea32affd3505451515`（W0，基于 Web 基线 `451c53657cbd2ecb9cef4d27c4a4179fee2e153a`）。
- 迁移包来源：`/home/ec2-user/work/gamekits-handoff-247/`，经 SSH 接收并核验 SHA-256。
- 本工作树：AWS VPS 上 `gamekits` 仓库的 linked worktree，分支 `gamekits-nsh-w1-aws`。

## 迁移包校验

| 文件                  | SHA-256                                                            |
| --------------------- | ------------------------------------------------------------------ |
| `w0.bundle`           | `e7c641fee257aba0c70d67cb4403ad103b93839b63d12e11602834b4589080f3` |
| `w1.patch`            | `7f808f1da721de0e932520bf3f57ddf7ea1750e7ab07ac45992c770e4588631c` |
| `w1-untracked.tar.gz` | `faddd9f8abe656c9405a1c646cfd8ed50e8dca6fa507a549b17bbf0790534403` |
| `transfer.tar`        | `f4c5b7bd08f6eab08b40c450810fae6df5c959e05afb209fe252883554339c43` |

## 应用方式

1. `git apply --check w1.patch` 通过后应用，得到 14 个已跟踪文件改动。
2. 解压 `w1-untracked.tar.gz`，排除 `_*` / `*/._*` AppleDouble 元数据，得到 15 项新增（其中 `docs/implementation/nsh-w1-migration/` 按目录计一项）。
3. 原样保留 `docs/implementation/nsh-w0-framework-report.md`、`docs/adr/0071-*.md` 与 `docs/implementation/nsh-w1-migration/` 下的历史采样。
4. Winbook 复核材料复制到 `docs/implementation/nsh-w1-migration/winbook/`。

## 未转出、不可 cherry-pick 的部分

- Winbook 后续本地提交 `febbfe3ced70394daab867bddf754821d3cdac17`、`aa5d356f27dfd3fae7436cdb769bbaacfe42a819` 未包含在本迁移包内。
- Winbook 最后一轮 Windows 正式包与升降台 WIP 未转出。
- 本工作树不声明与上述提交同步；后续如需复用，只能按 Winbook 对照记录在新的可移植提交中重新实现。

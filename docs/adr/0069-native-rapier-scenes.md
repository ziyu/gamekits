# ADR 0069：NSH 注入原生 Rapier，保留 PhysicsScene 边界

NSH 0.9.0 的原生应用 VM 不提供 WebAssembly。选择是把可信、锁定的 Rapier 作为本地库链接，不模拟浏览器 WASM API，不并开 V8，不把碰撞或游戏规则移进窗口/GPU 循环。浏览器 profile 仍选原有 Rapier compat 后端。

- `native/gamekits-rapier` 拥有 f32 Rust solver 和场景资源，没有 NSH、图形或窗口依赖。`native/gamekits-nsh` 的 `physics-rapier` 和 `viewport-wgpu` 两个 feature 独立；`RapierScene` 是 VM 拥有的同步原生对象，显式 dispose 可立即释放，不等待 GC。
- NSH 应用通过 `runtime.physics` 列出 `2d`、`3d`。目标按维度选择 `physics-rapier2d` 和 `physics-rapier3d`，保留双维度 `physics-rapier` 入口。Web 按需导入各自的适配器并保留 Recast 内核的动态导入。场景可以在鼠标进入或获得焦点时预热，挂载仍等待适配器就绪。
- 私有 `@gamekits/physics-rapier-native` 把注入的对象映射为现有 `PhysicsBackendAdapter` / `PhysicsScene`；稳定 ID、query options、contact 和 timing 均使用现有领域约定。世界使用一个有序 f32 命令缓冲；`step` 合并提交，返回连续的 body/contact 状态。离散空间查询显式提交一个带维度、形状、过滤和稳定槽位的包，直接使用 Rapier 的查询管线。读取未提交修改与 checkpoint 也有同步边界；渲染线程不参与。
- 应用的 fixed tick、输入、碰撞后行为和 TSX 只有一份。后端以 capabilities 声明其范围，不支持的 query/shape 明确失败。原生序列化字节只对匹配 backend、维度、scene、格式版本的可信回放有效，不是交换格式。跨后端只传领域状态，在可重建的边界继续执行；不承诺从任意接触岛的 pose/velocity 重建 solver manifold、岛和 warm-start。
- 私有快照同时检查领域 ID 表和 solver 字节。Native 使用版本标记与 CRC，先解码候选，再替换 live world；Web profile 对原 compat 的 byte snapshot 与 JSON 表加完整性校验，再交还原 adapter 恢复。拒绝异 backend、scene、维度或意外损坏时不替换 live world。完整性校验不是对外部文件的认证，不提供旧私有格式迁移。
- 同一 crate 版本也不构成跨目标位确定性承诺。升级 npm 包、Cargo.lock、编译配置或 bridge ABI 必须用两套真实运行时比对离散输出、数值容差、资源释放和批开销。
- 通用快照与释放门禁使用 `node scripts/nsh/replay.mjs run linux`（或 `macos`），依次执行 Web、原生、Web 回传。设置 `NSH_BROWSER` 指定 Chrome，`RAPIER_EVIDENCE` 指定结果目录。
- 角色、战斗、弹体和同批通用命令、空间查询、接触岛对照由 `apps/sandbox/test/physics/` 装配。按顺序运行 `node apps/sandbox/test/replay.mjs web`、`node apps/sandbox/test/replay.mjs linux`、`node apps/sandbox/test/replay.mjs compare linux`。原生目标也可选 `macos`。

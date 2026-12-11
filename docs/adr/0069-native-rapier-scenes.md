# ADR 0069：NSH 注入原生 Rapier，保留 PhysicsScene 边界

NSH 0.9.0 的原生应用 VM 不提供 WebAssembly。选择是把可信、锁定的 Rapier 作为本地库链接，不模拟浏览器 WASM API，不并开 V8，不把碰撞或游戏规则移进窗口/GPU 循环。浏览器 profile 仍选原有 Rapier compat 后端。

- `native/gamekits-rapier` 拥有 f32 Rust solver 和场景资源，没有 NSH、图形或窗口依赖。`native/gamekits-nsh` 的 `physics-rapier` 和 `viewport-wgpu` 两个 feature 独立；`RapierScene` 是 VM 拥有的同步原生对象，显式 dispose 可立即释放，不等待 GC。
- 私有 `@gamekits/physics-rapier-native` 把注入的对象映射为现有 `PhysicsBackendAdapter` / `PhysicsScene`；稳定 ID、query options、contact 和 timing 均使用现有领域约定。世界使用一个有序 f32 命令缓冲；`step` 合并提交，返回连续的 body/contact 状态。读取未提交修改、离散 ray 和 checkpoint 有额外同步边界，渲染线程不参与。
- 应用的 fixed tick、输入、碰撞后行为和 TSX 只有一份。后端以 capabilities 声明其范围，不支持的 query/shape 明确失败。原生序列化字节只对匹配 backend、维度、scene、格式版本的可信回放有效，不是交换格式。跨后端只传领域状态，在可重建的边界继续执行；不承诺从任意接触岛的 pose/velocity 重建 solver manifold、岛和 warm-start。
- 同一 crate 版本也不构成跨目标位确定性承诺。升级 npm 包、Cargo.lock、编译配置或 bridge ABI 必须用两套真实运行时比对离散输出、数值容差、资源释放和批开销。

# ADR 0071：RenderObject 驱动 2D wgpu DrawList、纯数学 3D 相机遮挡与跨端存档 Profile（W1）

- 状态：Accepted（W1 迁移 Tiny Camp 与 Character Controller Lab 落地）
- 日期：2026-12-12
- 相关：[ADR 0003](0003-general-render-objects-and-input-decoupling.md)、[ADR 0069](0069-native-rapier-scenes.md)、[ADR 0070](0070-nsh-wgpu-framework-foundation.md)

## 背景

将 `apps/sandbox` 的 Tiny Camp（2D 表现 + 3D 小预览 + 存读档）与 Character Controller Lab（3D 试炼场 + 第三人称相机遮挡 + Rapier3D）迁至同源 NSH + wgpu 时，原有实现存在三处与 Phaser/Three 强绑定的耦合点：

1. Tiny Camp 的 `sandbox-render-sync-module.ts` 原先直接调用 `renderer.native()` 上的 Phaser 私有对象修改子节点（阴影、状态环、进度条、身体 tint），无法在非 Phaser 渲染器上复现 213 个 `RenderNode` 树。
2. Character Controller Lab 的第三人称相机遮挡（`camera.ts`）依赖 `THREE.Raycaster` 针对 Three.js 场景网格做射线相交，无法直接运行在无 Three.js 的 wgpu 原生/Web 场景。
3. Sandbox 存档在不同端需要统一落到 `SaveManager` + `SaveContributor` 契约，但底层 Web 应使用 IndexedDB、macOS 原生应使用原子 `SlotFiles` 文件系统，且须兼容损坏 `.slot` 诊断跳过。

## 决策

1. **在 `@gamekits/renderer-core` 补充 `RENDER_TARGET_STATE_COMMAND`（`"target.state"`）**：
   - 将子节点增量状态更新（`visible`、`alpha`、`transform`、`props`）提升为渲染器无关的 `RenderCommand` 协议。
   - `sandbox-render-sync-module.ts` 统一通过 `renderer.command(objectId, { type: "target.state", target, args })` 驱动节点更新；`@gamekits/renderer-phaser`、`@gamekits/test-utils`（`MemoryRenderer`）和 `@gamekits/driver-wgpu` 均实现该命令。
   - 在私有 `@gamekits/driver-wgpu` 中新增 `createWgpu2DSceneRenderer`：维护 `RenderObject` / `RenderNode` 层次结构与变换传播，并按 `depth` 排序编译为批处理 `WgpuDrawList2D`，保证「单点修改表现定义（如 worker 身体 tint）即可在 Web + macOS 同步生效」，不出现第二套平行画图代码。
   - Tiny Camp 右上角 3D 预览卡片改为第二个独立 `GameViewport`（独立 `AppHost` + `WgpuGameDriver`，通过 `interactive={false}` 禁输入焦点），复用同一 `ViewportApi` 多 slot 机制。
2. **纯数学 3D 相机遮挡（`camera-math.ts`）**：
   - 将第三人称轨道/缩放/平滑与解析射线相交（OBB 四元数逆旋 slab + 球体相交，直接消费 `PhysicsScene` 课程障碍物）抽离为无 Three.js 依赖的 `camera-math.ts`。
   - 保持与原 `camera.ts` 相同的灵敏度、俯仰角限制、最小离地高度和遮挡回拉常量；原 `camera.ts` 与 `camera.test.ts` 保持兼容并新增解析遮挡单测。
3. **跨端存档 Profile（`@gamekits/nsh-profile/save`）**：
   - 新增 `scripts/nsh/profiles/save.web.ts`（使用 `@gamekits/save-indexeddb` 的 `createIndexedDbSaveStore`）与 `scripts/nsh/profiles/save.native.ts`（使用 `@gamekits/platform-nsh` 的 `createNshPlatformSaveStore` + `SlotFiles` 原子写替换，并通过 `onDiagnostic` 跳过损坏 `.slot`）。
   - Tiny Camp 业务会话通过 `@gamekits/nsh-profile/save` 获取统一 `SaveStore`，再装配标准 `createSaveManager` + `createSandboxSaveContributor`，不写平台分支代码。

## 后果

- Tiny Camp 与 Character Controller Lab 在 Web（WebGPU + Rapier WASM + IndexedDB）与 macOS 原生（wgpu/Metal + Rust Rapier + 原子文件槽位）共用完全同一份 TSX、玩法运行时、内容与存档贡献者。
- 固定 tick 同输入回归在 Web 与 macOS 之间达到数值最大绝对误差 `0.000`（328 项数值 + 67 项精确离散值零偏差）。
- wgpu 的 Web 与原生渲染器共用球体和胶囊的 mesh batch 语义。两者用同一双半球拓扑，胶囊按实例尺寸分开两个赤道。课程球体直接消费碰撞形状的半径，角色尺寸和标牌定义与 Three 入口共用。NSH 标牌由 TSX 投影视口坐标，使用课程几何判断锚点遮挡。
- Tiny Camp 前置资源组从 DataRegistry 注册到 AssetManager。各 profile 从原 SVG 生成各自纹理输入格式，渲染器根据真实加载状态生成 sprite draw command。两种预览入口用同一份场景尺寸、颜色和时间采样。

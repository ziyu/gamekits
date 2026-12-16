# ADR 0068：NSH 作为可选 UI 宿主，绘制后端独立装配

NSH 提供 TSX 布局、原生输入控件、窗口、表面和生命周期。它不决定游戏使用哪个 ECS、图形 API 或物理库。不能因为 Apple 提供一个基于 wgpu 的 GPU 槽，就让 NSH 和 wgpu 互为必要依赖。

- `@gamekits/nsh-ui` 是私有组件包；`GameViewport` 接受注入的槽组件和会话端口，不导入 `driver-wgpu`、`gpuView` 或 WebGPU。App Host 仍是唯一 tick 入口；绘制线程不运行游戏规则。
- 目标 profile 可以选择浏览器注册的 canvas，或 Apple 的 `gamekits-nsh/viewport-wgpu` 插件。只有插件接触 NSH 的 `GpuFrame`，借用当帧 target；`native/viewport-wgpu` 只依赖 wgpu，不创建窗口、不依赖 NSH。其他 NSH 视图不需要该插件，现有 wgpu 用户不需要 NSH。
- 夹具从同一入口构建。选择图形后端在装配时完成，不复制 HUD、游戏模块或屏幕；着色程序由夹具提供。私有验证 ABI（标量、flags、纹理和三角形）不是通用 Renderer API。不能把验证夹具对某一后端的选择解释为项目默认后端。
- 保持 NSH 的冻结内建对象。Koota 的数值实体扩展只能在受版本校验的模块局部实现；不放宽 VM 权限，不把这种适配引入旧 Web 构建。WASM 替代后端需要通过原领域协议验证，不重写 AI 或游戏规则。

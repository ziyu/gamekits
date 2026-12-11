# ADR 0066：wgpu 宿主的动画、音频与存档边界

## Status

Accepted.

## Context

原生 wgpu 应用在 V8 或 QuickJS 中运行同一份游戏逻辑。Rust 宿主持有 GPU、音频设备和存档目录。若把每个关节的矩阵传回 JavaScript 再上传，数据会在两个运行时之间往返。若在 Rust 中重新实现动画状态机或存档迁移，两种 JS 引擎就难以复用 GameKits 已有的领域协议和测试。

## Decision

- Animator Core 提供每层的播放时间、权重和模式。wgpu driver 按帧批量提交这些参数，Rust 使用模型的骨架和逆绑定矩阵计算姿态，GPU 完成顶点蒙皮。
- Audio Core 定义播放实例和混音请求。Rust 宿主用 `cpal` 连接音频输出设备，headless 运行时按模拟时间推进同一个混音器。两种输出方式都将播放完成事件交回 Audio Core。
- SaveManager 拥有 envelope、contributor 和迁移。Rust 将存档数据与 metadata 写入同目录的单个临时文件，调用 `sync_all` 后重命名为正式记录。两种 JS 引擎共享文件格式。

## Consequences

原生宿主要分别为 V8 与 QuickJS 绑定同一组 bridge 操作。跨引擎的冷启动存取验证覆盖真实磁盘格式，虚拟混音器可以验证播放事件，音频设备的实际输出需在桌面环境验证。

# Sandbox W4 AWS 候选记录

事项 247。实现基线 `10aeaa4bbeadccca8042ce970be3290189ca4a51`，冻结 Web 对照 `451c53657cbd2ecb9cef4d27c4a4179fee2e153a`。构建、回放与实屏证据保存在原工作树的 `.nsh-cache/w4/aws/`。发布入口及兼容边界见 [ADR 0073](../adr/0073-shared-nsh-sandbox-entry.md)。

## 入口与回归

- Web 开发入口是 `corepack pnpm dev:sandbox`，正式站点由 `corepack pnpm --filter sandbox build` 生成到 `apps/sandbox/dist`。GTK 入口和 Web 共用 `apps/sandbox/nsh.app.json`、`src/nsh/App.tsx` 及 `SandboxShell.tsx`。`domain.ts`、场景 session 和 `src/scenes/` 的共享玩法仍由 TypeScript 实现。
- 删去 Sandbox 独有的 Vite 页面入口、旧 React/DOM 场景和样式、旧 Web App Host 组合以及本地 DevTools wrapper。保留仍被其他应用消费的 React UI、DevTools UI、Web 平台、Phaser、Three 和物理 adapter 的公开包。旧 Web 通过 `scripts/nsh/baseline-sandbox.mjs` 从固定提交取出。
- W3 `linux-replay.log` 的第四个失败是 W1 固定步进对照页，宿主报 10 秒内页面无渲染。其余为 Tiny Camp 暂停控件、Combat 等待和 Animator 等待。W4 `linux-suite.log` 含全部四项的通过结果，整套 Linux 测试宿主 15/15。首次 Web 测试宿主 14/15，八场景释放用例报宿主单步 10 秒未返回，单独运行通过，见 `web-lifecycle-final.log`。两个宿主执行的固定回放均通过。
- W2 对照覆盖 6 种 Combat delivery、12 个在途 tick、12 个 Animator 样本，299 个数值与 464 个离散字段完全相同，结束视口数为 0。W3 冻结 Web 对 NSH Web 的 AI、Navigation、Projectile 对照完全相同。NSH Web 对 GTK 的 AI、Navigation、Blackglass 离散字段完全相同，最大浮点绝对差 `7.11e-15`。Projectile 离散字段完全相同，诊断 `checkpointBytes` 有跨后端差异，`fireDirectionErrorRadians` 最大绝对差 `2.11e-8`。原始比较见 `w2-comparison.json` 和 `comparison.json`。
- 旧档从冻结 Web 的 Host 页实际保存为 tick 6。将原始两条存储记录放入新 Web 的同源本地存储后，正式包加载出同一 tick。无槽报缺失，损坏槽报解码失败，正常保存后 IndexedDB 槽优先加载。证据为 `web-legacy-save.json` 和 `web-legacy-save.png`。
- 冻结 Web 和新 Web 八场景均有本轮实际浏览器操作及录像，分别在 `browser-w1/`、`browser-w2/`、`browser-w3/`。W1 比较原 Web 和新 Web 的固定输入及 Tiny Camp 字段，W2 比较 Combat 和 Animator，W3 操作 AI、Navigation 与 Projectile。新 Web 主场景画布的 WebGPU 外部实例在 AWS 软件环境仍失效，预览画布报告就绪。

## DevTools 与弹体

七个标准面板使用既有 DevTools panel、snapshot、trace、diagnostics 与 profiler 模型。Host Services 展开服务/依赖，Runtime Flow 展开 runtime 或 trace，Multiplayer 展开权威同步快照，Content 展开注册内容，Presentation 展开输入/视图来源，Performance 展开帧与 span，Save 展开存档槽与诊断。NSH 外壳提供筛选、逐层展开、JSON 复制、右侧和底部停靠、边缘拖动缩放及关闭。Commands 调用实际注册的命令，Sandbox 的 `sandbox.toggle_pause` 可观察地改变 Tiny Camp 的 Pause/Resume 状态。

Web 正式包在 `web-checked/` 留有七个面板实屏、真实按键触发的 Helios Caster 结果及独立弹体 JSON。用例检查右侧宽度、底部高度、剪贴板 JSON 和可操作命令。导出含保留的 shot 与同一 correlation ID 的 owner/authority/remote 记录或物理岛样本。切至 DevTools 筛选框输入数字与 Space，退出并再次导出，shot 列表相同。GTK 实屏和文件证据位于 `gtk-checked/`，含调整宽度、七个标签、Multiplayer 详情、宿主复制请求、输入过滤、焦点隔离验证及刚体武器。`gtk-pointer-final/` 记录窗口缩放、Forest 点选、持续拖拽、窗口失焦、滚轮与备注焦点。`gtk-w2/` 记录 Combat、Animator 和 Audio 的设备拒绝解锁路径。

## 性能门禁

`W4 separates the Blackglass and AI workloads` 使用同一地图、250 个单位和相同固定 tick，单独计冷烘焙、会话启动、backend query、runtime 步进与 snapshot。每步实测 250 次 route sample，下列数字为 8 步中位数，单位 ms。Snapshot 含画面投影数据的准备，GPU 合成与呈现另受软件宿主限制。

- GTK/QuickJS AOT 优化前：烘焙 339.49，启动 29.56，runtime 62.95，其中 query 60.26，snapshot 4.89，Canvas draw 2.19。
- GTK/QuickJS AOT 优化后：烘焙 896.59，启动 51.15，runtime 118.97，其中 query 114.70，snapshot 6.88，Canvas draw 3.73。输入规模相同，两次采样墙钟差异较大，结果不足以证明提速。代码复用连续 field sample 的 Detour filter，减少重复配置与一次已隔离结果的拷贝。运行时继续复用 provider 已缓存的同源 Recast artifact。
- AWS Node 上用同一 `@gamekits/navigation-recast` backend 的原生 WASM 路径：烘焙 77.52，启动 36.83，runtime 2.61，其中 query 2.12，snapshot 0.30。这是替代内核的对照测量，Linux 正式包仍使用 AOT。单独的 AI 固定压力样本在 QuickJS 上分别得到 13.99 和 43.71 ms 的 simulation p95，在 Node 上为 2.39 ms。
- Linux 整套回放中的 Blackglass 250 单位长样本测得 p95 777.53 ms，4 ms 门禁未过。模拟负载、查询行为、Recast 来源和平台 pins 保持一致。测量日志为 `linux-timing-before.log`、`linux-timing-after.log`、`node-wasm-timing.log` 和 `linux-suite.log`。

## 仓库检查

Sandbox domain 和 NSH TypeScript 检查通过。定向 Vitest 6 文件、31 项通过，`bench:world` 通过。仓库级 lint 102/102、串行 build 56/56、串行 test 102/102，Sandbox 96/96。首轮并行检查碰到 Animator 声明产物导入解析错误和 AI/Audio 的 5 秒超时，串行检查通过，原阈值保留。仓库级 format 报未修改的既有格式差异，范围见 `root-format.log`。

## 本机复现

沿用 [W1 AWS 环境](nsh-w1-aws.md) 与 [W3 AWS GTK 和 Binaryen 环境](nsh-w3-aws.md)。在独立终端启动冻结 Web 或 NSH 正常开发入口，使用 4481 作冻结对照，5173 作开发预览。

```sh
export evidence="$PWD/.nsh-cache/w4/aws"
node scripts/nsh/baseline-sandbox.mjs serve 4481
corepack pnpm dev:sandbox
corepack pnpm --filter sandbox build
python3 -m http.server 4480 --bind 127.0.0.1 --directory apps/sandbox/dist
node scripts/nsh/build.mjs sandbox linux package
xvfb-run -a node scripts/nsh/w4-web-smoke.mjs "$PLAYWRIGHT_ENTRY" "$CHROMIUM" http://127.0.0.1:4480/ "$evidence/web-checked"
xvfb-run -a -s '-screen 0 1440x900x24 -nolisten tcp' \
  python3 -B scripts/nsh/w3-linux-smoke.py .nsh-cache/out/linux/GameKitsSandbox/GameKitsSandbox "$evidence/gtk-checked" --w4
```

GTK 使用独立 `XDG_DATA_HOME` 保留场景导出文件，Xvfb 内需有 W3 记录的 DBus/AT-SPI 环境。AWS 浏览器 WebGPU 软件合成缺陷沿用 W1–W3 门禁。硬件 GPU、Windows 默认包、macOS Metal、原生系统 IME、跨机器联网、物理音频和长时运行均未验证。Winbook 源码未迁入。

# GameKits

GameKits 是面向多个独立游戏复用的 TypeScript 游戏框架实验仓库。

## 常用命令

```bash
corepack pnpm install
corepack pnpm dev --app sandbox --target linux
corepack pnpm nsh package --app survey --target web
corepack pnpm nsh test --app relay --target linux
corepack pnpm dev:sandbox
corepack pnpm dev:game
corepack pnpm test
corepack pnpm build
corepack pnpm lint
corepack pnpm format
corepack pnpm bench:world
corepack pnpm bench:physics:check
corepack pnpm bench:multiplayer:check
corepack pnpm bench:gameplay:check
corepack pnpm bench:checkpoint:check
corepack pnpm bench:diagnostics:check
```

Sandbox 默认在 `http://127.0.0.1:5173/` 启动，共用 NSH Web 与 Native 源码。构建产物、SDK 和目标 profile 见 [Sandbox 构建与装配](docs/adr/0073-shared-nsh-sandbox-entry.md)。

## 文档入口

- [文档总览](./docs/README.md)
- [整体设计](./docs/project-design.md)
- [架构设计](./docs/architecture.md)
- [实现原则](./docs/implementation-principles.md)
- [最佳实践](./docs/best-practices.md)
- [发布手册](./docs/release.md)
- [开发文档治理](./docs/development-governance.md)

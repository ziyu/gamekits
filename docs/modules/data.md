# Data 模块设计

## 定位

Data 是游戏内容定义的统一注册、校验、索引、引用追踪和来源追踪层。它不是某个玩法模块的私有 Map，也不是一套强制开发者遵循的内容模板。

相关包：

- `@gamekits/data`

核心原则：

- 游戏开发者拥有自己的数据模型。GameKits 不强制定义“英雄应该长什么样”“怪物应该有哪些字段”“建筑必须有哪些配置”。
- Data 只提供弱约束：进入 DataRegistry 的数据必须能声明 `type` 和 `id`，并能被对应 DataTypeDefinition 理解。
- DataType 可以由 GameKits 内置，也可以由游戏项目、插件、mod、编辑器工具自由定义。
- DataPack 是数据交付单元，不是内容包模型，也不是内容分类模型。用户可以按英雄、怪物、建筑、关卡、章节、DLC、mod 或任意业务方式组织文件。
- 内置类型是可引用的能力积木，不是必须继承的数据模板。游戏可以定义自己的 `game.hero`，再选择性引用 `gas.actor`、`gas.ability`、`render.object`、`physics.body`、`tca.rule` 等内置类型。
- 资源引用可以作为数据字段存在，但资源加载和状态管理属于 Asset 模块。

## 自由数据模型

Data 模块必须优先服务真实游戏内容生产，而不是要求所有项目先适配框架预设分类。

允许的真实组织方式：

```txt
content/
  heroes/
    ember-knight.ts
    frost-archer.ts
  monsters/
    forest-slime.ts
  buildings/
    stone-workshop.ts
  chapters/
    chapter-01.ts
```

一个业务文件里可以混合多种数据：

```ts
export const emberKnightEntries = [
  { type: "game.hero", id: "hero.ember_knight", data: { ... } },
  { type: "gas.actor", id: "actor.ember_knight", data: { ... } },
  { type: "gas.ability", id: "ability.flame_guard", data: { ... } },
  { type: "render.object", id: "render.hero.ember_knight", data: { ... } },
  { type: "physics.body", id: "physics.hero.ember_knight", data: { ... } },
  { type: "tca.rule", id: "rule.ember_knight.low_health_guard", data: { ... } },
];
```

也允许一个 DataPack 只包含某类数据，例如纯 localization、纯 map、纯 mod manifest。GameKits 不从文件夹、文件名或 DataPack id 推断业务语义。

## DataType

DataType 是加载器和运行时理解数据的入口。它只说明某一类数据如何校验、归一化、提取引用和建立索引，不规定用户必须如何组织内容。

```ts
export type DataTypeId = string;
export type DataId = string;

export type DataKey<TType extends DataTypeId = DataTypeId> = {
  type: TType;
  id: DataId;
};

export type DataTypeDefinition<TData> = {
  type: DataTypeId;
  schemaVersion?: number;
  migrations?: DataSchemaMigration[];
  validate?: DataValidator<TData>;
  normalize?: DataNormalizer<TData>;
  references?: DataReferenceExtractor<TData>;
  indexes?: DataIndexDefinition<TData>[];
  metadata?: Record<string, unknown>;
};
```

类型命名应使用命名空间，避免不同游戏、mod 或插件冲突：

- GameKits 内置类型：`asset.definition`、`render.object`、`physics.material`、`physics.body`、`physics.collider`、`tca.rule`、`gas.actor`、`gas.ability`、`gas.effect`。
- 游戏自定义类型：`game.hero`、`game.monster`、`game.building`、`game.quest`、`game.biome`。
- 工具或插件类型：`editor.brush`、`mod.manifest`、`localization.bundle`。

DataRegistry 不硬编码 gameplay 类型。模块或项目通过注册 `DataTypeDefinition` 扩展能力。

## DataDocument

DataDocument 是 DataRegistry 的最小注册单位。每条文档必须声明自己的 `type`，加载器只需要知道“这条数据是什么类型”，不需要理解用户的目录分类。

```ts
export type DataDocument<TData = unknown> = {
  type: DataTypeId;
  id: DataId;
  data: TData;
  schemaVersion?: number;
  sourcePackId?: string;
  namespace?: string;
  priority: number;
  tags: string[];
  metadata?: Record<string, unknown>;
};
```

DataDocument 的 `data` 字段完全由对应 DataTypeDefinition 解释。GameKits 不要求 `game.hero` 必须引用 GAS，也不要求 `game.monster` 必须有 health、level、loot、sprite 等字段。这些都是游戏自己的设计。

## DataPack

DataPack 是数据交付单元。它负责把一批已物化的数据交给 DataRegistry，并保留来源、版本、优先级和依赖信息。它不表达“这是英雄域、怪物域、建筑域”这种业务分类，也不代表完整 Content Package；这类分类由用户自己的数据类型、文件目录、tag 或编辑器项目结构表达。

```ts
export type DataPack = {
  id: string;
  version: string;
  namespace?: string;
  priority?: number;
  entries: DataPackEntry[];
  dependencies?: DataPackDependency[];
  patches?: unknown[];
  metadata?: Record<string, unknown>;
};

export type DataPackEntry<TData = unknown> = {
  type: DataTypeId;
  id: DataId;
  data: TData;
  schemaVersion?: number;
  namespace?: string;
  priority?: number;
  tags?: string[];
  metadata?: Record<string, unknown>;
};
```

DataPack 的职责是运输数据和追踪数据来源，不是替用户设计内容分类。一个 DataPack 可以代表：

- 基础游戏数据。
- 某个章节的数据 section。
- 某个英雄包的数据 section。
- 某个 mod 的数据 section。
- 某个编辑器导入批次的数据 section。
- 某个远程活动配置的数据 section。

## DataPack 与 Content Package 边界

Data 模块只处理已经物化的 DataPack 对象。它不负责发现内容来源、读取文件、解压内容包、解析远程 manifest、处理权限、执行脚本或挂载资源文件。

长期边界：

```txt
Content Package / App Host profile / Editor / Test Fixture
→ materialized DataPack[]
→ DataRegistry.registerPack(...)
```

因此 `@gamekits/data` 不定义 `DataPackSource`、`DataPackLoader` 或 `DataPackManifest`。这些概念属于未来 Content Package System、平台 adapter、编辑器导入器或 app/profile 层。

DataPack 可以携带轻量元数据，例如 source pack id、namespace、priority、metadata。包依赖只表达最终 DataRegistry 中的可用性和精确版本约束，不表达文件加载、资源挂载或 mod 权限。一次事务可以同时交付互相引用的数据包，不要求调用者按引用顺序注册。

DataRegistry 职责保持稳定：

- 校验 unknown type。
- 校验 duplicate `type + id`。
- normalize / validate / references / indexes。
- 构建 reference graph。
- 在完整候选集合上校验包依赖、替换和卸载，并原子发布结果。

这个边界避免 Data 模块变成泛化内容包系统。未来 Content Package 可以把 data section 解包成 DataPack，再交给 DataRegistry；DataRegistry 不需要知道这些 DataPack 来自 DLC、mod、远程活动、编辑器工作区还是测试夹具。

## DataRef

DataRef 是跨数据的标准引用形态。它是类型化字段，不是 DataPack 组织约束。

```ts
export type DataRef<TType extends DataTypeId = DataTypeId> = {
  type: TType;
  id: DataId;
};
```

示例：

```ts
export type HeroDefinition = {
  displayName: string;
  actor?: DataRef<"gas.actor">;
  abilities?: DataRef<"gas.ability">[];
  renderObject?: DataRef<"render.object">;
};
```

这个示例不是模板，只是说明引用方式。真实游戏可以把 hero 写成卡牌、单位、建筑、技能树节点、叙事角色或完全不同的结构。

## 外部引用

DataTypeDefinition 的 `references` 提取指向已注册文档的 DataRef，包括 `asset.definition` 等资源定义。DataRegistry 记录这些文档引用的来源位置并校验候选注册表中的目标，不负责加载图片、音频或模型。

下面的 `ExternalDataReference` 是已导出的描述类型，当前 registry 尚未提供对应的提取、注册或查询入口，不能据此认为外部资源已得到校验。实际资源的存在性和可加载性由 Asset 或导入器验证。

```ts
export type ExternalDataReference = {
  category: "data" | "asset" | "custom";
  target: string;
  path?: string;
  metadata?: Record<string, unknown>;
};
```

Asset 相关引用的长期设计见 `docs/modules/assets.md`。资源目标可以来自同一个 DataPack，也可以来自独立资源包、DLC、mod、远程 manifest 或编辑器工作区。

## DataRegistry

职责：

- register DataTypeDefinition
- 原子注册、替换、卸载一个或多个 DataPack
- normalize documents
- validate documents
- track source pack / namespace / priority
- query by type/id/tag/source/index
- build reference graph
- report duplicate id、missing reference、unknown type、schema error

默认策略：

- 未注册 DataType 默认报错。
- 编辑器或导入器把尚未识别的内容保留在自己的草稿空间，不能让 unknown type 静默进入运行时 registry。
- 同一 `(type, id)` 重复注册报错；`priority` 仅用于查询排序，不产生隐式覆盖。替换必须显式声明目标包。
- DataTypeDefinition 的 `indexes` 面向运行时查询性能，不决定用户文件组织方式。

DataRegistry 不加载图片、音频或模型；这些由 AssetManager 和 adapter 处理。

### 原子内容变更

所有写入共用候选集合验证流程；`registerPack` 保持严格新增语义，不会自动替换同名包。

| API                                                                   | 语义                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------ |
| `registerPack(pack, options?)`                                        | 新增单包，返回该包的 diagnostics、documents、references。    |
| `registerPacks(packs, options?)`                                      | 在一次事务中新增多包，跨包引用针对完整候选集合校验。         |
| `replacePack(pack, options?)`                                         | 替换已存在的同 id 包；不存在时报错。                         |
| `unregisterPack(id)`                                                  | 卸载已存在的包；不存在或会破坏必需引用、依赖时拒绝。         |
| `applyChanges({ register?, replace?, remove? }, options?)`            | 在一次事务中组合新增、替换与卸载。                           |
| `validatePack(pack, options?)` / `validateChanges(changes, options?)` | 执行同样的物化、校验和索引构建，返回诊断但不发布结果。       |
| `exportPack(id)`                                                      | 返回包含归一化数据和已完成 schema 迁移的独立可编辑副本。     |
| `snapshot()`                                                          | 返回独立可编辑的文档、引用、类型 id、包 id 和内容 revision。 |
| `revision()`                                                          | 返回已提交内容的单调递增修订号。                             |

`DataRegistryChanges` 同一事务不能多次操作同一个包；例如对同一 id 同时 remove 和 register 会报冲突，应直接使用 replace。重复文档校验针对完整候选集合，因此可以在一次事务中把某条文档从一个包转移到另一个包，但不能让两个保留包同时拥有相同 `(type, id)`。

归一化、迁移、验证、引用提取或索引构建的任何错误都会保留原有 packs、documents、references、indexes 和 revision。卸载或替换必须重新检查保留文档的全部必需引用，而不仅是新文档发出的引用。可选引用允许目标不存在，但仍保留引用事实，供编辑器显示和追踪。

事务在调用任何类型回调前，一次捕获整个变更命令、所有包和迁移选项。候选状态与变更回执只使用这份隔离副本，调用方对原始包 id、后续条目或操作数组的修改不会改变正在执行的事务。非法命令形状、包容器和选项产生稳定的数据诊断；`null` 不等同于省略命令、操作数组或 schema 版本，迁移开关必须是明确的布尔值。

成功的非空变更只推进一次 revision。预览、失败事务和空变更不推进；`clear()` 在有已注册包时推进一次，并保留 DataTypeDefinition。变更结果的 documents 和 references 只描述本次新增、替换的包；完整状态通过查询或 snapshot 获取。revision 用于内容观察和草稿基线判断，不能代替持久化、存档版本或并发锁。

DataRegistry 的原子性范围是内容定义。它不自动更新已生成实体、资源句柄、编译后的规则或运行时状态；应用组合层应在合适的帧边界协调这些消费者。类型回调必须是同步纯数据处理，不能在回调中再次修改 registry。

AppHost 标准 data service 将 profile 的 `dataPacks` 作为一个 `registerPacks` 事务提交。互相引用的内容可以一起启动，任一包非法时不会把此前几个包留在注册表中。类型定义仍先独立注册，内容事务不回滚类型注册。

### 包依赖与发布版本

```ts
export type DataPackDependency = {
  id: string;
  version?: string;
  optional?: boolean;
};
```

`version` 与被依赖包的发布版本做精确字符串匹配；省略时允许任意已注册版本，不解释 SemVer 范围。`optional: true` 只允许目标缺席，目标存在时仍须满足声明版本。依赖针对整个候选 registry 校验，因此升级依赖包时，可以在同一事务中更新所有依赖方。

包依赖表示可用性，不表示加载顺序；已经物化的包可以互相声明依赖。资源加载和 Content Package 的获取顺序由外围系统决定。`patches` 不是可执行的补丁语言；非空补丁必须先由导入器转换成明确的包替换，不能被 registry 静默忽略。

### Schema 版本与显式迁移

DataPack 的 `version` 是发布版本；`DataPackEntry.schemaVersion` 是该条数据格式的版本。二者相互独立。DataTypeDefinition 声明目标 `schemaVersion` 和逐步迁移：

```ts
registry.registerType<{ power: number }>({
  type: "game.example",
  schemaVersion: 2,
  migrations: [
    {
      from: 1,
      to: 2,
      migrate: (value) => ({ power: (value as { strength: number }).strength })
    }
  ],
  validate: ({ data }) =>
    Number.isFinite(data.power)
      ? []
      : [{ code: "game.invalid_power", severity: "error", message: "Invalid power" }]
});

registry.registerPack(pack, { migrate: true });
```

版本必须是正的安全整数，每一步只允许 `from → from + 1`，同一起点不能声明两个迁移。导入比目标版本旧的数据时必须显式开启 `migrate`，并具备完整路径；缺少步骤、未来版本、非法版本或迁移抛错都会阻止事务发布。迁移输入是独立副本，迁移完成后才运行 normalize、validate、references 和 indexes。

未声明 schema 的类型和条目均按版本 1 处理，旧包无需改写；两者都未声明时，不额外添加文档的 schemaVersion 字段。声明目标版本大于 1 的类型会把无版本旧条目视为版本 1，需要显式迁移。`exportPack` 导出迁移后的目标版本和数据，不会把旧格式重新标记为已升级。

### 不可变读取与编辑器草稿

注册时 DataRegistry 克隆输入，随后冻结所有已提交文档、嵌套数据、元数据和引用边。`get`、`getValue`、`list`、`query` 和引用查询返回稳定的不可变读模型；返回的列表容器独立，修改列表不改变 registry。未替换包的读模型在其他包变更后保持身份稳定；旧读模型不会随替换被原地改写。

`snapshot()` 和 `exportPack()` 返回独立且可编辑的副本。编辑器可以修改草稿、调用 validateChanges 显示诊断，再用 applyChanges 发布；修改草稿或输入包不会影响已注册内容。类型定义的索引描述、迁移列表和元数据同样与注册输入隔离，回调函数由调用方提供并保持纯函数约束。

数据值支持普通对象、数组和基础标量，保留 `undefined` 等普通可选字段。`Uint8Array` 是内存资源的明确例外：注册时复制字节，已提交读模型的字节属性每次读取返回独立的真实 `Uint8Array`，修改它不会改变注册表。条目 data 本身为字节数组时，`getValue` 也返回独立副本；字节值不承诺读取身份稳定。类型回调、保留文档的索引重建和所有读取渠道遵守同一隔离规则。

`snapshot` / `exportPack` 保留可编辑的真实字节数组，供 Asset 的 memory source 和 native 字节 API 使用。JSON 导出器需要自行选择字节编码或资源引用，不能假设 JSON 会无损保存 typed bytes。循环引用、函数、symbol、调用方 accessor、类实例以及 Map、Set、Date、其他 TypedArray 等原生对象仍不属于 DataPack 数据边界，会得到明确诊断；应在导入器中转换成普通数据，或由 Asset/runtime service 管理。

## 加载流程

```txt
register DataTypeDefinition
→ parse user/project content into DataPack entries
→ stage DataPack changes
→ resolve entry type
→ explicitly migrate older schema when requested
→ normalize document
→ validate document
→ extract references
→ validate complete candidate dependencies / document keys / references
→ build candidate indexes
→ atomically publish the complete candidate registry
→ expose snapshot/query API
```

加载器只需要识别 DataPack、DataPackEntry、DataTypeDefinition 和引用提取结果。用户自己的 hero、monster、building、level 文件结构不应该进入框架核心。

## Diagnostics

Data 诊断必须优先服务真实内容生产中的定位问题。错误不能只说“引用缺失”，而要能定位到内容来源和字段。

Data loading / registry diagnostics 应尽量包含：

- source id / source type
- loader id
- pack id / pack version
- entry type
- entry id
- field path
- target key
- stable error code

App Host、DevTools 和编辑器可以消费这些诊断并组织 UI，但诊断事实本身应由 Data loading pipeline 和 DataRegistry 产生。

## 与内置模块的关系

TCA、GAS、Renderer、Physics、Asset 都可以提供内置 DataTypeDefinition，但它们不限制游戏数据模型。

例如游戏可以定义 `game.hero`，其中引用 `gas.actor`、`gas.ability` 和 `tca.rule`；也可以完全不定义 hero 类型，而直接用 GAS actor 数据驱动生成实体。

模块只读取自己关心的 DataType：

- TCA 读取 `tca.rule`。
- GAS 读取 `gas.actor`、`gas.ability`、`gas.effect`。
- Renderer sync 读取 `render.object` 或游戏自定义 presentation 类型。
- Physics module 读取 `physics.material`、`physics.body`、`physics.collider` 或游戏自定义 spawn/archetype 类型。
- AssetManager 读取 `asset.definition` 或外部注册的同形资源定义。

## 校验重点

- duplicate `type + id`
- unknown data type
- schema error with field path
- missing DataRef
- missing registered asset-definition document referenced by DataRef
- 替换、卸载后的完整引用图和包依赖
- schema 迁移链和发布版本匹配
- 无效补丁指令、不可隔离数据值和回调异常

校验错误必须报告 source pack、entry type、entry id、字段路径和目标 key。数据驱动越自由，错误定位越重要。

## 最佳实践

### 模块集成

- App/profile/content package 负责注册 DataTypeDefinition、接收或物化 DataPack，并把它们注册进 DataRegistry；业务系统日常只读取稳定 registry。
- Content Package 到来后，Data loader 只接收已经从内容包 section 中物化出的 DataPack；不要在 DataRegistry 里提前实现资源、脚本、权限或包挂载系统。
- DataTypeDefinition 的 `normalize`、`validate`、`references` 和 `indexes` 应保持纯数据处理，不读取 DOM、renderer、Platform FS 或外部 runtime；normalize 还应保持幂等，使导出后的包再次导入时结果稳定。
- 用一次 registerPacks 或 applyChanges 交付互相引用的包；不要依靠文件排序或临时断开的引用图完成热重载。
- 在导入边界显式选择 schema 迁移，并保存迁移后的包；应用自行协调定义变更与运行中实体、编译缓存和资源生命周期。

### 模块使用

- 游戏开发者可以自由定义 `game.hero`、`game.monster`、`game.building`、`game.dialogue` 等 DataType；框架只要求注册、校验、引用和诊断，不要求套内置模板。
- DataPack 应按真实业务内容组织，而不是为了框架方便按全局类型大表拆散。一个业务文件可以同时包含 `game.hero`、`gas.actor`、`render.object` 和 `asset.definition`。
- Runtime system 不应把运行时状态写回 DataRegistry。DataRegistry 是定义来源，World/GAS/TCA/Save 才是运行态。
- 编辑器从 exportPack 或 snapshot 建立独立草稿，先预览诊断再提交显式替换；运行时消费者读取冻结模型，不原地修改定义。
- 引用校验优先给出人能修文件的信息：source pack、entry type、entry id、字段 path、目标 type/id。
- 查询热点应通过 indexes 或预编译结构解决，不要让 runtime 每帧扫描所有 documents 或做动态 JSON path 匹配。
- snapshot 和 exportPack 会复制数据，适合编辑、检查和导出边界；运行时热点使用稳定查询结果，内容 revision 变化后再刷新派生缓存。

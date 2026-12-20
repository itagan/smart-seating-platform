# 智能会场排座平台接入 `@itagan/venue-engine` 0.9.0 SDK 迁移与集成指南

本文档面向 `smart-seating-platform`（含 [apps/admin-web](../../apps/admin-web/package.json)、[apps/h5-web](../../apps/h5-web/package.json) 及与后端契约的边界），说明如何从当前锁定的 `@itagan/venue-engine@^0.1.0-alpha.1` 升级并接入最新 SDK（`0.9.0-local.0` 及其配套包 `@itagan/venue-seating`、`@itagan/venue-three`）。

## 1. 当前接入现状与版本跨度

- **`apps/admin-web`**：当前在 [apps/admin-web/package.json](../../apps/admin-web/package.json) 中锁定 `@itagan/venue-engine@^0.1.0-alpha.1`，实际引用集中在 `apps/admin-web/sdk-validation/src/` 的 4 个文件（[meeting-sdk-document.ts](../../apps/admin-web/sdk-validation/src/meeting-sdk-document.ts)、[production-pixi.ts](../../apps/admin-web/sdk-validation/src/production-pixi.ts)、[Comparison.vue](../../apps/admin-web/sdk-validation/src/Comparison.vue)、[EditLab.vue](../../apps/admin-web/sdk-validation/src/EditLab.vue)），通过 `VITE_VENUE_PIXI=1` 接入生产 Pixi 工作台。
- **`apps/h5-web`**：已安装 `pixi.js@^8.14.0` 与 `three@^0.186.1`，尚未安装 `@itagan/venue-engine`。
- **Peer 依赖匹配度**：`apps/admin-web` 与 `apps/h5-web` 的 `pixi.js`（`^8.14.0`）和 `three`（`^0.186.1`）版本均与 `0.9.0-local.0` 的 peerDependencies 要求完全一致，无需额外升降级渲染引擎。

最新 SDK（`0.9.0-local.0`）包含 3 个公开 ESM 包，并在核心包新增 `./scene`、`./seating`、`./space` 三个子入口：

| 包名 | 核心职责 | 运行时依赖 | 本平台适用场景 |
|---|---|---|---|
| `@itagan/venue-engine` | 通用米制 `VenueDocument`（v1/v2）、几何、2D Pixi Viewer/对象编辑、场景会话、空间检查、排座求解 | `pixi.js`（可选 peer） | 必选（`admin-web` 2D 编辑与校验、`h5-web` 万人查座） |
| `@itagan/venue-three` | 3D 预览、单席/子件拖拽编辑、多目标变换手柄、异形拉伸与标签遮挡过滤 | `three` + `@itagan/venue-engine` | 推荐（`admin-web` 3D 会场预览与编辑，见 [场景模型与渲染设计](场景模型与渲染设计.md)） |
| `@itagan/venue-seating` | 轻量米制 `VenueEntity` 排座预设工厂与求解器重导出（无渲染依赖） | 仅 peer `@itagan/venue-engine` | 可选（简化合成示例、前端试排与纯逻辑脚本） |

## 2. 本地打包与依赖升级

`0.9.0-local.0` 为本地验证版本，尚未发布至 npm。推荐先在 `../venue-engine` 仓库构建并打包 `.tgz` 到同级 `../.sdk-local/`，再在 `apps/admin-web`（及按需在 `apps/h5-web`）中安装：

```sh
# 1. 在 venue-engine 仓库构建并打包 3 个公开包
cd ../venue-engine
npm run build
npm pack ./packages/venue-engine --pack-destination ../.sdk-local
npm pack ./packages/venue-three --pack-destination ../.sdk-local
npm pack ./packages/venue-seating --pack-destination ../.sdk-local

# 2. 在 admin-web 中升级核心包并按需安装 3D / 排座包
cd ../smart-seating-platform/apps/admin-web
npm install ../../../.sdk-local/itagan-venue-engine-0.9.0-local.0.tgz
# 如需 3D 视图与排座预设：
# npm install ../../../.sdk-local/itagan-venue-three-0.9.0-local.0.tgz ../../../.sdk-local/itagan-venue-seating-0.9.0-local.0.tgz
```

> 若后续 `apps/h5-web` 接入 2D 查座渲染器，在 `apps/h5-web` 中仅安装 `itagan-venue-engine-0.9.0-local.0.tgz` 即可。

## 3. 破坏性变更与必改清单

本仓库与 SDK 的耦合集中在适配层，破坏性迁移面极小，仅需处理以下 3 项：

### 3.1 枚举英文化（1 处必改）

`0.9.0-local.0` 移除了所有底层中文枚举（`layout`、`tableShape`、`StadiumOptions.shape`、渲染器 `objectType`）。全仓扫描确认仅 [meeting-sdk-document.ts](../../apps/admin-web/sdk-validation/src/meeting-sdk-document.ts) 第 375 行存在一处旧中文 `tableShape` 传参，需改为英文：

```ts
// 变更前（apps/admin-web/sdk-validation/src/meeting-sdk-document.ts）
tableShape: e.kind === 'ROUND_TABLE' ? '圆形' : '矩形',

// 变更后
tableShape: e.kind === 'ROUND_TABLE' ? 'circle' : 'rect',
```

> 说明：`apps/admin-web/src/venue/VenueBatchForm.vue` 及 Playwright E2E 中的 `"扇形"` 均为页面 UI 文案，不传入 SDK，保持中文无需改动。

### 3.2 非交互背景实体标记 `pickable: false`

`meeting-sdk-document.ts` 当前会把 `room:<floorId>` 与不可选空间特征写入 `doc.entities`（`kind: 'boundary'`）。`0.9.0-local.0` 的 `objects.ts`、2D Viewer 与 3D Viewer 均已原生尊重 `entity.spatial?.pickable === false`，建议在构造背景房间边界或纯装饰边界时显式附上 `spatial: { pickable: false }`，避免编辑态误选。

### 3.3 统一结构化错误 `VenueError`

SDK 的文档校验、会话锁定、修订冲突与求解器异常现统一抛出 `VenueError`（继承自 `RangeError`，现有 `instanceof RangeError` 断言不受影响）。建议在 [production-pixi.ts](../../apps/admin-web/sdk-validation/src/production-pixi.ts) 及适配器调用侧使用 `isVenueError(err, code)` 按错误码做用户提示与恢复分流：

```ts
import { isVenueError } from '@itagan/venue-engine';

if (isVenueError(err, 'ENTITY_LOCKED') || isVenueError(err, 'PART_LOCKED')) {
  // 提示对象或所在图层已锁定，err.context?.layerId 可读取锁定图层
} else if (isVenueError(err, 'REVISION_MISMATCH')) {
  // 触发草稿修订重新同步
}
```

## 4. 面向本平台的重点新能力接入建议

### 4.1 2D 会场编辑工作台（`apps/admin-web`）

1. **文档模型 v2（图层与底图）**：`VenueDocument` 新增 `CURRENT_SCHEMA_VERSION = 2`、`layers?: VenueLayer[]`、`underlays?: VenueUnderlay[]`、`VenueEntity.layerId` 及 `migrateVenueDocument(doc)`。`meeting-sdk-document.ts` 可从 `schemaVersion: 1` 平滑升级至 `2`，直接承载本平台所需的图层显隐、图层锁定与平面底图。
2. **场景会话与断点恢复（`@itagan/venue-engine/scene`）**：
   - `createSceneSession` 原生支持 `VenueLayer.locked === true` 编辑拦截（抛出 `PART_LOCKED` / `ENTITY_LOCKED` / `SEAT_LOCKED`）、`objects` 结构命令、`reviewSceneCommand` 审阅与 `serializeScene` / `restoreScene`。
   - `openSceneCheckpoints()` 提供基于 IndexedDB 的双修订乐观锁本地断点持久化。
   - 新增 `ObjectTool`（多边形绘制，上限 512 顶点）与 `kind: "object"` 通用自定义物体渲染支持，可用于绘制异形区域或自定义非标准设施。
3. **受控编辑性能**：`0.2`–`0.9` 中受控编辑器在仅修改选中态/锁定态时跳过几何重投影，配合 `mountObjectEditor` 原生支持 `kind: "object"` 与 `pickable: false`，可进一步降低大型会场编辑抖动。

### 4.2 基础空间检查（对齐 [基础空间检查规格](基础空间检查规格.md)）

`@itagan/venue-engine/space` 与 `./scene` 新增的能力可直接承接本平台 SP01–SP07 的前端实时校验与发布前预检：

- **边界与障碍碰撞（`createAssemblyIndex`）**：原生支持 `roomMargin`（`origin: 'northwest-floor'` 与本平台米制坐标系一致）、等直径圆桌、旋转桌面子件、`obstacle`/`corridor`、`seatRadius`/`seatClearance`、`continuous: true` 连续扫掠碰撞与 `avoid()` 有限方格自动避让。
- **通道与物体净距（`checkClearance`）**：通过 `toSpatialVolumes(doc)` 转为统一空间体素后调用 `checkClearance(volumes, minGap)`，直接检查桌椅间距与安全通道最小净距。
- **视线遮挡检测（`checkSightlines` / `checkEntitySightlines`）**：支持 2D/2.5D 多边形与圆柱体立柱、高程区间及 `blocksSight` 属性，可用于检测柱子、AV 控台对主舞台/大屏的视线遮挡。
- **空间策略（`SpatialPolicy`）**：通过 `protected`、`stackable`、`pickable` 声明消防通道、立柱等受保护区域的不可覆盖与不可拾取约束。

### 4.3 3D 会场预览与编辑（`@itagan/venue-three`）

依托 `apps/admin-web` 已有的 `three@^0.186.1`，可直接复用同一份米制 `VenueDocument` 接入 `@itagan/venue-three`：

- `createThreeViewer`：默认座椅/圆桌实例化渲染、外部实例化资产接入、异形拉伸与可选屏幕标签遮挡过滤（`occlusion`）。
- `createThreeEditor`：支持 `beginDrag(ray, 'component')` 对单席或带稳定 `id` 的桌面子件进行局部拖拽编辑。
- `createTransformHandles`：支持 `entities` / `seats` / `parts` 多目标编辑，以及固定枢轴批量共轴旋转。

### 4.4 规则试排与轻量预设（`@itagan/venue-engine/seating` & `@itagan/venue-seating`）

结合 [规则与求解设计](规则与求解设计.md)，前端试排预览与独立求解联调可按需接入：

- **规则求解与诊断（`@itagan/venue-engine/seating`）**：支持 `priority`、同桌/互斥（`together`/`apart`）、相邻/不相邻（`adjacent`/`nonadjacent`）、桌组配额（`limits`）、多人连座窗口（`adjacentRun`）、`diagnoseAllocation`、`solveWithDiagnostics`；浏览器内大场次试排可通过 `createWorkerSolver` 放进 Web Worker，后端独立求解服务可通过 `createRemoteSolver` 统一适配。
- **米制实体预设（`@itagan/venue-seating`）**：提供 `createStageEntity`、`createRoundTableEntity`、`createRectTableEntity`、`createStandingZoneEntity`（名称由宿主显式传入），无 Pixi/Three 依赖，适合用于测试夹具与合成演示数据。

### 4.5 H5 现场查座端（`apps/h5-web`）

为满足万人会场查座的移动端首屏与内存门禁（见 [技术迭代路线](../planning/技术迭代路线.md)），`apps/h5-web` 接入 `@itagan/venue-engine/viewer` 时建议默认启用紧凑模式与显存保护：

```ts
import { migrateVenueDocument } from '@itagan/venue-engine';
import { createPixiViewer } from '@itagan/venue-engine/viewer';

const doc = migrateVenueDocument(rawDoc);
const viewer = createPixiViewer(doc, {
  renderProfile: 'compact',
  textureWarningBytes: 24 * 1024 * 1024,
  onTexturePressure() {
    viewer.trimCaches();
  },
});
```

同时继续沿用 `setSeatStates` / `patchSeatStates` 与 `meetingColors` 四态色板做增量高亮，避免全量重建几何。

## 5. 分阶段落地与验证命令

| 阶段 | 范围 | 验证命令 |
|---|---|---|
| **阶段一：核心升级与适配修复** | `apps/admin-web` 升级 `@itagan/venue-engine` 至 `0.9.0-local.0`；修复 `meeting-sdk-document.ts` 中 `tableShape` 英文枚举；背景边界加 `pickable: false` | 在 `apps/admin-web` 执行 `npm run sdk:check && npm run build:pixi && npm run check && npm test` |
| **阶段二：空间检查与 H5 接入** | 接入 `checkClearance` / `checkEntitySightlines` 与 `isVenueError`；`apps/h5-web` 接入 `createPixiViewer`（`renderProfile: 'compact'`） | 在 `apps/admin-web` 执行 `npm run test:e2e`；在 `apps/h5-web` 执行 `npm run check && npm test && npm run build` |
| **阶段三：3D 与求解扩展（按需）** | 按需接入 `@itagan/venue-three`（3D 编辑/手柄）、`VenueDocument` v2 图层/底图及 `@itagan/venue-engine/seating` Worker 试排 | 对应模块单测 + E2E + [技术迭代路线](../planning/技术迭代路线.md) 性能门禁 |

文档变更提交前，在仓库根目录执行：

```sh
python3 docs/scripts/check_docs.py
```

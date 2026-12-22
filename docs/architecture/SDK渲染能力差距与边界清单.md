# SDK 渲染能力差距与边界清单

本文档记录 `smart-seating-platform` 在接入 `@itagan/venue-engine` **0.12.0-alpha.0**（`venue-engine` `main` @ **`a6b5b7b`**，含 `0.13-prep` 收口修复）、`@itagan/venue-three` 与 `@itagan/venue-seating` 后的实测状态，明确划分**已可直接由 SDK 替代的能力**、**仍需回补至 SDK 0.13+ 的底座能力**与**永久留在宿主的应用能力**。

关联文档：[SDK 接入与迁移指南](SDK接入与迁移指南.md) · [SDK 0.12 接入排查与迭代计划](SDK-0.12-接入排查与迭代计划.md)

## 1. 当前接入基线与收口结论

- **双端已直切 SDK，彻底移除兼容双轨**：
  - H5 2D 查座端已移除旧 `H5Canvas2D.vue` 及 `canvas2dMode` 切换开关，统一由 [H5SdkCanvas2D.vue](../../apps/h5-web/src/components/H5SdkCanvas2D.vue) + [venue-sdk-viewer.ts](../../apps/h5-web/src/lib/venue-sdk-viewer.ts) 承载。
  - 管理端 3D 视图已移除旧 `VenueThreeEngine`（`venue-three-engine.ts`）及 `threeRenderer` 切换开关，统一由 [SdkThreeEngine](../../apps/admin-web/src/venue/venue-sdk-three-engine.ts) + `@itagan/venue-three` 承载。
  - 双端桥接层已移除 `schemaVersion: 1` 构造与 `migrateVenueDocument` 兜底，直出 `schemaVersion: 2` 与 `x-*` 自定义设备语义。
  - H5 端已移除重复硬编码的 `cacheBudget`（4MB/12MB/2MB）与 `onTexturePressure -> trimCaches()` 样板，直接复用 `createSceneViewer({ preset: 'meeting' })` 内置策略。
- **管理端 2D 主编辑画布仍暂留双轨**：因 `@itagan/venue-engine/objects` 尚未提供 `drawEntity` 钩子与 `doc.room` / `doc.features` 原生渲染，`ProductionVenue.vue` / `VenueRoomCanvas.vue` 暂未下线，待 SDK 0.13 补齐后再收敛至 `VenuePixiCanvas.vue`。

## 2. 逐项能力与归属矩阵（基于 `a6b5b7b`）

### 2.1 H5 2D 视图（`@itagan/venue-engine/viewer` + `/profiles` + `/routing`）

| 能力项 | SDK `a6b5b7b` 现状 | 当前状态 / 归属 |
|---|---|---|
| **Retina 高清 DPR + MSAA** | `renderProfile: 'auto'`（默认） | **已接入**（SDK 默认） |
| **移动端显存预算与自动压降** | `preset: 'meeting'` / `'performance'` 内置 `4MB/12MB/2MB` 与 `onTexturePressure -> trimCaches()` | **已接入**（宿主已删除重复样板） |
| **背景自适应坐标网格 / 主题** | `grid: true`、`patchAppearance({ theme, grid, layers, markers })` | **已接入** |
| **折线 / 避障寻路引导层** | `setRouteOverlays` + `@itagan/venue-engine/routing`（`findRoute`） | **已接入**（[venue-routing.ts](../../apps/h5-web/src/lib/venue-routing.ts)） |
| **视口安全边距与区域聚焦** | `focusSeat(id, { bottomInset })`、`focusBounds(bounds, { bottomInset })` | **已接入** |
| **高清 DOM 标注与标记投影** | `projectMarkers()`、`projectLabels({ limit })`、`diffMarkers()` | **已接入**（SDK 投影 + 宿主渲染气泡） |
| **自定义设备 `x-*` 差异化绘制** | `renderHooks.drawEntity`（在 `./viewer` 与 `./profiles` 提供） | **已接入**（`drawH5EquipmentEntity`） |
| **`doc.room` / `doc.features` 2D 原生渲染** | **尚未支持**，宿主仍需注入 `kind: 'boundary'` 伪实体并在下游过滤 | **SDK 0.13（P0）** |
| **图例筛选与业务文案 / 小地图 UI** | 宿主通过 `patchSeatOverlays` 与 `createMinimapProjection` 组合 | **应用层（永久保留）** |

### 2.2 管理端 3D 视图（`@itagan/venue-three`）

| 能力项 | SDK `a6b5b7b` 现状 | 当前状态 / 归属 |
|---|---|---|
| **通用米制几何、座椅实例化与遮挡过滤** | `createThreeVenue`、`InstancedMesh`、`occlusion`、`projectMarkers` | **已接入**（已删除 `VenueThreeEngine`） |
| **房间外壳与近墙自动隐藏** | `createRoomShell(room, { hideNearWall })` | **已接入** |
| **统一输入与拾取** | `bindInput`、`onPickTarget`、`onInteraction('focus')` | **已接入** |
| **`x-*` 设备 3D 定制工厂 / 低模预设** | 目前降级为默认方块/圆柱 | **SDK 0.13（P1）** |
| **三套光影氛围主题与大屏动态标题贴图** | 宿主保留 `THREE_THEME_PALETTES` 与 `syncScreens` CanvasTexture | **应用层（永久保留）** |
| **业务机位（`stage` / `eye` / `selected` / `room`）** | 宿主基于 `focus(id)` 与业务特征坐标编排 | **应用层（永久保留）** |

### 2.3 管理端 2D 编辑（`@itagan/venue-engine/objects`）

| 能力项 | SDK `a6b5b7b` 现状 | 当前状态 / 归属 |
|---|---|---|
| **拖拽、旋转、吸附、框选、锁定、撤销重做、万席流畅度** | 已完整支持（`VenuePixiCanvas.vue`） | **已接入（特性开关 `VITE_VENUE_PIXI=1`）** |
| **结构化错误码 `VenueError`** | 已统一抛出并附带 `context.layerId` | **已接入**（`describeSdkError`） |
| **`checkClearance` 2D 零高度 & 混排检查** | `a6b5b7b` 已修复 2D 零高度与 2D/3D 同层混排漏判 | **已接入并补回归测试** |
| **`objects` 编辑画布 `drawEntity` 钩子** | **尚未支持**（仅 `./viewer` / `./profiles` 支持） | **SDK 0.13（P1）** |
| **`createExtensions().begin().finish()` 对齐 `x-*` 与嵌套字段** | 仍硬编码 `kind: 'stage'` 且仅接受原始类型字段 | **SDK 0.13（P1）** |
| **工具栏、属性面板、批量排布表单与中文提示** | 不属于 SDK | **应用层（永久保留）** |

## 3. 旧画布下线状态与剩余收敛条件

- **已下线**：`apps/h5-web/src/components/H5Canvas2D.vue`、`apps/admin-web/src/venue/venue-three-engine.ts`（及其对应的 `canvas2dMode` / `threeRenderer` 切换开关）。
- **暂留待 0.13 收敛**：`ProductionVenue.vue` / `VenueRoomCanvas.vue`（依赖 `objects` 编辑画布补齐 `drawEntity` 与 `doc.room` / `doc.features` 原生渲染）。

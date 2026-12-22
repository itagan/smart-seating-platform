# SDK 渲染能力差距与边界清单

本文档记录 `smart-seating-platform` 在接入 `@itagan/venue-engine`（`main` @ **`f67d33e`**，含 `0.13` 全部特性与最新修复）、`@itagan/venue-three` 与 `@itagan/venue-seating` 后的实测状态，明确划分**已可直接由 SDK 替代的能力**、**仍需回补至 SDK 0.14+ 的底座能力**与**永久留在宿主的应用能力**。

关联文档：[SDK 接入与迁移指南](SDK接入与迁移指南.md) · [SDK 0.13 接入与收敛计划](SDK-0.13-接入与收敛计划.md)

## 1. 当前接入基线与收口结论

- **双端已彻底消灭 `kind: "boundary"` 伪实体与反向过滤胶水**：
  - `meeting-sdk-bridge.ts`、`venue-sdk-viewer.ts`、`meeting-sdk-document.ts` 均原生输出 `doc.room` 与 `doc.features`（正确映射 6 种 `role`）。
  - `meeting-sdk-space.ts`、`H5SdkCanvas2D.vue`、`venue-routing.ts` 已删除全部 `kind !== 'boundary'` 过滤与 `toRoutableDocument`。
  - `H5SdkCanvas2D.vue` 与 `production-pixi.ts` 均启用 `theme.room` / `theme.features`（基于 `f67d33e` 深度合并）。
- **已接入 `0.13` 新能力**：
  - 根入口 `@itagan/venue-engine` 导出 `EntityKind` / `BuiltinEntityKind` / `CustomEntityKind` / `ExtensionPrimitive` / `ExtensionValue`。
  - `mountObjectEditor`（`production-pixi.ts`）接入同构 `renderHooks.drawEntity` 与 `showRoom` / `showFeatures`。
  - `@itagan/venue-three` 接入 `resolveEntityAssetKey` 4 级 `assets` 注入槽，并通过 `createMeetingEquipmentAssets()` 为 `x-*` 设备注入单位模型槽。
  - `@itagan/venue-engine/routing` 接入 `extractRoutingLayout`（封装为 `getFloorRoutingLayout`）。
- **旧 2D 编辑画布（`VenueRoomCanvas.vue`）收敛结论**：**暂保留，不可硬删**。具体阻塞项拆解见第 3 节。

## 2. 逐项能力与归属矩阵（基于 `f67d33e`）

### 2.1 H5 2D 视图（`@itagan/venue-engine/viewer` + `/profiles` + `/routing`）

| 能力项 | SDK `f67d33e` 现状 | 当前状态 / 归属 |
|---|---|---|
| **Retina 高清 DPR + MSAA** | `renderProfile: 'auto'` | **已接入**（SDK 默认） |
| **移动端显存预算与自动压降** | `preset: 'meeting'` 内置 `4MB/12MB/2MB` + `autoTrimOnPressure` | **已接入** |
| **背景网格 / 主题深度合并** | `patchAppearance` 支持 `theme.room` / `theme.features` 深度合并 | **已接入**（[H5SdkCanvas2D.vue](../../apps/h5-web/src/components/H5SdkCanvas2D.vue)） |
| **`doc.room` / `doc.features` 2D 原生渲染** | 原生 `room` / `features` 图层（不可拾取，位于 `grid` 之上、`venue` 之下） | **已接入**（已删全部 `boundary` 伪实体） |
| **折线 / 避障寻路与布局提取** | `findRoute` + `extractRoutingLayout` | **已接入**（[venue-routing.ts](../../apps/h5-web/src/lib/venue-routing.ts)） |
| **视口安全边距与区域聚焦** | `focusSeat` / `focusBounds`（`bottomInset`） | **已接入** |
| **高清 DOM 标注与标记投影** | `projectMarkers()`、`projectLabels({ limit })`、`diffMarkers()` | **已接入** |
| **自定义设备 `x-*` 差异化绘制** | `renderHooks.drawEntity` | **已接入**（`drawH5EquipmentEntity`） |
| **可选矩形框选（`marquee`）** | `setMarquee` / `onMarqueeSelect` | **H5 无需**；推荐用于管理端 `SeatingCanvas2D.vue` 迁移至 `createSceneViewer` 时开启 |
| **图例筛选与业务文案 / 小地图 UI** | 宿主组合 `patchSeatOverlays` 与业务状态 | **应用层（永久保留）** |

### 2.2 管理端 3D 视图（`@itagan/venue-three`）

| 能力项 | SDK `f67d33e` 现状 | 当前状态 / 归属 |
|---|---|---|
| **通用米制几何、座椅实例化与遮挡过滤** | `createThreeVenue`、`InstancedMesh`、`occlusion`、`projectMarkers` | **已接入** |
| **房间外壳与近墙自动隐藏** | `createRoomShell(room, { hideNearWall })` | **已接入** |
| **`x-*` 设备 3D 定制 `assets` 注入槽** | 导出 `resolveEntityAssetKey`，按 4 级优先级匹配 | **已接入**（`createMeetingEquipmentAssets`） |
| **三套光影氛围主题与大屏动态标题贴图** | 宿主保留 `THREE_THEME_PALETTES` 与 `syncScreens` CanvasTexture | **应用层（永久保留）** |
| **业务机位（`stage` / `eye` / `selected` / `room`）** | 宿主基于 `focus(id)` 与业务特征坐标编排 | **应用层（永久保留）** |

### 2.3 管理端 2D 编辑（`@itagan/venue-engine/objects`）

| 能力项 | SDK `f67d33e` 现状 | 当前状态 / 归属 |
|---|---|---|
| **拖拽、旋转、吸附、框选、锁定、撤销重做、万席流畅度** | 已完整支持（`VenuePixiCanvas.vue`） | **已接入（`VITE_VENUE_PIXI=1`）** |
| **`showRoom` / `showFeatures` 与 `theme.room` / `theme.features`** | 已支持只读原生空间层 | **已接入**（[production-pixi.ts](../../apps/admin-web/sdk-validation/src/production-pixi.ts)） |
| **`objects` 编辑画布 `renderHooks.drawEntity`** | 与 `createSceneViewer` 完全同构 | **已接入**（`drawMeetingEquipment`） |
| **`checkClearance` 2D 零高度 & 混排检查** | 已修复（注意内部未自动过滤 `occupiesSpace === false`） | **已接入**（宿主保留 `occupiesSpace !== false` 过滤） |
| **多类候选预览层（变换/批排/模板/冲突标记）** | `mountObjectEditor` 未提供通用的只读候选幽灵层或问题点标注入 API | **SDK 0.14（P1，建议新增轻量 Overlay/Marker 注入）** |
| **工具栏、属性面板、上下文菜单与引导空态** | 不属于 SDK | **应用层（宿主侧待接入 `VenuePixiCanvas.vue` 插槽）** |

## 3. 旧 2D 编辑画布（`VenueRoomCanvas.vue`）剩余阻塞项

`VenueRoomCanvas.vue` 当前仍被 3 个入口复用，**不可硬删**：

1. **`SeatingCanvas2D.vue`（排座 2D）**：**0.13 已可替代**，后续可直接迁往 `createSceneViewer`（并可按需开启 `marquee` 做批量选座）。
2. **`VenueReviewScene.vue`（只读审阅）**：**0.13 已可替代**，可直接使用只读 `createSceneViewer`。
3. **`ProductionVenue.vue`（搭建主画布）**：
   - **宿主侧待补 UI**：`#tools`（`VenueSelectionShortcuts`）、`#object-context`（`VenueObjectContextMenu`）、`#empty` 引导空态、`#svg-overlay` 席位高亮圆环、`locating` 指针复制摆放模式。
   - **建议 SDK 0.14 补齐的通用编辑能力**：`mountObjectEditor` 的轻量只读**候选预览幽灵层（Ghost/Preview）**与**问题标记投影（`spatialMarkers` / `Marker` 注入）**，以便替代 `transformCandidate` / `batchCandidate` / `templateRoomCandidate` / `issues` 等叠加显示。

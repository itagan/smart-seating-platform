# SDK 渲染能力差距与边界清单

本文档记录 `smart-seating-platform` 在接入 `@itagan/venue-engine` **0.9.0-local.0**、`@itagan/venue-three` 与 `@itagan/venue-seating` 后的实测渲染差距，并明确划分**应回补至底层 SDK 迭代的能力**与**应保留在应用层的业务能力**，作为后续 `venue-engine` 演进与宿主收敛的唯一参考。

关联文档：[SDK 接入与迁移指南](SDK接入与迁移指南.md) · [场景模型与渲染设计](场景模型与渲染设计.md)

## 1. 当前接入基线与实测结论

- **清晰度已定位并修复**：H5 端初期使用 `renderProfile: 'compact'`（强制限制 1× CSS 分辨率并关闭 MSAA），在 Retina 屏上像素密度仅为原有 `H5Canvas2D.vue`（`antialias: true` + `resolution: min(devicePixelRatio, 2)`）的 1/4。现已在 [venue-sdk-viewer.ts](../../apps/h5-web/src/lib/venue-sdk-viewer.ts) 默认切换为 `renderProfile: 'auto'`（保留 `24MB` 显存水位自动 `trimCaches()`，低端机仍可显式指定 `'compact'`）。
- **核心底层已适合全面走 SDK**：`VenueDocument` v2、几何数学（`fitViewport` / `focusViewport` / `rulerTicks` / `pointDistance` / `pointerRotation` / `entityBounds` / `gridStep`）、空间索引（`createSpatialIndex`）、小地图投影（`createMinimapProjection`）、净距/视线检查（`checkClearance` / `checkEntitySightlines`）、排座求解（`solveWithDiagnostics` / `createLookup`）、结构化错误（`VenueError` / `isVenueError`）及 `admin-web` 2D Pixi 编辑（万席压测 `rafFps: 55.3`、`p95Ms: 16.8ms`）均已在生产侧或验证层稳定运行。
- **产品级渲染完整度仍存在差距**：在 H5 2D 查座导览与管理端 3D 观察视图中，SDK 尚不能 100% 还原当前项目的视觉细节与业务交互体验，因此双端均保留了「SDK 默认 + 经典视图切换/自动回退」机制。

## 2. 逐项差距与归属矩阵

### 2.1 H5 2D 视图（`@itagan/venue-engine/viewer` vs `H5Canvas2D.vue`）

| 能力项 | SDK 0.9.0 现状 | 建议归属 | 原因与演进方式 |
|---|---|---|---|
| **Retina 高清 DPR + MSAA** | 已支持 `renderProfile: 'auto' \| 'quality'` | **SDK 默认值 + 应用配置** | 建议 SDK 在 `auto` 下明确按 DPR≤2 与抗锯齿渲染，仅在显存受限或万人场压力下自动降级，宿主侧已改为默认 `'auto'` |
| **背景自适应坐标网格** | 未内置 | **底层 SDK**（`viewer`） | 通用平面图视觉要素，建议新增可选 `grid?: boolean \| GridOptions`（复用现有 `gridStep`） |
| **折线 / 引导路径叠加层** | 未内置 | **底层 SDK**（`viewer`） | 通用米制叠加层，建议新增 `setRouteOverlays(routes)`，可用于入场路线、疏散路径或导航指示 |
| **视口安全边距（`bottomInset`）与区域聚焦** | 仅支持 `focusSeat` / `focusEntity` / `moveCenter` | **底层 SDK**（`viewer`） | 移动端底抽屉/弹窗避让属于通用视口能力，建议扩展 `focusSeat(id, { bottomInset })`、`focusBounds(bounds, opts)` |
| **主题色板（浅色 / 深色画布底色）** | 支持席位 `palette`，但缺少画布背景/边界/网格主题令牌 | **底层 SDK**（`viewer`） | 建议新增 `setTheme({ background, roomFill, roomStroke, gridColor, boundaryFill })` |
| **高清 DOM 标注投影接口** | 3D 有 `labels(camera, w, h)`，2D 未导出同构接口 | **底层 SDK + 应用层** | **SDK** 提供 `projectLabels(limit)` 与 `onViewportChange` 输出屏幕坐标；**应用层**负责渲染气泡样式、中文字体、`我 · 张伟` / `主舞台` 等业务文案 |
| **图例筛选与置灰联动** | 可通过 `setSeatStates` 间接模拟 | **应用层** | 「VIP」「已占」「我的」等筛选语义属宿主业务；SDK 只需继续保持高性能 `patchSeatStates` |
| **鸟瞰小地图 UI 与手势** | 已有数学投影 `createMinimapProjection` | **应用层** | 小地图样式、折叠态与移动端布局属宿主 UI，继续复用 SDK 投影数学即可 |

### 2.2 管理端 3D 视图（`@itagan/venue-three` vs `VenueThreeEngine`）

| 能力项 | SDK 0.9.0 现状 | 建议归属 | 原因与演进方式 |
|---|---|---|---|
| **通用米制几何与座椅实例化** | 已支持圆桌/矩形/舞台/看台基础几何、`InstancedMesh`、`occlusion`、拖拽与变换手柄 | **底层 SDK** | 持续由 `@itagan/venue-three` 承载，应用层不再重复实现实例化与射线拾取 |
| **常用会场低模几何预设** | 仅提供基础方块/圆柱占位；预留了 `assets` 注入槽 | **底层 SDK**（`venue-three` 可选包/预设） | 建议在 SDK 侧沉淀通用的圆桌桌布+椅背、长桌、讲台、课桌、沙发等无业务名称低模几何工厂；特定品牌/定制资产继续走 `assets` 注入 |
| **房间外壳与近墙自动隐藏** | 不含房间地板/墙体组件，需宿主自建 | **底层 SDK**（`venue-three`） | 建议新增可选 `createRoomShell(room, { hideNearWall })`，按相机方位自动隐藏遮挡视线的近侧墙 |
| **3D 屏幕标签与动态标题贴图** | 已有 `labels(camera, w, h)` 屏幕投影（含遮挡过滤） | **SDK 提供投影，应用层渲染** | 活动标题文案与品牌风格属应用层；大屏文字纹理与 DOM 标签样式由宿主绘制 |
| **三套光影氛围主题** | 宿主持有 `Scene` 与灯光 | **应用层** | 保持 `venue-three` 作为无灯光强绑定的纯净场景组，由宿主按 `daylight`/`conference`/`banquet` 配色与打光 |
| **入口人眼等业务机位** | 已提供 `focus(id)` 返回目标中心点 | **应用层** | 机位策略与业务要素（如入口）强相关，宿主基于 `focus(id)` 与业务特征坐标组合即可 |

### 2.3 管理端 2D 编辑（`@itagan/venue-engine/objects`）

| 能力项 | SDK 0.9.0 现状 | 建议归属 |
|---|---|---|
| **拖拽、旋转、吸附、框选、锁定、撤销重做、万席流畅度** | 已完整支持，`sdk:check` 实测 10,000 席 `rafFps: 55.3`、`p95Ms: 16.8ms` | **底层 SDK**（已接入） |
| **结构化错误码与锁定图层上下文** | 已支持 `VenueError` / `isVenueError` | **底层 SDK**（已接入 [VenuePixiCanvas.vue](../../apps/admin-web/src/venue/VenuePixiCanvas.vue)） |
| **工具栏、属性面板、批量排布表单与中文提示** | 不属于 SDK | **应用层** |

## 3. 建议迭代路线

1. **SDK 迭代（`venue-engine` / `venue-three`）**：
   - **P0（2D 清晰度与导览基础）**：`viewer` 补充 `grid` 选项、`setTheme()`、`setRouteOverlays()`、`focusBounds()`、`bottomInset` 安全区参数与 `projectLabels()`。
   - **P1（3D 会场完整度）**：`venue-three` 新增可选 `createRoomShell`（含近墙自动隐藏）及常用会场低模几何预设。
2. **应用层收敛（`smart-seating-platform`）**：
   - H5 端待 SDK 补齐上述 2D 叠加接口后，用 `H5SdkCanvas2D.vue` + 轻量 DOM 标签层完全替代 `H5Canvas2D.vue`。
   - 管理端 3D 待 SDK 补齐 `createRoomShell` 与低模预设后，逐步下线 `RoomObjectProjection` 自研几何拼装，仅保留灯光主题、大屏活动标题与业务机位编排。
   - 权限/RBAC、中文文案、人员/分组/VIP 业务属性与后端 REST/MySQL 持久化**永久保留在应用层**。

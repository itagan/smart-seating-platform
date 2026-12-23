# SDK `0.14.0-alpha.0` 接入与验证反馈

- **分支**：`feat/sdk-0.14-retire-room-canvas`（基于 `main` @ `2ad717c`，未合并回 `main`）
- **接入包版本**：`.sdk-local/0.14.0-dc93ac9-fix1/`（`@itagan/venue-engine`、`@itagan/venue-seating`、`@itagan/venue-three` 统一为 `0.14.0-alpha.0`，含 `onViewChange` 与 `MarkerOptions.font` 修复）
- **Lockfile / `node_modules` 校验**：
  - `apps/admin-web/node_modules/@itagan/venue-{engine,seating,three}/package.json` 均为 `0.14.0-alpha.0`
  - `apps/h5-web/node_modules/@itagan/venue-engine/package.json` 为 `0.14.0-alpha.0`
  - 双端 `package-lock.json` 无 `0.13.0` / `0.12.0-alpha` 旧 SDK 残留

## 1. 已接入能力与删减清单

### 1.1 已接入能力

| 能力 | 涉及文件与符号 | 接入情况 |
|---|---|---|
| **三包版本对齐升级 & 移除双栈别名** | `apps/admin-web/package.json`、`apps/admin-web/vite.config.mjs`、`apps/admin-web/src/venue/pixi-runtime.ts`、`apps/admin-web/src/venue/meeting-sdk-document.ts`、`apps/admin-web/src/venue/pixi-equipment.ts` | 三包统一为 `0.14.0-alpha.0`；移除 `vite.config.mjs` 的 `VITE_VENUE_PIXI` 条件别名，PixiJS SDK 成为唯一默认 2D 画布；`pixi-runtime.ts` 直接引用 `@itagan/venue-engine/objects` 官方类型与 `mountObjectEditor` |
| **`mountObjectEditor.setPreviewShapes`** | `apps/admin-web/src/venue/pixi-overlays.ts`（`buildEditorPreviewShapes`、`buildPlacementHoverPreview`）、`apps/admin-web/src/venue/VenuePixiCanvas.vue`、`apps/admin-web/src/venue/ProductionVenue.vue` | 覆盖 `roomCandidate`、`placement`、`transform`、`unpreviewedPose`、`table`、`removing`、`batch`（移动/复制/删除）、`meeting`、`templateObjects`、`templateFeatures`、`featurePreview`、`selectedSeat` 席位高亮圆环以及指针放置悬停幽灵轮廓（`meeting.place` 工具 + `buildPlacementHoverPreview`）；空态传 `[]` 清空，只读不可拾取且不污染 `snapshot` 与撤销栈 |
| **`mountObjectEditor.setMarkers` / `patchMarkers` / `projectMarkers` + `options.markers` + `onViewChange`** | `apps/admin-web/src/venue/pixi-overlays.ts`（`buildEditorMarkers`、`EDITOR_MARKER_OPTIONS`）、`apps/admin-web/src/venue/pixi-runtime.ts`、`apps/admin-web/src/venue/VenuePixiCanvas.vue`、`apps/admin-web/sdk-validation/src/EditLab.vue` | 将 `SpatialIssue[]` 映射为独立 ID 空间 `issue:<issueId>` 的 `VenueMarker[]`（支持 `point` 与 `entity` 锚点回退）；配置 `EDITOR_MARKER_OPTIONS.font: '600 11px system-ui, -apple-system, sans-serif'` 与外置 DOM 样式严格一致；使用 `0.14.0-dc93ac9-fix1` 新增的 `onViewChange` 驱动标记重新投影并做签名去重 |
| **Viewer 聚焦（`focusSeats` / `focusSelection`）** | `apps/admin-web/src/seating/SeatingCanvas2D.vue`、`apps/admin-web/src/venue/VenueReviewScene.vue` | `SeatingCanvas2D.vue` 迁至 `createPixiViewer` 并接入 `viewer.focusSeats(...)`（「聚焦桌席」）与 `viewer.focusSelection(...)`（`locateSelection` / 「定位所选」），同时通过 `viewer.pick({ clientX, clientY })` 承接侧栏拖人入座与席位互换拖拽；`VenueReviewScene.vue` 迁至只读 `createPixiViewer` |
| **寻路布局缓存（`extractRoutingLayout` + `findRoute(..., { layouts })`）** | `apps/h5-web/src/lib/venue-routing.ts`、`apps/h5-web/tests/venue-routing.test.ts` | 已透传 `options` 并完成缓存一致性单测与 48 桌 30 次查询基准实测 |
| **参数化实体评估（`VenueEntity.parametric` Phase A）** | `packages/venue-engine/dist/objects.d.ts` vs `apps/admin-web/src/venue/venue-draft-api.ts` | 保持评估态，未强行迁移全量排座数据结构；缺口详见第 2 节 |

### 1.2 `VenueRoomCanvas.vue` 下线与代码删减清单

- **结论**：**`VenueRoomCanvas.vue` 已彻底下线并删除**，全部 4 处原使用方（`ProductionVenue.vue`、`SeatingCanvas2D.vue`、`VenueReviewScene.vue`、`sdk-validation/src/EditLab.vue`）均已迁移至 SDK 2D 画布。`git grep -n "VenueRoomCanvas" -- apps/` 仅剩 `EditLab.vue` 中 1 条历史说明注释，全局零代码/导入死引用。
- **净删减统计**（仅统计代码与测试文件，不含本文档）：
  - **直接删除文件（13 个，共删 2,847 行）**：
    - `apps/admin-web/src/venue/VenueRoomCanvas.vue`（-1,415 行）
    - `apps/admin-web/src/venue/VenueCanvasLabels.vue`（-283 行）
    - `apps/admin-web/src/venue/useVenuePlacementPointer.ts`（-170 行）
    - `apps/admin-web/src/venue/useVenueViewport.ts`（-160 行）
    - `apps/admin-web/src/venue/VenueMinimap.vue`（-154 行）
    - `apps/admin-web/src/venue/VenueViewportToolbar.vue`（-154 行）
    - `apps/admin-web/src/venue/useVenueKeyboardNudge.ts`（-112 行）
    - `apps/admin-web/src/venue/VenueCursorHud.vue`（-110 行）
    - `apps/admin-web/src/venue/useVenueObjectContextMenu.ts`（-109 行）
    - `apps/admin-web/src/venue/VenueFeatureGlyph.vue`（-68 行）
    - `apps/admin-web/src/venue/VenueRotationHandle.vue`（-49 行）
    - `apps/admin-web/src/venue/VenueSpatialMarkers.vue`（-38 行）
    - `apps/admin-web/src/venue/useCanvasMeasure.ts`（-25 行）
  - **整体代码变动**：新增 2 个共享运行时模块（`src/venue/meeting-sdk-document.ts` 425 行、`src/venue/pixi-equipment.ts` 92 行）及 12 个文件修改，总计 **+1,959 行 / -4,046 行**，**净删减 2,087 行**。

## 2. API / 类型 / 行为问题

### 2.1 `0.14.0-dc93ac9-fix1` 已验证修复的早期问题

- **`mountObjectEditor` 的 `onViewChange` 回调**：已在 `fix1` 中补齐，本轮已在 `apps/admin-web/src/venue/pixi-runtime.ts` 正式接入，用于平移/缩放时同步重算 `projectMarkers()`，不再依赖 `onRender` 旁路。
- **`MarkerOptions.font` 测量字体配置**：已在 `fix1` 中补齐，本轮在 `apps/admin-web/src/venue/pixi-overlays.ts` 的 `EDITOR_MARKER_OPTIONS` 中配置为 `'600 11px system-ui, -apple-system, sans-serif'`，与 `VenuePixiCanvas.vue` 外置 DOM 浮标样式对齐。

### 2.2 本轮全量替换暴露的现存问题

| 级别 | 归属 | 位置与现象 | 复现 / 详情 |
|---|---|---|---|
| **P1** | **SDK 通用能力缺口** | `mountObjectEditor` 仅暴露 `fit()`，缺少 `focusBounds` / `focusEntity` / `zoomBy` / `snapshotViewport` / `restoreViewport` / `getViewportCenter` 等视口控制 API | `apps/admin-web/src/venue/VenuePixiCanvas.vue` 为替代 `VenueRoomCanvas.vue` 需支持「定位所选对象（`locateSelection`）」「定位候选区域（`locateBounds` / `fitCandidate`）」「聚焦到新放置对象（`focusPlacement`）」以及「记录并恢复当前视口（`snapshotViewport` / `restoreViewport`）」。因 `ObjectEditor` 句柄未暴露细粒度视口接口，目前只能统一降级为 `editor.fit()`，大场馆下无法平滑聚焦单个对象或恢复原缩放位置。 |
| **P2** | **SDK 通用能力缺口** | `createPixiViewer` 的 `features` 图层不可拾取（`eventMode = 'none'`） | `apps/admin-web/src/venue/VenueReviewScene.vue` 迁移至 `createPixiViewer` 后，`onPick` / `onPickEntity` 仅响应席位与实体，无法在 2D 审阅画布直接点击空间要素（`ZONE` / `ENTRANCE` / `SCREEN` 等），若需点选仍须宿主自行在空白点击处做 `point-in-rect` 反查。 |
| **P2** | **SDK 通用能力缺口** | `VenueEntity.parametric`（Phase A）缺少会务常见布局生成器及稳定席位槽重算契约 | `ParametricGenerator` 仅包含 `"rows" \| "table" \| "fan" \| "ellipse" \| "stadium"`，无法直接表达 `U_SHAPE` / `FISHBONE` / `ARENA_ARC` / `BOARDROOM` / `WORKSHOP` / `VIP_SOFA` 等会务排布，且缺少 `x-*` 自定义生成器命名空间及 Phase B 稳定 `seatId`/`anchorId` 保留契约。 |
| **P2** | **业务层适配** | 旧 SVG 专属交互外围件随 `VenueRoomCanvas.vue` 一并下线 | `VenueMinimap.vue`（缩略小地图）、`useVenueKeyboardNudge.ts`（方向键微调）与 `VenueRotationHandle.vue`（旋转柄独立 DOM 焦点）依赖旧 SVG 坐标系与视口状态，已随 `VenueRoomCanvas.vue` 下线；当前 `ProductionVenue.vue` 统一依赖 `mountObjectEditor` 原生指针拖拽/旋转/框选/平移缩放与 `meeting.place` 放置工具。 |
| **P2** | **业务层适配** | `floorId` 必须与文档 `floor.id` 严格一致 | `apps/admin-web/src/venue/meeting-sdk-document.ts` 使用 `room.roomId` 作为唯一 `floorId`；若上游误传 `'floor-1'`，`setMarkers` 会抛出 `INVALID_ARGUMENT`、`setPreviewShapes` 会被楼层过滤。已在 `ProductionVenue.vue`、`VenuePixiCanvas.vue` 与 `EditLab.vue` 统一改为读取当前文档 `roomId`。 |

## 3. 性能与交互体感

1. **幽灵预览层（`setPreviewShapes`）与平移/缩放/楼层切换**：
   - 预览层内部基于 `${version}|${floorId}|${scale}|${zoom}` 做绘制缓存，纯平移（`pan`）零重建、无闪烁；切换 `floorId` 或传 `setPreviewShapes([])` 时预览层立即清空，且因 `eventMode = 'none'` 不拦截拾取、不污染 `snapshot` 与撤销历史。
   - 指针放置与复制模式通过 `meeting.place` 自定义工具在 `onPlaceHover` 时动态生成单条米制幽灵轮廓并与静态 `props.previews` 合并下发，悬停跟随响应流畅。
2. **标记存储与屏幕投影（`setMarkers` / `projectMarkers` / `onViewChange`）**：
   - `onViewChange` 在平移与缩放时触发重投影，配合 `pixi-runtime.ts` 内的签名去重（`lastMarkerSignature`），仅在投影坐标/可见性变化时推送 Vue 响应式状态，避免高频无意义重渲染。
   - 新增/删除对象及撤销/重做触发 `editor.update(nextDoc)` 时，SDK 自动清理失效的 `entity` 锚点并同步更新有效锚点屏幕坐标；标记增删改完全独立于命令历史，不污染撤销/重做栈。
3. **寻路布局缓存实测（`extractRoutingLayout` + `findRoute(..., { layouts })`）**：
   - Node.js 基准（40m × 24m 会场、48 桌障碍实体、30 次跨场馆寻路，`cellSize: 0.4`、`agentRadius: 0.25`）：单次 `extractRoutingLayout` 耗时 **`0.32 ms`**；无缓存 **`36.73 ms`** vs 复用 `layouts` **`13.47 ms`**（耗时降低 **63.3%**，提速 **2.73×**）。
4. **排座 2D 画布（`SeatingCanvas2D.vue`）切换 `createPixiViewer` 体感**：
   - 原 SVG 席位圆点、标签与框选逻辑已整体替换为 `createPixiViewer` 的 `setSeatStates`、`setSeatOverlays`、自定义 `registerLayer('seating-highlights')` 与 `projectLabels`，在大场馆（数百席位）缩放/平移时不再受 SVG DOM 节点数量拖累；`focusSeats` / `focusSelection` 可直接平滑聚焦目标桌席或选中区。

## 4. `0.14` 稳定版前建议

### 4.1 建议 SDK 补齐
1. **为 `mountObjectEditor` 补齐细粒度视口控制 API（P1）**：建议与 `createPixiViewer` 对齐，至少提供 `focusBounds(bounds, opts)`、`focusEntity(entityId, opts)`、`zoomBy(factor)`（或 `getViewport()` / `setViewport()`），使下游编辑器的「定位对象」「居中粘贴」「缩放工具栏」「视口快照恢复」不再被迫降级为全图 `fit()`。
2. **评估 `createPixiViewer` 对 `features` 只读点选的可选支持（P2）**：提供 `onPickFeature` 或可配置的 `pickableFeatures: boolean`，避免审阅类场景自建二维命中检测。
3. **完善 `VenueEntity.parametric` Phase B 规范（P2）**：建议支持自定义 `generator` 扩展命名空间（类似 `x-*`），并明确参数变更重算时如何保留既有稳定 `seatId`/`anchorId`。

### 4.2 下游（`smart-seating-platform`）自行消化
1. 在 `mountObjectEditor` 补齐 `focusBounds` / `getViewport` 后，将 `VenuePixiCanvas.vue` 中当前降级为 `editor.fit()` 的 `locateSelection`、`locateBounds`、`fitCandidate`、`snapshotViewport` / `restoreViewport` 替换为精确视口控制。
2. 若后续业务明确需要编辑态小地图或键盘方向键步进微调，可基于 `mountObjectEditor` 的 `onViewChange` 与 `update()` / 命令派发在宿主侧轻量重建，无需回退旧 SVG 画布。
3. H5 侧若需批量预计算多座位/多入口引导路径，直接复用已验证的 `extractRoutingLayout` + `findRoute(..., { layouts })`。

## 附录：验证命令与结果

| 检查项 | 执行命令 | 结果 |
|---|---|---|
| **`apps/admin-web` 类型检查** | `cd apps/admin-web && npm run check`（`vue-tsc --noEmit && tsc -p tsconfig.e2e.json`） | 通过（0 错误） |
| **`apps/admin-web` 单元测试** | `cd apps/admin-web && npm test`（`vitest run --maxWorkers=2 tests/*.test.ts`） | 通过：**57 个测试文件 / 315 条用例**全过（含 `tests/pixi-overlays.test.ts` 7 条，覆盖预览形状、选中席位旋转投影、悬停放置幽灵、标记锚点回退） |
| **`apps/admin-web` 生产构建** | `cd apps/admin-web && npm run build` | 通过（7.18s；产出 `pixi-runtime-CxHrGxiA.js` `28.83 kB \| gzip 12.08 kB`、`ProductionVenue-D31zkPkO.js` `1,009.81 kB \| gzip 325.39 kB`） |
| **`sdk-validation` 类型检查与构建** | `cd apps/admin-web && npx vue-tsc --noEmit -p sdk-validation/tsconfig.json && npx vite build sdk-validation --config sdk-validation/vite.config.mjs` | 通过（3.44s） |
| **`apps/h5-web` 全量检查** | `cd apps/h5-web && npm run check && npm test && npm run build` | 通过：**6 个测试文件 / 18 条用例**全过，构建耗时 4.75s |
| **死引用扫描** | `git grep -n "VenueRoomCanvas" -- apps/` | 通过：仅剩 `EditLab.vue` 第 17 行说明注释，无代码/导入引用 |
| **Playwright 浏览器自动化回归（`sdk-validation/editor-test.mjs`）** | `cd apps/admin-web && node sdk-validation/test.mjs` | 受当前沙箱环境限制无法启动 `/Users/agan/Library/Caches/ms-playwright` 中的 Chromium（`browserType.launch: spawn EPERM`）；`editor-test.mjs` 已更新 `0.14` 预览层、平移 `onViewChange` 标记重投影、撤销/重做锚点同步与撤销栈不污染断言，待在本地非沙箱终端直接执行复核 |

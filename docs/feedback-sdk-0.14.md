# SDK `0.14.0-alpha.0` 接入与验证反馈

- **分支**：`feat/sdk-0.14-adoption`（基于 `main` @ `6b1f2e7`，未合并回 `main`）
- **接入包版本**：`/Users/agan/Desktop/events/.sdk-local/0.14.0-dc93ac9/`（`@itagan/venue-engine`、`@itagan/venue-seating`、`@itagan/venue-three` 统一为 `0.14.0-alpha.0`）
- **Lockfile / `node_modules` 校验**：
  - `apps/admin-web/node_modules/@itagan/venue-{engine,seating,three}/package.json` 均为 `0.14.0-alpha.0`
  - `apps/h5-web/node_modules/@itagan/venue-engine/package.json` 为 `0.14.0-alpha.0`
  - `grep "0\.13\.0\|0\.12\.0-alpha"` 在双端 `package-lock.json` 中均无旧 SDK 残留（仅命中 `node >=10.13.0`）

---

## 1. 已接入能力与删减清单

### 1.1 已接入能力

| 能力 | 涉及文件 | 接入情况 |
|---|---|---|
| **三包版本对齐升级** | `apps/admin-web/package.json`、`apps/admin-web/package-lock.json`、`apps/h5-web/package.json`、`apps/h5-web/package-lock.json` | 已升级至 `0.14.0-alpha.0`，零旧版残留 |
| **`mountObjectEditor.setPreviewShapes`** | `apps/admin-web/src/venue/pixi-overlays.ts`（新增）、`pixi-runtime.ts`、`sdk-validation/src/production-pixi.ts`、`VenuePixiCanvas.vue`、`ProductionVenue.vue` | 已将 `roomCandidate`、`placement`、`transform`、`unpreviewedPose`、`table`、`removing`、`batch`（移动/复制/删除）、`meeting`、`templateObjects`、`templateFeatures`、`featurePreview` 统一转换为只读米制 `ObjectPreviewShape[]`（圆桌→`circle`，其余→`rect` + `yawRadToClockwiseDeg` 旋转角度，支持 `floorId` / `fill` / `stroke` / `dash`，空态传 `[]` 清空） |
| **`mountObjectEditor.setMarkers` / `patchMarkers` / `projectMarkers` + `options.markers`** | 同上 | 已将 `spatialMarkers`（`SpatialIssue[]`）映射为独立 ID 空间 `issue:<issueId>` 的 `VenueMarker[]`（有坐标走 `kind: 'point'`，缺坐标且有关联实体时回退 `kind: 'entity'`），配置 `EDITOR_MARKER_OPTIONS`（`labelMode: 'external'`、`avoidOverlap: true`），通过 `onRender` 驱动标记投影并做签名去重，DOM 层渲染浮标 |
| **路由布局缓存验证（`extractRoutingLayout` + `findRoute(..., { layouts })`）** | `apps/h5-web/src/lib/venue-routing.ts`（已透传 `...options`）、`apps/h5-web/tests/venue-routing.test.ts` | 新增单测验证有/无 `layouts` 缓存结果完全一致，并完成 48 桌 30 次查询基准实测 |
| **Viewer 聚焦评估（`focusSeats` / `focusSelection`）** | `apps/h5-web/src/components/H5SdkCanvas2D.vue` | H5 当前聚焦为单席（`focusSeat(seatId, { bottomInset })`）与分区包围盒（`focusBounds`），无需强行替换；`focusSeats` / `focusSelection` 更适合管理端 `SeatingCanvas2D.vue` 后续迁往 `createSceneViewer` 时使用 |
| **参数化实体评估（`VenueEntity.parametric` Phase A）** | `venue-engine` `packages/venue-engine/dist/objects.d.ts` vs `apps/admin-web/src/venue/venue-draft-api.ts` | `ParametricSpec`（`generator: 'rows' \| 'table' \| 'fan' \| 'ellipse' \| 'stadium'`、`version`、`params`）可作为只读元数据承载排布来源，暂不迁移全量业务数据结构；缺口详见第 2 节 |

### 1.2 `VenueRoomCanvas.vue` 下线评估与删减清单

- **结论**：**本轮未删除 `VenueRoomCanvas.vue`（1,415 行），净删减 0 行。**
- **原因（事实核对）**：尽管 `mountObjectEditor` 0.14 已补齐「只读预览层」与「冲突标记投影」两项关键能力，并已接入 `VenuePixiCanvas.vue`，但 `VenueRoomCanvas.vue` 当前仍被 4 处入口复用，存在以下未覆盖项，强删会破坏默认构建与业务流程：
  1. **`apps/admin-web/src/venue/ProductionVenue.vue`（默认主画布）**：
     - `vite.config.mjs` 仅在 `VITE_VENUE_PIXI === '1'` 时将 `./pixi-runtime` 替换至 `sdk-validation/src/production-pixi.ts`，且 `preferPixi` 默认为 `false`；
     - `VenuePixiCanvas.vue` 尚未承接宿主侧 `#tools`（`VenueSelectionShortcuts`）、`#object-context`（`VenueObjectContextMenu`）、`#empty` 空态引导、`#svg-overlay` 选中席位圆环、`creatingRoom` 房间创建态、`locating` 指针复制摆放模式，以及 `toolbar-target` 观察工具栏。
  2. **`apps/admin-web/src/seating/SeatingCanvas2D.vue`（369 行，排座 2D）**：
     - 基于 `VenueRoomCanvas` 的 `#svg-overlay` 实现四态席位圆点、侧栏拖人入座（`dragover`/`drop`）、席位互换拖拽（`pointerdown`/`move`/`up`）、缩放席号标签、悬停提示与高亮区/冲突桌框。此场景对应 `createSceneViewer`（viewer），不属于 `mountObjectEditor`。
  3. **`apps/admin-web/src/venue/VenueReviewScene.vue`（64 行，只读审阅）**：
     - 可直接迁往只读 `createSceneViewer`，但仍需宿主补齐 `features` 的点选命中（见 P2）。
  4. **`apps/admin-web/sdk-validation/src/EditLab.vue`（验证页）**：
     - 保留 SVG/PixiJS 对照切换，便于回归验证。

---

## 2. API / 类型 / 行为问题

| 级别 | 归属 | 位置与现象 | 复现 / 详情 |
|---|---|---|---|
| **P1** | **业务层适配** | `ProductionVenue.vue` 初始接入时 `floorId` 误用 `'floor-1'` 会导致 `setMarkers` 抛出 `INVALID_ARGUMENT`、`setPreviewShapes` 全部被楼层过滤 | `sdk-validation/src/meeting-sdk-document.ts` 第 279 行使用 `room.roomId` 作为 `floorId`。已在 `ProductionVenue.vue` 修正为 `state.value.document.room.roomId`。 |
| **P1** | **SDK 通用能力缺口** | `mountObjectEditor` 缺少独立的相机变化回调（如 `onViewChange`），宿主只能借用 `onRender` 驱动 `projectMarkers()` | `packages/venue-renderer/src/objects.ts` 第 299 行 `paint()` 末尾触发 `options.onRender`。`onRender` 同时覆盖平移、缩放、更新、设置预览与标记，但会在初始化阶段于句柄返回前触发一次，且需要宿主自行维护签名去重避免无效响应式更新（见 `production-pixi.ts` 的 `lastMarkerSignature`）。 |
| **P2** | **SDK 通用能力缺口 / 文档说明** | `ProjectedMarker` 的 `(x, y)` 为标签中心点坐标，且 `object-markers.ts` 硬编码测量字体 `"600 12px system-ui, sans-serif"` | `packages/venue-model/src/markers.ts` 第 196 行按中心点碰撞检测；宿主 DOM 渲染必须使用 `transform: translate(-50%, -50%)`。建议在 JSDoc 中明确 `(x, y)` 锚点语义，并允许 `MarkerOptions` 配置字体/字号以与外部 DOM 样式严格一致。 |
| **P2** | **SDK 通用能力缺口** | `VenueEntity.parametric` Phase A 缺少 `U_SHAPE` / `FISHBONE` / `ARENA_ARC` / `BOARDROOM` / `WORKSHOP` 等会务布局生成器枚举与稳定席位槽映射约定 | `ParametricGenerator` 目前仅含 `"rows" \| "table" \| "fan" \| "ellipse" \| "stadium"`，且未定义 `slot` / `anchorId` 与参数化参数的重算契约。对 `smart-seating-platform` 而言，`seatId` / `anchorId` 为权威持久化身份，建议后续 Phase B 明确“重排保留已有 `seatId` 还是仅写元数据”。 |
| **P2** | **SDK 通用能力缺口** | `createSceneViewer` 的 `features` 层 `eventMode = 'none'`，`VenueReviewScene.vue` 若迁移至 `createSceneViewer` 无法原生点选空间要素 | 需 SDK 提供可选的只读 feature 命中回调，或由宿主在点击空白处时自行做 `point-in-rect` 查询。 |
| **P2** | **业务层适配** | `admin-web` 的 `pixi-runtime.ts` 为避免默认构建引入本地 SDK，需要重复维护一份结构化镜像类型（`EditorPreviewShape`、`EditorMarker` 等） | 待 `VenuePixiCanvas` 成为唯一默认 2D 编辑画布并移除 `VITE_VENUE_PIXI` 条件别名后，可直接从 `@itagan/venue-engine/objects` 引用官方类型。 |

---

## 3. 性能与交互体感

1. **寻路布局缓存实测（`findRoute` + `extractRoutingLayout`）**：
   - 环境：Node.js，40m × 24m 会场，48 张桌（障碍实体），30 次跨场馆寻路查询（`cellSize: 0.4`、`agentRadius: 0.25`）。
   - `extractRoutingLayout` 单次提取耗时：**`0.32 ms`**
   - 无 `layouts` 缓存：**`36.73 ms`**
   - 复用 `layouts` 缓存：**`13.47 ms`**（耗时降低 **63.3%**，提速 **2.73×**）。
2. **幽灵预览层 (`createObjectPreview`) 机制分析**：
   - `packages/venue-renderer/src/object-preview.ts` 第 227 行使用 `${version}|${floorId}|${scale}|${zoom}` 缓存键：纯平移（`pan`）时键不变，**零重建、零闪烁**；仅在 `setPreviewShapes` 内容变化、楼层切换或缩放比例改变时重绘。
   - `layer.eventMode = 'none'` 确保只读不可拾取，不污染 `snapshot` 与撤销栈。
3. **编辑态标记存储 (`createObjectMarkers`) 机制分析**：
   - `objects.ts` 在 `update(next)` 文档变更时调用 `markers.rebuild(snapshot.document)`，自动丢弃失效的 `entity` / `seat` 锚点；标记操作独立于命令历史，不污染撤销/重做栈。

---

## 4. `0.14` 稳定版前建议

### 4.1 建议 SDK 补齐
1. **`mountObjectEditor` 增加 `onViewChange`（或明确 `onRender` 为官方标记同步钩子）**，并在 `destroy()` / `update()` 时序说明中写清回调重入约束。
2. **在 `ProjectedMarker` / `MarkerOptions` JSDoc 中明确 `(x, y)` 为中心点坐标**，并支持传入测量字体（`font`）或字号，避免外部 DOM 浮标与内部避让盒尺寸偏差。
3. **规划 `VenueEntity.parametric` Phase B 规范时**，考虑补充或文档化扩展自定义 `generator` 命名空间（类似 `x-*` 的 `EntityKind`），以及重生成时保留稳定 `seatId`/`anchorId` 的契约。
4. **评估 `createSceneViewer` 对 `features` 只读点选的可选支持**，降低 `VenueReviewScene` 类审阅页迁移成本。

### 4.2 下游（`smart-seating-platform`）自行消化
1. 为 `VenuePixiCanvas.vue` 补齐宿主 UI 插槽（`#tools`、`#object-context`、`#empty`、选中席位高亮圆环、`locating` 与 `creatingRoom` 状态），并将 `VITE_VENUE_PIXI` 逐步切换为默认开启。
2. 将 `VenueReviewScene.vue`（64 行）与 `SeatingCanvas2D.vue`（369 行）独立迁移至 `@itagan/venue-engine/viewer`（`createSceneViewer` + 可选 `marquee` 框选），**全部迁移完成后再安全删除 `VenueRoomCanvas.vue`（1,415 行）**。
3. 在 H5 侧如需批量预计算多座位/多入口引导路径，直接复用已验证的 `getFloorRoutingLayout` + `resolveEntranceGuideRoute(..., { layouts })`。

---

## 附录：验证命令与结果

- **双端依赖版本检查**：通过（三包均为 `0.14.0-alpha.0`，lockfile 无旧 SDK 残留）
- **`apps/h5-web`**：`npm run check && npm test && npm run build` — 通过（6 个测试文件 / 18 条用例，`vite build` 4.81s）
- **`apps/admin-web`**：`npm run check && npm test && npm run build && npm run build:pixi` — 通过（57 个测试文件 / 313 条用例，含新增 `tests/pixi-overlays.test.ts` 5 条；`build:pixi` 产出 `production-pixi-Bfex1hPE.js` `78.91 kB | gzip: 29.66 kB`）

# `@itagan/venue-engine` 0.12 接入全面排查与迭代计划

> **适用仓库**：`smart-seating-platform`（基线 `main` @ `3e3355d`，已快进合入 `feat/venue-audit-local` 全部 11 个提交）
> **目标 SDK 基线**：`@itagan/venue-engine@0.12.0-alpha.0` + `@itagan/venue-three` + `@itagan/venue-seating`（`venue-engine` `main` @ `a6b5b7b`，含 `0.13-prep` 修复）
> **关联文档**：[SDK 接入与迁移指南](SDK接入与迁移指南.md) · [SDK 渲染能力差距与边界清单](SDK渲染能力差距与边界清单.md)
> **文档用途**：供执行 AI 按清单完成本项目 SDK 升级到 `venue-engine@a6b5b7b`、桥接层去债与能力对齐，并沉淀面向 `venue-engine@0.13` 的真实业务反馈。

---

## 1. 当前接入基线与分支现状

`feat/venue-audit-local`（`3e3355d`，11 个提交、35 个文件）已快进合入 `main`，当前 `docs/sdk-0.12-audit-plan` 与 `main` 均处于 `3e3355d`：

- **当前 SDK 依赖**：`file:../../../.sdk-local/0.11.0-audit.gcb099bbc7a/*.tgz`（尚未升级至 `venue-engine` `main` @ `a6b5b7b`）。
- **已完成的审计收口基线**：`meeting-sdk-space.ts`、`meeting-sdk-three.ts` 已迁入 `apps/admin-web/src/venue/`；`H5SdkCanvas2D.vue` 已接入 `diffMarkers`、`setRouteOverlays`、`patchSeatOverlays`、`onInteraction("longPress"/"focus")`；`venue-sdk-three-engine.ts` 已接入 `diffMarkers`、`bindInput`、`onPickTarget`、`projectMarkers`；`seat-lookup.ts` 已完成检索缓存优化。

---

## 2. 全面排查发现清单

### P0 — 依赖锁定与分支漂移（必须优先解决）

1. **三包仍硬编码指向过期本地 `.tgz` tarball，未对齐 `0.12.0-alpha.0`**
   - **位置**：
     - `apps/admin-web/package.json:20-22`（`main` 为 `0.11.0-local.0.tgz`，`feat/venue-audit-local` 为 `0.11.0-audit.gcb099bbc7a.tgz`）
     - `apps/h5-web/package.json:14`（同上）
   - **影响**：无法获得 `0.12.0-alpha.0` 的全部修复与新能力（`drawEntity`、嵌套 `extension.fields`、`checkClearance` 空间索引加速与圆形障碍修复、`/routing` 子路径、`VenueError` 统一）。

2. **旧文档基线已严重过期**
   - **位置**：`docs/architecture/SDK渲染能力差距与边界清单.md`（仍标注基于 `0.9.0-local.0`，文中列出的「缺失项」如 `grid`、`setTheme`、`setRouteOverlays`、`focusBounds`、`bottomInset`、`projectLabels`、`createRoomShell` 实际上均已在 0.10–0.12 中实现并部分接入）。
   - **影响**：后续开发者或 AI 容易被旧文档误导，重复反馈已解决的问题或绕开已有的 SDK 能力。

### P1 — 双端桥接层核心技术债（可在本项目直接优化，同时形成 0.13 反馈）

3. **双端桥接层仍在构造 `schemaVersion: 1` 文档，再调用 `migrateVenueDocument` 兜底**
   - **位置**：
     - `apps/admin-web/src/venue/meeting-sdk-bridge.ts`（构造 `schemaVersion: 1` 后调用 `migrateVenueDocument`）
     - `apps/h5-web/src/lib/venue-sdk-viewer.ts`（同样构造 `schemaVersion: 1` 后调用 `migrateVenueDocument`）
   - **影响**：每次构建文档都额外经历一次 v1 → v2 迁移开销与字段重排，且无法直接享受 v2 原生字段（如结构化 `extension`、`layers`、`room` 等）。

4. **两处桥接层把所有会务设备都伪装成 `kind: "stage"`**
   - **位置**：
     - `apps/admin-web/src/venue/meeting-sdk-bridge.ts`（将 `舞台/大屏/讲台/音控台/摄像机位/签到台` 全部映射为 `kind: 'stage'`）
     - `apps/h5-web/src/lib/venue-sdk-viewer.ts`（将 `STAGE/SCREEN/PODIUM/AV_DESK/CAMERA/LIGHT/BARRIER` 全部映射为 `kind: 'stage'`）
   - **影响**：语义丢失，2D 渲染无法区分讲台/大屏/音控台/签到台等设备形态，3D 侧也不得不在 `venue-sdk-three-engine.ts` 里回头读原始 `view.objects` 判断 `entity.kind === '大屏'` 来手画贴图。
   - **0.12 升级方向**：`venue-engine@0.12.0-alpha.0` 已正式支持 `x-*` 自定义 `kind`、嵌套 `extension.fields` 及 2D Viewer 的 `drawEntity` 钩子，可将非舞台设备改为 `x-screen` / `x-podium` / `x-av-desk` / `x-camera` / `x-reception` 等语义类型，并在 H5 2D 侧通过 `drawEntity` 差异化绘制。

5. **双端桥接层重复用 `kind: "boundary"` 假实体模拟 `room` 与 `features`**
   - **位置**：
     - `apps/admin-web/src/venue/meeting-sdk-bridge.ts:74-103`
     - `apps/h5-web/src/lib/venue-sdk-viewer.ts:86-114`
   - **现状**：为了在 2D 渲染中画出房间外框、分区（`ZONE`）、入口（`ENTRANCE`）、应急出口（`EMERGENCY_EXIT`）、通道（`CHANNEL`），两处桥接层均手工插入了 `kind: 'boundary'`、`spatial: { pickable: false }` 的伪实体；下游 `meeting-sdk-space.ts:15` 与 `H5SdkCanvas2D.vue:242` 又不得不处处 `filter(e => e.kind !== 'boundary')` 反向剔除。
   - **归属**：这是典型的 SDK 渲染层缺口（`venue-renderer` 尚未原生渲染 `doc.room` / `doc.features`），需明确列为 `venue-engine@0.13` 高优需求，当前先在桥接层集中封装，避免逻辑散落。

6. **H5 端显存预算与压降回调硬编码，且与 `easy-events/apps/h5` 逐字重复**
   - **位置**：`apps/h5-web/src/lib/venue-sdk-viewer.ts:166-184`（`cacheBudget = { overviewBytes: 4MB, rowBytes: 12MB, stampBytes: 2MB }` + `onTexturePressure -> trimCaches()`）
   - **归属**：保留现有兜底逻辑的同时，反馈给 `venue-engine@0.13` 内置进 `createSceneViewer` 预设。

### P2 — 2D/3D 能力收敛与 0.12 新能力评估

7. **管理端 2D 主画布与 SDK `objects` 编辑器双轨并存**
   - **位置**：`apps/admin-web/src/venue/ProductionVenue.vue`、`apps/admin-web/src/venue/VenuePixiCanvas.vue`、`apps/admin-web/src/venue/pixi-runtime.ts`
   - **现状**：主工作台目前复用 SDK 的纯数学/交互工具（`rulerTicks`、`pointDistance`、`pointerRotation`、`editorCommand`、`constrainDrag`、`nudgeDelta`、`createSpatialIndex`、`createMinimapProjection`、`entityBounds`、`yawRadToClockwiseDeg`），而 `VenuePixiCanvas.vue` 作为可选/特性开关画布（`VITE_VENUE_PIXI=1`）挂载 `mountObjectEditor`。
   - **需排查**：明确当前 `VenuePixiCanvas.vue` 距离完全替代旧 2D 画布还差哪些具体交互/视觉项，形成收敛条件清单，避免长期维护两套 2D 画布。

8. **3D 视图双轨并存与大屏贴图逻辑**
   - **位置**：`apps/admin-web/src/venue/venue-sdk-three-engine.ts` vs 原生 `venue-three-engine.ts`
   - **现状**：`SdkThreeEngine` 已非常干净地将场景模型、实例化座椅、射线拾取、`createRoomShell`、标记投影全部委托给 `@itagan/venue-three`，宿主仅保留灯光主题、`syncScreens` 大屏动态标题贴图与业务机位（`stage`/`eye`/`selected`/`room`）。
   - **需排查**：检查旧 `VenueThreeEngine` 是否还有独占能力未被 `SdkThreeEngine` 覆盖；若已全部覆盖，可规划下线旧 3D 引擎。

9. **0.12 新能力可落地项**
   - **`@itagan/venue-engine/routing`（室内寻路）**：当前 `H5SdkCanvas2D.vue:156-163` 的入场引导线 `entrance-guide` 只是从入口到目标座位的**直线两点连线**（`[{ x: fromX, z: fromZ }, { x: toX, z: toZ }]`），会直接穿透圆桌、柱子和舞台！0.12 已提供独立的 `@itagan/venue-engine/routing`（`findRoute`，11.9 KB gzip），可直接基于会场实体障碍计算避障折线路径再喂给 `setRouteOverlays`。
   - **`checkClearance` 空间净距检查（0.12 加速 + 圆形障碍修复）**：`apps/admin-web/src/venue/meeting-sdk-space.ts` 已封装 `checkMeetingClearance`，升级 0.12 后圆桌/圆柱净距计算将更准确且在千桌大场下显著提速，建议补充圆桌紧邻场景的回归测试。
   - **`VenueError` 统一**：核对 `meeting-sdk-space.ts` 中的 `describeSdkError` 与 `VenuePixiCanvas.vue` 的错误处理，覆盖 `INVALID_DOCUMENT` 等错误码。

---

## 3. 本项目迭代执行任务清单（AI 可直接执行）

### Task 1：分支收口与 SDK 升级至 `0.12.0-alpha.0`（P0）
- **前置确认**：先核对 `feat/venue-audit-local`（11 commits）是否全部合入 `main`；若合入，在合入后的最新基线上执行本任务。
- **涉及文件**：
  - `apps/admin-web/package.json`、`apps/admin-web/package-lock.json`
  - `apps/h5-web/package.json`、`apps/h5-web/package-lock.json`
- **改动要求**：
  - 将 `@itagan/venue-engine`、`@itagan/venue-seating`、`@itagan/venue-three` 统一升级到 `0.12.0-alpha.0`（或从 `venue-engine@b99d26f` 重新打包的新本地 tarball / workspace 链接）。
  - 检查 `apps/admin-web/vite.config.ts` 与 `apps/h5-web/vite.config.ts`（及 `sdk-validation` 下的 Vite 配置），确保若使用本地联调别名，完整覆盖 0.12 的 13 个子路径（含 `/routing`、`/profiles`）。
- **验收标准**：`apps/admin-web` 与 `apps/h5-web` 安装、类型检查（`vue-tsc`）、单测及 `build` / `build:pixi` 全部通过。

### Task 2：双端桥接层直出 `VenueDocument` v2 + `x-*` 设备类型重构（P1）
- **涉及文件**：
  - `apps/admin-web/src/venue/meeting-sdk-bridge.ts`
  - `apps/h5-web/src/lib/venue-sdk-viewer.ts`
  - `apps/admin-web/src/venue/meeting-sdk-three.ts`
  - 对应单元测试（`apps/admin-web/tests/*`、`apps/h5-web/tests/venue-sdk-viewer.test.ts`）
- **改动要求**：
  - 改为直接构造 `schemaVersion: 2` 文档，去除每次投影都调用 `migrateVenueDocument` 的多余路径（仅在读取历史持久化文档时保留迁移兜底）。
  - 将非舞台设备从 `kind: 'stage'` 迁移为 `x-*` 自定义类型（如 `x-screen`、`x-podium`、`x-av-desk`、`x-camera`、`x-light`、`x-barrier`、`x-reception`），并在 `extension.fields` 中结构化保留原始设备属性（利用 0.12 支持嵌套对象/数组的特性）。
  - 在 `apps/h5-web/src/lib/venue-sdk-viewer.ts` 中接入 `drawEntity` 钩子，为大屏、讲台、音控台、签到台提供清晰可辨的 2D 图标/轮廓绘制。
  - 验证 `@itagan/venue-three` 对 `x-*` 实体的默认降级渲染（box/cylinder + 颜色）是否正常，确保 3D 视图无回归。
- **验收标准**：2D 与 3D 视图中所有设备正常渲染与拾取，单测覆盖 v2 文档与 `x-*` 实体映射。

### Task 3：H5 入场引导线升级为 `@itagan/venue-engine/routing` 避障寻路（P1/P2）
- **涉及文件**：
  - `apps/h5-web/src/components/H5SdkCanvas2D.vue`（`syncRoutes`）
  - `apps/h5-web/src/lib/venue-sdk-viewer.ts`（或新建 `apps/h5-web/src/lib/venue-routing.ts`）
- **改动要求**：
  - 引入 `@itagan/venue-engine/routing` 的 `findRoute`，将房间内真实物理实体（排除 `boundary` 伪实体）作为障碍物，计算「入口 → 目标座位」的避障折线路径。
  - 若寻路无解（如入口被完全封死），优雅降级回退到虚线直线引导并给出提示，不阻塞查座主流程。
  - 控制寻路计算耗时与缓存（仅在 `document` 或 `entranceGuide` 变化时重算）。
- **验收标准**：H5 引导路线绕开圆桌、舞台、柱体等障碍物，新增避障寻路单元测试。

### Task 4：清理过期文档并输出 2D/3D 旧画布下线评估清单（P2）
- **涉及文件**：
  - `docs/architecture/SDK渲染能力差距与边界清单.md`
  - `docs/architecture/SDK接入与迁移指南.md`
- **改动要求**：
  - 更新上述两篇文档至 `0.12.0-alpha.0` 基线，移除已解决的 0.9 历史差距项。
  - 逐项核对 `H5Canvas2D.vue` vs `H5SdkCanvas2D.vue`、`VenueThreeEngine` vs `SdkThreeEngine`、旧 2D 编辑画布 vs `VenuePixiCanvas.vue`，明确哪些旧视图已可下线，哪些还依赖 SDK 0.13 能力。
- **验收标准**：文档与代码现状 100% 一致，下线条件清晰可量化。

---

## 4. 全面排查与面向 `venue-engine@0.13` 的反馈沉淀

### 4.1 实际接入 `venue-engine@a6b5b7b` 暴露的问题与缺陷

| # | 问题 / 缺陷 | 复现场景 / 涉及文件 | 涉及 SDK API | 当前绕过方案 |
|---|---|---|---|---|
| 1 | **`EntityKind` 未从根入口 `@itagan/venue-engine` 导出** | 在 `apps/h5-web/src/lib/venue-sdk-viewer.ts` 从 `@itagan/venue-engine` 导入 `type EntityKind` 时触发 `TS2459: declares 'EntityKind' locally, but it is not exported` | `@itagan/venue-engine`（根入口 `index.d.ts`）vs `./scene` | 改为从 `@itagan/venue-engine/scene` 导入 `EntityKind`；建议 0.13 在根入口统一导出常用文档类型 |
| 2 | **`SceneViewerOptions` 中 `drawEntity` 位于 `renderHooks` 下，而非顶层选项** | 在 `createSceneViewer(doc, { drawEntity })` 中传参触发 `TS2353`；文档与部分示例易误导为顶层字段 | `createSceneViewer` / `ViewerRenderHooks`（`./profiles`、`./viewer`） | 改用 `renderHooks: { drawEntity: drawH5EquipmentEntity }`；建议在 0.13 文档与 JSDoc 中显式标注挂载路径 |
| 3 | **`createExtensions().begin().finish()` 仍硬编码 `kind: 'stage'` 且拒绝嵌套 `extension.fields`** | 检查 `scene.js` 源码发现 `finish()` 返回字面量 `{ ..., kind: "stage" }`，并对 `fields` 逐项做 `typeof A !== "string" && typeof A !== "boolean" && !Number.isFinite(A)` 校验，与 0.12 的 `x-*` 与嵌套 `extension.fields` 规范不一致 | `createExtensions`（`./scene`） | 宿主直构 `VenueEntity` 并写入 `x-*` + 嵌套 `extension.fields`；建议 0.13 同步修复 `createExtensions` |
| 4 | **`createSceneViewer` 传入自定义 `onTexturePressure` 会覆盖而非串联预设默认的 `trimCaches()`** | 阅读 `profiles.js` 发现仅在 `(preset === "performance" || preset === "meeting") && !options.onTexturePressure` 时自动触发 `viewer.trimCaches()`；若宿主仅为了上报埋点而传入回调，会意外失去自动缓存裁剪 | `createSceneViewer`（`./profiles`） | 宿主当前不再传自定义 `onTexturePressure`，直接使用预设默认策略；建议 0.13 改为先执行默认裁剪或暴露 `trimCaches` 组合选项 |
| 5 | **本地 `dist/` 打包前需确认与最新提交同步** | `/Users/agan/Desktop/events/venue-engine` 处于 `a6b5b7b`（11:50），但 `dist/` 残留 11:20 的旧构建产物 | 打包/发包流程 | 本轮先在本地重跑 `npm run build` 后再 `npm pack`（产物 shasum 变更已确认生效）；建议 0.13 建立正式 npm 发包或版本校验 |

### 4.2 项目原有实现中「已可用当前 SDK 替代」的清单

**本轮已直接替换为 SDK 并彻底删除旧代码：**

| 旧实现 / 路径 | 替代的 SDK 模块 / 方法 | 状态 |
|---|---|---|
| `apps/h5-web/src/components/H5Canvas2D.vue` + `App.vue` 中 `canvas2dMode` 切换与回退分支 | `H5SdkCanvas2D.vue` + `createSceneViewer({ preset: 'meeting', renderHooks: { drawEntity } })` | **已删除** |
| `apps/admin-web/src/venue/venue-three-engine.ts`（`VenueThreeEngine`）+ `VenueSceneViewport.vue` 中 `threeRenderer` 切换开关 | `SdkThreeEngine` + `@itagan/venue-three`（`createThreeVenue`、`createRoomShell`、`bindInput`、`projectMarkers`） | **已删除**（类型已迁至 `venue-sdk-three-engine.ts`） |
| `meeting-sdk-bridge.ts` / `meeting-sdk-three.ts` / `venue-sdk-viewer.ts` 中 `schemaVersion: 1` 构造与 `migrateVenueDocument` 兜底 | 直出 `VenueDocument` v2 + `x-*` 实体与嵌套 `extension.fields` | **已删除** |
| `apps/h5-web/src/lib/venue-sdk-viewer.ts` 中硬编码 `cacheBudget`（4MB/12MB/2MB）与 `onTexturePressure -> trimCaches()` | `createSceneViewer({ preset: 'meeting' })` 内置默认值（`a6b5b7b`） | **已删除** |
| `H5SdkCanvas2D.vue` 中 `entrance-guide` 直线两点连线逻辑 | `@itagan/venue-engine/routing`（`findRoute`）避障折线（封装于 `apps/h5-web/src/lib/venue-routing.ts`） | **已替换** |
| 历史旧分支与过期 `0.11.0-audit` 本地 tarball 引用 | `0.12.0-a6b5b7b` 三包 tarball（`.sdk-local/0.12.0-a6b5b7b/`） | **已升级** |

**SDK 已具备能力、因改动面或编辑画布缺口暂留的模块：**

- `apps/admin-web/src/venue/ProductionVenue.vue`、`VenueRoomCanvas.vue`：仍依赖 `@itagan/venue-engine/objects` 补齐 `drawEntity` 与 `doc.room` / `doc.features` 原生渲染后，再统一切换至 `VenuePixiCanvas.vue`。下一步在 0.13 到位后先迁入 `x-*` 设备绘制，再逐步移除旧画布事件绑定与 `VITE_VENUE_PIXI` 开关。

### 4.3 项目原有实现中「建议未来由新版 SDK（0.13+）提供支持」的清单

#### A. 通用场馆/排座底座能力（建议进入 SDK 0.13+）

| # | 优先级 | 能力缺口 | 当前业务实现位置 | 痛点 | 建议的 SDK 抽象方向 |
|---|---|---|---|---|---|
| 1 | **P0** | **`doc.room` 与 `doc.features` 2D 原生渲染** | `meeting-sdk-bridge.ts`、`venue-sdk-viewer.ts`、`meeting-sdk-space.ts`、`venue-routing.ts`、`H5SdkCanvas2D.vue` | 双端被迫重复插入 `kind: 'boundary'` 伪实体，下游 3+ 处又被迫写 `kind !== 'boundary'` 反向过滤（包括寻路、净距、视线、拾取） | 2D Viewer/Objects 按 `doc.room` 与 `doc.features`（`zone`/`entrance`/`exit`/`corridor`/`obstacle`）原生分层渲染与标签投影，彻底消灭 `boundary` 伪实体 |
| 2 | **P1** | **`@itagan/venue-engine/objects` 编辑画布补齐 `drawEntity` 钩子** | `ProductionVenue.vue`、`VenueRoomCanvas.vue` | 0.12 仅在 `./viewer` / `./profiles` 提供 `drawEntity`，导致管理端编辑画布无法自定义绘制 `x-*` 设备与分区样式，只能继续维持双轨 | 在 `mountObjectEditor` 中提供同构 `renderHooks.drawEntity`（及可选只读特征层渲染） |
| 3 | **P1** | **`@itagan/venue-three` 对 `x-*` 实体的定制工厂与通用低模预设** | `venue-sdk-three-engine.ts`（`syncScreens`）及后续 3D 升级 | 当前 `x-screen`、`x-podium`、`x-av-desk` 等在 3D 中均降级为默认方块/圆柱，缺乏可复用的几何工厂 | 明确 `assets` 注入槽对 `x-*` 类型的匹配与覆盖规则，并提供无业务语义的通用低模工厂（圆桌桌布+椅背、讲台、课桌、屏幕支架等） |
| 4 | **P1** | **`createExtensions().begin().finish()` 支持 `x-*` 与嵌套字段** | `@itagan/venue-engine/scene` | `finish()` 仍硬编码 `kind: 'stage'` 且拒绝非原始类型 `fields`，与 0.12 规范脱节 | 允许工具声明 `entityKind: CustomEntityKind` 并将字段校验对齐 `isValidExtensionFields` |
| 5 | **P2** | **统一导出与 `onTexturePressure` 组合语义 + 正式发包** | `venue-sdk-viewer.ts`、双端 `package.json` | 根入口缺 `EntityKind`；自定义 `onTexturePressure` 会覆盖预设默认 `trimCaches()`；长期依赖手工 `.sdk-local/*.tgz` | 根入口补充文档基础类型导出；`createSceneViewer` 支持 `preserveDefaultTrim` 或链式调用；建立规范的 npm/prerelease 发包流程 |

#### B. 纯会务业务逻辑（永久保留在宿主，不建议进入 SDK）

- `apps/admin-web/src/venue/venue-sdk-three-engine.ts` 中的 `syncScreens` 活动动态标题 CanvasTexture 绘制与 `THREE_THEME_PALETTES` 三套氛围光影。
- `apps/admin-web/src/venue/VenueSceneViewport.vue` 与 `apps/h5-web/src/App.vue` 中的业务机位编排（`stage`/`eye`/`selected`/`room`）、权限/RBAC、中文文案、人员/分组/VIP 筛选、图例置灰、换座确认流与 REST/MySQL 持久化。

---

## 5. 执行与回归检查清单

- [x] 前置：已将 `feat/venue-audit-local`（`3e3355d`）快进合入 `main`，并将 `docs/sdk-0.12-audit-plan` 对齐至最新 `main`
- [x] Task 1：双端三包统一升级到 `venue-engine@a6b5b7b`（`0.12.0-alpha.0` + `0.13-prep`），验证构建与类型检查
- [x] Task 2：双端桥接层直出 v2 文档、设备迁移为 `x-*` + `renderHooks.drawEntity`
- [x] Task 3：H5 入场引导线接入 `@itagan/venue-engine/routing` 避障寻路并补单测
- [x] Task 4：删除旧 `H5Canvas2D.vue` 与 `VenueThreeEngine` 及其切换开关；更新 `docs/architecture/` 全部 3 篇文档并沉淀 0.13 反馈
- [x] 跑通 `admin-web`（`check`、`test`、`build`、`build:pixi`）与 `h5-web`（`check`、`test`、`build`）全套验证

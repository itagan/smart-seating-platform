# `@itagan/venue-engine` 0.13 接入与旧实现收敛计划

> **适用仓库**：`smart-seating-platform`（当前分支 `docs/sdk-0.12-audit-plan`，已含 0.12 升级与旧渲染器清理改动；原 `main` @ `3e3355d` 已备份至远端 `archive/pre-sdk-0.12-cleanup` 与标签 `backup/pre-sdk-0.12-cleanup`）
> **目标 SDK 基线**：本地 `/Users/agan/Desktop/events/venue-engine` 的 `main` 分支（最新提交 `f67d33e`，包含 `0.13` 全部迭代 T1–T6 及 `marquee`/`theme` 修复）
> **核心原则**：本项目**不考虑历史兼容**；凡是 `venue-engine@f67d33e` 已原生覆盖的伪实体、过滤胶水、旧画布与临时绕过代码，本轮直接替换并删除；只保留当前 SDK 确实未覆盖的能力并回传给 `venue-engine@0.14`。

---

## 1. `venue-engine@f67d33e` 与本项目直接相关的新能力清单

1. **三包一键打包与类型导出补齐（T1）**：
   - `npm run pack:all -- --out <dir>` 强制先全量 `build` 再打三包并输出 commit/shasum，根治 `dist/` 过期问题。
   - 根入口 `@itagan/venue-engine` 已补齐 `EntityKind`、`BuiltinEntityKind`、`CustomEntityKind`、`ExtensionPrimitive`、`ExtensionValue` 导出。
   - `createSceneViewer` 在 `meeting` / `performance` 预设下，传入自定义 `onTexturePressure` 时默认先执行 `viewer.trimCaches()` 再串联回调（新增 `autoTrimOnPressure?: boolean` 开关）。
2. **2D 原生渲染 `doc.room` 与 `doc.features`（T2 + `f67d33e` 主题深度合并修复）**：
   - `createSceneViewer`（`./profiles` / `./viewer`）与 `mountObjectEditor`（`./objects`）均新增不可拾取的 `room` 与 `features` 原生图层（位于 `grid` 之上、`venue` 之下），支持 `showRoom` / `showFeatures` 显隐及 `theme.room` / `theme.features` 按 6 种角色（`boundary` / `zone` / `obstacle` / `corridor` / `entrance` / `exit`）深度合并定制样式。
3. **编辑画布补齐 `renderHooks.drawEntity`（T3）**：
   - `mountObjectEditor`（`@itagan/venue-engine/objects`）已支持与 `createSceneViewer` 完全同构的 `renderHooks.drawEntity`，可直接绘制 `x-screen` / `x-podium` / `x-av-desk` / `x-camera` / `x-reception` 等自定义设备。
4. **Viewer / Profiles 新增可选矩形框选（T4 + `f67d33e` 中途关闭修复）**：
   - `createSceneViewer` / `createPixiViewer` 支持 `marquee: { enabled, modifier: "shift" | "none" }`、`setMarquee(...)`、`onMarqueeSelect(seatIds, event)`，自动防误触单点 `click`。
5. **`@itagan/venue-three` 明确 `x-*` 定制 `assets` 注入槽优先级（T5）**：
   - 导出 `resolveEntityAssetKey`，按 `assetKey(e)` → `e.kind`（含 `x-*`）→ `e.extension?.type` → `e.appearance?.objectType` 4 级优先级匹配，并补齐 `mesh.computeBoundingBox()`。
6. **寻路构图 Helper（T6）**：
   - `@itagan/venue-engine/routing` 新增 `extractRoutingLayout(doc, floorId, { excludeEntityIds, excludeNonPickable, connectors, accessibleOnly })`。

---

## 2. 本轮迭代任务清单（AI 可直接执行）

### 前置：提交 0.12 阶段检查点
- 当前 `docs/sdk-0.12-audit-plan` 工作区保留着上一轮 0.12 升级与清理改动（已通过双端验证）。请先将其整理提交为一个清晰的检查点 commit（或在确认无遗漏后继续），再在此分支上按任务推进 `0.13` 升级。

### Task 1（P0）：通过 `pack:all` 升级双端三包至 `venue-engine@f67d33e`
- **操作**：
  1. 在 `/Users/agan/Desktop/events/venue-engine` 执行 `npm run pack:all -- --out /Users/agan/Desktop/events/.sdk-local/0.13.0-f67d33e`（确保产物与 `f67d33e` 一致）。
  2. 更新 `apps/admin-web/package.json`、`apps/h5-web/package.json` 及其 `package-lock.json` 指向新包。
  3. 将原从 `./scene` 绕道导入的 `EntityKind` / `BuiltinEntityKind` / `CustomEntityKind` 等基础文档类型统一收敛到根入口 `@itagan/venue-engine`（如更简洁）。
- **验收**：`apps/admin-web` 与 `apps/h5-web` 安装、类型检查、单测与构建全部通过。

### Task 2（P0）：彻底消灭 `kind: "boundary"` 伪实体与反向过滤胶水
- **涉及文件**：
  - `apps/admin-web/src/venue/meeting-sdk-bridge.ts`
  - `apps/h5-web/src/lib/venue-sdk-viewer.ts`
  - `apps/admin-web/src/venue/meeting-sdk-space.ts`
  - `apps/h5-web/src/components/H5SdkCanvas2D.vue`
  - `apps/h5-web/src/lib/venue-routing.ts`
  - 对应单测文件
- **改动要求**：
  1. 双端桥接层停止往 `doc.entities` 插入用于模拟房间外框与分区/入口/出口/通道的 `kind: "boundary"` 伪实体，全部改为规范写入原生 `doc.room` 与 `doc.features`（正确映射 `role`：`zone` / `entrance` / `exit` / `corridor` / `obstacle` / `boundary`）。
  2. 如需匹配会务端视觉样式，通过 `theme.room` 与 `theme.features` 配置（利用 `f67d33e` 深度合并支持）。
  3. **彻底删除** `meeting-sdk-space.ts`、`H5SdkCanvas2D.vue`、`venue-routing.ts` 等处所有 `filter(e => e.kind !== 'boundary')` 反向剔除代码。
  4. 验证 2D（管理端与 H5）房间外框、分区、出入口、通道正常绘制且不干扰点击拾取，同时验证 3D（`createRoomShell`）与 `projectLabels` / `focusBounds` 无回归。

### Task 3（P1）：`VenuePixiCanvas.vue` 接入 `drawEntity` 与原生空间层，评估并推进旧 2D 编辑画布收敛
- **涉及文件**：
  - `apps/admin-web/src/venue/VenuePixiCanvas.vue`
  - `apps/admin-web/src/venue/pixi-runtime.ts`
  - `apps/admin-web/src/venue/ProductionVenue.vue`、`VenueRoomCanvas.vue`（评估/收敛）
- **改动要求**：
  1. 在 `VenuePixiCanvas.vue`（`mountObjectEditor`）接入与 H5 同构的 `renderHooks.drawEntity`（差异化绘制 `x-screen`、`x-podium`、`x-av-desk`、`x-camera`、`x-light`、`x-barrier`、`x-reception`），并启用原生 `showRoom: true`、`showFeatures: true` 与 `theme.room` / `theme.features`。
  2. 逐项核对 `VenuePixiCanvas.vue` 与旧 2D 编辑画布（`VenueRoomCanvas.vue`）的功能差距：
     - 若核心编辑能力已全部覆盖，可直接切为主默认画布并删除旧画布；
     - 若仍有明确未覆盖的编辑交互（如拖拽拉框新建分区、特殊业务标注/属性联动等），请勿强行砍功能，而是精准列出剩余阻塞项，明确区分「需 SDK 0.14 补齐的通用编辑能力」与「宿主侧待补 UI」。

### Task 4（P1）：接入 `venue-three` `x-*` 资产槽与 `extractRoutingLayout`（并评估框选）
- **涉及文件**：
  - `apps/admin-web/src/venue/meeting-sdk-three.ts`、`venue-sdk-three-engine.ts`
  - `apps/h5-web/src/lib/venue-routing.ts`
  - `apps/admin-web/src/seating/SeatingWorkspace.vue`（按需评估）
- **改动要求**：
  1. 在 `venue-sdk-three-engine.ts` / `meeting-sdk-three.ts` 验证 `@itagan/venue-three` 对 `x-*` 实体的 `assets` 注入槽（按 `kind` 自动匹配，保留宿主独有的大屏动态标题 `CanvasTexture` 与三套灯光主题）。
  2. 在 `apps/h5-web/src/lib/venue-routing.ts` 评估并用 `@itagan/venue-engine/routing` 的 `extractRoutingLayout` 精简手工障碍物提取逻辑。
  3. 评估 `createSceneViewer` 的可选框选（`setMarquee` / `onMarqueeSelect`）是否对排座工作台的批量选座有直接收益，并在反馈文档中给出结论。

### Task 5（P1）：更新架构文档并向 `venue-engine` 输出 `0.14` 反馈
- **改动要求**：
  1. 更新 `docs/architecture/SDK接入与迁移指南.md` 与 `docs/architecture/SDK渲染能力差距与边界清单.md` 至 `f67d33e` 基线。
  2. 在 `/Users/agan/Desktop/events/venue-engine/docs/feedback-smart-seating-platform-0.14.md` 写入本轮实测反馈，结构包含：
     - 接入 `f67d33e` 的验证结果与已删除的宿主胶水/旧实现清单；
     - 实际使用中暴露的新 Bug、性能问题或 API 易用性痛点（必须对照最新源码核实，附复现与文件位置）；
     - 仍留在项目里的原有实现中，哪些**已可用 0.13 替代**、哪些**建议由 SDK 0.14+ 提供支持**（严格区分通用底座能力与会务业务逻辑）。

---

## 3. 验收与回归检查清单

- [ ] 前置：将 0.12 阶段未提交改动整理为清晰 commit
- [ ] Task 1：通过 `npm run pack:all` 打包并升级双端三包至 `venue-engine@f67d33e`
- [ ] Task 2：双端桥接层移除 `kind: "boundary"` 伪实体，改用原生 `doc.room` / `doc.features` 并清理全部反向过滤
- [ ] Task 3：`VenuePixiCanvas.vue` 接入 `renderHooks.drawEntity` 与原生空间层，完成旧 2D 编辑画布收敛或输出精准剩余阻塞清单
- [ ] Task 4：接入 `venue-three` `x-*` 资产槽、`extractRoutingLayout`，并完成框选评估
- [ ] Task 5：同步更新 `docs/architecture/` 文档，并落盘 `venue-engine/docs/feedback-smart-seating-platform-0.14.md`
- [ ] 跑通 `apps/admin-web`（`check`、`test`、`build`、`build:pixi`）与 `apps/h5-web`（`check`、`test`、`build`）全量验证

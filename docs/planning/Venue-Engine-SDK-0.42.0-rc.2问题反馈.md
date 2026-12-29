# Venue Engine SDK 0.42.0-rc.2 问题排查与责任边界

> 日期：2026-12-29

## 1. 历史应用问题闭环

| 编号 | 原状态 | 根因定位 | 本轮处置 | 现状态 |
| --- | --- | --- | --- | --- |
| `SS-041-FINAL-001` | 隔离 MySQL 1 项失败 | `VenueDraftIntegrationTest.java:329` 创建默认尺寸 `6.0×2.0` 的 `stage-v1`，随后提交相同的 `6.0×2.0` 调整请求；后端 `VenueDraftService.tablePlan` 正确返回 `422 NO_CHANGE`（无 `width`/`depth` 字段），导致断言取到 `0.0` | 测试改为真实调整至 `7.0×2.4`；重跑 `verify-mysql.sh`：**134 项 / 0 失败 / 2 跳过** | ✅ **已关闭** |
| `SS-041-FINAL-002` | `h5-web/tests/view-mode.mjs` 超时 | `9c94f60` 将 H5 从 Element Plus 迁至 Vant `4.10.2`，测试脚本第 72 行仍使用 `.event-select .el-select__wrapper` | 更新为 `.event-select .van-picker-pill` 与 `.van-action-sheet__item`；重跑通过 | ✅ **已关闭** |
| `VENUE_LIVE_E2E` / `SEATING_RULE_LIVE_E2E` | 未执行 | 需独立常驻并预置业务数据的后端实例 | 本轮未启动常驻演示服务 | ⏸️ **环境前提，待补跑** |

## 2. 应用自身问题（非 SDK 缺陷）

### `SS-042-APP-001`（P0 局域网部署阻断）：应用层 40 处直调 `crypto.randomUUID()`
- **责任边界**：**Smart Seating 应用层**（SDK `0.42.0-rc.2` 内部 `stands-Co1b7ynW.js` 已修复并实测通过）。
- **扫描统计**：`apps/admin-web/src/` 与 `apps/h5-web/src/` 共 **19 个文件、40 处直调**，无统一 UUID 回退工具：
  - `apps/admin-web/src/ServerScene.vue` (1)
  - `apps/admin-web/src/seating/EventTemplateLibrary.vue` (1)
  - `apps/admin-web/src/seating/EventTemplatePreview.vue` (2)
  - `apps/admin-web/src/seating/QuickAssignDialog.vue` (1)
  - `apps/admin-web/src/seating/RosterFieldDialog.vue` (1)
  - `apps/admin-web/src/seating/RulePresetPanel.vue` (1)
  - `apps/admin-web/src/seating/SeatingRightPanel.vue` (1)
  - `apps/admin-web/src/seating/SeatingRulesWorkspace.vue` (1)
  - `apps/admin-web/src/seating/TableBatchDialog.vue` (1)
  - `apps/admin-web/src/seating/TemplateMigration.vue` (1)
  - `apps/admin-web/src/seating/event-template-preview.ts` (1)
  - `apps/admin-web/src/seating/useRuleTrialLifecycle.ts` (1)
  - `apps/admin-web/src/seating/useSeatingWorkspace.ts` (2)
  - `apps/admin-web/src/venue/useVenueDraft.ts` (18)
  - `apps/admin-web/src/venue/useVenueFeatures.ts` (1)
  - `apps/admin-web/src/venue/useVenueReviewVersions.ts` (1)
  - `apps/admin-web/src/venue/useVenueSpatialReview.ts` (1)
  - `apps/admin-web/src/venue/useVenueTemplates.ts` (1)
  - `apps/h5-web/src/App.vue` (3)
- **影响**：非 HTTPS 局域网 HTTP IP（`isSecureContext === false`）下，即使 SDK 已兼容，应用发起新建草稿、发布、创建方案、规则试算等请求仍会抛出 `TypeError: crypto.randomUUID is not a function`。
- **建议修复**：在共享工具或两端 `src/lib/uuid.ts` 封装 `createUuid()`（优先 `crypto.randomUUID()`，回退 `crypto.getRandomValues()`，两者均不可用时抛错，不修改全局 `crypto`），逐文件替换上述 40 处调用。

## 3. SDK `0.42.0-rc.2` 缺陷清单

本轮联调 **未发现** 需要 `0.42.0-rc.3` 修复的 SDK 缺陷。

### 轻微 DX / 文档一致性观察（非阻断）
1. `mountObjectEditor`（`./objects`）已支持 `theme.rowLabelColor`，但尚未暴露顶层 `lod.showRowLabels`；`VenueEditor`（`./editor`）已支持两者但未暴露 `projectRowRail()`。建议在 API 手册明确能力矩阵或在 `0.43` 对齐。
2. `createSceneSync` / `mountThreeVenue`：Three 挂载实例使用 `dispose()` 而 Pixi 使用 `destroy()`，建议在通用同步指南中显式标注两种目标的释放方法名，降低宿主误用成本。

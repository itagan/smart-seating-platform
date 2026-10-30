# Prototype Instructions

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, inspect the repository's selected design references and use an available applicable design skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Preserve the contracts of `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.

## Shared scene and prototype boundaries

Read the root AGENTS.md as well. `scene.ts` derives a scene projection from the seat catalog, `domain.ts` owns atomic business commits, and renderer components render/select stable identities. Preserve these responsibilities; do not add a second writable 3D business store or bidirectional watchers.

The R6 scene uses uncalibrated illustrative units. Do not label them as physical meters or claim collision/accessibility checks without implementing and validating calibration. Mock failure controls, role switches, local releases and solver states remain visibly marked as demonstrations.

Maintain reversible preview/commit/cancel/undo, immutable version input, and 2D/list fallback on 3D failure. Exercise these when changing scene behavior; exercise identity, assignments and locks when changing geometry/topology. Test the actual changed invariant rather than only asserting a helper's own output.

## Browser evidence and checks

For visible changes, start/reuse the local preview and check the affected journey plus relevant regressions. Include failure/conflict/read-only states where changed. Inspect console errors; check a mobile viewport for layout/lookup changes. Keep screenshots and reproducible steps in the existing design state index or delivery note. Do not mark verification passed if browser tools are unavailable.

Before handing off source/dependency/build changes, run `npm run check`, `npm test`, `npm run build`, then `npm run test:sites` (the packaging test needs the build artifacts). `npm test` discovers `tests/*.test.ts`; when adding a test file, confirm it appears in the execution report so it is not silently skipped.

Preserve Sites packaging behavior. Packaging changes are allowed when required by the task, but must retain the documented artifact paths and pass packaging tests. No deployment is implied by building.

## 布局偏好

- 用户确认画布编辑区域优先：会场桌型库、属性区及房间参数区支持收起，辅助说明默认折叠；采用紧凑工具栏，避免说明和表单挤占画布。
- 专注画布模式保留视图切换、确认/取消、冲突提示及未核验状态，可用退出按钮或 Esc 恢复；折叠只改变界面，不清空输入、预览或业务状态。
- 窄屏默认收起房间参数，允许显式展开；视觉顺序与键盘阅读顺序保持一致。

- 排座工作台及规则编排同样遵循主区域优先：辅助面板可独立伸缩；选中人员/目标席位、锁定及规则未保存状态不得随辅助区隐藏。候选操作区不得遮挡比较信息，窄屏优先完整阅读后采纳。

- 用户确认近期唯一开发主线为会场编辑：先打磨日常编排，2D主编辑、3D同步查看；普通拖动/旋转采用临时预览、松手校验提交，一次有效手势一次撤销。删除、数值属性及模板升级保留显式确认；运营扩展与原R11规模专项后移，门禁仍待完成。后续范围以用户新要求为准。

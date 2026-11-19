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

- 2026-11-01 用户确认会场搭建主入口与三栏共用骨架：左侧物品库/场景对象、中央2D/3D、右侧上下文属性，底部状态与操作分开；候选替代快捷条。当前优先桌面/笔记本及浏览器缩放，手机/390px/完整触屏专项暂缓；保留既有响应布局。设备明确不产生席位，排座暂缓为产品范围而非权限不足，既有运营演示独立保留。

- 2026-11-01 用户反馈须更贴近图12—15并提高画布占位：普通模式即占满可用高度，避免重复标题、摘要与工具条叠加；资源入口归入左栏、横向属性标签、紧凑底部操作和折叠帮助。优先增加实际绘图区，不能只依赖专注模式掩盖默认布局拥挤。

- 2026-11-01 用户进一步确认画布布局稳定：选中快捷条放在画布右上角；对象/空间候选与错误使用不占流的浮层，房间/模板确认和场景说明可用Element Plus弹窗。选择、未预览输入、候选和错误出现不改变渲染区域尺寸；不要靠动态底部占位触发画布重排。弹窗保留显式确认/取消、Esc、焦点循环和关闭后返回仍可见的触发入口；确认切换上下文时落回当前视图按钮，关闭不等于提交。

- 会场可见交互修改在build后执行`npm run test:e2e`。Chromium回归独占4173生产预览，不复用5173；测试只走UI/DOM，不读写Vue内部状态。事件模拟与真实硬件/原生缩放证据分开记录；普通模式保留200对象上限。

- 用户确认容量门禁须面向未来万人级超大型会展布场与排座，不能局限200物品；当前先实测200，保留原型输入保护。门禁必须区分物品/席位/人员/分区和真实/模拟证据，未支持profile明确阻断，不旁路上限或外推通过。阈值及矩阵仅维护在docs/planning，真实后端/Solver扩建另按用户范围授权。

- 2026-11-01 用户授权大型会场六轮计划：普通200、显式实验模式分级扩容，复用同一模型/命令/校验；原生GPU实机资格优先，软件失败保留。实验只在独立空场会话进入，不截断大场退出；布场性能通过不代表真实排座或生产上线。

- 2026-11-02 用户确认会场体验四轮：打磨现有操作、清晰轻量专业编辑器；2D默认自动标签/实际屏幕包围盒避让、普通最小11 CSS px，名称/席号/网格为会话显示偏好；细小轮廓最小8 CSS px命中且不填实U型空心。3D共享低模和轻量漫反射，不增加实时阴影/HDR/后处理。测量/参考吸附/重做/自定义资产/写实与排座新增后置，普通200及既有实验保留，显示不写业务修订。

- 2026-11-02 用户确认下一阶段：补齐键盘微调和七类显隐。2D方向键0.1米/Shift起步1米，同方向按住预览、松键一次提交/撤销；焦点离开/失焦/隐藏/窗口/视图变化取消，不在输入框或可见弹窗触发。分类隐藏保留选择与检查事实，编辑前显式显示并定位，候选期间禁用分类显隐；性能慢项未解时保留FAIL，不换口径。

- 2026-11-13 用户指出正式版整体布局偏离原型。正式工作台须按同视口整页对照验收，不能用单项功能通过替代视觉验收；现行对齐方案为顶部集中工具/确认统计、左侧资源与已放置清单、右侧上下文属性、全宽底部状态。收起、选择、输入及候选必须保留画布稳定性，详见设计状态索引V6g及产品规格43.10的正式工作台说明。

- 2026-11-17 用户再次反馈整体布局与原型差异较大。后续优先复核默认进入编辑器时的左栏内容、资源导航层级、工具顺序/图标/密度和整页视觉权重；画布面积接近或功能测试通过，不能据此认定整页视觉已对齐。以现行原型同视口、同业务状态截图为参照，空场、单选、候选及3D分别检查；正式服务额外入口须有明确归属，避免平铺挤占日常布场入口。

## 样式开发约定

- 已接入Less与Tailwind CSS。通用布局可用模板中的`tw:flex tw:items-center tw:gap-2`等完整静态类名；复杂组件样式可用`<style scoped lang="less">`。不为迁移样式批量改既有界面。
- Tailwind入口为`src/atomic.css`，独立CSS编译，使用`tw:`前缀且不开Preflight；不要在Less里导入Tailwind、使用其指令或混用`@apply`。颜色等共享值沿用现有CSS变量，Element Plus内部样式按组件边界覆盖。
- 动态原子类用完整字符串映射，避免拼接类名导致扫描遗漏。两套工具各司其职，同一规则不重复维护；已验证的界面尺寸、候选与焦点行为仍须回归。

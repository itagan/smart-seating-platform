# 开发变更记录

## 未发布

### 2027-01-02 · ApiTransport 传输层适配器重构（`feat/static-demo-full-flow`）

- **移除全局 `window.fetch` monkey-patch**（[api-transport.ts](apps/shared/api-transport.ts)、[static-showcase-mock.ts](apps/shared/static-showcase-mock.ts)）：
  - 新增 `apps/shared/api-transport.ts`（`ApiTransport`、`registerApiTransport`、`resetApiTransport`、`getApiTransport`），生产模式默认直连 `globalThis.fetch`。
  - 新增纯工厂 `createStaticShowcaseTransport({ storage, baseOrigin, fallback })`，不再覆盖全局 `window.fetch`；`installStaticShowcaseFetchMock` 改为通过 `registerApiTransport` 注入该适配器并挂载可折叠演示角标。
- **全量 API 客户端接入可注入 `transport`**（[venue-draft-api.ts](apps/admin-web/src/venue/venue-draft-api.ts)、[seating-api.ts](apps/admin-web/src/seating/seating-api.ts)、[server-scene-api.ts](apps/admin-web/src/server-scene-api.ts)、[seating-api.ts](apps/h5-web/src/lib/seating-api.ts)）：四个 API 客户端统一默认使用 `getApiTransport()` 并支持显式传入测试传输器。
- **验证与构建隔离**：[static-showcase-mock.test.ts](apps/admin-web/tests/static-showcase-mock.test.ts) 新增纯 Node 适配器集成测试（直连真实 `venueDraftApi` 与 `seatingApi` 跑通空白活动创建、布局生成、桌型预览、导入、求解、落座、发布与默认活动隔离）。`admin-web` 与 `h5-web` 均确认 `build:pages` 包含 `static-showcase-mock` 分块、普通生产 `build` **不含** Mock 分块。

### 2027-01-02 · 静态展示模式全流程闭环：多活动隔离、布局生成、桌型重配、评审快照与本地求解（`feat/static-demo-full-flow`）

- **纯函数辅助模块**（[static-showcase-mock-helpers.ts](apps/shared/static-showcase-mock-helpers.ts)）：
  - 新增 `buildTableSlots`（圆桌/长桌/课桌/VIP 沙发参数化槽位与编号）、`buildMeetingProposals`（COMPACT/BALANCED/SPACIOUS 三档布局提案，支持分区混排复用既有主舞台/大屏）、`DEMO_SHOWCASE_CASES` / `buildShowcaseDocument`（峰会主厅、颁奖晚宴、高管闭门会 3 套内置案例）与 `runDemoSolver`（尊重固定席、锁定/禁用席、VIP 优先与数量上限的本地轻量求解）。
- **多活动状态隔离与接口补全**（[static-showcase-mock.ts](apps/shared/static-showcase-mock.ts)）：
  - 引入 `extraEvents` 按 `eventId` 隔离每个空白活动/模板活动的状态，修复此前所有写接口及 `saveStore` 误改/覆盖默认演示峰会数据的问题。
  - 补齐 `scene-drafts` 新建、`table-preview` / `ConfigureTable`（保留既有 `seatId`）、`meeting-options` / `GenerateMeetingLayout`、`RestoreDraftHistory`、`review-versions`（列表/详情/新建）、`showcase-cases` / `showcase-drafts`、`solver-tasks`（新建/查询）、`rule-presets`、`person-fields`、`venue-templates` / `PlaceTableTemplate`、`event-templates` / `first-event` 与 `ReplaySeatBatch`。
- **自动化与浏览器实测**：
  - 新增 [static-showcase-mock.test.ts](apps/admin-web/tests/static-showcase-mock.test.ts)；`docs/scripts/check_docs.py`（46 文件）、`admin-web`（`check`、66/66 文件 / 345/345 单测、`build:pages`、`build`、4/4 `test:sites`）与 `h5-web`（`check`、8/8 文件 / 30/30 单测、`build:pages`、`build`）全部通过。
  - 在真实 headless Chromium 中直连静态构建产物 `dist/client`（零后端）跑通「首场权限 → 案例列表 → 新建空白活动 → 宴会布局生成 → 桌型重配预览与提交 → 评审快照 → 批量导入名单 → 本地求解 → 批量落座 → 发布 → 查座」全链路，零控制台/页面错误，默认峰会数据未被污染。

### 2027-01-02 · 第二轮产品优化重构：空白快速开建、分区混排生成、智能编号与多选镜像、画布染色镜、局部重排与可视化交付包（`feat/round1-p0-ops-overhaul`）

- **空白快速开建与分区混排生成**（[BlankEventController.java](services/api/src/main/java/com/seating/venue/seating/BlankEventController.java)、[EventTemplateCreation.java](services/api/src/main/java/com/seating/venue/seating/EventTemplateCreation.java)、[VenueMeetingLayout.java](services/api/src/main/java/com/seating/venue/model/VenueMeetingLayout.java)、[EventTemplateFinder.vue](apps/admin-web/src/seating/EventTemplateFinder.vue)）：
  - 新增 `POST /api/v2/events/blank`，支持不依赖来源活动与预置名单直接创建空白会场（含 3 档快捷尺寸，不受当前活动未保存规则阻断）；`viewer`/无权限账号返回 403。
  - `VenueMeetingLayout` 指定目标分区时不再被分区外既有桌椅阻断，自动复用分区外主舞台/大屏避免重复生成，支持「前排剧院 + 后区圆桌」混排布局。
- **批量效率与改图影响透视**（[VenueBatchLayout.java](services/api/src/main/java/com/seating/venue/model/VenueBatchLayout.java)、[VenueBatchForm.vue](apps/admin-web/src/venue/VenueBatchForm.vue)、[venue-arrange-helpers.ts](apps/admin-web/src/venue/venue-arrange-helpers.ts)、[useVenueArrangeActions.ts](apps/admin-web/src/venue/useVenueArrangeActions.ts)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：
  - 批量连续编号新增 `numberingOrder`（`左→右` / `蛇形 S` / `中→两边礼宾序`），保持既有请求摘要兼容。
  - 沿中轴镜像复制支持多选整体对称镜像；在「1. 会场搭建」选中桌台时透视展示排座方案中对应的已排/锁定人数预警。
- **排座染色镜、直换免确认与分区局部重排**（[seating-lens.ts](apps/admin-web/src/seating/seating-lens.ts)、[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[rule-candidate.ts](apps/admin-web/src/seating/rule-candidate.ts)、[useRuleTrialLifecycle.ts](apps/admin-web/src/seating/useRuleTrialLifecycle.ts)、[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)）：
  - 新增 `染色：状态 | 部门 | VIP` 视图切换及部门色板图例；放大（`>=150%`）下动态标签上限由 `36` 提升至 `120`。
  - 新增「直换免确认」开关（仅在无硬阻断且无软提醒时直接换座并支持 `Ctrl/Cmd+Z` 撤销）。
  - 保留「清空未锁定重排」复选框兼容既有 E2E，并新增分区级局部规则试排下拉（`重排：指定分区`），采纳前校验被清空原入座人员均已重新安置。
- **可视化排座总图与会务交付导出**（[seating-map-export.ts](apps/admin-web/src/seating/seating-map-export.ts)、[seating-export.ts](apps/admin-web/src/seating/seating-export.ts)、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)）：
  - 新增带标题栏、分区轮廓（兼容凹多边形）、桌组占用率与嘉宾姓名的矢量 SVG 与 2× 高清 PNG 排座总图导出。
  - 名单 CSV 补齐「所属分区」与全部自定义字段并按桌席排序；新增签到表 CSV、历史发布快照导出及差异清单交接单 CSV。
- **静态演示适配器同步**（[static-showcase-mock.ts](apps/shared/static-showcase-mock.ts)）：补齐 `POST /api/v2/events/blank`（支持新建空白活动并切换）、`BatchObjects`（`COPY`/`MOVE`/`NUMBERING`/`LOCK`/`UNLOCK`/`DELETE`）与 `/batch-preview`。

### 2027-01-02 · 第一轮产品优化重构：数据防丢、名单 CRUD 与原子批量导入、整桌互换、发布回滚与现场临增入座（`feat/round1-p0-ops-overhaul`）

- **后端服务与契约修复**（[VenueTableLayout.java](services/api/src/main/java/com/seating/venue/model/VenueTableLayout.java)、[SeatingController.java](services/api/src/main/java/com/seating/venue/seating/SeatingController.java)、[SeatingService.java](services/api/src/main/java/com/seating/venue/seating/SeatingService.java)、[SeatingRepository.java](services/api/src/main/java/com/seating/venue/seating/SeatingRepository.java)、[SeatingContracts.java](services/api/src/main/java/com/seating/venue/seating/SeatingContracts.java)、[SeatingJson.java](services/api/src/main/java/com/seating/venue/seating/SeatingJson.java)）：
  - 修复 `round-large-v1`（12 座大宴会圆桌）因槽位上限写死 `10` 导致无法重配参数的缺陷（按圆桌 `24`、非圆桌 `12` 对齐 regex 上限）。
  - 修复 `carryOverValidAssignments` 同步会场时优先读取旧发布快照而非当前工作方案的静默回滚风险：支持显式 `sourcePlanId`，缺省按「最新已排工作方案 > 当前生效发布」延续分配。
  - 新增名单管理与版本回滚接口：`PATCH /people/{personId}`（支持资料与参会状态修改，缺席/取消时拒绝锁定席位并自动释放未锁定席位）、`DELETE /people/{personId}`（锁定席位与规则引用保护）、`POST /people/batch`（单事务原子批量导入，支持 `skip` 与按工号 `upsert`）、`POST /releases/{releaseId}/activate`（仅切换生效指针，保持历史快照不可变）。
  - 兼容 `UpdatePersonRequest` / `BatchPeopleRequest` 省略可选 `customFields` 字段。
- **静态演示适配器同步**（[static-showcase-mock.ts](apps/shared/static-showcase-mock.ts)）：补齐 `PATCH/DELETE /people/:personId`、`POST /people/batch`、`POST /releases/:releaseId/activate` 与 `POST /plans?carryOverAssignments=true` 语义。
- **PC 管理端**（[venue-inventory.ts](apps/admin-web/src/venue/venue-inventory.ts)、[VenueH5PublishDialog.vue](apps/admin-web/src/venue/VenueH5PublishDialog.vue)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、[roster-csv.ts](apps/admin-web/src/seating/roster-csv.ts)、[seating-table-transfer.ts](apps/admin-web/src/seating/seating-table-transfer.ts)、[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)、[QuickAssignDialog.vue](apps/admin-web/src/seating/QuickAssignDialog.vue)、[SeatingTableCardsDialog.vue](apps/admin-web/src/seating/SeatingTableCardsDialog.vue)）：
  - 将 `VIP_SOFA` 纳入桌组统计；会场页直发 H5 弹窗在已有排座/发布时展示推荐前往「3. 排座与发布」预检的醒目引导并透传 `sourcePlanId`。
  - 新增 RFC-4180 兼容的 `roster-csv.ts` 解析器（保留空列、引号内逗号、自动识别 `姓名/工号` 表头列序及已登记自定义字段），并将 Tab 3 批量导入升级为单次原子请求（支持跳过/增量更新）；在人员列表行内补齐编辑与删除弹窗。
  - 新增「整桌互换」与历史发布版「回滚为此版」确认弹窗；2D 画布统一复用 `isVip` 判定支持 `VVIP`/`SVIP`/`VIP1` 金环，并支持部门筛选/搜索词联动批量高亮对应已排席位；同步会场时显式展示因删桌转待重排人员名单及切换草稿提醒；全局快捷补排上限由 `50` 提升至 `200`；移除桌签打印 2 秒强清样式定时器改为监听 `afterprint` 与 `print` 媒体查询。
- **H5 移动端**（[seating-projection.ts](apps/h5-web/src/lib/seating-projection.ts)、[seating-api.ts](apps/h5-web/src/lib/seating-api.ts)、[seating.ts](apps/h5-web/src/types/seating.ts)、[H5SeatSheet.vue](apps/h5-web/src/components/H5SeatSheet.vue)、[H5BindDraftDialog.vue](apps/h5-web/src/components/H5BindDraftDialog.vue)、[App.vue](apps/h5-web/src/App.vue)）：
  - 修复 H5 锁判定覆盖 `seatState.locked=false` 的优先级缺陷；修复 `bindDraft` 漏传 `carryOverAssignments=true` 与 `sourcePlanId`。
  - 整桌锁/解改为单次原子 `AdjustTableSeats` 命令；空席指派面板新增「现场临增嘉宾并入座」快捷表单；发布弹窗补齐相对当前生效版的新增/换座/移出差异摘要。

### 2027-01-02 · Venue Engine SDK 0.50.0 正式版升级与 REQ-021 接入（`feat/upgrade-sdk-0.50.0`）

- **依赖升级与锁定**：`apps/admin-web`（`@itagan/venue-engine`、`@itagan/venue-seating`、`@itagan/venue-three`）与 `apps/h5-web`（`@itagan/venue-engine`、`@itagan/venue-three`）精确升级并锁定至 npm 官方正式版 `0.50.0`；锁文件已更新，核对 `pixi.js@8.22.0`、`three@0.186.1`、`vue@3.5.44` 零重复版本、零 `file:` 本地引用、零私有 `dist/` 导入。
- **修复 3D 复合桌型中空轮廓丢失**（[meeting-sdk-bridge.ts](apps/admin-web/src/venue/meeting-sdk-bridge.ts)）：`projectViewGeometry` 为 `U 型`、`课桌式`、`贵宾沙发` 补齐 `appearance.parts`（复用 `meetingTableParts`），避免 `SdkThreeEngine` 3D 视图以实心包围盒填充 U 型桌中央空隙，保持与 2D 及 H5 几何一致。
- **REQ-021 Three.js 参考区接入与 H5 `showZones` 修复**（[venue-sdk-viewer.ts](apps/h5-web/src/lib/venue-sdk-viewer.ts)、[H5Canvas3D.vue](apps/h5-web/src/components/H5Canvas3D.vue)）：接通 `@itagan/venue-three@0.50.0` 对 `doc.features` 闭合多边形与矩形参考区的原生三维渲染；为 `buildH5VenueDocument` 增加 `showZones` 过滤并在 `H5Canvas3D.vue` 中监听该属性，修复切换分区显隐在 3D 下不生效的问题。同步更新 3D 注释至 `0.50.0`。
- **自动化验证**：`docs/scripts/check_docs.py`（43 个 Markdown 通过）；`apps/admin-web`（`check`、62/62 文件 / 331/331 单测、`build`、4/4 `test:sites`）与 `apps/h5-web`（`check`、8/8 文件 / 29/29 单测、`build`）全部通过。新增 [meeting-sdk-three.test.ts](apps/admin-web/tests/meeting-sdk-three.test.ts)（REQ-021 闭合凹多边形、`fillAlpha: 0`、虚线、非拾取、`showLabel` 锚点、`dispose()` 及复合桌 `parts`）与 [venue-sdk-viewer.test.ts](apps/h5-web/tests/venue-sdk-viewer.test.ts)（`showZones: false` 过滤）单测。
- **已知限制与待补验**：`@itagan/venue-three@0.50.0` 的 `mountThreeVenue()` 尚未透传 `createThreeVenue().labels()` 与 `switchFloor()`，已登记 `REQ-037`；本轮未执行真实 Java/MySQL 后端并发、真机 WebView 与全链路浏览器 E2E 回归（已合入 `main@1c5fb9e`）。

### 2027-01-02 · 智能排座平台双端 UI 与交互流程全面检查与优化（`feat/ui-ux-comprehensive-polish`）

- **静态演示适配器与浮标体验**（[static-showcase-mock.ts](apps/shared/static-showcase-mock.ts)）：修复 H5 搜索返回契约（对齐 `SeatLookupReply`，解决 `TypeError` 崩溃并支持同名消歧）；修复 `SetSeatLock` 解锁未同步 `assignment.locked` 导致预锁席位无法解锁；预留 3 位未排人员与一对同名「张伟」；补齐规则集 GET/PUT/validate、临时加人、绑定草稿、空间检查报告、命令回执与批量排座命令 Mock 路由；演示角标改为默认折叠的紧凑胶囊并避开 PC 状态栏/右栏与 H5 顶栏/底栏/SeatSheet。
- **PC 会场搭建工作台**（[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、[VenueH5PublishDialog.vue](apps/admin-web/src/venue/VenueH5PublishDialog.vue)、[useVenueSpatialPanel.ts](apps/admin-web/src/venue/useVenueSpatialPanel.ts)、[useVenuePanels.ts](apps/admin-web/src/venue/useVenuePanels.ts) 等）：修复空间检查顶栏徽标误报「基础无碰撞」（如实区分 `FAIL` / `UNKNOWN` / `受限检查`）；修复空间问题定位失效；将 `lockedDragNotice` 与错误条移入画布内绝对浮层避免触发重排；守卫顶栏导航切换防静默丢失未保存编辑；修复 H5 发布弹窗横向溢出、文案矛盾与关闭保护；区分静态演示与本地联调徽标；修复 `1440/1280/1100px` 顶栏与 `规则编排 →` 溢出、窄屏侧栏互斥与笔记本 Sticky 标题裁切；补齐 2D 缩放控制与 `fitCandidate` 真实包围盒聚焦；优化 3D 大屏文字防裁切、房间单列尺寸输入、历史菜单外部点击关闭、批量模式快捷切换、多选快捷条收纳、案例弹窗加载/重试态与弹窗回焦辅助。
- **PC 排座工作台**（[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)、[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue) 等）：移除父级覆盖右栏滚动的死 CSS 规则，确保笔记本高度下发布按钮与版本列表可达；新增左右栏独立收起与单行上下文摘要条；解耦 `draftOutdated` 提示并保留快速排座合并反馈；补齐冲突高亮透传、VIP/锁定/不可用清晰标识、拖拽换座防平移与拒绝提示、批量 CSV 导入单次刷新与逐行错误展示、整桌迁移确认预览、桌签打印 `@media print` 样式及全局 `.seating-solid-dialog`。
- **PC 规则编排与向导弹窗**（[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)、[RuleSelectorEditor.vue](apps/admin-web/src/seating/RuleSelectorEditor.vue)、[RuleTrialReview.vue](apps/admin-web/src/seating/RuleTrialReview.vue) 等）：试排预览期间保护画布点击不误改规则，新增显式「画布点选绑定」开关；修复冲突定位不移动画布视角、条件行横向挤压、`RuleTrialReview` 重复分页按钮与试排期间 `SeatLookup` 滞后；提升「必须」「提醒」徽标对比度，补齐图例灰色「不可用」态，增加单条规则删除 6 秒撤销与左右栏折叠；优化预设/模板/迁移/字段/首场弹窗的 `Esc` 安全性与禁用原因提示。
- **H5 移动端查座与轻量调座**（[App.vue](apps/h5-web/src/App.vue)、[H5LoginGate.vue](apps/h5-web/src/components/H5LoginGate.vue)、[H5SeatSheet.vue](apps/h5-web/src/components/H5SeatSheet.vue)、[H5SdkCanvas2D.vue](apps/h5-web/src/components/H5SdkCanvas2D.vue)、[H5Canvas3D.vue](apps/h5-web/src/components/H5Canvas3D.vue) 等）：修复入口查座词被清空、活动选择器写死演示项、未选座时全局错误不可见、Vant `teleport` 弹窗穿底与暗黑对比度缺陷（同步 `van-theme-dark` 至根节点并加固背景与 `78dvh` 高度上限）；通过几何签名比对保留工作人员改座后的 2D 缩放视野；修复 3D `stageView` 真实席位视角、分区背景切换、`safe-area-inset-*`、`.fc-bar` 紧凑对齐与撤销独立浮层；新增「设为我的座位」与离线导览卡文本折行及长按保存预览弹窗；统一跨端术语与状态标签语义，移除残留无效 `.el-*` 样式。
- **实测验证**：`apps/admin-web`（`check`、62/329 单测、`build`、4/4 `test:sites`、`build:pages`）与 `apps/h5-web`（`check`、8/28 单测、`build`、`build:pages`）全部通过；真实 Chromium 复验 PC（`1440×900` & `1100×800`）与 H5（`390×844` 浅色/深色），零控制台或未捕获异常。未覆盖项：真实 Java/MySQL 后端并发、真机 iOS/Android 微信 WebView 实机回归。

### Venue Engine SDK 0.47.0 正式版升级与适配

- `apps/admin-web`（`@itagan/venue-engine`、`@itagan/venue-seating`、`@itagan/venue-three`）与 `apps/h5-web`（`@itagan/venue-engine`、`@itagan/venue-three`）精确升级至 npm 官方正式版 `0.47.0`，无重复 PixiJS/Three.js 与临时引用。
- `H5SdkCanvas2D.vue` 在 `light`/`dark` 主题合并 `showTableLabels: false`，消除自绘桌名胶囊与 SDK 原生桌名重叠，并移除 `zoom >= 150` 时的胶囊隐藏条件；其他未自绘桌名场景保持默认。
- `H5Canvas3D.vue` 接入 `theme.seat.disabled.color` 与逐席 `SeatVisualState.alpha`（筛选未匹配席位 `alpha: 0.22`，清空恢复 `alpha: 1`）。
- 验证：`admin-web`（`check`、62/328 单测、`build`、4/4 `test:sites`）与 `h5-web`（`check`、7/21 单测、`build`、3/3 `test:mobile`、`sdk-canvas.mjs`）全部通过；报告见根目录 `.sdk-local/0.47.0/acceptance/smart-seating/report.md`。

### 0.30.0-rc.1 本地候选适配

- 管理端 2D 与 3D 复用几何投影逻辑，分开处理选择、锁定和覆盖。试排输入变化后丢弃迟到结果。试排回归改用当前的变更明细弹窗。
- H5 与管理端共享设备定义，楼层参与路由失效。两端安装依赖前需在同级 venue-engine 运行 `npm run pack:all -- --out ../.sdk-local/0.30.0-rc.1`。


### 画布稳定性及移动端加载
- 修复切图期间查座请求早于画布就绪导致定位丢失的问题。当前文档只保留最后一次座位或区域定位，切图清空旧请求，挂载后同步最新外观。运行 node tests/sdk-canvas.mjs 核对连续切图后点击中心能选中目标座位。
- 管理端与 H5 使用本地临时包 0.11.0-audit.gcb099bbc7a。编辑器按需重绘，恢复 WebGL 后重绘当前会场。验证页在画布横向 50%、纵向 75% 的条件下核对取点位置。
- 管理端模拟会话测试通过 Vue effectScope 注册与清理监听器及自动保存，避免测试结束后旧会话继续响应。
- 移动端登录和深链接进入活动时只加载一次发布列表与当前快照。切换至立体视图时才请求三维模块，下载中切回二维保留原视图，加载失败时显示提示。H5 执行 npm run build 后用 node tests/view-mode.mjs 验证构建产物，测试使用拦截请求的合成会场。

### 编辑工具和画布缓存预算
- 管理端和 H5 使用本地临时包 0.11.0-audit.g6107732183。管理端 PixiJS 适配器在绘制模式或吸附配置变化时同步工具并取消旧预览，概览和行纹理上限分别为 16 和 12 MiB。
- 仅在 SDK 验证页新增取点工具。运行 npm run sdk:check，验证按 Esc 取消、松手读取楼层米制坐标、返回选择工具且草稿修订不变。运行 npm run build:pixi 检查可选的生产适配器。
- H5 限制单个画布的概览、座位行与静态图章缓存，默认分别为 4、12、2 MiB，仍受 SDK 渲染模式限制。运行 node tests/sdk-canvas.mjs 验证默认值、场景与实例配置覆盖顺序、点选和连续切图。

### 2D 世界图层与大场景更新
- 管理端和 H5 使用本地临时包 0.11.0-audit.gefbd600bfe。H5 的 showRoutes 和 showSeatHints 分别控制引导路线和座位提示，默认显示，隐藏期间保留个人、换座、桌名和入口标记。只提交变更的提示颜色和移除项，选中席位未改变时不再重复选择。
- H5 运行 `node tests/sdk-canvas.mjs` 比较图层切换前后的画面，复核画布身份、点选和切图。管理端 `npm run sdk:check` 验证双画布移动、撤销和万人会场的拖动预览。

### 编辑交互和渲染调度
- 管理端和 H5 使用本地临时包 0.11.0-audit.gcc716fe6b0。SVG 与 PixiJS 在拖动开始后按 Shift 约束主轴，吸附不改变另一轴。拖动或微调时撤销只取消本次预览。SVG 仍在松键时复核草稿、权限、锁定及房间边界。
- 切换三维预设和恢复镜头时清空轨道惯性，避免定位后漂移及键盘焦点消失。管理端运行 `npm run sdk:check` 验证双画布操作，运行 `node sdk-validation/three-markers.mjs` 检查连续五帧相机位置。

### 统一画布输入
- 管理端和 H5 接入本地临时包 0.11.0-audit.gc49819e4cd。三维画布由 SDK 处理手势和射线命中，保留业务对象映射与相机控制，停用选择或切场时清除焦点。
- H5 支持长按座位或个人标记定位，抬手不选座。两端画布可用方向键定位，Enter 确认，Escape 清除焦点。分别在应用目录执行 `node sdk-validation/three-markers.mjs` 和 `node tests/sdk-canvas.mjs` 验证。

### 标记增量更新与统一命中
- 管理端与 H5 使用同一批本地包 0.11.0-audit.g87eb9bb5db，选择变化时只提交新增、修改和删除的标记。H5 点选个人标记或直接点座只触发一次选座。
- 管理端 SDK 三维模式先查交互标记，再按需投射射线。选中桌位提示关联业务对象，禁用选择、拖动和取消均不派发点击。用 `node sdk-validation/three-markers.mjs` 与 H5 的 `node tests/sdk-canvas.mjs` 验证合成场景。

### 会场三维选中提示
- 管理端 SDK 模式用稳定实体 ID 将选中对象投影为屏幕提示，保留底层拾取和相机操作。切换实体集时保留房间外壳，释放视图时移除提示节点。
- 管理端和 H5 对齐本地包 0.11.0-audit.g7c8ae695bc。管理端运行 `node sdk-validation/three-markers.mjs` 验证合成圆桌的选中、定位、清空与销毁，截图在 test-results/sdk-three-markers.png。

### 会务查座标记与场景预设
- H5 平面图使用 meeting 预设，按个人、换座来源、入口、当前桌的优先级布局。可点击“我”回到个人座位，重复桌名隐藏，明暗主题切换沿用原画布。座位圈保留分块更新。
- 本地临时包 0.11.0-audit.gcbaa070fd9 与演出端共用。合成数据验证三种锚点、同席避让、点选、主题切换、清空和连续切图，不改变真实人员分配。

### 会场 SDK 本地联调
- 管理端与 H5 使用同一修订的本地引擎。管理端直接从 src 引用三维和空间错误适配器，按席位投影复用检索索引。H5 增量更新个人与换座标记，切换会场时丢弃过期画布，入口引导限定当前楼层。
- 在 apps/admin-web 运行 npm run sdk:check，在 apps/h5-web 运行 node tests/sdk-canvas.mjs。后者复用管理端的 Playwright 和合成数据。仅供本地联调，临时依赖需同级 .sdk-local 目录。

### 2026-12-18 · 共享画布制图工具
- [正式工作台](apps/admin-web/README.md#正式工作台可选二维渲染器)的可选 PixiJS 画布支持要素放置、贴墙移动、拖框回填、两点测量、米制标尺、键盘微调、智能参考线和标签避让。保留默认 SVG、原有权限和命令协议。升级时重新执行 `npm run build:pixi` 以安装配套 SDK。

### 2026-12-18 · 正式工作台接入可选 PixiJS 编辑器
- [正式工作台](apps/admin-web/README.md#正式工作台可选二维渲染器)新增构建开关，默认保留 SVG。开启后可在已保存的可编辑草稿内切换，沿用原草稿、命令、权限和历史。空间编辑、候选复核及渲染器故障交回 SVG。
- 在隔离 Java/MySQL 上验证单件变换、原子批量移动和旋转、跨画布撤销重做、历史检查点及重开，覆盖双窗口修订冲突、查回和幂等重试。修正历史快照复制测试对随机数字尾号的预期，后端业务逻辑和接口保持不变。

### 2026-12-18 · 共享二维编辑与万人场验证
- [独立验证页](apps/admin-web/README.md#双渲染器编辑验证)增加原 SVG 与 SDK 画布切换，支持拖动、旋转、框选、多选、吸附。复用 useVenueDraft 的提交与历史命令，支持 MOVE 的旋转增量。默认正式工作台保持原渲染器。
- 合成 1,000 桌、10,000 席，Chromium SwiftShader 1440 × 900 下三轮独立浏览器检查，编辑器就绪后两次动画回调耗时从导航起计 356–358 ms，拖动期间回调 54.8–55.3 次/秒，预览 CPU 提交 P95 为 0.4–0.5 ms。仅覆盖共享画布和本地模拟回执，未覆盖物理 GPU、真实 Java/MySQL 或长时压力门禁。

### 2026-12-18 · 会务座位 SDK 接入验证
- 增加[独立双画布验证入口](apps/admin-web/README.md#会务-sdk-独立验证)。复用正式 SVG 组件与会务状态投影，对照本地打包的共享二维 Viewer。Chromium 下核对合成场景 47 席，覆盖六种桌椅双向点选、四态与缺失引用恢复。正式路由和依赖保持独立，尚无真实后端联调。

### 2026-12-16 · 登录后未选活动时的空状态指引与快捷入口
- **未选活动空状态指引**（[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：登录后尚未选定活动时，无论停留在「1. 会场搭建」画布还是切换至「2. 规则编排」「3. 排座与发布」，均展示居中的引导卡片与前 4 个可访问活动的快捷进入按钮（以及返回会场搭建按钮），避免页面出现纯白空白。

### 2026-12-16 · 万人场请求超时阈值调整与方案并行预加载
- **大场景请求超时与并发加载优化**（[seating-api.ts](apps/admin-web/src/seating/seating-api.ts)、[venue-draft-api.ts](apps/admin-web/src/venue/venue-draft-api.ts)、[useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts)）：将前端排座与会场请求默认超时由 `10s` 提升至 `30s`，消除 10,000 席大型草稿首次加载或创建方案时的偶发请求中止；并在 `refreshOverview` 已知目标或当前方案时并行预拉取 `client.plan()`，减少切入等待耗时。

### 2026-12-16 · 对齐服务端独立求解器与前端试排软偏好未满足计数
- **独立求解器软偏好评分与 `relaxed` 回传**（[SeatingSolverEngine.java](services/api/src/main/java/com/seating/venue/seating/SeatingSolverEngine.java)、[SeatingSolverUnitTest.java](services/api/src/test/java/com/seating/venue/seating/SeatingSolverUnitTest.java)）：修复独立求解引擎原先未评分 `softRules` 且固定返回空 `relaxed` 列表导致与前端试排「偏好未满足数」不一致的问题；落座阶段按权重最小化偏好惩罚，输出阶段按与前端 `missed()` 一致的口径计算并回传 `relaxed`。

### 2026-12-16 · 简化内置场景活动权限选择与模板新建引导
- **内置场景默认可编辑活动**（[BuiltinEventPanel.vue](apps/admin-web/src/seating/BuiltinEventPanel.vue)、[EventTemplateFinder.vue](apps/admin-web/src/seating/EventTemplateFinder.vue)）：进入「内置场景 · 新建活动」时自动默认选中当前可编辑活动（或首个具备编辑权限的活动），并在下拉选项中优先过滤可编辑活动，减少新手因未选「创建权限所在活动」而受阻；同时在模板弹窗内明确区分「从内置场景开始（推荐新手）」与「用我的模板新建活动」。

### 2026-12-16 · 复制与阵列桌台名及席号自动顺延规范
- **桌名后缀与席号自动顺延**（[VenueBatchLayout.java](services/api/src/main/java/com/seating/venue/model/VenueBatchLayout.java)、[VenueBatchLayoutTest.java](services/api/src/test/java/com/seating/venue/model/VenueBatchLayoutTest.java)）：复制、矩形阵列与扇形阵列生成新桌台时，自动顺延桌名序号后缀（如 `圆桌01 → 圆桌02 / 圆桌03`）并按每桌席数连续顺延席位编号与 `numbering.start`（如 `B01..B10 → B11..B20`），避免多桌重名与席号撞车。

### 2026-12-16 · 解除局部预览与编辑态的顶部导航锁死
- **顶部导航与退出解锁**（[useVenueDraft.ts](apps/admin-web/src/venue/useVenueDraft.ts)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：在「候选待确认」「新增空间要素」或局部属性编辑期间，仅在真实网络写入中或待查回状态锁定顶部切换，允许直接点击「2. 规则编排」「3. 排座与发布」、切换活动或点击「退出」，切换时自动放弃未确认的局部预览与草稿输入。

### 2026-12-16 · 发布前风险弹窗二次确认
- **发布前弹窗二次确认**（[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)）：同方案发布时若存在未排人员、尚未执行最新服务端校验或存在软偏好/提醒项，点击「发布不可变排座版本」改为弹出确认框汇总未排人数、校验状态与提醒摘要，用户确认「确认仍然发布」后再写入正式版本；同步更新受影响的 E2E 发布确认步骤。

### 2026-12-16 · 2D 细窄设备标签与 H5 3D 窄屏标签防重叠优化
- **2D 细框设备与高倍放大席位标签优化**（`VenueCanvasLabels.vue`）：当屏幕等无席位设备在当前缩放下纵深小于标签高度时，将名称标签自动下移至设备外缘避免溢出细框；同时按椅圈半径动态放大 `captionPosition` 间距，减少高倍放大下姓名与选中外圈/席号的挤压。
- **H5 3D 屏幕投影标签碰撞避让**（[H5Canvas3D.vue](apps/h5-web/src/components/H5Canvas3D.vue)）：在 `updateScreenLabels` 中按 `我的座位 > 舞台/大屏 > 入口/选中分区/选中桌 > 普通分区/桌` 优先级执行 2D 屏幕包围盒避让，消除 `390×844` 窄屏与 `🎭视角` 下大屏/舞台与看台标签重叠。

### 2026-12-16 · 修复历史草稿 `draft-h5-demo` 加载返回 422 的兼容性问题
- **历史空间要素 `locked` 字段兼容**（[VenueSceneCodec.java](services/api/src/main/java/com/seating/venue/model/VenueSceneCodec.java)、[VenueSceneDocumentTest.java](services/api/src/test/java/com/seating/venue/model/VenueSceneDocumentTest.java)）：定位并修复 `viewer`/`editor` 在 `1. 会场搭建` 打开 `draft-h5-demo` 等含历史布尔型 `features[*].locked` 字段的已保存草稿时，因严格反序列化抛出 `JsonProcessingException` 进而被映射为 HTTP `422 INVALID_JSON` 的问题；仅在 `locked` 为布尔值时做向后兼容剥离，非布尔值及其他未知字段仍严格拒绝。

### 2026-12-16 · 多选桌台一键划定空间分区
- **以所选划定分区**（[venue-batch-bounds.ts](apps/admin-web/src/venue/venue-batch-bounds.ts)、[venue-batch-bounds.test.ts](apps/admin-web/tests/venue-batch-bounds.test.ts)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：新增 `selectionZoneRect` 按多选物品占地外接框（含安全边距与房间裁剪）计算建议分区矩形，并在多选属性栏提供「以所选划定分区」一键发起 `ZONE` 空间要素创建预览。

### 2026-12-16 · 批量阵列与复制预览碰撞重叠提醒
- **批量碰撞重叠预警**（[venue-batch-bounds.ts](apps/admin-web/src/venue/venue-batch-bounds.ts)、[venue-batch-bounds.test.ts](apps/admin-web/tests/venue-batch-bounds.test.ts)、[VenueBatchImpact.vue](apps/admin-web/src/venue/VenueBatchImpact.vue)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：新增 `findBatchOverlaps` 检测阵列、复制或批量移动候选与现存保留物品（及同批候选之间）的占地重叠，在确认浮层内展示非阻断琥珀色碰撞提醒。
- **实测验证**：`apps/admin-web` `npm run check`、`npm test`（50 文件 / 290 用例）、`npm run build`、`npm run test:sites`（4/4）与 `python3 docs/scripts/check_docs.py` 全部通过。

### 2026-12-16 · 规则命中展示语义优化与 H5 窄屏标签避让
- **规则命中人数/桌数语义优化**（[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)）：`CLUSTER_BY_DEPARTMENT` 与 `AVOID_PAIRS` 在尚未落座时不再显示易误解的 `0 桌`，改为展示 `命中 X 人 · 全场通用`。
- **H5 窄屏右侧工具栏标签避让**（`H5Canvas2D.vue`）：`<520px` 窄屏下将画布标签右侧安全边界扩至 `64px`，避免 `东主检票口` 等边界标签被右侧悬浮工具条遮挡。
- **实测验证**：`apps/admin-web` `npm run check`、`npm test`（50 文件 / 289 用例）、`npm run build`、`npm run test:sites`（4/4）与 `apps/h5-web` `npm run check`、`npm test`（4 文件 / 13 用例）及 `python3 docs/scripts/check_docs.py` 全部通过。

### 2026-12-16 · 按分区与部门一键批量补排
- **分区批量补排**（[seating-projection.ts](apps/admin-web/src/seating/seating-projection.ts)、[seating-projection.test.ts](apps/admin-web/tests/seating-projection.test.ts)、[QuickAssignDialog.vue](apps/admin-web/src/seating/QuickAssignDialog.vue)、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)）：在 `3. 排座与发布` 右栏新增「按分区批量补排」，支持选择目标分区及可选部门筛选，前置按已保存硬规则逐一过滤并打开确认弹窗原子落座。
- **实测验证**：`apps/admin-web` `npm run check`、`npm test`（50 文件 / 289 用例）、`npm run build`、`npm run test:sites`（4/4）与 `apps/h5-web` `npm run check`、`npm test`（4 文件 / 13 用例）及 `python3 docs/scripts/check_docs.py` 全部通过。

### 2026-12-16 · 2D 画布拖框建区、VIP 前排浮点取整对齐与可读性补充
- **2D 画布拖框绘制空间要素**（`VenueRoomCanvas.vue`、[VenueFeatureForm.vue](apps/admin-web/src/venue/VenueFeatureForm.vue)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：新增空间要素时支持点击「在画布拖框绘制区域」，在 2D 画布直接拉框并自动填充中心坐标、宽深（精确到 0.1m）与默认名称/待核验来源说明。
- **前后端 VIP 前排排序浮点对齐**（[rule-matching.ts](apps/admin-web/src/seating/rule-matching.ts)、[SeatingRuleDiagnostics.java](services/api/src/main/java/com/seating/venue/seating/SeatingRuleDiagnostics.java)、[SeatingSolverEngine.java](services/api/src/main/java/com/seating/venue/seating/SeatingSolverEngine.java)）：将 `tableCenterZ` 统一按 `1e-4` 取整，消除三角函数末位误差导致的同行桌台在前端命中预览与服务端校验/求解之间排序错位。
- **状态文案与提示可读性**（[RuleTrialReview.vue](apps/admin-web/src/seating/RuleTrialReview.vue)、[VenueSelectionSummary.vue](apps/admin-web/src/venue/VenueSelectionSummary.vue)）：为独立求解状态补充中文释义（`已求得可行解` 等），并为「分配上下文未加载」补充悬浮说明。
- **实测验证**：隔离 MySQL + Java 集成测试 `bash services/api/scripts/verify-mysql.sh`（131 条运行、0 失败、2 项跳过；5k=`267ms`、10k=`655ms`）、`apps/admin-web`（50 文件 / 288 用例 + 构建 + Sites 4/4）、`apps/h5-web`（4 文件 / 13 用例）与 `python3 docs/scripts/check_docs.py` 全部通过。

### 2026-12-16 · 只读空态徽章、空间要素来源快填与 H5 窄屏调座栏优化
- **只读与建区表单细节**（[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、[VenueFeatureForm.vue](apps/admin-web/src/venue/VenueFeatureForm.vue)）：只读账号登录后即使尚未选中活动也在顶栏展示「只读」徽章；空间要素表单新增来源说明输入引导与「填入待核验说明」一键填充按钮。
- **H5 窄屏调座栏收紧**（[App.vue](apps/h5-web/src/App.vue)）：`<640px` 下压缩 `.plan-bar` 内边距与间距，释放更多画布视野。
- **实测验证**：`apps/admin-web` `npm run check`、`npm test`（50 文件 / 288 用例）、`npm run build`、`npm run test:sites`（4/4）与 `apps/h5-web` `npm run check`、`npm test`（4 文件 / 13 用例）及 `python3 docs/scripts/check_docs.py` 全部通过。

### 2026-12-16 · 规则试排画布预览、整桌迁移、版本差异对比与 H5 互斥统计（三轮连续迭代）
- **发布快照 Diff 与规则依据收起**（[release-diff.ts](apps/admin-web/src/seating/release-diff.ts)、[release-diff.test.ts](apps/admin-web/tests/release-diff.test.ts)、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)）：在 `正式发布与版本` 新增「对比版本差异」弹窗，支持任意两版不可变发布快照之间对比新增入座、换座调整、退回未排与保持不变人数；修复再次点击「收起规则依据」可正常收起详情。
- **试排画布实时投影与独立变更弹窗**（[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)、[RuleTrialReview.vue](apps/admin-web/src/seating/RuleTrialReview.vue)）：`2. 排座规则` 试排预览激活时将候选人席只读投影到 2D 画布（标注 `试排预览（未写入）`），不再显示为空心圆圈；将「核对全部变更与原因」改为独立纯白实底弹窗，避免展开后挤压画布视野。
- **整桌人员打包迁移与快速定位空席**（[seating-table-transfer.ts](apps/admin-web/src/seating/seating-table-transfer.ts)、[table-transfer.test.ts](apps/admin-web/tests/table-transfer.test.ts)、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)）：新增「整桌迁移至…」选择器与一键迁移，前置校验目标空席容量与硬约束后原子提交；在右栏新增「定位空席」快捷跳转。
- **H5 图例互斥计数口径**（[seating-projection.ts](apps/h5-web/src/lib/seating-projection.ts)、[seating-projection.test.ts](apps/h5-web/tests/seating-projection.test.ts)）：将 `computeLegendCounts` 调整为互斥优先级（停用 > 锁定 > VIP > 普通已排 > 空座），消除 VIP 与锁定席位重复计数。
- **实测验证**：`apps/admin-web` `npm run check`、`npm test`（50 文件 / 288 用例）、`npm run build`、`npm run test:sites`（4/4）与 `apps/h5-web` `npm run check`、`npm test`（4 文件 / 13 用例）及 `python3 docs/scripts/check_docs.py` 全部通过。

### 2026-12-16 · 规则配置期静态互斥预检与 H5 窄屏换座空间优化
- **规则配置期静态互斥预检**（[seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts)、[seating-rules-v1.test.ts](apps/admin-web/tests/seating-rules-v1.test.ts)）：在 `evaluateRuleSetConflicts` 中新增配置期静态互斥检测，未落座前即可直接识别「同部门同时启用严格同桌与同组避让」及「禁止同桌的双部门均被限定至同一单桌」的矛盾组合并输出可定位诊断。
- **H5 窄屏换座面板收紧**（[H5SeatSheet.vue](apps/h5-web/src/components/H5SeatSheet.vue)）：在 `<640px` 视口下压缩底部抽屉与换座对照卡片高度及内边距，为画布点选目标席位留出更多操作视野。
- **实测验证**：`apps/admin-web` `npm run check`、`npm test`（48 文件 / 285 用例）、`npm run build`、`npm run test:sites`（4/4）全部通过；`apps/h5-web` `npm run check` 与 `npm test`（4 文件 / 13 用例）通过。

### 2026-12-16 · UI 与交互设计一致性、间距与遮挡专项打磨
- **三模块视觉一致性与遮挡修复**（[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[SeatingTableCardsDialog.vue](apps/admin-web/src/seating/SeatingTableCardsDialog.vue)）：修复模块 1 属性栏粘性标题（`.object-title`）滚动时顶部留缝及透底问题，补齐纯白实底与底部分隔线并增强 `<760px` 顶栏自适应；修复模块 2 `.prop-form label` 导致 `严格同桌` 复选框掉行问题，统一规则/模板卡片倒角为 `8px` 并收紧顶栏间距；优化模块 3 `1280×720` 工作台与工具栏密度，将桌签预览网格改为 `auto-fit` 使单桌卡片铺满弹窗宽度。
- **H5 查座端统计与窄屏登录排版**（[App.vue](apps/h5-web/src/App.vue)、[H5LoginGate.vue](apps/h5-web/src/components/H5LoginGate.vue)）：顶栏统计在存在停用席位时显式展示 `· 停 N`（如 `48/88 空 38 · 停 2`）消除总数差；优化 `<640px` 窄屏登录卡片顶部对齐与留白。
- **实测验证**：`apps/admin-web` `npm run check` / `npm test`（48 文件 / 284 用例） / `npm run build` / `npm run test:sites`（4/4）与 `apps/h5-web` `npm run check` / `npm test`（4 文件 / 13 用例）通过；真实 Chromium 浏览器（`1280×720` 与 `390×844`）4/4 复核通过且无控制台报错。

### 2026-12-16 · 运营批判性复测问题全量收尾修复（第二轮）
- **紧凑名单省略、弹窗实底与工具栏一致性**（[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[styles.css](apps/admin-web/src/styles.css)、`VenueRoomCanvas.vue`、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)）：覆盖全局 `.person-main` 纵向排列规则，使紧凑名单恢复单行横排、左对齐与右侧省略；在 `:root` 补齐 `--el-bg-color` / `--el-dialog-bg-color` 确保所有 Element Plus 弹窗（含「标准会议布局」）纯白实底；统一模块 1/2/3 画布测量按钮为单行「测量」；修复「清空本桌未锁定排座」左对齐；锁定席位的「取消此席排座 / 与其他席位互换」改为置灰禁用并提示原因，并在发布区新增「执行服务端校验」直达按钮与线上/草稿规模差异风险提醒。
- **本桌补排硬约束前置过滤**（[QuickAssignDialog.vue](apps/admin-web/src/seating/QuickAssignDialog.vue)）：`预览本桌补排` 与快捷策略按已保存规则逐一预校验硬约束，避免推荐出提交即报 HTTP 422 的违规名单。
- **H5 查座端直达鉴权与移动端细节修复**（[App.vue](apps/h5-web/src/App.vue)、[H5LoginGate.vue](apps/h5-web/src/components/H5LoginGate.vue)、[H5SeatSheet.vue](apps/h5-web/src/components/H5SeatSheet.vue)）：`#event=` 链接在无权或不存在时直接阻断并提示，不再静默回退默认活动；图例与上座率统计弹窗互斥；消除底部状态栏重复修订号及缺职级时的孤立分隔符；缩短窄屏输入提示并移除占位符明文密码。
- **实测验证**：`apps/admin-web` 执行 `npm run check`、`npm test`（48 文件 / 284 用例）、`npm run build`、`npm run test:sites`（4/4）全部通过；`apps/h5-web` 执行 `npm run check` 与 `npm test`（4 文件 / 13 用例）通过；真实 Chromium 浏览器（`1280×720` 与 `390×844`）复核 7/7 项全部通过且无控制台报错。

### 2026-12-15 · 三视角试用发现的 P0/P1 UI、交互与 H5 直达链路修复
- **历史回退失败解锁与只读引导收敛**（[useVenueDraft.ts](apps/admin-web/src/venue/useVenueDraft.ts)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：历史恢复因锁定等非修订冲突约束被拒绝时自动退出 `history` 占位态，避免编辑器锁死在「历史操作未完成」；修正只读活动空态「继续编辑」误导文案，并将 Vite 开发端口（`517x`）下的 `H5 查座端` 链接统一指向 `:5174/`。
- **排座工作台与规则交互细节修复**（[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[SeatingTableCardsDialog.vue](apps/admin-web/src/seating/SeatingTableCardsDialog.vue)、[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)、[RuleTrialReview.vue](apps/admin-web/src/seating/RuleTrialReview.vue)、[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)、[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)）：修复紧凑名单长姓名/工号双端裁切为左对齐单行省略；为桌签打印预览弹窗补齐 `append-to-body` 与不透明实底；禁止 `1280×720` 下「两点测量」按钮换行；将试排变更展开面板改为常规流布局避免遮挡画布工具栏；隐藏只读态「以此为新基线」与「规则参数编辑」文案，并补齐历史版本「收起规则依据」切换与间距。
- **H5 查座端直达链接与状态清理**（[App.vue](apps/h5-web/src/App.vue)）：携带 `#event=` 访问无权限或不存在的活动时不再静默回退展示默认活动，改为明确错误提示；补充 `hashchange` 监听支持哈希切换；切换至未发布活动时同步清空上一活动的底部状态与搜索词。
- **实测验证**：`apps/admin-web` 执行 `npm run check`、`npm test`（48 个文件 / 284 条用例）、`npm run build`、`npm run test:sites`（4/4）全部通过；`apps/h5-web` 执行 `npm run check` 与 `npm test`（4 个文件 / 13 条用例）全部通过。

### 2026-12-15 · 恢复只读态「撤销历史」只读检查点入口
- **只读历史检查点回归修复**（[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)）：恢复 `VenueHistoryMenu` 在只读态下的展示（面板内部已禁用所有恢复按钮并提示「当前活动只读」），确保只读用户仍可核对历史修订记录而不产生任何写入。
- **实测验证**：`apps/admin-web` 执行 `npm run check`、`npm test`（48 个文件 / 284 条用例）、`npm run build`、`npm run test:sites`（4/4）全部通过；隔离 MySQL + Java 实测 `venue-history-production.spec.ts`（10/10）全部通过。

### 2026-12-15 · 万人场景对象与规则冲突分页及实测验证
- **规则冲突与场景对象列表分页**（[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)、[VenueObjectPanel.vue](apps/admin-web/src/venue/VenueObjectPanel.vue)）：规则右栏冲突诊断默认每页展示 50 条（「显示更多冲突」增量展开）；会场左栏「场景对象」默认每页展示 100 件（「显示更多对象」增量展开，「全选搜索结果」仍覆盖全量筛选集合）。
- **万人 3D 切换与只读/布局实测**（`1280×720` 隔离 MySQL + Java 实测）：万人体育馆看台（10,000 席 / 502 件物品）`2D → 3D` 切换耗时由约 `20.8 s` 降至 `3,127 ms`；`3. 排座与发布` 分区快跳条（`width: 696`）独立于工具栏下方第 2 行无挤压；`viewer` 只读态无「撤销历史」按钮且正常显示「只读查看」等只读引导。
- **实测验证**：`apps/admin-web` 执行 `npm run check`、`npm test`（48 个文件 / 284 条用例）、`npm run build`、`npm run test:sites`（4/4）全部通过；隔离 MySQL + Java 实测 `seating-rule-candidate.spec.ts`（9/9）与 `operations-live.spec.ts`（13/13）全部通过。

### 2026-12-15 · 万人 3D 投影优化、未排明细分页、只读引导与 2D 分区条布局修复
- **万人 3D 投影去冗余与分块索引**（[room-object-projection.ts](apps/admin-web/src/room-object-projection.ts)）：为 `RoomObjectProjection` 增加 `chunkHandles` 分块索引、`Set` 状态查表、`scratchMatrix`/`scratchColor`/`lerpColor` 复用与颜色前置同步，消除按块重建批次时对全部句柄的二次全表遍历及重复着色计算。
- **规则试排未排人员分页渲染**（[RuleTrialReview.vue](apps/admin-web/src/seating/RuleTrialReview.vue)）：仍未排列表默认每页展示 50 条并提供「显示更多未排人员」增量展开，避免万人场景下一次序列化数百条复杂诊断卡片。
- **只读角色（`viewer`）引导文案与控件一致性**（[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、[VenueRoomSummary.vue](apps/admin-web/src/venue/VenueRoomSummary.vue)、[VenueTemplateLibraryDialog.vue](apps/admin-web/src/venue/VenueTemplateLibraryDialog.vue)、[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)）：隐藏只读态「撤销历史」菜单，区分只读与编辑态的规则基线提示、空方案说明、房间引导与模板库空状态文案。
- **2D 分区快跳条独立行布局**（[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)）：将 `.zone-jump-bar` 独立置于工具栏下方第 2 行（无分区时高度为 0），避免 `1280×720` 下与观察工具栏争抢宽度导致横向挤压裁剪。
- **实测验证**：`apps/admin-web` 执行 `npm run check`、`npm test`（48 个文件 / 284 条用例）、`npm run build`、`npm run test:sites`（4/4）全部通过；隔离 MySQL + Java 实测 `seating-rule-candidate.spec.ts`（9/9）与 `operations-live.spec.ts`（13/13）全部通过。

### 2026-12-15 · 排座分层巡检 P0/P1 修复与诊断聚合
- **服务端 VIP 前排诊断按桌聚合**（[SeatingRuleDiagnostics.java](services/api/src/main/java/com/seating/venue/seating/SeatingRuleDiagnostics.java)）：`VIP_FRONT_TABLES` 超出前排的提醒不再按人员逐条刷屏，改为按 `entityId` 聚合为桌级卡片（展示桌名、超限 VIP 人数及示例人员）。
- **发布前核对提醒列表折叠**（[SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)）：`preflight.warnings` 默认仅展示前 5 条，超过时提供“展开全部提醒（共 N 项）/收起”切换，防止大规模会场下警告淹没操作按钮。
- **2D 缩放座位标签与紧凑名单行修复**（[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)）：2D 放大时仅渲染 `0.11px` 的简洁 `seat.code` 标签以消除双名重叠；`.people-list.compact .person-row` 取消固定高度挤压并固定 `.vip-tag` 不换行。
- **换座态与规则提示生命周期清理**（[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)）：键盘或工具栏执行撤销/重做时同步清理 `swapSourceSeatId`；切离 `2. 排座规则` 卸载时清空 `workspace.message` 防止提示串台。
- **实测验证**：`apps/admin-web` 执行 `npm run check`、`npm test`（48 个文件 / 284 条用例）、`npm run build`、`npm run test:sites`（4/4）全部通过；`bash services/api/scripts/verify-mysql.sh`（131 条测试，0 失败，2 条跳过）通过；隔离 MySQL + Java 实测 `seating-rule-candidate.spec.ts`（9/9）与 `operations-live.spec.ts`（13/13）全部通过。

### 2026-12-14 · 万人看台唯一命名与服务端避让诊断桌名精确化

- `SeatingShowcaseCatalog.java` 为万人体育馆 8 大看台左右分段增加 `左段` / `右段` 后缀，消除 `东主看台1排` 等跨段重名实体。
- `SeatingRuleDiagnostics.java` 为 `AVOID_PAIRS` 同桌避让诊断消息补充具体冲突桌台名称（如 `02号圆桌：同桌出现避让部门…`），使点击「服务端校验」后保留精确桌席定位语义。
- 实测：`bash services/api/scripts/verify-mysql.sh`（131 项运行、0 失败、2 项既有跳过；5k=`249ms`、10k=`659ms`）与 `python3 docs/scripts/check_docs.py` 通过。

### 2026-12-14 · 万人会场变更分页、真单行紧凑名单与只读角色体验优化

- `SeatingWorkspace.vue` 修复 `.people-list.compact` 在长编号（如 `K1000-00001`、`W10000-00001`）与长桌名下的折行问题，实现真正单行省略显示。
- `SeatingCanvas2D.vue` 将局部放大席位标签字号收敛至 `0.13px`，`< 14m` 时仅显示席号、`< 8m` 时显示 `席号·姓名`，消除高倍缩放下的横向重叠。
- `RuleTrialReview.vue` 为「人席变更」增加每页 `100` 条的分页上限与「显示更多变更」入口，解决万人会场展开 `800+` 条变更时的 DOM 渲染卡顿。
- `SeatingRightPanel.vue` 在规则基线加载中时显示中性提示「正在读取规则基线…」，避免切换大型活动时瞬时闪现红色阻断；`ProductionVenue.vue` 顶栏新增「只读」角色徽章，`SeatingRulesWorkspace.vue` 为只读用户显示「规则模板库（只读）」。
- 实测：`admin-web` `check` / `test`（48 文件 284 项）/ `build` / `test:sites`（4/4）与隔离 MySQL/Java `seating-rule-candidate.spec.ts`（`9/9`）、`operations-live.spec.ts`（`13/13`）全部通过。

### 2026-12-14 · 千人会场高密度缩放、紧凑名单与右栏折叠优化

- `SeatingCanvas2D.vue` 在局部放大（可视跨度 `< 14m`）时渲染全部可见席位的 `席号 · 姓名`（或空席号），解决千人会场放大后仍缺少席号及人名重叠的问题。
- `ProductionVenue.vue` 为「定位所选分区」增加 12% 边界留白，避免 `前排特邀区` 等大跨度分区聚焦时边缘桌台被视口裁切。
- `SeatingWorkspace.vue` 在人员清单新增「紧凑」密度切换按钮（单行显示人员与当前席位），`SeatingRightPanel.vue` 为「席位与人员操作」增加「收起/展开」切换以快速直达「正式发布与版本」，`RuleTrialReview.vue` 在筛选变更时显示 `显示 X / Y 条`，并优化 `max-height: 700px` 短屏规则工作台留白。
- 实测：`admin-web` `check` / `test`（48 文件 284 项）/ `build` / `test:sites`（4/4）与隔离 MySQL/Java `operations-live.spec.ts`（`13/13`）全部通过。

### 2026-12-14 · 双角色实操体验问题系统优化（P0/P1/P2）

- **P0 修复**：`SeatingWorkspace.vue` 为弹窗增加不透明背景与层级保护、为「临时补人」自动生成默认编号（`TEMP-xxxx`）；`useSeatingWorkspace.ts` / `useSeatingRuleDraft.ts` 发布成功后同步清除 `validationStale` 过期状态；`ProductionVenue.vue` 修正本地预览端口（`4173` → `4174`、`5173` → `5174`）及 `VITE_H5_URL` H5 查座端跳转地址。
- **P1 效率与 `1280×720` 优化**：`RuleTrialReview.vue` 为「人席变更」增加搜索与「仅看新增/跨桌」筛选，并在未勾重排求解 `INFEASIBLE` 时提示勾选「清空未锁定重排」；`SeatingWorkspace.vue` 支持互换模式下通过「查找席位」直接配对目标席位、为 3D 视图更新只读提示，并修复 `1280×720` 下人员计数折行与部门进度胶囊换行展示。
- **P2 新手引导优化**：`BuiltinEventPanel.vue` 在已有可编辑当前活动时默认预选「创建权限所在活动」；`EventTemplatePreview.vue` 将「填入示例名单」调整为标准次级按钮；`RulePresetPanel.vue` 用虚线边框视觉区分个人预设/模板与系统场景预设。
- 实测：`admin-web` `check` / `test`（48 文件 284 项）/ `build` / `test:sites`（4/4）以及隔离 MySQL/Java 端到端回归（`seating-rule-candidate.spec.ts` `9/9`、`builtin-event.spec.ts` `9/9`、`operations-live.spec.ts` `13/13`）全部通过。

### 2026-12-14 · 第 7.3 节架构拆分与交互细节打磨

- 抽出 `useRuleTrialLifecycle.ts` 统一管理前端规则试排与服务端独立求解的候选生命周期、失效守卫及未排对照，消除 `SeatingRulesWorkspace.vue` 中重复的快照/冲突估计逻辑。
- 抽出 `VenueObjectPanel.vue` 承载 `ProductionVenue.vue` 左栏「场景对象」分区筛选、席号检索与多选列表，保持全部 DOM/ARIA 契约与既有选区语义不变。
- 修复中英文 VIP 等级识别一致性（前后端 `isVip` 均排除 `普通`/`一般`/`无`）、试排差异抽屉显示完整 `桌名 · 席号`、采纳后同步刷新服务端规则校验、切回「1. 会场搭建」自动打开当前草稿及内置场景「填入示例名单」。
- 实测：`admin-web` `check` / `test`（48 文件 284 项）/ `build` / `test:sites`（4/4）、`verify-mysql.sh`（131 项）以及隔离 MySQL/Java 端到端回归（`seating-rule-candidate.spec.ts`、`builtin-event.spec.ts` 18/18 与 `venue-object-search-production.spec.ts` 1/1）均通过。

### 2026-12-14 · 独立求解器任务状态机、独立校验与万人基准（Stage 7 / 8.6）

- 后端新增 Flyway `V24__seating_solver_tasks.sql`、`SeatingSolverEngine`、`SeatingSolverService` 与 `SeatingController` 接口（`POST /api/v2/events/{eventId}/plans/{planId}/solver-tasks`、`GET .../solver-tasks/{taskId}`），基于纯 Java 17 求解引擎在有界时间内支持 `FEASIBLE`、`PARTIAL`、`INFEASIBLE` 与 `TIMEOUT`（超时丢弃部分结果）四态输出。
- 独立校验器复用 `SeatingRuleDiagnostics`、重复人席与锁定/禁用校验返回 `validated`，求解任务绝不直接写入 `seating_assignment`，只产出冻结候选差交由 `ApplyRuleCandidate` 原子入库。
- 管理端 `seating-api.ts`、`useSeatingWorkspace.ts`、`SeatingRulesWorkspace.vue` 与 `RuleTrialReview.vue` 新增「服务端独立求解」入口与任务状态/耗时/复核摘要展示，复用同一差异审阅与确认应用链路。
- 实测：`verify-mysql.sh`（131 项运行、0 失败，2 项既有跳过；`SeatingSolverUnitTest` 合成基准 5,000 人 `245ms`、10,000 人 `671ms`）、管理端 48 文件 284 项单测、Sites 4/4 与隔离 MySQL/Java 浏览器回归 `e2e/seating-rule-candidate.spec.ts` 9/9 通过。真实会场万人数据与 OR-Tools 独立进程仍待后续专项接入。

### 2026-12-14 · 临时补人写接口与单席规则/资格服务端强校验

- 后端补齐 `POST /api/v2/events/{eventId}/people`（`V23__event_person_add_receipt.sql`、`SeatingController`/`SeatingService`/`SeatingRepository`），支持幂等键、活动写权限、编号唯一性与已登记自定义字段校验，写入后推进方案修订。
- 后端 `SeatingAdjustment` 与 `SeatingService` 为单席 `AssignSeat` / `SwapSeats` 补齐与自动排座一致的 `ABSENT`/`CANCELLED` 资格拒绝（`PERSON_NOT_ELIGIBLE`）及新增硬规则冲突拦截（`HARD_RULE_CONFLICT`）。
- 管理端排座工作台新增「临时补人」弹窗并直连 `POST /people`，补录后自动选中新人员并可立即入座。
- 实测：`verify-mysql.sh`（125 项）、管理端 48 文件 284 项单测与隔离 Java/MySQL 端到端回归通过。

### 2026-12-14 · 阶段场景回归与同名单三起点基线（7A）

- 新增 `e2e/stage-regression-7a.spec.ts`，以同一 120 席活动名单对照「空白」「内置场景」「个人模板」三种起点走完规则配置、试排、采纳与发布。
- 建立合成场景基线（不含真实运营试用）：空白起点首次可用试排 ~1.9–2.2 s（手工配置 2 次/回退 0 次），内置场景 ~0.5–1.8 s（手工映射 0 次/回退 0 次），个人模板 ~1.8–1.9 s（手工映射 0 次/回退 0 次）。
- 实测：管理端 48 文件 284 项单测、Sites 4/4、后端 `verify-mysql.sh` 124 项集成/单元测试及隔离 Java/MySQL 全套 E2E 回归通过。真实运营试用未开展，单列待后续组织。详见[设计状态索引](docs/design/3D产品设计状态索引.md#阶段场景回归与三起点基线2026-12-14)。

### 2026-12-14 · 发布失败恢复与历史快照回放（6B）

- 运营卡点：发布请求丢响应后直接重试会生成新 `releaseId` 与 `commandId`，存在重复发布风险；历史版本查看仅展示规则依据而未回读冻结人席快照。
- 前后差异：在 `useSeatingWorkspace.ts` 增加 `pendingPublish` 状态与 `lookupPendingPublish` / `retryPendingPublish`；`SeatingRightPanel.vue` 新增「待查回发布结果」恢复栏，并在历史版本展开区展示不可变人席快照与缺失规则依据提示。
- 实测：隔离 Java/MySQL 与 Chromium 验证丢响应查回无重复版本、并发 409 刷新恢复及 v1/v2 独立快照回读。详见[设计状态索引](docs/design/3D产品设计状态索引.md#发布恢复与历史回放2026-12-14)。

### 2026-12-14 · 发布前影响核对（6A）

- 运营卡点：发布前无法一屏核对编辑方案修订、查座生效版本、规则校验来源、未排人数与阻断/提醒差异，风险项缺少定位入口。
- 前后差异：新增 `publish-preflight.ts`，在右栏展示「发布前核对」清单与风险返回入口；严格区分阻断（规则未保存、硬规则 ERROR）与提醒（未排人员、软偏好、旧校验过期、本地分析）；跨方案确认期间依赖变化自动失效。
- 实测：48 文件 284 项单测与隔离 Java/MySQL 端到端回归通过，验证发布版本与查座生效版本一致。详见[设计状态索引](docs/design/3D产品设计状态索引.md#发布前影响核对2026-12-14)。

### 2026-12-14 · 调整后变更追溯与旧校验过期标记（5B）

- 运营卡点：手工调整或撤销后缺少相对本轮基线的新增/换座/退回汇总，同名人员在列表与查座下拉中不易区分，座次变更后未直观提示先前服务端校验已过期。
- 前后差异：新增 `seating-change-trace.ts` 与工作台「变更追溯」弹窗；`SeatLookup` 与人员列表展示 `externalId` 并支持按编号查找已排席位；座次变化立即显示「旧校验已过期」。
- 实测：47 文件 282 项单测与隔离 Java/MySQL 端到端回归通过（含 2D/3D 往返同席、撤销归零与旧校验过期）。详见[设计状态索引](docs/design/3D产品设计状态索引.md#调整后变更追溯2026-12-14)。

### 2026-12-14 · 手工调座影响预览与资格对齐（5A）

- 运营卡点：点选、拖拽与互换席位前看不到目标是否触犯跨区硬规则，缺席/取消人员与自动排座资格口径不一致，互换缺少操作前确认。
- 前后差异：新增 `manual-seating-preview.ts`，在右栏单席操作、点选即排、拖拽落座与「换座影响核对」弹窗中统一预览原席/目标席/受影响人员/锁定/资格与新增硬/软规则影响；违反硬规则或非可排状态时阻断提交。
- 契约缺口：服务端 `SeatingController` 尚无单人临时增补写接口，临时补人仍依赖现有名单维护入口。
- 实测：新增 `manual-seating-preview.test.ts` 与隔离 Java/MySQL 端到端回归（含一人移至空席、两人换座、跨区硬限制阻断、目标席并发锁定 409、整桌部分锁定、原命令重试与撤销重做）。详见[设计状态索引](docs/design/3D产品设计状态索引.md#手工调座影响预览2026-12-14)。

### 2026-12-14 · 规则条件与六类能力核对（4B）

- 运营卡点：规则参数栏缺少“哪些人/坐哪里/必须还是尽量/未满足怎么办”直读摘要，同组聚拢缺少编辑表单，偏好权重未暴露，且不支持的强度/参数组合缺少显式提示。
- 前后差异：拆分独立人员条件组件 `RuleSelectorEditor.vue` 并保持统一草稿保存；参数区新增四段规则语义摘要与能力边界提示；补齐同组聚拢（部门与严格同桌）表单，仅在“尽量满足”时展示顺位与权重。
- 实测：新增六类规则能力矩阵单元测试（`rule-capability-matrix.test.ts`）并在 1280×720 隔离 Java/MySQL 与 Chromium 验证四段摘要、不支持组合提示、MATCH 任一条件与保存校验。详见[设计状态索引](docs/design/3D产品设计状态索引.md#规则条件与六类能力核对2026-12-14)。
- 限制：跨人同桌约束仍为局部检查，完整全局最优待独立 Solver 接入后复验；UX61–65 完整子句仍有未验项，保留待实现。

### 2026-12-14 · 未排人员逐项纠错（4A）

- 运营卡点：试排后只知道“还有 N 人未排”，两组人员争用同一张桌时只能逐人猜原因，改完规则也不知道谁被解决。
- 前后差异：试排差异面板按原因分类（席位争用、范围无交集、范围内无空席、固定席不可用等），可筛选并按姓名或编号搜索。每人显示当前座次、涉及规则、相关桌台和下一步，「核对规则」「查看桌席」只定位不写入。再次试排后对照上次，显示已解决、仍未排和新增未排。
- 内部变化：未排与偏好问题带稳定的 category 与规则、桌台、席位、争用对象 ID，既有文字和单规则入口保留，界面不解析中文提示。
- 实测：1440×900、1280×720、1200×650 在隔离 Java/MySQL 与 Chromium 跑通 2 席/1 席争用样例。乙组不会被自动放到 B；扩大乙组范围后旧候选失效，重试后乙组落在 B，甲组仍在 A；定位不改变座次与规则修订。见[设计状态索引](docs/design/3D产品设计状态索引.md#未排人员逐项纠错2026-12-14)。
- 限制：争用原因只是本次候选的局部证明，不代表全局无解；跨人同桌条件仍局部检查。未做读屏专项验收和真实运营试用。

### 2026-12-13 · 剔除 PC 原型代码与测试

- 移除 `apps/admin-web` 中的 `/prototype` 与 `/?venueLab=` 入口、`App.vue`、`RoomEditor.vue` 及原型专用状态/面板/容量门禁脚本与单元测试，只保留正式会场工作台（`/`、`/venue`、`/seating-rules`）和早期单桌组 API 验证入口（`/?service=1`、`ServerScene.vue`）。
- 将正式版仍使用的共享类型与纯几何辅助（`venue-render-geometry.ts`、`venue-model.ts`、`room-object-projection.ts`、`venue-measure.ts`、`venue-keyboard.ts`、`space-feature-rules.ts`、`venue-layers.ts`）从原型模块解耦。
- 清理所有正式工作台 E2E 用例对 `/prototype` 的对照依赖，移除已被正式版覆盖的原型 E2E 用例；`/?service=1` 仍使用 `ServerScene.vue`、`VenueCanvas.vue`、`VenueScene3D.vue` 与 `scene.ts` / `domain.ts`。

### 2026-12-13 · PC 首页进入正式工作台

- 首页进入连接 Java/MySQL 的会场工作台。会场与规则直达路径继续可用。会话内原型迁至 `/prototype`，原型回归和容量基准明确使用该路径。已有首页容量实验链接与早期单桌组 API 验证入口继续可用。

### 2026-12-13 · 核对多条硬规则的共同范围

- 规则工作台在试排前按人员核对硬规则的共同席位，提示缺口并列出受影响的人员和规则。可从提示返回参数调整，服务端单项校验后仍保留本地共同范围提示。

### 2026-12-13 · 限定范围容量与补充桌台

- 从限定规则诊断选择「核对范围」，可看命中人数、可用席、空席和容量缺口。加入桌台只扩大当前规则的允许范围，保留原约束强度。已选分区覆盖的桌台不会被误报为已移出。只读账号可查看范围和容量。

### 2026-12-13 · 批量布局调整

- 同一批次切换操作时分别保留各模式参数。移动、复制和扇形可修正越界偏移或圆心，矩形阵列可按原间距减少行列。复制和阵列显示预计新增物品与席位数，仍需预览确认。历史剪贴板继续按服务端来源版本预览。

### 2026-12-13 · 单件物品越界修正

- 调整位置或朝向时，属性栏按当前朝向与全部座位提示越界坐标的可填范围。可一次填入建议值，保留名称、朝向及原本合法的坐标，预览并确认后才保存。

### 2026-12-13 · 会场搭建按席号找桌

- 在「场景对象」切换到席号搜索，可按完整或部分编号找桌。点击结果或回车定位后，平面圈出所选席位，属性栏显示席号。未保存属性时仍可查找，定位需先结束编辑。

### 2026-12-13 · 名单字段编辑后恢复键盘位置

- 名单保存或重试后重新加载规则，关闭弹窗时从「更多」进入的返回菜单摘要，从条件编辑区进入的返回字段管理按钮。

### 2026-12-13 · 小型会场直接核对人席

- 规则和排座页的 2D 全场视图在桌席间距足够时直接显示空席号和已排姓名，保留密集场景的占用状态视图和局部放大查座。

### 2026-12-13 · 比较内置场景

- 输入人数后可同时查看宴会、研讨、培训的桌席示意、余缺和排座偏好。切换场景保留各自的每组席数、前排和聚拢设置，手动房间尺寸共用。

### 2026-12-13 · 无活动账号创建首场

- 登录后没有活动的账号进入首场引导，可重新检查活动和授权。已获首场授权的账号直接从内置场景创建，创建后进入规则编排。已有活动的账号继续按活动权限操作。
- 创建中显示进度，结果未知时复用原命令，拿到回执后只重试进入。V22 增加一次性首场授权与回执表，默认无授权，需先升级服务和数据库。授权配置见[服务说明](services/api/README.md#首场授权)。

### 2026-12-13 · 在规则与排座页聚焦桌席

- 2D 工具栏增加「聚焦桌席」。按所有带席物品取景，忽略无席设备，留出姓名和席号空间。可按「适应全场」回到原房间范围。仅改变视角，支持只读查看。
- 笔记本窄栏简化平移、测量按钮的可见文字，合并重复的全场入口，保留键盘操作、完整辅助名称和分区入口。

### 2026-12-13 · 内置场景 v2 按排对齐

- 研讨和培训按实际桌组居中，宴会围绕中央过道排桌，预览标出对齐方式。保留手动指定的房间宽深、编号顺序和设备位置。
- 服务端先升级，同时接受内置场景 v1 与 v2。旧候选按原算法重建，版本混用会拒绝创建。现有会场、个人模板及标准会议布局入口保持原行为。

### 2026-12-13 · 内置场景按规模推荐房间

- 选择场景后，宽度与进深随人数、每组席数及密度更新，预估整组席数和排数。手动修改任一尺寸会固定两项，可恢复推荐。单桌宴会默认只设一组前排。
- 只影响新建表单。历史会场及已发布座次保持原样。

### 2026-12-13 · 用内置场景筹备新活动

- 顶栏「活动模板 → 选择内置场景」提供圆桌宴会、分组研讨和课桌培训。配置目标人数、房间、布局密度与排座偏好后生成只读候选。返回调参保留活动名和名单，分区需按新布局重画。
- 打开方案时等规则读取完成后再开放编辑和试排，读取失败可重试。避免真实规则到达前用本地建议生成短暂候选。
- 使用已有活动核对权限。服务端重建布局并核对规则，创建新名单、会场、空座次方案及规则，成功后进入规则编排。新增 V21 回执表，内置模板使用独立的预览和创建接口，需先更新服务端。现有个人活动模板继续按原固定版本读取。

### 2026-12-13 · 按预计人数查找活动模板

- 顶栏「活动模板」可按预计人数筛选，优先显示余席较少的版本。显示符合人数、席数不足和席数未知的版本数量。清空人数后可预览旧服务未标注容量的模板。
- 组合接口增加可选 seatCount，按组合绑定的场馆版本读取席数。无需数据库迁移。更新前已打开的迁移候选若提示基线变化，重新读取并核对后再应用。

### 2026-12-13 · 定位升级时需重选的规则字段

- 「规则与座次」列出待指定项数，可直接定位下一个缺失或失效的映射。服务端返回多条诊断时，同一规则共享修改入口，保留每条诊断的人席信息。返回后保留已选值并清除旧检查结果，重新检查后才能应用。

### 2026-12-13 · 从工作台顶部查找活动模板

- 登录后有可访问活动即可打开「活动模板」。选择来源后按模板、场馆或规则预设名称过滤。默认每个名称只显示最新版本，可展开历史版。确认创建后进入新活动的规则页。
- 「调整本场」独立显示当前活动和排座方案。切换查找来源不会改变本场。规则页保留组合保存和升级入口。

### 2026-12-13 · 核对查座版本与编辑方案

- 发布面板列出查座版本、来源方案及排座修订。跨方案发布需核对目标人数，按 Esc 取消并返回原按钮。修改版本名后需重新核对。首次发布与同方案发布沿用原流程。
- 发布成功后列表读取失败，界面保留成功回执并提示刷新。切换活动后，迟到回执不会覆盖新活动。核对步骤使用当前已读取的数据，未增加跨用户发布锁。

### 2026-12-13 · 在本场应用组合升级

- 从「我的活动模板 → 查看本场升级影响」选定版本和本场保留项。核对规则与换座后，可命名并创建独立会场草稿和排座方案。新方案复用本场名单。旧方案、未绑定的会场编辑及已发布版本保持不变。
- 服务端从打开报告起核对名单与规则，阻断新引入的同位置重叠桌台。创建后可按新草稿追溯所采用的组合版本和桌席。响应丢失可在确认页重试原命令，创建成功后加载失败只重新打开方案。
- 依赖 [V20 迁移回执](services/api/src/main/resources/db/migration/V20__seating_event_migration.sql)和[核对、应用接口](contracts/seating-h5-api-v2.openapi.json)。[本场升级验证](docs/design/3D产品设计状态索引.md#本场组合升级与恢复2026-12-13)

### 2026-12-13 · 预览本场采用新版组合的结果

- 「查看本场升级影响 → 编排迁移候选」可逐项保留本场设置或采用新版，重新指定人员、条件、分区、桌席和失去原席人员的去向。核对页优先显示规则、具体人席与阻断原因，长桌台清单可展开。
- [只读检查接口](contracts/seating-h5-api-v2.openapi.json)按固定版本重建会场，复核方案及规则修订、容量和锁定。修订过期时可重读所选版本。当前仅供核对，无法覆盖已有活动。[300 席验证](docs/design/3D产品设计状态索引.md#本场迁移候选预览2026-12-13)

### 2026-12-13 · 查看已有活动的模板升级影响

- 从「规则编排 → 我的活动模板 → 查看本场升级影响」选择建场后追加的个人组合版本，分别检查来源变化、本场调整、待核对引用和相关座次。容量不足及锁定席优先提示，可按人员、编号或桌席查找。
- [只读接口](contracts/seating-h5-api-v2.openapi.json)从建场回执定位来源，按同一事务读取本场已保存方案与规则。仅建场本人仍能访问来源时展示。返回模板库保留输入，现有活动不会随新版变化。原子应用组合目前仍限新活动。[实测范围](docs/design/3D产品设计状态索引.md#已有活动的组合升级影响2026-12-13)

### 2026-12-13 · 已有活动维护名单字段

- 规则编排的「更多 → 本场名单字段」支持逐人修改、按编号粘贴两列、新增、改名与删除。核对页列出字段值差异、各方案引用的规则及命中人数变化。只读成员可以查看名单。
- 改名同步迁移本场已保存的规则，仍有引用时禁止删列。套用本场旧预设时，失效字段须重新选择。已有座次、个人版本和发布记录保持不变，修改后需要重新校验。
- 依赖 [V19 回执表](services/api/src/main/resources/db/migration/V19__seating_field_change.sql)和[预览、确认接口](contracts/seating-h5-api-v2.openapi.json)。冲突后可保留输入重新核对，未收到回执可重试同一命令。范围与验证见[交互记录](docs/design/3D产品设计状态索引.md#本场名单字段变更2026-12-13)。

### 2026-12-13 · 2D 分区名与排座标注

- 规则与排座页的紧凑分区优先在桌椅间的空白显示名称，必要时贴近分区外沿。没有空间时仍可从工具栏按名称跳转。
- 放大后，已排席位显示姓名，空席显示席号。文字与椅圈、分区名和其他标注冲突时让出空间。取消姓名只取前四字的做法，避免「嘉宾100」看起来像「嘉宾10」。可悬停或查座核对完整信息。
- 修复局部放大时画布两侧只剩桌子与姓名、席位无法点选的问题。物品、标注与椅圈使用同一可见范围。

### 2026-12-13 · 模板建场后的规则读取

- 从组合模板进入新活动时，等工作台清空来源方案再读取规则，消除用新活动查询旧方案的 404。

### 2026-12-13 · 短屏规则清单与键盘操作

- 笔记本短屏保留六个添加入口，模板说明可展开。规则清单标出数量，移除会让人误以为列表顺序改变优先级的标题。
- 新增、复制及调序后定位同一条规则。删除当前规则后选择相邻项。名称可用回车或空格选择，勾选、移动和删除各有独立的操作名称。切换规则返回参数区顶部，同一条规则的输入保留滚动位置。

### 2026-12-13 · 活动名单自定义列与规则核对

- 从个人组合模板创建活动时，可在固定六列后登记最多 12 个文本字段。名单有误时可返回输入处，列名变更后须重新预检。限定范围和保留席资格可用本场字段组合筛选，跨活动重选字段和值。
- 规则侧栏支持按姓名、编号查看命中、未命中和缺值人员。短屏可滚动到服务端校验，硬规则隐藏软目标顺位。规则清单及发布依据展示实际条件。切换活动时清除来源活动的提示、名单和发布列表。
- Java/MySQL 新增 V18 可空 JSON 列。旧请求和旧快照保持兼容。人员字段纳入候选基线，冲突拒绝整批写入。查座结果和原有导出列不增加自定义值。范围与复现见[设计状态索引](docs/design/3D产品设计状态索引.md#自定义名单与人员核对2026-12-13)。

### 2026-12-12 · 按席号定位与键盘换座

- 规则页和排座页支持按席号、桌名或已排姓名查找，方向键选择、回车定位，兼容 2D 和 3D。定位时保留试排，不触发点选即排。画布工具移至绘图区外，右侧操作和发布区在短屏上可滚动。
- 人员搜索可按 ↓ 进入结果。确认前显示人员和目标席，遇并发冲突可从重载入口继续。修复撤销换座时错误清空新席导致人员变回未排的问题。沿用现有 AssignSeat 和修订校验，无接口或数据库迁移。
- [浏览器核对与限制](docs/design/3D产品设计状态索引.md#键盘查座与并发恢复2026-12-12)覆盖三种桌面视口、真实并发锁定恢复、只读文字查座和跨视图身份。

### 2026-12-12 · 规则试排与逐人未排原因

- 固定席和允许范围先取交集，优先安排可用席较少的人员。没有跨人硬约束时可调整本次候选的配对。软避让、软保留席可让步，同层展示顺序不再决定偏好取舍。旧规则缺失的计算参数仅在试排和诊断中补齐。
- 试排核对按人员列出未排原因，单列未满足的偏好。确认前可展开全部差异、定位规则，零配对或超时不能应用。全场及本桌快捷补排也可展开未排原因。沿用原子采纳接口，无服务契约和数据库变化。
- 管理端类型检查、423 项单测、构建、4 项 Sites 检查及 15 项 Chromium 真实服务回归通过，含 300 席分区会议发布回读。三人三席的 343 组非空限定范围与独立穷举一致。带同桌硬条件的局部搜索仍可能漏掉可行安排。[工作台实测与限制](docs/design/3D产品设计状态索引.md#规则试排与未排原因2026-12-12)

### 2026-12-12 · 整桌变更与批次撤销

- 清空、锁定和解锁整桌前可逐席核对。一次确认只推进一个方案修订，失败不保留部分锁定或座次。方案显式解锁覆盖会场默认锁，重排同时保留独立席位锁与人员锁。
- 规则采纳、快捷补排、整桌操作支持在当前工作台撤销和重做，撤销丢响应后可查回结果。原批次由服务端审计记录核对。名单、规则或座次变化可能阻止恢复。
- 需先升级 API 并执行 [V17 迁移](services/api/src/main/resources/db/migration/V17__seating_batch_history.sql)。历史操作不补录，旧服务不降级为逐席提交。[交互和恢复范围](docs/product/产品与交互功能设计说明.md#264-整体校验保存绑定与预设复用)
- 管理端类型检查、412 项单测、构建及 4 项 Sites 检查通过。隔离 MySQL 8.4 真实 HTTP 验证通过 119 项，跳过两项可选基准。Chromium 通过 14 项，其中活动入口因合成数据尚未就绪在重跑后通过，含 300 席分区会议发布回读。[整桌核对证据](docs/design/3D产品设计状态索引.md#整桌操作与批次回放2026-12-12)

### 2026-12-12 · 运营工作台审计与补排确认

- 会场入口合并重复的新建操作，标准布局与规则入口不再挤占同一行。选择物品后直接提供坐标输入，仍可折叠。短屏可直接预览房间，修复管理菜单裁切及悬停主按钮文字对比度不足。物品目录加载失败会提示重试。测量说明允许点击穿透，3D 观察时根据属性栏显隐提供编辑入口。
- 规则页直达个人活动模板，清空前展示影响。区分未保存建议、本地检查和服务端校验，切换输入或座次时淘汰旧诊断。自动试排与快捷补排都排除取消和缺席人员。
- VIP、部门及整桌补排先核对人席再一次提交。网络失败可在当前窗口重试，服务不支持时保留预览。采纳与发布均按独立规则修订比较，包括 r0。尚未提供批量补排撤销，清桌与批量锁定仍逐席执行。
- 管理端类型检查、411 项单测、构建、4 项 Sites 检查通过。隔离 MySQL 8.4 及真实 HTTP 验证 116 项通过，跳过两项可选性能基准。Chromium 复核 39 项，含 300 席分区会议创建、采纳、发布与历史回读，数据为合成样例。
- [三步工作台运营审计及后续优先级](docs/planning/排座规则搭建平台迭代计划.md#7-从会场到分座的运营审计)

### 2026-12-12 · 核对个人活动模板升级

- 在「我的活动模板」中点击「升级模板」，可调整预选的场馆与规则版本。手动输入同名模板也会进入差异核对。确认前可查看席位数、物品和规则变化，返回修改保留选择。
- 其他会话先保存时，重新读取版本并要求再次核对。升级只追加个人模板版本，不改已有活动。已用 300 席合成会议验证越区固定席修复、取消、创建重试、满座发布及历史回看。

### 2026-12-12 · 从组合模板预览新活动

- 在「我的活动模板」选择固定版本，点击「预览新活动」即可粘贴本场名单、按桌台划定矩形分区，并为规则指定人员和范围。每次打开生成新的桌席身份，取消返回原模板。
- 本地预检显示人数、容量缺口和越区固定席。可从冲突返回对应规则，调整范围或名单后重新检查。服务端再次校验固定来源、候选身份、名单、分区及规则引用，原子创建活动、会场、人员、方案及规则。请求超时后可重试原命令。
- 采纳试排后，方案列表和画布同步更新人数及修订。管理端发布时携带规则修订，版本变化时提示重新核对。正式版本中可查看当时的规则和校验结果，旧快照缺少依据时明确提示。

### 2026-12-11 · 个人活动组合模板

- 在规则工作台打开「我的规则预设 → 我的活动模板」，可将本活动的场馆模板版本与个人规则预设版本命名保存，再次打开可查看两项固定来源。同名保存追加版本，失败时保留输入。
- 可展开各条规则的引用，区分按场馆来源键关联的桌席，以及新活动中需要指定的人员、分区、条件或桌席。当前交付覆盖保存与读取；新活动的实例化与创建仍在[迭代清单](docs/planning/排座规则搭建平台迭代计划.md)中。

### 2026-12-09 · 低配 3D 席号图集释放

- 先隐藏席号再切换低配时，释放标准画质留存的席号图集。资源诊断区分席号缓存和 Three.js 标准材质的共享查找纹理，标准材质统计标识同步为 `standard`。回归覆盖席号先隐藏的切换路径，以及 200 个对象、1,724 个席位的全席号到低配切换。

### 2026-12-09 · 跨活动复用个人规则预设

- 从目标方案选择来源活动与版本，映射人员、范围及条件后可检查目标名单命中人数。通过服务端检查后再预览和套用；取消保留目标规则和座次。[浏览器验收](docs/design/3D产品设计状态索引.md#跨活动规则映射2026-12-08)
- 在百人活动重选桌台、分区并映射职务条件，核对取消与确认，验证只读写入和无权跨活动读取均被拒绝。修复前管理端全量浏览器检查 109 项通过、145 项跳过，1 项低配 3D 纹理计数在当前分支与基线 95529ba 单独复现，实际为 1，期望为 0。修复后 17 项定向 Chromium 回归通过，覆盖席号切换、4,800 个唯一中文席号、模型与显示操作，以及接入隔离 Java/MySQL 服务的排座流程。

### 2026-12-08 · 我的规则预设

- 运营可将当前规则命名保存在本活动，按创建者和版本查找，查看来源方案。同名保存追加版本。
- 个人预设和内置场景预设均先核对差异。失效的人员、席位、桌台、分区引用可在预览内重选。确认后沿用规则自动保存，取消保留当前规则与座次。[验收记录](docs/design/3D产品设计状态索引.md#单活动个人规则预设2026-12-08)


### 2026-12-08 · 规则试排与原子采纳

- 规则页和排座页共用候选核对。补排遵守硬限定；更改模式或输入会撤销旧预览。采纳提交核对过的人席关系，服务端在事务内复核规则、名单和方案修订，支持相同命令重试。
- 草稿按活动和方案保存，迟到响应不会覆盖新输入。空方案中的建议规则显示为本地状态。Java 校验支持表单中的 MATCH 全部与任一条件。
- 管理端类型、405 项单测、构建、4 项 Sites 检查通过。隔离 MySQL 测试共 113 项，111 项通过，跳过 2 项。Chromium 两个视口验证试排、模式失效、失败恢复及实际采纳。[迭代范围与后续验收](docs/planning/排座规则搭建平台迭代计划.md)


### 2026-12-05 · 全链路降复杂度与交互精简（`feat/seating-rules-platform`）

- `apps/admin-web`：
  1. [useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：新增 `overviewLoaded` 与 `ensureDefaultPlanForDraft`，切入「2. 规则编排」或「3. 排座与发布」时若当前活动尚无方案且存在可用草稿，自动初始化默认排座方案；为 `RuleSetV1` 编辑增加 800ms 防抖静默自动保存（`saving`/`error` 状态与失败重试）。
  2. [SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)：移除手动「保存规则集」按钮，升级顶栏为实时自动保存状态胶囊；将「校验冲突」「导出规则 JSON」「导入规则 JSON」收纳进「更多 ▾」菜单，主操作区保持单行清爽。
  3. [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)：左侧「绑定新版草稿或新建方案…」在已有方案时默认折叠收纳；中央工具栏移除重复的「返回会场搭建」按钮，并将「导出名单 CSV」「桌签预览」收纳进「更多 ▾」菜单。
  4. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：修复「会场管理」下拉菜单 `.management-menu` `left: 0` 对齐，消除左栏内左边缘裁切。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 61 文件全量通过、`npm run build`、`npm run test:sites` 4/4）与 `python3 docs/scripts/check_docs.py`（45 份 Markdown）全部通过；真实浏览器（`1440×900`）复验「会场管理」无裁切、规则页单行顶栏与编辑触发自动 `PUT .../rules` 防抖保存、排座页单行工具栏与「更多 ▾」/折叠面板均 `0` 控制台报错（注：本机 `:8080` 旧版后端 `/rules` 返回 `404` 并按预期降级本地缓存）。

### 2026-12-04 · 会场搭建、规则编排与分座全链路协同及交互深化（`feat/seating-rules-platform`）

- `apps/admin-web`：
  1. [seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts)、[useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts) & [SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)：新增 `rebaseRuleSetToDocument` 与 `findRuleStaleReferences`，同步新版会场草稿生成新方案时自动无损继承既有 `RuleSetV1` 规则集并裁剪失效席位/桌台/分区引用；规则页 `draftOutdated` 横幅新增一键「同步新版会场并继承规则」，规则卡与参数面板展示「引用失效」提醒，「应用并去排座」前自动保存未提交规则，「前往会场搭建划分区」直达左栏「空间要素」面板。
  2. [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue) & [useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts)：新增人工分座有界撤销/重做栈（上限 30 步，支持工具栏按钮与 `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y`，遇到 `409` 或切换方案自动清空）、`Esc`（取消互换/人员选中）与 `Delete/Backspace`（快捷退座）快捷键；左侧人员列表超过 `120` 人自动启用分页窗口展开；移除已废弃的 `SeatingRulesDialog.vue`。
  3. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) & [VenueH5PublishDialog.vue](apps/admin-web/src/venue/VenueH5PublishDialog.vue)：将「会场管理 → 发布到 H5 预览」更名为「会场快速预览 H5」并补充引导文案，明确正式分座发布统一在「3. 排座与发布」执行。
  4. [seating-rules-v1.test.ts](apps/admin-web/tests/seating-rules-v1.test.ts)：新增新版会场草稿同步时失效引用检出与自动裁剪单元测试。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 61 文件 402/402、`npm run build`、`npm run test:sites` 4/4）与 `python3 docs/scripts/check_docs.py`（45 份 Markdown）全部通过；真实浏览器（`1440×900`）复验「会场快速预览 H5 → 2. 规则编排试排预览 → 3. 排座与发布锁定/撤销/重做」全流程 `0` 控制台报错（注：本机 `:8080` 运行的旧版后端 `/rules` 返回 `404` 并按预期降级本地缓存；「会场管理」下拉菜单在左栏内左侧边缘略有视觉裁切）。

### 2026-12-03 · 规则画布直选、顶栏徽标预加载与批量/筛选交互优化（`feat/seating-rules-platform`）

- `apps/admin-web`：
  1. [SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue) & [SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)：为 `SeatingCanvas2D` 新增 `tablePickMode` 与 `selectEntity` 事件，在规则编排选桌模式下叠加透明旋转桌台热区，支持直接点击 2D 桌台中心或席位双命中整桌（排座工作台单席点选与拖拽互换保持不变）。
  2. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：`seatingWorkspace` 在登录后即加载只读概览，使「1. 会场搭建 N席 | 2. 规则编排 N条 | 3. 排座与发布 已排/总席」三步徽标在首屏即完整可见。
  3. [SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)：左栏新增「全启用 / 全暂停 / 清空」批量管理；右栏冲突诊断新增「全部 / 阻断 / 提醒」筛选胶囊，点击「画布定位」同步选中左栏对应规则卡；支持 `Esc` 键快捷取消试排预览。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 61 文件 401/401、`npm run build`、`npm run test:sites` 4/4）与 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（`1440×900`）复验首屏三步徽标、2D 桌台中心点击增减、全暂停/全启用、冲突分级筛选与联动选中、`Esc` 取消试排预览均 `0` 控制台报错。

### 2026-12-02 · 全链路运营交互对齐（`1. 会场搭建 → 2. 规则编排 → 3. 排座与发布`）（`feat/seating-rules-platform`）

- `apps/admin-web`：
  1. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：顶栏主流程调整为 `1. 会场搭建（席位徽标）→ 2. 规则编排（规则条数徽标）→ 3. 排座与发布（已排/总席徽标）`，并在「1. 会场搭建」资源操作区新增「下一步：规则编排 →」直达入口。
  2. [seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts) & [seating-rules-v1.test.ts](apps/admin-web/tests/seating-rules-v1.test.ts)：新增 `summarizeRulePlain`（规则卡一句话业务摘要）与 `estimateTrialConflictDelta`（试排前后冲突变化估算）。
  3. [SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)：统一运营业务语言（「必须满足（红线）/ 尽量满足（偏好）」「第 N 顺位」「同时满足所有条件 / 满足任意一条」）；左栏规则卡展示一句话摘要与「复制」按钮；空方案支持一键绑定当前会场草稿创建方案，会场草稿更新同步提示；无 `ZONE` 分区时提供「前往会场搭建划分区 →」直达；画布点击选座/选桌提供实时提示与反馈；试排预览条展示「冲突 X → Y」对比及「应用并去排座 →」直达按钮。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 61 文件 401/401、`npm run build`、`npm run test:sites` 4/4）与 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（`1440×900`）复验 `1. 会场搭建 → 2. 规则编排 → 3. 排座与发布` 全链路跳转、规则复制、2D 画布点选增减桌台、清空未锁定试排预览（`冲突 5 → 1`）均 `0` 控制台报错。

### 2026-12-02 · 排座规则原子批量执行、复合条件与工作台统一（`feat/seating-rules-platform`）

- `services/api`（由本机 `codex-cli` 开发并经 `verify-mysql.sh` 实测通过）：
  1. [SeatingContracts.java](services/api/src/main/java/com/seating/venue/seating/SeatingContracts.java)、[SeatingAdjustment.java](services/api/src/main/java/com/seating/venue/seating/SeatingAdjustment.java) & [SeatingRepository.java](services/api/src/main/java/com/seating/venue/seating/SeatingRepository.java)：新增 `BatchAssignSeats` 原子批量分配命令（单次上限 5,000 条，支持 `clearUnlocked` 清空未锁定席位并保留已锁定席位与停用状态），整批在单事务内校验并落盘，仅递增 1 次 `planRevision`、写入 1 条幂等回执与 1 条审计记录；任一条目冲突整批 422 回滚、零半批写入。
  2. [SeatingIntegrationTest.java](services/api/src/test/java/com/seating/venue/seating/SeatingIntegrationTest.java)：新增 `BatchAssignSeats` 批量成功与幂等重放、`clearUnlocked=true` 保留锁定席位重排、锁定/禁用/重复条目整批回滚 3 项 HTTP 集成测试。
- `apps/admin-web`（高自定义 × 高性能 × 易用性统一）：
  1. [seating-types.ts](apps/admin-web/src/seating/seating-types.ts) & [seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts)：新增 `MATCH` 复合条件选择器（支持 `department`/`title`/`vipLevel`/`status` 多条件 `ALL`/`ANY` 组合与 `countSelectorMatches`）、3 套开箱即用 `RULE_SCENARIO_PRESETS`（礼宾前排型/部门聚拢型/避让隔离型）、`planRuleSetAssignments` `clearUnlocked` 预览支持，以及 `evaluateRuleHits` 预建 `seatsByEntityId`/`peopleById` `O(N)` 索引优化。
  2. [useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts)、[SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue) & [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)：`runRuleSetBasedAssign` 优先调用单次 `BatchAssignSeats` 原子命令（旧版服务自动降级）；规则编排页新增「一键场景预设」、`MATCH` 条件编辑器与「清空未锁定重排」试排预览；排座工作台「一键智能补排」默认接入 `rule-set`（按规则编排分座），并统一「规则编排 / 冲突 N」入口。
  3. [seating-rules-v1.test.ts](apps/admin-web/tests/seating-rules-v1.test.ts) & [seating-scale.test.ts](apps/admin-web/tests/seating-scale.test.ts)：新增 `MATCH` 选择器、场景预设、`clearUnlocked` 重排及 5,000 席 `RuleSetV1` `O(N)` 性能基线测试。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 61 文件 401/401、`npm run build`、`npm run test:sites` 4/4）、`services/api`（`bash services/api/scripts/verify-mysql.sh` 111 运行通过、0 失败、2 既有跳过）及 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（`1440×900`）复验「一键场景预设 → `MATCH` 复合条件实时命中 → 清空未锁定重排预览 → 排座工作台统一入口」均 `0` 控制台报错。

### 2026-12-02 · 独立排座规则编排平台与服务端 RuleSetV1 持久化（`feat/seating-rules-platform`）

- `apps/admin-web`（独立规则编排工作区与引擎）：
  1. [seating-types.ts](apps/admin-web/src/seating/seating-types.ts) & [seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts)：新增 `RuleSetV1` DSL（`schemaVersion=1`，支持 `HARD`/`SOFT` 分层、`priorityTier` 与 `weight`），覆盖 6 类核心模板（`FIXED_SEAT`、`RESTRICT_DOMAIN`、`VIP_FRONT_TABLES`、`CLUSTER_BY_DEPARTMENT`、`AVOID_PAIRS`、`RESERVED_SEAT_POLICY`），提供旧版 `SeatingRuleConfig` 双向无损迁移、实时命中范围计算（`evaluateRuleHits`）、确定性冲突诊断（`evaluateRuleSetConflicts`）、`planRuleSetAssignments` 与 `parseRuleSetV1Json` 导入校验。
  2. [SeatingRulesWorkspace.vue](apps/admin-web/src/seating/SeatingRulesWorkspace.vue)、[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue) & [main.ts](apps/admin-web/src/main.ts)：新增三栏式独立规则编排工作区（左：模板库与优先级清单；中：2D/3D 绿框命中与红框冲突预览画布；右：参数编辑器与可定位冲突诊断），支持顶栏 `会场搭建 | 排座工作台 | 规则编排` 切换与 `/seating-rules`、`?tab=rules` URL 双向同步；完成 UI/交互巡检抛光（移除重复 2D/3D 切换按钮、修正「试排预览」按钮对比度、修复左栏横向溢出/卡片裁切与右栏「画布定位」按钮拉伸），并新增「试排预览（预览→确认应用/取消）」与规则集 JSON 导入导出。
  3. [seating-api.ts](apps/admin-web/src/seating/seating-api.ts) & [useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts)：对接 `GET/PUT /api/v2/events/{eventId}/plans/{planId}/rules` 与 `POST .../rules/validate`，后端未启用时透明降级 `localStorage` 会话缓存，并采用 `computed` 双向投影消除异步 watcher 覆盖竞态。
  4. [seating-rules-v1.test.ts](apps/admin-web/tests/seating-rules-v1.test.ts)：新增 `RuleSetV1` 迁移、分区/固定席命中预览、冲突诊断、优先级试排与 JSON 导入校验单元测试。
- `services/api`（由本机 `codex-cli` 开发并经集成测试验证）：
  1. [V13__seating_plan_rules.sql](services/api/src/main/resources/db/migration/V13__seating_plan_rules.sql)：新增 `seating_plan_rule_set` 与 `seating_rule_command_result` 表。
  2. `com.seating.venue.seating`：新增 `SeatingRuleContracts`、`SeatingRuleRepository`、`SeatingRuleService`、`SeatingRuleDefinition`、`SeatingRuleDiagnostics` 并扩展 [SeatingController.java](services/api/src/main/java/com/seating/venue/seating/SeatingController.java)，实现权限校验、乐观锁（409）、幂等重放、白名单与人员/场景引用校验（422）及冲突干跑预检；新增 [SeatingRuleIntegrationTest.java](services/api/src/test/java/com/seating/venue/seating/SeatingRuleIntegrationTest.java)。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 61 文件 398/398、`npm run build`、`npm run test:sites` 4/4）、`services/api`（`bash services/api/scripts/verify-mysql.sh` 108 项运行通过、2 项既有跳过、`SeatingRuleIntegrationTest` 4/4 通过）及 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（`1440×900`）复验 `http://127.0.0.1:5173/seating-rules` 登录、6 类模板添加与参数编辑、2D 绿框命中/红框冲突高亮及 `.rules-banner` 提示均 `0` 控制台报错（注：浏览器联调时本机旧版后端进程未重启，`/rules` 返回 404 并按预期降级本地缓存）。

### 2026-12-02 · 会场搭建与排座平台架构拆解及大场性能优化（`refactor/venue-seating-arch-and-perf`）

- `apps/admin-web`（2D/3D 与大场性能）：
  1. `VenueRoomCanvas.vue` & [SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)：`#svg-overlay` 透传当前视口世界包围盒 `bounds`；排座 2D 画布新增 `O(1)` `seatById` 映射消除悬停/拖拽线性查找，超过 `150` 席时启用视口裁剪（保留选中/高亮/互换席位），超过 `300` 席时省略冗余 `<title>` SVG 子节点。
  2. [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue) & `venue-three-engine.ts`：`sceneView3D` 移除对单席选中的多余依赖（由 `threeSelection` 增量同步），避免 2D 点选触发全场 3D 重投影并保持 3D 切换按钮可用；`venue-three-engine` 选中实体过滤改用 `Set` 查找。
  3. [seating-scale.test.ts](apps/admin-web/tests/seating-scale.test.ts)：新增 5,000 席（500 桌 × 10 席 + 5,000 人）合成大场投影、部门统计、规则冲突核对与规则试排基线单测。
- `apps/admin-web`（高内聚模块化拆分）：
  1. 从 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 抽离 [useVenueShowcase.ts](apps/admin-web/src/venue/useVenueShowcase.ts)、[useVenueSpatialPanel.ts](apps/admin-web/src/venue/useVenueSpatialPanel.ts) 与 [useVenueArrangeActions.ts](apps/admin-web/src/venue/useVenueArrangeActions.ts)。
  2. 从 `VenueRoomCanvas.vue` 抽离 `useVenueObjectContextMenu.ts`；从 [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue) 抽离 [SeatingRightPanel.vue](apps/admin-web/src/seating/SeatingRightPanel.vue)。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 60 文件 394/394、`npm run build`、`npm run test:sites` 4/4）及 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（PC `1440×900`）复验「百至万人案例」、空间检查定位与回焦、选中同类、排座 2D 悬停/点选、`SeatingRightPanel` 与 `3D 观察` 切换均 `0` 控制台与 HTTP 报错；本机未安装 Maven 未执行 `verify-mysql.sh`。

### 2026-12-02 · 分座规则冲突诊断、工作台定位与场景说明弹窗拆解（`feat/seating-rule-diagnostics`）

- `apps/admin-web`：
  1. [seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts) & [seating-rules.test.ts](apps/admin-web/tests/seating-rules.test.ts)：扩展 `evaluateRuleConflicts`，在桌台部门绑定与同桌避让之外增加 VIP 落在前 N 桌之外的规则冲突检测，并补充对应单元测试。
  2. [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue) & `SeatingRulesDialog.vue`（已于后续迭代移除）：工作台顶部工具栏实时展示 `分座规则 · 冲突 N` 提示状态；规则弹窗每条冲突新增 `定位该桌` 按钮，点击后关闭弹窗并在画布直接选中对应桌台席位。
  3. [VenueSceneInfoDialog.vue](apps/admin-web/src/venue/VenueSceneInfoDialog.vue) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：将「场景说明」弹窗从 `ProductionVenue.vue` 拆分为独立组件 `VenueSceneInfoDialog.vue`。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 59 文件 393/393、`npm run build`、`npm run test:sites` 4/4）及 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（PC `1440×900`）复验 `场景说明` 弹窗、`分座规则 · 冲突 2` 实时更新及 `定位该桌` 选中席位均 `0` 控制台与 HTTP 报错；本机未安装 Maven 未执行 `verify-mysql.sh`。

### 2026-12-02 · 分座规则同桌避让、按方案持久化与 H5 弹窗拆解（`feat/seating-rules-avoid-and-h5-dialogs`）

- `apps/admin-web`：
  1. [seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts)、`SeatingRulesDialog.vue`、[useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts) & [seating-rules.test.ts](apps/admin-web/tests/seating-rules.test.ts)：在分座规则弹窗补齐「同桌避让部门组合」增删配置与规则摘要计数，并新增 `loadPlanRules` / `savePlanRules` 按 `planId` 自动持久化与安全回退单测。
- `apps/h5-web`：
  1. [App.vue](apps/h5-web/src/App.vue)、[H5PublishDialog.vue](apps/h5-web/src/components/H5PublishDialog.vue) & [H5BindDraftDialog.vue](apps/h5-web/src/components/H5BindDraftDialog.vue)：抽离「发布为正式查座版本」与「从会场草稿创建排座方案」弹窗组件。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 59 文件 393/393、`npm run build`、`npm run test:sites` 4/4）、`apps/h5-web`（`npm run check`、`npm test` 4 文件 13/13、`npm run build`）及 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器双端（PC `1440×900` 避让增删、6 项冲突实时检出、刷新持久化与归零；H5 `390×844` 双弹窗回归）均 `0` 控制台与 HTTP 报错；本机未安装 Maven 未执行 `verify-mysql.sh`。

### 2026-12-02 · 架构拆分、会场搭建抛光与排座拖拽/轻量分座规则（`refactor/venue-h5-modularization`、`fix/venue-editing-ux-polish`、`feat/seating-dnd-and-rules`）

- `apps/admin-web` & `apps/h5-web`（架构与代码质量）：
  1. 拆解超大组件：从 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 抽离 [VenueShowcaseDialog.vue](apps/admin-web/src/venue/VenueShowcaseDialog.vue) 与 [VenueH5PublishDialog.vue](apps/admin-web/src/venue/VenueH5PublishDialog.vue)；从 [App.vue](apps/h5-web/src/App.vue) 抽离 [H5LoginGate.vue](apps/h5-web/src/components/H5LoginGate.vue) 与 [H5StatsDialog.vue](apps/h5-web/src/components/H5StatsDialog.vue)。
- `apps/admin-web`（会场搭建编辑 UI/交互）：
  1. `VenueRoomCanvas.vue`、[VenueSelectionSummary.vue](apps/admin-web/src/venue/VenueSelectionSummary.vue) & [VenueSpatialReportDialog.vue](apps/admin-web/src/venue/VenueSpatialReportDialog.vue)：开启 2D 标尺时鸟瞰小地图自动上移 `32px` 避让底部刻度；修复右栏 `分配上下文未加载` 单字孤行折行；优化空间检查说明文案。
- `apps/admin-web`（排座拖拽与轻量分座规则）：
  1. [seating-rules.ts](apps/admin-web/src/seating/seating-rules.ts)、`SeatingRulesDialog.vue` & [seating-rules.test.ts](apps/admin-web/tests/seating-rules.test.ts)：新增轻量分座规则引擎（桌台部门绑定、VIP 前排桌数、同部门聚拢与避让规则）、实时规则冲突核对及一键按规则试排。
  2. [SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue) & [useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts)：支持未排人员拖放至空席入座及已排未锁定席位拖拽互换；左栏明确区分「当前方案会场」与「会场搭建草稿」。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（59 文件 392/392 通过）、`npm run build`、`npm run test:sites`（4/4 通过）、`apps/h5-web`（4 文件 13/13 通过）及 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（`1440×900`）复验标尺避让、规则弹窗冲突核对及 2D 拖拽互换均 `0` 报错。另实测 `GET /api/v2/events/venue-event-a/scene-drafts/draft-h5-demo` 返回 `422 INVALID_JSON`（本地夹具草稿结构差异）；`2D` 画布合成右键在当前测试未触发自定义菜单（底部快捷条可用）；本机未安装 Maven 未执行 `verify-mysql.sh`。

### 2026-12-02 · 会场搭建、排座工作台与 H5 查座端 UI/交互全面巡检优化（`fix/ui-ux-audit-pc-h5`）

- `apps/admin-web`：
  1. `VenueRoomCanvas.vue`：将 `清除测量` 按钮移入左上测距浮层 `.measure-note` 内，消除两点测距后顶部工具栏折行跳变；将 `.zone-jump-bar.below-review-tools` 顶部间距调至 `58px`，避免与上方测量工具条重叠。
  2. [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue) & [SeatingTableCardsDialog.vue](apps/admin-web/src/seating/SeatingTableCardsDialog.vue)：仅在 3D 观察模式向 `VenueSceneViewport` 传入 `readonly`（消除 `只读2D` 矛盾文案）；仅在选中人员与当前席位不同时展示 `选中其所在席位` 按钮；加宽桌签预览筛选框并显式重置 `.seat-code` 字号与外边距，解决被全局样式拉高至 95px 的行距异常。
- `apps/h5-web`：
  1. [seating-projection.ts](apps/h5-web/src/lib/seating-projection.ts) & [seating-projection.test.ts](apps/h5-web/tests/seating-projection.test.ts)：`computeLegendCounts` 与 `seatMatchesLegendFilter` 的 `VIP` 口径涵盖已锁定的 VIP 席位，修复 `VIP 0` 计数与筛选空结果问题。
  2. `H5Canvas2D.vue` & [H5Canvas3D.vue](apps/h5-web/src/components/H5Canvas3D.vue)：2D 入口标签上移避开入口圆点、`我的座位` 标签上移避开桌心文字；3D 浮动标牌按标签半宽向左安全夹紧，避免被右侧悬浮操控条遮挡。
  3. [H5SeatSheet.vue](apps/h5-web/src/components/H5SeatSheet.vue) & [App.vue](apps/h5-web/src/App.vue)：移动端底部抽屉限制 `max-height: min(44dvh, 336px)` 并收起换座对照模式下的冗余卡片，防止遮挡右侧工具栏；取消换座时恢复源席位选中；方案操作后同步顶部下拉框修订号 `syncPlanSummary`；补充深色模式「我的座位」胶囊/按钮配色。
- **实测与限制**：`apps/admin-web`（`npm run check`、`npm test` 58 文件 390/390、`npm run build`、`npm run test:sites` 4/4）、`apps/h5-web`（`npm run check`、`npm test` 4 文件 13/13、`npm run build`）及 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器双端（PC `1440×900` & H5 `390×844`）复验均 `0` 控制台与 HTTP 错误；本机未安装 Maven 未执行 `verify-mysql.sh`。

### 2026-12-02 · H5 查座端同步会场要素、点桌批量锁定与状态栏（`feat/h5-seating-sync`）

- `apps/h5-web`：
  1. [seating-projection.ts](apps/h5-web/src/lib/seating-projection.ts) & [seating-projection.test.ts](apps/h5-web/tests/seating-projection.test.ts)：新增 `summarizeTableSeats`、`findTableLockTargets` 与 `pickRepresentativeTableSeat` 纯函数及单元测试，同步 PC 端整桌汇总与非禁用席位批量锁定规则。
  2. `H5Canvas2D.vue`：区分渲染 `EMERGENCY_EXIT`（紧急出口）与 `NO_PLACEMENT`（禁排区），缩略全览下上移 `SCREEN` 标签避免与 `STAGE` 重叠，并支持点击桌体中心（`hitTableAt`）自动选中代表席位。
  3. [H5SeatSheet.vue](apps/h5-web/src/components/H5SeatSheet.vue) & [App.vue](apps/h5-web/src/App.vue)：方案态底部卡片展示本桌汇总并支持 `锁定整桌`/`解锁整桌`；切换发布态/方案态及跨区选座时同步底部状态栏与分区过滤；全场上座率统计弹窗明确区分已排、空闲可排、锁定与停用席位数量。
- **实测与限制**：`apps/h5-web` 执行 `npm run check`、`npm test`（4 文件 13/13 通过）与 `npm run build` 全部通过；真实浏览器（`127.0.0.1:5174/#event=venue-event-a`，`390×844`）复验标签防重叠、点桌选中、整桌锁定/解锁、统计弹窗及模式切换状态栏同步均 `0` 控制台与 HTTP 报错。

### 2026-12-01 · 排座整桌锁定、桌签检索与 H5 查座直达入口

- `apps/admin-web`：
  1. [seating-projection.ts](apps/admin-web/src/seating/seating-projection.ts)、[useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts) & [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)：新增整桌批量锁定/解锁（`findTableLockTargets` / `setTableLock`），按桌筛选非禁用席位顺序下发 `SetSeatLock` 命令；[SeatingTableCardsDialog.vue](apps/admin-web/src/seating/SeatingTableCardsDialog.vue) 补充桌名/嘉宾/部门关键词筛选。
  2. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) & [SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)：在 `正式发布与版本` 卡片头部新增 `打开 H5 查座端` 链接，存在发布版本时直达对应活动 H5 查座入口。
  3. `VenueRoomCanvas.vue` & [VenueThreeToolbar.vue](apps/admin-web/src/venue/VenueThreeToolbar.vue)：存在旋转手柄时优先将尺寸标签置底避免重叠，并允许 3D 工具条窄屏换行。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（58 文件 390/390 通过）、`npm run build`、`npm run test:sites`（4/4 通过）与 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（`127.0.0.1:5173/venue`，`1440×900`）复验整桌锁定/解锁及 H5 链接属性均 `0` 控制台与 HTTP 报错；`127.0.0.1:5174` H5 服务未启动、本机未安装 Maven 未执行 `verify-mysql.sh`。

### 2026-12-01 · 基于新版会场的排座工作台与 2D/3D 底座统一（`codex/seating-iteration`）

- `apps/admin-web`：
  1. 新增 `src/seating/`（[seating-types.ts](apps/admin-web/src/seating/seating-types.ts)、[seating-api.ts](apps/admin-web/src/seating/seating-api.ts)、[seating-projection.ts](apps/admin-web/src/seating/seating-projection.ts)、[seating-export.ts](apps/admin-web/src/seating/seating-export.ts)、[useSeatingWorkspace.ts](apps/admin-web/src/seating/useSeatingWorkspace.ts)、[SeatingCanvas2D.vue](apps/admin-web/src/seating/SeatingCanvas2D.vue)、[SeatingWorkspace.vue](apps/admin-web/src/seating/SeatingWorkspace.vue)、[SeatingTableCardsDialog.vue](apps/admin-web/src/seating/SeatingTableCardsDialog.vue)）：对接 Java 后端 `/api/v2/events/{eventId}` 分座与发布契约，支持绑定会场草稿新建方案、人员检索筛选、2D 点选空席即排/换座/锁定/禁用、整桌按部门一键补排、VIP 优先/同部门聚拢自动补排、409 冲突重载与丢响应查回、排座名单 CSV 导出、桌签打印预览及不可变正式版本发布。
  2. `VenueRoomCanvas.vue`、`VenueCursorHud.vue` & `venue-three-engine.ts`：统一 2D 画布底座（`hideSeats`、`customSelectedBounds` 与 `#svg-overlay` 插槽）与 3D 席位四态同源着色通道（`occupiedSeats`/`disabledSeats`/`lockedSeats`），修复 SVG 席位焦点原生轮廓按世界坐标放大的显示异常。
  3. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、[useVenueDraft.ts](apps/admin-web/src/venue/useVenueDraft.ts)、`App.vue`（已于 2026-12-13 随原型移除） & [styles.css](apps/admin-web/src/styles.css)：新版 `/venue` 顶栏接入「会场搭建 | 排座工作台」切换并移除旧版原型导流链接；旧版 `/` 原型顶部增加前往 `/venue` 的非阻断迁移提示条。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（58 文件，含新增 [seating-projection.test.ts](apps/admin-web/tests/seating-projection.test.ts)）、`npm run build`、`npm run test:sites`（4/4 通过）与 `python3 docs/scripts/check_docs.py` 全部通过；真实浏览器（`127.0.0.1:5173/venue`，`1440×900`）复验排座加载、2D 点选空席即排、3D 席位着色、桌签预览及切回会场搭建均 `0` 控制台与 HTTP 报错；`services/api/scripts/verify-mysql.sh` 因本机未安装 Maven 未执行。

### 2026-12-01 · 会场搭建与编辑性能优化、架构拆分及交互补齐

- `apps/admin-web`：
  1. `VenueCursorHud.vue` & `VenueRoomCanvas.vue`：新增 2D 画布实时光标米制坐标 HUD（`data-cursor-coords`）与标尺轴向动态游标刻度线，并以 `rAF` 节流独立更新，避免 60–120Hz 指针移动触发主画布全量重渲染；缓存 `drawnEntityBoxes` 与 `stationaryTableBoxes`，减少缩放/悬停/拖拽每帧的重复包围盒计算。
  2. `VenueCanvasLabels.vue`：移除 `watch` 的 `{ deep: true }` 深度遍历，降低百人/千桌场景状态更新开销。
  3. [venue-arrange-helpers.ts](apps/admin-web/src/venue/venue-arrange-helpers.ts) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：抽离水平居中、中轴镜像复制规划与同类物品筛选纯函数模块并补充单元测试（[venue-arrange-helpers.test.ts](apps/admin-web/tests/venue-arrange-helpers.test.ts)）。
  4. [VenueObjectContextMenu.vue](apps/admin-web/src/venue/VenueObjectContextMenu.vue)、[ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) & [VenueShortcutDialog.vue](apps/admin-web/src/venue/VenueShortcutDialog.vue)：右键菜单补齐单选「沿中轴镜像复制」与「阵列…」入口；支持 `Backspace` 删除（复用同源锁定与引用守卫）及 `Ctrl/⌘ + A` 全选当前可见物品，并同步快捷键说明弹窗。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（57 文件 385/385 通过）、`npm run build`、`npm run test:sites`（4/4 通过）与 `python3 docs/scripts/check_docs.py` 全部通过；`npm run test:e2e` 与隔离 MySQL 后端测试 `verify-mysql.sh` 未在本轮执行。

### 2026-11-29 · 正式会场视效与空间辅助连续迭代（视线扇区、3D 主题、净距预警与导出图例）

- `apps/admin-web`：
  1. `VenueRoomCanvas.vue`：2D 单选 `STAGE`/`SCREEN` 时叠加经房间边界参数裁剪的 `±45°`/`±60°` 视线扇区与首排 `1.8m` 净距参考线（不溢出画布留白区）。
  2. [venue-three-environment.ts](apps/admin-web/src/venue/venue-three-environment.ts)、`venue-three-engine.ts`、[VenueThreeToolbar.vue](apps/admin-web/src/venue/VenueThreeToolbar.vue)、[VenueSceneViewport.vue](apps/admin-web/src/venue/VenueSceneViewport.vue) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：新增 3D 轻量化漫反射主题切换（`日间明亮`/`深蓝会务`/`暖色宴会`，原位更新材质不重置机位）与标准画质下 `大屏` 正面 `CanvasTexture` 活动标题投影（无实时阴影/HDR/后处理）。
  3. [venue-clearance.ts](apps/admin-web/src/venue/venue-clearance.ts) & `VenueRoomCanvas.vue`：在 2D 拖拽或试放靠近 `ENTRANCE`（1.2m）、`EMERGENCY_EXIT`（1.5m）、`CHANNEL`（0.6m）及相邻桌组（`<1.2m` 通行偏窄 / `<1.5m` 服务道）时实时绘制净距预警框/标尺与底部拖拽提示，仅作只读辅助提示，不阻断合法提交。
  4. `VenueRoomCanvas.vue`：选中 `SCREEN` 时按屏幕高度叠加 `2H` 最近视距弧与 `6H` 清晰视距弧；选中 `CAMERA_SPOT` 时绘制到最近舞台/主屏的拍摄视轴线并检测是否被 `COLUMN` 遮挡。
  5. [VenueSelectionShortcuts.vue](apps/admin-web/src/venue/VenueSelectionShortcuts.vue) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：单选快捷“更多”菜单新增 `沿中轴镜像复制`，按房间水平中线 `width / 2` 复制并同步镜像斜向朝向角，便于搭建左右对称辅屏与双翼席位。
  6. [venue-export.ts](apps/admin-web/src/venue/venue-export.ts)：2D 导出矢量平面图区分 `EMERGENCY_EXIT`/`NO_PLACEMENT`/`CHANNEL` 色板并标注空间要素名称，底部补充统一图例栏与单位说明。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（57 文件，含新增 `venue-clearance.test.ts` 与 `venue-export.test.ts`）、`npm run build`、`npm run test:sites`（4/4 通过）与 `python3 docs/scripts/check_docs.py`；并经真实浏览器在 `/venue` 复验 2D 视线扇区、3D 主题/大屏标题与 2D 拖拽净距预警（`0` 控制台报错）；`npm run test:e2e` 未执行。

### 2026-11-29 · 会场编辑与历史回退后端优化

- 批量编辑复用物品的席位坐标。会议布局各档密度共用障碍边界。
- 历史回退按稳定身份索引锁定检查，先分页取操作位置再读取审计快照，修复大草稿因 MySQL 排序缓冲不足而回退失败。相邻自包含快照原文一致时复用解码结果。基准及限制见[技术迭代路线](docs/planning/技术迭代路线.md)。

### 2026-11-29 · 正式会场物品库等比俯视缩略图、2D/3D 物品细节与 3D 交互体验打磨

- `apps/admin-web`：
  1. [venue-preset-thumbnail.ts](apps/admin-web/src/venue/venue-preset-thumbnail.ts)、[VenuePresetThumbSvg.vue](apps/admin-web/src/venue/VenuePresetThumbSvg.vue) & [VenuePresetLibrary.vue](apps/admin-web/src/venue/VenuePresetLibrary.vue)：为正式会场物品库与「我的常用」卡片引入等比俯视矢量缩略图（含圆桌/长桌/U 型/课桌/剧院/沙发席位点与舞台/大屏/讲台/音控/机位细节），修复窄卡尺寸换行溢出、`讲台` 缩略图被撑宽及 `×` 移除角标遮挡。
  2. [venue-model.ts](apps/admin-web/src/venue-model.ts) & [room-object-projection.ts](apps/admin-web/src/room-object-projection.ts)：修复 `大屏` 共面 Z-fighting，补全顶部亮蓝饰条、内嵌发光屏面、舞台前沿收边、圆桌转盘与中心饰盘、宽长桌桌旗、贵宾沙发靠枕、讲台话筒与座椅顶框；优化 3D 悬停/选中态混色策略以保留暗色结构件材质层次，并为 3D 席号增加白色外描边并微抬高度以提升可读性。
  3. [venue-three-environment.ts](apps/admin-web/src/venue/venue-three-environment.ts)、`venue-three-engine.ts`、[VenueThreeToolbar.vue](apps/admin-web/src/venue/VenueThreeToolbar.vue) & [VenueSceneViewport.vue](apps/admin-web/src/venue/VenueSceneViewport.vue)：优化 3D 房间地面/踢脚线/墙面通透度、空间要素常驻边框、出入口方向箭头及主通道中心线，移除调试坐标轴；新增 3D 物品与空间要素悬停高亮、双击聚焦、`所选对象` 机位联动空间要素、`入口人眼` 构图优化、`OrbitControls` 阻尼平滑拖动，并修复 `定位所选` 后缩小导致远端围墙被 `camera.far` 裁切变白的问题；紧凑工具栏内边距并消除后端文案重复前缀。
  4. [VenueObjectGlyph.vue](apps/admin-web/src/venue/VenueObjectGlyph.vue)、`VenueFeatureGlyph.vue`、`VenueRoomCanvas.vue`、[VenueDisplayMenu.vue](apps/admin-web/src/venue/VenueDisplayMenu.vue) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：为 2D 物品与空间要素补充悬停高亮，将椅背朝向弧线扩展至长桌/课桌/U 型/剧院式，补充 2D 舞台台阶、长桌桌旗、讲台、贵宾沙发靠枕、出入口箭头与通道中心线；优化 2D 窄件 `已锁` 角标外移、单选尺寸标注避让邻近物品、`画布显示` 浮层紧凑化、顶栏 `当前活动` 留白、右栏空间要素副标题与 3D 底部快捷条回显。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（55 文件 376/376 通过，含新增 `venue-preset-thumbnail.test.ts`）、`npm run build`、`npm run test:sites`（4/4 通过）与 `python3 docs/scripts/check_docs.py`；并经真实浏览器在 `/venue` 复验物品库、2D 悬停/细节与 3D 悬停/双击聚焦/定位后缩放拖动（`0` 控制台报错）；`npm run test:e2e` 未执行。

### 2026-11-29 · 空间要素返回入口、场景对象单行工具栏与桌型按钮对齐

- `apps/admin-web`：
  1. [VenueFeatureList.vue](apps/admin-web/src/venue/VenueFeatureList.vue) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：为 `空间要素` 面板标题栏增加 `返回` 按钮与 `空间要素` 激活高亮态；将 `场景对象` 下的 `全选搜索结果` / `清空选择` 调整为单行双列排布。
  2. [VenueTableForm.vue](apps/admin-web/src/venue/VenueTableForm.vue)：将 `预览席位配置` / `还原席位配置` 改为等宽双列对齐，与检视器其它操作按钮保持一致。
  3. `VenueRoomCanvas.vue`：将 `Z · {depth} 米` 轴注移至房间左下角，避免在 `1280×720` 等视口下被右下角鸟瞰小地图遮挡。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`、`npm run build`、`npm run test:sites` 与 `python3 docs/scripts/check_docs.py`；并经真实 Chrome `1280×720` / `1440×900` 复验。

### 2026-11-28 · 会场工作台顶栏、左栏卡片、悬浮条与检视器细节自查精修

- `apps/admin-web`：
  1. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：放宽顶栏活动选择器宽度（`clamp(200px, 24vw, 320px)`）并增加 `当前活动` 标签顶部留白；修复空间要素副标题 `featureId` 截断尾部残留 `-` 的问题；提升右侧检视器禁用态警示按钮对比度。
  2. [VenuePlacementForm.vue](apps/admin-web/src/venue/VenuePlacementForm.vue) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：左栏放置区已有顶部 `取消` 时隐藏表单内重复的 `取消放置` 按钮。
  3. [VenuePresetLibrary.vue](apps/admin-web/src/venue/VenuePresetLibrary.vue)：微调双列卡片标题字号、内边距与 `我的常用` 移除按钮 `×` 位置，减少窄栏断行与边框拥挤。
  4. `VenueMinimap.vue` & [VenueSelectionShortcuts.vue](apps/admin-web/src/venue/VenueSelectionShortcuts.vue)：将 `.venue-minimap.with-bottom-tools` 样式内置到小地图组件并收紧快捷栏按钮间距，解决多选悬浮条与鸟瞰小地图重叠及 `1440×900` 孤立换行问题。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`、`npm run build`、`npm run test:sites` 与 `python3 docs/scripts/check_docs.py`；并经真实 Chrome `1440×900` 与 `1280×720` 复验。

### 2026-11-28 · 空间要素画布落点、快捷锁定/解锁与多选旋转一步直存

- `apps/admin-web`：在 [useVenueDraft.ts](apps/admin-web/src/venue/useVenueDraft.ts) 与 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 减少高频低风险操作的二步确认打断：
  1. 从左侧 `物品库 → 空间与动线` 在 2D 画布点击落点放置空间要素（`placeFeatureAtCanvas`）时，预览校验通过后直接提交保存（不再弹出 `确认空间要素 → 确认保存`）。
  2. 快捷操作中的 `锁定物品`、`解锁物品`、提示条 `立即解锁` 与多选快捷旋转（`openShortcutBatch`）改为直接提交保存；破坏性 `删除` 操作仍保留预览确认。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成 `柱体` 画布一点直存、`02号长桌` 一键锁定、以及拖拽提示条 `立即解锁` 一键解锁（全程零确认弹窗，`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 精修左栏「按坐标精确放置」溢出裁切与「我的常用」通栏卡片布局

- `apps/admin-web`：
  1. [VenuePlacementForm.vue](apps/admin-web/src/venue/VenuePlacementForm.vue) & [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：为 `.library-placement-controls`、`#venue-library-placement`、`.numeric-placement`、`.numeric-placement-bar` 与 `.coordinates` 补齐 `min-width: 0`、`max-width: 100%` 及紧凑输入框内边距，修复窄屏左栏下长标题顶出 `取消` 按钮与 `Z 坐标（米）` 右半边被裁切的问题。
  2. [VenuePresetLibrary.vue](apps/admin-web/src/venue/VenuePresetLibrary.vue)：保持 `我的常用` 与 `桌椅 / 舞台 / 空间` 一致的双列 `.preset-grid` 卡片规范（同步等高与右上角描边 `×` 删除角标），视觉层级统一。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1280×720` 笔记本窄左栏（`192px`）实测确认展开 `按坐标精确放置` 后 `取消`、`X/Z` 输入框与 `我的常用` 卡片均零裁切溢出（`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 收折左侧物品库「按坐标精确放置」表单，避免选卡时挤占物品区

- `apps/admin-web`：在 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 将左侧 `#venue-library-placement` 的数值放置表单收折为紧凑状态条（`放置：<名称>` + `取消` 按钮）与默认折叠的 `▸ 按坐标精确放置`（`<details>`），选卡时不再顶下下方分类页签与物品卡片，同时保留键盘与精准坐标录入及冲突自动展开兜底。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收确认点选物品卡后左栏保持紧凑不跳动，展开 `按坐标精确放置` 可正常输入并取消（`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 扩展课桌/贵宾沙发动态席位配置与「存为常用物品」自定义物品库

- `services/api`：在 [VenueTableLayout.java](services/api/src/main/java/com/seating/venue/model/VenueTableLayout.java) 将 `ConfigureTable` 支持范围由 `ROUND_TABLE / LONG_TABLE` 扩展至 `CLASSROOM`（课桌式）、`VIP_SOFA`（贵宾沙发，1–8 席）并允许 `LONG_TABLE / CLASSROOM` 的 `B 侧席数` 为 `0`（原生兼容 `单排嘉宾席` 与 `双人课桌` 调节）。
- `apps/admin-web`：
  1. [venue-table-form.ts](apps/admin-web/src/venue/venue-table-form.ts) & [VenueTableForm.vue](apps/admin-web/src/venue/VenueTableForm.vue)：适配 `CLASSROOM` 与 `VIP_SOFA` 的席位/尺寸配置表单。
  2. 新增 [venue-custom-presets.ts](apps/admin-web/src/venue/venue-custom-presets.ts)，并在 [VenuePresetLibrary.vue](apps/admin-web/src/venue/VenuePresetLibrary.vue)、[useVenueDraft.ts](apps/admin-web/src/venue/useVenueDraft.ts) 与 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 实现右侧「存为常用物品」及左侧 `物品库 → 常用` 页签（本地持久化、支持删除、点选落位后自动衔接 `ConfigureTable` 应用自定义尺寸/席数/编号）。
- **实测与限制**：`services/api` 隔离 MySQL 8.4 执行 `verify-mysql.sh`（**95/95** 通过）；`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成 `贵宾沙发` 动态改配 `3.2×0.95m / 5 席`、`存为常用物品`，以及从 `常用` 页签点选落位后自动应用 `3.2×0.95m / 5 席`（总席位 `+5`，`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 扩充会场物品库多规格预设及音控台/摄像机位/贵宾沙发/签到台/消防出口

- `contracts/` & `services/api`：在 [venue-draft-api-v2.openapi.json](contracts/venue-draft-api-v2.openapi.json)、[venue-scene-v2.schema.json](contracts/venue-scene-v2.schema.json)、[VenueSceneDocument.java](services/api/src/main/java/com/seating/venue/model/VenueSceneDocument.java) 与 [VenuePlacementCatalog.java](services/api/src/main/java/com/seating/venue/model/VenuePlacementCatalog.java) 扩充 `EntityKind`（新增 `VIP_SOFA` 贵宾沙发、`RECEPTION_DESK` 签到台、`AV_BOOTH` 音控台、`CAMERA_SPOT` 摄像机位）与 `FeatureKind`（新增 `EMERGENCY_EXIT` 消防出口，沿用房间边界校验与可达性规则）；内置物品目录由 8 个扩展至 **19 个预设**（含 `小圆桌` 6 席、`大宴会圆桌` 12 席、`单排嘉宾席` 4 席、`双人课桌` 2 席、`小型舞台`、`大型主舞台`、`超宽主屏` 等）。
- `apps/admin-web` & `apps/h5-web`：在 [VenuePresetLibrary.vue](apps/admin-web/src/venue/VenuePresetLibrary.vue)、[VenueObjectGlyph.vue](apps/admin-web/src/venue/VenueObjectGlyph.vue)、`VenueFeatureGlyph.vue`、`VenueRoomCanvas.vue`（`消防出口` 自动贴墙吸附）、[venue-model.ts](apps/admin-web/src/venue-model.ts)、`H5Canvas2D.vue` 与 [H5Canvas3D.vue](apps/h5-web/src/components/H5Canvas3D.vue) 补齐双端 2D 缩略图/图元及 3D 立体造型。
- **实测与限制**：`services/api` 隔离 MySQL 8.4 执行 `verify-mysql.sh`（**95/95** 通过，含更新后的 [VenueDraftIntegrationTest.java](services/api/src/test/java/com/seating/venue/draft/VenueDraftIntegrationTest.java) 19 预设校验）；`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`apps/h5-web` 执行 `npm run check`、`npm test`（4 文件 12/12 通过）与 `npm run build` 通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成 `贵宾沙发`（+3 席）、`音控台`、`消防出口`（自动贴齐右墙 `X=48m`）2D 落点保存及 3D 视图立体渲染（`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 消除 1280×720 整页滚动条、入口自动贴墙吸附与 3D 快捷返回

- `apps/admin-web`：
  1. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：将 `.venue-product` 设为 `height: 100dvh; overflow: hidden;` 并微收窄笔记本底栏行高（`22px`），彻底消除 `1280×720` 笔记本视口下的页面级滚动条；移除画布底部空选态 `未选择物品` 遮挡白卡片；在 3D 选中快捷条（`.three-selection-shortcut`）同步展示 `只读 · 已锁定` 状态并新增 `返回 2D 编辑` 按钮。
  2. `VenueRoomCanvas.vue`：`clampFeatureCenter` 新增 `ENTRANCE` 自动吸附最近房间墙边逻辑，画布悬停、放置与拖拽入口时自动贴齐四面墙边，避免误触室内触发 `422` 边界校验报错。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1280×720` 视口实测验证零页面滚动条（`1280×720` 严格贴合）、零空选白卡遮挡、室内点击 `入口` 自动贴齐下边界 `Z 31.5 米` 预览（`HTTP 200`）及 3D 快捷条 `返回 2D 编辑`（`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 鸟瞰小地图紧凑化与笔记本屏幕整页布局优化

- `apps/admin-web`：
  1. `VenueMinimap.vue`：收紧小地图卡片内边距（`4px 5px`）、标题栏高度（`18px`、`10px` 字号）及缩略图最大尺寸（`148×88px`），显著减少对画布右下角的遮挡。
  2. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：新增笔记本视口（`max-width: 1440px` / `max-height: 820px` 与 `max-width: 1380px`）自适应紧凑规则，将顶栏高度由 `54px` 收紧至 `46px`、工具栏按钮高度由 `32px` 收紧至 `28px`、二级行与摘要条高度分别收紧至 `26px` / `24px`，并在窄屏笔记本下将左右侧栏由 `208px / 272px` 收窄至 `192px / 248px`，为中间画布释放更多可用宽高。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1280×720` 笔记本视口实测验证顶栏 `46px`、小地图标题 `18px`、侧栏 `192px / 248px`、画布区 `808×531px`、20 个工具按钮零重叠、零横向溢出及 `0` 控制台/HTTP 报错。

### 2026-11-28 · 会场搭建工具栏排版、分区左上角标签、物品库分类页签与候选标题修正

- `apps/admin-web`：
  1. [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)：将 `标准会议布局` 移入二级动作条左端，消除 `1440×900` 下主工具栏折行；将右侧属性栏 `<h2>` 候选名称（`featurePreview` / `placementCandidate`）置于旧选区名称之前，修正预览新要素时标题仍残留旧对象名的问题。
  2. `VenueCanvasLabels.vue` & `VenueFeatureGlyph.vue`：将 `分区（ZONE）` 名称改为左上角内侧对齐（`text-anchor="start"`），避开分区中央桌台标签重叠；内缩空间要素 `已锁` 角标位置避免压线。
  3. [VenuePresetLibrary.vue](apps/admin-web/src/venue/VenuePresetLibrary.vue)：新增 `全部 / 桌椅 / 舞台 / 空间` 分类筛选页签，一键直达 `空间与动线` 预设。
  4. `VenueRoomCanvas.vue`：在画布物品 `accessibleLabel` 中补充 `，已锁定` 状态播报。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成工具栏零折行、分区左上角防重叠标注、`空间` 页签直达及预览 `结构柱 1` 标题即时更新（`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 已锁定业务物品画布标识、中性选框与就地解锁提示条

- `apps/admin-web`：在 [VenueObjectGlyph.vue](apps/admin-web/src/venue/VenueObjectGlyph.vue) 为 `locked` 业务物品新增画布右上角 `已锁` 角标、中性灰选中填充与虚线选框及默认光标（移除抓手手势）；在 `VenueRoomCanvas.vue` 与 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 将拖动/微调已锁定物品时的红色 `error` 警告条降级为琥珀色轻量提示（`.gesture-note.locked` 与 `.locked-drag-notice`，5 秒自动收起），并附带 `立即解锁` 与 `知道了` 按钮支持就地直达解锁预览。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过。真实 Chrome `1440×900` `/venue` 验收完成 `02号长桌` 锁定（`已锁` 角标 + 中性虚线选框）、尝试拖拽零红框报错并弹出 `「02号长桌」位置已锁定，不可移动` 提示条，及点击 `立即解锁` 完成解锁保存（`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 空间底图画布锁、分区边框命中与单要素位置锁定

- `apps/admin-web`：在 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue)、`VenueRoomCanvas.vue`、`VenueFeatureGlyph.vue` 与 [VenueFeatureList.vue](apps/admin-web/src/venue/VenueFeatureList.vue) 新增三层防误触保护：
  1. 工具栏新增「底图已锁 / 底图可拖」开关（默认锁定、本地持久化），锁定后空间要素保持可见参考线但鼠标直接穿透；从 `物品库 → 空间与动线` 点选放置或新建空间要素时自动解锁。
  2. 大面积 `分区（ZONE）` 与 `禁放区（NO_PLACEMENT）` 改为仅边框 12px 命中带响应选中与拖拽，内部填充区域始终鼠标穿透，防止在分区内框选/拖动桌椅时误拖分区。
  3. 右侧属性栏新增单要素「锁定位置 / 解锁位置」（按活动本地持久化），锁定后画布显示「已锁」角标且禁止画布拖拽与编辑/删除，并可在左侧 `空间要素` 列表随时选中解锁。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过）、`npm run build` 与 `npm run test:sites`（4/4 通过）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成默认 `底图已锁` 穿透、切换 `底图可拖` 后 `前区嘉宾区` 内部穿透/边框选中、以及 `主通道 1` 单要素锁定/列表解锁全流程（`0` 控制台与 HTTP 报错）。

### 2026-11-28 · 会场搭建支持空间与动线预设摆放及 2D 画布直接拖拽

- `apps/admin-web`：在 [venue-features.ts](apps/admin-web/src/venue/venue-features.ts) 新增 `SPACE_PRESETS` 与 `buildFeatureFormFromPreset`（覆盖 `ENTRANCE` 入口、`CHANNEL` 主通道、`ZONE` 分区、`COLUMN` 柱体、`NO_PLACEMENT` 禁放区 5 类空间要素并自动递增编号），在 [VenuePresetLibrary.vue](apps/admin-web/src/venue/VenuePresetLibrary.vue) 左侧 `物品库` 新增 `空间与动线` 预设卡片区支持点选摆放；在 `VenueFeatureGlyph.vue`、`VenueRoomCanvas.vue` 与 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 开放 2D 画布点选放置空间预览、直接点击选中与拖拽移动空间要素（含拖拽虚影预览、房间边界钳制与 `UpdateSpaceFeature` 修订锁定提交），且不再受限于切出 `物品库`。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（54 文件 372/372 通过，含新增 [venue-features.test.ts](apps/admin-web/tests/venue-features.test.ts)）、`npm run build` 与 `npm run test:sites` 通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成 `入口`（含室内误点 `422` 边界校验拦截与下边界 `(10.0, 31.5)` 保存）、`主通道` 预览保存，以及 `入口 2` 画布直接拖拽移动至 `(16.1, 31.5)` 并保存（`已保存到服务端 · 修订 4`，`0` 控制台报错）。

### 2026-11-28 · 标准会议布局新增鱼骨斜排、错列观演宴会与扇形圆弧模板

- `services/api` & `contracts/`：扩展 [VenueMeetingLayout.java](services/api/src/main/java/com/seating/venue/model/VenueMeetingLayout.java) 与 [venue-draft-api-v2.openapi.json](contracts/venue-draft-api-v2.openapi.json) 的 `MeetingLayoutInput.kind`，新增 `FISHBONE`（左右两翼 ±18° 斜向中轴大屏课桌）、`CRESCENT`（奇偶排半步距错列观演宴会圆桌）与 `ARENA_ARC`（以舞台为圆心放射状同心圆弧剧院席位），并修正 `orient` 使带旋转角配方自动适配东/南/西/北四向房间坐标。
- `apps/admin-web`：在 [venue-meeting.ts](apps/admin-web/src/venue/venue-meeting.ts) 与 [VenueMeetingDialog.vue](apps/admin-web/src/venue/VenueMeetingDialog.vue) 补充 9 类会议形式映射、单行适用场景说明（`meetingKindDescriptions`）及 8 档从小型董事会（16 人）到万人大会（10,000 人）的一键规模预设。
- **实测与限制**：`services/api` 隔离 MySQL 8.4 执行 `verify-mysql.sh`（**95/95** 通过，含 [VenueMeetingLayoutTest.java](services/api/src/test/java/com/seating/venue/model/VenueMeetingLayoutTest.java) 全 9 类模板席位与设备零席位验证）；`apps/admin-web` 执行 `npm run check`、`npm test`（53 文件 370/370 通过）与 `npm run build` 通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成 `鱼骨培训 (48)`、`错列晚宴 (120)` 与 `扇形发布 (96)`（46×36 米厅）的三档比选、画布预览、保存（`11 件物品 · 96 席`）及 3D 视图查看（`0` 控制台/HTTP 报错）。

### 2026-11-28 · PC-3 2D 矢量平面图导出与 H5 查座链接复制

- `apps/admin-web`：新增 [venue-export.ts](apps/admin-web/src/venue/venue-export.ts)（`buildFloorplanSvg`、`downloadFloorplanSvg`），导出带房间尺寸、比例尺、空间要素、桌台轮廓、席位圆点与桌名的矢量 SVG 平面图；在 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) `会场管理` 菜单补充「导出 2D 平面图」，并在「发布到 H5 预览」结果卡新增「复制 H5 查座链接」按钮及已复制状态反馈。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（53 文件 370/370 通过，含 [venue-export.test.ts](apps/admin-web/tests/venue-export.test.ts)）与 `npm run build` 通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成 `百人圆桌宴会厅` 导出提示（`已导出 2D 平面图：floorplan-百人圆桌宴会厅.svg`，受无头沙箱策略限制仅阻止 `.svg` 落盘）、发布 H5 `v2`（带入 108 人）及 `复制 H5 查座链接`（`已复制 H5 链接`），`0` 控制台与 HTTP 报错。

### 2026-11-28 · H5-2 参会人离线座位导览卡 PNG 导出

- `apps/h5-web`：新增 [seat-card-export.ts](apps/h5-web/src/lib/seat-card-export.ts)（`buildSeatCardModel`、`exportSeatCardPng`），支持在纯客户端离线绘制 `720×960` 高清座位导览卡（含席位号、参会人身份、所在区桌、进场路线指引与 ISO-18004 分享二维码）并触发 `seat-guide-<code>.png` 下载；接入 [H5SeatSheet.vue](apps/h5-web/src/components/H5SeatSheet.vue) 参会人「保存导览卡」入口。
- **实测与限制**：`apps/h5-web` 执行 `npm run check`、`npm test`（4 文件 12/12 通过，含 [seat-card-export.test.ts](apps/h5-web/tests/seat-card-export.test.ts)）与 `npm run build` 通过；真实 Chrome `390×844` 验收完成 `T01-03` 二维码展开与 `seat-guide-T01-03.png`（221,866 字节）导出下载（`0` 控制台/HTTP 报错）。

### 2026-11-28 · PC-2 画布 Shift 加减选与扇形/圆弧阵列

- `apps/admin-web`：`useVenuePointer.ts` 分离 `toggleSelect`（支持 `Shift+Click`、`Ctrl+Click`、`Meta+Click` 加选/减选）与框选 `crossing`；[venue-batch.ts](apps/admin-web/src/venue/venue-batch.ts) 与 [VenueBatchForm.vue](apps/admin-web/src/venue/VenueBatchForm.vue) 新增 `扇形`（`arc_array`）输入与校验。
- `services/api` & `contracts/`：[VenueBatchLayout.java](services/api/src/main/java/com/seating/venue/model/VenueBatchLayout.java)、[VenueDraftService.java](services/api/src/main/java/com/seating/venue/draft/VenueDraftService.java) 及 [venue-draft-api-v2.openapi.json](contracts/venue-draft-api-v2.openapi.json) 新增 `ARC_ARRAY` 模式（按圆心、半径、数量、起始角与扫掠角生成向心圆弧布局并规整朝向至 `[-π, π]`），分配全新 `entityId` / `seatId`。
- **实测与限制**：`services/api` 隔离 MySQL 8.4 执行 `verify-mysql.sh`（**95/95** 通过）；`apps/admin-web` 执行 `npm run check`、`npm test`（52 文件 369/369 通过）与 `npm run build` 通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成 `Shift+Click` 加减选与 `扇形` 圆弧阵列预览、保存（`修订 2 · 15 件物品 · 143 席`）及 `0` 报错验证。

### 2026-11-28 · PC 与 H5 双端 3D 物品拟真度与光照质感升级

- `apps/admin-web`：升级 [venue-model.ts](apps/admin-web/src/venue-model.ts)（沿用 `venue-lowpoly-v2` 与严格占地外包络契约）以细化舞台台裙/双侧梯步/前缘霓虹饰条、大屏桁架背框与落地底座、讲台立柱/台面斜坡/鹅颈麦、圆桌斜边台布/褶裙/中心转盘/立柱圆盘底座、长桌/课桌挡板与横梁、及带坐垫/曲面靠背立柱/深色金属椅架与四腿的立体座椅；升级 [room-object-projection.ts](apps/admin-web/src/room-object-projection.ts) 为 `MeshStandardMaterial` 并在 `venue-three-engine.ts` 与 [venue-three-environment.ts](apps/admin-web/src/venue/venue-three-environment.ts) 引入 `ACESFilmicToneMapping`、冷暖三点布光、房间 2 米地格参考线及方柱底座/入口门槛标识。
- `apps/h5-web`：新增 [three-furniture.ts](apps/h5-web/src/lib/three-furniture.ts)（`buildInstancedChairGeometry` 单次提交合并 108 面片带顶点明暗通道的立体座椅几何 + `computeSeatFacingYaw` 自动指向圆桌中心/长桌纵轴或中心舞台），升级 [H5Canvas3D.vue](apps/h5-web/src/components/H5Canvas3D.vue) 补齐讲台/U 型三段桌组/入口双立柱灯牌、舞台阶梯、圆桌台裙转盘、大屏桁架、场馆底边轮廓与三点布光。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（52 文件 368/368 通过）与 `npm run build` 通过；`apps/h5-web` 执行 `npm run check`、`npm test`（3 文件 11/11 通过，含新增 [three-furniture.test.ts](apps/h5-web/tests/three-furniture.test.ts)）与 `npm run build` 通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome 完成 PC `1440×900`（百人圆桌、千人峰会厅 87 件 1,008 席，0 报错）与 H5 `390×844`（百人圆桌 3D 座椅向心朝向/舞台阶梯/入口立柱、千人峰会厅讲台/大屏、万人体育馆 10,000 席向心环形看台，0 报错与 0 横向溢出）。

### 2026-11-28 · H5 2D/3D 平滑镜头缓动与 3D 近景桌牌浮标

- `apps/h5-web`：新增纯几何缓动工具 [camera-tween.ts](apps/h5-web/src/lib/camera-tween.ts)（`easeOutCubic`、世界居中 + 对数缩放插值 `interpolateCamera2D` 及帧率无关指数阻尼 `stepCameraTween3D`）。
- `apps/h5-web`：[H5Canvas3D.vue](apps/h5-web/src/components/H5Canvas3D.vue) 的 `fitRoom`、`focusSeat`、`focusZone`、`stageView` 与 `zoomBy` 改为平滑飞行过渡（首屏与换场保持立即就位，手动拖拽 `OrbitControls` 立即交还控制权），并在近景/选中时补充 `.h5-3d-label.table` 3D 桌牌悬浮标签（浅/深色自适应）；`H5Canvas2D.vue` 的工具栏缩放、分区切换、聚焦 `📍我` 与自适应全景统一使用 260ms 平滑过渡（双指捏合、滚轮与小地图拖拽保持 1:1 跟手）。
- **实测与限制**：`apps/h5-web` 执行 `npm run check`、`npm test`（2 文件 8/8 通过，含 [camera-tween.test.ts](apps/h5-web/tests/camera-tween.test.ts)）与 `npm run build` 通过；真实 Chrome `390×844` 移动端验收覆盖百人圆桌 2D 缩放/分区切换/点选（`T05-09`）、3D 聚焦 `📍我` 展示 `01号圆桌` `.h5-3d-label.table` 浮标、`🎭视角` 望向舞台、全景返回及万人体育馆 3D（10,000 席、8 枚地标浮标、`0` 横向溢出、`0` 控制台/HTTP 异常）。

### 2026-11-28 · PC 大规模 2D 空间网格加速、批量锁定/解锁与连续编号

- `apps/admin-web`：新增 [venue-spatial-index.ts](apps/admin-web/src/venue/venue-spatial-index.ts)（`buildEntitySpatialGrid`、`queryEntitySpatialGrid`、`queryEntityAxisWindow`），在 `VenueRoomCanvas.vue` 按确认实体集缓存 2D 空间网格索引，并将 [venue-picking.ts](apps/admin-web/src/venue/venue-picking.ts) 点选与 [venue-guides.ts](apps/admin-web/src/venue/venue-guides.ts) 拖拽/放置磁吸对齐扫描从全量 `O(N)` 扫描重构为局部邻域与单轴带状查询（与全量基线保持数学一致）。
- `services/api`、`contracts/` & `apps/admin-web`：扩展 [VenueBatchLayout.java](services/api/src/main/java/com/seating/venue/model/VenueBatchLayout.java) 与 [venue-draft-api-v2.openapi.json](contracts/venue-draft-api-v2.openapi.json) 的 `BatchObjects` 支持 `LOCK`、`UNLOCK` 与 `NUMBERING`（附加可选 `prefix`/`start`，[VenueDraftController.java](services/api/src/main/java/com/seating/venue/draft/VenueDraftController.java) 为缺省可选字段补 `NULL` 并配合 `@JsonInclude(NON_NULL)` 保持旧命令幂等摘要不变）；`NUMBERING` 按空间前排左→右分配连续桌名及 `-01` 席号前缀并严格保留既有 `entityId`/`seatId`/`anchorId`/`slot`/坐标；[VenueBatchForm.vue](apps/admin-web/src/venue/VenueBatchForm.vue)、[VenueSelectionShortcuts.vue](apps/admin-web/src/venue/VenueSelectionShortcuts.vue)、[VenueObjectContextMenu.vue](apps/admin-web/src/venue/VenueObjectContextMenu.vue) 与 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 补充 3×3 批量模式网格及单/多选快捷加解锁、连续编号入口。
- **实测与限制**：`services/api` 在隔离 MySQL 8.4 执行 `verify-mysql.sh`（**94/94** 通过，含 `VenueBatchLayoutTest` 与 `VenueDraftIntegrationTest` 批量编号/加解锁端到端及旧摘要回归校验）；`apps/admin-web` 执行 `npm run check`、`npm test`（52 文件 368 测试通过，含 [venue-spatial-index.test.ts](apps/admin-web/tests/venue-spatial-index.test.ts) 千桌万座基线一致单测与 [venue-batch.test.ts](apps/admin-web/tests/venue-batch.test.ts)）、`npm run build` 与 `npm run test:sites`（4/4）通过；`python3 docs/scripts/check_docs.py` 通过。真实 Chrome `1440×900` `/venue` 验收完成拉框多选、拖拽参考线保存、`连续编号（VIP01/VIP02）` 预览确认与持久化、`锁定所选`/`解锁所选` 状态保护闭环及 `1,008` 席/`10,000` 席案例渲染点选（`0` 控制台报错与 `0` HTTP 异常）。

### 2026-11-28 · PC 会场搭建 2D 磁吸参考线、居中/同类全选与空场引导

- `apps/admin-web`：新增纯几何模块 [venue-guides.ts](apps/admin-web/src/venue/venue-guides.ts)（支持 `computeDragSnapAndGuides` 与 `computePointSnapAndGuides`），为 `useVenuePointer.ts` 拖拽/复制及 `useVenuePlacementPointer.ts` 悬停放置提供实时 CAD 蓝色虚线辅助参考线（会场中线、邻近物品中心/外缘），并在 `VenueRoomCanvas.vue` 工具栏新增默认关闭的「吸附」开关（开启后可磁吸至中线、邻近中心/边沿及 `0.5` 米网格，关闭时完全保留原始坐标语义）。
- `apps/admin-web`：在 [VenueSelectionShortcuts.vue](apps/admin-web/src/venue/VenueSelectionShortcuts.vue)「更多」菜单与 [VenueObjectContextMenu.vue](apps/admin-web/src/venue/VenueObjectContextMenu.vue) 右键菜单补充「水平居中到会场中线」（复用 `TransformObject` 单件提交链路）及「选中全部同类物品」；在 [ProductionVenue.vue](apps/admin-web/src/venue/ProductionVenue.vue) 补充空白活动画布引导卡（`新建房间 / 百至万人案例 / 从模板库创建`）与多草稿筛选框。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（50 文件，含新增 [venue-guides.test.ts](apps/admin-web/tests/venue-guides.test.ts) 3 项单测）、`npm run build` 与 `npm run test:sites`（4/4）通过；`python3 docs/scripts/check_docs.py` 通过（45 份文档一致）。真实 Chrome `1440×900` `/venue` 验收覆盖 `venue-event-b` 空场引导、`showcase-100`「吸附」开关状态切换、选中 `02号圆桌` 触发「选中全部同类物品」（共 12 件）、拖拽实时触发 `.smart-guides`「中轴中心对齐」参考线并保存，以及「水平居中到会场中线」精确更新中心至 `X = 19 米`（`0` 控制台报错与 `0` HTTP 异常）。提示：本次未重跑完整 Playwright全量套，`吸附` 状态为画布会话内偏好。

### 2026-11-28 · PC-H5 联动发布（带分配延续）、3D 看台标注导览与深色弹层对齐

- `services/api` & `contracts/`：在 [seating-h5-api-v2.openapi.json](contracts/seating-h5-api-v2.openapi.json) 的 `POST /api/v2/events/{eventId}/plans` 新增可选查询参数 `carryOverAssignments`（默认 `false` 保持兼容，纳入幂等请求摘要）；为 `true` 时从当前活动生效发布（或最新已排方案）仅延续在目标草稿中仍存活且人席均有效的分配与席位状态，并批量写入 `seating_assignment` / `seating_seat_state`。
- `apps/admin-web`：在 `/venue` 顶栏新增 `H5 查座端` 联调/同域直达链接并修正 `box-sizing: border-box` 防止登录后右侧裁切；在 `会场管理` 菜单新增「发布到 H5 预览」，支持勾选「延续当前活动已有人席分配」并实时反馈带入人数与直达 H5 查看链接。
- `apps/h5-web`：新增 Three.js `InstancedMesh` 单次提交 3D 看台组件 `H5Canvas3D`（含 `computeSeatElevationMeters` 看台阶梯抬升、`Raycaster` 点选、`🎭视角` 望向舞台、WebGL 失败回退 2D、`entranceGuide` 3D 翠绿发光导览路径线，以及投屏至 3D 上方的舞台/分区/入口/「我的座位」悬浮标注）；新增 `selectRepresentativeAttendeeSeat` 实现跨馆确定性定座、多版本发布底栏切换 `.release-switch`，以及 `.h5-sheet.is-dark`、`.lookup-dropdown`、`.el-tag--warning` 与 `.h5-dark-popper` 全套深色高对比度适配（二维码区保持纯白底）。
- **实测与限制**：`services/api` 在隔离 MySQL 8.4 执行 `verify-mysql.sh`（**93/93** 通过，覆盖 `carryOverAssignments` 延用及幂等摘要校验）；`apps/admin-web` 执行 `npm run check`、`npm test`（49 文件）、`npm run build` 与 `npm run test:sites`（4/4）通过；`apps/h5-web` 执行 `npm run check`、`npm test`（1 文件 5/5 通过）与 `npm run build` 通过；`python3 docs/scripts/check_docs.py` 通过（45 份文档一致）。真实 Chrome 验收覆盖 PC `1440×900` `/venue` 顶栏非裁切与 `showcase-100` 发布 `v2` 带入 **108 人**，及 H5 `390×844` 万人馆 3D（10,000 席）、12 项全量 3D 悬浮标注/导览线、`.h5-dark-popper` 深色下拉框、`.h5-sheet.is-dark` 白底二维码，以及 `showcase-100` `v2`/`v1` 切换并自动定位 `T01-03`（`0` 控制台/HTTP `>=400` 报错）。提示：本地 1.91 GiB 受限 Docker 环境并行运行三套 MySQL 8.4 执行万人建稿集成测试曾触发宿主机 OOM 终止，释放冗余容器内存后单实例隔离验证 93/93 完整通过。

### 2026-11-28 · H5 参会人导览体验与百至万人多规模案例展示

- 升级 `apps/h5-web` 默认入口为「普通参会人查座 | 工作人员 / 管理员」双身份入口（普通参会人走只读 `viewer` 通道访问冻结发布态，不暴露草稿或编辑写入动作），复刻参考原型的「我的座位」粉色定位气泡 Pin、同行伙伴高亮跳转、入口路线与步行耗时提示、深/浅主题切换 `◐`、可点击筛选的状态图例、缩略小地图定位、`📍我` 一键回位、工作人员全场上座率按区统计弹窗，以及零外网依赖纯 TypeScript ISO-18004 分享二维码生成与深链解析；补齐万席空间网格 `O(1)` 拾取与浮层指针防穿透。
- 新增 `com.seating.venue.seating.SeatingShowcaseCatalog`、`SeatingLocalShowcaseSeeder` 与 `SeatingShowcaseController`（仅 `local` profile 启用），提供百人（120 席圆桌宴会厅）、千人（1,008 席剧院峰会厅）、几千人（3,600 席三区会展中心）及万人（10,000 席环形 8 看台体育馆）工程合成案例，在配置 `seating.showcase.seed=true` 时自动初始化草稿、方案、人员与生效发布态。
- 升级 `apps/admin-web` PC 会场搭建工作台：新增「百至万人案例」一键生成/切换弹窗，并在房间新建表单与「标准会议布局」弹窗补充百人至万人尺度快填预设。
- **实测与限制**：`services/api` 在隔离 MySQL 8.4 执行 `verify-mysql.sh`（**92/92** 通过，含 10,000 席查座与多规模建稿权限集成校验）；`apps/h5-web` 执行 `npm run check`、`npm test`（1 文件 4 测试通过）与 `npm run build` 通过；`apps/admin-web` 执行 `npm run check`、`npm test`（49 文件 360 测试通过）、`npm run build` 与 `npm run test:sites`（4/4）通过；真实后端（含 `10,000` 席数据）完成 Chrome Desktop (`1440×900` `/venue`) 与 Mobile (`390×844` H5，含浮层点击防穿透复验) 验收，`0` 控制台报错与 `0` HTTP `>=400` 异常。本地演示例子凭据仅为开发演示便利，生产仍需对接真实参会人票证鉴权与实测场地测绘数据。

### 2026-11-28 · 独立 H5 查座与轻量调座全栈切片

- 新增同级独立前端工程 `apps/h5-web`（端口 `5174`），基于 PixiJS v8（带 Canvas 2D 回退）与移动优先交互，实现 `查看发布态 | 轻量调座` 双模式、分区定位、人员搜索与同名消歧、入口路径引导、空座指派、原子换座预览、锁定/禁用及 `409` / 丢响应命令恢复。
- 新增接口契约 [seating-h5-api-v2.openapi.json](contracts/seating-h5-api-v2.openapi.json) 与后端模块 `com.seating.venue.seating`、迁移脚本 `V11__seating_plans_and_releases.sql` 及本地合成示例 `V12__seating_local_fixture.sql`，严格区分不可变发布快照（`seating_release`）与可变排座方案（`seating_plan`），`viewer` 账号无法越权写库。
- **实测与限制**：`services/api` 在隔离 MySQL 8.4 执行 `verify-mysql.sh`（**90/90** 通过）；`apps/h5-web` 执行 `npm run check`、`npm test`（1 文件 3 测试通过）与 `npm run build` 通过；`apps/admin-web` 执行 `npm run check` 与 `npm test`（49 文件 360 测试通过）通过；真实后端联调下完成 Chrome `390×844` 移动端视口验收（零横向溢出、`0` JS 报错、`0` HTTP `>=400` 异常）。当前仅接入本地合成样例，尚未覆盖真实大型多厅数据导入及生产级身份体系。

### 2026-11-27 · 正式会场大规模布场扩容与导航增强

- 将正式 `/venue` 草稿及 `contracts/` + `services/api` 容量扩展为单房 1–400 米（高度 1–60 米）、2000 件物品、标准会议目标人数 2–10000 人；放宽 `venue-viewport.ts` 与视口工具条自适应最大缩放倍率至 8×–48×。
- 新增 `VenueRoomCanvas` 分区快速定位栏（`.zone-jump-bar`）、可折叠可拖拽的 `VenueMinimap` 鸟瞰小地图，以及超过 80 件物品时的 2D 视口剔除与远景席位 LOD（隐藏未选中椅圈和远景未达阈值短标注，放大或选中恢复）。
- 后端 `VenueReachability` 在 640,000 格预算内按场馆面积自适应切换 0.25 米或 0.5 米步长，并通过 `VenueSpatialChecks` 报告实际 `gridResolutionMeters`；同期更新 `venue-draft-api-v2.openapi.json`、`venue-scene-v2.schema.json` 及 `VenueDraftRequestCapacityTest` 等单元与 MySQL 集成用例。
- **实测与限制**：`apps/admin-web` 执行 `npm run check`、`npm test`（49 文件 360 测试）、`npm run build` 与 `npm run test:sites`（4/4）通过；`services/api` 执行 `verify-mysql.sh`（73/73 单元及真实 HTTP/MySQL 集成测试）通过；`VENUE_LIVE_E2E=1` 下 151/151 项 Chrome `/venue` 及对齐端到端回归全部通过（同步更新 `production-venue.spec.ts` 房间宽度超限断言为 401 米），另曾在隔离 MySQL 上实测 240×160×40 米 / 5004 席场景读写。大场高密度多区排座与物理硬件 GPU 门禁仍待后续专项验证；未调整正式生产鉴权边界。

### 2026-11-27 · 正式会场工作台悬浮岛式视觉与交互优化

- 重构正式 `/venue` 工作台三栏悬浮岛式卡片布局、`2D | 3D` 及 `物品库 | 场景对象` 分段胶囊切换、底部居中选中快捷浮条（含 3D 选中提示）、横向表单字段排布与紧凑预设缩略卡，并在 `VenueObjectGlyph` 增加圆桌内圈、椅背弧线与大屏前缘标识。
- 仅在 `/venue` 正式工作台与通用视口数学保留迭代改动，未改变旧版原型界面行为；所有可见回归以 `VENUE_LIVE_E2E=1` 151/151 Chrome 用例与同构单元测试为验收依据。

### 2026-11-25 · 正式会场 3D 取景、属性回归与只读提示对齐

- 3D 多选定位以组内物品的透视投影居中并按单件占地取景，减少对角多选的一侧留白。
- 只读活动在会场工作台顶部显示通栏权限提示，专注模式在底部状态栏继续提示。
- 从 3D 属性栏返回 2D 编辑时，优先回到未保存的错误位姿字段或已修改字段，并将字段滚动到可见位置。
- 在画布错误提示中选择「修改相关字段」时，属性栏会把待修字段滚动到靠上位置，为后续字段、「预览修改」和桌型分组留出空间。位姿输入期间仍可查看已确认的桌型和席位。
- 会场管理菜单在左侧资源栏内完整展开。打开草稿列表时收起菜单，焦点回到会场管理入口。
- 椅圈空间充足时，2D 短席号使用与原型一致的字号；多选批量编辑保留所选物品摘要，并区分确认属性和待预览参数。

### 2026-11-23 · 混排全景席号

- 自动档在满足尺寸和避让条件时，也显示未选物品的席号短标注。

### 2026-11-23 · 桌型与席位属性分组

- 单选和候选的桌型与席位字段默认展开，支持折叠及键盘切换，保留未保存输入。

### 2026-11-23 · 物品库显示所选物品的来源

- 在画布单选物品时高亮对应目录卡，可辨认预设来源。主动放置时优先显示当前放置预设。

### 2026-11-23 · 画布对象轮廓

- 选中和候选使用与原型相同的主体轮廓，剧院式保留完整排面轮廓。键盘焦点仍覆盖全部席位。

### 2026-11-23 · 画布候选确认条

- 位姿候选摘要先显示操作与增减量。明细控件显示展开和收起状态，确认与取消保持在确认条顶部。

### 2026-11-23 · 中央画布边界

- 对齐统计行与画布间距，统一选中快捷条和候选标记的画布右上锚点。

### 2026-11-23 · 主选席号短标注

- 自动档在完整席号放不下时，用数字尾部标注主选物品的席位。

### 2026-11-23 · 单选属性布局

- 单选和位姿候选分开呈现确认构成与保护信息，统一基本信息、位置和朝向的表单排布。

### 2026-11-23 · 画布选中快捷条

- 正式版选中快捷条沿用原型的单层浮条和无描边动作样式，并保留键盘焦点轮廓。

### 2026-11-23 · 布局锁定时的选中操作

- 锁定物品禁用阵列和批量排布入口。单选属性保留按偏移复制，沿用候选确认。

### 2026-11-22 · 选中快捷条的权限提示

- 2D 选中快捷条显示只读或布局锁定状态，收起侧栏后仍可核对。

### 2026-11-22 · 结束暂停放置后的焦点

- 从画布底部结束暂停放置后，保留 3D 观察，焦点回到 3D 入口。

### 2026-11-22 · 画布暂停放置操作

- 3D 暂停放置的返回及结束操作移至画布底部，专注模式可直接操作。

### 2026-11-22 · 放置暂停状态提示

- 3D 暂停放置时，底栏同步显示返回 2D 或结束放置提示，写入回执状态优先。

### 2026-11-22 · 3D 数值放置暂停

- 3D 观察时收起坐标输入和预览入口。选择返回继续会保留落点并聚焦 X 输入。

### 2026-11-22 · 3D 暂停放置保护

- 3D 观察时保留物品库搜索和已选预设，暂停切换预设，防止覆盖原有落点输入。

### 2026-11-22 · 只读活动提示

- 正式会场在页头显示当前活动只读。专注模式收起页头后，提示保留在底部状态条。

### 2026-11-22 · 2D 自动席号密度

- 自动模式按席位圆圈尺寸显示完整席号。全场缩放下空间不足时保留椅圈，靠近后重新显示席号。

### 2026-11-22 · 2D 混合标签避让

- 正式会场的自动标签避开已设为全显的标签；全显标签继续绘制完整席号。

### 2026-11-22 · 分区筛选默认文案

- 场景对象左栏默认显示「全部分区」，包括未创建分区时的禁用状态。

### 2026-11-22 · 单选确认尺寸

- 只读、锁定或 3D 观察的单选属性可直接核对确认尺寸。设备尺寸说明同时标明设备不产生席位。

### 2026-11-22 · 位姿属性操作层级

- 单选位姿预览改为通栏按钮，还原入口放在输入状态旁。还原后重新聚焦当前物品标题。

### 2026-11-22 · 右栏分配上下文

- 所选物品有席位时，属性摘要明确提示分配上下文未加载。只读单选也使用同一摘要，可核对业务席位及锁定数量。

### 2026-11-22 · 所选物品和席位的锁定状态

- 属性摘要在 2D、3D 和候选观察中显示所选对象的确认锁定数量。

### 2026-11-22 · 画布候选状态

- 普通候选提示集中到画布右上角，顶部统计保留已确认修订与数量。画布提示随服务写入更新为等待回执或待查回。

### 2026-11-22 · 候选确认条工具顺序

- 位姿、放置和会议候选把适应范围及明细集中在影响摘要旁，取消、确认及写入恢复沿用原入口。

### 2026-11-22 · 3D 候选属性对照

- 位姿候选在 3D 右栏并列展示确认中心、候选中心和朝向；桌型候选展示确认尺寸、候选尺寸和席位变化。

### 2026-11-22 · 3D 观察上下文

- 3D 观察工具行显示当前可定位的对象，并在浏览器报告软件后端且使用标准画质时提示切换低配。

### 2026-11-22 · 顶部场景说明

- 顶部依次提供侧栏收起、快捷键、场景说明和专注画布。场景说明展示当前已确认的房间尺寸、来源、修订及空间检查状态。

### 2026-11-22 · 左栏筛选与选择摘要

- 场景对象左栏集中显示匹配数量、筛选外选择、主选及桌组、设备、席位构成，折叠右栏后仍可核对。

### 2026-11-22 · 场景对象分区入口

- 场景对象左栏固定展示分区筛选和通栏定位入口。没有分区时保留入口并禁用，创建分区后即可筛选。

### 2026-11-22 · 多选确认属性

- 多选右栏显示共同类型、尺寸、位置和朝向；2D 候选期间仍可核对选择的已确认属性。

### 2026-11-22 · 多选移动属性

- 默认多选右栏采用并排 X/Z 位移字段和通栏预览按钮，将对齐、分布直接列在移动入口下。批量模式在进入编辑后可选。

### 2026-11-22 · 多选排列快捷预览

- 多选属性在移动参数下提供对齐和等距分布按钮，一次点击即可生成候选，显式保存后才写入修订。

### 2026-11-22 · 批量排列方向

- 对齐目标和分布轴改为可直接查看和选择的按钮，继续使用独立预览与确认。

### 2026-11-22 · 批量属性字段间距

- 收紧正式会场右栏的批量字段、标签和操作间距，使短视口中的预览入口更容易看到。

### 2026-11-22 · 会议候选视觉层级

- 2D 标准会议布局使用较淡的拟新增物品样式，保留虚线轮廓与原位设备的确认样式。

### 2026-11-21 · 标准会议布局的画布确认

- 正式标准会议布局先在 2D 画布取景，底部确认或取消，支持 3D 观察及关闭候选后恢复原视口，保存成功后选中该次新增物品。

### 2026-11-21 · 2D 物品右键菜单

- 正式会场可在画布右键打开单选或多选物品菜单，沿用现有属性、旋转、复制与删除预览操作。

### 2026-11-21 · 单选尺寸标注

- 正式会场优先在选中物品上方显示宽深，给旋转手柄留出空间；上方空间不足时移至下方。

### 2026-11-21 · 3D 候选的选择上下文

- 3D 候选的右栏保留已确认主选和席位摘要，返回 2D 与观察状态集中显示。

### 2026-11-21 · 紧凑位姿候选摘要

- 折叠的位姿候选将影响摘要和明细放在同一行，长名称可在展开内容中完整查看。

### 2026-11-21 · 紧凑会场顶栏

- 紧凑双栏 2D 工作区将视图切换与面板、历史工具放到同一行，并在确认统计右侧保留空间检查入口。

### 2026-11-21 · 画布操作帮助

- 正式会场在空闲 2D 画布左下提供可折叠的操作帮助，展开时保持画布尺寸，按 Esc 收起。

### 2026-11-21 · 场景对象分区筛选

- 正式会场可按确认占地与分区相交筛选物品，并从列表定位分区。名称筛选和原选择可同时保留。

### 2026-11-21 · 房间摘要的撤销入口

- 正式会场在未选中物品时，从右栏房间摘要也可撤销上次场景操作。

### 2026-11-21 · 位姿输入错误位置

- 正式会场将位姿校验原因放在属性字段之后、预览按钮之前，受影响的字段可读出对应原因。

### 2026-11-21 · 全选搜索结果

- 正式会场的场景对象清单可全选名称搜索结果，批量选择与清空操作集中在列表上方。

### 2026-11-21 · 连续放置操作提示

- 连续放置按当前阶段提示返回 2D、处理候选、加载修订或查回写入结果。

### 2026-11-21 · 候选写入状态提示

- 正式会场候选写入在途或回执丢失时，顶部、属性和页脚同步显示当前写入状态。

### 2026-11-20 · 展开明细后的候选取景

- 候选取景使用确认条上方的真实可见高度，确认控件可随工作区宽度折行。

### 2026-11-20 · 2D 确认物品层级

- 未选物品使用更浅的底色与细描边。剧院式补充用于观察的淡色占地轮廓。

### 2026-11-20 · 2D 画布操作提示

- 空闲画布左下提示选择、框选、空格平移或只读定位。

### 2026-11-20 · 2D 候选属性上下文

- 位姿候选期间，右栏保留确认摘要、候选位姿和只读席位参数。

### 2026-11-20 · 正式 3D 席号留白

- 混排全景为席号增加屏幕避让空间，靠近观察可看到更多完整席号。

### 2026-11-20 · 场景对象选择提示

- 场景对象行显示选中标记、主选和次选，保留席数、锁定和隐藏提示。

### 2026-11-20 · 正式会场页头

- 页头将当前页面标记放到中间，左侧保留活动选择，右侧保留联调与原型入口及退出。

### 2026-11-20 · 物品库首屏密度

- 放置说明、连续放置和数值入口收拢到同一区域。3D 观察提示返回 2D，保留正在进行的连续放置及其结束入口。

### 2026-11-20 · 2D 网格和候选轮廓

- 正式画布使用更浅的网格。等待确认的对象候选使用蓝色包围框，临时试摆及失败提示保留各自样式。

### 2026-11-20 · 候选适应构图

- 候选适应按实际画布比例和底部确认条顶边取景，与原型共用投影计算。

### 2026-11-20 · 画布错误定位

- 单选数值校验失败时，底部错误条可查看对象详情、定位确认轮廓或回到错误字段。

### 2026-11-20 · 单选内联桌型与席位

- 单选圆桌或长桌时，右栏直接显示桌型、席数及编号输入。实际改动后进入既有席位配置预览与确认流程。

### 2026-11-20 · 单选属性层级

- 直接属性表单前显示确认选择摘要和输入状态，X/Z 与朝向按纵向顺序排列。

### 2026-11-20 · 从空间检查状态打开报告

- 顶部状态可直接打开检查报告，关闭时回到触发入口。

### 2026-11-20 · 3D 侧栏伸缩

- 3D 画布在同一次绘制中更新实际尺寸、相机宽高比和像素，避免侧栏伸缩时先呈现空缓冲。

### 2026-11-20 · 3D 选中快捷条

- 3D 画布显示当前选择及只读定位入口，收起属性栏仍可使用。

### 2026-11-20 · 3D 多选定位

- 所选对象机位按可见选中集合调整相机。

### 2026-11-20 · 3D 选择摘要

- 3D 单选和多选使用主选及分类摘要。未预览属性输入保存在原会话，回到 2D 继续编辑。

### 2026-11-20 · 物品库坐标放置

- 从物品库选预设后在左栏输入坐标，收起资源栏时可在属性栏继续编辑同一输入。

### 2026-11-20 · 紧凑物品放置候选

- 数值放置候选直接列出新增件数和席位，坐标可展开查看，固定模板版本继续可见。

### 2026-11-20 · 双视图候选提示

- 2D 和 3D 画布在右上角以同一标记提示待保存候选；提交中及结果未知由确认区呈现。

### 2026-11-20 · 3D 初始墙面

- 正式工作台首次进入 3D 显示全部墙面，可切换隐藏近侧墙，往返 2D 保留显示选择。

### 2026-11-20 · 批量操作分组

- 多选属性直接显示移动、对齐、分布、复制、阵列和删除。剪贴板快照保留固定复制模式。

### 2026-11-20 · 2D 单选尺寸标注

- 桌组及设备单选时在画布标出主体宽和深，避开旋转手柄。

### 2026-11-20 · 多选属性摘要

- 批量参数之前显示主选、桌组、设备及席位。保留零偏移起步与显式确认。

### 2026-11-20 · 2D 选中范围

- 正式画布给选中物品加上覆盖主体与席位的虚线框，主选框比次选更突出。

### 2026-11-20 · 未预览输入的选中快捷条

- 单选有未预览输入时保留快捷条、定位及查看详情，禁用会开启另一项编辑的动作。

### 2026-11-20 · 未预览属性轮廓

- 正式 2D 在合法坐标或朝向输入时显示半透明临时轮廓，确认原位仍可见。显式预览接管轮廓，取消预览后恢复输入和对应轮廓。

### 2026-11-20 · 宽视口工具与确认统计

- 正式会场按工作区宽度合并观察与面板工具。确认统计在空间足够时居中，末端显示检查状态。

### 2026-11-20 · 3D 候选观察摘要

- 3D 候选右栏用观察摘要显示候选中心及席位。返回 2D 后焦点回到确认区，冻结输入继续可见。

### 2026-11-20 · 单选属性候选的 3D 轮廓

- 3D 与 2D 一样只绘制数值属性候选位置的一组桌椅，避免原位与候选的席号重叠。

### 2026-11-20 · 单选属性候选的 2D 轮廓

- 2D 画布让数值属性候选替换原位绘制，物品名和席号随候选坐标移动。取消后恢复原位，明细保留原值。

### 2026-11-20 · 紧凑单选候选确认条

- 单选属性候选默认将影响、明细入口和确认动作排在同一行。展开或保存恢复时可使用完整空间。

### 2026-11-20 · 单选候选影响

- 数值属性候选默认显示物品名称、影响件数和席位增减。坐标和朝向的变化可展开查看。

### 2026-11-19 · 3D 画质快捷切换

- 正式工作台在标准与低配之间单键切换，保留就地回焦、观察偏好和席号联动。

### 2026-11-19 · 单选属性信息分组

- 2D 单选将名称、确认尺寸和席位放在基础信息，坐标和朝向集中在表单中。只读对象仍用事实摘要。

### 2026-11-19 · 专注工作台高度

- 专注收起产品导航及侧栏，宽桌面工具共用首行，保留候选和退出入口。

### 2026-11-19 · 属性错误定位

- 单选属性无效时标记相关字段，在画布底部提供回到字段的入口。恢复属性栏时保留输入和确认修订。

### 2026-11-19 · 画布指针焦点描边

- 点击 SVG 物品时移除 Chromium 放大的原生描边，键盘焦点仍使用固定屏幕尺寸的边框。

### 2026-11-19 · 工作台信息层级

- 资源两页签的名称搜索统一置于入口上方，面板、快捷键与历史归为左侧工具组。草稿与修订同组，确认统计独立呈现。

### 2026-11-19 · 2D 主次选择高亮

- 多选保留全部选中对象的命中与键盘语义，并以不同描边区分主选与次选。

### 2026-11-19 · 2D 多选直接参数

- 多选右栏直接展示批量模式与参数，首次修改才保护输入。仍可用快捷条打开指定操作。

### 2026-11-19 · 候选范围适配

- 从画布确认区适配候选占地，3D 会先返回 2D。适配为底部浮层预留空间，保留候选与确认修订。

### 2026-11-19 · 多选快捷条

- 2D 混选在画布右上提供定位、移动、旋转、排列、删除预览和批量属性，复用稳定选择与批量候选。

### 2026-11-19 · 3D 单选属性

- 3D 单选右栏集中展示只读事实与返回 2D 操作，保留未保存字段，回到 2D 后可继续编辑。

### 2026-11-19 · 单选副本随指针放置

- 2D 单选的复制入口和 Ctrl/⌘D 显示随指针移动的副本，合法单击创建一次。Ctrl/⌘V 保留整批候选确认。

### 2026-11-19 · 3D 观察工具分层

- 机位移到顶部，近墙、画质、席号和说明集中于画布上方。正式画布收起重复统计，保留候选、加载和失败提示；固定评审保留独立摘要。

### 2026-11-19 · 画布底部候选确认

- 对象和空间要素候选移到 2D/3D 画布底部，右栏保留冻结属性。收起属性仍可确认或取消，保存结果未知时在同一浮层查回或重试。

### 2026-11-19 · 单选快捷条

- 画布右上集中名称、定位、旋转、复制、阵列和更多。复制与阵列沿用批量候选，打开时可恢复折叠的属性栏。

### 2026-11-19 · 单选直接属性

- 在 2D 单选即可填写名称、坐标和朝向。首次修改才保护输入，初始表单可与选择、拖动、旋转并用。沿用显式预览、确认及失败恢复，3D 暂停字段编辑。

### 2026-11-17 · 默认编辑布局与资源层级（V6m）

- 打开或新建并确认房间后，可编辑成员默认进入物品库，只读成员默认进入场景对象；资源搜索、房间/空间/模板入口围绕布场组织，草稿/报告/评审/模板来源收进会场管理。目录失败等待显式重试，普通保存及导航不重置选择、输入或业务修订。
- 工具区按选择/平移/测量、显示/会议生成、双视图与历史分组，补齐原型同源图标、确认统计主次及未选择提示。修正旧全局label外边距和button最小高度压过紧凑样式的问题；管理菜单Esc只关闭菜单，弹窗仍回到原入口。

- 355项单测、类型检查、构建、4项Sites及121项相关UI回归通过；统一入口提示并补齐原型四状态采集后，最终构建再通过6项专项。三桌面尺寸截图及残留差距见设计索引；本轮无Java/API/迁移，未重复数据库门禁。右侧直接属性、完整选中快捷条、候选与3D工具层级仍待对齐，不升级完整V6/设备资格。

### 2026-11-17 · 确认分类统计（V6l）

- 顶部补桌组、设备、空间要素细分。按完整确认文档和领域类型统计，零席桌组不误归设备；席位来自锚点，不推断已分配或可用容量。候选、检索和分类隐藏不改确认口径。
- 355项单测、类型检查、构建、4项Sites及7项布局回归通过；补齐必填测试输入后三尺寸专项通过，并补强长名称/3D暂停时摘要不越过画布栏边界。无Java/API/迁移变更；完整原型与设备资格仍待验收。

### 2026-11-17 · 已放置清单检索（V6k）

- 清单名称检索忽略大小写与首尾空白；显示匹配/总量与已选数量，无结果保留选择和未保存输入。Esc只清空搜索，切草稿重置，不改确认统计或画布。
- 354项单测、类型检查、构建、4项Sites与8项真实服务UI通过，内置浏览器验筛选和恢复。无Java/API变化，未重复数据库门禁；统计细分、复制随指针和完整设备资格仍待后续。

### 2026-11-14 · 画布随指针放置（V6j）

- 固定预设支持悬停影像和有效单击直接创建；数值入口保留预览确认。主指针须在同一画布按下/松手且未达4px拖动阈值；拖入、取消、失焦、视口/尺寸/来源变化后的迟到松手不创建，每次保存仍使用独立命令和修订。
- 连续模式保存后继续，3D明确暂停并保留输入；修正未预览表单被当成三维候选、误增物品/席位计数的问题，三维只接收已冻结候选。ZCode限定生产旅程测试已完成实际契约与身份断言评审，事务/API/迁移不变。
- 354项单测、类型检查、构建、4项Sites通过；97项相关基线UI及最终54项相关UI分批通过，后者含13项指针旅程和新增3D计数回归。内置浏览器同尺寸观察与限制见设计索引；完整原型旅程、剪贴板随指针和原生设备资格仍待验收。

### 2026-11-14 · 连续放置确认路径（V6i）

- 物品库增加连续开关与结束入口，每次确认成功后准备同类下一件并清空坐标；每件仍有独立身份、命令和一次撤销，不自动复用旧落点连发。偏好仅属于当前草稿会话，新建/打开草稿、切活动或退出重置。
- 候选与未知结果冻结开关和结束，查回/原命令重试成功后再继续；冲突保留当前输入，显式加载后须重新预览。ZCode限定呈现控件经Codex实际diff评审与字段注释修正。此切片只补数值/确认闭环，原型随指针预览和画布单击保存仍待接齐，不宣称完整放置体验已对齐。
- 352项单测、类型检查、构建及4项Sites通过；91项相关UI与修正定位后的6项连续放置专项分批通过。内置浏览器验两桌独立确认/撤销/重做、1280整页与空坐标提示，详见设计索引。未改Java、接口或迁移，未重复数据库门禁；完整V6和设备资格仍待验。

### 2026-11-14 · 持久化多级历史（V6h）

- 正式工作台增加历史检查点弹层，按当前修订分页查看可撤销/重做步骤。选择检查点使用稳定原操作身份，一次事务恢复整段历史、只增加一个业务修订；旧单步按钮保持原协议，初始建房不进入撤销栈。
- 逐条校验中间快照与锁定，链缺损、并发更新或事务末尾失败均不留下部分恢复。只读账户可浏览；未保存输入、候选与未知写入阻止叠加恢复，过期须显式加载最新修订；读取失败不会显示为“没有历史”。
- 67项隔离MySQL测试、348项前端单测、91项相关真实服务UI回归、类型检查、构建与4项Sites检查通过。内置浏览器验多级撤销/重做、三桌面尺寸及最终构建整页布局，控制台无错误。ZCode限定呈现组件已完成实际diff评审；完整原型旅程对照与设备资格仍待验收，详见设计索引。

### 2026-11-13 · 整体布局对齐（V6g）

- 活动入口迁到顶栏，接入双列几何缩略物品库与名称搜索；资源/属性可独立收起，专注模式保留各栏偏好，未保存输入不因收起而清空，候选在属性隐藏时仍提供确认与取消。
- 缩放/平移/测量复用同一组件状态迁到顶部，查看/编辑工具与确认统计分层；资源入口压缩，右侧改上下文摘要，全场清单统一左侧“已放置”，底部全宽反馈稳定可见。原点轴与宽深标注采用屏幕尺寸，移除重复房间画布标题；会议关闭回焦改为显式按钮引用。
- 1280同视口房间框约648×450，对照原型640×445，修正最初绘图区约少17%的差距；三桌面尺寸、空场/单选/候选/3D整页复核通过。342项单测、81项相关真实服务UI旅程分批通过，含新增三尺寸画布/底栏稳定性。既有3D构建大小告警、完整设备资格与多级历史待验保留，完整V6及生产上线不升级；截图和验证过程见设计索引。

### 2026-11-13 · 剪贴板快照与复制拖动（V6f）

- 开发分支新增同草稿历史来源复制，历史来源与当前房间/容量分别校验；预览只读，确认生成新身份。V10为既有不可变命令回执增加修订索引，不另建可写剪贴板文档。
- 兼容旧批量请求与幂等摘要，仅补齐新增可选字段，不放宽其他严格输入校验。前端接入C/V快照、X剪切、D快速复制、指针锚点及Alt整组复制拖动。锁定席位阻止删除时保留快照并明确反馈；编号嵌套值独立拷贝。59项隔离MySQL测试、340项前端单测及剪贴板/显示专项通过，覆盖真实写入后丢响应的查回与幂等重试。
- 用户人工确认⌘X可正常触发剪切；内置浏览器观察确认后的修订9、0物品及可撤销删除，控制台无错误。自动输入通道限制与人工证据分开记录，详见设计索引；最终61项相关UI回归通过；本地功能验收不代表完整设备资格或生产上线。

### 2026-11-12 · 正式会场旋转手柄（V6e）

- 可编辑单选提供固定屏幕尺寸的旋转手柄，支持自由0.1度/Shift吸附15度、松手一次保存与一次撤销；Enter/空格步进+15度，保存后回到手柄，长按不重复或误开表单。多选、锁定、隐藏、只读及保护状态不提供入口。
- 原型/正式版共享纯旋转数学。松手同步核对修订、身份、窗口/DPR及实际矩阵，修复resize回调晚到时误保存；旋转中心附近与越界拒绝，取消后的晚到松手不写入。真实服务回归及内置浏览器证据见设计索引，完整V6和原生资格仍待验收。

### 2026-11-12 · 正式会场显示偏好（V6d）

- 补齐2D名称/席号自动避让、网格/标尺及七类会话显隐；两种视图过滤显示但保留业务计数、稳定选择和空间检查事实。隐藏所选分类后先显式恢复并定位再编辑；候选期间冻结分类，剪贴板来源隐藏时阻止粘贴。面板点选与Esc回焦经修正；332项单测、相关真实服务浏览器回归和1280内置浏览器验收通过，完整V6/实机资格仍待验收，见设计索引。

### 2026-11-12 · 正式会场精细命中与键盘选择（V6c）

- 窄轮廓按实际屏幕像素提供8px命中宽度，保持U型内腔空白、最近实形优先和稳定身份；不扩大业务占地。确认物品可Tab聚焦、Enter/空格选择，图形焦点可方向键微调；只读不写入，候选/测量/平移不提供编辑焦点。
- 焦点环采用固定屏幕线宽，避免SVG米制缩放遮挡画布。函数/变量注释采用中文多行风格，复杂算法内部说明步骤；工程约定同步本次用户要求。证据见设计索引。

### 2026-11-12 · Less 与 Tailwind 样式工具

- Vite接入Less和Tailwind CSS；Tailwind独立入口关闭Preflight并用`tw:`前缀，避免改变既有Element Plus与原型样式。视口工具栏作为真实编译接线样例，保留现有外观；新增写法见管理端AGENTS。

### 2026-11-12 · 正式会场二维视口（V6b）

- 2D 支持指针锚点滚轮缩放、按钮缩放、平移工具/空格拖动/中键拖动、适应全场和定位所选。缩放限制25%—800%，仅改变会话观察位置；草稿或房间宽深改变重置，2D/3D往返保留已完成视口。
- 平移取消恢复原观察位置；不触发放置、选择或业务写入，缩放会取消未松键的微调。拖动、测量和放置仍从实际SVG变换取房间坐标。只读及固定评审可导航，修复固定评审2D点选被可写上下文守卫误挡；快捷键说明同步支持范围。[桌面证据](docs/design/3D产品设计状态索引.md)。

### 2026-11-12 · 正式会场键盘微调与操作说明（V6a）

- 2D 画布支持方向键 0.1 米微调，首次按住 Shift 时为 1 米；长按只生成临时投影，松键一次保存、一次撤销，混选使用已有整批命令。Esc、焦点/窗口/视图变化取消，迟到松键不写入；输入、候选、只读与锁定仍受保护。
- 新增集中快捷键说明，仅列正式版实际支持的操作，关闭回到入口。完成同尺寸48席原型对照并登记后续视口、标签、图层等差距；V6整体仍待验收。[桌面证据](docs/design/3D产品设计状态索引.md)。

### 2026-11-11 · 正式会场固定评审版本（V5b）

- 可命名保存当前确认布局的评审版本，固定完整场景、稳定身份和同修订空间报告；后续草稿/报告变化不改旧版本。支持列表分页、刷新后重开、只读账户查看及独立 2D/3D 观察，不增加草稿修订或撤销记录，不代表正式发布。
- 丢响应保留原请求重试，旧基线须显式加载核对；固定视图不覆盖主工作台输入、选择或相机。[桌面验收](docs/design/3D产品设计状态索引.md)。Vitest 默认限制两个 worker，减少并行争用触发既有压力用例超时；断言、单项超时和产品性能门禁不变。

### 2026-11-11 · 正式会场同源 3D 评审（V5a）

- 正式会场可在 2D 编辑与 3D 观察间切换，复用低模物品和服务端几何；候选、确认计数及稳定物品/席位选择同源。新增全场、舞台、所选对象和入口/示意人眼定位，画质、近墙及席号显示只改变本机会话。
- WebGL 载入或上下文失败自动回到 2D，保留输入和候选，可显式重试；模板实例候选补齐真实高度、名称及资产模板版本，避免三维侧猜测。[桌面证据与限制](docs/design/3D产品设计状态索引.md)。不可变评审版本仍待 V5b，未宣称现场或容量资格。

### 2026-11-11 · 正式会场受限空间报告与测量（V4b）

- 服务端按确认修订执行 SP01–04 受限检查并持久化固定报告；旧报告仍可读，几何修改后显示过期，显式重检才得到新结果。SP05–07 保持未知，计算通过不等于来源核验或场地认证。
- 报告可定位物品/要素、补录缺失输入，并在 2D 标记当前或上次问题。新增会话标尺和两点测量，取点、取消、清除均不写业务历史；修订改变清除测量。[桌面验收](docs/design/3D产品设计状态索引.md)。

### 2026-11-11 · 正式会场空间要素编辑（V4a）

- 可新增、修改和删除分区、入口、柱体、禁放区和主通道；先预览再确认，支持撤销及五类图层显隐，物品和席位身份保持。来源和通道阈值须明确录入，仍未执行空间检查报告。
- 非空房间可调整尺寸，服务端与模板变更共用完整边界规则；入口脱边等问题整笔拒绝。新模板快照 v2 不再复制空间要素，旧 v1 仍兼容；模板升级和恢复保留活动当前要素。修复长撤销名称挤压画布的问题。[本地验收](docs/design/3D产品设计状态索引.md)。

### 2026-11-11 · 正式会场模板来源、升级与恢复（V3b）

- 可查看场馆及独立桌组的固定来源、最新版本和本地覆盖，预览差异后再确认升级或恢复。升级保留覆盖，恢复只取当前固定版本；取消不写入。
- 模板变更与来源状态一起撤销，存续物品及席位保持身份。场馆新版接管本地桌组时不生成副本，复制的独立模板桌组也保留来源；锁定、越界及过期状态整笔拒绝。[本地桌面验收](docs/design/3D产品设计状态索引.md)。

### 2026-11-10 · 正式会场自定义模板库（V3b）

- 可将已确认的场馆或选中桌组保存成模板，在活动内查看旧版、追加新版。保存前可核对来源修订和物品、席位、空间要素数量；保存模板不会修改原草稿。
- 可从选定场馆版本新建草稿，或将选定桌型版本放入当前草稿。两种操作都先预览，确认后分配独立身份；桌型放置可撤销。[本地桌面验收](docs/design/3D产品设计状态索引.md)。

### 2026-11-10 · 正式会场标准会议布局（V3b）

- 六种会议形式支持比选紧凑、均衡、宽松三档，展示席数、预计占用和不可生成原因。选择后在 2D 画布核对，确认前保留原修订和统计。
- 整场生成一次保存、一次撤销；可复用设备保持原位和原身份，已有桌椅时拒绝覆盖。仍未执行现场空间检查。[本地桌面验收](docs/design/3D产品设计状态索引.md)。

### 2026-11-10 · 正式会场框选与整体拖动（V3a）

- 可从 2D 空白处拖框多选，默认选完全包含的物品，按 Ctrl/⌘ 选相交物品。拖动已选组时只预览，按 Shift 可限制为单轴，松手后整组保存一次。
- Esc、越界或锁定不写入；旧修订要求重新加载并核对。一次撤销恢复整组，桌组和设备身份保持。

### 2026-11-10 · 正式会场多选与批量布场（V3a）

- 可从画布或列表多选，预览批量移动、旋转、复制、阵列、对齐、等距分布和删除。候选给出物品及席位变化，取消保持原修订。
- 确认整批只写一次；任一物品越界或触及保护规则则整批拒绝。复制使用新身份，设备保持零席。参见[会场设计状态索引](docs/design/3D产品设计状态索引.md)。

### 2026-11-10 · 正式会场删除、撤销与重做（V2b）

- 删除前在画布标记物品，并列出移除的物品和席位数；取消不写入。服务端拒绝删除锁定物品或含锁定席位的物品。
- 可撤销或重做相邻的草稿操作，刷新后仍可继续。恢复原对象与席位身份，每步生成新修订；旧修订不能回退较新的改动。验收见[会场设计状态索引](docs/design/3D产品设计状态索引.md)。

### 2026-11-09 · 正式会场桌型与席位配置（V2b）

- 圆桌可改直径和席数，长桌可改尺寸和两侧席数，两者均可改席号前缀与起始编号。先核对保留、新增和移除数，再确认保存；设备没有席位配置。
- 保存按语义槽位保留席位和锚点身份，锁定席位不能移除。既有草稿和命令结果仍可读回；[桌面验收](docs/design/3D产品设计状态索引.md)登记了预览、取消与重开的证据。

### 2026-11-09 · 正式会场单件位置与朝向（V2b 位姿）

- 可从 2D 平面或文字列表选择已有物品。拖动松手或点击 ±15° 校验后保存一次；名称、坐标和朝向的数值修改先预览、再确认。候选对照原位和新位，不改变确认统计。
- 服务端拒绝越界、只读、锁定与过期命令；确认保留对象、席位和锚点身份。桌型席位配置、删除与撤销/重做仍待实现。参见[桌面验收](docs/design/3D产品设计状态索引.md)。

### 2026-11-09 · 正式会场物品库与单件放置（V2a）

- 活动草稿可从物品库选择五种桌型和三种设备，点击 2D 画布或输入坐标预览，确认后保存。取消保留输入和原修订；越界位置不能确认。
- 服务端依据固定版本预设生成物品、席位与锚点身份；设备始终为零席。刷新可恢复混排草稿。对象编辑、批量和空间检查留待后续功能，见[本轮证据](docs/design/3D产品设计状态索引.md)。

### 2026-11-09 · 正式会场活动与空房草稿（V1b）

- 桌面 `/venue` 可进入有权限的活动、预览并保存空房、调整尺寸和重开草稿。预览不写入；旧修订提交保留输入并要求加载、重验；响应丢失可按原命令查回。只读身份可查看，无提交入口。
- 使用 Java/MySQL 真实事务保存；原型入口和旧单桌组服务继续独立运行。当前是空房开发切片，账号仅供本地联调。复现与截图见[会场设计状态索引](docs/design/3D产品设计状态索引.md)。

### 2026-11-09 · 会场多实体场景契约（V1a）

- 定义版本化场景文档、Java 严格编解码和混排金样；房间、对象、空间要素和稳定席位锚点与业务修订、分配及评审快照分离。暂未开放新读写接口；原单桌组服务不受影响。

### 2026-11-09 · 会场正式版工程基础（V0）

- 复用既有 Vue/Java/MySQL 切片。真实数据库回归可在一次性 MySQL 8.4 上运行，并登记同口径 CI；本地生产预览与开发预览均可连接真实服务。
- 该工程入口只验证现有单桌组切片，不扩大业务能力。后续见[正式版执行计划](docs/planning/技术迭代路线.md)。

### 2026-11-09 · 会场搭建审计修复（UX168）

- 桌面工具栏随画布可用宽度分行，控件不重叠；空场主按钮直接预览，实验入口移至场景说明。物品卡直接进入放置，坐标添加保留独立入口。
- 测量的 Esc 由编辑器统一处理：弹窗/候选优先，退出测量回选择且保留选中、无新修订；画布仅显示距离，坐标和修订在状态栏。对象候选默认紧凑，明细按需展开；标准布局自动适应未被浮层遮挡的范围，离开候选恢复原视口。
- 三档方案并排比较；位姿错误可聚焦相关字段，修改后提示待重验，完整对象身份仍可展开。检查按钮直达报告，缺失现场输入可按类型开始补录且不预填尺寸；3D观察提供简洁属性摘要、回2D及独立席号开关。
- 证据见 [会场设计状态索引](docs/design/3D产品设计状态索引.md)。本轮未复测原生125%缩放、持续大场性能或真实场地，不升级规模和认证结论。

### 2026-11-09 · 会场测量与尺寸标注（UX136/137 落地，UX167；收官批次 1）

- **选中尺寸标注**：2D 单选对象时包围盒上方显示"宽 X × 深 Y 米"（实体几何值，非屏幕包围盒），随对象移动实时更新；**两点测量工具**：画布工具新增"测量"档（选择/平移/测量三档），两次取点显示两点距离与起止坐标，预览线随指针；Esc 退出。
- **修订过期语义（UX136/137 验收口径）**：测量只存在于取点时的修订——几何修订变更（含撤销/重做产生的新修订）后测量清除且不回活，状态栏如实提示；标注/测量为纯视觉层（`data-venue-measure`/`data-venue-size-label`，pointer-events:none），不写历史、不产生候选、不参与命中/吸附/检查；坐标为画布世界坐标（米），未标定不表示实测；3D 不启用。
- 实现：新增 `venue-measure.ts` 纯逻辑（距离毫米取整、取点有效性、标注文本、修订过期语义，8 项单测）；测量取点不受候选阻断（纯视觉工具）。
- 验收：单测 271 项（含测量 8 项）+ e2e 全旅程（标注值/两点 5 米精确距离/修订后清除/Esc 退出，注意：长流程后真实按键投递在本自动化环境不稳定，Esc 语义经合成派发验证，事件链布点记录在案）+ check/build/Sites/docs；浏览器截图 venue-measure-20261109.png。同日登记收官路线图（15.16 七节，六批序列）。


### 2026-11-08 · 会场 3D 标签路径修复与尖峰源排除（第 4 轮批次 4）

- **full 模式标签键修复**：`prepareLabels` 的全席号模式键原含相机矩阵——相机每帧移动都重跑 4800 条目构建与全量签名比对后才早退；现改为键不含相机状态（full 模式标签集合与世界系批矩阵均与相机关阵无关，朝向由着色器承担）。单测覆盖 full/adaptive 键行为差异（相机移动不重建 / labelVersion 变化重建）。
- **尖峰源排除**：GMAX 复测 3D 标准帧 p95 333.3ms（修复前 333.4，不变），label-projection 相位不变——**3D 尖峰不在标签 CPU 路径**；结合 GEQUIP 0 席达标对照，指向 SwiftShader 光栅化与 GC 的席位规模效应。消除尖峰需原生 GPU 证据（第 6 轮资格项）或软件渲染的 3D 深度优化（超出原型范围，另行立项）；3D 软件渲染 FAIL 口径维持，不据此宣称达标。
- 验收：单测 263 项 + 全量 e2e 99 项 + check/build/docs；记录归档 `docs/planning/benchmarks/venue-gates-20261108-round4-exp/`（gmax-postfix）。


### 2026-11-08 · 会场实验档规模记录：3D 软件渲染 FAIL 由席位数驱动（第 4 轮批次 3）

- **GMAX（200 物品/4800 席）**：2D 帧 p95 16.8ms 达标（4800 席全席号下 17734be 标签优化在 2D 生效）；3D 标准帧 p95 **333.4ms**（阈值 33，FAIL）；3D 低配 50ms；渲染进程 RSS 1.94GB、DOM 节点 14 万、JS 堆 287MiB。
- **GEQUIP（200 纯设备/0 席）**：2D/3D 标准/3D 低配全部 **16.7ms 达标**；RSS 542MiB、堆 45.7MiB。
- **关键结论**：对照 1724 席档（116.7/133.4ms），3D 软件渲染 FAIL 由席位数驱动（0→1724→4800 席近似线性 16.7→116.7→333.4ms），2D 路径无此压力——**3D 优化方向锁定席位标签/实例化**，第 4 轮批次 4（原候选②与"重复座椅实例化、标签预算"合并）以此为靶。规模能力口径不变：4800 席实验会话 2D 达标/3D FAIL，不宣称 5k/10k 业务规模支持（B5/B10 业务 BLOCKED 维持）。
- 验收：记录与评估归档 `docs/planning/benchmarks/venue-gates-20261108-round4-exp/`（含 README、manifest、gzip 原始记录）；复现 `node scripts/run-venue-gates.mjs --profile <档位> --experimental`。


### 2026-11-08 · 会场编辑提交路径对象引用稳定性 + 拖动反馈指标环境定性（第 4 轮批次 2）

- **对象引用稳定性（写时复制）**：`previewObject` 此前每次预览/提交对全部对象 `structuredClone`，使 200 对象引用全部失效、画布 v-memo 全部失效（1724 席位圆重绘）。现改为写时复制——未变对象保持既有引用，仅被修改对象经 `bounded`/`configuredEntity` 重建全新实体（嵌套 seats 同步全新）；`VenuePlan` 的 v-memo 改按实体引用判定。回归测试 3 项（未变引用保持 / 预览确认态共享 / 历史快照隔离）；管线经审计无原地修改，命令语义与身份/容量/保护校验不变。
- **拖动反馈指标环境定性**：批次 1 门禁评估的"拖动本地反馈 133.8—138.8ms 超 100ms"经排查——命令管线实测 3.5—7.6ms、标签重排 p50 3ms、无 >50ms longtask；**对照实验（指针流结束后零应用工作的首次 rAF 仍延迟 151.7ms，随后恢复 2.7—18ms）证实该指标在本无头门禁环境含环境性帧暂停（UI-13 rAF 挂起家族），100ms 阈值在此环境不可判**。引用稳定性修复后复测 drag p95 134→131ms（残余为环境帧暂停）。真实设备证据属第 6 轮资格项；不据此宣称达标或资格。
- 验收：单测 262 项（含引用稳定性 3 项）+ 全量 e2e 99 项 + check/build；门禁 run1 复测记录 runId gate-2026-11-08T07-37-58-096Z（2D 帧 16.8ms 维持达标）；探针归档 `scripts/drag-feedback-probe.spec.ts`（含对照实验）。


### 2026-11-08 · 会场完整性能基线（5×2）与两项可行动 FAIL 口径（第 4 轮批次 1）

- **完整基线跑通并正式评估**：PERF-GMIX-VENUE-200 × 5 次独立运行 × DPR1/2（10 轮全部完成，一致性检查全 PASS：独立进程/上下文、同输入/构建/方法/渲染配置）。记录与评估归档 `docs/planning/benchmarks/venue-gates-20261108-round4-baseline/`（runId gate-2026-11-08T04-21-41-910Z，构建含第 1—3 轮交付）。
- **达标**（10/10）：2D 帧 p95 16.7—16.8ms（阈值 25ms）；3D 低配 16.7ms（阈值 33ms，"软件渲染建议低配"有数据支撑）；单选反馈 29—34ms（100ms）；批量预览 UI 140—147ms（300ms，历史 379.6ms FAIL 已消除）；3D 首挂约 1.7s（8s）；JS 堆 ≤67MiB（400MB）；长测 1 份达 30 分钟/100 次往返。
- **FAIL 两项（不放宽阈值）**：①3D 标准帧 116.7/133.4ms 超 33ms（软件后端，维持既有口径）；②**拖动本地反馈 133.8—138.8ms 超 100ms（新发现）**——相位测量排除标签重排（p50 3ms）与投影更新（p50 12.5ms）后，指向提交后 200 对象全量重渲染（commit 产生全新对象引用使 v-memo 全部失效）；列为第 4 轮批次 2 优化目标（提交路径对象引用稳定性）。
- 用法补记：门禁重评用 `VENUE_BENCH_RUN=<runId> … --records <manifest>`，manifest 含 10 份 gzip 记录的 SHA256。


### 2026-11-08 · 会场性能：门禁复测口径更新 + 视口剔除与命中索引（UX165；路线图第 3 轮）

- **性能门禁复测（口径更新）**：修复 budget.bench 两处存量破损（8b9a017 迁移 ElSelect 后 3D 标签模式选择失效；`--profile` 需显式给出的用法补记）后，首跑 PERF-GMIX-VENUE-200 run1（DPR1、200 物品/1724 席、全席号标签、真实 Chromium，runId gate-2026-11-08T02-21-55-810Z）——**2D 帧间隔 p95 16.8ms（阈值 25ms，达标，n=1785）**；3D 软件渲染 p95 116.7ms 仍超 33ms（FAIL 口径维持，原生 GPU 证据仍缺）。据此：此前巡检登记的"200 物品 2D 帧 p95 83.20/83.30ms FAIL"系 rAF 挂起自动化窗格的编辑器内置指标（UI-13 同源），与门禁帧间隔为两个口径；2D 帧压力已被 17734be 标签优化化解，不再作为 2D 帧现行结论。技术路线历史记录保留（不抹除失败），新证据登记于计划 15.16 第 3 轮与巡检清单口径更新。
- **视口剔除（UX165）**：`viewportCull` 纯逻辑接入 VenuePlan 渲染层——仅渲染与视口（含 25% 余量）相交的对象；命中、框选、统计与标签可见性走完整集合，语义零变更。缩放 1.95× 实测可见 DOM 200→178，本机帧率已顶格 60fps；收益定位于低端设备与更深缩放，fit 全景收益≈0。
- **命中/框选空间索引**：`BoundsIndex` 宽相位查询接入 hitAt 与 marqueeSelect（精确判定不变、输入顺序保持）；200 档收益有限，为第 6 轮 5k/10k 规模门禁建立基础设施。
- **候选调整**：标签迁单层 canvas（原候选②）的 2D 全席号紧迫性消失（复测达标），移至第 4 轮与 3D 软件渲染优化、标签预算合并实施；完整 5 次×DPR1/2 基线实测约 3 小时，列入第 4 轮门禁轮（本轮取 DPR1 run1 预/后对比）。
- 验收：单测 259 项（viewportCull 3 项）+ 全量 e2e + vue-tsc/build/Sites/docs；改动前/后缩放探针与门禁记录存 benchmark-results/。


### 2026-11-08 · 会场编辑撤销历史面板（UX164；路线图第 2 轮）

- **撤销历史弹层**：工具栏新增"撤销历史"入口，按"可重做 / 当前修订 / 可撤销"分组列出检查点（操作标签 + 步数 + 目标修订，最新在前）；点选单条即多级回退或重做。操作标签覆盖全部提交路径：房间尺寸、对象增删改/复制/粘贴/阵列、空间要素、模板桌组、重做回传；旧快照缺省"更早操作"。
- 实现与边界：历史条目扩展 `historyLabel`（HistorySnapshot，纯数据向后兼容）；`RoomEditor` 重构链式 `applyUndo/applyRedo`——多级回退在同一 tick 内以返回状态推进并逐次提交（满足宿主侧修订 +1 校验），遇保护规则中断时诚实报告已完成步数；每次撤销/重做仍各生成新修订（既有语义），回退 N 步 = N 次修订且每步可单独重做；锁定/分配保护不变；历史仅会话内存。
- 验收：单测 256 项（标签链路记录与回传）+ e2e 全旅程（3 步历史 → 2 级回退 → 2 级重做 → 单步回退，修订精确断言）+ 浏览器实测截图 venue-history-panel-20261108.png；全量 e2e、vue-tsc、build、Sites、docs 检查通过。实现备注：修复过程中确认面板/弹层按钮曾被工具栏 30px 图标按钮宽度规则命中导致内容截断，已在该弹层内显式覆盖。


### 2026-11-08 · 会场编辑数值输入↔画布联动（幽灵预览，UX163；路线图第 1 轮）

- **幽灵预览**：属性面板修改所选对象 X/Z/朝向且尚未预览时，2D 画布在该位姿叠加半透明幽灵投影（区别于候选虚线样式）；Esc、还原输入、切换选择即清除；确认仍走既有"预览对象修改→确认"两段式。越界草稿同样显示幽灵（纯视觉），越界由预览校验拦截并给出错误。
- 实现与边界：新增 `venue-ghost.ts` 纯逻辑（几何变化判定、非有限输入拒绝、名称变化不产生幽灵、候选/手势互斥）；多选对象无幽灵（整体位移走批量流程）；3D 不启用（沿用属性编辑回 2D 口径）；幽灵不产生修订/历史、不参与命中/吸附/检查。
- 验收：单测 255 项（幽灵 5 项）+ e2e（草稿→幽灵出现、越界预览被拒后保留、还原清除，4 视口）+ 浏览器实测截图 venue-ghost-preview-20261108.png；vue-tsc、build、Sites、docs 检查通过。同日登记六轮路线图（计划 15.16 六节），本轮为第 1 轮。


### 2026-11-07 · 会场编辑体验打磨：3D hover 提示、2D 候选样式统一与全局样式根治（UX161/162）

- **3D hover 高亮与指针提示（15.16 登记项落地）**：3D 观察态指针悬停物品显示跟随式名称提示与 pointer 光标，对象以悬停色调高亮（优先级低于选中/候选，不覆盖模板自定义色）；拖拽、3D 编辑、候选处理、指针离开画布时清除。实现为投影色调刷新（`setHover`，不走整体 sync）+ 50ms 节流射线拾取；悬停为观察辅助，不改变选择与业务事实。单测补 hover 优先级/清除/拓扑不重建；浏览器实测截图 venue-3d-hover-20261107.png。
- **2D 候选虚线样式统一**：面板按坐标添加、键盘粘贴、标准会议布局产生的候选此前在 2D 画布无虚线标识（`previewObjectIds` 只传 3D），与 3D 候选色调不一致；现传入 `VenuePlan` 与画布手势预览合并，2D/3D 候选视觉一致。仅视觉标识，校验与修订语义不变；e2e 断言粘贴候选虚线样式。
- **全局样式泄漏根治（回归预防）**：`styles.css` 的全局 `label` 纵排规则排除以 label 为根的 Element Plus 组件（ElCheckbox/ElRadio/ElSwitch）——UI-10 类回归不再复发；`dl` 85px 两列网格限定 `.app` 页面内区域，传送挂载的 ElDialog 不再被命中——UI-01/02 类回归不再复发（弹窗内 dl 均已显式声明布局）。快捷键弹窗、布局方案卡、显示菜单复选框浏览器复验（venue-shortcut-help-20261107.png）。
- 验收：单测 250 项、相关 e2e 33 项与全量 e2e、vue-tsc、build、Sites、docs 检查通过。限制：悬停拾取节流 50ms，性能门禁口径不变；dl/label 收敛后新弹窗若需两列 dl 应显式声明而非依赖全局。


### 2026-11-07 · 会场编辑剪贴板 Ctrl/⌘ C/V/X（15.16 登记项落地，UX158）

- **复制（Ctrl/⌘ C）**：所选 1—N 个物品快照进会话剪贴板（锁定物品跳过并说明）；**粘贴（Ctrl/⌘ V）**：以指针位置为锚点（指针不在画布时相对源位置偏移 0.5 米）生成粘贴候选，确认后一次修订整批落场；**剪切（Ctrl/⌘ X）**：复制 + 删除候选，确认删除后剪贴板仍可粘贴（快照语义），所选含锁定时拒绝剪切。
- 实现：新增 `venue-clipboard.ts` 纯逻辑与 `PasteObjects` 命令（新身份、席位重锚定、模板绑定随源延续、整批一次修订可撤销），粘贴走既有预览-确认管线与全部守卫（只读/候选/未预览输入/3D/焦点在输入框）；剪贴板仅会话内存，刷新清空，不携带人员分配或锁定。
- 验收：剪贴板单测 14 项（深拷贝、相对排布、身份/席位校验、越界拒绝、绑定延续、源删除后粘贴）+ e2e 剪贴板旅程（复制→粘贴→撤销→剪切→删除→粘贴恢复，修订精确断言）+ 浏览器实测截图（venue-clipboard-paste-candidate-20261107.png）；vue-tsc、build、Sites、docs 检查通过。限制：源已删除的快照粘贴为普通合成对象（模板绑定不延续）。

### 2026-11-07 · 会场编辑完整标尺条与光标实时坐标（15.16 登记项落地，UX159）

- 显示菜单"显示房间刻度"升级为**"显示标尺与刻度"**（单一开关，无双入口）：开启后画布顶/左出现屏幕空间标尺条（米刻度按视口步距自适应 0.1—100 米、副刻度按屏距显隐、指针位置指示线），顶部标尺右端显示指针世界坐标读数（毫米取整米口径，未标定坐标不表示实测）；指针离开画布读数显示"—"。既有房间边缘刻度保留同一开关之下。
- 实现：新增 `venue-ruler.ts` 纯逻辑（5 项单测）；`VenuePlan` 按 viewBox 与 xMidYMid meet 推导世界→屏幕映射；读数含 `data-cursor-x/z` 供断言。
- 验收：display.spec 扩展标尺/读数/开关往返断言；浏览器实测截图（venue-ruler-cursor-20261107.png，读数 X 6.000 / Z 4.000 米）；vue-tsc、build、Sites、docs 检查通过。限制：标尺与读数仅显示，不参与吸附/命中/检查/几何；显示偏好刷新清空。

### 2026-11-07 · 会场编辑 2D↔3D 切换保留相机（15.16 登记项落地，UX160）

- 此前 3D 视图以 v-if 渲染，每次切 2D 即卸载、重进 3D 重置为全场视角；现离开 3D 时捕获相机快照（模式/位置/目标/近远裁剪），重进 3D 恢复上次视角并给出"已恢复上次3D视角"状态，预设按钮 aria-pressed 与恢复模式一致；房间几何变化后快照失效回退全场 fit。
- 实现：`RoomView3D` 新增 `initialCamera` prop 与 `cameraState` 暴露，canvas 输出 `cameraMode/cameraPosition` 诊断属性供验收断言。
- 验收：e2e 断言 3D→入口人眼→2D→3D 恢复 eye 模式与相机位置；浏览器实测截图（venue-camera-restore-20261107.png）；vue-tsc、build、Sites、docs 检查通过。限制：仅观察状态不是场景事实；视角平滑过渡仍为 15.16 单独后续项。

### 2026-11-07 · 会场编辑修复与清理：布局方案失败可见、UI-12 关闭、存量 e2e 修复

- **布局方案静默失败修复**：标准会议布局方案生成异常此前被 `catch { return null }` 吞掉（对话框既无方案也无提示）；现改为可见的"布局方案生成失败：原因"警告。防御性修复——UI 未发现可自然触发的生成器异常（小房间/极端人数降级为 canGenerate=false），提示通道经类型检查与正常路径回归验证。
- **阵列示意图对齐（UI-12 关闭）**：两条轴线改置于贴近来源格一侧并跨过栅格间隙，线与来源格相连不再悬空；截图 venue-array-map-20261107.png，巡检清单"记录待议"关闭。
- **删除遗留 React 死代码**：`main.jsx`/`App.jsx`（index.html 用 main.ts，无引用无依赖）。
- **存量 e2e 修复**（均经 HEAD stash 构建复验为本轮之前已失败，非本轮引入；因阻塞本轮验收一并修复）：①8b9a017 迁移 ElSelect 后 fixtures/layout-template 的原生 `selectOption` 失效，改 `pickOption`；②UI-06 席位口径文案改动后 layout-template 断言未同步；③display 菜单因 EP option 传送挂载到 body 触发 outside 关闭，用例改确定性开合；④`pickOption` 限定在打开中的 popper 内点选并支持 RegExp 选项名（空间要素列表项同带 role=option 会误命中）；⑤intent-feedback 空场断言对齐 17734be hasRoom 区分后的当前文案。
- 验收：修复后 layout-template 9 项、display 3 项、regions、intent-feedback 全过；单测 249 项、check、build、Sites、docs 检查通过。


### 2026-11-06 · 会场编辑搜索联动对象类型 + 数值输入联动评估登记

- **搜索联动对象类型**：物品库搜索唯一命中预设时，“对象类型”下拉自动同步（搜索“讲”→“讲台”），使“在画布放置/按坐标添加”与正在浏览的卡片一致；多命中或清空不改变当前类型。浏览器实测三组唯一命中逐一同步。
- **数值输入与画布联动（15.16 登记项）评估结论**：方向正确、本轮不实施——推荐“输入时画布幽灵预览”（半透明草稿投影，不写确认态、不生成候选、Esc/还原清除），需处理与手势/候选互斥、3D 一致性与撤销语义边界；作为该项设计输入登记，待单独批次实施。现有“属性输入未预览”徽标与守卫维持误操作防护。
- 验收：vue-tsc、手势单测 33 项、build、4 项 Sites、docs 检查通过；清单第六批记录同步。

### 2026-11-06 · 会场编辑新增 Ctrl/⌘＋拖动复制（15.16 登记项落地）

- 2D 画布 **Ctrl/⌘＋拖动对象 = 复制拖动**：副本从源位置随指针移动，松手在落点提交一次 `CopyObject`（全新身份，不携带人员分配或锁定，越界整笔拒绝）；无位移单击保持既有 Ctrl/⌘ 加选/取消选择语义；拖动期间 Shift 锁定主位移轴（复用既有约束）。
- **语义定案**：15.16 原登记“Alt+拖动复制”与既有 Alt=吸附旁路冲突；定案改用 Ctrl/⌘（Office 惯例 Ctrl+拖动=复制），Alt 语义零回归，指针提示与快捷键说明同步。
- 实现：`venue-gesture.ts` 新增 `drag-copy` 手势模式；`VenuePlan` 拦截接线、手势条显示副本坐标与“复制拖动预览”状态；副本落点越界沿用画布“超出房间范围”守卫。
- 验收：新增手势单元测试（移动提交一次、无位移 null、Shift 锁轴、身份/席位随复制）230 项全过；浏览器实测 Ctrl 拖拽创建副本（修订 +1、副本被选中）、Ctrl+单击加选保持、Ctrl+空白拖框不受影响；vue-tsc、build、4 项 Sites、docs 检查通过。追踪表 15.16 对应条目以本节为证。

### 2026-11-06 · 会场编辑定向优化小批：筛选计数、搜索 Esc、阵列示意对齐与定位健壮性

- 限定优化/迭代/补充、不扩功能的一批小项（清单 UI-15—17 + UI-12 修复）：
- **分区筛选内联对象计数**：下拉选项显示“A分区（N 个对象）/（空）”，口径沿用已确认占地相交，筛选前可见各分区命中量。
- **搜索框 Esc 清空**：物品库/场景对象共用搜索框按 Esc 一键清空并保持焦点，title 有提示。
- **阵列示意图对齐（UI-12）**：箭头线与来源格显式网格落位（+X 向右、+Z 向下贴合来源），消除自动布局悬空偏移。
- **locateIssue 健壮性（UI-17）**：包裹 try/catch（异常转可见错误条）、`objectIds/featureIds` 判空防御——此前报告字段形状异常时定位静默无反馈。
- 验收：四项浏览器逐项复验（Esc 清空、下拉计数、示意图贴合、locateIssue 回归 status 正常）；vue-tsc、229 项单元、build、4 项 Sites、docs 检查通过。性能项登记不实施：本自动化环境 rAF 挂起无法可信度量帧级优化（视口剔除/标签 canvas 合批/空间索引接入为下一步候选，实施前须真实环境基线）；8 物品场景实测单次预览 1.5ms，瓶颈在渲染层，既有 200 物品 FAIL 口径不变。

### 2026-11-06 · 会场全功能巡检第三轮：检查项定位反馈与物品库空分类修复

- 全功能走查（活动切换、显示菜单、搜索、面板滚动、按坐标添加、连续放置、全选、属性滚动、阵列/排列、拖拽吸附、旋转手柄、右键菜单、键盘微调、空间要素、空间检查、3D 相机预设/人眼视角），复核 EP 组件化无手写重复控件。
- **检查项定位反馈（UI-14）**：空间检查报告的“查看首个待核验项”原先仅静默高亮关联要素，无任何状态说明；现定位成功路径补“已定位检查项 SPxx · 标题；关联要素已在列表中高亮”反馈，无对象/要素目标的检查项补滚动到报告卡片。复验 status 与要素高亮一致。
- **物品库空分类（UI-11）**：搜索无匹配时空分类标题（如“桌椅”）不再渲染。
- **环境定性（不修代码）**：自动化窗格 rAF 挂起导致 Element Plus 弹窗关闭 transition 不收敛（overlay 停留 display:block），开关状态 ref 与 Vue 状态均正常——与 2026-11-05 已登记的“自动化窗格 rAF/ResizeObserver 交付挂起”限制同源，真实浏览器不受影响；弹窗验证改用状态读数，`tab.screenshot({clip})` 过期帧拼贴假象亦同源记录。
- 验收：vue-tsc、229 项单元、build、4 项 Sites、docs 检查通过；浏览器实测上述走查项与修复复验（状态读数 + 全页截图）。清单新增第三轮巡检记录（UI-11—14，UI-12 为视觉待议项不改动）。

### 2026-11-06 · 会场 UI 巡检修复：弹窗排版、放置手势切换、候选核对出口与多选点击语义

- **弹窗排版修复（巡检 UI-01/UI-02）**：全局 `styles.css` 的 `dl { grid-template-columns:85px 1fr }` 泄漏进快捷键说明与标准布局方案卡的行级 `div`，长中文说明被压成逐字竖排、方案摘要不可读；两处局部 `dl` 显式声明单列模板后恢复，`1440×900`、`1100×800`、`760×700` 三档复核正常。
- **放置手势切换定案（UI-04）**：放置手势中选择新预设改为**显式取消旧手势并进入新类型放置**（画布底部手势条命名当前类型：放置显示物品名、复制显示“复制·来源名”；状态栏提示“已切换放置：X；原放置手势已取消。”）。实测挖出两层既有守卫缺口：面板 `busy` prop 含放置态导致预设点击根本不 emit place（这正是“高亮已切、手势未变”的直接原因），新增 `placing` prop 放行；`beginPlacement` 守卫含 VenuePlan 的 active 信号（放置激活时恒 true）同样拦截，已从守卫移除。端到端验证复制手势→切长桌→点击创建（席位 50→58，一次修订）。
- **候选核对显式出口（UI-05）**：标准布局候选浮层保持浮层形态，候选结论行新增“适应候选范围”（2D 缩放至候选包围盒；3D 先切回 2D）与“收起摘要/展开摘要”两个出口，确认前最后排候选对象可核对。
- **方案席位数口径（UI-06）**：经 `venue-layout-blueprints` 核实 50 席/目标 48 人属满桌配置的正常超配；方案卡头部文案改为“席位<目标→未满足目标 N 人；席位>目标→容量 N 席 · 覆盖目标 M 人；相等→满足目标 N 人”。
- **多选点击语义（UI-07）**：多选中**无位移单击**已选对象收敛为该对象单选，**拖动仍整组移动**（批量保护不回退）；悬停提示补“拖动整体移动 · 单击收敛为单选”。修复实现期竞态：手势结束时 VenuePlan 的 `busy(false)` watch 尚未 flush，`emit("select")` 被父级交互守卫（`gestureBusy`）拒绝，收敛分支先同步 `emit("busy", false)`。浏览器实测单击收敛、拖动整组提交（6 对象一次修订）。
- **第二轮巡检小项（UI-08/09/10）**：空场文案不再写死“右侧”并新增“打开房间配置面板”直达按钮（窄视口面板折叠时表单可直达）；标准布局“目标分区”占位改为“自动最大可用区域”（对齐空值语义）；修复“包含舞台”勾选框与文字竖排——根因是全局 `label { flex-direction:column }` 污染 ElCheckbox 内部 label（所有视口均受影响），`.layout-inputs label` 同步收紧为直接子级选择器。
- 验收：`vue-tsc` 通过、229 项单元通过（改动后复跑）；浏览器实测上述全部旅程（快捷键/方案卡三档视口、宴会方案口径、候选适应与收起、手势切换端到端、多选点击收敛与整组拖动、空态直达、目标分区占位、包含舞台同行），证据存 `docs/design/screenshots/venue-audit-fix-01…09-*-20261106.png`；问题清单状态与交互定案已更新至 `docs/planning/会场UI巡检问题清单-20261105.md`。本轮未跑 e2e（按交接建议执行针对性浏览器验收），未做生产部署或验收结论变更；`npm run build` 与 `test:sites` 在本轮收尾统一执行。

### 2026-11-05 · 会场编辑 UI 巡检：顶栏撤销/重做禁用原因可达

- 系统性 UI/交互巡检（通用布局扫描脚本覆盖无选择/选中/候选/错误/3D/模板页签/760 窄视口七态 + 长名称/极值/快速操作三类探针）：布局类未发现新的溢出、压缩或裁剪问题；长名称在快捷条/错误条/画布标签按既有截断与 title 完整可读；角度 1000°、X=-5、席数 24、房间宽 0/300 等极值全部被既有守卫正确拒绝且无崩溃；连点撤销/重做、快速 2D↔3D 切换无残留或半批状态。
- 发现并修复 1 处可达性缺口：房间或属性输入未预览、只读、候选待确认、无历史时，顶栏撤销/重做按钮被禁用但无任何原因说明（UX153"禁用原因可达"原则漏覆盖这两个图标按钮）。补动态 title（撤销：只读/候选待确认/输入未预览/还没有可撤销的操作；重做对应文案），仅解释禁用原因，不改变守卫与撤销语义。浏览器实测四态 title 与可用性，e2e 相关 31 项通过。

### 2026-11-05 · 会场编辑反馈修缮：剧院式命中、左栏排版与房间刻度

- **剧院式选中范围修复**：此前 2D 只能靠座位圆（8px 容差）选中剧院式，本体中部（座位间隙）点不中；命中距离扩展至整块占地（`venue-hit` 按 width/depth 矩形计算）。因 `bodyParts(剧院式)` 保持为空（3D 低模与坐向计算共用该代理），3D 渲染、AABB、吸附与空间检查不受影响。命中单测补本体中心/内部空隙/占地外 3 项断言。
- **左栏物品库排版修复**：全局 `button { white-space:nowrap }` 继承进目录卡片，"1.8×1.8×0.75m / 10 业务席位" 等尺寸串无法换行，内容（93px）溢出卡片（82px）；卡片改 `white-space:normal`、说明文字 10.5px 并允许断行，图形高度微调，下拉占满整行。
- **房间刻度开关（新增）**：画布显示菜单新增「显示房间刻度」（默认关，`CanvasDisplay.scale`）；开启后沿房间顶/左边渲染米刻度线与米数标注（1 米细分，主刻度按网格步距），线宽/字号走既有 `--venue-px`/`--venue-label-size` 屏幕恒定变量。仅显示偏好：不改几何、修订、命中、吸附或检查，缩放前后视口不变，刷新清空沿用既有口径。完整标尺条与光标实时坐标保持计划 15.16 后续项。
- 验收：check、229 项单元（新增命中 3 项）、build、4 项 Sites 通过；display/editor/editor-snap 相关 e2e 19 项（含刻度开关往返用例）通过；浏览器实测剧院式本体中心单击选中、刻度 33 线/33 标注、卡片换行正常。截图存 docs/design/screenshots/：venue-feedback-ticks-hit-panel-20261105.png。追踪表 UX156 备注修订并新增 UX157。

### 2026-11-05 · 会场编辑操作效率增强（计划 15.16 后续项第 1 批）

- 新增 2D 交互：拖动对象（单选与整体移动）期间按住 **Shift** 沿主位移轴锁定另一轴（相等视为水平），吸附与对齐参考线只作用于自由轴、不推动被锁轴；拖动**旋转手柄**时按住 Shift 按 **15° 步进**量化（与 ±15° 按钮共用一次候选一次修订语义）。Alt 临时关闭吸附语义不变，**Alt+拖动复制仍为后续项**（Alt 已被吸附旁路占用）。
- 新增 **Ctrl/⌘＋拖框相交选择**（AABB 穿越即选）；默认拖框仍为完全包含式，隐藏/锁定守卫不变。对应规格 43.x 既定目标"穿越选择作为可见选项"，以修饰键为独立开关。
- **剧院式对象 2D 补占地虚线轮廓**（浅底+虚线描边+屏幕恒定线宽），解决"只剩漂浮座位圆"的辨识问题；仅视觉呈现——不参与命中距离、占地包围盒（bodyParts 保持为空）、吸附或空间检查，不改变 3D 与桌型能力。
- 纯函数新增于 `venue-gesture.ts`（shiftConstraint/quantizeRotation/marqueeSelect），手势管线 updateGesture/finishGesture 透传 shiftKey；帮助与快捷键说明同步。
- 验收：check、228 项单元（新增 4 项）、build、4 项 Sites 通过；相关 e2e 27 项（含 Shift 拖拽/旋转步进/相交框选 3 项新用例）通过；浏览器实测：Shift 拖动 z 轴锁定、手柄旋转 -45°（15° 倍数）、穿过矩形包含式 0 选/相交式 2 选、剧院式轮廓渲染。追踪表新增 UX154—156（状态待实现，局部证据）。计划 15.16 对应条目标记本轮（Alt 复制除外）。

### 2026-11-05 · 会场编辑全流程走查：交互流畅度与显示修复

- 全流程浏览器走查（房间、放置、选择、拖拽吸附、旋转、批量、右键、阵列、排列、删除、空间要素、检查、标准布局、模板、活动切换、3D 往返、显示菜单、属性、窄视口），逐相计时定位卡顿源并修复：
- 画布卡顿主源（缩放）：标签包围盒缓存原按"文本+当前字号"作键，缩放时每帧 456 个文本各触发一次 getBBox 强制重排，42 物品场景连续滚轮缩放可冻结页面 30 秒以上。改为按文本内容缓存归一化包围盒（随字号线性还原），同场景实测 24 轮缩放每次派发 0ms、无长任务。
- 画布卡顿次源（拖拽/平移）：手势期间每帧仍对全部文本做标签避让重排。现手势进行中推迟全量重排、结束（含取消）时补算一次；42 物品场景 60 步拖拽 11ms/120 步悬停 4ms、无长任务。
- 显示修复：物品悬停高亮此前因 v-memo 依赖缺失而不出现（仅在拖拽等其他重渲染时偶然显现）；补悬停依赖后正常。42 物品、456 标签场景布局正确。
- 健壮性：2D 画布像素尺寸改在挂载时同步测量一次，不再完全依赖 ResizeObserver 首帧回调（慢环境/活动切换重挂载时曾出现标签按 1px 宿主计算成 213 米字号、画布不可点）。
- 文案：无选择时的画布意图在有已确认房间时显示"未选择物品"，仅空场时显示"空场待编辑"（venue-intent 新增 hasRoom 输入并补单测）。
- 验收：check、224 项单元、build、4 项 Sites 通过；全量 Chromium e2e 回归通过；浏览器实测 42 物品/456 标签场景缩放、拖拽、悬停、框选逐相计时无长任务，窄视口 1024/700 无结构性错位；另在 500 物品大场实验场景（PERF-GMIX-VENUE-500，44 组合块/504 席/551 文本）复测缩放 24 轮每轮 ≤0.9ms、悬停/拖拽/框选毫秒级、批量候选取消正常，修复在大场量级成立。截图存 docs/design/screenshots/：venue-flowfix-hover-fit-20261105.png、venue-flowfix-lab500-fit-20261105.png。剧院式在 2D 仅呈现座位圆（无本体矩形）为既有既定呈现，本轮记录未改动。已知环境限制：本机自动化窗格 rAF/ResizeObserver 交付挂起，测量用垫片驱动，绝对帧率以实机与既有性能门禁为准（200 物品 2D 帧 FAIL 口径不变）。

### 2026-11-05 · 会场编辑交互缺陷与显示保真修复

- 修复拖动吸附阈值量纲颠倒：`6/(fit宽/像素宽)` 实际约为数百米（本应 6 屏幕像素≈0.1 米），导致不按 Alt 几乎处处被吸走；现按手势起点 `getScreenCTM` 实际缩放换算（`worldSnapThreshold`，随缩放与 letterbox 变化），并补"远离参考线自由拖动不吸附"e2e 回归用例。吸附命中输出补 3 位小数取整，避免浮点噪声进入已确认状态。
- 修复框选最小位移误写为 4 米（`Math.max(1, 米/px)` 恒取 1）：现按 4 屏幕像素判定（与手势 `changed` 同源常量），小于 4 米的精确框选不再被当成点击清空；新增小框选选中回归用例。
- 画布覆盖元素线宽/虚线改为屏幕恒定：房间边框、原点角标、空间要素描边与禁放虚线、框选矩形、吸附参考线、空间检查标记半径/叉线/文字改按新增 CSS 变量 `--venue-px`（1 屏幕像素对应的世界单位）换算，缩放 25%—800% 不再出现过粗/不可见（基线 381% 下参考线约 15px 粗条，修复后 1.5px）。
- 修复"连续放置同类对象"复选框整体失效：UX153 的 EP 化在 `RoomObjectsPanel` 使用 `<ElCheckbox>` 但漏导入组件，模板渲染为未解析标签（无原生 input、不可读屏、点击无效）；补导入后连续放置恢复，对应 e2e 用例恢复通过。
- 小项：删除快捷键在 Delete 外同时接受退格（Mac 主删除键），快捷键说明同步。
- 验收：check、224 项单元、build、4 项 Sites、80 项全量 Chromium e2e（含 3 项新增/改目标回归）通过；浏览器实测自由拖动精确落点、6px 内吸附、小框选生效、381% 缩放参考线 1.5px。截图（Chrome headless 1440×900、本地合成房间）存 docs/design/screenshots/：venue-uxfix-snap-guides-381-20261105.png、venue-uxfix-snap-guides-fit-20261105.png、venue-uxfix-marquee-20261105.png。追踪表 UX151 备注补充本机证据，状态保持待实现；既有 2D 帧 FAIL、物理输入与实机资格缺口不变。

### 2026-11-04 · 会场编辑交互体验优化与保真度修缮

- 新增会话内交互：场景操作重做（顶栏按钮与 Ctrl/⌘+Shift+Z、Ctrl/⌘+Y，新提交使重做失效）；多选批量旋转±15°与批量删除预览（一次候选一次修订一次撤销，锁定/分配/席位引用整批拒绝）；画布对象右键菜单（复制/旋转/删除预览/属性，多选排列与批量删除，Esc/外点关闭、键盘可达）；拖动吸附与对齐参考线基础版（对齐其他对象边/中心与房间线，Alt 临时关闭，旋转与放置不吸附）；3D 席位选择与禁用/预留策略状态联动（此前 3D 席位事件未接线）。
- 保真度修缮：场景页签与画布工具补激活态；禁用原因改为可见/读屏可达（不再依赖 disabled 按钮的 title）；锁定对象与旋转手柄光标语义修正；快捷键帮助空格文案对齐实现；空间要素切类型不再覆盖已输入名称；错误条与操作按钮分行；顶栏统计栏补活动名与会话草稿标识；控件高度/圆角收敛为统一档位、主色改走 CSS 变量、画布浮层统一卡片规格、对象列表补 hover 与隐藏行弱化、布局弹窗加宽且方案卡纵向堆叠。
- Element Plus 对齐：建立全局 `--el-*` 与自有设计 token 桥接；会场编辑器内 15 处原生下拉改 el-select、分类显隐/连续放置/包含舞台等复选改 el-checkbox，保持既有 aria-label、role、文案与候选确认管线不变；e2e 新增 pickOption 交互 helper 并同步改造全部受影响用例。
- 验收：逐批 check、223 项单元、build 通过；EP 批次后 77 项全量 Chromium UI 回归通过（缺陷批次后 79 项）；追踪表新增 UX148—153。浏览器验收截图（Chrome headless 1440×900、本地合成房间与演示数据）存 docs/design/screenshots/：吸附参考线拖动中、对象右键菜单、多选批量旋转候选、重做恢复、3D 观察；WebGL 席位点击互认的射线拾取在自动化中未稳定命中，留待人工验收。成组、剪贴板、标尺/测量、3D gizmo、相机保持、JSON 导入导出等已登记于计划 15.16 后续项，不在本轮实施；既有 2D 帧 FAIL、物理输入与实机资格缺口不变。

### 2026-11-04 · 常用会议布局模板扩展

- 标准会议布局新增宴会圆桌和分组研讨两类会话内模板：宴会支持每桌6/8/10/12席并预留合成中央走道；研讨支持长桌每组6/8/10/12席或固定6席课桌式组，均生成普通对象并可继续批量编辑、检查和3D评审。
- 共享`CreateVenueLayout`扩展复核每桌/每组席数、分组桌型、设备组合、容量和整批原子性；确认仍一次修订、一次撤销，取消不写身份。新增领域与UI回归覆盖走道、容量、取消/确认、显式SP01和撤销；不新增独立座位、自定义资产、生产模板库或安全认证。
- check、213项单元、build、4项Sites、79项Chromium UI及文档一致性检查通过；本轮仅做功能回归，未重跑200性能诊断。既有2D帧FAIL、物理输入、实机资格和安全认证缺口保持不变。

### 2026-11-04 · 标准会议布局真实空间适配第4轮

- 固定场景回归覆盖企业小/大会议室、酒店多功能厅、复杂空间和既有设备，真实UI完成目标ZONE、自动朝向、三档预检、候选取消/重预览确认、SP03失败定位修复、过期显式重检和3D往返；席位身份与修订保持。
- 独立Chrome原生125%复核方案弹窗、预检详情、关闭/Esc焦点返回；check、211项单元、build、4项Sites及77项UI回归通过。带空间要素200物品短诊断2D帧p95 83.20/83.30ms仍超过25ms，整体FAIL，完整资格证据保持INCOMPLETE。

### 2026-11-03 · 标准会议布局真实空间适配第3轮

- 标准布局三档方案在假想“既有固定设备+预计新增对象+空间要素”场景上运行现有SP01—SP04轻量预检，卡片区分受限通过、未知和失败，失败展开检查项、原因、对象身份与稳定`featureId`并禁用生成。
- 共享`CreateVenueLayout`复核同一预检口径，SP01—SP04失败整批拒绝；预检不写报告或修订，确认后正式空间检查仍需显式执行。check、210项单元、build、4项Sites及76项Chromium UI回归通过；带空间要素200诊断尚未执行。

### 2026-11-03 · 标准会议布局真实空间适配第2轮

- 标准布局支持自动/北/东/南/西前方方向；自动优先读取既有大屏或舞台朝向，其次取主入口对侧。0.25米可用区域搜索同时避让空间要素和固定设备，四向生成通过同一坐标/朝向变换，不改变房间与要素事实。
- 未锁定、0席、无分配的舞台/大屏/讲台可作为固定设备按原entityId和位姿复用，模板只补齐缺失设备；命令复核复用清单、设备资格、容量、空间占用和整批原子性，既有设备不移动。check、209项单元、build、4项Sites及75项Chromium UI回归通过；带空间要素200诊断尚未执行。

### 2026-11-03 · 标准会议布局真实空间适配第1轮

- 标准会议布局允许已确认房间读取既有空间要素；柱体、禁放区、主通道和入口作为占用约束，0.25米网格推导最大可用矩形，ZONE可选作目标区域。三档方案显示可用范围、避让数量和首个阻断稳定`featureId`，无法避让时禁用而不生成重叠方案。
- 共享`CreateVenueLayout`保持无物品、无分配、无模板绑定和整批原子校验，并新增候选对象对空间要素占用的复核；确认后仍需显式执行基础空间检查。check、207项单元、build、4项Sites、既有73项Chromium UI及新增真实要素专项通过；带空间要素200诊断尚未执行。

### 2026-11-03 · 标准会议布局模板首轮

- 会场搭建新增会话内“标准会议布局”：已确认空场可选择董事会长桌、U型、课桌式或剧院式，比较紧凑/均衡/宽松三档物品、席位、占用与容量摘要，再经既有对象候选整批生成普通对象；设备不产生席位，确认一次修订/一次撤销，取消或失败不写业务事实。
- 布局只允许无物品、空间要素、分配和模板绑定的空场，并复核全新entityId/anchorId/seatId、固定预设、边界和活动几何栅栏；间距为工程合成预设，生成成功仍需显式空间检查，不代表安全认证或生产模板库。
- check、206项单元、build、4项Sites及73项Chromium UI回归通过；新增桌面与紧凑视口矩阵，独立Chrome原生125%复核弹窗、Esc焦点、候选取消和画布稳定。既有200对象2D帧FAIL、软件标准3D失败和生产资格缺口保持不变。

### 2026-11-03 · 会场交互打磨第4轮：浮层命中与完整复验

- 修复画布右上快捷浮层父容器截获底层对象点击的问题：说明卡、空白和关闭态折叠区域穿透，仅真实按钮与摘要可交互；新增200对象真实UI用例直接覆盖原门禁失败对象。
- check、201单元、build、4 Sites及70条浏览器回归通过，覆盖桌面矩阵、紧凑窗口、键盘/焦点/中断、大场容量、保护样例、WebGL丢失和完整建场旅程。
- 正式原生200诊断完成10个独立进程与30.014分钟/100往返，身份/修订核对通过；2D帧rAF p95约67.6—68.7ms超过25ms，整体FAIL。原生125%房间弹窗可达；物理输入、GPU呈现、显存和完整资格缺口保留。

### 2026-11-02 · 会场交互打磨第3轮：空间检查与3D评审衔接

- 空间检查摘要与2D画布标记同源区分当前失败、已定位、旧报告和有坐标未知项；无坐标未知项不伪造位置，显式重检后清除定位标记。
- 定位→属性→修改→返回报告→重检路径保持焦点与未预览输入保护；几何修订后旧报告继续只读标记过期，不显示合格。
- 3D观察继续区分相机移动与显式单对象编辑，保留软件后端建议、近墙隐藏、低配和失败回2D；显示与定位状态不写业务修订。
- check、201单元、build、4 Sites及17项相关UI通过；旧性能失败与生产资格缺口不变。

### 2026-11-02 · 会场交互打磨第2轮：选择组成与候选审阅

- 属性与场景对象列表同步显示主选、次选和桌组/设备/锁定/隐藏/席位组成，混合选择继续只提供共同操作；主次选与隐藏状态在列表可辨。
- 排列和阵列改为稳定弹窗，不挤压画布；阵列实时核对总数、新增、席位增量与200容量，失败保持弹窗并聚焦相关字段。候选摘要先显示结论、增减、影响数量和下一步，完整稳定身份折叠查看。
- check、200单元、build、4 Sites及11项相关UI通过；共享命令、原子失败、身份、分配、锁定与撤销契约不变。

### 2026-11-02 · 会场交互打磨第1轮：意图与快捷键反馈

- 画布右上区域新增派生编辑意图，按错误、候选、放置、手势、未预览输入、隐藏、锁定、只读、3D观察/编辑和选择说明当前下一步；不新增可写业务状态或撤销历史。
- 新增Element Plus快捷键说明弹窗，仅登记实际支持命令，Tab受限于弹窗、Esc关闭后焦点返回触发按钮；文本输入和受保护状态继续屏蔽编辑快捷键。
- 2D强化主选/次选/悬停/临时投影和非法轮廓差异，长名称仍完整保留在属性与列表；新增意图派生单元测试和3项浏览器专项，check、199单元、build、4 Sites通过，完整UI最终轮复验。

### 2026-11-02 · 会场下一阶段第4轮：显示状态与完整旅程

- 画布显示入口标识已有隐藏分类，长名称/错误保留完整属性；3D帮助浮层可滚动、Esc返回焦点。错误字段入口在3D明确返回2D，切换保留错误与输入，候选不被隐式提交。
- 高倍定位后旋转手柄保持16 CSS px直径、24px命中区与1.5px描边，从物品边缘连接；Enter/空格沿用+15°共享旋转和撤销。席位错误按实际减席边导航，危险删除不误导修改席数。
- 3D识别已知软件后端并提示手动低配；未知不宣称原生，标准档不自动降级。真实WebGL丢失、隐藏选择与候选往返恢复，显示/相机不写业务修订。
- 冻结f6456dd完成DPR1/2各5原生进程、三视图各30秒与30.009分钟/100全显示往返；140项诊断PASS，完整资格仍INCOMPLETE。批量UI最坏p95为120.5/114.4ms，旧379.6/383.5ms失败和软件全席号116.7/133.4ms失败保留，详见技术路线5.5。
- 新完整旅程覆盖键盘精调、分类显隐、阵列/混选修正、取消确认、检查修复和双视图；四桌面及紧凑窗口验证继续归档。已完成默认完整200诊断和全席号独立对照，原失败/实机缺口保留，不等于生产上线。原生工具持续报告Mac锁定，本轮125%仍BLOCKED，不能沿用历史截图称通过。
- 用户解锁后补验冻结构建的原生Chrome125%：实际1267×658 CSS px/DPR1.25，隐藏选择、长名称输入、候选双视图、越界返回、弹窗焦点与专注模式均可达且画布稳定；该局部UI通过不改变物理输入、实机呈现和完整资格缺口。

### 2026-11-02 · 会场下一阶段第3轮：批量审阅与错误导航

- 属性状态/还原入口保持固定位置；单选不显示不可用的多选位移表单，多选优先整体位移。阵列明确行+Z/列+X及坐标间距；对齐按占地包围盒、分布按起始边等距，算法不变。
- 共享校验补充派生错误码、字段与稳定物品身份；越界可回到相关输入、定位实际存在的问题物品，未处理输入不被替换。候选详情保留完整身份与取消/确认，去除短暂裁剪按钮的入场动画。
- 普通200/实验、引用与锁定契约不变；检查、浏览器证据及短测见设计状态索引，旧性能FAIL保持。

### 2026-11-02 · 会场下一阶段第2轮：分类显隐与导航

- 共用画布显示菜单增加桌椅、设备、分区、通道、柱体、禁放区、入口七类开关；2D/3D共享偏好、刷新清空，不改统计、分配、目录或空间检查。
- 隐藏选择保留摘要及列表标识，须显示所选分类后编辑；拾取、框选和键盘排除隐藏物品，多选含隐藏项不暗中移动。空间要素显式显示定位保留2D退路，候选/放置期间禁止分类变化。
- 既有名称/席号/网格及标准/低配保持，模板操作前要求显示物品分类避免隐藏候选。check、196单元、build、4 Sites和55 UI通过；原生短测见状态索引，旧FAIL不升级。

### 2026-11-02 · 会场编辑下一阶段第1轮：键盘微调与反馈诊断

- 2D画布方向键0.1米、Shift起步1米，按住同方向临时预览、松键一次共享提交/撤销；Esc、失焦、页面隐藏、焦点离开、窗口变化或切视图取消，输入框/只读/锁定/候选不启动。
- 批量预览新增操作身份关联输入、命令、投影更新及候选DOM可见，驱动点击/断言分段保留原UI总往返口径；SVG CPU提交与GPU呈现未测，不能替代原300ms门禁。原慢项未复现时不宣称修复。
- check、195单元、build、4 Sites和51 UI通过；原生短测与截图见设计状态索引，原慢项未解。普通200、既有实验、业务身份与会话边界不变。

### 2026-11-02 · 会场体验第4轮：检查修复旅程

- 检查摘要区分未执行、当前问题、未知与过期；可定位首个问题，所选物品快捷条提供返回报告入口，属性未预览时仍阻断定位，不静默丢输入。
- 回到报告聚焦检查标题并滚动到摘要；问题详情保留来源与完整身份，修改后显式重检，不将受限通过解释为全场安全合格。浮层不增加底部占位。
- check、194单元、build、4 Sites、42 UI通过，原生125%实测画布稳定；门禁新增独立2D全席号压力参数。默认/压力分别冻结，不与历史软件或大场失败混池；完整200诊断已完成10个独立进程/30.020分钟/100往返：138项通过、2项批量UI p95超300ms，整体FAIL；软件标准3D压力FAIL和6类完整资格缺口保留，结果见设计状态索引。

### 2026-11-02 · 会场体验第3轮：轻量3D评审

- 八类已有物品增加桌面/支撑、椅面/椅背/椅腿及设备轮廓；共享实例几何与Lambert材质、环境/方向光，无实时阴影/HDR/后处理；低配仍使用简化几何与平面材质。
- 自适应席号保持11px、按屏幕文字范围避让；全席号压力保持原世界尺寸对照，低配无席号。选择/候选/占用颜色有区分，透明图集空白不扩大文字拾取范围。
- 画质/标签/近墙偏好跨视图保留，退出3D编辑不再被候选禁用，不丢候选。check、194单元、build、4 Sites通过；模型完整41 UI及标签收口后35相关UI通过，短测和资格限制见状态索引。

### 2026-11-02 · 会场体验第2轮：命中与操作反馈

- 细小/旋转物品按真实轮廓优先拾取，最小8 CSS px容差不改业务占地，U型内空不会填实；平移、拖动、锁定、只读和未预览输入有直接提示。
- 快捷条减少重复坐标说明，删除/详情收入更多菜单，保留Esc和焦点；空数值就近报错，不把空朝向转成0，混选位置/朝向不同值明确表达。
- check、191单元、build、4 Sites、34相关UI及菜单/输入专项通过；大场独立入口/容量仍保留，短测及限制见状态索引，不升级资格。

### 2026-11-02 · 会场体验第1轮：2D显示

- 默认自动名称/席号，按实际SVG文字边界避让、主选/悬停优先；远景减少重复类型，屏幕字号保持11px，完整席位身份与文字保留。独立画布显示菜单控制名称、席号、网格，跨双视图保留，刷新清空，不写业务修订。
- 网格密度随缩放，统一物品细线与较淡分区填色；文字逆向旋转保持阅读方向。全席号压力对照允许拥挤，不宣称全部可读。
- check、189单元、build、4 Sites、37 UI通过；预算提取后2显示专项复测通过。初始化顺序问题修正并验证console无错误；真实截图与短测见状态索引，资格不升级。

### 2026-11-02 · 大场最终候选的原生诊断证据

- 冻结733fa3b，原生M4/24GB的200物品/1724席完成DPR1/2各5个独立进程，三视图各30秒；首样本实际30.001分钟、1331轮预览取消和100次往返。完整身份/修订核对通过，140项诊断检查PASS；总体和布场资格仍INCOMPLETE，不能冒充16GB/8GB、GPU实际呈现、显存或生产资格。
- 187单元、check/build/4 Sites、同前端构建35 UI与新增设备形状点击复测通过；原生125%及WebGL故障恢复有真实截图。原生/软件/大场短测的超标与中断均保留，未放宽阈值或普通200保护。
- 原始gzip、逐DPR分布、只读重算和预检归档；诊断重算140项一致，B5/B10/未支持剧院排面继续阻断。RSS增长原因未判定，不以JS堆子项通过宣称无泄漏。详见技术路线5.3及设计状态索引。


### 2026-11-01 · 大场六轮第6项：资格证据与恢复收口

- 2D桌组内部SVG按几何签名复用，3D多选共同高亮；选中、占用及数值候选仍由共享事实派生，不增加业务状态或撤销历史。
- 加入纯设备200物品/0席实验样例；采集实际内容视口、方法/资产指纹、Unix进程RSS及与候选token匹配的CPU绘制完成标记，明确实际GPU呈现未测。
- 资格改为校验带文件SHA的原始证据与子引用，支持gzip记录离线重算；单独PASS声明不能满足实机、身份、呈现、冷数据或恢复要求。启动/阶段检查点保留中断，不把短测未超标判为正式PASS。
- check、187单元、build、4 Sites、35 UI通过；原生Chrome125%候选/错误/设备及WebGL上下文丢失回退有真实截图。短测、长测及缺失实机资格持续记录在技术路线5.3和设计状态索引；不提高普通200容量，不宣称万人或生产通过。

### 2026-11-01 · 大场六轮第5项：显式扩容实验

- 独立空场实验入口，普通200不变；500/1000/1003及200最大配置共用容量上下文，添加/复制/阵列/预览/确认/撤销一致校验。未知profile阻断，实验退出处理输入后明确清空整个会话，不截断对象。
- 新增真实UI合成160×160×6米/20区固定样例，无名单与自动排座；CLI按profile执行，不再硬编码200文件名或长测对象数，冻结测量脚本与实际二维形状/标签。
- check、177单元、build、4 Sites、32 UI通过；退出焦点复测后通过。千桌万席及1003混排功能可操作，最大200圆桌4800唯一中文全标签/低配切换通过；短测及资格限制见状态索引，不等于大场性能支持。


### 2026-11-01 · 大场六轮第4项：分区操作与检查索引

- 对象列表虚拟滚动并保留键盘焦点；按已确认ZONE占地筛选/定位，筛选不清除跨区选择。未处理输入仍阻断定位/换选，成功处理后清除旧错误。
- 检查仅用占地索引缩小候选及栅格范围，精确判定/顺序/修订语义不变；冻结旧实现作40组完整报告对照。
- check、174单元、build、4 Sites、27 UI通过；原生短测和真实截图归档，完整规模/硬件资格未完成。


### 2026-11-01 · 大场六轮第3项：标签预算与帧调度

- 标准默认自适应席号，选中优先和屏外/小投影裁剪；观察浮层保留全席号压力对照，低配释放标签。不改变席位/候选/修订或画布高度。
- 合并同帧投影及绘制，隐藏/卸载停止；移除旧未使用工厂。门禁冻结LOD/预算指纹，禁止后端或配置混池；实际像素比例及program数入记录。
- check、172单元、build、4 Sites、26 UI通过；原生自适应及软件全席号短测归档。中文最大24席单桌通过，密集长字仍可重叠、全规模中文和完整性能资格未完成。


### 2026-11-01 · 大场六轮第2项：增量投影

- 房间/空间要素/物品分层；选择与状态只更新颜色，位姿更新矩阵，拓扑及跨块仅重建相关兼容批次。共享资源复用，实例映射稳定身份，临时拖动/取消不写业务。
- check、170单元、build、4 Sites、24 UI及4条件短测通过；标准同面数/全席号为36 calls/21几何/1纹理。软件帧参考仍失败，完整候选门禁续验；证据见状态索引。

### 2026-11-01 · 大场六轮第1项：可信测量

- 新增原生Metal/软件后端采集、完整身份前后清单及有界Performance阶段记录；CPU提交与GPU实际呈现区分，后者缺失明确未测。
- 门禁增加backend/tier/evidence与非正式quick入口，资格按需求与同构建证据分层，真实人席适配器缺失继续阻断；修复有界面浏览器favicon 404。
- check、166单元、build、4 Sites、23 UI通过；4个原生/软件短测完成，原生手势取消失败及端口启动阻断保留，未作为正式5次/30分钟资格。证据见设计状态索引。


### 2026-11-01 · 面向万人规模的门禁与当前200物品渲染

- 容量门禁配置覆盖千桌万席、万剧院席、8800席混排、5k/10k人席业务与故障恢复；当前先测200物品，保留输入保护，未来profile缺实际数据/适配器/生产证据直接阻断。新增test:gate、原始样本重算、进程/上下文与版本检查，冒烟/短片段/混构建不计通过。
- 重复座椅采用每对象实例化，席号按实际文本共享分页图集并保留朝向相机/拾取。渲染实例索引仅经派生映射解析稳定entityId/seatId；几何、席位、颜色优先级和共享命令不变，投影清理去重释放资源。当前仍整次draw，未宣称完整增量/LOD或万人渲染完成。
- 本机诊断、实际设备资格和生产布场/排座资格分别报告；软件rAF、无人员场景、角色演示不能代替GPU、人席、真实求解及发布/事务验证。门禁数字、状态和证据见技术路线5.2及设计状态索引。
- check、165单元、build、4 Sites及23 UI通过；200物品/1724席完成10次独立过程、30.011分钟/1238轮取消/100往返。诊断FAIL：标准3D p95约33.4–50.1ms、3D输入rAF代理p95约80.2–97.3ms；阈值未放宽，未来大型profile保持BLOCKED。新标准资源695 calls/492几何/1纹理，面数/席位不减；完整证据见[技术路线5.2](docs/planning/技术迭代路线.md)。


### 2026-11-01 · 当前规模基准与兼容回归

- 修复空间要素双列表单的名称/数值控件超出属性栏，补1280/1024实际控件边界回归；该表单修复后重新构建，长测原始构建指纹保留并单独注明。
- 新增真实UI构造的1/50/200对象及DPR1/2基准入口、只读渲染资源诊断、独立进程RSS采样和完成/冒烟分开的汇总工具；保留200对象上限与现有命令/撤销。新增浏览器回归覆盖显式锁定样例移动/复制/删除、201对象拒绝恢复及紧凑窗口候选可达性。
- 200对象实际完成30.009分钟、1214轮预览取消及100次双视图往返，对象身份、投影摘要和修订核对通过。原生125%及Tab/Esc实测截图见[状态索引](docs/design/3D产品设计状态索引.md)；完整帧/响应/内存及原始记录见[技术路线5.1](docs/planning/技术迭代路线.md)。实际使用SwiftShader，不冒充M4原生GPU；标准3D帧参考目标未过，独立重复次数/硬件/5k/10k及完整质量门禁保留。
- 最终check、156单元、build、4 Sites、23 UI及文档/验收一致性检查通过；六个正式基准条件完成，原始告警与限制保留。

### 2026-11-01 · 空间报告与3D评审闭环

- 检查卡片显示名称、原因、来源和定位/处理入口，完整身份折叠；过期记录不冒充当前结果，缺失目标提示重检。定位打开属性并聚焦上下文，未处理输入仍阻断。
- 3D工具提示观察/编辑、主对象和近墙隐藏边界。156单元、18 UI、4 Sites及check/build通过，实际通道修复重检和双视图证据见设计状态索引；不扩展SP检查或安全认证。

### 2026-11-01 · 批量布场快捷操作与原子失败说明

- 多选快捷条提供整体移动及六项排列，复用原参数/命令；位移输入未处理时禁止排列，场景修订不清除输入保护。阵列解释含来源数量、新增物品/席位及200对象预算。
- 批量候选列出影响对象，越界/锁定错误包含名称和稳定身份。154单元、4 Sites及16 UI回归通过，实际混选预览截图见状态索引；既有提交、复制身份与危险操作保护不变。

### 2026-11-01 · 第15.7节编辑恢复与浏览器回归

- 2D页面隐藏显式取消临时手势，视图暂停保留放置意图；弹窗双向Tab边界不再离开文档。新增Playwright Chromium UI回归、独立4173生产预览及测试类型检查，覆盖四桌面视口、草稿/候选、一次历史、中断和3D退路。152单元、4 Sites、11 UI及check/build通过，浏览器真实操作截图见设计状态索引；合成中断不等于物理输入验证。


### 2026-11-01 · 选择与确认保持画布布局稳定

- 选中快捷条移至画布右上角，对象/空间候选、错误及修订冲突使用画布内浮层，动态内容不再挤压渲染高度。收起属性时保留位置、席位/设备、分配上下文与锁定提示；预览继续替代快捷条。
- 按用户要求按需引入Element Plus Dialog：房间/模板确认及场景说明改为弹窗。遮罩不误关，Esc/关闭复用原取消；焦点循环并返回触发入口，确认关闭不会再执行取消。3D观察/编辑/预览的工具高度稳定，场景与相机命令契约不变。
- 四个桌面视口的无选择/选中/候选绘图区高度相等；1440×900为936×715，3D三状态均667px高；紧凑窗口、原生125%、越界/旧修订/失败恢复及最小锁定样例有[浏览器证据](docs/design/3D产品设计状态索引.md)。check、152测试、build、4项Sites通过；主包约754kB、Three共享包约557kB的大chunk告警保留。文档/验收只追加局部证据，无生产上线或完整质量门禁升级。

### 2026-11-01 · 按目标稿提高会场画布占位

- 按用户视觉反馈收口图12—15的排版：普通模式满高，合并画布工具条，资源入口移入左栏，属性横向标签；重复摘要、常驻帮助改为按需读取，快捷条和预览区更紧凑。3D观察工具沿用同一位置，模式操作位于画布上方；紧凑窗口自动收起资源栏。
- 同参数9物品/60席样例的实际SVG绘图区：1440×900由约880×412增至936×671，1280×720由约720×232增至776×491；仅改变视口与排版，几何、席位和共享命令保持原契约。
- check、152项测试、build、4项Sites通过；四桌面视口、紧凑窗口、长名称候选、侧栏/专注、3D候选往返及Chrome原生125%复核有[真实截图](docs/design/3D产品设计状态索引.md)。延续会话内原型和构建大包告警，不升级完整设备/安全/性能验收。

### 2026-11-01 · 会场搭建桌面布局与交互原型

- 顶部保留活动与会场搭建，排座明确暂缓，原运营演示独立展开；物品库/场景对象、共享2D/3D画布、右侧上下文属性与底部状态/操作分区。两侧可收起，紧凑窗口切换辅助面板，专注保留恢复入口。
- 八类预设按桌椅/设备分类检索，卡片由模型派生尺寸/来源/业务席位；空间要素沿用独立身份及编辑器。设备固定尺寸只读、不产生席位；混选只给共同变换，确认统计与候选增量分离，不虚构未加载分配人数。
- 高频动作复用原命令和撤销，候选替代快捷条；未预览输入阻止静默换选，跨上下文操作先处理输入，独立席位/名称位姿确认互不清空，只读/观察仍可还原本地输入。3D观察属性只读，多选仅观察；空间检查可定位、修复和显式重检，保留过期/未知及失败回2D。
- check、11文件152项测试（新增4项）、build和4项Sites检查通过；实际空场建场、纯设备零席、多选取消/确认、输入保护、空间修复、3D及最小已排锁定保护有浏览器证据。四个桌面内容视口、1024×640紧凑窗口、Chrome125%、长名称与关键键盘已检查，见[状态索引](docs/design/3D产品设计状态索引.md)。
- 保持会话内刷新清空；无后端/生产持久化/求解/部署或排座新功能。危险减席/模板与历史发布隔离由领域回归覆盖，未重放完整运营发布UI；手机/触屏、硬件中断、完整读屏和规模门禁未验。主包约691kB、Three共享包约557kB大chunk告警保留。规格变化见[文档记录](docs/CHANGELOG.md)。

### 2026-10-31 · 第15.2节第2—5轮审查修复

- SP03通道检查纳入柱体和禁放区AABB阻断，报告同时定位通道与阻断要素；阈值/来源缺失或遇到未支持要素时保持UNKNOWN，不再返回净空PASS。
- 3D对象拖动按下即冻结活动、工作区与场景修订，松手沿用起始栅栏复核对象/角色/busy/上下文；修订、房间、对象、选择或输入上下文变化会取消并恢复确认几何，父层同步手势busy。3D拾取改为筛选业务entityId，避免地面/墙代理抢先。
- 普通房间尺寸修改复用完整空间要素验证器；扩大房间导致入口脱离边界时整体阻断并定位入口名称、featureId、当前位置与新尺寸，四边入口变化由领域回归覆盖。
- `npm run check`、10文件148项测试、build、4项Sites及文档/CSV检查通过；浏览器复核柱体堵通道、四边入口错误、3D拖动预览和390×844，console error/warn为空。仍不覆盖连续净宽、真实安全认证、硬件并发中断、触屏、生产事务或第6轮质量门禁。

### 2026-10-31 · 3D基础编排原型

- 计划15.2第5轮：3D新增显式观察/对象编辑切换，编辑中暂停自由相机；当前选中对象支持地面拖动X/Z（0.1米吸附）和±15°绕Y轴旋转，2D文字属性与3D共用`TransformObject`预览、确认、取消和合法撤销。
- 拖动过程只改Three临时投影，松手才生成业务预览；无有效位移不提交。角色只读、busy变化、指针取消或3D失败恢复确认几何并退出编辑，临时投影不写场景修订、历史或模板。
- 浏览器完成拖动取消、旋转确认/撤销、旧修订、只读、3D失败回退及390px工具复核，console error/warn为空。不声明3D多选、任意Gizmo、高度/Y位移、触屏编辑、自由漫游、生产保存或空间检查合格。

### 2026-10-31 · 3D空间评审与观察档原型

- 计划15.2第4轮：3D观察档新增全场、舞台、所选对象、入口固定人眼定位，四面半透明低模墙、近侧墙隐藏和标准/低配画质；工具区明确观察只读并显示本机单次视角切换耗时。
- 相机、墙显隐、画质和计时均不写场景修订；隐藏墙不删除空间要素或检查事实。3D点选仅同步稳定entityId/seatId，确认对象与未确认预览同源只读显示，取消或3D失败回2D保留几何与输入。
- 浏览器完成建场→舞台/入口/圆桌→视角/遮挡/低配→点选同步→预览取消→失败回退；390×844无横向溢出，console error/warn为空。不升级UX109/112完整状态，不声明自由漫游、视线安全、真实触屏/读屏、持续性能或生产资产能力。

### 2026-10-31 · 平层空间要素与基础检查原型

- 计划15.2第3轮：新增分区、入口、柱体、禁放区和主通道的平层矩形输入、稳定featureId、预览/确认/取消/撤销及2D/3D同源表达；分区归属不改变对象/席位身份或分配，场馆模板房间不得使当前要素越界。
- 轻量报告实现SP01边界、SP02柱体/禁放AABB冲突、SP03显式矩形通道占用与录入阈值、SP04入口到分区0.25米网格可达，并定位对象/要素/坐标/实测期望；SP05—07保持未知，几何修订后旧报告STALE需显式重检。
- 浏览器完成空房间→五要素→冲突检查→修复重检→撤销/STALE→3D同源和失败回退；390×844复核无横向溢出，修复验收中发现的非分区要素列表渲染错误，console error/warn为空。不升级UX107/110完整状态，不声明连续净宽、消防、建筑或生产空间检查合格。

### 2026-10-31 · 批量布场与多选编辑原型

- 计划15.2第2轮：对象列表勾选、⌘/Ctrl点选和完全包含框选支持多选；10×10以内规则阵列、整体位移、四向对齐、横/纵分布及2D多选拖动共用原子预览/确认/取消/撤销。
- 阵列来源保留entityId/seatId、人员分配和当前锁，副本重建身份且不携带分配/锁定；批量变换保持身份和业务事实。只读、锁定、缺失、越界或旧修订整批拒绝，成功一批仅一个撤销记录。
- 预览/确认界面记录本机单次耗时和下一帧观察；100对象/1000席合成样例完成生成，但单次数据不作为帧率、万人或性能门禁结论。阵列间距仍不代表通道、净距或安全合格。
- check、8文件139项测试（新增阵列/批量/多选手势用例）、build、4项Sites及文档/CSV检查通过；桌面/390px实际操作和截图见[状态索引](docs/design/3D产品设计状态索引.md)。仍会话内刷新清空，无物理检查、真实触屏/完整键盘框选、5k/10k持续性能或后端扩建。

### 2026-10-31 · 圆桌与长桌席位配置原型

- 计划15.2第1轮：圆桌直径/环席、长桌长宽/两条长边席数与桌内编号可配置，完成影响预览、确认/取消、合法撤销及本地模板保存复用。其他类型保持固定；2D/3D和活动席位目录共用配置与编号。
- 存续语义槽保持entityId/anchorId/seatId及当前分配/锁定；新增席分配新身份，退役身份账本不随撤销回拨。减席逐席定位占用/锁定/配置引用并整体拒绝，包含同总席数改边席分布；当前角色/活动/修订/边界复核仍走共同命令出口。
- 模板版本冻结受支持配置，旧版固定预设兼容；复用重建身份，显式升级按槽映射并保留覆盖，重置/升级/撤销继续检查危险移除。旧候选失效，历史发布与查座不随草稿重编号变化。参数与契约见[文档记录](docs/CHANGELOG.md)。
- check、8文件136项测试（新增15项）、build、4项Sites及文档/CSV检查通过；桌面/390px实际操作和截图见[状态索引](docs/design/3D产品设计状态索引.md)。仍会话内刷新清空，无真实后端/部署、任意拓扑或物理检查；主包及Three共享chunk的500kB告警保留，未做5k/10k、真实GPU/触屏/完整无障碍验收。

### 2026-10-31 · 连续建场与双视图衔接

- 添加和复制可选择连续放置，一次进入逐个创建，各自使用新身份/当前修订及单次撤销；越界可继续调整，旧修订仍保留意图后显式重预览。适应/定位不再结束放置。
- 添加坐标与所选属性分开；未预览输入有提示和还原入口，取消对象预览恢复确认值，无变化修改不再要求确认。固定对象尺寸、业务席位数和已分配人数分别表达，连续创建时属性跟随当前选择。
- 2D/3D常驻对象摘要；切换3D暂停并保留放置及原修订，返回2D继续。3D新增定位、观察说明和文字可达工具，修复尺寸更新丢失定位及清空选择后的空白，失败保持2D退路。
- check、7文件121项测试（新增2项连续身份/撤销与暂停旧修订回归）、build、4项Sites及文档检查通过。桌面/390px实际路径、前后截图、保护样例与未测项见[状态索引](docs/design/3D产品设计状态索引.md)，行为契约见[文档记录](docs/CHANGELOG.md)。仍为刷新清空的会话原型，固定预设/无物理检查；保留大chunk告警，无后端扩建、部署或万人性能结论。

### 2026-10-31 · 会场编辑手势保护补强

- 放置改为核对同一指针在画布内开始的单击；从侧栏拖入松手、放置中拖拽和取消后的迟到松手不再误创建。松手重新采样落点，避免末次pointermove缺失或合并时漏掉最终位置；仍复核原活动/双修订、角色与锁定，一次有效操作一次提交。
- 提取纯TS指针生命周期，由实际组件和领域测试共用；点击画布/放置及导航工具后恢复画布焦点，文本输入保留原生快捷键。放置离开画布隐藏悬浮影像，滚轮后按实际SVG变换重投影；异步回调不操作已卸载画布。
- 修复窄屏画布最小高度挤出选择摘要/说明的问题，完整房间可适应可用区域，尺寸标注保持可见。浏览器验证放置误触保护、缩放移动/旋转/撤销、只读/冲突恢复、390px数值取消和双视图，见[状态索引](docs/design/3D产品设计状态索引.md)。
- check、119项测试（新增7项事件序列，实际执行）、build、4项Sites及文档/CSV检查通过。空格持续拖动和硬件失焦/取消组合仍未完整实机验证；主包约618kB/Three约549kB告警、会话刷新清空、未扩展后端/未测万人等限制保持。

### 2026-10-31 · 会场编辑专项原型

- 默认进入会场。2D 增加指针中心缩放、平移工具/空格临时平移、适应全场、定位选中；八类固定预设与复制支持随指针放置、单击校验创建及 Esc 取消。拖动移动/旋转手柄只投影，松手有效变更提交一次；角度按钮、精确数值预览、删除影响确认及撤销保留。
- 新增无框架依赖的视口数学与活动/工作区/场景修订栅栏，复用对象、模板覆盖及活动校验出口。复制重建身份、不带分配锁定；移动保持分配，危险删除拒绝；冲突保留意图后显式重预览。修复提交后属性同步及撤销删除后的残留选择；2D/3D 切换保留视口与数值预览，故障返回 2D。
- check、7 文件 112 项领域测试（新增18项被默认命令实际执行）、build、4项 Sites 检查通过。浏览器覆盖连续编排、越界/只读/旧修订恢复、占用删除、发布隔离、侧栏/专注、3D退路、390px数值入口及刷新重置；步骤与截图见[状态索引](docs/design/3D产品设计状态索引.md)。Space按键加持续拖动、硬件失焦/指针中断组合尚未完整浏览器验证，保留未完成；布局锁定另有领域测试。
- 仍为会话内合成原型，未改 Java/MySQL 或生产 API、未重跑数据库测试。主包约618kB、Three共享包约549kB的构建告警保留；不证明物理校核、真机或5k/10k性能。近期唯一主线调整为会场编辑，运营扩展及原R11规模专项后移，语义见[文档记录](docs/CHANGELOG.md)。

### 2026-10-30 · R10 新活动运营与版本交付原型

- 公共活动选择贯通新场景的名单、基础/VIP指定桌组规则、情景候选、人工安排/换座/锁定/撤销、固定版本审核和演示发布查座；旧未标定示例保持独立。新活动不带运营数据，模板/几何操作复核占用、锁定及规则/席位配置引用。
- 新增纯TS活动命令与不可变输入快照，分配仍只在scene.assignments；预览列出具体差异，确认复核活动/全部输入修订/演示角色，失败无半批写入。旧候选禁止覆盖；发布从固定快照实际生成编号/重名索引，无发布不读草稿，草稿更新不改变历史查座。
- 沿用画布优先及伸缩/专注布局，2D/3D/文字共用稳定席位；3D椅子拾取回传seatId并兼容原对象选择。新增24项活动测试，默认发现合计94项；check、build、4项Sites及文档/CSV检查通过。浏览器实际验证和环境/截图见[状态索引](docs/design/3D产品设计状态索引.md)，规格变化见[文档记录](docs/CHANGELOG.md)。
- 仍为会话内原型：刷新清空，无文件IO/浏览器存储/真实Solver/生产认证或发布，不扩大Java/MySQL单桌组范围，本轮未重复数据库检查。约597kB主包/549kB共享3D包告警保留；未测5k/10k、真机GPU故障或完整移动/键盘旅程，留R11。

### 2026-10-30 · R9 会话内模板与配置复用

- 参数化房间新增模板库和本地活动选择；场馆/固定桌型保存不可变版本，从固定版本预览新建活动/放置桌型，支持来源覆盖、重置和升级差异。新实例重建身份，不带分配/锁定/权限；旧版本及原活动不自动改变。复制独立桌型实例保留固定来源，并用实例短号区分同名对象。
- 新增纯TS模板命令/工作区，沿用同一场景和2D/3D投影；确认重新核对活动、工作区/场景修订、最新版本、引用、锁定与范围。几何历史加入来源/覆盖，撤销保留当前锁定及已分配身份；危险删除、越界重置或旧修订失败不部分写入。保护验证样例为明确的本地测试数据。
- 新增21项模板测试，默认命令合计70项通过；check、build、4项Sites及文档/CSV检查通过。实际浏览器证据见[状态索引](docs/design/3D产品设计状态索引.md)，覆盖取消/恢复、旧修订、只读、危险升级和390px。主包及3D共享chunk超过500kB的告警保留，未做规模性能验收。
- 全部模板/活动刷新清空，无浏览器持久化、文件IO或生产API/数据库扩展；新活动尚不接名单、规则、候选和正式发布。固定尺寸/拓扑、无资产层级或级联升级，完整验收仍待完成。本轮未重复后端测试。


### 2026-10-30 · R8 桌组与物品编排原型

- 参数化房间新增八种固定工程合成预设：五类桌型、舞台/大屏/讲台；支持2D/3D/文字选择、名称/位置/朝向编辑、复制/删除预览、确认/取消及几何撤销。保留画布优先、属性伸缩和专注模式，预览摘要显示具体对象/位姿及当前场景修订。
- 纯TS对象命令复核来源版本、固定尺寸/锚点、修订、身份与范围；移动保持分配和锁定，复制使用全新对象/席位身份且不复制分配/锁定，普通删除阻断占用/锁定。撤销深拷贝几何、复核当前分配，不回滚当前人员引用。修正房间页快捷键误操作旧草稿的边界，专注退出恢复面板偏好。
- 新增11项对象用例，由默认命令实际执行，合计49项通过；类型检查、构建、4项Sites检查通过。浏览器和截图见[状态索引](docs/design/3D产品设计状态索引.md)，文档/CSV同步。主包约517kB、3D共享chunk约549kB的告警保留，未测规模性能。
- 本地状态刷新重置，未扩展生产API/后端/数据库；人员排座/模板/发布不与新房间混用。固定预设并非实测，碰撞、通道、自由拖拽、尺寸/拓扑编辑及完整UX验收仍未完成。本轮不重复数据库测试。


### 2026-10-30 · 其他编排页面布局检查与优化

- 实际截图检查排座工作台、桌型设计器、关系检查、规则编排和任务候选。工作台增加人员列表/安排属性独立收起、紧凑问题摘要和资料详情折叠；姓名编号、当前席位、锁定与问题摘要保留。默认画布在1280×720下从约755×389增至802×413，两侧收起约1252×413。
- 规则页增加模板库/条件面板伸缩及持续可见的未保存提示，压缩规则组间距；工作台与规则区约束桌面高度、面板内滚动，避免长名单撑高整个网格。首次窄屏载入默认收起人员列表/规则模板。
- 任务摘要压缩为紧凑状态与输入版本行，候选比较及采纳操作进入桌面首屏；窄屏比较纵向排列，操作区在比较信息之后，避免吸底按钮遮挡。桌型/关系页沿用已有伸缩布局，本轮主要验证和记录，不重复改造。
- check、38项测试、build、4项Sites与文档一致性检查通过；实际浏览器验证预览取消、字段伸缩保留、候选旧修订阻断、390px及820px适配。主包约500kB及3D共享chunk约549kB的构建告警保留，未做性能验收。对照截图和范围见[状态索引](docs/design/3D产品设计状态索引.md)。不改后端、业务命令或验收通过状态。


### 2026-10-30 · 会场画布布局优化

- 房间参数栏缩至250px，顶部工具区压缩，说明/坐标及长差异按需展开；增加收起参数、专注画布和Esc退出。专注保留未核验状态、预览、取消/确认和冲突提示，退出恢复参数输入。窄屏默认收起参数，显式展开时按DOM顺序阅读。
- 原会场桌型库和属性栏支持独立收起/展开，桌面默认侧栏适度缩窄；不改变业务数据、命令、分配、修订或服务接口。
- 相同1280×720视口的房间画布从约890×390增至976×429；收起参数1226×429，专注约1234×546（无预览时），是布局测量，不是性能结论。浏览器验证折叠/恢复、专注/退出、3D预览取消及移动布局；38项测试、类型检查、构建、4项Sites检查通过。既有3D共享chunk大小警告保留，证据见[状态索引](docs/design/3D产品设计状态索引.md)。


### 2026-10-30 · R7 参数化房间原型

- 会场内新增参数化房间页签：工程合成样板、房间长宽高、尺寸来源/说明、固定原点/轴向、空场、预览差异、取消/确认与撤销。确认只保留当前页面会话，刷新及重置全部样例清空；原有未标定 5,500 席及真实单桌组服务保持独立。
- 纯 TS 房间命令复核身份/本地修订/来源/有限数值；对象越界阻断缩小，不自动删除或移动。2D 平面和按需 Three.js 实尺线框共同读取一个确认状态与临时预览；3D 模块/初始化/上下文失败回退 2D，异常演示明确标注本地。
- 检查：38 项前端测试（新增 8 项房间用例）、类型检查、构建、4 项 Sites 测试、文档/CSV 生成一致性通过。浏览器验证空场、取消、非法尺寸、待核验来源、确认、双视图、旧修订重预览、失败回退、撤销、只读、重置和移动布局；证据见[状态索引](docs/design/3D产品设计状态索引.md)。3D 共享 chunk 仍超过 500kB，不作性能通过声明。
- 未扩展生产 API/后端/迁移，本轮不重复执行数据库测试；对象编排、模板生命周期、物理检查、生产保存及万人性能均未实施。UX107 等完整条目继续待实现。

### 2026-10-30 · 单桌组真实服务切片

- 新增 Spring Boot / MySQL API、Flyway 迁移和 local profile 合成金样；服务端认证及活动成员权限、草稿行锁/修订、幂等摘要、命令查回、审计和 Outbox 同事务保存。修复真实并发测试发现的 REPEATABLE READ 旧快照幂等读取问题；未实现租约接管或 Outbox 投递器。
- 管理端 `?service=1` 使用纯 TS 核心与单个确认文档驱动 2D/3D，可移动/旋转预览、取消、确认、响应未知查回/原键重试、重复请求验证及新命令撤销；刷新重新认证后从 MySQL 恢复。默认 R6 原型保持本地演示，未将旧像素数据冒充米制。
- 真实 MySQL 8.4.11 的 7 项 HTTP 集成测试验证权限、身份/分配/锁定、并发/幂等、冻结快照与事务末尾失败回滚；前端 30 项测试、类型检查、构建及 4 项 Sites 检查通过。浏览器成功/取消/冲突/403/丢响应查回/刷新/撤销及双视图通过；证据见[状态索引](docs/design/3D产品设计状态索引.md)。
- 本轮仅一个合成房间/圆桌，桌体/高度沿用示意低模；真实身份提供者、TLS/运维、租约、完整迁移、规则求解及万人性能未完成。Flyway/MySQL 已测试版本范围警告和既有 3D chunk >500kB 警告保留；M0/M1 未通过整体门禁。迁移与复现入口见[服务说明](services/api/README.md)。不涉及部署或发布。


### 2026-10-30 · 工程协作约束与自动检查

- 新增全仓/文档 AGENTS.md，补充管理端场景、浏览器和测试约束；项目级 `seating-iteration` 技能按需组织迭代，不扩展授权。
- 新增无第三方运行依赖的文档检查器和 6 个回归用例，覆盖失效链接、可移植路径、围栏及现有验收生成校验；不检查外网、标题锚点或需求语义。
- 增加按路径触发的文档/原型 GitHub Actions，只读权限，无部署或强制分支保护。依赖使用锁文件，Action 固定到已核对的提交。
- 本地验证：技能结构校验、工作流 YAML 结构、文档检查与 6 个用例通过；原型类型检查、28 项领域测试、构建及 4 项托管测试通过。3D chunk 大于 500 kB 的既有警告仍存在。本轮无业务行为改动，没有重做浏览器体验或性能验证；远端运行结果以 Actions 为准。
- 规格及使用入口见[文档记录](docs/CHANGELOG.md)和[工程说明](README.md)。无数据迁移，回退对应工程配置提交即可恢复原工作方式。


### 2026-10-30 · R6 共享场景与 2D/3D 几何编辑原型

- 新增会场 2D/Three.js 参数化低模切换、两视图拾取与文字桌组选择；同一编辑表单预览移动/旋转，明确旧新位置、受影响席数/人数，确认后一次增加布局和草稿修订。对应 UX02、UX89—92、UX96—98、UX100—102 的局部子集，完整条目仍待实现。
- `scene.ts` 从席位目录派生统一桌组投影，`commitSceneCommand` 原子校验修订、有限数值和示意边界。无第二套业务状态或双向 watch；几何与分配分离，保留 entityId/seatId、锁定和不可变版本。修复旋转后模板升级丢失方向的问题。
- 支持取消、撤销、旧修订阻断/保留意图后重预览、只读、3D 模块/初始化/上下文丢失回退 2D。内置“旧修订冲突/3D 失败”按钮为明确的故障演示；非真实并发或网络服务。
- 验证：`npm run check`、28 项领域测试、`npm run build`、4 项 `test:sites` 通过；浏览器验证两向切换/提交、取消、越界、冲突恢复、只读、3D 拾取，回归模板/导入/排座/本地发布与 390×844 正式版文字查座。控制台无错误/警告。构建提示异步 3D chunk 大于 500 kB，保留为后续优化项。
- 数据仍为虚构的 5,000 人/5,500 席；刷新恢复基线。旧坐标为未标定示意单位，低模高度不表示米；只检查画布范围，不检查物理碰撞/安全通道。无真实后端、持久化、租约、真实求解、自由拖拽手柄或生产性能结论。新增字段为可选投影元数据，无持久化迁移；取消/撤销/重置可恢复本地编辑。

规格变化及证据入口见 [文档版本记录](docs/CHANGELOG.md)、[原型交付说明](docs/product/原型开发交付说明.md)和 [3D 状态索引](docs/design/3D产品设计状态索引.md)。

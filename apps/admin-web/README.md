# 智能排座 · PC 管理端

启动[本地 Java/MySQL 服务](../../services/api/README.md)后，用 `npm run dev -- --port 5173 --strictPort` 启动管理端。`/` 与 `/venue` 进入正式会场工作台，`/seating-rules` 直达规则编排。使用隔离服务时，将 `SEATING_API_TARGET` 指向该服务。

首页验收使用隔离 MySQL 和具有首场授权的合成账号。运行 `SEATING_FIRST_EVENT_E2E=granted npm run test:e2e -- e2e/first-event.spec.ts`，从 `/` 进入，创建 8 人研讨会，试排、采纳并发布，再用 1280×720 和 1440×900 核对座次。用例将过程截图保存到 `test-results/first-event-*/`。旧原型入口与退出恢复由 `e2e/large-venue.spec.ts` 覆盖。

## 历史 PC 原型

访问 `/prototype` 复现下列演示、回归和容量实验。`/?service=1` 仍用于早期单桌组 API 验证。仅有静态托管时，可通过 `/prototype` 使用演示，正式工作台需要可访问的 Java 服务。

Vue 3 + TypeScript + Vite + PixiJS + Three.js，浅色中文专业工具界面。产品与设计入口：[迭代计划](../../docs/planning/产品需求与设计稿迭代计划.md)。

历史预览地址为 http://127.0.0.1:4173/prototype 。使用虚构、确定性会话数据，刷新恢复基线。进入时是空的本地活动会场编辑，R10 保留旅程见下文。公共活动选择中的「原示意样例（未标定）」保留5,000 人、5,500 席，初始已排 4,982/未排 18、50 席受限保留。新增席与人员后按记录计算统计。

## 原示意样例的四条演示旅程

1. **建场配置**：会场→自定义桌型/关系检查→演示跨侧错误并修复→检查→保存可用模板→布局→阵列预览→应用→保存布局快照。修改模板并保存新版本后，查看升级差异、确认升级；删除已占用锚点会阻断。
2. **名单准备**：人员→演示导入→选择合法/错误/增量内置工作表→映射与源行修正→查看摘要→确认提交。自定义字段字典与部门/缺失分组可查看。没有实际 Excel 上传解析。
3. **排座处理**：工作台选择人员/空席→预览→确认；或自动排座→选择情景/预算→确认→手动推进三阶段→比较→采纳。可请求取消、模拟修订冲突、另存旧候选分支；局部优化未接入。
4. **现场交付**：保存固定版本→发布与现场→打开右上演示控制→切审核人员审核→切活动负责人准备材料并发布→导出中心固定来源/参数→打印预览；现场查座可切工作人员/本人、凭据失效、离线及版本变化。无真实认证或通知。

每条流程可通过演示控制重置。全局空/加载/失败是可恢复视图；提交故障开关在写入前拒绝。演示角色不是生产权限。CSV 内容生成和下载入口已实现；当前内置浏览器未取得文件落盘回执。打印只预览前几条，完整分页待开发。

## 代码与验证

- `src/domain.ts`：人席一致性、模板/快照/任务/版本/发布与导入。
- `src/export.ts`：只使用冻结目录和导出参数生成 CSV，转义公式和引号。
- `src/App.vue`：四条旅程、明确的预览/提交与异常说明。
- `src/VenueCanvas.vue`：业务几何画布、缩放/平移与独立万人绘制样例。
- `src/Modal.vue`：焦点、Tab 循环、Esc 关闭。

```sh
npm ci
npm run dev -- --port 5173 --strictPort
npm run check
npm test
npm run build
npm run test:sites
```

Node 22 为本轮验证环境。锁文件已保存；初次依赖安装使用官方 npm registry，未改全局配置。`build` 保留模板原有托管包装，但没有部署或对外发布；不要将包装测试当作业务 API 测试。

详细限制、验收与实际证据见[开发交付说明](../../docs/product/原型开发交付说明.md)、[追踪表](../../docs/product/需求与验收追踪表.md)、[视觉 QA](../../design-qa.md)。

## R6 会场双视图（原型）

会场布局→文字选择桌组或点选画布→设置 X/Z/角度→预览→在 2D/3D 间切换查看→确认/取消；提交后可撤销。异常演示可验证旧修订阻断、保留意图后重预览及 3D 失败回退；角色和提交故障仍由顶部演示控制提供。

`scene.ts` 从唯一席位目录派生桌组并执行纯变换，`domain.ts` 负责原子提交，`VenueScene3D.vue` 只渲染和回传稳定席位 ID。旧像素保持未标定示意单位，低模高度不等于米；没有物理碰撞/安全校核、真实服务端或刷新恢复。完整证据与限制见 [3D 状态索引](../../docs/design/3D产品设计状态索引.md)。


## R7 参数化房间

启动同一本地管理端后，打开“会场→参数化房间”。从 18×12.5×4.5 米工程合成样板开始，编辑名称/尺寸/来源后预览、取消或确认；可在预览中切换 2D/3D。确认仅写入本次页面会话，刷新重置。用户录入尺寸保持待核验；物理检查未执行。旧未标定 5,500 席不会自动迁入此房间。异常状态演示可验证旧修订和 3D 回退，顶部角色演示可查看只读状态。

房间不使用 localStorage 或服务端 API；真实服务 `?service=1` 继续只支持既有单桌组切片。完整状态和复现见[状态索引](../../docs/design/3D产品设计状态索引.md)。


## R8 桌组与物品编排

在上述房间确认后切换“对象编排”：选择八种固定合成预设、填写 X/Z 后预览添加；选中对象可改名/移动/旋转，或复制到新位置、预览删除。预览可切换2D/3D、取消或确认，确认后可撤销；保护样例仅在空房间显式载入。占用/锁定删除、越界、只读及旧修订均阻断。来源、维度和契约见[场景专题第9节](../../docs/architecture/场景模型与渲染设计.md)。

新增 `room-objects.ts` 纯命令、`RoomObjectsPanel.vue` 属性与选择入口；`room-core.ts` 保持几何历史和分配分离。`npm test` 实际执行 `tests/*.test.ts`，当前49项通过。真实单桌组API、人员排座与正式发布不扩展；本页刷新清空，尺寸/拓扑固定，重叠/碰撞/通道尚无校验。


## R9 会话内模板库

会场→参数化房间→确认配置→模板库，先预览再保存场馆或固定桌型新版本。从场馆版本预览新建本地活动，或在当前房间放置桌型；通过“本地活动”切换草稿。来源固定、覆盖优先，重置与升级显示差异；取消、只读、旧修订和危险删除均有入口。保存不会自动升级已有活动。

`template-core.ts` 为无框架依赖的配置核心，`TemplatePanel.vue` 提供库/来源/覆盖入口；`room-core.ts` 的历史包含来源并保留身份分配映射。`npm test` 实际执行含21项模板用例的70项测试。顶部角色为演示，“保护验证样例”只生成本地测试分配，须重置全部样例清除。

模板/活动只在当前会话，刷新清空；没有文件导入/导出或新API保存。R9当轮活动切换只作用于配置编辑器；R10接入范围见下文，`?service=1`不扩展。操作证据和限制见[状态索引](../../docs/design/3D产品设计状态索引.md)。


## R10 新活动运营旅程

当前开发服务入口为 http://127.0.0.1:5173/prototype （默认Vite开发端口；上面的命令仍可指定4173）。公共活动选择贯通各页，旧示意样例独立保留；所有本地活动、模板、名单和发布刷新清空。

1. 会场：确认合成房间；对象编排在(5,7)、(12,7)分别添加一张圆桌，在(9,2)添加舞台。样板18×12.5×4.5米为工程虚构尺寸，非实测，不检查碰撞/通道。
2. 模板库：保存场馆模板v1，再从该版本预览创建新活动；原活动保留，新活动开始时没有人员、分配、锁定或发布。
3. 人员：载入正常合成名单（12人、2名VIP），可编辑并预览/取消/确认；错误样例展示校验，增量更新嘉宾03并增加候补嘉宾13，缺行不删除。
4. 规则编排：启用VIP指定桌组、勾选一张圆桌，预览确认。基础约束不可关闭；部门/相邻/礼宾等明确未支持。
5. 任务与候选：创建本地情景任务，推进三次，比较、预览采纳、确认。排座工作台可用图形或文字安排/换座、锁定/解锁及撤销；旧候选不能覆盖新输入。3D失败返回2D。
6. 版本/发布：预览冻结版本→演示控制切审核人员→审核此固定版本→切活动负责人→准备本地查座索引→演示发布。查座演示按编号或姓名查询，重名不合并；无发布不读取草稿，草稿增量修改不影响已发布结果。

`activity-core.ts` 为纯TS活动命令、校验和快照核心，分配只存在`scene.assignments`；`ActivityJourney.vue`和`ActivityCanvas.vue`读取同一活动。新增24项测试由默认命令发现，合计94项；构建与Sites包装检查同上。复现、截图与限制见[状态索引](../../docs/design/3D产品设计状态索引.md)。不增加文件IO/浏览器存储/真实Solver或生产发布，Java/MySQL单桌组`?service=1`入口保持原范围。


## 会场编辑专项（当前入口）

访问 http://127.0.0.1:5173/prototype ，默认进入会场。确认合成房间后自动进入对象编排：

1. 选择八类预设→“在画布放置”→移动指针→单击创建；Esc取消。选择对象后“在画布放置副本”或Ctrl/⌘ D，新副本不带分配/锁定。
2. 滚轮以指针为中心缩放；工具栏有缩放、适应全场、定位选中及选择/平移。空格临时平移；对象拖动/旋转手柄松手校验提交一次，Esc取消，一次操作一次撤销。点击无有效位移不写入。
3. 角度按钮可逐次旋转15°；属性数值继续预览/确认/取消。Delete打开删除影响预览，危险删除被保护；Ctrl/⌘ Z或面板按钮执行合法撤销。文字输入中的快捷键只编辑文字。
4. 冲突保留操作意图，显式按当前修订重预览后再确认；只读、越界及锁定失败不写入。收起面板/专注模式保留选择与输入。3D同步查看，故障演示回2D保留视口与数值预览；390px可展开参数用文字选择和精确数值操作。

`venue-editing.ts`为纯数学与修订栅栏核心，`VenuePlan.vue`只管视口/手势投影；仍使用现有对象/模板/活动命令和单一分配事实。当前默认测试实际发现7文件112项，另有4项Sites包装测试。完整复现、截图和限制见[状态索引](../../docs/design/3D产品设计状态索引.md)。Space+持续拖动、硬件中断组合未完整实机验收；未做碰撞/通道或5k/10k基准。刷新清空，不使用浏览器存储，不扩大`?service=1`的Java/MySQL单桌组范围。后续文案描述、多选对齐、桌型配置待用户反馈另定，不同时扩展运营流程。


会场编辑手势补强：放置须在画布内由同一指针单击，放置中拖拽或从侧栏拖入松手不会创建；取消后迟到松手不提交。移动/旋转以最终松手坐标重算，一次手势一次历史；工具操作后返回画布焦点，文字控件仍可正常输入空格/撤销。窄屏完整保留房间、选择摘要与帮助。默认测试已增至119项（7文件，venue-editing.test.ts包含25项），组合按键与硬件中断的实机验证缺口仍按状态索引保留。


## 近期四轮：独立浏览器回归（当前）

## 检查

```sh
npm ci
npx playwright install chromium
npm run check
npm test
npm run build
npm run test:sites
npm run test:e2e
```

`check`同时检查应用与浏览器测试类型；Vitest只发现`tests/*.test.ts`，浏览器回归位于`e2e/*.spec.ts`。Playwright使用独立Chromium上下文，通过真实UI建场，不读写Vue内部状态；4173端口由生产预览独占，先build再运行，端口被占用时失败，不接管已有进程。5173开发会话不被复用或清空。

失败截图、trace和HTML报告保留在忽略的`test-results/`、`playwright-report/`中；正式证据另存到设计状态索引引用的路径。合成的visibilitychange/blur/pointercancel只证明事件处理，不冒充真实鼠标/触控板、GPU或硬件故障验证。原生125%缩放另做实际浏览器检查。

### 当前1/50/200对象基准

先`npm run build`，再`npm run test:bench`。仍独占4173，真实UI构造固定合成房间，单worker依次运行DPR1/2；默认200对象DPR1包含**30分钟主动编辑与100次2D/3D往返**，整套约需40分钟（实际依设备而变）。`VENUE_BENCH_RUN`可指定本地报告前缀；`VENUE_BENCH_SMOKE=1 npm run test:bench`只用于验证脚本路径，不是性能证据。原始JSON与截图写入被Git忽略的`benchmark-results/`；仅经复核的证据复制到文档。可用`node scripts/summarize-venue-bench.mjs benchmark-results/<运行前缀>-*.json`生成汇总，未完成/冒烟记录仍明确标记且返回非零退出码。

每种规模使用独立空会话，初次导航、UI造场与操作分开计时；20次选择/拖动/批量预览、5次检查，以及2D/3D各30秒平移/环视。记录设备、实际浏览器/WebGL后端、DPR/内容视口、锁文件/构建/源文件指纹及数据hash。指针事件→下一rAF不包含GPU呈现，Playwright动作往返另列；CDP内存为JS堆/DOM，不能冒充GPU或进程总内存。WebGL资源诊断只读自Three renderer.info，不写业务修订。具体方法、原始数据和未通过门禁见[技术路线第5节](../../docs/planning/技术迭代路线.md)和[运行证据](../../docs/design/3D产品设计状态索引.md)。

自动化Chromium可能使用SwiftShader软件渲染；记录实际后端，不能将宿主机GPU名称当作实际加速结果。一次独立运行不满足既定5次独立运行门禁；200对象限制、5k/10k和完整第6轮门禁保持不变。不要在测量时重建dist、占用4173或运行重负载任务。

可选进程内存伴随采样：确认本次独占基准的headless browser PID后，使用`node scripts/collect-venue-processes.mjs <本次浏览器PID> <输出JSON>`。每50秒采集此进程及子进程的RSS，根进程结束时停止；只存PID、角色和RSS，不存命令行/用户目录。记录实际采样起止，晚启动不能补称覆盖全程；GPU进程RSS不等于VRAM，共享页可能重复计数。


### 大型会展门禁（当前试跑200物品）

门禁面向万人布场与排座，完整矩阵与机器读配置见[技术路线5.2](../../docs/planning/技术迭代路线.md)及[venue-gates.json](../../docs/planning/venue-gates.json)。物品、席位、人员/分区不是同一数量；当前200物品输入保护保留，大场缺少实际适配器/清单/服务时返回BLOCKED，不降为200后宣称通过。

使用当前Node22.22.1运行：`npm run test:gate -- --preflight`仅查能力；先build，再`npm run test:gate -- --profile PERF-GMIX-VENUE-200`正式运行。每DPR1/2各5个新浏览器进程，2D/标准3D/低配各30秒，以及20次局部/批量/共享命令反馈；一次30分钟及100次双视图往返。预留约一小时，严格独占4173，不干扰5173，不在测量中重建dist或改源码/配置。

`--smoke`只验路径，不进入正式证据。1退出码表示FAIL；2表示预检（含BLOCKED或READY待实测）；3表示INCOMPLETE（包括诊断指标通过但真实设备/生产资格缺失），均不得作为CI绿色结果。当前资格评审器要求结构化原始证据，不能从本机代理测量得到生产通过。此入口当前手动运行，未新增默认CI长测或生产资格评审任务。报告同时保留measuredStatus和status及每项原因；逐进程RSS随阶段采样，不等于显存，rAF不等于GPU呈现。不要忽略退出码或把冒烟/旧构建/重复进程混入正式独立样本。

基础环境由Node OS信息采集，实际GPU由WebGL识别；Unix进程RSS使用ps并按浏览器进程树记录，Windows RSS明确UNMEASURED。仅当前Mac宿主实际验证，不能把可执行的跨平台分支当作Windows/Linux设备资格通过。RSS与图集RGBA估算均不是实际显存。


六轮大场迭代入口：`test:gate`支持`--backend native|software`和`--tier diagnostic|venue|business`。native开启独立有界面Chromium；实际后端仍写入报告。诊断默认software，venue/business默认native；不取得实际呈现/显存/两类实机等证据不能资格通过。`--evidence <manifest.json>`读取`proofs:[{path,SHA256,compression?}]`；artifact包含需求id、status、profile、buildSHA256、policySHA256、reviewedBy与`evidence:{schemaVersion:1,references:[{role,path,SHA256,compression?,format?}]}`。所有path相对所属manifest/artifact，SHA覆盖文件字节（gzip时覆盖压缩字节），format为bytes可链接原始二进制轨迹。工具重新加载并校验子引用，不信任内联verified标记。各类原始运行、身份快照/轨迹、实际呈现流、冷数据及资源恢复须满足对应内容约束；孤立PASS/审核人标记不计资格，这不是生成实测证据的入口。证据需求与范围唯一见技术路线5.3。

大场实验：空场或场景说明→打开大场实验入口→新标签页空场。`/prototype?venueLab=PERF-GMIX-VENUE-500|PERF-G10R|PERF-GMIX|PERF-GMAX-VENUE-200|PERF-GEQUIP-VENUE-200`只选注册容量，不预填物品，不保存会话；无效profile阻断。`npm run test:gate -- --profile PERF-G10R --experimental --backend native --labels adaptive --quick`为短测，不计5次/30分钟资格；去掉quick执行该profile完整流程。普通模式保持200；实验不接真实排座或生产持久化。

记录schema3冻结实际内容视口、场景/资产/方法/源码/构建指纹，完整entity/anchor/seat/feature身份，以及输入→同一候选token的CPU draw-submit标记。该标记和rAF均不是GPU实际呈现。`--device-id <id>`仅标识实测设备，不授予资格。启动与各阶段写INCOMPLETE检查点，异常结束保留已取得内容。短测超参考值可判FAIL，短测未超标仍INCOMPLETE，不能代替正式矩阵。

离线重算示例：`npm run test:gate -- --profile PERF-GMIX-VENUE-200 --records /absolute/records.json --tier venue --evidence /absolute/proofs.json`。records manifest为`{records:[{path,SHA256,compression?:"gzip"}]}`，SHA覆盖实际文件字节；此模式不启动浏览器，不更新旧原始记录，只生成新的评估报告。选择实验profile还须`--experimental`；预检及B5/B10业务阻断不旁路。

冷数据证据每DPR须5个独立browserPID/contextID，sceneSHA256匹配同一场景，geometryReadyAtMs-requestAtMs遵守既有首屏预算；无人员空场不能替代含锁定安排的移动身份保护证据。

会场体验显示：2D画布显示菜单的名称/席号默认自动，按实际屏幕文字边界避让；隐藏不删除目录节点，`data-label-visible`只供只读验证。完整业务kind来自对象meta，不依赖短名称；全席号压力对照可重叠。机器配置v6冻结canvasDisplayBudget，基准renderConfig单列2D策略/开关，canvas2D记录测量时实际可见文字数；不同方法/LOD不混池。

## 会务 SDK 独立验证

准备好本项目 admin-web 与 EasyEvents 仓库的 npm 依赖、Playwright Chromium。默认两仓库同级，EasyEvents 目录名为 EntertainmentPerformance。其他位置可设置环境变量 `VENUE_SDK_ROOT` 为其绝对路径。在 apps/admin-web 运行以下命令。

- `npm run sdk:dev` 先本地构建、打包，再将压缩包离线安装在 sdk-validation/node_modules，访问 http://127.0.0.1:5191/ 。修改 SDK 后重新启动该命令。
- `npm run sdk:check` 从打包开始运行类型、独立构建和 Chromium 验证。截图在 test-results/sdk-comparison.png，未纳入版本控制。

验证页左侧复用正式 SeatingCanvas2D，右侧运行演出端共用的 Pixi Viewer。合成房间包含舞台、分区、六种桌椅及四种席位状态。加载时校验全部 47 席的 ID、实体、号码、世界坐标和状态。在左侧点击长桌锁定席，按“定位 SDK 席位”，清除选择后点击右侧中心，左侧应重新高亮同一席。访问 `/?invalid` 验证缺失引用时拒绝展示，点击“重新加载示例”恢复。

接入其他测试快照时给 Comparison 传不可变 PlanState。meetingInput 复用 projectSeatingState，按字段白名单生成场景和状态，人员、分配关系与版本留在宿主。SDK 的 meetingLayout 仅用于构造本地示例，读取已有方案始终采用原始锚点。独立页面没有保存、发布或正式路由，不能代替 Java/MySQL 联调和生产旅程验收。

### 双渲染器编辑验证

在 [桌椅布局](http://127.0.0.1:5191/?edit) 使用下拉框切换原 SVG 和共享 PixiJS。小会场默认 SVG，[万人场景](http://127.0.0.1:5191/?edit&large) 默认共享画布。开关仅在独立验证入口生效。正式会场搭建仍使用原组件，刷新验证页会重置模拟服务。

- 在共享画布拖动桌椅，空白处框选中心位于矩形内的物品。Shift、Ctrl 或 Command 增减选择，拖动首件上方圆点按各自中心旋转。自动吸附对齐边缘、中心与 15° 角度，Alt 临时关闭。滚轮缩放，中键平移，Esc 取消预览。
- 拖动时不改确认文档。松手检查修订、选择、权限、物品锁和桌椅占地。单件调用 commitGesture，批量调用 commitBatchGesture。顺时针角转换为右手系负角度，MOVE 使用角度增量，TransformObject 使用绝对弧度。任一物品越界时取消整批。
- 选择、草稿、撤销和重做由同一个 useVenueDraft 管理。切换保留已确认的草稿和历史，视口由各渲染器自行适配。Ctrl / Command + Z 撤销，Shift + Ctrl / Command + Z 重做。会话注入的本地传输层接收正式序列化请求，模拟 TransformObject、BatchObjects、UndoDraft 和 RedoDraft，未调用线上服务。

`npm run sdk:check` 在本地生产构建上运行原双画布检查和编辑旅程。小场景覆盖锁定、取消、吸附、多选、框选、移动、旋转、切换和跨画布历史。压力场景为 40 × 25 张圆桌，每桌 10 席。脚本检查第 501 桌拖动后只增加一条修订、撤销恢复坐标、缩放后仍能命中。最近一轮数据见 test-results/sdk-10000.json，截图见 test-results/sdk-edit.png 和 test-results/sdk-10000.png。

性能口径为 Chromium 1440 × 900，默认 DPR 1，读取实际 WebGL 设备。loadMs 从导航开始计到编辑器就绪后再过两次动画回调。60 次鼠标移动期间按住 Alt，rafFps 和 p95Ms 统计动画回调频率与间隔，previewFrames 和 submitP95Ms 统计变换预览实际提交次数与 CPU 耗时。ackMs 从松手前到模拟回执更新修订后再过两次动画回调。回调频率无法代表显卡实际呈现帧率，数据仅用于观察本地合成场景，正式性能门禁仍独立运行。

## 正式工作台可选二维渲染器

正式会场搭建入口为 `/venue`。默认构建和普通启动均使用 SVG。只有构建时 `VITE_VENUE_PIXI=1` 才加入共享编辑器模块与切换入口。只读账户始终沿用 SVG。关闭开关重建即可移除入口，无需迁移草稿或历史。

### 开发与构建

准备好管理端和 EasyEvents 的 npm 依赖，SDK 仓库位置沿用上文的 `VENUE_SDK_ROOT`。在 apps/admin-web 执行以下命令。

- `npm run dev:pixi` 重新构建并离线安装 SDK，然后开启可切换的正式工作台。默认 API 目标是 http://127.0.0.1:8080 ，可通过 `SEATING_API_TARGET` 指定独立 Java 环境。
- `npm run build:pixi` 先准备 SDK 并检查适配器类型，再生成带开关的生产构建。正式入口仅按需加载 sdk-validation/src/production-pixi.ts 及其 SDK 依赖。验证页示例和本地模拟传输均不参与工作台请求。
- `npm run build` 在未设置开关时不依赖本地 SDK 包。正式 API 仍由原有服务和会话提供，Sites 预览服务不托管 Java。

### 操作和恢复

可编辑账户打开已保存的草稿，在 2D 工具栏点 SVG 切到 PixiJS，再点 PixiJS 切回。每次打开新草稿都从 SVG 开始。使用共享画布时可点选、框选、Shift 增减、拖动、旋转、开关吸附、中键平移和滚轮缩放。桌椅放置、查席、候选复核及冲突核对等场景交回原画布。视口由各画布独立适配，切换不生成修订。模块加载失败或 WebGL 上下文丢失时退回 SVG。

- 在物品库选空间要素预设，移动预览，单击落点。入口和消防出口贴最近墙面。底图解锁后可拖动，分区和禁放区拖边框，单项锁仍生效。在空间要素面板新增并选择拖框绘制时，拖框只填写尺寸，预览并确认后保存。预设和移动分别复用 CreateSpaceFeature、UpdateSpaceFeature 的预览与提交。
- 点击测量后依次点击两点，再点一次可重新测量。Esc 退出。标尺与画布显示菜单同步，网格与刻度按米调整。拖动显示中心线、边线和邻近净距。Alt 暂停辅助吸附，贴墙规则继续生效。
- 点击物品使画布获得焦点。方向键每次移动 0.1 米，按住 Shift 起步为 1 米。长按只在松键提交一次，Esc 或焦点移出取消。名称和席号可选自动避让或隐藏，席号另有全显压力对照。自动模式优先显示当前选择，避让其他文字和座位，最多 512 个。全显允许重叠，远景合成层不绘制微小文字。

两者共享 ProductionVenue 中同一个 useVenueDraft。画布传递草稿 ID、按下时修订、对象标识与位姿增量或要素矩形。宿主检查角色、图层、锁与房间边界，按毫米换算位移。单件使用 TransformObject，多件使用一次 BatchObjects MOVE，旋转增量按右手系换向。服务回执是确认态唯一来源，单步撤销重做走 UndoDraft 和 RedoDraft，检查点跳转用一条 RestoreDraftHistory，修订始终递增。

- 并发修改引起 409 时，加载最新修订并保留输入，核对后一律重新预览和确认。旧历史检查点失效时须重新读取再选。
- 保存结果未知时暂停手势和切换。优先按原 commandId 查回，无法查回时可重放原请求，保留相同幂等键与基线。重新发起拖动不能代替查回。
- 运行正式联调前使用一次性 Java/MySQL 合成环境。完成 `npm run build:pixi` 后，设置对应的 `SEATING_API_TARGET`，执行 `VENUE_LIVE_E2E=1 VITE_VENUE_PIXI=1 npm run test:e2e -- e2e/venue-pixi-production.spec.ts`。用例会写入测试草稿，覆盖真实双窗口并发、应答丢失、原请求重放、检查点回滚、身份保持、只读权限与加载失败。测试环境变量不能改变已构建产物的开关。

# 会场下一阶段最终200诊断（2026-11-02）

冻结候选 `f6456dd`，本机Mac mini Apple M4/24GB，浏览器及实际ANGLE后端以原始environment/webgl为准。普通200保护不变，不等于16GB主编辑端或8GB兼容端资格，不代表生产上线。

## 复现

在apps/admin-web先执行check、npm test、build、test:sites与test:e2e；使用独立4173生产预览，不复用用户5173。最终默认诊断：

```sh
VENUE_BENCH_RUN=venue-next-final-200-native-auto npm run test:gate -- --profile PERF-GMIX-VENUE-200 --backend native --labels adaptive --canvas-labels auto --device-id macmini-m4-24-local
```

全席号对照分别使用backend native/software、labels full、canvas-labels full、--quick；各DPR一次3秒/20动作，只是压力对照，不是完整资格。默认组DPR1/2各5独立进程，三视图各30秒；首样本30分钟编辑及100次默认全显示往返，另加键盘取消及隐藏恢复，三者分别计数。真实UI建立合成房间/200物品/1724席与空间来源，无名单，不注入Vue业务状态或渲染假数组。

## 记录与解释

- formal-summary.json：按DPR给出每次p95/单值的p50、p95、最坏值，不把不同后端、DPR、LOD或方法混池。
- formal-records.json：原始gzip路径及SHA256；formal-assessment.json只读诊断评估，venue/business评估与预检单独归档。
- final-short-summary.json：最终全席号原生/软件短测及实际资源，旧标准软件失败保留。
- ui-before-fixed-handle.txt为错误连续性修正后的65完整回归；ui.txt为固定屏幕手柄/席位字段导航收口后的35相关复验，前者在最终手柄/席位导航收口前，后者为最终构建；build.txt记录最终打包，不把前者冒充最终源码的全量复跑。初次64通过及补充失败单独保留，不改写失败。

输入→候选DOM、驱动click/断言与原UI总往返同时保留；相同operationId关联浏览器命令与投影。DOM可见/rAF/CPU绘制提交均不是实际GPU呈现；SVG CPU提交无可靠API仍UNMEASURED。参考300msUI门槛不改。旧379.6/383.5ms未被改写，短测改善不能证明旧慢项根因已经修复。

GPU实际呈现、显存、16GB/8GB、冷数据及独立保护/资源资格证据仍缺；本机JS堆、进程RSS和GPU进程RSS分开，GPU进程RSS不是显存。软件/大场历史失败及B5/B10阻断保留。窗口、自动化按键和原生125%记录见设计状态索引，锁屏或未测不记PASS；物理鼠标/触控板中断与原生缩放不能被事件模拟替代。

## 本次实际结果

默认配置诊断140项PASS、0 FAIL；总体及布场资格INCOMPLETE，6类正式资格缺口未闭合；业务资格BLOCKED，B5/B10与未支持剧院排面预检仍阻断。[默认分布与版本指纹](formal-summary.json)、[全席号对照](final-short-summary.json)、[布场资格](venue-next-replay-venue.json)、[业务资格](venue-next-replay-business.json)、[能力预检](venue-next-preflight-experimental.json)。只读重算140项与执行报告逐项一致，未修改原始测量。

| 默认配置，每DPR5次 | DPR1最坏p95/单值 | DPR2最坏p95/单值 |
| --- | ---: | ---: |
| 2D帧间隔代理ms | 18.6 | 18.6 |
| 标准3D帧间隔代理ms | 18.6 | 18.6 |
| 低配帧间隔代理ms | 18.6 | 18.6 |
| 批量预览UI总往返ms | 120.5 | 114.4 |
| 驱动点击往返ms | 103.9 | 98.9 |
| 浏览器click→候选DOM可见ms | 19.6 | 18.2 |
| 共享变更CPU提交ms | 17.9 | 17.8 |
| 首个3D挂载ms | 247.4 | 244.2 |

首样本实际30.009分钟、1252轮数值预览取消、100全显示往返、51次键盘临时移动/Esc、10次分类开关/5次额外隐藏往返；结束完整身份、几何指纹与修订核对通过（19→59仅来自原20组拖动/撤销）。所有10样本唯一进程/上下文，源/方法/构建/数据指纹分别一致，实际内容视口1440×900 CSS px，DPR分别1/2，visualScale=1。固定合成100×80×4.5米/200物品/1724席/4空间要素，非实际场地或安全认证。

原生全席号短测标准3D p95为18.7/18.6ms；软件全席号为116.7/133.4ms，仍FAIL，低配16.8/16.8ms只属对照。两类标准全席号均1724标签/152698三角形；默认512标签上限下本场实际显示量以每份资源清单为准，不把默认负载通过解释为原软件全席号通过。

本次长测GC后JS堆26.0→28.9MiB，最大渲染进程RSS450.6→575.3MiB；JS已取得采样最坏67.5MiB。RSS变化原因未判定，不能据此宣称无泄漏；GPU进程RSS和显存不是同一指标。物理输入仍按设计状态索引单独记录；原生125%已在用户解锁后完成补充验证，见下文，不冒充物理输入或设备资格。

## 只读复核与未完成项

在apps/admin-web使用已归档manifest重算，不再运行浏览器：

```sh
VENUE_BENCH_RUN=venue-next-replay-diagnostic npm run test:gate -- --profile PERF-GMIX-VENUE-200 --tier diagnostic --backend native --records ../../docs/planning/benchmarks/venue-next-20261102-round4/formal-records.json
```

将tier改为venue/business可分别重算布场/业务层级；INCOMPLETE退出3、BLOCKED退出2均为如实阻断，非测试执行异常。本次诊断140项与原报告相同，14份默认/压力原始gzip SHA、结束身份、零页面错误和当前冻结源码/构建指纹已核对。

原生125%检查先因长测前后及报告整理后Mac锁定记录[BLOCKED](native-zoom-status.json)历史序列；用户随后解锁，原生Chrome缩放控件经100%→110%→125%，AX读到“缩放比例：125%”，实际内容视口1267×658 CSS px、DPR1.25。补充验证覆盖隐藏选择、长名称未预览输入、候选2D/3D往返、越界错误返回字段、房间弹窗Esc/焦点返回、侧栏收起与专注模式；确认/取消可达且无根横向溢出。该记录不改写历史锁定，不并入自动化视口或性能样本，也不代表物理鼠标/触控板、GPU实际呈现、显存、16GB/8GB、生产业务或手机触屏资格。测试后已恢复100%、关闭临时页并停止独立预览。

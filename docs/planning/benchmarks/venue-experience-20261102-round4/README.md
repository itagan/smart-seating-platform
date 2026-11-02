# 会场体验最终200诊断（2026-11-02）

冻结源码提交5f50f968f2454fe53e87f077423e60e37df3f16f，原型交互已实现；本轮正式性能结果 **FAIL**，不能宣称200全指标或完整布场资格通过。旧软件/千桌/1003失败只读保留。本目录为原始证据归档，不另建性能标准。

- [默认正式摘要](formal-summary.json)、[140项评估](formal-assessment.json)、[10份gzip原始清单及SHA](formal-records.json)、[执行日志](formal-run.txt)。每份包含完整entityId/seatId/anchorId清单、实际视口、浏览器PID/上下文、来源/资产/方法/构建指纹。
- [原生/软件全席号短对照](final-short-summary.json)，DPR1/2各1次、各3秒/20动作，非正式基线；2D与3D均全席号，1724标签/12图集文字，与默认自动配置分池。
- [只读诊断重算](replay-diagnostic.json)的140项与原评估完全相同；[布场层评估](replay-venue.json)仍FAIL且6类资格证据INCOMPLETE；[能力预检](preflight.json)的READY不等于通过，G10T、B5/B10及生产FAIL场景仍BLOCKED。
- [机器配置v7](policy-v7.json)、[原生125%界面记录](native125.json)、[42 UI日志](ui.txt)、[Sites日志](sites.txt)。本轮方法、政策、源码和构建指纹均单一；DPR/后端/LOD/资产预算不混池。

本机M4/24GB、macOS内核Darwin25.6.0、Node22.22.1、Chromium156.0.8078.4；实际ANGLE Metal Apple M4。正式内容1440×900 CSS px，DPR1/2各5个独立进程，2D/标准/低配各30秒。合成100×80×4.5米、200物品/1724业务席位/4要素，无名单、不做场地安全结论。首样本30.020分钟/1259轮预览取消/100次往返；十份确认摘要、完整身份及修订19→59核对通过，console error/warn均为空。

下表是每个DPR五次独立运行p95（首屏为单值）的p50 / p95 / 最差分布，不是合并所有帧；单位ms：

| 指标 | DPR1 | DPR2 |
| --- | --- | --- |
| 2D帧rAF | 18.6 / 18.6 / 18.6 | 17.6 / 18.6 / 18.6 |
| 标准3D帧rAF | 18.6 / 18.6 / 18.6 | 17.6 / 18.6 / 18.6 |
| 低配3D帧rAF | 18.5 / 18.6 / 18.6 | 17.6 / 18.6 / 18.6 |
| 选择反馈rAF | 35.6 / 36.0 / 36.0 | 35.0 / 36.8 / 36.8 |
| 拖动反馈rAF | 24.4 / 24.6 / 24.6 | 24.8 / 24.9 / 24.9 |
| 共享变更rAF | 14.9 / 15.4 / 15.4 | 15.0 / 15.2 / 15.2 |
| 候选匹配CPU绘制提交 | 17.7 / 18.3 / 18.3 | 17.8 / 18.1 / 18.1 |
| 批量预览UI往返 | 123.2 / 379.6 / 379.6 | 143.5 / 383.5 / 383.5 |
| 3D几何首屏 | 245.4 / 252.1 / 252.1 | 254.3 / 267.5 / 267.5 |

140项检查：138 PASS、2 FAIL。DPR1/run1批量UI p95为379.6ms，DPR2/run4为383.5ms，均超过300ms；不可挑除慢进程或放宽门槛。两份批量输入到下一rAF p95分别26.4/29.2ms；按脚本固定次序对应的批量command记录约2.6–3.4ms，尚无逐输入精确关联，仅为定位线索。UI往返包含自动等待、点击及候选可见断言，当前缺少其逐段观测，不能归因于机器/浏览器或宣称是测量假失败，也不能用rAF改写UI门禁。

标准默认资产为venue-lowpoly-v2/Lambert/hemisphere-directional-v1/screen-auto-v2：11274派生形体实例、29 draw calls、149252三角形、14几何、1纹理/4MiB图集、9 programs；本次全场测量主选可见1个席号，2D自动可见5个文字。字体11 CSS px，完整目录1724不随显示减少。低配与压力各有原始资源字段；压力配置可见1724席号，不能将默认减少显示量解释为旧全席号已达标。

已取得的JS堆采样最大约62.4MiB（不是全程真实峰值）。首长测GC后JS堆25.5→28.1MiB、最大渲染进程RSS464.1→507.5MiB，过程RSS采样高于这些端点，原因未判定；不以堆子项通过宣称无泄漏，GPU进程RSS不等于显存。实际GPU呈现/显存、冷数据、物理输入及16GB/8GB设备未完成；本机24GB不能代替目标实机资格。功能兼容测试与资格工具要求的完整保护组合artifact分开，6类完整资格证据继续INCOMPLETE。

原生全席号短对照标准3D p95为18.2/18.3ms，仍INCOMPLETE；软件SwiftShader为116.7/133.4ms，**FAIL**，低配短测16.8/16.7ms不作为软件正式通过。本轮只冻结一次正式默认诊断；下一性能工作应先拆清UI慢项的等待/DOM可见/绘制时刻，再针对性修复复测，旧失败保留。所有门槛沿用技术路线5.4，不新增平行标准。

复现需先在管理端check/test/build/test:sites，再独占4173执行，勿复用用户5173会话：

```sh
VENUE_BENCH_RUN=<new-run> npm run test:gate -- --profile PERF-GMIX-VENUE-200 --backend native --labels adaptive --canvas-labels auto --device-id <actual-device-id>
VENUE_BENCH_RUN=<new-control> npm run test:gate -- --profile PERF-GMIX-VENUE-200 --backend software --labels full --canvas-labels full --quick --device-id <actual-device-id>
npm run test:gate -- --profile PERF-GMIX-VENUE-200 --tier diagnostic --records ../../docs/planning/benchmarks/venue-experience-20261102-round4/formal-records.json
```

重算预期exit1（FAIL），预检预期exit2（BLOCKED）；不是执行器崩溃。历史报告不覆盖；新修复、新设备或新方法必须使用新运行名与独立记录。

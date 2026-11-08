# 会场门禁复测记录（2026-11-08，路线图第 3 轮）

- 改动前基线：runId `gate-2026-11-08T02-21-55-810Z`，基线提交 11512f0（不含视口剔除/空间索引）
- 改动后复测：runId `gate-2026-11-08T03-00-45-050Z`，含 viewportCull 与命中/框选空间索引
- 档位：PERF-GMIX-VENUE-200（200 物品/1724 席）· DPR1 · run1 · 全席号标签模式 · Playwright Chromium（软件后端）
- 关键结果：
  - 2D 帧间隔 p95：改动前 **16.8ms**（n=1785）/ 改动后 **16.7ms**（n=1808）——阈值 25ms，达标且无回归；此前巡检登记的 83.20/83.30ms 系 rAF 挂起自动化窗格的编辑器内置指标（UI-13 同源），非门禁口径
  - 3D 软件渲染帧间隔 p95：116.7ms（前）/ 116.7ms（后）——阈值 33ms，FAIL 口径维持（软件后端，原生 GPU 证据仍缺）
- 复现：`apps/admin-web` 下 `node scripts/run-venue-gates.mjs --profile PERF-GMIX-VENUE-200`（约 17 分钟/run；完整 5 次×DPR1/2 约 3 小时，列入第 4 轮）
- 原始记录为 gzip 的门禁 run JSON（schemaVersion 4）， SHA256 见各 .gz 同名 .sha256（未生成时可用 gzip -t 校验完整性）

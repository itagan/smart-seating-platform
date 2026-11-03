# 标准会议布局真实空间第4轮200物品短诊断

- 时间：2026-11-04 00:00 前后（报告UTC 2026-11-03 15:45—15:47，本地2026-11-03 23:45—23:47）
- 基线提交：`2d4e4a6ee48bc79163ad9a46a4a4ee34130315ce`
- 数据：`PERF-GMIX-VENUE-200` / `venue-budget-v1`，200物品、1724席、4空间要素，100×80米合成房间。
- 执行：`npm run test:gate -- --profile PERF-GMIX-VENUE-200 --backend native --labels adaptive --canvas-labels auto --quick`
- 环境：macOS 25.6.0 / Apple M4 / 24GB / Node 22.22.1 / Chromium 156.0.8078.4；报告GPU为ANGLE Metal Renderer: Apple M4（`reported`），实际GPU呈现未测。
- 配置：标准3D自适应标签、2D名称/席号自动显示；策略`venue-gates-v7`，renderConfig SHA256 `66768dbc79786515c08794180cd636cf42008ef4f59382c9fcd4c7ea4451713e`，构建索引 SHA256 `9b3ba2d17275b9d01f8c94fb8c6140d9fd11c6ebb2ecf4b9bd88fb8ff0a56aa1`。

| 指标 | DPR1 | DPR2 | 参考上限 | 结果 |
| --- | ---: | ---: | ---: | --- |
| 2D帧rAF p95 | 83.20ms | 83.30ms | 25ms | FAIL |
| 标准3D帧rAF p95 | 18.5ms | 18.5ms | 33ms | 未达标不判完整通过 |
| 点击反馈p95 | 32ms | 29.6ms | 100ms | 未达标不判完整通过 |
| 拖动反馈p95 | 24.5ms | 24.5ms | 100ms | 未达标不判完整通过 |
| 批量预览UI p95 | 193.79ms | 195.95ms | 300ms | 未达标不判完整通过 |
| JS堆p95 | 63.3MB | 71.3MB | 400MB | 未达标不判完整通过 |

该执行是`--quick`短诊断：DPR1/2各1次，不是10次独立进程、30分钟长测或100次双视图往返；资格证据全部保持INCOMPLETE。整体状态**FAIL**，原因只由实际超标项决定；rAF和CPU提交不冒充GPU实际呈现，显存、物理输入、16GB/8GB兼容端和完整身份artifact未测。原始两份运行记录及门禁汇总见同目录gzip/JSON。

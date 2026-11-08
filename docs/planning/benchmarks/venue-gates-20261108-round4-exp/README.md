# 实验档规模记录（2026-11-08，第 4 轮批次 3）

`--experimental` 独立实验会话，各 1 轮 DPR1（软件后端，Playwright Chromium）。规模/压力记录，不构成完整资格（资格需原生 GPU/真实设备证据）。

| 档位 | 规模 | 2D 帧 p95 | 3D 标准帧 p95 | 3D 低配 p95 | 渲染进程 RSS | JS 堆 |
| --- | --- | --- | --- | --- | --- | --- |
| PERF-GMAX-VENUE-200 | 200 物品/4800 席 | **16.8ms**（阈值 25，达标） | **333.4ms**（阈值 33，FAIL） | 50ms | 1938.5MiB | 287.3MiB |
| PERF-GEQUIP-VENUE-200 | 200 纯设备/0 席 | **16.7ms**（达标） | **16.7ms（达标）** | 16.7ms | 542.2MiB | 45.7MiB |
| （对照）PERF-GMIX-VENUE-200 | 200 物品/1724 席 | 16.7—16.8ms | 116.7/133.4ms（FAIL） | 16.7ms | ~690MiB | ≤67MiB |

## 关键发现：3D 软件渲染 FAIL 由席位数驱动

0 席（GEQUIP）3D 标准帧 16.7ms 达标 → 1724 席 116.7ms → 4800 席 333.4ms，3D 成本随席位数近似线性放大；2D 在 4800 席全席号下仍 16.8ms 顶格达标（17734be 标签优化在 2D 生效）。**3D 优化方向锁定席位标签/实例化**（第 4 轮批次 4 与"重复座椅实例化、标签预算"合并实施），非通用渲染问题。GMAX 其余：drag p95 520ms（含环境帧暂停，见批次 2 定性）、selection 95ms、batchPreview 103ms、DOM 节点 14 万。

复现：`node scripts/run-venue-gates.mjs --profile <档位> --experimental`（GMAX 单轮约 20—30 分钟）。

## 批次 4 追加（2026-11-08）：full 模式标签键修复与尖峰源排除

- **修复**：prepareLabels 的 full 模式键不含相机状态（原键含 matrixWorld，相机每帧移动都会重跑 4800 条目构建与全量签名比对后才发现无需重建）。单测：full 模式相机移动不重建（labelBuilds 不变）、labelVersion 变化重建；adaptive 保持相机敏感。
- **复测（gmax-postfix）**：3D 标准帧 p95 **333.3ms（前 333.4，不变）**、p50 16.7ms 不变；label-projection 相位 p95 59.6→59.7ms、max 161.6→156.4ms（重建本身不变）。**尖峰不在标签 CPU 路径**：GEQUIP 0 席达标/GMAX 4800 席尖峰的对比指向 SwiftShader 光栅化与 GC 的席位规模效应（4800 席软件渲染场景）。
- **口径**：3D 软件渲染 FAIL 维持；消除尖峰需原生 GPU 证据（第 6 轮资格项）或针对 SwiftShader 的 3D 深度优化（超出原型范围，另行立项）。full 模式键修复保留（消除真实的每帧条目构建浪费，无回归——全量 e2e 99 项通过）。

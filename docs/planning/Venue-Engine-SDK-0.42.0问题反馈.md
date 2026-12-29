# Venue Engine SDK 0.42.0 正式版问题反馈与责任边界

> 日期：2026-12-29

## 1. 本轮已关闭问题

| 编号 | 级别 | 责任归属 | 问题概述 | 修复 / 验证证据 | 状态 |
| --- | --- | --- | --- | --- | --- |
| `BUG-002` | P0 | SDK `0.42.0` | 非 HTTPS 局域网 IP 调用 `crypto.randomUUID()` 报错 | `http://192.168.0.101:5180/` 下 1,400 ID 唯一、400/400 拆排稳定、不改全局 `crypto` | ✅ **已关闭** |
| `SS-042-APP-001` | P0 | Smart Seating 应用层 | 19 个文件 / 40 行 / **41 次**直调 `crypto.randomUUID()`（`useVenueDraft.ts` 19 次） | 新增 [apps/shared/uuid.ts](../../apps/shared/uuid.ts)，全部替换为 `createUuid()`（提交 `c5bae5a`），复扫 **0 处残留**，单测 `5 + 3 = 8` 项通过 | ✅ **已关闭** |
| `BUG-003` | P1 | SDK `0.42.0` | `VenueEditor` 类型接受 `lod.showRowLabels` 但 RC.2 未应用 | 真实挂载 `VenueEditor` 逐像素检测：基础 3×5 `28→0` 红（蓝保持 `2,131`），复杂场景（旋转/镜像/弧排/多楼层/扇形新建/撤销重做/重载）全部 `0` 红 | ✅ **已关闭** |
| `REQ-001` | P1 | SDK `0.42.0` | `lod.showRowLabels` 全局开关 | `656 → 0` 红像素，外部排号与点击命中正常，文档未变异 | ✅ **已关闭** |
| `REQ-002` | P1 | SDK `0.42.0` | `theme.rowLabelColor` 与热更新 | 矢量 `656 → 0 红 / 643 蓝`，compact 暗色 `619 → 0 红 / 704 蓝` | ✅ **已关闭** |
| `REQ-008` | P1 | SDK `0.42.0` | `projectRowRail` 投影锚点 | 原 72/72 + 扩充 120/120 = **192/192** 命中 | ✅ **已关闭** |
| `SS-041-FINAL-001` | P2 | 应用测试 | Java `VenueDraftIntegrationTest` 预览宽度断言 | 继承 RC.2 提交 `8ce7aef`，隔离 MySQL 回归持续通过 | ✅ **已关闭** |
| `SS-041-FINAL-002` | P2 | 应用测试 | H5 `tests/view-mode.mjs` 旧 Element Plus 选择器 | 继承 RC.2 提交 `8ce7aef`，`node tests/view-mode.mjs` 通过 | ✅ **已关闭** |

## 2. 仍需跟踪项（非 0.42.0 阻断缺陷）

| 编号 | 级别 | 责任归属 | 现状与阻塞原因 | 建议处置 |
| --- | --- | --- | --- | --- |
| `EE-042-RAIL-OVL` | P2 | SDK `0.43` / 应用布局 | 短视口横屏（`844×390`）`projectRowRail({ minHeight: 14 })` 下 Smart Seating 扩充用例 `overlaps: 2`（但 30/30 锚点全部命中） | `0.43` 通过可选 `minGapPx` 或宿主 DOM 避让解决 |
| `SS-042-LIVE-E2E` | P2 | 应用联调环境 | `admin-web` `npm run test:e2e` 中 **205 项**全部受 `VENUE_LIVE_E2E=1` / `SEATING_RULE_LIVE_E2E=1` 门禁保护，仓库缺少一键启动合成数据 Java/MySQL fixture 脚本 | 后续补齐隔离 fixture 脚本后执行：`VENUE_LIVE_E2E=1 VITE_VENUE_PIXI=1 SEATING_API_TARGET=http://127.0.0.1:8080 npm run test:e2e` |
| `SS-042-DEVICE` | P2 | 真机联合验收 | 本机无 iPhone 13 / Android 真机与微信 WebView，无法采集五环境 × 每版 20 条 = 200 条真机记录 | 交付前按设备页采样协议补测，未测项明确标记 |
| `DX-042-001` | P3 | SDK 文档 / `0.43` | `mountObjectEditor` 缺顶层 `lod.showRowLabels`；`VenueEditor` 无 `projectRowRail()`；Pixi 使用 `destroy()` 而 Three 使用 `dispose()` | 在 API 手册明示能力矩阵与释放方法名差异 |

## 3. SDK `0.42.0` 缺陷结论

本轮 Smart Seating 正式版联合验收 **未发现任何需要发布 `0.42.1` 的 SDK 缺陷**。

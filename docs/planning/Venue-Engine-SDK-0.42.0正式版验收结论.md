# Venue Engine SDK 0.42.0 正式版验收结论

> 日期：2026-12-29
> 分支：`test/sdk-0.42.0-final`（不自动合并 `main` 或推送远端）
> 依赖版本：`@itagan/venue-engine@0.42.0`、`@itagan/venue-seating@0.42.0`、`@itagan/venue-three@0.42.0`（npm 正式版，提交 `6453eea`）
> 应用修复：`SS-042-APP-001` 统一 CSPRNG UUID 工具（提交 `c5bae5a`）

## 1. 总结论

| 评估维度 | 结论 |
| --- | --- |
| 正式版依赖与纯净度（无 `file:`/RC/alias） | ✅ **通过** |
| `SS-042-APP-001` 应用层 UUID 兼容 | ✅ **通过**（19 文件 / 41 处替换，0 残留，单测 8/8） |
| `BUG-002` SDK 非 HTTPS 局域网 UUID | ✅ **通过**（1,400 ID 唯一，400/400 拆排稳定，不改全局 `crypto`） |
| `BUG-003` 真实 `VenueEditor` 排号开关 | ✅ **通过**（基础与复杂全场景 `false` 均 `0` 红色像素） |
| `REQ-001` / `REQ-002` / `REQ-008` | ✅ **通过**（排号显隐、热更新换色、`192/192` 锚点命中） |
| 2D ↔ 3D 真实往返 25 次 & 状态流一致性 | ✅ **通过**（0 丢状态/标记/覆盖层，0 残留画布，Heap 0 增长） |
| `admin-web` & `h5-web` 自动化与构建 | ✅ **通过**（`admin-web` 62 文件 / 328 项；`h5-web` 7 文件 / 21 项；`sdk:check` / `sdk-canvas` / `view-mode` 全绿） |
| 性能对照（npm `0.41.0` vs `0.42.0`） | ✅ **通过**（视线计算加速 **35%–73%**，净距 **-28.8%**，吞吐复采无持续 >10% 退化） |
| `services/api` 隔离 MySQL 回归 | ✅ **通过**（`Tests run: 134, Failures: 0, Errors: 0, Skipped: 2`，`BUILD SUCCESS`） |
| `VENUE_LIVE_E2E=1` / `SEATING_RULE_LIVE_E2E=1` | ⏸️ **未执行**（205 项均需预置合成数据的独立 Java/MySQL fixture） |
| 真机五环境（iPhone 13 Safari/微信/Chrome、Android Chrome/微信） | ⏸️ **未执行**（本机无真机） |

## 2. 是否建议发布 `0.42.1`？

**否。** 本轮已验证的全部正式版能力与修复项均通过，未发现需要紧急发布 `0.42.1` 的 SDK 缺陷或确认的性能回归。

## 3. 上线与后续建议

1. **可合入范围**：完成隔离 MySQL 回归确认后，Smart Seating 的 `test/sdk-0.42.0-final`（依赖升级 + `SS-042-APP-001` UUID 修复 + 报告）可进入评审合入 `main`。
2. **待补闭环**：
   - 真机五环境（iPhone 13 Safari/微信/Chrome、Android Chrome/微信）万席对照与 WebGL 上下文恢复；
   - 搭建隔离 Java/MySQL 合成活动 fixture 后补跑 `VENUE_LIVE_E2E=1` 与 `SEATING_RULE_LIVE_E2E=1`（205 项）。
3. **0.43 规划**：见 [Venue-Engine-SDK-0.43迭代建议-正式版复审.md](Venue-Engine-SDK-0.43迭代建议-正式版复审.md)。

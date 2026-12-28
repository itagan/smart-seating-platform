# Venue Engine SDK 0.42.0-rc.2 数据一致性与 2D/3D 协同报告

> 日期：2026-12-29
> 脚本：[verify-2d-3d-roundtrip.mjs](benchmarks/sdk-0.42.0-rc.2/verify-2d-3d-roundtrip.mjs)、[verify-bug002.mjs](benchmarks/sdk-0.42.0-rc.2/verify-bug002.mjs)
> 原始数据：[roundtrip-results.json](benchmarks/sdk-0.42.0-rc.2/roundtrip-results.json)

## 1. 真实 PixiJS ↔ Three.js 25 次往返验证

在 Chromium（SwiftShader，`--js-flags=--expose-gc`）中执行 **25 次真实 WebGL 挂载、状态同步、3D 期间增删覆盖层、销毁重建**：

- **零外部副本**：完全禁用 `carryOverlays` 等宿主侧缓存，每次切换严格通过 `sync.snapshot()` 迁移至新 `createSceneSync(target)`。
- 3D 目标直接使用 `@itagan/venue-three` 的 `mountThreeVenue(host, doc)`（无 `patchSeatOverlays` 通道），在 3D 期间执行覆盖层新增（`R1`..`R25`）、删除（`s-f1-0-2`）和座位状态变更（`flags = i`）。

| 验收项 | 结果 | 结论 |
| --- | --- | --- |
| 往返次数 | **25 / 25** | ✅ |
| 标记（`markers`）保留 | `markerLost: false` | ✅ |
| 座位状态（`seatStates`）保留 | `stateLost: false` | ✅ |
| 覆盖层（`seatOverlays`）保留与删除 | `overlayLost: false` | ✅ |
| 销毁后残留 `<canvas>` 数量 | **0** | ✅ |
| 往返过程活跃 `<canvas>` 数（R1/R5/R10/R15/R20/R25） | `[1, 1, 1, 1, 1, 1]` | ✅ 无累积 |
| JS Heap 趋势（R1/R5/R10/R15/R20/R25） | `9.54 MB` → `9.54 MB` → `9.54 MB` → `9.54 MB` → `9.54 MB` → `9.54 MB` | ✅ **0.00 MB 增长** |

## 2. `createVisualFeed` 状态流一致性验证

| 场景 | 返回值 / 异常 | 状态 |
| --- | --- | --- |
| 初始权威全量（`rev=1`） | `"applied"` | ✅ |
| 重复旧包（`rev=1`） | `"stale"` | ✅ |
| 断档跳号（`rev=5`） | `"resync"`，触发 `onResync("doc:1:geo:1:show:A", 1, 5)` | ✅ |
| 跨 `scope` 批次（`show:B`） | 抛出 `VenueError`（`code: "INVALID_ARGUMENT"`） | ✅ |
| 权威全量恢复（`rev=5`） | `"applied"`，最终颜色 `#333333` | ✅ |

## 3. 六条核心链路回归结论

| # | 链路 | 验证方式 | 结论 |
| --- | --- | --- | --- |
| 1 | 原始 Plan → VenueDocument → 2D 画布 | `admin-web` 61 单测 + `sdk:check` + `h5-web` `sdk-canvas.mjs` | ✅ |
| 2 | 编辑器修改 → 增量投影 → 全量重建 | `admin-web` `domain.test.ts` + `room-object-projection.test.ts` + `sdk:check` | ✅ |
| 3 | 2D ↔ 3D ↔ 2D 往返 | 25 次真实 PixiJS/Three.js 往返 + `h5-web` `view-mode.mjs` | ✅ |
| 4 | 座位创建/删除/移动 → 分配引用 | `verify-bug002.mjs` 400 次拆排稳定 + Java `verify-mysql.sh` 134 项 | ✅ |
| 5 | 保存/撤销/重做/回滚 → 后端重载 | `createSceneSession` 撤销重做 + `serializeScene`/`restoreScene` + MySQL 隔离回归 | ✅ |
| 6 | 全量/差量/失败重试 → 目标状态 | `createVisualFeed` 跳号/乱序/跨 scope/恢复 + `createSceneSync` 25 次往返 | ✅ |

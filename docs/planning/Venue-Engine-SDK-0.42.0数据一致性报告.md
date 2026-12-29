# Venue Engine SDK 0.42.0 正式版数据一致性与 2D/3D 协同报告

> 日期：2026-12-29
> 脚本：[verify-2d-3d-roundtrip.mjs](benchmarks/sdk-0.42.0-final/verify-2d-3d-roundtrip.mjs)、[verify-bug002.mjs](benchmarks/sdk-0.42.0-final/verify-bug002.mjs)、[bench-041-vs-042.mjs](benchmarks/sdk-0.42.0-final/bench-041-vs-042.mjs)
> 原始数据：[roundtrip-results.json](benchmarks/sdk-0.42.0-final/roundtrip-results.json)

## 1. 真实 PixiJS ↔ Three.js 25 次往返验证

在 Chromium（SwiftShader，`--js-flags=--expose-gc`）中执行 **25 次真实 WebGL 挂载、状态同步、3D 期间增删覆盖层与变更座位状态、销毁重建**（禁用宿主 `carryOverlays` 缓存，严格通过 `sync.snapshot()` 交接）：

| 验收项 | 实测结果 | 结论 |
| --- | --- | --- |
| 往返次数 | **25 / 25** | ✅ |
| `markers` 保留 | `markerLost: false` | ✅ |
| `seatStates` 保留 | `stateLost: false` | ✅ |
| `seatOverlays` 保留与删除 | `overlayLost: false` | ✅ |
| 销毁后残留 `<canvas>` | **0** | ✅ |
| 活跃 `<canvas>` 数（R1/R5/R10/R15/R20/R25） | `[1, 1, 1, 1, 1, 1]` | ✅ |
| JS Heap 趋势（R1/R5/R10/R15/R20/R25） | `9.54 MB` 恒定（**0.00 MB 增长**） | ✅ |

> 注：Three 使用 `dispose()`，Pixi 使用 `destroy()`。本轮 WebGL 运行于 **SwiftShader 软件光栅化**，不能直接等同于真机 GPU 显存释放证明。

## 2. `createVisualFeed` 状态流一致性

| 场景 | 返回值 / 异常 | 状态 |
| --- | --- | --- |
| 初始权威全量（`rev=1`） | `"applied"` | ✅ |
| 重复旧包（`rev=1`） | `"stale"` | ✅ |
| 断档跳号（`rev=5`） | `"resync"`，触发 `onResync("doc:1:geo:1:show:A", 1, 5)` | ✅ |
| 跨 `scope` 批次（`show:B`） | 抛出 `VenueError`（`code: "INVALID_ARGUMENT"`） | ✅ |
| 权威全量恢复（`rev=5`） | `"applied"`，最终颜色 `#333333` | ✅ |

## 3. 六条核心链路汇总

| # | 链路 | 验证方式 | 结论 |
| --- | --- | --- | --- |
| 1 | 场馆文档（`seatId`/`seatNamespace`/旧图兼容） | `verify-bug002.mjs` 500 区块 + 400 次拆排稳定 + `admin-web` 62 单测 | ✅ |
| 2 | 编辑器与持久化（撤销重做/保存回读） | `verify-bug003-editor.mjs` `planParity` + `saveReload`（82 席 ID 一致） | ✅ |
| 3 | 人员及排座 | `admin-web` 排座规则/求解单测（328 项）+ MySQL 隔离集成 | ✅ |
| 4 | 增量状态和覆盖层 | `createVisualFeed` 全场景 + 25 次真实往返 | ✅ |
| 5 | 二维三维一致性 | 25 次真实 PixiJS ↔ Three.js 往返 + `h5-web` `view-mode.mjs` | ✅ |
| 6 | 视线及空间能力 | `bench-041-vs-042.mjs` 逐射线 `assert.deepEqual` 一致（1k–20k 席，1–3 焦点）+ `checkClearance` 61 实体一致 | ✅ |

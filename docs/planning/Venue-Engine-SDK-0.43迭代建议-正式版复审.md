# Venue Engine SDK 0.43 迭代建议（正式版复审）

> 日期：2026-12-29
> 视角：基于 `0.42.0` 正式版联调实测与 Smart Seating 真实代码复审，仅提出通用、跨应用可复用的 SDK 能力（人员、部门、审批、活动权限保留在应用层）。

## 优先级总览

| 优先级 | 编号 / 方向 | 核心痛点与证据 | 推荐方案 | 目标版本 |
| --- | --- | --- | --- | --- |
| **P1** | 通用 2D/3D 状态交接原语 | 切换需手动 `sync.snapshot()` → `destroy()`/`dispose()` → `createSceneSync(next)` → `update(snap)`，Pixi/Three 释放方法名不一致 | 提供轻量可选 `rebind` 或宿主无关交接协议（零 Three 依赖） | `0.43` |
| **P1** | 排号与编辑入口能力边界明确化 | `VenueEditor` 已支持 `showRowLabels` / `rowLabelColor` 但无 `projectRowRail()`；`mountObjectEditor` 仅区块级 `rows.showRowLabels` | 文档固化能力矩阵；按需在 `./objects` 补顶层 `lod.showRowLabels` | `0.43` |
| **P2** | `projectRowRail` 避让（`EE-042-RAIL-OVL`） | 横屏 `844×390` 扩充用例实测 `30/30` 命中但 `overlaps: 2`（EasyEvents 同类用例 `overlaps: 11`） | 增加可选 `minGapPx`（已在 SDK `dev/0.43` 验证可将重叠降至 `0`） | `0.43` |
| **P2** | 渲染诊断 `onSettle` / `onSlowFrame` 与局部座距 `medianSeatPitchMeters` | 自动化与真机监控需轮询 `getRenderDiagnostics()`；混合密度布局估算座距易失真 | 默认零开销回调 + `getViewportMetrics()` 只读只读中位座距 | `0.43` |
| **P2** | 排座与空间数据一致性 | 求解器、空间查询与编辑器间部分字段转换与 ID 语义存在重复 | 保持核心文档 ID 单一语义，增量更新避免全量快照拷贝 | `0.43` |
| **P3** | 通用 `x-*` 设施绘制与空间查询增强 | `registerLayer` 中宿主手写 `toDraw(mx, mz)` 与线宽补偿 | 提供只读 `toDraw` / `worldStrokeWidth` 辅助方法（先复用 `examples/docs/world-layer.ts`） | `0.43+` |

## 重点设计评估

### 1. 通用 2D/3D 状态交接能力（P1）
- **方案 A（推荐）**：在 `@itagan/venue-engine/scene` 的 `SceneSync` 上增加可选 `handoff(nextTarget)` 或纯函数 `transferSceneSync(source, nextTarget)`：先在 `nextTarget` 上回放 `snapshot()` 并校验无异常，再切换引用并由宿主决定释放旧目标；保持核心零 Three 依赖。
- **方案 B**：固化文档级原子切换模板，提供 `destroyable` 适配器约定（统一包装 Pixi `destroy()` 与 Three `dispose()`）。
- **边界**：不强行让 SDK 接管异步资源加载取消或宿主路由状态。

### 2. 排号与编辑入口能力统一（P1）
- `createSceneViewer` / `createPixiViewer`：保持完整的 `lod.showRowLabels`、`theme.rowLabelColor`、`projectRowRail()`。
- `VenueEditor`：保留已修复的 `lod.showRowLabels` 与 `theme.rowLabelColor`；仅在编辑器确实需要外部侧栏排号时再评估只读 `projectRowRail()`。
- `mountObjectEditor`：评估是否对齐顶层 `lod.showRowLabels`（默认 `true`，零破坏性）。
- `mountThreeVenue`：维持 3D 独立职责，不强行引入 2D 自动排号接口。

### 3. 可见区域空间查询及排号避让（P2）
- Smart Seating 扩充数据（`844×390` DPR 2，`minHeight: 14`）：`overlaps: 2`、`30/30` 命中、投影中位 `0.0–0.1 ms`；60,000 席 / 600 排投影中位 `3.0 ms`。
- 建议：`projectRowRail()` 提供可选 `minGapPx` 由宿主按实际胶囊高度启用，默认不改变原有锚点。

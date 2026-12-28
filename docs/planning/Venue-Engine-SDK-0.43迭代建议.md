# Venue Engine SDK 0.43 通用架构迭代建议

> 日期：2026-12-29
> 视角：Smart Seating 通用 SDK 宿主审查（不将会议审批、部门优先级、人员权限等业务逻辑下沉 SDK）

| 优先级 | 建议主题 | 真实业务痛点与现状 | 推荐通用 SDK 能力 | 兼容与验收指标 |
| --- | --- | --- | --- | --- |
| P1 | **统一 `showRowLabels` / `projectRowRail` 入口能力矩阵** | `createSceneViewer` 与 `createPixiViewer` 均已完备，但 `mountObjectEditor` 缺顶层 `lod.showRowLabels`，`VenueEditor` 缺 `projectRowRail()` | 在 `./objects` 对齐 `lod.showRowLabels`，在 `./editor` 评估只读 `projectRowRail()` | 纯可选新增；各入口排号行为一致，不污染 `VenueDocument` |
| P1 | **同场景 2D/3D 目标切换原语 / 生命周期辅助** | 目前每次切换需宿主手动 `snap = sync.snapshot()` → 销毁旧同步器 → `createSceneSync(next)` → `update(snap)`，且 Three 用 `dispose()`、Pixi 用 `destroy()` | 评估单一 `sync.rebind(nextTarget)` 或在文档中固化原子切换模板（先回放成功再切换引用，失败保留旧目标） | 25 次往返 0 丢标记/状态/覆盖层，0 残留画布 |
| P2 | **排号避让与局部可见区域空间查询** | 大型多区块会场缩放时，不同区块同名排号在侧栏或外部 DOM 排号条上可能出现纵向重叠；宿主需自行扫表避让 | 为 `projectRowRail()` 增加可选 `avoidOverlap` / `gap` / `minHeight` 避让，或提供 `queryVisibleSeats(bounds)` 局部空间查询 | 万席投影耗时维持 ≤ 2 ms，无闪烁/错排 |
| P2 | **渲染收敛通知 `onSettle` 与 `medianSeatPitchMeters` 只读指标** | 自动化验收与真机性能监控需要判断 `pendingChunks === 0` 及字形恢复完成，目前依赖轮询 `getRenderDiagnostics()` | 可选注册 `viewer.onSettle(cb)`（默认不注册零开销），并在 `getViewportMetrics()` 暴露只读 `medianSeatPitchMeters` | 缩放结束精确触发 1 次，误差 < 1 帧 |
| P3 | **通用设施低模扩展与自定义绘制上下文增强** | 柱体/隔断/导视等 `x-*` 实体在 2D `registerLayer` 中宿主仍需重复编写米→像素与线宽补偿 | 在 `registerLayer` 的 `frame` 提供只读 `toDraw(mx, mz)` 与 `worldStrokeWidth(px)` | 零破坏性，PC/H5 截图像素对齐 |

## 与现有面板（`requirements-panel.md`）的衔接

- `REQ-001`、`REQ-002`、`REQ-008`、`BUG-002` 已在 `0.42.0-rc.2` 验证通过，建议随正式版发布闭环。
- `REQ-003`～`REQ-007` 建议按上述优先级进入 `0.43` 评审。

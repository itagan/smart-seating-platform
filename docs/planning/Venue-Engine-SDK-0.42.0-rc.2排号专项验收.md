# Venue Engine SDK 0.42.0-rc.2 排号专项验收

> 日期：2026-12-29
> 脚本：[verify-row-labels.mjs](benchmarks/sdk-0.42.0-rc.2/verify-row-labels.mjs)
> 原始数据：[row-labels-results.json](benchmarks/sdk-0.42.0-rc.2/row-labels-results.json)
> 截图目录：`docs/planning/benchmarks/sdk-0.42.0-rc.2/screenshots/`

## 1. 渲染入口能力矩阵

核对 `apps/admin-web/node_modules/@itagan/*/dist/*.d.ts`：

| 入口 | `lod.showRowLabels` | `theme.rowLabelColor` | `projectRowRail()` | 建议 |
| --- | :---: | :---: | :---: | --- |
| `createSceneViewer`（`./profiles`） | ✅ | ✅ | ✅ | 主力只读/交互入口，能力完备 |
| `createPixiViewer`（`./viewer`） | ✅ | ✅ | ✅ | 底层高性能入口，与 `profiles` 一致 |
| `VenueEditor`（`./editor`） | ✅ | ✅ | ❌ | 编辑器场景如需侧栏排号联动可后续评估补齐 |
| `mountObjectEditor`（`./objects`） | ⚠️ 仅区块级 `rows.showRowLabels` | ✅ | ❌ | 建议 0.43 对齐 `lod.showRowLabels` 顶层开关 |
| `@itagan/venue-three` | N/A（3D） | N/A（3D） | N/A（3D） | 3D 视图保持独立，无需强行统一 |

## 2. REQ-001 自动排号全局开关（`lod.showRowLabels`）

| 验收项 | 实测结果 | 结论 |
| --- | --- | --- |
| 省略 `showRowLabels`（默认） | 行为与 0.41.0 一致，`projectRowRail()` 返回 5 排 | ✅ |
| `showRowLabels: true` + `#ff0000` | 弧形带过道缺席布局左侧绘制 **656 px** 红色排号像素 | ✅ |
| `showRowLabels: false` + `#ff0000` | 画布内红色排号像素为 **0 px** | ✅ |
| 关闭排号后外部排号条 | `projectRowRail({ anchor: "viewport-left" })` 仍返回 **5 排** | ✅ |
| 关闭排号后点击命中 | `pick(firstRail)` 命中 `"blk1-r0-c0"` | ✅ |
| 无障碍图标与文档完整性 | `req001-hidden.png` 可见无障碍轮椅图标保持完好；`VenueDocument` 序列化前后完全未变（`docUnmutated: true`） | ✅ |

## 3. REQ-002 自动排号颜色（`theme.rowLabelColor` & `patchAppearance`）

使用 Playwright 实际合成 PNG 截图逐像素采样（红：`r>170 && g<80 && b<80`；蓝：`b>170 && r<80 && g<130`）：

| 管线与背景 | 切换前 `#ff0000` 红色像素 | `patchAppearance("#0055ff")` 后残留红色像素 | 切换后 `#0055ff` 蓝色像素 | 结论 |
| --- | ---: | ---: | ---: | --- |
| 矢量管线（浅色 `#ffffff`，DPR 2） | 656 | **0** | 643 | ✅ 无残留 |
| Compact 行纹理管线（深色 `#0f172a`，DPR 2） | 619 | **0** | 704 | ✅ 无残留 |

截图留存：
- `screenshots/req002-vector-red.png`
- `screenshots/req002-vector-blue.png`
- `screenshots/req001-hidden.png`
- `screenshots/req002-compact-dark-red.png`
- `screenshots/req002-compact-dark-blue.png`

## 4. REQ-008 通用排号锚点（`projectRowRail`）

测试场景：32° 旋转 + 2.2 m 弧形 + 中央过道 + 多区块同名排 + 多楼层（1F/2F），在 `scale(3.0)` 下执行 4 组连续平移（`0, +120, -140, +220` px）并遍历 `row-center`、`viewport-left`、`viewport-right`、`{ screenX: 180 }`。

| 验证项 | 实测结果 | 结论 |
| --- | --- | --- |
| 视口内锚点 `pick()` 反查同排同区块 | **72 / 72** 命中（**0 失误**） | ✅ |
| `filter` + `formatRowLabel` + `entityId` | `["VIP-A"]` | ✅ |
| 所有座位离屏 | 返回 `[]`（0 条） | ✅ |
| 切层 `switchFloor("f2")` | 返回 **3 排** | ✅ |
| 10,000 席 / 100 排投影耗时（5 轮） | 中位数 **0.9 ms**（`[1.6, 1.5, 0.9, 0.4, 0.5]`） | ✅ |
| 60,000 席 / 600 排投影耗时（5 轮） | 中位数 **3.0 ms**（`[3.0, 2.9, 3.0, 3.0, 2.9]`） | ✅ |

## 5. Smart Seating 业务落地评估

1. **H5 固定左/右排号栏**：直接用 `anchor: "viewport-left" | "viewport-right"` 替代宿主手写边缘计算。
2. **管理端侧栏与画布排联动**：配合 `entityId` 与 `formatRowLabel` 可精确高亮单区块排号。
3. **主席台对称布局 / 弧形大厅**：`viewport-left` 与 `viewport-right` 分别贴合左右可见边缘，避免整排中心离屏造成错位。
4. **后续通用扩展建议**：见 [0.43 迭代建议](Venue-Engine-SDK-0.43迭代建议.md)（排号避让、局部空间查询）。

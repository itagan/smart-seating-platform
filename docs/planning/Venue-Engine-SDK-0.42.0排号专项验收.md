# Venue Engine SDK 0.42.0 正式版排号专项验收

> 日期：2026-12-29
> 脚本：[verify-bug003-editor.mjs](benchmarks/sdk-0.42.0-final/verify-bug003-editor.mjs)、[verify-row-labels.mjs](benchmarks/sdk-0.42.0-final/verify-row-labels.mjs)、[verify-row-labels-expanded.mjs](benchmarks/sdk-0.42.0-final/verify-row-labels-expanded.mjs)
> 原始数据：[bug003-editor-results.json](benchmarks/sdk-0.42.0-final/bug003-editor-results.json)、[row-labels-results.json](benchmarks/sdk-0.42.0-final/row-labels-results.json)、[row-labels-expanded-results.json](benchmarks/sdk-0.42.0-final/row-labels-expanded-results.json)

## 1. BUG-003：`VenueEditor` 真实渲染验证（`lod.showRowLabels`）

在 Chromium（`400×360`，DPR 1）中实际挂载 npm `@itagan/venue-engine@0.42.0` 的 `VenueEditor`，使用红色自动排号（`#ff0000`）与蓝色座位（`#0055ff`）进行 PNG 逐像素检测：

### 基础场馆（3 排 5 席）

| `lod` 配置 | 红色排号像素 | 蓝色座位像素 | 结论 |
| --- | ---: | ---: | --- |
| 默认（省略 `showRowLabels`） | 28 | 2,131 | ✅ |
| `lod.showRowLabels: true` | 28 | 2,131 | ✅ |
| `lod.showRowLabels: false` | **0** | **2,131** | ✅ 自动排号完全隐藏，座位像素零损失 |

`planParity`：`planEqual: true`、`seatIdsEqual: true`、`seatCount: 15`（关闭自动排号不修改 `Plan` 或 `seatId`）。

### 复杂场馆（直排、25° 旋转、镜像、32° 弧排、多楼层 1F/2F、扇形新建与撤销重做、保存重载）

| 场景（`showRowLabels: false`） | 红色排号像素 | 蓝色座位像素 | 结论 |
| --- | ---: | ---: | --- |
| 初始绘制 | **0** | 6,474 | ✅ |
| 放大 `1.8×` | **0** | 7,183 | ✅ |
| `createFanSection` 新建扇形区块 | **0** | 7,183 | ✅ |
| `undo()` 撤销 | **0** | 7,183 | ✅ |
| `redo()` 重做 | **0** | 7,183 | ✅ |
| 切层至 2F | **0** | 1,170 | ✅ |
| `exportPlan()` + `load()` 重载 | **0** | 6,312 | ✅（`sameIds: true`, 82 席完全一致） |
| 对照：`showRowLabels: true` 初始绘制 | **71** | 6,474 | ✅ |

截图留存：`docs/planning/benchmarks/sdk-0.42.0-final/screenshots/bug003-*.png`。

## 2. 排号能力矩阵（核对 `0.42.0` 正式包 `*.d.ts`）

| 公开入口 | `lod.showRowLabels` | `theme.rowLabelColor` | `projectRowRail()` | `destroy` / `dispose` | 说明 |
| --- | :---: | :---: | :---: | :---: | --- |
| `createSceneViewer`（`./profiles`） | 类型支持且渲染通过 | 类型支持且渲染通过 | 类型支持且实测通过 | `destroy()` | 主力只读/交互入口 |
| `createPixiViewer`（`./viewer`） | 类型支持且渲染通过 | 类型支持且渲染通过 | 类型支持且实测通过 | `destroy()` | 底层高性能入口 |
| `VenueEditor`（`./editor`） | 类型支持且渲染通过（**BUG-003 已修复**） | 类型支持且渲染通过 | 当前明确不支持 | `destroy()` | 编辑器入口，无侧栏投影方法 |
| `mountObjectEditor`（`./objects`） | 当前仅区块级 `rows.showRowLabels` | 类型支持（未单独像素复测） | 当前明确不支持 | `destroy()` | 对象编辑器，0.43 可评估顶层对齐 |
| `mountThreeVenue`（`@itagan/venue-three`） | 对该入口不适用（3D） | 对该入口不适用（3D） | 对该入口不适用（3D） | `dispose()` | 3D 渲染器，不绘制 2D 自动排号 |

## 3. REQ-001 & REQ-002 正式版复测

| 用例 | 红色排号像素（`#ff0000`） | 切换 `#0055ff` 后残留红色 | 切换后蓝色像素 | 结论 |
| --- | ---: | ---: | ---: | --- |
| REQ-001 `showRowLabels: true` vs `false` | 656 → **0** | - | - | ✅ `railWhenHiddenCount: 5`, `hitWhenHidden: "blk1-r0-c0"`, `docUnmutated: true` |
| REQ-002 矢量管线（浅色 DPR 2） | 656 | **0** | 643 | ✅ 无残留 |
| REQ-002 Compact 行纹理（深色 DPR 2） | 619 | **0** | 704 | ✅ 无残留 |

## 4. REQ-008 投影锚点（原有 72 项 + 扩充 120 项）

- 原有 32° 弧排 + 过道 + 四组平移：**72 / 72** 反查命中（0 失误）；万席中位 **0.6 ms**（`[1.5, 1.5, 0.6, 0.5, 0.5]`）；六万席中位 **3.0 ms**（`[3.2, 2.9, 2.7, 3, 3.1]`）。
- 扩充对称双区块（左 18° / 右 -18° 镜像）+ 横向过道 + 同名排 + 自定义 `screenX`（50% 视口宽度）：

| 视口 / DPR | 命中 / 总数 | 纵向重叠（`minHeight: 14`） | 自定义 `screenX` 返回排数 | 投影耗时中位数 |
| --- | :---: | ---: | ---: | ---: |
| 竖屏 `390×844` DPR 1 | **30 / 30** | **0** | 6 | 0.1 ms |
| 竖屏 `390×844` DPR 2 | **30 / 30** | **0** | 6 | 0.1 ms |
| 竖屏 `390×844` DPR 3 | **30 / 30** | **0** | 6 | 0.1 ms |
| 横屏 `844×390` DPR 2 | **30 / 30** | **2** | 6 | 0.0 ms |

说明：短视口横屏下 `overlaps: 2` 复现了 `EE-042-RAIL-OVL` 现象——锚点本身 100% 准确命中，重叠源于短视口下按固定最小高度 `14 px` 排版胶囊产生的布局挤压，建议在 `0.43` 通过可选 `minGapPx`（已在 SDK `dev/0.43` 预研）或宿主 DOM 避让策略解决。

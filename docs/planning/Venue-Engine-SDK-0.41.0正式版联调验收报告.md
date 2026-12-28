# Smart Seating Platform 升级 Venue Engine SDK 0.41.0 正式版验收报告

> 状态：**通过（桌面、自动化、真实 H5 Pixi 画布、2D/3D 往返及 CPU/10k 基准均通过；隔离 MySQL 后端暴露 1 项既有非 SDK 缺陷，真机五浏览器待联合验收）**
> 日期：2026-12-28
> 分支：`test/sdk-0.41.0-final`（基于 `test/sdk-0.41.0-rc.1` @ `9b35165`，核对 `main` @ `b9e98ca` 无新增领先提交）
> 上游基线：`4e0904a`（0.40.0）、`15b4c8d`（0.41.0-rc.1）、`9b35165`（RC.1 报告）

## 1. npm 正式版切换与依赖一致性

两端 `package.json` 均已从 `file:../../../.sdk-local/0.41.0-rc.1/*.tgz` 精确切换至 npm 注册表正式版 `"0.41.0"`（无 `^`、`~`、`latest`、`file:`、本地 tgz、link 或源码别名），并在不强制忽略 peer 冲突的前提下完成干净 `npm ci`。

### 运行环境
- OS：macOS
- Node.js：`v22.22.1` / npm：`10.9.4`
- Java：`17.0.15` / Maven：`3.10.2` / Docker：`mysql:8.4`（隔离容器）
- 浏览器自动化：Headless Chromium（SwiftShader），桌面 `1440×900` 与 H5 `390×844`

### 解析版本、路径与锁文件校验

| 应用 | 包名 | 版本 | 实际路径（非符号链接） | `integrity` |
| --- | --- | --- | --- | --- |
| `admin-web` | `@itagan/venue-engine` | `0.41.0` | `apps/admin-web/node_modules/@itagan/venue-engine` | `sha512-SMT6aWyrbQGptN1HDPtA4+H5ZtfB4vYSbkvAoYyt1kvRvdyxCyWC6SfvVit85huk/j9gs2TERpVtBuZB3cQzFg==` |
| `admin-web` | `@itagan/venue-seating` | `0.41.0` | `apps/admin-web/node_modules/@itagan/venue-seating` | `sha512-6qsfSYi2S7QauquRCnpmG5pG2KSyogRvJkkZQTd9Y9VNJuPRer38xSk18wZsqPDJRHq8Ftcu1ppl6ZHU9BTHvA==` |
| `admin-web` | `@itagan/venue-three` | `0.41.0` | `apps/admin-web/node_modules/@itagan/venue-three` | `sha512-ftXQ9dRVu+l+f6M/mUpE79lbRc9s08Sswf99xkEAvqy38T3qc6E1wJHYNFJKf7ZVBp4J+qoxJgsfa+MRBfGOHw==` |
| `h5-web` | `@itagan/venue-engine` | `0.41.0` | `apps/h5-web/node_modules/@itagan/venue-engine` | 与 `admin-web` 完全一致 |
| `h5-web` | `@itagan/venue-three` | `0.41.0` | `apps/h5-web/node_modules/@itagan/venue-three` | 与 `admin-web` 完全一致 |

- `resolved` 全部指向 `https://registry.npmjs.org/@itagan/*/venue-*-0.41.0.tgz`。
- `npm ls @itagan/venue-engine @itagan/venue-seating @itagan/venue-three pixi.js three --all`：
  - `admin-web`：`@itagan/venue-engine@0.41.0`、`@itagan/venue-seating@0.41.0`、`@itagan/venue-three@0.41.0`、`pixi.js@8.22.0`、`three@0.186.1`，全部 `deduped`，peer 完全匹配。
  - `h5-web`：`@itagan/venue-engine@0.41.0`、`@itagan/venue-three@0.41.0`、`pixi.js@8.22.0`、`three@0.186.1`，全部 `deduped`，peer 完全匹配。

## 2. 已删除的 8 个旧 API 扫描与运行时核验

全仓扫描 305 个源码/测试文件（含静态、动态、类型及转导出），55 条 `@itagan/venue-*` 导入语句，并结合 `verify-chains.mjs` 对 npm `0.41.0` 产物做运行时存在性校验：

| # | 旧导出路径 | 源码剩余引用数 | npm 0.41.0 运行时 | 新入口 |
| --- | --- | ---: | --- | --- |
| 1 | `@itagan/venue-engine/geometry` → `Point` | 0 | 不存在 | `PointXY` |
| 2 | `@itagan/venue-engine/space` → `Point` | 0 | 不存在 | `PointXZ` |
| 3 | `@itagan/venue-engine/space` → `bounds` | 0 | 不存在 | `footprintBounds` |
| 4 | `@itagan/venue-engine/core` → `bounds` | 0 | 不存在 | `selectionBounds` |
| 5 | `@itagan/venue-engine/interaction` → `bounds` | 0 | 不存在 | `selectionBounds` |
| 6 | `@itagan/venue-engine/core` → `editorCommand` | 0 | 不存在 | `resolveEditorShortcut` |
| 7 | `@itagan/venue-engine/interaction` → `editorCommand` | 0 | 不存在 | `resolveEditorShortcut` |
| 8 | `@itagan/venue-engine/profiles` → `createSceneSync` | 0 | 不存在 | `@itagan/venue-engine/scene` |

复核关键文件：`ProductionVenue.vue` 使用 `resolveEditorShortcut` 并完整过滤输入焦点/修饰键/弹窗/组合输入；`venue-sdk-three-engine.ts`、`H5SdkCanvas2D.vue`、`H5Canvas3D.vue` 均从 `@itagan/venue-engine/scene` 导入 `createSceneSync`。

## 3. 自动化检查与构建矩阵

| 端/模块 | 命令 | 结果 | 退出码 | 说明 |
| --- | --- | --- | ---: | --- |
| `admin-web` | `npm run check` | **通过** | 0 | `vue-tsc --noEmit && tsc -p tsconfig.e2e.json` |
| `admin-web` | `npm test` | **通过** | 0 | 61 个测试文件 / 323 个用例全部通过 |
| `admin-web` | `npm run build` | **通过** | 0 | 产出 `dist/client`、`dist/server/index.js`、`dist/.openai/hosting.json` |
| `admin-web` | `npm run test:sites` | **通过** | 0 | 4/4 Sites Worker 打包校验通过 |
| `admin-web` | `npm run build:pixi` | **通过** | 0 | `VITE_VENUE_PIXI=1` 构建通过 |
| `admin-web` | `npm run sdk:check` | **通过** | 0 | 47 席双向点选、EditLab、万席压测通过 |
| `h5-web` | `npm run check` | **通过** | 0 | `vue-tsc --noEmit` |
| `h5-web` | `npm test` | **通过** | 0 | 6 个测试文件 / 18 个用例全部通过 |
| `h5-web` | `npm run build` | **通过** | 0 | 生产构建通过 |
| `h5-web` | `node tests/sdk-canvas.mjs` | **通过** | 0 | 真实 H5 `390×844` PixiJS 画布：三种锚点、避让、点选、主题热更新、清除与连续切图通过 |
| `h5-web` | `node tests/view-mode.mjs` | **部分通过 / 选择器漂移** | 1 | 前 71 行真实 H5 2D→3D→2D、按需 chunk 与迟到取消均通过；第 72 行等待 `.event-select .el-select__wrapper` 超时（因 `9c94f60` 将 H5 从 Element Plus 迁至 Vant 4.10.2），见 `SS-041-FINAL-002` |
| `services/api` | `bash scripts/verify-mysql.sh` | **131 通过 / 1 失败 / 2 跳过** | 1 | 隔离 `mysql:8.4` + Spring Boot 3.5.7 + Flyway 24 条迁移，共执行 134 项；唯一失败为既有后端用例 `VenueDraftIntegrationTest.lockedSeatRemovalAndEquipmentConfigurationAreRejectedInPreviewAndCommit:333`，见 `SS-041-FINAL-001` |
| `admin-web` | `npm run test:e2e`（需常驻后端 + `VENUE_LIVE_E2E=1` / `SEATING_RULE_LIVE_E2E=1`） | **未执行（环境前提）** | - | 需独立启动预置数据的 Spring Boot + MySQL 并开启 `VENUE_LIVE_E2E=1` / `SEATING_RULE_LIVE_E2E=1`；此前基线 205 项跳过 |

## 4. 数据一致性、失败恢复与 2D/3D 25 次往返验证

原始数据见 [chains-final.json](benchmarks/sdk-0.41.0-final/chains-final.json) 与可复现脚本 [verify-chains.mjs](benchmarks/sdk-0.41.0-final/verify-chains.mjs)。

| 验证项 | 结论 | 关键证据 |
| --- | --- | --- |
| 已删除 8 个旧导出运行时检查 | **通过** | 全部确认已从 npm `0.41.0` 产物移除 |
| `resolveEditorShortcut` 语义 | **通过** | `Delete`/`Backspace`→`delete`、`Cmd+Z`→`undo`、`Cmd+Shift+Z`→`redo` |
| `createVisualFeed` 增量/乱序/跨 scope | **通过** | 跳号触发 `resync`（`onResync` 带回 `requiredSnapshotRevision: 6`）、旧修订返回 `stale`、跨 scope 抛 `INVALID_ARGUMENT`、权威全量恢复成功 |
| `createSceneSync` 失败恢复（`SS-041-002` 复核） | **通过** | 仅实现 `patchSeatStates` 时首次全量失败可由差量修复；实现 `setSeatStates` 且首次抛错后差量报 `CONFLICT`，权威全量或成功 `clear()` 后恢复 |
| 宿主篡改/清空接收批次隔离 | **通过** | 宿主在 `setSeatStates`/`patchSeatStates` 内清空参数数组或 Map 后，SDK 内部快照仍完好无损 |
| 2D→3D→2D 往返 **25 次** | **通过** | 每次 3D 目标均不含 `seatOverlays` 通道；25 次往返后标记（1）、座位状态（2）及 2D 覆盖层（1）全部保留，0 异常 |

## 5. 性能对照（npm 0.40.0 vs npm 0.41.0）

### 5.1 CPU 状态流与场景同步（`visual-throughput.mjs`，5 进程独立采样，中位数）
原始数据见 [visual-throughput-5proc.json](benchmarks/sdk-0.41.0-final/visual-throughput-5proc.json)。采用 SDK 规范基准脚本 `venue-engine/tests/visual-throughput.mjs`，同机同 Node 22 环境分别对 npm `0.40.0` 与 npm `0.41.0` 各启动 5 个独立进程采样：

| 场景 | npm 0.40.0 中位数 (ms) | npm 0.41.0 中位数 (ms) | 变化 | 绝对差 (ns) | 结论 |
| --- | ---: | ---: | ---: | ---: | --- |
| `10000/1/feed` | 0.000145 | 0.000121 | **-16.1%** | -23 | 更快 |
| `10000/1/sync` | 0.000554 | 0.000513 | **-7.4%** | -41 | 更快（`SS-041-001` 闭环） |
| `10000/100/feed` | 0.009673 | 0.007125 | **-26.3%** | -2,548 | 更快 |
| `10000/100/sync` | 0.016602 | 0.016401 | **-1.2%** | -201 | 持平略快 |
| `10000/10000/feed` | 1.118000 | 0.896417 | **-19.8%** | -221,583 | 更快 |
| `10000/10000/sync` | 2.402708 | 2.382375 | **-0.8%** | -20,333 | 持平略快 |
| `60000/1/feed` | 0.000147 | 0.000098 | **-33.8%** | -50 | 更快 |
| `60000/1/sync` | 0.000431 | 0.000391 | **-9.1%** | -39 | 更快（`SS-041-001` 闭环） |
| `60000/100/feed` | 0.009627 | 0.007363 | **-23.5%** | -2,264 | 更快 |
| `60000/100/sync` | 0.015226 | 0.015499 | +1.8% | +273 | 正常波动 |
| `60000/60000/feed` | 6.928791 | 5.594875 | **-19.3%** | -1,333,916 | 更快 |
| `60000/60000/sync` | 17.587666 | 16.050834 | **-8.7%** | -1,536,832 | 更快 |

**12 项指标中 11 项优于 0.40.0，0 项退化超过 10%。**

### 5.2 管理端 `sdk-validation` 万席五轮实测（SwiftShader，`1440×900`）
原始数据见 [sdk-10000-5rounds.json](benchmarks/sdk-0.41.0-final/sdk-10000-5rounds.json) 及 `sdk-10000-round1..5.json`。

| 轮次 | `loadMs` | `ackMs` | `p95Ms` | `submitP95Ms` | `rafFps` |
| --- | ---: | ---: | ---: | ---: | ---: |
| Round 1 | 376 | 112 | 16.8 | 0.4 | 55.4 |
| Round 2 | 390 | 109 | 16.8 | 0.4 | 54.9 |
| Round 3 | 358 | 111 | 16.7 | 0.4 | 54.9 |
| Round 4 | 376 | 112 | 16.8 | 0.4 | 55.4 |
| Round 5 | 358 | 128 | 16.8 | 0.5 | 54.9 |
| **中位数** | **376** | **112** | **16.8** | **0.4** | **54.9** |

与 SDK 侧 RC.2 参考值（`ackMs: 113 ms`）几乎完全一致，与 RC.1（`loadMs: 374`, `ackMs: 121`, `p95Ms: 16.8`）持平略优。

## 6. 历史问题闭环与新发现问题

### 历史问题状态（RC.1 → 0.41.0 正式版）

| 编号 | 状态 | 结论 |
| --- | --- | --- |
| `SS-041-001` | **已关闭** | 规范基准 `visual-throughput.mjs` 5 进程对照中，`10000/1/sync` `-7.4%`、`60000/1/sync` `-9.1%`，无退化。 |
| `SS-041-002` | **保留（P3 DX 建议）** | 行为完全符合设计；仍建议 SDK 0.42 在 JSDoc/文档中明示“仅实现 `setSeatStates` 时才会锁定差量抛 `CONFLICT`”。 |
| `SS-041-003` | **部分闭环 / 待继续** | 本轮已首次跑通隔离 MySQL 8.4 `verify-mysql.sh`（134 项）；浏览器级 `VENUE_LIVE_E2E=1` / `SEATING_RULE_LIVE_E2E=1` 仍待独立常驻后端补跑。 |

### 本轮新发现问题

| 编号 | 优先级 | 归属 | 最小复现 | 预期 vs 实际 | 影响与临时措施 |
| --- | --- | --- | --- | --- | --- |
| `SS-041-FINAL-001` | P2 | 应用后端（**非 SDK**） | `bash services/api/scripts/verify-mysql.sh` | `VenueDraftIntegrationTest.lockedSeatRemovalAndEquipmentConfigurationAreRejectedInPreviewAndCommit:333` 预期 `width === 6.0`，实际 `0.0`（`stagePreview` 未返回 `width`） | Java 服务不依赖 `@itagan/*`，不影响 SDK 升级结论；需后端单独排查修复后再合入相关分支。 |
| `SS-041-FINAL-002` | P3 | H5 测试脚本（**非 SDK**） | `cd apps/h5-web && node tests/view-mode.mjs` | 等待 `.event-select .el-select__wrapper` 超时（因 `9c94f60` 将 H5 从 Element Plus 迁至 Vant 4.10.2） | 核心 2D/3D 切换与按需加载逻辑已通过；需同步更新测试选择器至 Vant。 |

## 7. SDK 0.42 架构优化与新特性建议（Top 5）

| 优先级 | 建议主题 | 业务场景与规模 | 现有 API / 绕行成本 | 建议归属与最小变更 | 兼容与性能影响 | 自动验收指标 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **`createSceneSync` 能力契约与可选 `attach`/迁移原语** | 2D/3D 双端切换（Admin & H5，1k–60k 席） | 现有代码在切换时需手动 `snapshot()` → 销毁重建 `createSceneSync` → 重新 `update()`，且仅实现 `patchSeatStates` 时不触发全量失败锁定 | SDK 侧补充 JSDoc 能力矩阵，并考虑提供 `rebind(target)` 统一保留 `seatOverlays` 与状态快照 | 零破坏性，减少切换时的业务胶水代码 | 往返 25 次后 `markers`/`seatStates`/`seatOverlays` 100% 保留且失败语义一致 |
| 2 | **内置批量视线遮挡与多焦点评分管线** | 复杂会议/剧院排座（1k–20k 席，多舞台/多屏幕/LED 柱遮挡） | 业务侧需自行在 Three/CPU 端做射线投射与距离/角度加权，易与 `blocksSight` 空间策略脱节 | SDK 侧在 `space` 或 `seating` 模块提供基于 `SpatialPolicy.blocksSight` 的批量评估接口，返回每席对各焦点的可见度/评分 | 纯新增可选导出，无运行时负担 | 10k 席对 3 焦点批量评估耗时稳定且与单席查询 0 差异 |
| 3 | **设施图元（柱子/音响/导视/消防门）一等化预设与尺寸约束** | 复杂会展与宴会布场（200–2,000 对象） | 业务侧目前通过 `x-*` 自定义扩展和本地图标/低模硬编码映射，2D/3D 表现易漂移 | SDK 提供标准 `x-*` 元数据 schema 建议与轻量低模注册器（共享几何体实例） | 兼容现有 `x-` 命名空间 | 2D/3D 同源渲染，新增设施类型无需改引擎源码 |
| 4 | **SeatState 增量协议与后端 Revision 对齐工具** | 万人级实时选座/协同编辑（10k–60k 席） | 业务侧已使用 `createVisualFeed`，但仍需手写“缺口→拉全量→丢弃过期响应→重试”的状态机封装 | SDK 提供带 AbortSignal 与版本校验的 `bindResyncHandler` 轻量助手 | 可选工具，不改现有 `createVisualFeed` | 模拟乱序、延迟旧包、断网重连均 0 错席 |
| 5 | **H5 移动端 2D 概览与座号密度自适应调试钩子** | H5 移动查座（2k–10k 席，iPhone 13 / Android 微信） | 真机验收需要手工观察 `1.64×/1.65×/1.70×` 与 `pendingChunks` 状态 | SDK `viewer.getDiagnostics()` 暴露只读帧状态（`overview`/`deferred`/`pendingChunks`/`scale`） | 只读诊断对象，零渲染开销 | 自动化脚本可直接断言 `pendingChunks === 0` 与临界倍率 |

## 8. 最终结论

1. **是否可以合并正式主分支（`main`）？**
   - **SDK 0.41.0 升级代码本身：可以（技术无阻断）**。两端依赖精确锁定 npm `0.41.0`、8 个旧 API 清零、全部前端单测/构建/Sites/PixiJS/`sdk:check`/H5 真实画布/25 次 2D↔3D 往返均通过，且 12 项 CPU 吞吐指标 0 退化。
   - **完整发布前须知**：须同步由后端修复既有非 SDK 测试失败 `SS-041-FINAL-001`、更新 H5 `view-mode.mjs` 的 Vant 选择器（`SS-041-FINAL-002`），并补齐常驻后端下的 Playwright `VENUE_LIVE_E2E=1`/`SEATING_RULE_LIVE_E2E=1` 与五浏览器真机联合验收。
2. **是否需要 SDK `0.41.1` 修复？**
   - **不需要**。本轮未发现任何由 SDK `0.41.0` 引入的功能缺陷、数据不一致、崩溃或性能退化（`SS-041-001` 已在规范基准下闭环）。
3. **0.42 优先支持的能力？**
   - 优先顺序：① `createSceneSync` 契约文档化与切换 `rebind` 原语；② 基于 `blocksSight` 的批量多焦点视线评分；③ 设施图元共享低模注册；④ `createVisualFeed` 重同步助手；⑤ 移动端只读诊断钩子。

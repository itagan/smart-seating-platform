# Smart Seating Platform 接入 Venue Engine SDK 0.41.0-rc.1 联调验收报告

> 状态：**条件通过（桌面/自动化通过，待真机与隔离 MySQL 联合验收）**
> 日期：2026-12-28
> 分支：`test/sdk-0.41.0-rc.1`（基于 `main` 提交 `b9e98ca2caaf36350c1c03dfd63b412f687f29b0`）
> 本地提交：
> - `4e0904a`：`chore(sdk): migrate legacy APIs and baseline on venue-engine 0.40.0`
> - `15b4c8d`：`chore(sdk): upgrade to venue-engine 0.41.0-rc.1`
> - 本报告提交（见 `git log -n 1`）

> **本地依赖前提**：测试分支 `package.json` 暂用相对路径 `file:../../../.sdk-local/0.41.0-rc.1/*.tgz` 指向本地候选包（未提交绝对路径或 tgz 文件）。合入正式分支或发布前，须将两端依赖替换为注册表正式版本（`0.41.0`）并在同一次 `npm install` 中同步更新锁文件。

## 1. 环境、包摘要与依赖树

### 运行环境
- OS：macOS
- Node.js：`v22.22.1`
- npm：`10.9.4`
- 浏览器模拟：Headless Chromium（SwiftShader），`390×844`，DPR `2`，`hasTouch: true`（仅桌面模拟，**不计入真机通过**）

### 包校验（SHA-256 全部与 `manifest.json` / `SHA256SUMS` 一致）

| 版本 | 包名 | 文件 | SHA-256 |
| --- | --- | --- | --- |
| `0.40.0` | `@itagan/venue-engine` | `itagan-venue-engine-0.40.0.tgz` | `8dc6dec777443d532708ecd56fd0a8fad14a1f1430f97966e86280d03f05c2e4` |
| `0.40.0` | `@itagan/venue-seating` | `itagan-venue-seating-0.40.0.tgz` | `4b4e8a9138ace5cf9e2f8d267eb3c0fafc6600399faf9ff62d6eb5cc492710bd` |
| `0.40.0` | `@itagan/venue-three` | `itagan-venue-three-0.40.0.tgz` | `fbc15dd18eca4d41f21be7e24ec0d4ebb1d99a48a79c8cc49dd44d165ce0ab59` |
| `0.41.0-rc.1` | `@itagan/venue-engine` | `itagan-venue-engine-0.41.0-rc.1.tgz` | `bb3f6f0262fe873073cf5592c9e10df0956f6f928299dd145121a03a638a1c6c` |
| `0.41.0-rc.1` | `@itagan/venue-seating` | `itagan-venue-seating-0.41.0-rc.1.tgz` | `c15e8bed9c85b63b25dda28c09f1b61d8bd887fe582e47911fe00ed3e6484bf2` |
| `0.41.0-rc.1` | `@itagan/venue-three` | `itagan-venue-three-0.41.0-rc.1.tgz` | `8c55cbff8737ccaf32c06c8be7b8cd922f8491f7c739d5074bb4b6f7958de11e` |

SDK 候选提交：`3b8f6bf256ab8790f333d9a499ddcfdfac15b316`。

### 依赖解析（干净 `npm ci` + `npm ls`）
- `apps/admin-web`：`@itagan/venue-engine@0.41.0-rc.1`、`@itagan/venue-seating@0.41.0-rc.1`、`@itagan/venue-three@0.41.0-rc.1`、`pixi.js@8.22.0`、`three@0.186.1`，全部 `deduped`，无混版、无重复引擎、无 peer 错误。
- `apps/h5-web`：`@itagan/venue-engine@0.41.0-rc.1`、`@itagan/venue-three@0.41.0-rc.1`、`pixi.js@8.22.0`、`three@0.186.1`，全部 `deduped`，无混版、无重复引擎、无 peer 错误。
- 实际解析路径检查：全部为各应用 `node_modules/@itagan/*` 解包副本，无源码符号链接或 Vite 别名直连。

## 2. 旧 API 迁移与可删除证据

全仓扫描（排除 `node_modules`、`dist`、`.git`、`.worktrees`）解析所有 `@itagan/venue-*` 的静态导入、转导出、类型导入和动态导入。

| 旧入口 | 迁移前引用数 | 迁移后引用数 | 涉及文件 | 替代方式 | 能否安全删除 |
| --- | ---: | ---: | --- | --- | --- |
| `@itagan/venue-engine/interaction` 的 `editorCommand` | 1 | 0 | `apps/admin-web/src/venue/ProductionVenue.vue` | `resolveEditorShortcut` | **Smart Seating 侧已清零，可删**（须同时确认 EasyEvents 清零） |
| `@itagan/venue-engine/core` 的 `editorCommand` | 0 | 0 | 无 | `resolveEditorShortcut` | **零引用，可删** |
| `@itagan/venue-engine/profiles` 的 `createSceneSync` | 3 | 0 | `apps/admin-web/src/venue/venue-sdk-three-engine.ts`、`apps/h5-web/src/components/H5SdkCanvas2D.vue`、`apps/h5-web/src/components/H5Canvas3D.vue` | `@itagan/venue-engine/scene` 的 `createSceneSync` | **Smart Seating 侧已清零，可删** |
| `@itagan/venue-engine/geometry` 的 `Point` | 0 | 0 | 无（`venue-measure.ts`/`venue-viewport.ts` 为应用本地同名类型） | `PointXY` | **零引用，可删** |
| `@itagan/venue-engine/space` 的 `Point` | 0 | 0 | 无 | `PointXZ` | **零引用，可删** |
| `@itagan/venue-engine/core` / `/interaction` 的 `bounds` | 0 | 0 | 无 | `selectionBounds` | **零引用，可删** |
| `@itagan/venue-engine/space` 的 `bounds` | 0 | 0 | 无 | `footprintBounds` | **零引用，可删** |

## 3. 自动化检查矩阵（0.40.0 vs 0.41.0-rc.1）

| 应用 | 命令 | 0.40.0 | 0.41.0-rc.1 | 备注 |
| --- | --- | --- | --- | --- |
| `admin-web` | `npm ci` | 通过 | 通过 | 干净安装，无 peer 告警 |
| `admin-web` | `npm run check` | 通过 | 通过 | `vue-tsc` + `tsconfig.e2e.json` |
| `admin-web` | `npm test` | 通过（61 文件） | 通过（61 文件） | 全部单测通过 |
| `admin-web` | `npm run build` | 通过 | 通过 | 生成 `dist/client` 与 Sites 产物 |
| `admin-web` | `npm run test:sites` | 通过（4/4） | 通过（4/4） | Sites Worker 打包验证通过 |
| `admin-web` | `npm run sdk:check` | 通过（`loadMs: 396`, `p95Ms: 16.8`, `ackMs: 103`） | 通过（`loadMs: 374`, `p95Ms: 16.8`, `ackMs: 121`） | 47 席双向点选、EditLab、预览/锁定/旋转/历史通过 |
| `admin-web` | `npm run build:pixi` | 通过 | 通过 | `VITE_VENUE_PIXI=1` 构建通过 |
| `admin-web` | `npm run test:e2e` | 205 跳过 | 未重跑（同环境前提） | 需隔离 MySQL 后端与 `SEATING_RULE_LIVE_E2E=1` |
| `h5-web` | `npm ci` | 通过 | 通过 | 干净安装 |
| `h5-web` | `npm run check` | 通过 | 通过 | `vue-tsc --noEmit` |
| `h5-web` | `npm test` | 通过（6 文件 / 18 用例） | 通过（6 文件 / 18 用例） | 全部通过 |
| `h5-web` | `npm run build` | 通过 | 通过 | 生产构建通过 |

## 4. 六条数据一致性链路验证

原始数据见 [chains-1-5.json](benchmarks/sdk-0.41.0-rc.1/chains-1-5.json) 与 [chain6-h5-browser.json](benchmarks/sdk-0.41.0-rc.1/chain6-h5-browser.json)。

| 链路 | 结论 | 覆盖席数与关键证据 |
| --- | --- | --- |
| 1. 旧图读取与投影 | **通过** | 28 席（无 `seatNamespace` 14 席、同名座号 8 席、二层圆桌 6 席）；隐藏槽 `0-2` 未产出活动席；跨层 `area-f1`/`area-f2` 保留；旋转后首排 4 个不同 Z 坐标；4 类非法输入（颜色/名称类型/排级样式/不可克隆 Proxy）全部按预期拒绝；原始 Plan 未被修改。 |
| 2. 编辑与历史 | **通过** | 28 席；`beginTransaction` 预览未污染已确认状态；失败批次（含未知对象）原子回滚且保留 `editBase`；撤销/重做与快照逐席 0 差异；改编号后 6 席人员绑定未漂移；`resolveEditorShortcut` 正确解析 delete/undo/redo。 |
| 3. 保存与回滚 | **通过** | 28 席；并发编辑后旧保存回执 `markSaved(token1)` 返回 `false`；重复回执返回 `false`；过期 `editBase` 抛出 `CONFLICT`；撤销至已保存点清空 `dirty`；已发布快照隔离；保存重开逐席 0 差异。**0.39.0 独立副本回退**：原始 Plan（23 席）与 `0.41.0-rc.1` 写入 JSON 回读（23 席）均 0 差异。 |
| 4. 增量与全量 | **通过** | `createEditorProjection` 4 步变更（含撤销）与全量重建逐席 0 差异；`createVisualFeed` 跳号触发 `resync`、旧修订返回 `stale`、跨 scope 抛 `INVALID_ARGUMENT`、权威全量恢复成功；`createSceneSync` 在目标实现 `setSeatStates` 时，首次全量失败后差量抛 `CONFLICT`，重送全量可恢复。 |
| 5. 2D/3D 一致性 | **通过** | 28 席；`createSceneSync` 2D→3D→2D 往返保留标记（1）、座位状态（2）及 2D 覆盖层（1）；3D 目标无 `seatOverlays` 通道仍不丢失缓存数据。 |
| 6. 交互与资源 | **部分受限（待联合验收）** | H5 移动模拟（390×844，DPR 2）页面加载无 JS 错误、无控制台错误；点击「万人场 · 张伟(同名消歧)」因本地无后端服务返回 HTML fallback，应用正常展示错误提示且无崩溃。真实 20 次 2D/3D 切换、双指转单指、前后台与上下文恢复需在隔离服务及真机补测。 |

## 5. 性能回归与座号阈值验证

### 5.1 CPU 状态流与场景同步（Node 22，5 进程独立复测）
原始数据见 [visual-throughput-5proc.json](benchmarks/sdk-0.41.0-rc.1/visual-throughput-5proc.json)。

| 场景 | 0.40.0 中位数 (ms) | RC.1 中位数 (ms) | 变化 | 复测说明 |
| --- | ---: | ---: | ---: | --- |
| 10,000 / 1 / feed | 0.000142 | 0.000123 | -13.0% | 更快 |
| 10,000 / 1 / sync | 0.000459 | 0.000606 | +32.1% | 亚微秒（+147 ns），见 `SS-041-001` |
| 10,000 / 100 / feed | 0.009462 | 0.006992 | -26.1% | 更快 |
| 10,000 / 100 / sync | 0.016324 | 0.016687 | +2.2% | 正常 |
| 10,000 / 10,000 / feed | 1.160333 | 0.894666 | -22.9% | 更快 |
| 10,000 / 10,000 / sync | 2.371084 | 2.390292 | +0.8% | 正常 |
| 60,000 / 1 / feed | 0.000150 | 0.000096 | -35.8% | 更快 |
| 60,000 / 1 / sync | 0.000341 | 0.000428 | +25.6% | 亚微秒（+87 ns），见 `SS-041-001` |
| 60,000 / 100 / feed | 0.009448 | 0.007240 | -23.4% | 更快 |
| 60,000 / 100 / sync | 0.015338 | 0.015890 | +3.6% | 首测 +12.0% 超限，5 进程复测回落至 +3.6% |
| 60,000 / 60,000 / feed | 7.227791 | 5.636250 | -22.0% | 更快 |
| 60,000 / 60,000 / sync | 17.957542 | 16.654917 | -7.3% | 更快 |

### 5.2 座号阈值与像素核验（`viewer-transition.mjs`，桌面 Chrome 触控模拟，DPR 2）
- **2,000 席（冷/暖各 2 轮）**：`1.64×` 全部隐藏；`1.65×` 首帧出现中心数字（18.1–22.6 ms），完整恢复 101.4–118.8 ms，暖缓存 `writes: 0`；`1.70×` 首帧出现（18.0–18.4 ms），暖缓存 `writes: 0`。
- **10,000 席（冷/暖各 2 轮）**：`1.64×` 全部隐藏；`1.65×` 首帧出现中心数字（17.8–22.9 ms），完整恢复 100.6–117.7 ms，暖缓存 `writes: 0`；`1.70×` 首帧出现（17.8–18.7 ms），暖缓存 `writes: 0`。
- SDK 同版设备页桌面复核（`venue-engine/reviews/0.41-rc1-pixel.json`）：万席 1.65× 首次命中 8.6 vs 8.6 ms（0.0%），拖动/缩放 P95 17.6 vs 17.7 ms（+0.6%），中心数字 17.3 vs 17.5 ms（+1.2%），详情恢复 134.5 vs 134.6 ms（+0.1%），`status: pass`。

## 6. 问题清单与架构反馈

| 编号 | 优先级 | 影响范围 | 描述与复现 | 临时处理 / 建议归属 |
| --- | --- | --- | --- | --- |
| `SS-041-001` | P3 | 性能微基准（非阻断） | `visual-throughput.mjs` 5 进程独立复测中，单席 `sync`（10k/60k）耗时由 `0.459/0.341 µs` 增至 `0.606/0.428 µs`（+32.1%/+25.6%，绝对增量仅 87–147 ns）。百席及全量均无退化，60k 全量反而快 7.3%。 | 归属 SDK（0.42 优化评估）；疑因 RC.1 新增恢复保护/冻结包装开销，建议确认是否为预期安全成本，不阻断 0.41。 |
| `SS-041-002` | P3 | API 易用性 | `createSceneSync` 仅在目标实现 `setSeatStates` 时才会启用“首次全量失败后锁定差量并抛 `CONFLICT`”保护；仅实现 `patchSeatStates` 的目标不会锁定。易让接入方误判保护生效。 | 归属 SDK（0.42 文档/类型提示完善），在 JSDoc 与迁移文档中明示该前提。 |
| `SS-041-003` | P2 | 测试环境前提 | Smart Seating `admin-web` E2E（205 项）与 H5 演示入口依赖本地 Java/MySQL 后端接口，当前环境无运行中后端。 | 归属应用联合验收，需在隔离 MySQL 环境补跑。 |

## 7. 待联合验收的真机清单

本机无物理移动设备，以下项目明确标记 **待真机联合验收**（桌面模拟不计入通过）：
1. iPhone 13：Safari、微信内置浏览器、Chrome（万席 1.65× 五轮 + 1.64×/1.65×/1.70× 临界倍率 + 连续回落 + 多指转单指 + 前后台切换 + 上下文恢复）。
2. Android：Chrome、微信内置浏览器（同上）。
3. 导出设备页 JSON 后执行 `node scripts/compare-device.mjs base.json rc.json`。

## 8. 最终结论

- **0.41 RC.1 是否通过应用侧验收？** **条件通过**：桌面构建、单测、类型检查、`sdk:check`、`build:pixi`、`test:sites`、六条核心数据一致性链路（1–5 全通，6 受限无后端）、座号像素核验及 0.39.0 双向回退全部通过；待补隔离 MySQL E2E 与真机五浏览器联合验收。
- **SDK 旧 API 是否可以安全删除？** **Smart Seating 侧已清零（可删）**：`editorCommand`、`profiles.createSceneSync`、`geometry.Point`、`space.Point`、`bounds` 在本仓库均为 0 引用。须与 EasyEvents 侧证据汇总后在下一候选统一删除并加负向类型断言。
- **是否存在正式发布阻断项？** **代码与功能层无阻断项**；发布流程层仍缺 **真机五浏览器万席对照** 与 **隔离 MySQL 并发/E2E 回归**。
- **是否需要发布 RC.2？** **需要**（若 SDK 团队在双端确认清零后删除旧 API 并重新打包，则必须发布 RC.2 对最终删除旧入口的候选包复测；若暂不删旧入口且真机通过，可直接转正）。
- **哪些问题建议在 0.42 及后续版本优化？** 单席 `sync` 亚微秒开销评估（`SS-041-001`）、`createSceneSync` 目标能力契约文档化（`SS-041-002`）、以及双人座/设施图元/多焦点评分/批量视线分析等业务扩展能力。

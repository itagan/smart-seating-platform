# Smart Seating 接入 Venue Engine SDK 0.42.0-rc.2 报告

> 状态：**通过（桌面浏览器、自动化、真实 PixiJS/Three.js 25 次往返、隔离 MySQL 134 项均通过；真机五浏览器待联合验收）**
> 日期：2026-12-29
> 分支：`test/sdk-0.42.0-rc.2`（基于 `main` @ `4ea5796`）
> 正式对照：`0.41.0`（`.sdk-local/0.41.0/`）
> 候选版本：`0.42.0-rc.2`（SDK 提交 `a94470a78ce9ca027dcad76771dd72fa623300eb`）

## 1. 离线包校验与依赖树

### SHA-256 校验
| 包名 | 文件名 | 实际 SHA-256 | 与 `SHA256SUMS` / `manifest.json` 一致 |
| --- | --- | --- | --- |
| `@itagan/venue-engine` | `itagan-venue-engine-0.42.0-rc.2.tgz` | `c3dfadf968c9a055297511896730ad5d0bcd7a8b00ac8f344df3a165c3fb1f30` | ✅ |
| `@itagan/venue-seating` | `itagan-venue-seating-0.42.0-rc.2.tgz` | `dc313b9371637388dd9cfa314c39ec85fcaec78492af6be993f180d13fd667df` | ✅ |
| `@itagan/venue-three` | `itagan-venue-three-0.42.0-rc.2.tgz` | `a695844b60c54f887ee9faa0e3578fd73849f0fca1c362e9f29f297eabe08109` | ✅ |

### 安装方式与实际依赖树
两端使用原有包管理器 `npm install`（未使用 `--force` 或 `--legacy-peer-deps`，无本地源码别名或开发链接），`package.json` 精确指向 `file:../../../.sdk-local/0.42.0-rc.2/*.tgz`：

- `apps/admin-web`：`@itagan/venue-engine@0.42.0-rc.2`、`@itagan/venue-seating@0.42.0-rc.2`、`@itagan/venue-three@0.42.0-rc.2`、`pixi.js@8.22.0`、`three@0.186.1`（全部 `deduped`，解包为实体目录，非符号链接）。
- `apps/h5-web`：`@itagan/venue-engine@0.42.0-rc.2`、`@itagan/venue-three@0.42.0-rc.2`、`pixi.js@8.22.0`、`three@0.186.1`（全部 `deduped`，解包为实体目录，非符号链接）。

## 2. 自动化检查与构建矩阵

| 模块/端 | 命令 | 退出码 | 结果 |
| --- | --- | ---: | --- |
| `admin-web` | `npm run check` | 0 | ✅ 通过（`vue-tsc` + `tsc -p tsconfig.e2e.json`） |
| `admin-web` | `npm test` | 0 | ✅ 通过（61 个测试文件 / 323 个用例） |
| `admin-web` | `npm run build` | 0 | ✅ 通过（`dist/client`、`dist/server/index.js`、`dist/.openai/hosting.json`） |
| `admin-web` | `npm run test:sites` | 0 | ✅ 通过（4/4） |
| `admin-web` | `npm run build:pixi` | 0 | ✅ 通过（`VITE_VENUE_PIXI=1`） |
| `admin-web` | `npm run sdk:check` | 0 | ✅ 通过（47 席双向点选、EditLab、万席压测） |
| `h5-web` | `npm run check` | 0 | ✅ 通过（`vue-tsc --noEmit`） |
| `h5-web` | `npm test` | 0 | ✅ 通过（6 个测试文件 / 18 个用例） |
| `h5-web` | `npm run build` | 0 | ✅ 通过 |
| `h5-web` | `node tests/sdk-canvas.mjs` | 0 | ✅ 通过（390×844 真实 PixiJS 画布） |
| `h5-web` | `node tests/view-mode.mjs` | 0 | ✅ 通过（已修复 `SS-041-FINAL-002` Vant 选择器） |
| `services/api` | `bash scripts/verify-mysql.sh` | 0 | ✅ 通过（**134 项 / 0 失败 / 2 跳过**，已修复 `SS-041-FINAL-001`） |
| `admin-web` | `VENUE_LIVE_E2E=1` / `SEATING_RULE_LIVE_E2E=1` | - | ⏸️ 未执行（需常驻预置数据后端实例） |
| 真机五环境 | iPhone 13 Safari/微信/Chrome、Android Chrome/微信 | - | ⏸️ 按计划后续统一执行 |

## 3. P0 专项结论速览

| 编号 | 结论 | 证据文件 |
| --- | --- | --- |
| `BUG-002`（SDK 层） | ✅ **通过** | [bug002-results.json](benchmarks/sdk-0.42.0-rc.2/bug002-results.json) / [verify-bug002.mjs](benchmarks/sdk-0.42.0-rc.2/verify-bug002.mjs) |
| `BUG-002`（应用层） | ⚠️ **应用自身存在 40 处直调**（19 个文件） | 详见 [问题反馈](Venue-Engine-SDK-0.42.0-rc.2问题反馈.md) |
| `REQ-001` | ✅ **通过** | [row-labels-results.json](benchmarks/sdk-0.42.0-rc.2/row-labels-results.json) |
| `REQ-002` | ✅ **通过** | [row-labels-results.json](benchmarks/sdk-0.42.0-rc.2/row-labels-results.json) |
| `REQ-008` | ✅ **通过（72/72 反查零失误）** | [row-labels-results.json](benchmarks/sdk-0.42.0-rc.2/row-labels-results.json) |
| 真实 2D↔3D 往返 25 次 | ✅ **通过（0 泄漏 / 0 残留 canvas）** | [roundtrip-results.json](benchmarks/sdk-0.42.0-rc.2/roundtrip-results.json) |
| 视线与净距对照 | ✅ **逐射线一致且提速 36%–72%** | [perf-041-vs-rc2.json](benchmarks/sdk-0.42.0-rc.2/perf-041-vs-rc2.json) |
| 历史问题闭环 | ✅ `SS-041-FINAL-001` / `SS-041-FINAL-002` **已修复关闭** | 本文第 2 节 |

## 4. BUG-002 非 HTTPS 局域网实测摘要

在 Chromium 中访问 `http://192.168.0.101:5180/`（真实非安全上下文）：

- `isSecureContext`: `false`
- `crypto.randomUUID`: `undefined`（调用前后均保持 `undefined`，SDK **未修改**全局 `crypto`）
- `crypto.getRandomValues`: `function`
- 批量创建 500 个区块（含直排、圆桌、长桌、舞台）+ 400 次拆排：生成 **1,400 个唯一 UUID v4**（0 个格式错误）、**4,000 个唯一 `seatId`**，拆排后 **400/400** 席位 `seatId` 保持不变。
- `resetSeatIds()` 复制后新命名空间与原区块独立；无 `seatNamespace` 旧区块保持 `block.id + "/" + key` 回退。
- JSON 序列化与重载后 `seatId` 完全一致；`createSceneSession` 的编辑、撤销、重做与 `serializeScene`/`restoreScene` 正常。
- 双随机源均缺失时明确抛出 `Error("Secure random source unavailable")`。
- 安全上下文 `http://localhost:5180/` 下确认走原生 `crypto.randomUUID()`（2 次调用对应 `id` 与 `seatNamespace`）。

## 5. 发布建议

1. **是否需要 `0.42.0-rc.3`？** **否（仅就 SDK 而言）**。本轮未发现由 `0.42.0-rc.2` 引入的 SDK 阻断缺陷或确认的性能回归。
2. **是否建议发布 `0.42.0` 正式版？** **桌面/自动化/后端侧有条件通过**；正式发布前须按计划补齐 **五环境真机验收**（iPhone 13 Safari/微信/Chrome、Android Chrome/微信）。Smart Seating 自身在非 HTTPS 局域网部署前须封装统一 UUID 工具替换应用层 40 处 `crypto.randomUUID()` 直调。

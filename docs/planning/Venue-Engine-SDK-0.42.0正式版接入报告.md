# Smart Seating 升级 Venue Engine SDK 0.42.0 正式版接入报告

> 状态：**桌面浏览器、自动化、真实 VenueEditor BUG-003、应用层 UUID 修复（`SS-042-APP-001`）、真实 PixiJS/Three.js 25 次往返、隔离 MySQL 134 项均通过；真机五环境与 live E2E 独立后端待补测**
> 日期：2026-12-29
> 分支：`test/sdk-0.42.0-final`（基于 `main` @ `fbea5da`，继承 RC.2 提交 `a0ec98c`、`8ce7aef`、`c12fc17`）
> SDK 正式版本：`0.42.0`（Git 标签 `v0.42.0`，正式提交 `d32e46cf95adaab87c6895240dbc272b4fb43ebf`）
> 正式对照版本：`0.41.0`

## 1. 依赖升级与锁文件校验

两前端工程均已从 RC.2 离线 `.tgz` 精确切换至 npm 正式版 `0.42.0`（未使用 `--force` 或 `--legacy-peer-deps`，无本地源码别名或 Vite alias）：

- `apps/admin-web`（提交 `6453eea`）：
  - `@itagan/venue-engine@0.42.0`
  - `@itagan/venue-seating@0.42.0`
  - `@itagan/venue-three@0.42.0`
  - `pixi.js@8.22.0`（deduped）、`three@0.186.1`（deduped）
- `apps/h5-web`（提交 `6453eea`）：
  - `@itagan/venue-engine@0.42.0`
  - `@itagan/venue-three@0.42.0`
  - `pixi.js@8.22.0`（deduped）、`three@0.186.1`（deduped）

校验结果：
- `npm ci` 在两工程均以退出码 `0` 完成。
- `npm ls` 确认全部为正式版 `0.42.0`，peerDependencies 完整 deduped。
- `grep -nE "file:|0\.42\.0-rc|sdk-local"` 在两工程 `package.json` 与 `package-lock.json` 中均无匹配（**CLEAN**）。
- `apps/admin-web/vite.config.mjs`、`apps/h5-web/vite.config.mjs` 及 `apps/admin-web/sdk-validation/vite.config.mjs` 均无本地 SDK 源码 alias。

## 2. 应用层 P0 修复：`SS-042-APP-001`（提交 `c5bae5a`）

重新扫描当前源码确认共 **19 个文件、40 行、41 次** 直接调用 `crypto.randomUUID()`（其中 `useVenueDraft.ts` 实际为 19 次，RC.2 报告曾记 18 次）。

修复方案：
- 在现有共享目录新增 [apps/shared/uuid.ts](../../apps/shared/uuid.ts)，导出 `createUuid(cryptoSource?)`：
  1. 优先使用可用的原生 `crypto.randomUUID()`；
  2. 缺失时回退至 `crypto.getRandomValues(new Uint8Array(16))` 按 RFC 4122 生成 UUID v4；
  3. 两种 CSPRNG 均不可用时显式抛错，不使用 `Math.random()` 或时间戳；
  4. 不修改 `globalThis.crypto`，安全处理 SSR 环境（`typeof globalThis !== 'undefined'`）。
- 全部 19 个文件共 41 处调用均替换为 `createUuid()`，复扫结果：`apps/admin-web/src` 与 `apps/h5-web/src` **0 处直调**。
- 新增单测：[apps/admin-web/tests/uuid.test.ts](../../apps/admin-web/tests/uuid.test.ts)（5 项通过）与 [apps/h5-web/tests/uuid.test.ts](../../apps/h5-web/tests/uuid.test.ts)（3 项通过）。

## 3. 自动化检查与构建矩阵

| 模块/端 | 命令 | 退出码 | 结果 |
| --- | --- | ---: | --- |
| `admin-web` | `npm ci` + `npm ls` | 0 | ✅ 正式版 `0.42.0` deduped |
| `admin-web` | `npm run check` | 0 | ✅ `vue-tsc` + `tsconfig.e2e.json` 通过 |
| `admin-web` | `npm test` | 0 | ✅ **62 个测试文件 / 328 个用例 / 0 失败** |
| `admin-web` | `npm run build` | 0 | ✅ `dist/client`、`dist/server/index.js`、`dist/.openai/hosting.json` |
| `admin-web` | `npm run test:sites` | 0 | ✅ 通过 |
| `admin-web` | `npm run build:pixi` | 0 | ✅ `VITE_VENUE_PIXI=1` 构建通过 |
| `admin-web` | `npm run sdk:check` | 0 | ✅ 47 席双向点选、EditLab、万席压测通过（`loadMs: 357`, `ackMs: 125`, `p95Ms: 16.8`, `submitP95Ms: 0.4`, `rafFps: 55.3`） |
| `admin-web` | `npm run test:e2e` | 0 | ⏸️ **205 skipped**（全部受 `VENUE_LIVE_E2E=1` 或 `SEATING_RULE_LIVE_E2E=1` 门禁保护，需独立 Java/MySQL fixture） |
| `h5-web` | `npm ci` + `npm ls` | 0 | ✅ 正式版 `0.42.0` deduped |
| `h5-web` | `npm run check` | 0 | ✅ 通过 |
| `h5-web` | `npm test` | 0 | ✅ **7 个测试文件 / 21 个用例 / 0 失败** |
| `h5-web` | `npm run build` | 0 | ✅ 通过 |
| `h5-web` | `node tests/sdk-canvas.mjs` | 0 | ✅ 390×844 三种锚点、避让、点选、主题热更新通过 |
| `h5-web` | `node tests/view-mode.mjs` | 0 | ✅ Vant 选择器回归通过，3D 按需加载通过 |
| `services/api` | `bash scripts/verify-mysql.sh` | 0 | ✅ **134 项 / 0 失败 / 0 错误 / 2 跳过**（独立 Docker MySQL 8.4，`BUILD SUCCESS`） |
| 真机五环境 | iPhone 13 Safari/微信/Chrome、Android Chrome/微信 | - | ⏸️ 本机无真机，待联合验收补测 |

## 4. 关键专项结果速览

| 编号 | 责任归属 | 结果 | 证据 |
| --- | --- | --- | --- |
| `BUG-002`（SDK 层） | SDK `0.42.0` | ✅ 通过（非 HTTPS `http://192.168.0.101:5180/` 下 1,400 ID 唯一、400/400 拆排稳定、不改全局 `crypto`） | [verify-bug002.mjs](benchmarks/sdk-0.42.0-final/verify-bug002.mjs) |
| `SS-042-APP-001` | 应用层 | ✅ 已修复（19 文件 / 41 次直调 → `createUuid()`，0 处残留） | 提交 `c5bae5a` |
| `BUG-003` | SDK `0.42.0` | ✅ 通过（真实 `VenueEditor` 挂载，`false` 下基本与复杂全流程均为 **0 红色像素**） | [bug003-editor-results.json](benchmarks/sdk-0.42.0-final/bug003-editor-results.json) |
| `REQ-001` / `REQ-002` | SDK `0.42.0` | ✅ 通过（矢量 656→0 红/643 蓝；compact 暗色 619→0 红/704 蓝） | [row-labels-results.json](benchmarks/sdk-0.42.0-final/row-labels-results.json) |
| `REQ-008` | SDK `0.42.0` | ✅ 通过（原 72/72 + 扩充 120/120 = **192/192 命中**） | [row-labels-expanded-results.json](benchmarks/sdk-0.42.0-final/row-labels-expanded-results.json) |
| 真实 2D↔3D 往返 25 次 | SDK `0.42.0` | ✅ 通过（0 丢状态/标记/覆盖层，0 残留 canvas，Heap `9.54 MB → 9.54 MB`） | [roundtrip-results.json](benchmarks/sdk-0.42.0-final/roundtrip-results.json) |

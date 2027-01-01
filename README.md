# 智能会场排座平台（smart-seating-platform）

面向办会场景的会场搭建、规则编排、试排采纳、版本发布与现场查座平台。项目由 Vue 3 PC 管理端、Vant H5 现场查座端与 Java 17 / Spring Boot / MySQL 8.4 后端服务组成，复用通用空间 SDK `@itagan/venue-engine` 系列包实现 2D/3D 同源场景渲染与排座能力。

> 公开仓库：[itagan/smart-seating-platform](https://github.com/itagan/smart-seating-platform)（默认分支 `main`）

## 核心模块与技术栈

| 模块 | 路径 | 技术栈 | 职责 |
| --- | --- | --- | --- |
| PC 管理端 | [apps/admin-web](apps/admin-web/README.md) | Vue 3、TypeScript、Element Plus、PixiJS 8、Three.js、Vite | 活动管理、会场搭建、空间检查、排座规则编排、试排采纳与发布 |
| H5 移动端 | [apps/h5-web](apps/h5-web/README.md) | Vue 3、TypeScript、Vant 4、PixiJS 8、Three.js、Vite | 已发布版本只读查座、入口导览与授权成员的轻量现场调座 |
| 共享模块 | `apps/shared/` | TypeScript | 跨端共享的空间投影、会议设备配置、UUID 与静态演示 Mock 适配器 |
| 后端服务 | [services/api](services/api/README.md) | Java 17、Spring Boot 3.5.7、Flyway、MySQL 8.4 | 认证鉴权、活动/草稿/发布 API、命令幂等、审计、乐观并发与事务回滚 |
| 接口契约 | `contracts/` | OpenAPI 3.1、JSON Schema | v1/v2 场景文档、草稿命令、H5 查座接口及金样数据 |
| 底层空间 SDK | `@itagan/venue-*`（当前 `0.48.0`） | `@itagan/venue-engine`、`@itagan/venue-three`、`@itagan/venue-seating` | 2D/3D 场馆几何、渲染、空间检查与排座求解适配 |

## 目录结构

```text
smart-seating-platform/
├── apps/
│   ├── admin-web/        # PC 管理端（Vue 3 + Element Plus + PixiJS + Three.js）
│   ├── h5-web/           # H5 现场查座与轻量调座端（Vue 3 + Vant）
│   └── shared/           # 管理端与 H5 共享逻辑及静态演示 Mock
├── services/
│   └── api/              # Java 17 / Spring Boot / MySQL 8.4 后端服务与验证脚本
├── contracts/            # OpenAPI 契约、JSON Schema 与金样文件
├── docs/                 # 产品需求、迭代规划、技术架构、API 设计与验收台账
├── .agents/skills/       # 项目级协作技能（seating-iteration）
└── .github/workflows/    # 文档、管理端、后端 MySQL 集成与 Pages 部署 CI
```

## 入口与路由

| 端 | 路径 | 说明 |
| --- | --- | --- |
| PC 管理端 | `/` 或 `/venue` | 正式会场搭建工作台（默认 `http://127.0.0.1:5173`） |
| PC 管理端 | `/seating-rules` | 直达排座规则编排视图 |
| PC 管理端 | `/?service=1` | 早期单桌组 v1 API 验证入口 |
| H5 移动端 | `/` | 现场查座与轻量调座端（默认 `http://127.0.0.1:5174`，`/api` 代理至 `127.0.0.1:8080`） |

> 历史 PC 原型入口 `/prototype` 已从主路由退役移除。

## 本地快速开始

### 环境准备

- Node.js 22+（与 CI 一致）
- Java 17、Maven 3.9+
- Docker（用于启动本地 MySQL 8.4，端口默认 `127.0.0.1:33316`）

### 1. 启动后端服务（Java + MySQL）

```sh
cd services/api
set -a && source .env.example && set +a
docker compose up -d --wait
mvn package -DskipTests
java -jar target/scene-api-0.1.0-SNAPSHOT.jar --spring.profiles.active=local
```

服务默认监听 `http://127.0.0.1:8080`。`.env.example` 仅包含本地合成测试凭据（`local` profile），内置账号：`editor / editor-local`（可编辑）、`viewer / viewer-local`（只读）、`outsider`（无默认活动成员权限）。详见 [services/api/README.md](services/api/README.md)。

### 2. 启动 PC 管理端

```sh
cd apps/admin-web
npm ci
npm run dev -- --port 5173 --strictPort
```

如需连接其他后端实例，设置环境变量 `SEATING_API_TARGET` 指向目标地址。如需启用可选的 PixiJS 共享二维编辑器，使用 `npm run dev:pixi` 或 `npm run build:pixi`（详见 [apps/admin-web/README.md](apps/admin-web/README.md)）。

### 3. 启动 H5 移动端

```sh
cd apps/h5-web
npm ci
npm run dev
```

默认运行在 `http://127.0.0.1:5174`，并将 `/api` 代理至 `127.0.0.1:8080`。

## GitHub Pages 静态演示（无需后端）

仓库内置 [deploy-pages.yml](.github/workflows/deploy-pages.yml)，推送至 `main` 或手动触发即可部署免后端静态演示站点（管理端 `/` 与 H5 查座 `/h5/`）。静态构建通过 `VITE_DATA_SOURCE=mock` 注入会话级 Mock 适配器（[apps/shared/static-showcase-mock.ts](apps/shared/static-showcase-mock.ts)），在页面右上角展示「静态演示 · 无需后端」角标与双端互跳入口。

本地复现静态构建：

```sh
VITE_BASE=/smart-seating-platform/ npm --prefix apps/admin-web run build:pages
VITE_BASE=/smart-seating-platform/h5/ npm --prefix apps/h5-web run build:pages
```

> 静态演示模式在当前标签页会话（`sessionStorage`）内支持完整的会场增删改、撤销重做、席位调整与快照发布体验；关闭标签页自动恢复初始数据，也可通过角标「重置」手动还原。普通构建不会引入或激活该 Mock 模块，静态演示不等同于真实 Java/MySQL 后端能力或生产验收。

## 常用检查与 CI

| 变更范围 | 本地最小检查 | 对应 CI |
| --- | --- | --- |
| 文档、CSV 台账、项目指令或技能 | `python3 docs/scripts/check_docs.py`（修改工具时补跑 `python3 -m unittest discover -s docs/scripts/tests -v`） | [docs.yml](.github/workflows/docs.yml) |
| PC 管理端源码、依赖或构建配置 | 在 `apps/admin-web` 执行 `npm run check && npm test && npm run build && npm run test:sites` | [prototype.yml](.github/workflows/prototype.yml) |
| H5 移动端源码或配置 | 在 `apps/h5-web` 执行 `npm run check && npm test && npm run build`（真机矩阵：`npm run test:mobile`） | — |
| Java 服务、数据库迁移或契约 | `bash services/api/scripts/verify-mysql.sh`（自动启动一次性 MySQL 8.4 执行真实 HTTP 与事务集成测试） | [venue-api.yml](.github/workflows/venue-api.yml) |
| 静态演示站点 | 执行上方 `build:pages` 命令 | [deploy-pages.yml](.github/workflows/deploy-pages.yml) |

> 验收条目只编辑 `docs/product/需求与验收追踪表.csv`，修改后运行 `python3 docs/scripts/render_acceptance.py` 重新生成 Markdown，再执行 `python3 docs/scripts/check_docs.py`。CI 通过不替代浏览器交互、真实求解或现场验收。

## 核心约束与当前边界

- **同源事实与稳定 ID**：2D/3D 共享业务事实与命令；稳定 `personId / seatId / entityId` 不随编号、实例下标或渲染对象改变，布局几何与人员分配分离。
- **预览与提交分离**：预览不写入已确认状态；提交校验修订、锁定与引用，失败无半批数据；历史发布版本为不可变只读快照，不被草稿修改。
- **环境边界清晰**：当前后端为 `local` 开发切片（环境变量认证），企业身份、TLS 网关、生产运维与大规模真实场地性能门禁尚未完成；演示数据和合成测试不代表生产验收。

## 文档与契约入口

### 核心文档

- [文档总目录与维护规则](docs/README.md)
- [产品需求与交互规格](docs/product/产品与交互功能设计说明.md)
- [验收台账](docs/product/需求与验收追踪表.md)
- [产品迭代计划](docs/planning/产品需求与设计稿迭代计划.md)
- [技术迭代路线与性能门禁](docs/planning/技术迭代路线.md)
- [前后端技术架构](docs/architecture/前后端技术架构.md)
- [文档版本记录](docs/CHANGELOG.md)
- [根 CHANGELOG](CHANGELOG.md)

### 契约文件

- [v2 会场草稿 OpenAPI](contracts/venue-draft-api-v2.openapi.json) · [v2 场景 Schema](contracts/venue-scene-v2.schema.json) · [v2 金样](contracts/venue-scene-v2.golden.json)
- [v2 H5 查座与调座 OpenAPI](contracts/seating-h5-api-v2.openapi.json)
- [v1 单桌组切片 OpenAPI](contracts/scene-api.openapi.json) · [v1 命令 Schema](contracts/scene-command.schema.json) · [v1 场景 Schema](contracts/scene-document.schema.json)

## 工程协作与项目技能

- [根 AGENTS.md](AGENTS.md)：稳定业务约束、验证矩阵、记录和提交规则。
- [管理端规则](apps/admin-web/AGENTS.md)、[文档规则](docs/AGENTS.md)：补充各自目录的专项约束；修改子目录前应主动读取对应 `AGENTS.md`。
- [seating-iteration 项目技能](.agents/skills/seating-iteration/SKILL.md)：跨需求/设计/实现的迭代流程，可用 `$seating-iteration` 调用；简单修复无需套用完整流程。

建议交接提示词：`先读取根及相关目录的 AGENTS.md，使用 $seating-iteration 推进指定范围，核对实现、验收和版本记录后按本轮授权提交。`

配置依据：[OpenAI AGENTS.md 说明](https://learn.chatgpt.com/docs/agent-configuration/agents-md)、[项目技能目录说明](https://learn.chatgpt.com/docs/build-skills)。

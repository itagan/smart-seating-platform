# 智能会场排座平台

面向不同办会场景的会场搭建与排座平台。PC 默认首页进入 Vue 管理端，由 Java/MySQL 服务支持活动、会场、规则编排、试排采纳和版本发布。H5 提供现场查座。开发联调见 [服务说明](services/api/README.md)，独立求解与规模验收见 [技术路线](docs/planning/技术迭代路线.md)。

## 文档入口

- [文档总目录与维护规则](docs/README.md)
- [产品需求与验收](docs/product/产品与交互功能设计说明.md)
- [产品迭代计划](docs/planning/产品需求与设计稿迭代计划.md)
- [技术迭代路线与性能门禁](docs/planning/技术迭代路线.md)
- [前后端技术架构](docs/architecture/前后端技术架构.md)
- [文档版本记录](docs/CHANGELOG.md)

需求维护在 `docs/product/`，规划维护在 `docs/planning/`，架构维护在 `docs/architecture/`。不另建平行 `plan/` 目录，也不复制整份版本文档。

## 本地管理端

首页与 `/venue` 进入会场工作台，`/seating-rules` 直达规则，`/?service=1` 保留早期单桌组 API 验证入口；历史 PC 原型入口 `/prototype` 已退役移除。源码与运行方式见 [apps/admin-web](apps/admin-web/README.md)。依赖与生成产物不提交；首次 Git 提交保存现有可追溯基线，后续按任务提交变更。私有仓库：[itagan/smart-seating-platform](https://github.com/itagan/smart-seating-platform)，默认分支为 `main`。

## 文档检查

在项目根目录执行：

```sh
python3 docs/scripts/check_docs.py
```

## GitHub Pages 静态演示部署（无需后端）

参考 `easy-events` 方案，仓库内置 `.github/workflows/deploy-pages.yml`，推送至 `main` 或手动触发即可在 GitHub Pages 部署免后端静态演示站点（管理端 `/` 与 H5 查座 `/h5/`），默认使用内存 Mock 数据（`VITE_DATA_SOURCE=mock`）并显示醒目的「静态演示 · 无需后端」角标与互跳入口。

本地复现静态构建：

```sh
VITE_BASE=/smart-seating-platform/ npm --prefix apps/admin-web run build:pages
VITE_BASE=/smart-seating-platform/h5/ npm --prefix apps/h5-web run build:pages
```

> 静态演示模式支持在当前标签页会话内（`sessionStorage`）完整体验会场增删改、撤销重做、席位调整与发布快照，关闭标签页自动恢复初始数据，也可通过角标「重置」手动还原；不等同于真实 Java/MySQL 后端能力或生产验收。

验收条目只编辑 CSV，修改后用 `python3 docs/scripts/render_acceptance.py` 生成 Markdown，再执行检查。图稿和演示不能替代生产能力、真实性能或首场验收。


## 工程协作与项目技能

- [根 AGENTS.md](AGENTS.md)：稳定业务约束、验证矩阵、记录和提交规则；文件名使用复数 `AGENTS.md`。
- [管理端规则](apps/admin-web/AGENTS.md)、[文档规则](docs/AGENTS.md)：只补充各自目录的约束。根目录启动的对话修改子目录前应主动读取，不能假设所有子目录规则已自动加载。
- [seating-iteration 项目技能](.agents/skills/seating-iteration/SKILL.md)：跨需求/设计/实现的迭代流程，可用 `$seating-iteration` 调用；简单修复无需完整流程。技能不重复存放需求，也不赋予提交/部署权限。
- [文档 CI](.github/workflows/docs.yml)与[管理端 CI](.github/workflows/prototype.yml)：分别按路径触发，权限只读，无自动发布。CI 检查不能替代浏览器、真实求解或现场验收；本轮未配置分支保护，失败检查不会自动禁止直接推送。

在本仓库打开新对话即可使用工程指令；若当前会话未刷新技能列表，重新打开对话，或明确让它读取上述 SKILL.md。本次文件及格式检查不等于已实测每一种客户端的自动发现。

建议交接：`先读取根及相关目录的 AGENTS.md，使用 $seating-iteration 推进指定范围，核对实现、验收和版本记录后按本轮授权提交。`

配置依据：[OpenAI AGENTS.md 说明](https://learn.chatgpt.com/docs/agent-configuration/agents-md)、[项目技能目录说明](https://learn.chatgpt.com/docs/build-skills)。这些是协作指令，不能作为权限隔离或程序正确性的技术保证。

# 智能会场排座平台

面向高性能、自定义、可配置、智能化的会场与座位安排。当前交付为本地 Vue/PixiJS 原型和前后端实施规划；Three.js 双向编辑、Java/MySQL 后端及真实求解能力仍按阶段实施。

## 文档入口

- [文档总目录与维护规则](docs/README.md)
- [产品需求与验收](docs/product/产品与交互功能设计说明.md)
- [产品迭代计划](docs/planning/产品需求与设计稿迭代计划.md)
- [技术迭代路线与性能门禁](docs/planning/技术迭代路线.md)
- [前后端技术架构](docs/architecture/前后端技术架构.md)
- [文档版本记录](docs/CHANGELOG.md)

需求维护在 `docs/product/`，规划维护在 `docs/planning/`，架构维护在 `docs/architecture/`。不另建平行 `plan/` 目录，也不复制整份版本文档。

## 本地原型

源码与运行方式见 [apps/admin-web](apps/admin-web/README.md)。依赖与生成产物不提交；首次 Git 提交保存现有可追溯基线，后续按任务提交变更。私有仓库：[itagan/smart-seating-platform](https://github.com/itagan/smart-seating-platform)，默认分支为 `main`。

## 文档检查

在项目根目录执行：

```sh
python3 docs/scripts/render_acceptance.py --check
```

验收条目只编辑 CSV，修改后先去掉 `--check` 重新生成 Markdown，再执行检查。图稿和演示不能替代生产能力、真实性能或首场验收。

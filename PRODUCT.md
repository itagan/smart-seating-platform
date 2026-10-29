# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

用户已确认 Vue 3、TypeScript、Vite、PixiJS。本阶段为本地交互原型，不接真实后端、OR-Tools、AI 或生产发布。

## Users

后台会场设计人员、排座人员、活动负责人；现场工作人员和移动端参会者。

## Product Purpose

围绕高性能、智能化、自定义、配置化，完成会场模板、名单、规则、排座、版本和查座的闭环。成功标准是四条旅程可点击，预览不写入、冲突不覆盖、发布固定版本，所有演示边界明确。

## Operating Context

主样例为确定性虚构的 5,000 人和 5,500 席；导入用合法、错误、增量内置样例，求解结果与任务状态为显式演示。

## Capabilities and Constraints

五类桌型、显式锚点拓扑、硬软规则和优先层；模板与实例分离；来源固定版本；人席唯一、锁定和修订校验。无任意 CAD、节点流程引擎、实时多人协作或真实通知。浏览器本地状态可以重置，角色/凭据仅为演示，不是生产安全边界。

## Brand Commitments

中文浅色专业工具，沿用已选定设计稿。不能以演示数据声称生产性能、求解正确性或上线准备完成。

## Evidence on Hand

输入来自原主方案 V1.8 与 3D 补充，现已按主题合并；当前产品说明 V0.10，追踪 UX01—112。历史原型图和演示状态保留，R6 已实现共享几何命令与双视图原型子集，完整 3D 验收仍待实现。样例为虚构，首场真实场地、礼宾口径和运营预算尚待业务确认。

## Accessibility & Inclusion

关键操作提供文字和键盘入口，颜色不是唯一提示；移动查座不依赖画布。可达性标准尚未完成真实用户验证。

## Production Planning

2026-10-30 已补齐[需求评估](docs/analysis/产品需求评估与3D整合评审.md)、[前后端架构](docs/architecture/前后端技术架构.md)及[技术路线](docs/planning/技术迭代路线.md)。目标增加统一场景/命令驱动的 Three.js 3D 编辑；保持 Java Spring Boot、MySQL 和独立 Java Solver Worker。R6 本地原型已接入 Three.js 示意低模；真实后端及生产架构仍待实施。M0—M6 与既有 R0—R5 原型轮次分开管理。

文档唯一入口与维护规则见 [docs/README](docs/README.md)，历史变化见 [CHANGELOG](docs/CHANGELOG.md)。

未来沉浸式酒店会场方向见[产品规格第 37 节](docs/product/产品与交互功能设计说明.md)：房间环境、舞台/大屏/讲台、家具和通道统一编排；新增 UX107—112 均待实现，首场范围及还原程度尚待评审。

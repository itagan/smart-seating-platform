# 智能会场排座平台接入 `@itagan/venue-engine` 0.12 SDK 指南

本文档面向 `smart-seating-platform`（含 [apps/admin-web](../../apps/admin-web/package.json)、[apps/h5-web](../../apps/h5-web/package.json)），说明当前 **`venue-engine@a6b5b7b`**（`0.12.0-alpha.0` + `0.13-prep` 收口修复）三包本地接入方式、架构约定与验证命令。

关联文档：[SDK 渲染能力差距与边界清单](SDK渲染能力差距与边界清单.md) · [SDK 0.12 接入排查与迭代计划](SDK-0.12-接入排查与迭代计划.md)

## 1. 当前版本与包清单

本地打包目录：`/Users/agan/Desktop/events/.sdk-local/0.12.0-a6b5b7b/`（由 `/Users/agan/Desktop/events/venue-engine` @ `a6b5b7b` 构建并打包）。

| 包名 | 版本 | 应用侧依赖位置 | 主要职责 |
|---|---|---|---|
| `@itagan/venue-engine` | `0.12.0-alpha.0`（`a6b5b7b`） | `apps/admin-web`、`apps/h5-web` | `VenueDocument` v2、几何、2D Pixi Viewer（`./profiles` / `./viewer`）、对象编辑（`./objects`）、空间检查（`./scene` / `./space`）、避障寻路（`./routing`）、排座求解（`./seating`） |
| `@itagan/venue-three` | `0.12.0-alpha.0`（`a6b5b7b`） | `apps/admin-web` | 3D 渲染（`createThreeVenue`）、房间外壳（`createRoomShell`）、统一输入与拾取、标记投影、3D 编辑与变换手柄 |
| `@itagan/venue-seating` | `0.12.0-alpha.0`（`a6b5b7b`） | `apps/admin-web` | 轻量米制 `VenueEntity` 排座预设工厂 |

> 两端 Vite 配置（`apps/admin-web/vite.config.mjs`、`apps/h5-web/vite.config.mjs`）均直接从 `node_modules` 解析全部 13 个子路径（含 `./routing`、`./profiles`），无需手工维护子路径别名。

## 2. 本地重新打包与升级步骤

```sh
# 1. 在 venue-engine 仓库构建并打包 3 个公开包（勿改动其源码）
npm -C ../venue-engine run build
mkdir -p ../.sdk-local/0.12.0-a6b5b7b
npm -C ../venue-engine pack -w @itagan/venue-engine -w @itagan/venue-seating -w @itagan/venue-three --pack-destination ../.sdk-local/0.12.0-a6b5b7b

# 2. 更新双端依赖并安装
npm -C apps/admin-web install
npm -C apps/h5-web install
```

## 3. 架构约定与核心用法

### 3.1 直出 `VenueDocument` v2 与 `x-*` 自定义设备

- [meeting-sdk-bridge.ts](../../apps/admin-web/src/venue/meeting-sdk-bridge.ts) 与 [venue-sdk-viewer.ts](../../apps/h5-web/src/lib/venue-sdk-viewer.ts) 均**直接构造 `schemaVersion: 2`**，不再调用 `migrateVenueDocument`。
- 舞台保持 `kind: 'stage'`；其余会务设备使用 `x-*` 命名空间并结构化写入 `extension.fields`（如 `x-screen`、`x-podium`、`x-av-desk`、`x-camera`、`x-light`、`x-barrier`、`x-reception`）。
- 从 `@itagan/venue-engine/scene` 导入 `EntityKind` 类型（根入口未导出该类型）。
- 桌面形状 `tableShape` 统一使用英文枚举 `'circle'` / `'rect'`；背景房间与空间特征暂以 `kind: 'boundary'` + `spatial: { pickable: false }` 表示（待 SDK 0.13 原生渲染 `doc.room` / `doc.features`）。

### 3.2 H5 2D 查座与避障寻路

- `createCompactH5Viewer` 直接复用 `createSceneViewer(doc, { preset: 'meeting', renderHooks: { drawEntity: drawH5EquipmentEntity } })`；不再重复硬编码 `cacheBudget` 与 `onTexturePressure -> trimCaches()`。
- [venue-routing.ts](../../apps/h5-web/src/lib/venue-routing.ts) 基于 `@itagan/venue-engine/routing` 的 `findRoute` 计算「入口 → 目标座位」避障折线（自动剔除 `boundary` 伪实体与不占位实体）；物理无解时回退灰色虚线提示。
- [H5SdkCanvas2D.vue](../../apps/h5-web/src/components/H5SdkCanvas2D.vue) 是 H5 2D 唯一渲染实现（旧 `H5Canvas2D.vue` 与切换开关已删除）。

### 3.3 管理端 3D 与空间检查

- [SdkThreeEngine](../../apps/admin-web/src/venue/venue-sdk-three-engine.ts) 是管理端 3D 唯一渲染实现（旧 `VenueThreeEngine` 与切换开关已删除），宿主仅保留灯光主题、`syncScreens` 大屏动态标题贴图与业务机位编排。
- [meeting-sdk-space.ts](../../apps/admin-web/src/venue/meeting-sdk-space.ts) 封装 `checkMeetingClearance`（已覆盖 `a6b5b7b` 修复的 2D 零高度元素与 2D/3D 同层混排回归）、`checkMeetingSightlines` 与 `describeSdkError`（`VenueError` 错误码分类）。

### 3.4 `bindPointers` 行为变更说明

- `a6b5b7b` 中 `bindPointers` 点击拾取已改为在 `click` 事件提交（带 500ms / 24px 残留防护）。若新增单测或 E2E 通过合成事件模拟点击，需在 `pointerdown` + `pointerup` 后补发 `click`。

## 4. 验证命令

```sh
# 管理端全量验证
npm -C apps/admin-web run check
npm -C apps/admin-web test
npm -C apps/admin-web run build
npm -C apps/admin-web run build:pixi

# H5 端全量验证
npm -C apps/h5-web run check
npm -C apps/h5-web test
npm -C apps/h5-web run build
```

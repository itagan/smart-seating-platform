# 智能会场排座平台接入 `@itagan/venue-engine` 0.13 SDK 指南

本文档面向 `smart-seating-platform`（含 [apps/admin-web](../../apps/admin-web/package.json)、[apps/h5-web](../../apps/h5-web/package.json)），说明当前 **`venue-engine@f67d33e`**（含 `0.13` 全部特性与最新 `marquee` / `theme` 深度合并修复）三包本地接入方式、架构约定与验证命令。

关联文档：[SDK 渲染能力差距与边界清单](SDK渲染能力差距与边界清单.md) · [SDK 0.13 接入与收敛计划](SDK-0.13-接入与收敛计划.md)

## 1. 当前版本与包清单

本地打包目录：`/Users/agan/Desktop/events/.sdk-local/0.13.0-f67d33e/`（由 `/Users/agan/Desktop/events/venue-engine` @ `f67d33e` 通过 `npm run pack:all` 强制全量构建并打包；注意三包内部 `package.json` 版本号暂仍为 `0.12.0-alpha.0`）。

| 包名 | 包内版本号 | 提交基线 | 应用侧依赖位置 | 主要职责 |
|---|---|---|---|---|
| `@itagan/venue-engine` | `0.12.0-alpha.0` | `f67d33e` | `apps/admin-web`、`apps/h5-web` | `VenueDocument` v2、原生 `room`/`features` 图层、2D Pixi Viewer（`./profiles` / `./viewer`）、对象编辑（`./objects`，含 `drawEntity`）、空间检查（`./scene` / `./space`）、避障寻路与 `extractRoutingLayout`（`./routing`） |
| `@itagan/venue-three` | `0.12.0-alpha.0` | `f67d33e` | `apps/admin-web` | 3D 渲染（`createThreeVenue`）、`resolveEntityAssetKey` 4 级 `assets` 注入槽、房间外壳（`createRoomShell`）、统一输入与拾取、标记投影、3D 编辑与变换手柄 |
| `@itagan/venue-seating` | `0.12.0-alpha.0` | `f67d33e` | `apps/admin-web` | 轻量米制 `VenueEntity` 排座预设工厂 |

> 两端 Vite 配置均直接从 `node_modules` 解析全部子路径，无需手工维护子路径别名。

## 2. 本地重新打包与升级步骤

```sh
# 1. 在 venue-engine 仓库一键构建并打包 3 个公开包（输出 commit / shasum）
npm -C ../venue-engine run pack:all -- --out ../.sdk-local/0.13.0-f67d33e

# 2. 更新双端依赖并安装
npm -C apps/admin-web install
npm -C apps/h5-web install
```

## 3. 架构约定与核心用法

### 3.1 直出 `VenueDocument` v2、原生 `doc.room` / `doc.features` 与根入口类型

- [meeting-sdk-bridge.ts](../../apps/admin-web/src/venue/meeting-sdk-bridge.ts)、[venue-sdk-viewer.ts](../../apps/h5-web/src/lib/venue-sdk-viewer.ts) 与 [meeting-sdk-document.ts](../../apps/admin-web/sdk-validation/src/meeting-sdk-document.ts) 均**直接构造 `schemaVersion: 2`**，并将房间外框与空间要素原生写入 `doc.room` 与 `doc.features`（角色映射：`ZONE -> zone`、`ENTRANCE -> entrance`、`EMERGENCY_EXIT -> exit`、`CHANNEL -> corridor`、`COLUMN / NO_PLACEMENT -> obstacle`）。
- 已**彻底停止**往 `doc.entities` 插入 `kind: 'boundary'` 伪实体，并删除了 `meeting-sdk-space.ts`、`H5SdkCanvas2D.vue`、`venue-routing.ts` 等处全部 `kind !== 'boundary'` 反向过滤胶水。
- `EntityKind`、`BuiltinEntityKind`、`CustomEntityKind`、`SeatVisualState`、`VenueDocument`、`VenueEntity`、`VenueSpatialFeature` 均已统一从根入口 `@itagan/venue-engine` 导入。
- 舞台保持 `kind: 'stage'`；其余会务设备使用 `x-*` 命名空间并结构化写入 `extension.fields`（如 `x-screen`、`x-podium`、`x-av-desk`、`x-camera`、`x-light`、`x-barrier`、`x-reception`）。

### 3.2 H5 2D 查座与避障寻路

- `createCompactH5Viewer` 复用 `createSceneViewer(doc, { preset: 'meeting', renderHooks: { drawEntity: drawH5EquipmentEntity } })`。
- [H5SdkCanvas2D.vue](../../apps/h5-web/src/components/H5SdkCanvas2D.vue) 在 `appearance()` 中利用 `f67d33e` 的主题深度合并能力按浅/深色主题配置 `theme.room` 与 `theme.features`。
- [venue-routing.ts](../../apps/h5-web/src/lib/venue-routing.ts) 已删除 `toRoutableDocument`，直接将 `doc` 传入 `findRoute`，并导出 `getFloorRoutingLayout`（封装 `@itagan/venue-engine/routing` 的 `extractRoutingLayout`）供缓存/自定义寻路使用。

### 3.3 管理端 2D 编辑（`mountObjectEditor`）

- [production-pixi.ts](../../apps/admin-web/sdk-validation/src/production-pixi.ts) 已启用 `showRoom: true`、`showFeatures: true`、`theme: { room, features }` 与同构 `renderHooks.drawEntity`（绘制 `x-*` 自定义设备）。
- `VenueRoomCanvas.vue` 目前仍服务于 `ProductionVenue.vue`（预览层与槽位 UI）、`SeatingCanvas2D.vue`（排座 2D）及 `VenueReviewScene.vue`（只读审阅），暂不强删；收敛路径见差距清单。

### 3.4 管理端 3D（`@itagan/venue-three`）

- [meeting-sdk-three.ts](../../apps/admin-web/src/venue/meeting-sdk-three.ts) 导出 `resolveEntityAssetKey` 与 `createMeetingEquipmentAssets()`，在 [SdkThreeEngine](../../apps/admin-web/src/venue/venue-sdk-three-engine.ts) 中按 `entity.kind` 自动匹配 `x-*` 自定义单位模型槽，同时保留宿主独有的大屏动态标题 `CanvasTexture` 与三套灯光主题。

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

# 现场查座与轻量调座端（`apps/h5-web`）

面向移动设备与平板端的轻量查座、分区占用查看及现场微调前端工程，消费 `contracts/seating-h5-api-v2.openapi.json` 并复用 `services/api` 的同一活动、身份、稳定 `entityId / seatId / personId` 与乐观修订契约。

## 定位与边界

- **发布态只读查看**：读取已发布的不可变版本快照并执行 `staff-seat-lookup` 查座定位与入口导览，不回退读取可变草稿。
- **方案态轻量调座**：仅持有活动编辑权限的成员可发起空座指派、原子换座、移出席位、锁座与标记不可用，并可将方案发布为新的不可变查座版本；不修改桌椅几何布局与物理边界。

## 本地命令

```bash
npm install
npm run dev      # http://127.0.0.1:5174（/api 代理至 127.0.0.1:8080）
npm run check    # vue-tsc 严格类型检查
npm test         # Vitest 单元测试
npm run build    # 生产打包至 dist/
npm run test:mobile   # Android Chrome (Pixel 7) 与 iOS WebKit (iPhone 15 / SE) 设备矩阵验证（需先 build 并复用 admin-web Playwright）
```

> 运行 `test:mobile` 前如未安装 WebKit，可在 `apps/admin-web` 执行 `npx playwright install webkit`；可用 `E2E_PROFILES=ios-iphone-15` 筛选单个配置。截图输出在本地 `test-results/`（不入库）。

# 会场服务开发切片

Java 17、Maven 3.9+、MySQL 8.4、Spring Boot 3.5.7；仅绑定 localhost。服务端权限来自认证身份和 MySQL `event_member`，前端不能选择角色授权。当前身份提供者仅 local profile 的环境变量账户，默认 profile 无用户、无合成数据；企业身份、账户生命周期、TLS 网关与生产运维尚未接入，不是可直接上线的完整服务。

## 启动

在本目录执行（需先安装 Java/Maven/Docker）：

```sh
set -a
source .env.example
set +a
docker compose up -d --wait
mvn package -DskipTests
java -jar target/scene-api-0.1.0-SNAPSHOT.jar --spring.profiles.active=local
```

`.env.example` 只有公开的本地合成测试密码。可复制为被忽略的 `.env` 并自行设置；不使用真实凭据。当前交付验证实例使用独立容器 `seating-slice-mysql` 占用 33316，运行 compose 前应选择另一端口及 DB_URL 或停止该实例，不能同时占用端口。服务监听 8080。

另一个终端进入 `apps/admin-web` 执行 `npm ci`、`npm run dev -- --port 5173`。打开 `http://127.0.0.1:5173/?service=1`，以 editor / editor-local 登录；viewer / viewer-local 可以读取但提交返回 403；outsider 已认证但无活动成员权限。修改本地环境密码后对应使用新值。刷新重新输入密码读取 MySQL，不在浏览器存储凭据或场景。

同一预览的 `/venue` 是 v2 空房草稿入口，使用相同本地合成身份，可在有权限的活动内保存和重开。生产构建验证先运行 `npm run build`，再运行 `npm run preview`；服务端口改变时为开发或预览进程设置 `SEATING_API_TARGET`。浏览器集成旅程会写入草稿，只可用一次性本地数据库：`VENUE_LIVE_E2E=1 npm run test:e2e -- e2e/production-venue.spec.ts`。其余场景不会隐式运行此写入旅程。

Vite 开发和本地构建预览均可用 `SEATING_API_TARGET` 代理同源 `/api`；Sites 构建只验证原型包装，Sites Worker 没有托管 Java 或转发此服务，发布包不能被当成后端集成环境。

## 首场授权

V22 默认没有授权记录。拥有活动成员关系（包括只读）的账号继续走原有活动入口。独立首场资格由服务端按已认证账号检查。当前没有管理员授权界面。

在独立本地联调库复现时，使用没有任何活动的合成账号。授权前先以 `SEATING_FIRST_EVENT_E2E=denied` 运行管理端 `npm run test:e2e -- e2e/first-event.spec.ts`，确认无权限和读取失败的恢复。随后由数据库管理员在同一隔离库执行下列语句，改用 `SEATING_FIRST_EVENT_E2E=granted` 运行同一用例。浏览器预览使用最新管理端构建和指向该服务的 `SEATING_API_TARGET`。

```sql
INSERT INTO seating_first_event_grant(actor) VALUES ('outsider');
```

示例仅用于这一独立合成测试，常规回归库保持默认无授权。预览不消费资格，确认后该账号成为新活动的可编辑成员。授权行同时保存首次成功的命令回执，不要删除已使用的记录。未使用的资格可由管理员按账号及 `event_id IS NULL` 条件撤回。首场接口不提供账号注册、角色变更或跨账号授权。

## 数据库验证

从仓库根目录执行 `bash services/api/scripts/verify-mysql.sh`。该入口为本机与 CI 启动一次性 MySQL 8.4，随机分配 loopback 端口，创建专用 `seating_test`，运行真实 HTTP 集成测试，退出仅清理本次容器。已运行的开发数据库不参与。Maven 不在 PATH 时可设置 `MAVEN_BIN` 为已安装 Maven 的绝对路径。以下是需要手动诊断数据库时的等价方式。

先在隔离 MySQL 创建 `seating_test`（如 `docker compose exec mysql mysql -uroot -p` 后执行 `CREATE DATABASE seating_test;`），然后在本目录执行：

```sh
DB_URL=jdbc:mysql://127.0.0.1:33316/seating_test mvn verify
```

继承启动步骤的 DB_PASSWORD 和三个 LOCAL_*_PASSWORD；集成用例当前使用 `.env.example` 的公开测试密码。测试通过真实 HTTP/认证/MySQL，清理测试库表并创建/删除一个失败注入 trigger，禁止指向业务库。测试强制 URL 以 `/seating_test` 结尾；不使用 H2/mock 来证明事务。7 项集成用例涵盖串行/并发重放、同键异载荷、旧修订竞争、权限/活动隔离、锁定/未标定/边界、身份/分配保持、新命令撤销、固定快照不变、事务末尾失败后完整回滚。新增 migration 由 Flyway 执行，不在启动时重置已有草稿。

本轮验证工具：macOS arm64、Java 17、Maven 3.9.9、Colima Docker（2 CPU / 约 1.9 GiB VM）、MySQL 8.4.11；实际版本可用 `SELECT VERSION()` 查询。Flyway 随 Boot 管理的版本对 MySQL 8.4 给出“最新已测试 8.1”警告；本地迁移/事务测试通过，生产兼容性矩阵仍待专项验证。

## 会场编辑性能对照

从仓库根目录运行以下命令。测试写入隔离 MySQL，由验证脚本清理本次容器。

```sh
VENUE_HISTORY_BENCHMARK=1 \
  MAVEN_ARGS='-Dtest=VenueHistoryIntegrationTest#benchmarkVenueEditingAndHistory' \
  bash services/api/scripts/verify-mysql.sh
```

20 件和 2,000 件无席物品分别记录草稿读取、全选移动预览与提交，以及 1/16/32 步撤销和重做。每项预热 3 次、采样 12 次。控制台的 `VENUE_BENCH` 行报告串行 HTTP 端到端耗时，含客户端 JSON 处理。p95 采用最近秩法，在 12 个样本中对应最慢一次。测试草稿显式保存空模板绑定，覆盖可复用快照。对照时使用同一机器、测试方法和数据规模，并分别启动一次性数据库。本地 Docker 虚拟机内存有限时，串行运行基准和验证，避免与需要保留状态的容器共享内存预算。

同一套隔离环境也可运行单件位姿和全选移动的三轮基准。测试在一次性 MySQL 中开启语句历史采集，请使用已开启 Performance Schema 的实例配置。

```sh
VENUE_POSE_BENCHMARK=1 \
  MAVEN_ARGS='-Dtest=VenueHistoryIntegrationTest#benchmarkPoseWrite' \
  bash services/api/scripts/verify-mysql.sh
```

`VENUE_POSE` 行记录 HTTP p50、p95，以及 MySQL 更新和事务提交的 p50，单位为毫秒。采集语句历史的查询在计时请求外执行。

## 丢响应复现

运行 `python3 services/api/scripts/loss-proxy.py`（仓库根目录），前端以 `SEATING_API_TARGET=http://127.0.0.1:8081 npm run dev -- --port 5173` 启动。代理仅丢弃第一次成功 POST 的响应，MySQL 事务照常提交。页面显示“响应未知”并锁定新提交→查回命令结果→恢复确认状态；重放上次请求不会增加修订。代理是本地故障注入工具，不能部署为业务代理。

## 契约与范围

[v2 草稿 OpenAPI](../../contracts/venue-draft-api-v2.openapi.json) 覆盖活动列表、草稿列表/详情、建房、空房尺寸调整、固定版本物品预设、单件放置和编辑、删除、撤销/重做及命令结果查回；场景文档遵循 [v2 Schema](../../contracts/venue-scene-v2.schema.json)。没有全量文档写入、旧草稿原地转换或实测标定入口。

OpenAPI 2.12.0补历史检查点分页与`RestoreDraftHistory`：只读列表必须绑定确认修订，分页标记按字符串透传；多级回退逐条校验不可变审计、锁定及连续位置，整个事务一次写入并推进一个新修订。旧相邻撤销/重做协议不变；初始建房不纳入撤销栈，旧分支审计和幂等回执不因截断重做指针被删除。与原型会话逐步提交的区别及恢复契约见[数据与接口设计](../../docs/api/数据与接口设计.md)。

旧单桌组切片的路由、命令和合成数据在 [v1 OpenAPI](../../contracts/scene-api.openapi.json)、[命令 Schema](../../contracts/scene-command.schema.json)、[场景 Schema](../../contracts/scene-document.schema.json)、[金样](../../contracts/scene-golden.json)。Java 对支持的命令字段/数值/权限/修订/引用做权威校验；这些 JSON Schema 是契约，不意味着已经开放任意场景导入。以下几何与撤销示例仅适用于 v1。

本轮命令 `TransformTableGroup` 合并一次位置与朝向修改，单位米/弧度、右手 Y 向上，正角将 +X 转向 -Z。原点名为合成房间 floor corner（fixture 保留 southwest 标签作为固定样例来源，不代表真实测绘方位）；固定范围 18×12.5，radius 1.2 为桌组占地代理。仅检查此房间边界，碰撞/通道/消防未检查。局部锚点不写成世界坐标；视图投影 100px/m，旧渲染角度与 Y 轴角度相反，适配层转换。桌体/高度仍为既有示意低模，不作比例验收。旧 R6 始终未标定，没有静默迁移。

草稿行 `FOR UPDATE` 后对幂等表锁定读取，避免 MySQL REPEATABLE READ 的旧快照漏掉等待期间已提交的结果。摘要包含认证 actor 与规范化后的类型化命令；同键不同请求返回 409。命令 ID 也唯一；已接纳结果与文档/审计/Outbox 同事务保留，不自动过期清理。查回仍验证活动读权限。事务内无网络外调。死锁/暂不可用返回 503，客户端先查回、使用原命令重试，不自动覆盖。Outbox 仅落库，尚无投递器或消费者。

撤销预览上次成功命令前的位置，确认产生新 commandId、按当前修订校验。历史示例快照位于独立只读表，无修改路由；尚未实现正式发布系统。租约/fencing/接管、完整五桌型金样、旧数据标定迁移工具、完整配置/模板/资产治理、规则求解和万人性能均未交付，M0/M1 未通过整体门禁。进程重启保留数据库；移除数据库卷是破坏性重置，日常恢复不需要删除卷。

# R-Design 画板与版本评审接入

Bridge 持有项目、运行实例和冻结快照。团队服务持有项目成员、版本、评审、回执和操作记录。浏览器和独立程序使用同一套 HTTP 入口。在 Bridge 工作台保存快照后，选择「导出评审画板」，再在团队项目的「上传设计版本」选择得到的 `board.rdesign-review.json`。外部程序可以读取同一画板并发布到显式选择的团队项目。

## Bridge v2

`GET /api/interop/v2/projects/{projectId}/review-boards/{boardId}` 读取一张已保存的冻结快照。项目和画板 ID 可从既有 `GET /api/projects` 和当前工程 `GET /api/state` 取得，或从工作台导出的 JSON 读取。响应含 `format: "rdesign.review-board"`、`schemaVersion: 1`、`project` 和 `board`。画板包含 ID、捕获时间、源码版本、尺寸、PNG data URL、用于评审的图层坐标及默认标题和说明。两份 OpenAPI 均有完整字段定义。 [Bridge v2 OpenAPI](contracts/bridge-interop-v2.openapi.json)

请求沿用 Bridge 的 `Authorization: Bearer …`。本机令牌由已有回环授权流程签发，其他消费者用桌面批准的项目配对令牌。未授权返回 `401 AUTH_REQUIRED`，请求其他项目返回 `403 PROJECT_SCOPE`，所选工程找不到已保存的画板返回 `404 REVIEW_BOARD_NOT_FOUND`。读取指定项目的持久化文档，不会切换活跃项目或启动它的预览。响应只含评审画板投影，浏览器临时草稿和可编辑结构化画板由各自的原入口管理。

## Team v1

下列路径相对于同源 Team 服务的 `${BASE_PATH}/api/team/v1`。新旧项目接口共用处理器和原有 SQLite 回执。 [Team v1 OpenAPI](contracts/team-v1.openapi.yaml)

| 请求 | 用户权限与结果 |
| --- | --- |
| `GET /projects` | 列出本人参与的项目。 |
| `POST /projects` | 登录后创建项目并成为负责人。 |
| `GET /projects/{projectId}` | 成员读取项目详情、历史版本、评论与活动，用于工作台。 |
| `GET /projects/{projectId}/versions/{versionId}` | 成员读取选定版本与项目身份，响应 `{ project, version }`，包含原图、图层、评审状态和 `version.contentHash`。 |
| `POST /projects/{projectId}/versions` | 负责人或设计师发布不可改写的画板版本。 |
| `POST /projects/{projectId}/versions/{versionId}/submit` | 负责人或设计师提交最新草稿，带 `operationId` 和 `expectedHash`。 |
| `POST /projects/{projectId}/versions/{versionId}/decision` | 具备权限的独立审批人评审最新的已提交版本，带 `operationId`、`expectedHash` 和 `decision`。选择 `changes_requested` 时附 `note`。 |

Team 使用已登录的项目会话。隔离本地密码模式可以经既有 `POST /api/team/auth/login` 获取 `rd_team_session` Cookie。R-Auth 部署使用其已授权的同源项目会话。成员和管理员权限由团队服务逐次判定。未登录或会话过期返回 `401 UNAUTHENTICATED`，没有对应项目角色返回 `403 FORBIDDEN`，创建者和提交人自行批准返回 `403 SELF_REVIEW_FORBIDDEN`，版本不在请求项目内返回 `404 NOT_FOUND`。错误的有效格式哈希、非最新版本和已变化的评审状态分别以 `409 HASH_CONFLICT`、`409 STALE_VERSION` 和 `409 STATE_CONFLICT` 返回。

写请求应为 JSON。重试时保存并原样重发 `operationId` 与请求内容，角色仍会重新校验。旧路径与 `/v1` 路径命中同一收据，内容改变则返回 `409 OPERATION_COLLISION`。以 Team 返回的 `contentHash` 作为 `expectedHash`。该哈希绑定目标团队项目与校验后的版本内容，审批只改变状态及决定记录。Bridge 项目 ID 与 Team 项目 ID 独立分配，默认说明会保留 Bridge 项目、画板和源码版本的引用。

## 独立消费者

示例使用 Node.js 22+ 的内置 HTTP 客户端。`RDESIGN_BRIDGE_URL` 指向授权的 Bridge，`RDESIGN_BRIDGE_TOKEN` 是产品签发的令牌。`RDESIGN_TEAM_URL` 指向 Team 根地址，包含配置的子路径。为测试账户设置 `RDESIGN_TEAM_EMAIL` 与 `RDESIGN_TEAM_PASSWORD`，或提供该实例已有的 `RDESIGN_TEAM_COOKIE` 请求头值。

```sh
node examples/review-consumer.mjs board "$BRIDGE_PROJECT_ID" "$BOARD_ID"
node examples/review-consumer.mjs read "$TEAM_PROJECT_ID" "$VERSION_ID"
node examples/review-consumer.mjs publish "$BRIDGE_PROJECT_ID" "$BOARD_ID" "$TEAM_PROJECT_ID" "$OPERATION_ID"
```

`board` 和 `read` 输出项目、画板或版本身份及 PNG SHA-256。`read` 同时输出版本内容哈希和状态。`publish` 把所选 Bridge 画板发布到所选团队项目并返回版本身份，网络失败时可用相同操作 ID 重试。以下是已有审批成员发送同一版本决定的请求，`RDESIGN_TEAM_COOKIE` 使用该成员自己的会话。

```sh
curl --fail-with-body --request POST \
  --header "Cookie: $RDESIGN_TEAM_COOKIE" \
  --header 'Content-Type: application/json' \
  --data "{\"operationId\":\"$DECISION_OPERATION_ID\",\"expectedHash\":\"$CONTENT_HASH\",\"decision\":\"approved\"}" \
  "$RDESIGN_TEAM_URL/api/team/v1/projects/$TEAM_PROJECT_ID/versions/$VERSION_ID/decision"
```

拒绝或网络失败时示例返回非零退出码。外部读取可重复进行，读取历史版本不会改变当前版本。

## 便携评审界面

`npm run build:review` 生成 `dist/review-web`。部署时让团队服务的 `RDESIGN_TEAM_STATIC_DIR` 指向该目录，再打开 `/team`。若 Team 的 `RDESIGN_TEAM_BASE_PATH` 为 `/design`，构建时设置 `RDESIGN_WEB_BASE_PATH=/design/`，访问 `/design/team`。界面使用同一个团队工作台组件、画布和账号流程，依赖浏览器与同源 Team HTTP。画板发布入团队项目后，评审可仅由团队服务提供。 [便携工程入口](../apps/review-web/src/main.tsx)

## 本地复验与 R-SDK 接入点

```sh
RDESIGN_WEB_BASE_PATH=/design/ npm run build
RDESIGN_WEB_BASE_PATH=/design/ npm run build:review
npx playwright test tests/e2e/review-consumer.spec.ts
```

测试用隔离 Bridge、真实 Chrome、临时 Team SQLite 和项目成员。关闭正式工作台后由单独 Node 进程读取、发布，校验越权、审批哈希与回执，再打开原工作台和便携版对照。现有 R-SDK `r-design` 控制登记包含 Bridge 画布坐标接口。R-SDK 接入新增 Bridge 调用时可以登记本仓 `docs/contracts/bridge-interop-v2.openapi.json`，其中保留既有坐标操作名。Team 评审应作为独立的 Cookie 会话产品契约登记，使用 `docs/contracts/team-v1.openapi.yaml`。 [本地真实流程测试](../tests/e2e/review-consumer.spec.ts)

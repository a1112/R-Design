# R-Design 本地审计（2026-12-02）

审计基线是本机 `main` 的 `f86a2ec`，与本地缓存的 `origin/main` 同一提交。开始时已有一项工作树改动，为 12 月 1 日的 R-ShareMouse 验收记录，本轮保留该改动。目录内共 5 个应用、14 个共享包、9 个真实仓库适配目录，以及 `react-monitor` 样板、Codex 插件和腾讯云部署脚本。Git 索引中没有子模块。跨仓仅检查本地源码提交和现成记录，本轮的写入限于 R-Design 和临时验证目录。 [前序验收记录](specs/acceptance-matrix.md#L84) · [主入口](../README.md)

## 本轮修复与复测

| 问题 | 复现、处理与复测 | 剩余验证 |
| --- | --- | --- |
| 控件移到另一文件后回退可能覆盖旧文件 | 合成工程把已接受的同一控件移到新 `.tsx`，原文件改为其他内容。修前回退错误成功。现在要求映射仍在原补丁文件，返回 `REVERT_CONFLICT`，两份文件内容都保留。定向回归通过。 | 工作台浏览器入口仍需随真实项目复验。 [回退实现](../packages/change-engine/src/index.ts#L80) · [文件事务回归](../tests/protocol/source-transaction.test.ts) |
| 原文件无后续编辑时，文字回退仍改写 JSX | 修前文字恢复但文件字节和 `codeRevision` 改变。原文件仍等于已接受补丁时，现恢复原文件字节。有后续同文件编辑时继续检查属性冲突，只回退目标属性。定向验证了原始字节、原工程版本、独立追加保留、同一属性改动拒绝。 | 有其他文件改动时工程总哈希会反映这些改动。带后续编辑的语义回退，以及真实仓库上的适用范围，仍需用浏览器场景验收。 [文件事务回归](../tests/protocol/source-transaction.test.ts) · [条件场景说明](conditional-target-verification.md) |
| 项目内 `.rdesign` 数据目录导致候选准备失败 | 项目源码下使用 `.rdesign` 时，原先 `fs.cp` 报 `EINVAL`，因为目标位于源根下。候选复制现在跳过数据目录，能够准备候选和接受变更，候选内没有复制 `project.json`。定向回归通过。 | 次轮可用受控浏览器对关联工程跑准备到回退。数据目录应位于源码清单之外。 [复制实现](../packages/change-engine/src/index.ts#L17) · [嵌套目录回归](../tests/protocol/source-transaction.test.ts) |
| 文档和工程目录对部分合法操作 ID 误报或漏写收据 | 测试使用协议允许且与对象内置名称相同的 ID。修前文档返回冲突，工程目录重启后丢失原收据。现在按对象自身键保存和读取，文档与目录都能在加载后重放原结果。已有并发、失败收据和写盘失败栅栏用例一并通过。 | 同步恢复的用户入口可与 Bridge 重启一起复验。 [文档回归](../tests/protocol/document-store.test.ts) · [目录回归](../tests/protocol/project-workspace.test.ts) |
| 团队导入长文件候选会遗漏末尾的实际改动 | 合成候选在长文件末尾只改一行，修前导出的差异内容被文件头占满。现在省去相同的首尾行，保留实际修改的行范围，超限时显示截断提示。单元回归与团队 HTTP 上传后读回通过。 | 大范围离散改动仍共用一个片段，完整差异从本地候选查阅。真实浏览器选文件和展示需要复验。 [证据生成](../apps/workbench-web/src/team/import.ts) · [导入回归](../tests/unit/team-import.test.ts) |
| MCP 的 stdio 启动被 `tsx` 额外打开的 IPC 阻断 | 在当前受限 Mac 上旧命令报 `listen EPERM`。npm 入口与插件启动脚本现由 Node 直接加载 `tsx`。实际子进程完成 JSON-RPC 握手，从其他工作目录调用插件脚本也返回 13 个工具。 | Codex/ChatGPT 宿主内正式安装、授权和浏览器回退入口仍需对应宿主。 [插件入口](../plugins/codex/bin/rdesign-mcp) · [stdio 回归](../tests/unit/integrations.test.ts#L56) |
| macOS 默认临时目录使版本管理套件误失败 | 默认临时目录经过 `/var` 别名，首次运行出现 2 个失败和 24 个错误。测试夹具现在先解析真实路径，默认环境 44 项全部通过。版本一致性检查通过。 | Windows 权限处理的实测记录见发布文档。 [绑定夹具](../tests/versioning/test_bindings.py) · [版本夹具](../tests/versioning/test_version_manager.py) · [Windows 记录](tencent-deployment.md#L114) |

## 本地工程、画布、Bridge 和 iPad

| 项目 | 状态与证据 | 下一步与条件 |
| --- | --- | --- |
| Workbench 使用同一批注完成真实仓库验收 | R-ShareMouse 在固定宿主 `11e2461ec` 有 4 个实景和快照重启恢复证据。候选验证、接受和回退由单独脚本直接调用 `ChangeEngine`，还缺工作台批注与该候选的绑定记录。`react-monitor` 样板已有 API 批注到候选和独立的 UI 审核回退记录。 | 找回 `review-fixes` 包或使用固定源码及 prepared handoff 再生成，准备完整依赖和独立运行端口。由 `layout-desktop` 捕获「设备与显示器」，保存文字及笔迹，从该批注生成候选。审核时记录 `annotationId`、候选 ID、差异哈希及基准、候选、回退帧。 [Workbench 记录](../projects/R-ShareMouse/official-workbench-summary.json) · [候选调用证据](../projects/R-ShareMouse/tooling/official-verify.ts#L85) · [样板链路](../tests/e2e/change-review.spec.ts) |
| 工程主页、跨工程草稿、恢复入口 | `/`、`/project/<id>` 和旧 `/editor` 共用 Bridge 目录。创建、重命名、收藏、归档、便携导入、跨工程隔离有历史浏览器覆盖。本轮目录、回执、工程上下文与配对作用域有合成数据回归。 | 下一次用完整本地浏览器环境验证直接打开链接、A/B 切换、页面返回和重启后一致性。目标源文件移走、磁盘损坏和备份恢复需单独注入。 [路由入口](../apps/workbench-web/src/App.tsx) · [工程主页验收](../tests/e2e/project-home.spec.ts) · [目录与重启记录](specs/acceptance-matrix.md#L72) |
| 批注离线存储容量和草稿的原子性 | 现有重连、丢失回执和混合笔迹历史用例使用普通样本。源码把 PNG、笔迹、文字与待发送队列分别写到 `localStorage`，容量耗尽时有同步抛错路径。iPad 原始笔迹协议允许大于常见浏览器单源容量的输入。浏览器配额边界及大图恢复仍待实测。 | 本地先加入存储配额故障注入，确认旧帧、笔迹和操作身份可恢复，再评估单记录存储或 IndexedDB 及旧键迁移。 [草稿写入](../apps/workbench-web/src/Workbench.tsx#L112) · [离线队列](../packages/annotation-core/src/index.ts) · [重连用例](../tests/e2e/offline-workbench.spec.ts) |
| 重复组件、动态内容和源码身份稳定性 | 当前只允许唯一映射的 `instance` 和受控属性，重复列表项及动态表达式有明确拒绝路径。自动 ID 使用文件路径与字符偏移，目标之前插入字符会改变映射，后续编辑保护需要据此拒绝无法定位的回退。 | 本地可用显式稳定 ID 验证重复卡片的允许编辑粒度，再确认源码绑定如何穿过重构或数据驱动重复实例。 [源码定位](../packages/source-binding/src/index.ts#L23) · [候选约束](../packages/change-engine/src/index.ts#L35) · [历史 AT-04](specs/acceptance-matrix.md#L45) |
| 候选故障恢复与文件事务 | 中断的 `verifying` 在加载后可再次验证，未知操作收据禁止隐式重放。受控单文件编辑的重叠拒绝、独立编辑保留和新回退保护已本地复测。文件写入与工作区收据之间仍有崩溃恢复窗口。 | 先用临时目录注入源码落盘后进程退出、磁盘满和目录掉线，建立人工对账步骤。任意 Agent 多文件事务及实际进程恢复另行验收。 [持久收据](../packages/document-core/src/index.ts#L31) · [写入与回退](../packages/change-engine/src/index.ts#L72) |
| 场景恢复、对象跟随和覆盖广度 | 已登记同源路由、视口与步骤可复现条件目标。已登记场景捕获历史有证据。浏览器存储、任意应用状态和自动发现依赖影响没有覆盖，跨运行世代对象保留原快照。 | 先用本地多路由样本加一条可重放状态与影响断言。后续确认框架适配范围及可维护的场景清单。 [条件场景合同](conditional-target-verification.md) · [场景回归](../tests/protocol/conditional-target-context.test.ts) · [历史 FR-07](specs/acceptance-matrix.md#L35) |
| 画面和文件保真能力 | 当前主线是受控 React/Vite 的 PNG 和 DOM 结构。浏览器画布坐标本轮通过，历史样板覆盖低帧遥测。真实视频、30 fps/P95、全面隐私遮挡、原生窗口和完整设计文件往返待验。设计节点合同目前包含文字和矩形。 | 用确定性动态样板做帧大小、延时及缩放遮挡基线，再为视频、原生窗口或其他框架各选一个受控目标。 [运行时合同](../packages/protocol/src/index.ts) · [验收矩阵](specs/acceptance-matrix.md#L27) · [画布用例](../tests/unit/canvas.test.ts) |
| iPad 原生外壳及 TLS 设备链路 | 本轮 `plutil`、Swift 语法与 XcodeGen 项目解析通过，包含 `RDesign` 应用和 `RDesignTests`。历史有模拟器启动与 PencilKit 主机测试。真实 Pencil、压感、掌拒、中文输入、旋转、分屏、多窗口及延迟待验。 | 可先离线验证几何及缓存的版本样本。设备复验需可信证书、同源 Bridge 与支持 Pencil 的真实 iPad。签名与分发单独确认。 [iPad 入口说明](../apps/ipad/README.md) · [原生窗口](../apps/ipad/Sources/NativeWorkbench.swift) |

## 团队评审服务与本地交付合同

| 项目 | 状态与证据 | 下一步与条件 |
| --- | --- | --- |
| 已被新版本替代的审批会残留在「待审批」 | 进程内 HTTP 与临时 SQLite 复现。提交 v1 后上传 v2，审批 v1 返回 `STALE_VERSION`。完成 v2 审批后，v1 仍为 `in_review`，项目待审批计数为 0。最新版本和禁止自审机制按合同生效。 | 需要确定旧版本应显示为被替代、支持撤回，还是保留另一种审阅状态。先写状态迁移和既有数据库用例，保留原提交与审核事件。 [审批路由](../apps/team-server/src/server.ts#L190) · [状态与待审批数](../apps/team-server/src/store.ts#L83) · [旧版本协议用例](../tests/protocol/team-server.test.ts#L188) |
| 本地 Workbench → `/team` 交付 | 团队入口从冻结截图、层几何和候选差异提取内容，SQLite 为上传内容计算新哈希。浏览器导入目前检查证据形状，上传的通过标志和源码版本需要依赖本地执行来源。团队批准与 Bridge 源码接受是各自的操作。合成服务复测了导入后差异、错误哈希、独立评审和重启重放。 | 先用同一导出制造人为变更，明确团队上传是否需要校验包摘要、签名或只展示来源。再用授权设计样本走一次真实浏览器提交和审批。 [浏览器提取](../apps/workbench-web/src/team/import.ts) · [团队输入限额](../apps/team-server/src/validation.ts#L176) · [产品决定](plans/2026-10-14-team-design-platform-design.md) |
| 成员与账户生命周期 | 管理员发账号，所有者增配成员或改角色，修改密码撤销全部会话。API 当前覆盖独立账户与项目角色，没有成员移除、管理员停用和跨仓统一登录的合同。已有项目隔离和重启会话在合成服务复测。 | 先跑降权后读取与重放的授权用例。停用、移出、统一登录及管理员运营方式需产品决策和服务方授权。 [团队 API 和角色](../apps/team-server/README.md#L14) · [团队路由](../apps/team-server/src/server.ts#L142) |
| SQLite 容量、列表和设计格式 | 版本列表与项目详情内嵌截图，操作回执同时保存响应。大项目的体积、分页及吞吐未有量化数据。XD/Figma 首版使用栅格图和 HTTPS 源链接。 | 先用本地合成多版本测一次响应体积与备份耗时。是否分页、使用对象存储或接受原生设计文件需独立设计。 [数据边界](../apps/team-server/README.md#L34) · [查询实现](../apps/team-server/src/store.ts#L196) |

## MCP、独立 Worker 与图像服务

| 项目 | 状态与证据 | 下一步与条件 |
| --- | --- | --- |
| 宿主安装、嵌入与权限 | 本轮真实 stdio 列出 13 个 `rd_*` 工具，进程内检查仍覆盖工程作用域与结构化错误。由 MCP 进入外部工作台有返回合同。宿主插件安装、内嵌画布及媒体能力待实测。 | 用允许安装本地插件的客户端验证启动、授权、项目打开、`rd_render_workspace` 及手动确认。 [宿主范围](compatibility/host-matrix.md) · [MCP 入口](../plugins/codex/README.md) |
| Worker 与关联工程私有配置 | 候选范围、项目身份、取消、过期租约与回执已使用注入执行器复测。关联工程过程仍可能复制 `.env` 或 `.codex`，Worker 到执行前会拒绝这类候选。真实 SDK 沙箱、已收费任务与进程级续跑待验。 | 本地先用无秘密的占位配置明确预览运行与 Worker 净化条件。真实执行需独立账户、预算授权、锁定 SDK 和隔离进程。 [候选复制](../packages/change-engine/src/index.ts#L17) · [Worker 前置条件](../apps/agent-worker/src/service.ts#L15) · [Worker 文档](../apps/agent-worker/README.md) |
| 图像生成、计费与结果不明 | 模拟 API 验证凭据缺失、预算拦截、幂等和中断不重放。实际出图质量、收费及账户硬限额需外部证据。 | 本地可补各种尺寸与失败响应的无费用样本。实际调用须具备显式提示词授权、专用模型账户和预算。 [图像合同](adr/0001-provider-and-host-boundaries.md#L9) · [模拟提供方用例](../tests/unit/integrations.test.ts#L18) |

## 跨仓适配与运行兼容

9 个适配的固定 Git 提交均在对应本地源码库可读取，其中 6 个源码库的当前 HEAD 已与适配提交不同。7 个小工具在固定宿主 `eeffd779` 的历史记录通过正式导入、50 个实景、Workbench 导入和重启，以及受控候选的语义回退。R-ShareMouse、R-Link 的 `IMPORT_CONFIG` 来自早期宿主尚未登记预览依赖。后续 `11e2461ec` 有两仓正式打包和导入通过的记录。此次复测 9 个合成工具场景，包括 Git 来源身份、独立副本、路径别名及打包失败即停止。私有工程包和完整原始报表在约定目录未找到。 [小工具验收矩阵](../projects/R-Box/HANDOFF.md#L20) · [桌面适配正式记录](../projects/R-ShareMouse/README.md) · [早期 ShareMouse 阻塞](../projects/R-ShareMouse/prepared-packing-summary.json#L218) · [早期 Link 阻塞](../projects/R-Link/prepared-packing-summary.json#L233)

| 适配项目 | 固定源码 / 本机 HEAD | 历史实景及待验条件 |
| --- | --- | --- |
| ModelBase | `d57f5359` / `b496ff65` | 7 个场景。原宽度 1080px，390px 样本横向溢出。真实 API、部署和推理需授权实例。浏览器可先证实窄屏截断与可访问的只读状态。 [样板与限制](../projects/R-Box/HANDOFF.md#L104) |
| R-Alpha | `db6613f2` / `db6613f2` | 10 个场景。原宽度 1060px，窄屏溢出。仅使用确定性样本行情。可先验尺寸，真实行情及交易属于另行授权。 [样板与限制](../projects/R-Box/HANDOFF.md#L122) |
| R-Box | `3cb99117` / `823425eb` | 6 个场景。已验证只读目录，统一登录在预览中停用。真实统一授权和分发需现有客户端及服务。 [固定来源](../projects/R-Box/engineering.json) · [预览边界](../projects/R-Box/HANDOFF.md#L128) |
| R-Clip | `bb0ef170` / `3b854aed` | 4 个场景。使用隔离片段，系统剪贴板需要原生入口和可丢弃内容。 [固定来源](../projects/R-Clip/engineering.json) · [预览边界](../projects/R-Box/HANDOFF.md#L128) |
| R-Link | `c7d45379` / `d1023cb5` | 3 个场景。拓扑至设备列表、精确映射、候选和语义回退有记录。原生窗口、服务和跨设备连接需要隔离设备及授权服务。 [正式验收](../projects/R-Link/official-validation-summary.json#L21) |
| R-ShareMouse | `2f5d8a48` / `d18a0d5d` | 4 个场景。桌面和 390/320px 切换、缩放恢复、候选和语义回退有记录。同一 Workbench 批注的闭环以及设备服务需要各自补验。 [正式验收](../projects/R-ShareMouse/official-validation-summary.json) · [复核修复](../projects/R-ShareMouse/review-fixes-summary.json#L49) |
| R-Vault | `4608bf58` / `4db24773` | 6 个场景。合成卡片已验证，真实凭据授权和存取需专用测试密库。 [固定来源](../projects/R-Vault/engineering.json) · [预览边界](../projects/R-Box/HANDOFF.md#L128) |
| SaveDock | `cf5802cb` / `cf5802cb` | 5 个场景。游戏和历史为合成数据，文件和同步修改被拒绝。实际存档目录、回滚和兼容性需可丢弃存档。 [固定来源](../projects/SaveDock/engineering.json) · [预览边界](../projects/R-Box/HANDOFF.md#L139) |
| ToolBox | `4b04f8dc` / `4b04f8dc` | 12 个场景。窄屏硬件字段可能裁切，浏览器可先用长字段复验。实际硬件读数、导出、启动停止须真实目标环境。 [固定来源](../projects/ToolBox/engineering.json) · [硬件边界](../projects/R-Box/HANDOFF.md#L122) |

| 兼容合同 | 核查结果 | 下一步与条件 |
| --- | --- | --- |
| 便携工程 `generate`、`pack-prepared`、预检和导入 | 核对固定 Git 对象、字节与哈希、可移植路径、精确依赖、已审阅别名、显式适配与帧历史失效。合成回归覆盖源码范围归一化、便携精确版本、外部 Git 引用、二进制完整性、Unicode 路径和审查来源。预检本身提供结构证据。 | 有真实源码与完整锁定依赖后再验收路由、交互状态和实际截图。源提交更新后重新核对入口、所需包和业务状态。 [格式和验收约束](engineering-bundles.md#L73) · [依赖协议测试](../tests/protocol/source-dependency-contract.test.ts) |
| 默认 React 19 与 `packages/runtime-react18` | React 18 是单独的受控宿主包，React/React DOM 18.3.1 与 fiber 8/drei 9 有明确依赖合同。已有合成 WebGL2 软件渲染、DOM refs、JSX 语义及两种运行配置隔离记录。实际 GPU、私有产品及原生窗口待验。 | 先用锁定的两个运行图复跑 `runtime-profiles`、`react18-*`。硬件验收需目标浏览器和 GPU。 [运行配置](runtime-profiles.md) · [宿主包](../packages/runtime-react18/package.json) |
| 文件、字体、桌面控件与代码编辑器 | 已有各自的合成浏览器样本，覆盖 Radix overlay、日期、字体拖拽、QR、图表、终端组件和 Monaco 五种 Worker。真实文件系统、字体管理、原生终端、可选页面与认证服务待验。 | 各选一个实际前端入口、一个离线状态和一个可独立回退的候选，现场能力按项目授权复测。 [文件与字体](engineering-bundles.md#L34) · [桌面依赖](desktop-runtime-compatibility.md) · [代码编辑器](engineering-bundles.md#L137) |
| 阅读与消息的 PDF、Markdown 和浏览器 Worker | 有严格固定的 PDF5、PDF6、Mermaid、Markdown 与本地 Redux/Yjs 合成证据。实际阅读项目、消息、文件传输和跨端同步待验。10 月发布记录仍列出本地兼容锁中的 PDF.js 5、React Router 等告警。 | 先以已许可 PDF 和固定 worker 资源跑回归，再按实际项目升级依赖。新公告、生产服务和不可信文档的安全验证需要独立授权与环境。 [阅读配置](engineering-bundles.md#L145) · [消息配置](engineering-bundles.md#L196) · [依赖审计记录](tencent-deployment.md#L104) |

## 版本、部署和可用失败记录

| 项目 | 状态与证据 | 下一步与条件 |
| --- | --- | --- |
| 新增子工程和版本覆盖 | 当前目录中的 `apps/team-server`、`packages/team-protocol`、`packages/runtime-react18` 已纳入本次核查。团队服务与 React 18 宿主包各有私有 `0.1.0`，iPad、插件也有各自版本字段。`version_manager check` 当前只检查根应用和 `runtime-web`。 | 需明确团队应用、宿主依赖与 iPad/插件的发布版号由何处管理或跟随，再绑定对应字段。现有版本检查已通过。 [团队清单](../apps/team-server/package.json) · [运行配置清单](../packages/runtime-react18/package.json) · [iPad 版本](../apps/ipad/Info.plist) · [版本绑定](../versioning.json) |
| Linux 整合及 Windows 运行失败 | 发布前 Linux 全量曾有 16 项失败，涉及依赖复用遗漏、别名/传递包和 Chromium 路径，随后相关组 76 项通过，1 项 Windows 专属跳过。Windows 的 `L:` 临时目录 I/O 和 Vite 跨盘失败改用 `C:` 临时目录重试通过。 | 在约定平台准备完整锁定依赖及专用浏览器缓存，保留操作系统和卷信息，再重跑受影响组。 [原始平台结果](tencent-deployment.md#L84) |
| 发布入口与先前失败 | Windows PowerShell stdin BOM、首次发布缺 `current`、nginx reload 与公开就绪之间的时序均有已合入修复。历史公开健康、登录退出、权限、移动布局和重启会话通过。本轮 PowerShell/Bash/Node 语法、nginx 路由 8 项及合成 WAL 在线备份均通过。 | 实际 HTTPS、证书续签、受权团队项目与异地备份恢复需现场。先在隔离 SQLite 做恢复前后版本与完整性比对。 [部署和回退](tencent-deployment.md#L108) · [路由回归](../deploy/tencent/test-nginx-route.py) · [备份入口](../deploy/tencent/backup.mjs) |
| CI 与本机缺失件 | checkout 仅配置版本一致性 CI。浏览器样板、完整构建、团队 E2E、Windows/真机仍需单独运行。本次初始 checkout 缺 `node_modules`、发布构建、`.rdesign`、Playwright 报告和交付包。离线缓存中 139 个适用锁记录缺对应包体，包括本仓 Playwright，当前沙箱监听回环地址也返回 `EPERM`。 | 复用或准备隔离的已按锁安装目录与可分配回环端口，再启动 Chrome/Chromium 做矩阵。发布和公开服务重新核验另行授权。 [版本 CI 配置](../.github/workflows/version-consistency.yml) · [验证入口](../README.md#L108) |

## 当前验证证据

- 58 项定向 Vitest 通过，覆盖源码事务、文档、工程目录及团队导入。38 项扩展 Vitest 通过，覆盖项目上下文、来源依赖合同、画布、运行结构和源路径。另选 8 项无需浏览器的生成和 prepared 打包用例通过。临时副本复用锁定缓存包和已有 Vitest 4.1.11。涉及浏览器模块的纯源码及打包测试使用禁止启动浏览器的占位，文件读写、映射与补丁使用仓内实现。 [事务用例](../tests/protocol/source-transaction.test.ts) · [依赖用例](../tests/protocol/source-dependency-contract.test.ts) · [工程用例](../tests/protocol/engineering.test.ts)
- MCP、Worker 和图像提供方定向 Vitest 共 19 项通过，1 项实际监听测试未选入。MCP 通过实际 Node 子进程和插件启动脚本握手。Worker 和图像提供方使用注入执行器或模拟响应。团队使用真实路由、内存 HTTP 连接、临时 SQLite 和已有 Express 5.3.0 完成冒烟验证。使用锁定生产版本的完整协议与浏览器套件仍待复测。 [MCP 与提供方](../tests/unit/integrations.test.ts) · [工作区 Worker 用例](../apps/agent-worker/tests/candidate-scope.test.ts) · [团队协议入口](../apps/team-server/src/server.ts)
- 工程工具合成回归 9 项、默认临时目录的版本测试 44 项、nginx 路由 8 项通过。定向 TypeScript 类型检查、Swift 语法、iPad plist、XcodeGen 解析和部署脚本语法通过。SQLite WAL 样本验证了快照完整性、备份权限和后续写入隔离。 [工程防护用例](../projects/R-ShareMouse/tooling/tests/engineering-guards.test.mjs) · [版本测试](../tests/versioning) · [备份源码](../deploy/tencent/backup.mjs)

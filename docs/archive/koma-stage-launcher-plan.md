# Koma Stage 启动器与全局模型中心 · 现状和施工计划

2026-12-10，对照 Stage 源码、Lutie 0.4.0 作品包、RP `a262cfc` 与 ASK `d057965`。**切片①②已交付到 4312，当前交验点是用真实供应商手测餐厨。** §1 保留开工前实况。§3 与 §4 中的大厅和现场恢复排在手测之后，并与最高宪章对齐。产品约定见[设计哲学与交互宪章](koma-stage-design-philosophy.md)、[架构总纲 §3、§6](koma-stage-architecture-draft.md) 和[前端规范 §2.1、§2.3](koma-stage-frontend-style-draft.md)。

## 1. 开工前的工程快照

| 部位 | 已有实现 | 缺口与依据 |
| --- | --- | --- |
| 启动与作品目录 | `--app` 加载一个目录，解析 Manifest，校验服务端入口及共享文件的 SHA-256，再导入具名扩展。 | 启动依赖一个有效作品。没有可在零作品时进入的首页、发现/注册清单、封面字段或逐作品校验状态。现有 Lutie 构建写入服务端入口、共享模块与 Manifest；核查时产物内没有 `prototype/index.html`，开发服务从 `--surface` 指向的作品仓取前端资源。库中应区分开发挂载与可独立启动的完整安装包。[启动](../../koma-stage/packages/server/src/main.ts#L23) · [校验与导入](../../koma-stage/packages/server/src/app-package.ts#L14) · [包构建](../scripts/build-koma.ts#L43) |
| 存档与分叉 | 现有七表已有作品/发布版本归属、会话当前分支、不可变检查点、分支 head、楼层及执行轨迹。fork 继承源检查点，switch 可恢复完整状态。 | `serveStage` 把 `'local'` 传入整组 HTTP 路由。会话无名称，分支有名称但无持久化分叉父支/来源标识，两者都缺列表用时间字段。现有 history 读当前谱系的正文与证据，大厅需要轻量摘要和计数。[DDL](../../koma-stage/packages/server/src/database.ts#L49) · [固定会话](../../koma-stage/packages/server/src/site.ts#L86) · [分叉](../../koma-stage/packages/server/src/ledger.ts#L335) |
| 大厅与读取 | `App.vue` 收到 bootstrap 即装 iframe。抽屉已有同会话分支菜单、从已提交楼层分叉、执行中止与 SSE。Lutie 已有恢复舱内、剧场及星图的入口。 | 无 Launcher、跨会话读取或服务器端卸载挂载的管理动作。`init` 无入场意图；现有直达由服务器选项生成 URL 的 `entry=resume`，Lutie 还读取 `prologueSeen`。这不能单独表达「本次从大厅读取哪份存档」。[外壳](../../koma-stage/packages/workbench/src/App.vue#L97) · [协议](../../koma-stage/packages/protocol/src/index.ts#L29) · [游戏入口](../prototype/js/boot.js#L6) · [现场恢复](../prototype/js/shell.js#L240) |
| 模型运行时 | Server 已接入四种 AI SDK provider，支持 `gm / writer / profiles / repair`。每次实际发模型已有 `role / presetId / provider / model` 证据，其中 provider 是协议名。 | `--models` 或 `KOMA_MODELS` 指向启动文件；GM/Writer 名称在启动时计算，绑定交给单个 Ledger。没有供应商池、可编辑角色绑定、配置 API、服务端测试入口或热切换。两个同协议供应商在证据中还需稳定 ID 区分。[启动绑定](../../koma-stage/packages/server/src/main.ts#L28) · [供应商与调用留证](../../koma-stage/packages/server/src/models.ts#L78) |
| 抽屉配置 | 底栏读 bootstrap 的 `modelLabels`，可停止当前执行；顶栏已有 ASK 菜单组件。 | 模型名是 `span`，顶栏更多没有配置页。后台甚至会按模型名去重，GM/Writer 共用模型时无法从标签还原两个独立绑定。[状态栏](../../koma-stage/packages/workbench/src/StageStatusBar.vue#L9) · [顶栏](../../koma-stage/packages/workbench/src/StageHeader.vue#L75) |
| 作品边界 | Hosted 的 `aiSettings: false` 已过滤游戏 AI 页，在线低语投递宿主命令。作品 SDK 声明任务、工具、预设与可选逻辑 `generationProfileRef`。 | `src/llm/providers.ts` 是 Standalone 网络客户端。共享的 `src/game/providers.ts` 是游戏脚本与类型，须保留。单一前端构建可含 Standalone 的公开默认地址与静态模块。Hosted 运行时验 AI 页不渲染、单机配置读写为零、浏览器供应商直连为零。[能力过滤](../src/ui/system/pages.ts#L120) · [静态引用](../src/ui/system/SystemPanel.vue#L5) · [低语](../prototype/js/v3-play.js#L303) · [共享构建](../scripts/shared-runtime.ts#L7) |

开工前检查端口时，`127.0.0.1:4312` 拒绝连接；`4320/api/bootstrap` 返回 Lutie 0.4.0、会话 `local` 与两项 Mock 标签。4320 使用内存 SQLite 和测试模型，当前默认 CLI 端口为 4310。三者均不能作为「4312 已能填写真实供应商」的验收依据。[预览夹具](../../koma-stage/tests/workbench-preview.ts#L65)

开发挂载还存在一个可复核的发行差异。在已生成的包内 JS/MJS/Manifest 中，按已知公共厂商地址和常见模型 ID 前缀抽查均未命中；开发服务提供的 `prototype/js/runtime/system-panel.js` 命中了公开供应商地址。地址本身不是密钥。保留单一前端构建；Hosted 以运行时能力、存储访问及请求发起者验收。

## 2. 第一份交付 · 在 4312 填模型

1. **建立一份宿主私有配置。** 在实例数据根单列 `settings/models.json`，跨作品、会话、分支和版本共享。Node 原生文件 API 创建私有目录与文件（POSIX `0700/0600`），同目录临时文件写完后原子替换。Zod 分开校验私有存储、提交体和公开读模型。空库可直接打开设置。旧 CLI 配置可显式导入一次，服务端解析旧 Key 引用；此后以宿主配置为准。API 输入不接受本机凭据文件路径。
2. **配置接口与密钥语义。** 下表四种操作属于宿主主窗的 origin；沿用现有 Host/Origin 校验。作品 iframe 的桥接能力里没有这些方法。浏览器只在用户输入新 Key 后提交，保存后清空密码字段。短 Key 完全遮蔽；只读回显、失败正文、SSE、日志、导出及检查点都不得出现明文。只读投影返回 `Cache-Control: no-store`。

   | 接口 | 最小契约 |
   | --- | --- |
   | `GET /api/settings/models` | `{revision,mode,providers[],slots}`。公开供应商为 `{id,name,protocol,baseUrl,models[],hasApiKey,keySuffix}`；协议取 `openai / anthropic / google / openai-compatible`。槽位值为 `{providerId,modelId}` 或空。 |
   | `PUT /api/settings/models` | 发送 `expectedRevision`、模式、供应商及槽位；同一供应商省略 Key 或留空保持旧值。改名保留 ID，新增/替换 Key 只写入服务端。槽位须引用池内有效模型；删除已绑定项须在同次保存中解除或重绑。Live 必须有有效 GM、Writer，Fast 可空；Mock/离线允许先保存未配完的表单。陈旧修订或校验失败保留原配置，成功返回新公开投影。 |
   | `POST /api/settings/models/test` | 用已保存的 `providerId + modelId`，或用户正在填写的连接草稿发**一次**最小文本请求。已存 Key 只按该供应商已存目的地探测；测试新地址时提交草稿 Key 或先保存变更。经对应 SDK、不带工具、禁自动重试、有限超时；仅返回结果、耗时与脱敏错误。测试不保存草稿，不写游戏执行、楼层或检查点。 |
   | `POST /api/settings/models/discover` | 服务端按所选协议访问 `GET {baseUrl}/models`，返回供点选的 ID。沿用探测的草稿密钥与目的地规则。失败或无目录能力时保留手动添加。 |

3. **绑定生效时间。** `Ledger.start / journal.begin` 受理新执行时冻结当时的模式、设置修订和私有模型访问对象，覆盖排队、GM、Writer、格式修复和内部重试。留证只写公开的实际 `providerId / protocol / modelId / role` 等标识。换绑影响下一次受理的执行；重复回执复用原证据。正在运行的轮次即使在调用间隙也不会换源。公开配置变更回推宿主工作台，与游戏 view 的 commit/replace 分流，保存产生的游戏 head 增量为零。
4. **三种运行选择。** Live 走配置的协议；作品标记为轻量的预设（如 `whisper`）与格式修复均按 `fast ?? writer` 取槽。Mock 以确定性模型走同一 Agent、工具、journal 和提交路径，供应商网络请求为零。纯离线由可提供本地确定性玩法的作品执行，Hosted 仍由 Server 掌管该会话。当前 `--demo` 对 Agent 路径有限制，`--play` 控制检查器可见性，均不证明已覆盖 Lutie 纯离线玩法。首切片交付 Live/Mock；纯离线在作品能力与存档往返验收后开放，大厅明确标出可用性。[目前的运行判断](../../koma-stage/packages/server/src/ledger.ts#L275)
5. **两处入口、同一编辑器。** 先接 4312 抽屉底栏向上模型菜单与「更多 → 模型与供应商」。之后大厅导航挂载同一 Vue 设置视图、读模型、保存与测试动作。返回原轮次保留分支、阅读位置与在途状态。连接输入行取 ASK `SupplierDialog`，模型列表与上弹选择取 ASK `AskModelPicker`；复用现有 PopoverMenu。测试仅由点击触发。现有 4320 夹具里的餐厨脚本仍属测试；正式 Mock 使用确定性替身与作品样本，宿主调度器不写游戏步骤。

**首切片验收。** 用本地伪供应商在 4312 为两个同协议来源分配不同模型。A 执行中把 Writer 切到 B，A 的余下调用仍走 A，下一轮走 B；Fast 空/已绑分别验证低语和修复。刷新及重启读回模型与脱敏尾号；编辑时留空保留 Key。失败测试、换源、切支、删除供应商和旧页覆盖保存分别验回执，检查 Network、journal 和游戏快照中无测试 Key。4320 的看稿数据保留独立。真实连通性由用户在 4312 主动点击测试。

## 3. 第二份交付 · 大厅及分支直达

| 宿主入口（拟定） | 数据、行为与页面 |
| --- | --- |
| `GET /api/apps` | 启动时扫描配置的本地作品根/已注册的 `.koma-app` 目录。以 `appId + release` 区分版本，读 Manifest、校验入口和共享哈希、检查 Surface 是否可提供。返回标题、封面公开资源地址、版本、校验及可启动状态。发现与列表不执行扩展 JS；选中发布并加载时才导入已校验入口。缺损作品留在库中说明原因。保留导入入口，未实现的导入方式标明不可用。 |
| `GET /api/apps/:appId/sessions` | 返回最近可恢复的 `sessionId + branchId`，以及按最近活动倒序的会话和所属分支。作品详情只列会话，选中后在同一谱系与详情页读取分支或历史点。行含 ID、可读名、版本、head、更新时间、可达楼层数和轻量摘要。由作品提供可选纯投影（建议 `projectSaveSummary(state)`）生成 Cycle、切面和地点；旧作品回退到检查点标签。列表不发送整档、剧幕、prompt 或证据。最近读取时间与改名时间分开。 |
| `POST /api/sessions`；`PATCH / DELETE /api/sessions/:sid`；`PATCH / DELETE /api/sessions/:sid/branches/:bid` | 新建获得独立 UUID、主分支与初始检查点，重复提交同一创建意图只生一档。按会话归属处理改名/删除。建议先做可持久化的逻辑删除，可见目录与加载同步生效，继承该分支历史的其他存档仍可读取。活动挂载先撤销；删当前分支选择存活分支，删最后一支走显式删除会话。 |
| `GET /api/sessions/:sid/branches/:bid/checkpoints`；`POST /api/sessions/:sid/branches/:bid/forks` | 展开某行时按需读该支可达检查点。分叉携带 `sourceCheckpointId / expectedSourceHead / clientRequestId`。校验来源、版本与可达性，在事务内从所选检查点建支，保留原支 head；读取分支行或历史列表中的当前 head 时直接挂原支；只有从非 head 历史点读取才自动分叉。新增分支保存来源分支与分叉检查点。无法从旧数据可靠恢复的来源留空。 |
| 会话级 `bootstrap / mount / view / command / receipt / history / executions / events / stop` 与卸载 | 在运行路由上显式限定 session，并校验作品发布、分支、挂载和事件订阅。选择新建、继续或读取后，才建立目标 iframe；hello 后由同次 mount 原子校验所选 head、绑定目标支并返回 `init.entryIntent: 'title' \| 'resume'` 和快照。新档进标题/序章，有进度直接按 phase 恢复（若所读检查点处于激活子区 `activeZoneId !== null`，抽屉自动恢复停在该子区现场；已杀青则停在主区）；初始未玩的档走标题。空闲时可立即返回。生成中或事后分幕结算待交时需在原位确认，中途完成保留提交。退出后按旧挂载身份向 Server 卸载，作废在途/队列/后台任务，关闭 SSE、端口并卸除 iframe。迟到旧标签页不可撤销新挂载。 |

**迁移有三个实码约束。**

- 在原 WAL 数据库增量迁移，保留 `local` 存档、原发布版本、ID、状态字节与哈希。为会话/分支补元数据与索引，并沿用检查点与可达楼层保存单激活子区及场记，为后续分事件索引预留迁移；旧表创建分支使用无列名的 `INSERT INTO branches VALUES(...)`，加列前先改为显式列名。旧时间可由可用事件回填，无依据时显示未知。楼层数按该 head 的可达谱系统计，继承的历史同样可读。[现有写入](../../koma-stage/packages/server/src/ledger.ts#L124) · [谱系](../../koma-stage/packages/server/src/ledger.ts#L135)
- 每个 Ledger 当前只认自己的 `appId + release`。共库时，Journal 对残留 running 执行的重启清理仅在宿主进程启动时运行一次。读取目录、切换作品或实例化新 Ledger 都不能触发全库清理。退回大厅时对目标挂载执行取消，并抑制该挂载后台结算再排队；下一次合法挂载检查未落盘的事后分幕结算状态（兼容旧档 `journalRequested / closingDecisionId / settlement`）并只生成一次结算，纳入切片④验收。[发布绑定](../../koma-stage/packages/server/src/ledger.ts#L70) · [启动恢复](../../koma-stage/packages/server/src/journal.ts#L17) · [后台接力](../../koma-stage/packages/server/src/ledger.ts#L252)
- 主窗 origin、游戏资源 origin 和 MessagePort 边界沿用 Step 1。当前公共资源白名单还写有 `prototype / references / design-studio`。建议给 Manifest 加可选 `catalog.title / catalog.cover`，由注册器提供受限的公开封面地址；作品资源按所选发布与包内公开根提供，继续校验 realpath。旧 Manifest 可用作品 ID 与无封面占位。开发版依赖 `--surface` 应标为开发挂载；正式包必须独立提供前端、封面和所需资源。宿主设置文件留在静态根以外。不随包发布实际供应商绑定、密钥或硬编码模型名；共享前端的 Standalone 静态逻辑在 Hosted 下由能力关闭。[资源服务](../../koma-stage/packages/server/src/site.ts#L49)

## 4. 施工与交验顺序

| 顺序 | 实作落点 | 通过条件 |
| --- | --- | --- |
| ① 宿主模型仓与每次执行的绑定 | `server/models.ts, main.ts, ledger.ts, journal.ts, http.ts`；新增私有配置读写与公开 Zod DTO | 新安装无配置也能打开设置；四协议服务端 Mock 探测、留空保持、热切换不串执行、重启恢复。 |
| ② 4312 抽屉模型中心 | `StageStatusBar.vue, StageHeader.vue, StageInspector.vue`；共用模型编辑器与配置状态 | 可从底栏秒切，更多里增删改、测试、保存；返回原轮无重挂载，游戏 head 不变。交给用户填真实模型手测。 |
| ③ 作品库与可视化存档 | `database.ts, app-package.ts, site.ts, ledger.ts, http.ts`；Vue 根外壳按 Launcher / Runtime 分流 | 大厅无 iframe、无游戏挂载、无模型请求。验证空库、Lutie 封面、校验失败、旧档迁移、两份独立 session、同检查点 fork、改名和删除后其他分支可读。 |
| ④ 新建、读取与安全退出 | 协议 `init`、`surface.ts`、Lutie `bridge-client.ts / boot.js / shell.js`、抽屉返回入口 | 新建进标题；继续和逐行读取可分别直达舱内、剧场与星图；A → B → A 不串现场。返回大厅后旧请求不能落盘，已提交内容可恢复；保存供应商与切游戏分支互不回滚。 |

大厅的布局来源与 1440 × 900 看稿标准见[前端规范 §2.1](koma-stage-frontend-style-draft.md#21-逐项视觉与交互对照)。四个切片均沿用 Node 26、现有 Vue/ASK 组件、Hono 与 `node:sqlite`，新增第三方运行时依赖为零。


### 切片①②交验记录 · 2026-12-10

- **手测入口。** [打开 4312 的 ASK 抽屉](http://127.0.0.1:4312/?inspector=open)，从「… → 模型与供应商」开始。正式实例的数据根是 `koma-stage/.stage/agent-v04`，初始为 Mock、供应商池为空。4313 提供真实观察舱资源。
- **服务端验收。** 四种协议分别通过本机替身的目录读取和单次连接探测。用两个同协议来源运行餐厨，执行中切换后，本轮 GM、Writer 与格式修复仍使用受理时的绑定，下一轮改用新来源。修订冲突、无效槽位、密钥留空后重启、失败响应与执行证据的脱敏均有断言。[模型仓单测](../../koma-stage/packages/server/src/model-settings.test.ts)
- **抽屉验收。** 1440 × 900 可见浏览器在 4312 的隔离数据目录完成供应商新增、目录失败后手填、候选点选、测试连接、角色分配、改名、底栏切换及删除。配置前后的游戏 head、挂载代际和 iframe 文档保持一致。切回 Mock 后，低语及餐厨开场通过正式 Agent 路径落盘，工作台收到剧幕；浏览器未直连替身供应商。[浏览器用例](../../koma-stage/tests/model-settings-ui.ts)

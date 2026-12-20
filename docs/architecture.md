# Koma Stage · 立项与核心架构总纲（v2.1 · 0.5.16 基线定案）

> **最高宪章**：本文所有设计原则、交互红线与演进方向一律服从 [Koma Stage 叙事微内核设计哲学与交互宪章（v1.0 定稿）](design-philosophy.md)。  
> **当前实码基线**（2026-12-18）：`@koma/protocol` **0.5.16**、十四表 SQLite WAL 账本、三车道主代理循环、单激活连贯子区、原生 `sequence[]` 预设编译器、多世界书加载与外挂、全局模型中心与事后分幕结算均已落盘；大厅与会话目录见 §6.2，标杆作品接入与剩余进度见 [Lutie 适配方案](../../project-lutie/docs/hosted/lutie-adapter.md) 与 [双仓集成路线图](../../project-lutie/docs/hosted/integration-roadmap.md)。
> **定位**：本地优先、白盒可追溯的 **AI 互动叙事与全栈游戏微内核工作台**，与 `Koma Image`、`Koma Rig/Live` 并列为 Koma 创作套件第三极。

> [!IMPORTANT]
> **题眼：任何人或 AI 接手前，先读这四句（与宪章总纲同源）。**
> 1. **引擎守物理，导演交作业，写手只写戏。** 三层物理隔离，每层只背自己那一份认知负担，绝不跨界污染。
> 2. **控制反转，一切推进皆是主动交付物。** 宿主不编排过程，只看守「入口任务书 + 物理工具箱 + 出口验收契约」。代码里没有硬编码的固定过程流水线。
> 3. **敬畏先知悖论，事前零预设，事后赋权成格。** 废除异步抢拍与 AI 强行关门权；玩家 100% 握死时间主权与落槌权，散场后再由导演俯瞰全局切分为平权分事件。
> 4. **正面光与水，背面蓝宝石机芯。** 左侧 `100vw × 100vh` 交付零打扰的感性舞台，右侧黑曜石抽屉呈现主区导演流与全局单激活的透明「精品小酒馆」子区。

---

## 1. 破局：终结「Agent — 酒馆 — 游戏」不可能三角

### 1.1 三种模式为何两两互斥

AIRP 与 AI 游戏过去几年的方案，基本都卡在三个顶点之间。拿到任意两个，第三个就会崩：

| 模式 | 擅长 | 致命伤 | 为什么拉不进另两者 |
| --- | --- | --- | --- |
| **Agent 模式**：一个模型挂工具，直接演 | 会查证，会改状态，会规划 | 工具 schema、规则 JSON 和台词挤在同一个上下文里，注意力被调用格式切碎，文笔塌成说明书腔 | 要文笔就得卸工具，卸了工具就没有骨头 |
| **酒馆模式**：预设驱动的纯聊天流 | 文笔、语气、角色沉浸 | 状态靠模型“记得”，数值不守恒。撑不起 HUD、星图、存档与分叉，回滚只能回滚文本 | 要守恒就得挂工具或强制 JSON，又退回 Agent 模式的问题 |
| **游戏模式**：重工作流 DAG / Flow Canvas | 严谨、可测、可复现 | 每条分支都由人预先连好，模型只能在节点里填空，成本高、涌现少。改一个小玩法要同时动画布、提示词和状态机 | 要涌现就得拆图，拆了图就丢掉严谨 |

三者互斥的根源相同：**同一个上下文、同一条管线，被要求同时扛起三种互相冲突的认知职责。** 调参和折中都解决不了这个结构问题，只能把职责按层物理隔开。

### 1.2 三层物理隔离与认知减负（Cognitive Offloading）

| 层 | 比喻 | 只背这一份 | 绝不背 | 边界由什么物理保证 |
| --- | --- | --- | --- | --- |
| **游戏引擎**（作品 TS + 宿主账本） | **不可违背的物理定律与编译器** | 状态 schema、确定性动作、守门器（Zod、cognition guard）、检查点哈希与 CAS | 台词、意图猜测、戏剧调度 | 只有经作品 `apply` 校验的动作才能进入检查点。模型的提议未通过守门，就不会写入状态 |
| **主区 · GM**（Master Agent） | **改写世界账本的 `Claude Code` 式导演** | `SKILL.md` 任务书与授权工具箱。负责查证、推理、向子区装配台注入场记（`add_zone_note`）或点亮世界书（`activate_lore_entry`）、暗判休止建议（`gmSuggestClose`），以及散场后的事后赋权分幕结算 | 文学台词、强制关门寸止、直接写状态（只能提议） | `dispatch` 返回的工具掩码、`stopAfter` 与 `maxSteps`，外加宿主持有的取消信号 |
| **子区 · Writer**（Sub-Zone） | **比原生酒馆更纯净的文学温室** | 在唯一连贯子区读取 Koma 原生 `sequence[]` 预设、多世界书激活正文与 GM 动态场记。序列、深度、尾锚、消息合并与预填由宿主编译。正文后允许带 `<cue .../>` 与非侵入式余韵信号 `suggestClose`，经双轨变换与包锁 codec 校验后驱动 Surface | **零工具定义、零规则 JSON、零强制收尾/轮数大纲** | Writer 请求体没有 `tools` 字段。投影在选字段阶段完成脱敏；AI 只有休止建议权，无权锁死输入框或强行关门 |

第四道边界是 **游戏表面 Surface**：它运行在全视口 `iframe` 里，只接收版本化只读视图，只投递幂等命令，不碰本地游戏真相（见 §3）。

### 1.3 对创作者的终极减负

| 想改什么 | 旧管线要动 | Koma Stage 只动 |
| --- | --- | --- |
| **规则与数值**（例如牵线扣几点灵感） | 节点条件 + 提示词里的规则描述 + 状态机分支 | 作品的纯 TS 动作与守门，纯函数可单测 |
| **文风与世界设定**（例如低语节奏或场地描写） | 散落在各节点的系统词 | Writer 原生预设与 `lorebooks/` Markdown 笔记 |
| **戏剧调度**（例如自由回应前先翻旧留影） | 新增节点、连线、条件分支与胶水代码 | 用人话改几行 `SKILL.md`，必要时调整工具掩码 |

**底层前提**：当前沿 Agent 的推理与工具编排能力已经足够可靠，引擎不该再用硬编码流程图去捆绑 AI，而应退后一步，只提供**最极简的会话拓扑原语 + 确定性事实账本 + 独立的游戏视觉容器**。

---

## 2. 控制反转：一切游戏推进，都是 Agent 的主动交付物

### 2.1 从过程流水线到交付物契约

旧思维由程序员把“怎么做”写死（判意图 → 拼简报 → 调 Writer → 调结算），模型只能在节点里填空。新范式下，宿主像 `Claude Code` 运行时一样，只回答三个问题：**什么事件触发、授权哪些工具、交出什么才算完**：

```ts
dispatch(state, event) => ({
  lane: 'agent',
  task: '审阅本轮玩家自由回应，按需查阅记忆、点亮世界书或追加场记，随后通过 run_writer 放行演出。',
  tools: ['inspect_stars', 'trace_links', 'recall_snapshots', 'activate_lore_entry', 'add_zone_note', 'run_writer'],
  stopAfter: 'run_writer',
  maxSteps: 4,
})
```

中间的取证顺序、查阅深度、向子区装配台注入哪条动态场记，以及是否暗中标记 `gmSuggestClose`，全部交由 Agent 按 `SKILL.md` 自主决定。

### 2.2 四种推进，同一份交付协议

| 推进 | 触发事件 | 授权工具 | 交付物（`stopAfter`） | 出口验收 |
| --- | --- | --- | --- | --- |
| **推门入场** | 进入场景，开启唯一激活子区 `zoneId` | 查阅工具 + 世界书/场记工具 + `run_writer` | 挂载开场世界书与场记，交回首轮完整多幕剧本 | codec 收齐全部幕与 cue，提交楼层、检查点与 `activeZoneId` |
| **场间回应** | 玩家自由回应（或全量串行下任意互动） | 同上 | 按需点亮世界书/追加场记并放行 `run_writer`，可附轻量休止建议信号（**绝不强行关门**） | codec 校验全部幕与 cue；达成休止建议或双模型共振时仅下发非侵入式微光书签 |
| **散场事后赋权分幕** | 玩家点击 `[合上手记]` / 常驻离场 | 查阅工具 + 事后分幕结算工具 | 子区转 `closed`（`activeZoneId = null`），GM 俯瞰整场楼层，按 `[startTurn, endTurn]` 切分 1～N 个**平权分事件（Sub-Episodes）**，逐幕产出留影与认知变更 | 作品守门（含总量钳位）裁定后，引擎原子结算恰好一次 |
| **进入下一季** | 玩家确认收季 | 查阅工具 + 季度演化工具 | 季度演化包：升职、酝酿、备忘、`inspirationDelta` | 作品守门裁定后，跨季演化恰好一次 |

四行共用同一个 `ToolLoopAgent` 循环、同一套 Trace 留证、同一条“校验通过才原子提交”的出口。

### 2.3 节奏主权与控制旋钮：双串行模式 × 三条车道

**废除后台异步伴飞，捍卫回合发球权。** V1 明确废除后台按现实物理时间偷跑的异步伴飞（彻底移除 `dropped_stale` 类过期旁路），全系统运行在两种串行范式下，并仅在输入体验层允许本地 FIFO 排队（底层严格逐句串行落盘）：

| 串行范式 | 运转链路 | 休止建议规则 | 适用载体 |
| --- | --- | --- | --- |
| **弹性串行**<br>*(Elastic Serial)* | 开场与自由变数轮走 `agent`；确定意图轮与高频微互动（如低语）走 `direct_writer`（0 推理往返）；离场后主区 GM 执行事后分幕结算 | 场内按实际车道判定：`agent` 轮须 `gmSuggestClose && writerSuggestClose` 双模型共振，`direct_writer` 轮取 Writer 单方建议 | 箱庭养成、日常陪伴 AVG、视觉小说（如《Lutie》） |
| **全量串行**<br>*(Full Serial)* | 每一轮玩家输入必经 `agent` 审阅后再放行 `run_writer` | **双模型默契共振**：GM 暗判 `gmSuggestClose: true`（严禁对 Writer 下达强制收尾指令），且 Writer 无压迫下自然写出 `suggestClose: true` | 高规则密度 TRPG 检定、悬疑审讯博弈、强机关解谜 |

作品的同步 `dispatch(state, event)` 通过三条车道组合出上述范式：

```text
reducer ── direct_writer ── agent + stopAfter ── agent（仅 maxSteps + 取消）
确定性 ◄──────────────────────────────────────────────────────────► 涌现
```

| 车道 | 宿主行为 | 交还控制权 | 适合的游戏形态 |
| --- | --- | --- | --- |
| `agent` | 用任务书建立 `ToolLoopAgent`，只注册本次允许的工具，同批工具串行执行 | `stopAfter` 命中即挂起；超 `maxSteps` 或未完成判失败；开放任务可省略 `stopAfter` | 严谨回合制箱庭、全量串行跑团或放养涌现沙盒 |
| `direct_writer` | 用同一个 `run_writer` 发起子调用，带独立 `toolCallId`，复用当前子区预设、世界书与场记 | codec 校验通过并收齐本轮全部幕、cue 与可选 `suggestClose` 后物化提交 | 弹性串行中的高频微动作与确定意图轮（低语、固定点选） |
| `reducer` | 宿主直接应用确定性游戏动作 | 完成校验与事务后回执 | 入场消耗、合书杀青标记、牵线等纯规则操作 |

状态工具与子区动态注入先在本次执行的临时状态上产生确定性变更，校验通过后，检查点、楼层、子区状态、head、成功回执与最后一条 `done` 原子提交；切换挂载即撤销在途执行。[共享协议](../packages/protocol/src/index.ts) · [宿主工具循环](../packages/server/src/agent.ts)

### 2.4 绝对反退化红线（与宪章 §六 一一对应）

1. **禁异步抢拍**：V1 严禁后台按现实时间并发偷跑 GM（及 `dropped_stale` 类过期旁路）。
2. **禁强行收尾与寸止**：严禁前置写死强制关门指令强逼 Writer 凑总结陈词；严禁写过程编排脚本或关键词表替代意图判断；严禁在提示词写死固定轮数上限或起承转合大纲。
3. **禁切碎子区与裸露 JSON**：严禁每调一次 Writer 就在主区生成一个孤立子区盒子；严禁在子区把内部解析的 `JSON.stringify` 代码块冒充对话正文或原输出（必须走 `Display-Only` 文学排版 + 真实 `rawText` 原文翻面）。
4. **禁阉割小酒馆透明度**：子区必须可检视本场实际装配的预设序列、多世界书与 GM 场记（Stage Deck）。
5. **禁一锅粥吞细节结算**：长轮次子区杀青后必须支持按 `[startTurn, endTurn]` 事后切分平权分事件，逐幕推演留影与认知变化。
6. **禁手搓山寨 UI 与草稿冒充交付**：启动器与分支图 1:1 物理复用 RP 源码样式；抽屉与子区流 1:1 物理复用 ASK 组件结构。严禁未经 codec 校验与事务提交就展示正文、截断多幕剧本，或在落库前吞掉异常现场。

---

## 3. 宿主拓扑：Server 唯一权威 × 全视口游戏 × 白盒抽屉

**本地 Server（`127.0.0.1`）是唯一状态权威。** 外层宿主工作台（Vue 3）通过受控 `iframe` 挂载游戏表面，绝不反向把 Agent 控制台寄生注入游戏 DOM。

### 3.1 启动器与运行态生命周期

| 玩家动作 | 宿主行为 | 可观察结果 |
| --- | --- | --- |
| 打开启动器、选作品或配置模型 | 显示作品库或全局模型中心。发现受配置的本地目录与 `.koma-app`，从 Manifest 读取身份、版本、入口和封面元数据，核对完整性与 Surface 可用性。 | 游戏 iframe 数量为 0；浏览目录或配置不会创建会话、挂载或游戏楼层。开发资源挂载单独标明。 |
| 新建观测会话 | 为指定 `appId + release` 创建独立 session、主分支和初始检查点。经受控握手交付快照与 `init.entryIntent = 'title'`。 | 游戏打开标题/序章。已有存档的 head 与 profile 保持各自的值。 |
| 继续最近观测，或按行读取 | 校验发布版本、归属、预期 head、快照哈希与 schema。已有进度随 `init.entryIntent = 'resume'` 恢复现场。 | 初始档进标题，已有档直达舱内、剧场或星图。读取历史点移动所属分支的 head，玩家明确选择分叉时建支。若处于活跃子区（`activeZoneId !== null`），抽屉自动停在现场。待落盘的散场结算自动续办恰好一次。 |
| 运行中切支或返回大厅 | 切支沿用同会话 replace 与代际校验。空闲时直接退出；生成中或场结算待交时就地确认，退出时向服务端撤销挂载、中止在途与队列任务，回收 SSE、MessagePort 与 iframe。 | 已提交检查点可供下次读取，旧挂载迟到响应无法改写它。 |

```mermaid
flowchart LR
  subgraph Server["Koma Stage Local Server (127.0.0.1 唯一权威)"]
    GM["主区 · GM\nSKILL.md 任务书 / 授权工具箱\nContext Projector 视角过滤"]
    Ledger["确定性账本 (SQLite WAL + CAS)\nbranchId + expectedCheckpointId + clientRequestId\n检查点快照 / Execution Evidence / 密钥隔离"]
    Writer["子区 · Writer (单激活连贯小酒馆)\nNative sequence[] + Multi-LoreBooks + GM Notes\n零工具 · 零规则JSON · 仅持休止建议权"]
    Codec["TextPipeline 双轨变换与编解码\nPrompt-Only + Display-Only + 包锁 codecId + 格式修复"]
  end

  subgraph Shell["Koma Stage 主窗 (Vue 3 · 全视口游戏底座)"]
    Drawer["宿主 UI 覆盖层 (独立于游戏布局)\n边缘胶囊 / 右侧实色抽屉 (主区导演流 ⇄ 单激活小酒馆子区)"]
    subgraph Frame["游戏 Client Surface (100vw × 100vh 受控 iframe)"]
      Bridge["SDK 协议层 + MessagePort/postMessage 桥"]
      GameUI["独立游戏前端 (HUD / 星图 / Koma Rig / 音频 / 休止书签)"]
    end
  end

  GM <-->|"强类型工具读写 + BranchHead CAS"| Ledger
  GM -->|"开启/注入子区装配台 + run_writer 委派"| Writer
  Writer -->|"真实 rawText 原文留证"| Ledger
  Writer --> Codec
  Codec -->|"整轮校验 + 可选 suggestClose / 原子提交楼层与检查点"| Ledger
  Ledger -->|"版本化只读投影视图 + 原子分支替换 + 共振书签信号"| Bridge
  Bridge <-->|"State View 下行 / 幂等命令上行"| GameUI
  Bridge -.->|"MessagePort 呼出覆盖层"| Drawer
  Ledger <-->|"白盒查询 / 可恢复检查点分叉"| Drawer
  Ledger -.->|"同一 sessionId 的只读投影"| Inspector["可选独立调试副窗"]
```

### 3.2 全屏游戏、独立副窗与白盒抽屉约定

- **单窗口默认**：游戏 `iframe` 始终固定铺满 `100vw × 100vh`。边缘胶囊与右侧实色浮层抽屉（448px，`#1b1b1b`，零 `blur()`）覆盖其上，开关或调宽导致的游戏视口缩放与 `resize` 增量均为 0。纯玩态隐藏胶囊。
- **独立调试副窗（可选扩展）**：新浏览器窗口打开同 `sessionId` 的只读 Inspector 路由，写入和分支切换仍归主窗。
- **白盒抽屉的通用显示约定**（详见 [工作台与 Agent 界面规范](workbench-ui-spec.md)）：
  - **全局单激活铁律**：同一检查点上至多 1 个活跃子区（`activeZoneId`）。一整场连贯戏归属唯一 `zoneId`，主区只凝结**唯一一张场景入口卡**，拉开抽屉自动聚焦活跃现场（顶栏左设 `< 主区`）。
  - **透明小酒馆与忠于原文**：子区更多菜单首项打开「本场装配台（Stage Deck）」，提供「预设序列」「世界书」「GM 场记」三页签及「查看最终报文」。子区默认按 `Display-Only` 渲染文学段落，单轮脚标支持 `[ </> 原文 | 上下文 ]` 查看真实 `rawText` 与实发报文。
  - **事后赋权曲目单**：杀青退回主区后，唯一场景卡下以曲目单列出 1～N 个分事件，支持 `[定位该幕 ›]` 精准滑入子区 `#startTurn` 并原地分叉。
  - **过程与交付分界**：`journal.ts` 先写 SQLite 再推 SSE；预设可声明 `uiDensity: 'stage' | 'compact'`（连续同支 `compact` 如低语折为一组）。

---

## 4. 分支、执行与账本内核

### 4.1 Trace 与 Deliverable 的发布边界

模型可见推理、工具参数与结果、导演 brief、原始正文 `rawText` 与格式修复均属 Trace，按 `executionId + seq`（同执行内以 `toolCallId` 关联）落盘并原位刷新在进度行，游戏 head 增量为 0。游戏正文、cue 与事后分幕结算必须通过确定性验收并原子落盘楼层与检查点后才向前端发布；失败或取消定格原轮并留真实错误栈，不产生新检查点。

### 4.2 现行十四表 SQLite WAL 账本与分幕索引演进

本地 Server 是唯一写入者，使用 Node 26 内置 `node:sqlite`（`DatabaseSync`）、显式 DDL、预编译语句、WAL 与外键。检查点状态只生成一次规范键序 JSON，原串入库并对其 UTF-8 字节算 SHA-256。现行 DDL 共 **14 张表**，单激活子区与场记/点亮世界书随不可变检查点与楼层谱系隔离存储，避免共享可变表污染分支。[现行 DDL](../packages/server/src/database.ts) · [账本事务](../packages/server/src/ledger.ts)

| 表 | 保存什么 | 约束与用途 |
| --- | --- | --- |
| `sessions` | 会话 ID、作品与发布版本、活动分支、`mountEpoch` | 首次创建时建立初始检查点与主分支；切支或接管可写主窗时递增代际；只读副窗不改代际。 |
| `branches` | 分支 ID、所属会话、名称、`headCheckpointId` | 分叉 B 时直接指向源检查点 P；首条与后续写入走同一条条件更新。 |
| `checkpoints` | 不可变 ID、会话 ID、`parentCheckpointId`、状态版本、完整作品状态（含 `zone` 单激活状态、场记与 GM 点亮世界书引用）与内容哈希 | 沿父指针读历史，恢复时校验内容哈希与作品状态 schema；天然保证子区状态随分支严格隔离。 |
| `floors` | 正式互动记录、所属分支、可选 `zoneId / zoneTurn`、结果 `checkpointId`、玩家输入与来源、已校验演出（含 `WriterPage` 装配快照、采用稿与初稿事件引用） | 一次正式物化对应一个楼层；前端翻页、打开装配台或原文不新增楼层。 |
| `executions` | 执行 ID、来源会话与分支、预期检查点、输入指纹、状态、回执和审计证据 | 约束 `(sessionId, branchId, clientRequestId)` 唯一；记录冻结的模型绑定与全部尝试。 |
| `execution_events` | `executions` 的追加明细（序号、时间、代际、类型、数据） | 先持久化再推送 SSE，覆盖工具调用、SDK 最终 `messages[]`、预填与修复记录。 |
| `branch_public_reads` | 分支维度已发布的只读 Agent 答复（`scope: 'agent'`） | 随分支谱系继承，只读答复不推进游戏 head。 |
| `summaries` | 覆盖终点 `coveredThroughCheckpointId`、`perspectiveScope`、摘要版本与内容 | 可独立重试，沿本支谱系继承可达终点；消费粒度与分事件平权。 |
| `episodes` 与 `episode_mutations` | 分幕、首末楼层、GM 来源、路径与变更 | 同一谱系的连续真实轮次覆盖全场，确认和提交两方齐备时原子发布。 |
| `execution_recovery` | 未提交的工具变更、状态校验值、原稿与模型回复事件序号 | 0.5.17 起按执行与尝试保存。继续沿用原请求 ID，通过后与回执同事务消费。重新执行会废弃旧断点，审计保留。 |
| `gm_turns`、`gm_joins` 与 `gm_anchors` | 已执行的 GM 对话、汇合记录与压缩锚点 | 以检查点限定可见范围，支持回放和分叉。 |
| `save_slots` | 版本化手动槽 | 大厅与游戏内存档共用，读取历史检查点时创建分支。 |

`InspectorStyle` 决定措辞与可见性。Server 按作品的 `floorActions`、`stateOnlyActions`、`settlement` 与 `actionPolicies` 执行。入场把预分配的楼层 ID 绑定为子区 ID，进轮和离场逐次验证前后状态。楼层和回执冻结 `facts`。声明 `sceneFactsVersion: 1` 后，子区转移和汇合动作缺少凭据时整笔回滚。结算半边记录决定 ID、提交方、是否待汇合及提交来源楼层。确认时核对当前周目的提交楼层，提交时核对同一谱系的确认回执。旧楼层由历史读取器适配。自动事件用 `eventOrigin`，玩家手势和文字用 `playerOrigin`。正文用 `ReadingBlock.role` 区分角色与旁白。[事实校验](../packages/server/src/scene-facts.ts) · [独立作品](../tests/hearing/server.ts)

### 4.3 六条内核硬规则

1. **检查点直接寻址**：`A.head = P` 分叉得 `B.head = P`（新增检查点与楼层为 0）；B 首写按 `(sessionId, branchId, headCheckpointId = P)` 条件更新，必须恰好命中一行。
2. **生成与落库分时**：发起时冻结会话、分支、代际、预期检查点、发布版本与模型绑定；模型调用与整包 Zod/codec 校验在写事务外执行；通过后在一个短同步事务内复核挂载与 head、应用确定性动作、落库并推进指针，任一步失败即整笔回滚。
3. **幂等与 FIFO 串行排队**：先验挂载，再按 `(sessionId, branchId, clientRequestId)` 查重，最后验新执行的 head。指纹含动作、原始载荷和原预期检查点。连续多条输入按分支 FIFO 排队，上一条提交后下一条出队才绑定最新 head。
4. **投影隔离与单激活子区铁律**：`projectView` 只向游戏下发版本化只读视图；同一检查点上至多 1 个活跃子区；V1 严禁后台异步旁路与 `dropped_stale`。
5. **休止建议权 × 玩家终审 × 事后赋权分幕**：任何 AI 均无权强制关门或锁死输入框；`direct_writer` 轮采用 Writer `suggestClose`，经 GM 的轮次须 `gmSuggestClose && writerSuggestClose` 双模型共振才浮起微光书签；唯有玩家主动离场才关闭子区并由 GM 事后分幕结算。
6. **摘要独立重试且与分事件平权**：折叠按 `(coveredThroughCheckpointId, perspectiveScope, summaryVersion)` 定位，失败只补摘要，真实模型请求须验证已覆盖明细不再全量送入。

---

## 5. 作品 SDK、原生预设、多世界书与资源协议

### 5.1 服务端包入口与共享模块哈希

`packages/protocol` 提供 Zod Manifest、桥接消息及 `defineKomaApp`。Manifest 包含作品/发布标识、协议与视图版本、Surface 相对入口、`entries.server = { path, sha256 }` 以及可选 `entries.shared`（包内共享无 DOM 模块路径 → SHA-256 映射）。宿主在导入具名 `extension` 前逐项核验 SHA-256，内置静态服务从同一包目录提供共享模块。`floorActions` 声明需预分配 `floorId` 的动作（在挂载、幂等、head 校验后生成并传给 `apply`）；`internalActions` 仅允许服务端执行。[包加载器](../packages/server/src/app-package.ts)

### 5.2 钩子 1 · `Context Projector`（输入侧唯一真相过滤口）

承接全部视角、分支、存活状态、失词替换与未识信物脱敏逻辑，严格遵守 **选事实 → 渲染 → 清理** 顺序，Writer 可见性边界在选字段阶段即成立，**禁止清理失败回退（`fallback-rendered`）返回未脱敏原文**，并显式消费当前谱系锚点之前的已折叠摘要。

### 5.3 钩子 2 · 原生 Writer 预设编译器（`sequence[]`）

外部酒馆预设（如 Kemini / Izumi / Meowssiah）仅作为创作期原料，由场外 Agent 转译为 Koma 原生 `sequence[]` 与纯数据双轨规则；宿主与工作台**不加载原生酒馆 JSON，不运行酒馆宏引擎、分组选择或第三方脚本**。[编译器实现](../packages/protocol/src/preset.ts)

| 维度 | V1 现行契约 |
| --- | --- |
| **有序骨架** | 预设头含版本、`presetId / codecRef / sequence[]`，可选逻辑生成档 `generationProfileRef`、显示密度 `uiDensity`、`mergePolicy`、角色包裹、分隔符和 `assistantPrefill`。`chat_history` 前后相对段按声明位置独立产出，支持 `system / user / assistant`。 |
| **三种位置** | `sequence` 按声明顺序发出；`in_chat { depth, role, order }` 只数裁剪后的历史消息（索引 `H - min(depth, H)`，同索引按 `order` 升序，超界钳到开头）；`user_suffix` 拼入当轮玩家 user 消息末尾。两种深度零在装配台与证据中明确区分。 |
| **六个插槽** | `world_lore_before / world_lore_after`、`character_and_scene`、`gm_notes`、`chat_history`、`output_protocol`。未声明的可选槽直接跳过；已声明但无内容不发空消息；即使省略历史或协议槽，也保证当轮输入及作品协议各入列一次。 |
| **编译输出** | 纯函数只返回 `{ entries, messages }`：`entries` 供 StageDeck 展示，`messages` 为传入 AI SDK 的最终数组，执行审计在调 SDK 前落盘 `messages[]`、`mergePolicy` 与 `prefill`（不拦截 fetch/HTTP body）。 |

**四种合并策略与预填基线**（设前置 `S:S1, S:S2`，世界书 `U:W`，历史 `U:H, A:R`，深度 1 注入 `S:N`，当轮输入+尾锚 `U:(Q+Z)`，历史后置 `S:P`）：

| 策略 | 最终 `messages[]` |
| --- | --- |
| `none` | `S:S1 \| S:S2 \| U:W \| U:H \| S:N \| A:R \| U:(Q+Z) \| S:P` |
| `merge_adjacent_role` | `S:(S1+S2) \| U:(W+H) \| S:N \| A:R \| U:(Q+Z) \| S:P` |
| `system_then_user` | `S:(S1+S2) \| U:(W+H+N+R+Q+Z+P)`（无非空前置 system 时输出单条 user） |
| `single_user` | `U:(S1+S2+W+H+N+R+Q+Z+P)` |

- **Google 角色兼容**：目标协议为 Google 且采用 `none / merge_adjacent_role` 时，合并后保留开头连续 `system`，自首条非 system 起的后续每条 `system` 原位改为 `user` 并在审计记一条说明。
- **预填与重组**：非空 `assistantPrefill` 原样追加为末尾 `assistant`。返回后若前缀为空或 `returnedText.startsWith(prefill)`，取 `fullRaw = returnedText`，否则 `fullRaw = prefill + returnedText`；先重组再进入 `extractAuditBlocks`、双轨规则与 codec。审计留存 `prefill` 与完整 `fullRaw`。

### 5.4 钩子 3 · 多世界书挂载协议（`LoreBook / LoreEntry`）

世界书以 Markdown 目录（含 `book.json`）组织，支持 Obsidian 直接编辑，由 `@koma/protocol/lore-files` 加载，由 `packages/server/src/lore-library.ts` 统一托管作品内置书与宿主外挂书。[世界书契约](../packages/protocol/src/lorebook.ts) · [书目加载](../packages/server/src/lore-library.ts)

- **数据模型**：
  - `LoreBook`：`bookId`、`name`、`scope: 'primary' | 'auxiliary'`、`enabled`、`order`、`entries: LoreEntry[]`。挂载时至多一本主书、零到多本辅书。
  - `LoreEntry`：`id`、`title`、`folderPath: string[]`、`slot: 'world_lore_before' | 'world_lore_after'`、`activation: 'constant' | 'conditional' | 'gm'`、`active: boolean`、`reason`、`content`。以 `(bookId, id)` 唯一标识，正文必须脱离标题也能独立成句。
- **单一发送路径与零空消息**：Writer 调用前按当前分支检查点投影 `loreBooks[]`。空集合、空白文本或脱敏后无有效事实的动态项标为未触发（送模 0 字，不发空数组 JSON）。编译器走到世界书 Marker 时只取该槽激活的非空 `content`，按挂载书序与书内顺序展开；文件夹折叠与筛选不影响发送顺序。
- **GM 显式点亮**：作品可注册确定性工具 `activate_lore_entry({ bookId, entryId })`，只接受声明为 `gm` 的合法条目，重复点亮去重，状态随子区检查点落盘并按分支隔离。
- **宿主机外挂与启停**：支持在 `<宿主数据目录>/lorebooks/<appId>/` 外挂辅助书，并通过 `mounts.json`（如 `{"norrens": false}`）覆盖作品默认启停状态；每次执行开始时冻结书架版本，历史楼层激活正文保留在原轮，未触发静态正文按对应作品版本回读。

### 5.5 钩子 4 · `TextPipeline`（双轨规则 + 忠于原文 + 包锁编解码）

1. **纯数据双轨规则**（受限 Worker 执行，无函数型 `replace`）：
   - `Prompt-Only`：清洗写入下一轮上下文的历史副本（如剥离 `<planning>` / `<think>`）。
   - `Display-Only`：将原始标签转为子区阅读段落与轻量微章，宿主零业务硬编码。
2. **包锁 codec 与单轮原文**：`extractAuditBlocks` 后由包锁 `codecId` 执行 `parsePresentation(cleaned, { presetId, presetMode })`，校验多幕、cue 与可选 `suggestClose`。楼层关联首次尝试与最终采用稿的事件序号；原文翻面默认显示最终采用稿 `rawText`，发生修复时另列初稿与修复提示。
3. **宿主驱动格式修复**：核心结构损坏时优先 `fast ?? writer`，首次发送、格式修复（至多 2 次）、参数降级重发与传输重试共享最多 **3 次**实际发送预算（显式设置 SDK `maxRetries: 0`）。坏 cue 走本地默认，取消或切支立即停止。

### 5.6 钩子 5 · `iframe` 桥接协议与跨文档热键

| 消息或操作 | 字段与处理 |
| --- | --- |
| `hello → init → ready` | `hello` 带支持版本与 `mountId`；`init` 含选定版本、包/发布身份、资源根、`capabilities`、`sessionId / branchId / mountEpoch / checkpointId / viewSchemaVersion / view`（演进补 `entryIntent: 'title' \| 'resume'`），交付唯一 `MessagePort`；Window 握手核对精确 `origin` 与 `source`，`ready` 及后续消息全部走端口。 |
| 命令与回执 | 命令含挂载身份、`clientRequestId / expectedCheckpointId / action / payload`；回执含 `executionId / checkpointId / floorId? / replayed` 与结果。分叉另带 `sourceCheckpointId`。 |
| 视图推送与重连 | 同支 `commit` 推进检查点并保留本地播放；切支/重挂发原子 `replace`（新分支、递增 `mountEpoch`、检查点、视图）并作废旧请求、队列与在播演出（含 `A → B → A`）。 |
| 跨框热键与焦点 | `ui.inspector.toggle`（macOS `Cmd+\` / Win `Ctrl+\`，跳过 IME 与编辑态）与 `ui.surface.restoreFocus` 走同一 `MessagePort`，业务提交与 head 增量为 0。 |
| 作品公开活动流（`Surface Activity`，`0.5.13+`） | 作品在 `KomaApp.publicActivity`（`PublicActivitySpec`：`actions`、可选 `agent` 与 `tools` 静态键映射）声明可向玩家公开的执行步骤。宿主经 `init.capabilities.activity?: boolean` 宣告支持，游戏在 `ready` 可选回传 `activity: true` 订阅（沿用握手版本 1，旧作品与旧宿主均向后兼容）。Server 从 `Journal` 投影严格白名单消息 `ui.surface.activity`（仅含 `Identity`、`clientRequestId`、`executionId`、`seq`、`stepId`、`key`、`phase: 'start' \| 'response' \| 'complete'`，严禁任意 `data`、工具参数、模型原文与内部推理外泄；排除 `background/`），复用 `/api/events` SSE 增加 `event: activity`（工作台与 `--play` 均可用，而原始 `execution` 流在 `--play` 下保持关闭）。Workbench 按 `subscribed && sameMount && forwarded.has(clientRequestId)` 转发至 `MessagePort`（含抽屉重试 `ui.surface.retry` 的新 `requestId`）。活动消息仅用于展示，**步骤完成、命令提交与画面揭幕三时点解耦**，最终转场主权归游戏所有。[协议定义](../packages/protocol/src/index.ts) · [活动投影](../packages/server/src/surface-activity.ts) · [转发桥](../packages/workbench/src/surface.ts) |

---

## 6. 工程底座、全局模型中心与启动器契约

### 6.1 工程栈与三包分工

独立仓库 `koma-stage/` 采用 **Node 26、pnpm 11 workspace、ESM、TypeScript `strict: true`**，生产依赖与作品发布包**禁止任何第三方原生可执行文件与 `.node` Addon**。模型调用锁定 Vercel AI SDK v6（`ai` + `@ai-sdk/openai` / `@ai-sdk/anthropic` / `@ai-sdk/google` / `@ai-sdk/openai-compatible`），GM 用 `ToolLoopAgent`，Writer 用 `generateText`（V1.5 增量用 `streamText`）。

| 子包 | 职责 |
| --- | --- |
| `packages/protocol` | TypeScript + Zod。导出桥接协议、Manifest、`defineKomaApp`、原生预设编译器、多世界书加载/投影与 `recap` 分幕契约；浏览器入口零 Node 依赖。 |
| `packages/server` | Hono + `@hono/node-server` + Node 26 `DatabaseSync`。持有十四表账本、包加载与 SHA-256 校验、世界书库、全局模型仓、SSE 推送与取消信号。 |
| `packages/workbench` | Vue 3 + Vite + 原生 CSS Tokens。承载全视口游戏底座、黑曜石抽屉、StageDeck、分幕卡片、模型中心与（待接入的）启动器大厅。 |

### 6.2 全局模型中心与启动器接口

**全局模型中心（已落地）**：宿主独占供应商池与密钥，存放在实例数据根 `settings/models.json`（POSIX `0700/0600` 原子替换），跨作品/会话/分支共享，不随存档回滚。执行受理时冻结模式、修订号与私有绑定，单次执行内的委派与修复不换源；留证只记公开的 `providerId / protocol / modelId`，严禁任何接口、日志、SSE 或检查点泄漏明文 Key。[配置仓](../packages/server/src/model-settings.ts) · [HTTP 接口](../packages/server/src/http.ts)

| 已落地模型接口 | 最小契约 |
| --- | --- |
| `GET /api/settings/models` | 返回 `{ revision, mode, providers[], slots }`（`Cache-Control: no-store`）；供应商只公开 `hasApiKey` 与脱敏尾号。 |
| `PUT /api/settings/models` | 带 `expectedRevision` 原子校验并保存；Key 留空保持原值；Live 须配齐 GM 与 Writer，Fast 可空（缺省走 Writer）。 |
| `POST /api/settings/models/test` | 服务端按已存绑定或草稿探测。GM 验证原生或文本工具交付，Writer 与 Fast 验证文本响应，不落账本与配置。 |
| `POST /api/settings/models/discover` | 服务端拉取 `{baseUrl}/models` 候选列表，失败保留手动填写。 |

**启动器与多会话目录（已落地）**：
- `GET /api/apps`：扫描本地作品根，校验 Manifest 与哈希，不执行扩展 JS，返回标题、封面、版本与可用状态（区分开发 `--surface` 挂载与独立发行包）。
- `GET /api/sessions` & `POST / PATCH / DELETE /api/sessions`：多会话与分支目录、改名、逻辑删除（继承历史仍可读），通过可选 `projectSaveSummary(state)` 提供轻量 Cycle/切面/地点摘要。
- `GET /api/sessions/:sid/branches/:bid/checkpoints` 与 `POST /api/folio` 按需加载检查点。历史槽位按归属、版本和检查点校验，支持读取已离开当前路径的快照。`fork: true` 显式建支。
- 会话级运行路由与 `init.entryIntent: 'title' | 'resume'` + 安全卸载接口：增量迁移现有 WAL 数据库，保留 `local` 历史字节与哈希，完整验收与剩余排期统一维护在 [双仓集成路线图](../../project-lutie/docs/hosted/integration-roadmap.md)。

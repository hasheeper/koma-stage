# Koma Stage 多世界书挂载与 Lutie 装配台
## 勘探与实施计划 · 2026-12-11

以协议 0.5.1、Lutie 0.5.0 和 4337 餐厨 Mock 存档为基线。玩家应当能看见本作挂载的每一本书，读懂当轮词条的触发原因，并核对 Writer 实际收到的文字。下列数字来自现有请求，后三节是待实施设计。

## 1. 酒馆的世界书实际怎样工作

| 官方文档确认的行为 | Koma 的对应设计 |
| --- | --- |
| SillyTavern 的 Character Lore 可绑定一本主 World Info，并额外挂载多个文件。角色卡导出时只内嵌主书。酒馆还支持全局、Persona、Chat 等来源。 | 采纳具名主书与辅助书的挂载关系。挂载主体是作品，Lutie 的三本书随同一个作品包发布。[Character Lore](https://docs.sillytavern.app/usage/core-concepts/worldinfo/#character-lore) |
| 词条的标题和关键词用于查找、触发。真正插入上下文的是 Content，正文应当脱离标题也读得通。酒馆支持常驻、关键词、向量等激活方式。 | 正文独立成句。Koma 的三种来源由作品常驻声明、当前状态、GM 显式点亮决定。书名、目录、触发原因只进装配证据。[World Info 正文](https://docs.sillytavern.app/usage/core-concepts/worldinfo/#entry-content) · [激活策略](https://docs.sillytavern.app/usage/core-concepts/worldinfo/#strategy) |
| World Info 有相对角色设定的前／后位置。Prompt Manager 把 World Info (before/after) 和 Chat History 列为各自独立的提示段。 | 沿用 `sequence[]` 里的两个世界书 Marker。实际顺序由预设决定，书目和文件夹只控制浏览。酒馆 JSON、关键词递归、向量扫描与宏沿用既定的场外转译边界。[插入位置](https://docs.sillytavern.app/usage/core-concepts/worldinfo/#insertion-position) · [Prompt Manager 列表](https://docs.sillytavern.app/usage/prompts/prompt-manager/#prompts-list) |

装配台采用 Obsidian File Explorer 的文件夹和笔记层级。书头、轮次激活计数、缩进线和原位阅读属于 Koma 的显示设计。整个视图只读。[Obsidian 官方 File Explorer](https://help.obsidian.md/plugins/file-explorer)

## 2. 两仓实码与一份实发证据

取自 4337 已提交楼层。用每页的 `contextSeq` 定位首次 `writer_request`，逐条核对世界书 Marker 的子项与送入 SDK 的 `messages[].content`。只统计两个世界书插槽。

| 本轮 | 现有世界书项 | 实际送出的空数组消息 | 具体内容 |
| --- | ---: | ---: | --- |
| 餐厨第 2 轮，自由回应 | 5 | 4 | 共同经历、相连的印象、身边的东西、已经想不起的词各占一条 user 消息。唯一非空项是“想起的词”中的光、水。 |
| 观察窗低语 | 6 | 6 | 除上述字段，还包括“这一季说过的话”。这一轮六条全部为空，六条均进入请求。 |

1. **作品投影。** `writerAssembly` 只跳过 `undefined`，其余字段一律经 `JSON.stringify({[title]:value})`。相同路径还把餐厨的“起手”对象与“身体”列表送进角色场地槽。原作已有房间陈设、物种感知、信物触感与认知脱敏，当前实现把这些事实分散在预设和字段里。[投影与序列](../src/koma-app/text-pipeline.ts#L16) · [餐厨与低语入口](../src/koma-app/director.ts#L235) · [角色视角投影](../src/llm/context.ts#L129)
2. **协议与留证。** 原生插槽子项保存 ID、标题、文本、角色和可选轮次。编译器跳过没有子项的插槽，但一段 `{"相连的印象":[]}` 已是非空字符串。现有请求与采用页保存编译条目，没有可恢复的书目、未触发词条或触发原因。[插槽编译](../../koma-stage/packages/protocol/src/preset.ts#L72) · [请求留证](../../koma-stage/packages/server/src/agent.ts#L98) · [采用页](../../koma-stage/packages/protocol/src/index.ts#L23)
3. **前端。** `nativeRows` 把两个 Marker 的子项摊成一个 `lore` 数组。世界书 Tab 与预设序列共用一组行组件，内舱直接列出 `placement / marker / role`。餐厨卡统计的是子项长度，空数组字符串也会算一项。只在 Vue 层隐藏空行会让界面与实际模型输入失去对应。[行映射](../../koma-stage/packages/workbench/src/stage-deck.ts#L71) · [页签渲染](../../koma-stage/packages/workbench/src/StageDeck.vue#L76) · [餐厨卡计数](../../koma-stage/packages/workbench/src/StageZoneCard.vue#L16)

## 3. 原生协议与每轮快照

| 对象 | 字段与约定 |
| --- | --- |
| `LoreBook` | `bookId`、`name`、`scope: 'primary' 或 'auxiliary'`、`entries: LoreEntry[]`。作品可不挂世界书。挂载时一本主书、零到多本辅书。Lutie 固定挂载下节三本。 |
| `LoreEntry` | `id`、`title`、`folderPath: string[]`、`slot: world_lore_before 或 world_lore_after`、`activation: constant / conditional / gm`、`active: boolean`、`reason`、`content`。以 `(bookId, id)` 标识词条，允许不同书使用相同标题或目录名。 |
| 装配引用 | 展开后的世界书 Marker 子项携带 `bookId + entryId`，并沿用已有的实际角色、位置与文本。角色取该次 Marker 的有效角色。压扁与 Google 角色映射后的最终角色仍以 SDK 消息审计为准。 |

**点亮与发送。** 作品在 Writer 调用前，从本分支检查点和本轮暂存的 GM 工具结果投影 `loreBooks[]`。常驻条目按适用预设装入，条件条目读房间、周期、记忆或在场物件，导演条目读明确选中的书目引用。空数组、空对象、空白文本以及脱敏后已无有效事实的动态项均保存为未触发，注明原因，送模字数为零。可选 Marker 缺席时，对应词条在该轮的有效状态为未装入，原因记为“本预设未挂载此插槽”。

**一条发送路径。** 编译器按原生 `sequence[]` 走到 Marker 时，只取该槽激活的非空 `content`，同槽按挂载书序、书内声明顺序展开。预设有意多次引用同一槽时，序列视图逐处反映真实发送，书头按词条去重汇总。角色场地和 GM 场记继续使用各自的插槽。旧的 `slots.world_lore_*` 手工生产路径由书目投影取代。装配器仍只返回 `{ entries, messages }`，四种合并和预填照常在展开之后执行。文件夹排序、折叠和筛选不会改变发送顺序。[既有编译契约](koma-stage-native-preset-plan.md#2-原生契约与编译顺序)

**两种字数。** 默认“本轮激活”只计实际入槽的唯一词条。书头的“字”是这些词条正文的 Unicode 码点数之和，沿用现有计数方法。未触发的静态设定仍可在“全部词条”中阅读公开正文，但本轮贡献为 0 字。没有事实可写的动态项保存空正文，点开只解释未触发原因。空态提示不写入 `content`。

**证据与分支。** 同一次 Writer 调用采用同一份脱敏书目快照。首次 `writer_request` 留存书目与最终报文，成功时把本轮书目连同 `entries` 写入 `WriterPage`。修复请求关联原调用，沿用实际修复报文。失败可查请求，成功楼层可离线读书。切换轮次、分叉、更新作品后，历史页直接读当时的快照。旧楼层仅显示原有证据，并注明“此轮未记录书目归属”。账本沿用现有楼层与检查点。[Writer 调用](../../koma-stage/packages/server/src/agent.ts#L84) · [历史楼层读取](../../koma-stage/packages/server/src/ledger.ts#L178)

**GM 点亮。** 建议给作品注册一个确定性工具 `activate_lore_entry({bookId, entryId})`。它只接受当场允许、声明为 `gm` 的已有词条，在当前子区状态中记下引用和轮次。相同引用重复点亮只生效一次。这个状态与当轮提交一起落盘，离场后随子区释放。第一条可用样例放在《诺伦斯风物与信物志》的“地域风物／迷雾海”。正文取公共设定“外海常年笼着以太迷雾，船只很难辨清航路”，默认显示“本场导演尚未点亮”。原有 `add_zone_note` 继续承载临时自由文本。GM 点亮也须经过 Writer 视角脱敏。[现有场记工具](../src/koma-app/director.ts#L149) · [子区状态物化](../src/koma-app/server-entry.ts#L89)

## 4. Lutie 三本书与实际送模文案

| 书目 | 目录与首批词条 | 激活和写作依据 |
| --- | --- | --- |
| **主世界书《观察舱与异种生态设定》** | `核心生理／感知` 收录胶质膜感压、眼斑辨光。`观察舱分区／04 餐厨` 收录餐桌与开放厨房，其余分区各有公开设定笔记。`成长周期` 按八个 Cycle 编排语言和记忆特征。 | 核心感知常驻。房间读实际场地，年龄只激活当前 Cycle。04 是人类生活区的编号，餐厨是该分区的一部分。把预设里重复的场地、年岁事实迁入本书，演出指令留在预设。[角色感知](../characters/lutie/profile.md#L24) · [分区原设](../lore/world.md#L255) · [场地实况](../src/llm/context.ts#L12) · [八年声线](../src/llm/prompts.ts#L13) |
| **辅助书《诺伦斯风物与信物志》** | `地域风物／诺伦斯沿岸` 收录以太与蒸汽并用的沿海生活背景。`地域风物／法叶街与浅滩` 取作品已有目的地与风物。`信物／在场物件` 展示当场实际可感知的东西。 | 地域通识可常驻，具体地点、风物和信物按场地、出行或携带状态点亮。递到面前与摆在房内分别描述。未认识时只写感官，已认识后才可写名称与该视角已知的来历。[世界原设](../lore/world.md#L22) · [信物与感官底本](../src/game/outings.ts#L71) · [在场信物投影](../src/llm/context.ts#L207) |
| **辅助书《实时记忆与认知边界》** | `共同经历` 收录可追溯的共同留影与本季低语。`认知／活星与伴星` 分列想起的词、相连的印象。`认知／退潮` 收录退化失词边界。 | 投影当前分支可达的经历、活星、已依附伴星及现行失词。正向叙述继续遮蔽失词。既有规则允许在专用的负向边界中列出确需回避的词，应写成一句明确约束。失词为空时这一项送模 0 字。[经历与失词](../src/llm/context.ts#L24) · [脱敏边界](../src/llm/context.ts#L129) · [既有回归样例](../tests/koma-step2.test.mjs#L161) |

**三条正文样稿，均可脱离标题送入 Writer。**

- 餐厨设定：“露缇已经上岸，和 Yuma 坐在长木桌旁。暖灯照着瓷碟和清水杯，厨房敞开，两人之间没有观察玻璃。”
- 非人感知：“露缇用全身的胶质膜接住潮湿空气里的振动。低沉的节拍容易辨认，尖细的声音有时只剩下断续的几个音。”
- 未识信物：“Yuma 递来的浅杯里盛着琥珀色的一层，轻轻一碰就晃，有微甜的焦香。”只有对应物件实际呈上时才采用此句。没有物件时，在场信物条目保留未触发原因，Writer 收到零条消息。

投影以条目为单位写句子。共同经历适合逐行短句，词与印象适合顿号短列。身体、工况与导演简报等仍属 `character_and_scene` 的当轮数据也改为自然语言，避免同类 JSON 经相邻插槽绕回。世界观背景只提供作者可用的设定，角色能说出的词仍受本轮认知约束。“全部词条”使用可公开的标题、目录、原因和正文，未识物件的真名、别名、模板 ID、潜在概念仅留在原有 GM 视角。结构化对话历史、玩家逐字输入与作品输出 Codec 各有自己的格式，测试应精确定位世界书和场地消息。[双视角信物](../src/llm/context.ts#L82) · [历史序列](../src/koma-app/text-pipeline.ts#L67)

## 5. StageDeck 阅读路径与施工切片

顶部保留“预设序列｜世界书｜GM 场记”及切轮控件。在世界书页内左侧加一行分段筛选 **本轮激活 (N)｜全部词条 (M)**，默认激活。三本书头始终可见，依次显示书本 SVG、书名、主／辅助世界书微章、激活数／总数和本轮字数。零激活的书仍保留书头。切换到“全部”可读灰态叶子与原因。

书下按 `folderPath` 各段逐级共用目录，空路径的词条直接挂书下。书与文件夹独立开合，文件夹采用 12px SVG 折角、1px `#2a2a2a` 缩进线，有激活后代时点亮微点。叶子以实心／暗空心点区分状态，右侧显示“常驻／条件触发／导演点亮”和字数，未激活显示“未触发”。展开后同一行中文属性如 **角色设定前 · 当前场地为餐厨 · 用户消息**，下方直接排正文。未触发的叶子标注“本轮未发送”，角色显示为未发送或明确标作槽位声明角色。可用 Tab、Enter 或空格操作每个开关，保持焦点可见和 `aria-expanded` 同步。沿用 448px 石墨抽屉、13px 正文、12px 附注和既有 SVG 图标。[现有页签与键盘控制](../../koma-stage/packages/workbench/src/StageDeck.vue#L43) · [现有折叠原语](../../koma-stage/packages/workbench/src/shared/ui/StageAccordion.vue)

| 顺序 | 施工位置 | 可判定的完成条件 |
| --- | --- | --- |
| 1 · 契约与组装 | `packages/protocol/src/{preset,index}.ts`，宿主 `agent.ts` | 一本主书与两本辅书可同时挂载。两个书内同名词条有各自引用。四种合并下只发送激活正文，空项或缺槽产生零文本、零分隔符。预设序列仍能从子项追到所属书。 |
| 2 · Lutie 作者设定与投影 | 新建 `src/koma-app/lorebooks.ts`，接入 `text-pipeline.ts`、`director.ts`、`server-entry.ts` | 餐厨、观察窗、换房、跨 Cycle、无物件、未识／已识物件、退潮失词、GM 点亮各有确定性样例。断言世界书正文为自然语言，空集合连消息都没有。逐项核对书目与场地槽，每一份事实只发送一次。 |
| 3 · 证据与书树 | `WriterPage` 与旧楼层回读，`StageDeck.vue`、`stage-deck.ts`、`StageZoneCard.vue`，新增世界书树组件 | 三页共用同一轮快照。预设 Marker 统计本槽实发项，书树统计具名词条，主区卡显示本轮激活词条数。失败请求可单独审计，修复、A → B → A 和旧楼层不会误用今天的书目。 |
| 4 · Mock 实机交验 | 扩充 `preset.test.ts`、Lutie 作品测试、`zone.test.ts`、`reader.test.ts`、`zone-ui.ts` | 逐项比对当轮 `messages[]` 与激活正文。1440×900、390px 两档验证折叠、筛选、切轮与窄屏换行。浏览前后 `checkpointId` 相同，分支 B 的识物或导演点亮不会出现在 A。 |

**交验画面**取 4337 的真实 Mock 楼层。进入餐厨第 2 轮的“本场装配台 → 世界书”，保留三本具名书头在同一屏。展开主书“观察舱分区／04 餐厨”及一条设定笔记，其余目录收起。截图须同时可见激活筛选、主辅徽章、目录导引线、中文触发理由与完整短段落。再用“全部词条”核对至少一条未触发词条和 0 字，并在执行审计中确认这条内容没有发送。

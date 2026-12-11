# Koma 原生 Writer 预设组装：实码勘探与实施计划

2026-12-11 · 已按最终拍板修订，代码待实施。场外 Agent 将外部预设转成 Koma 原生预设和纯数据双轨规则。宿主与唯一接入作品 Lutie 同步采用 `sequence[]`。原生酒馆文件的读取、选组、预览、宏求值和插件执行均留在产品之外。[架构规范](koma-stage-architecture-draft.md) · [样本勘探](koma-stage-sillytavern-preset-review.md)

## 1. 当前调用链与差距

餐厨和低语都进入宿主的 `writer()`。它先调用作品 `projectWriter()`，由 Lutie 的 `writerAssembly()` 组出消息，再使用 `modelRunner` 提供的模型调用 `generateText()`。成功时记录 `writer_result`，提交时保存采用稿、楼层与游戏交付物。工作台读取该分支可达楼层与 journal。四项原生能力中，没有一项已经贯通声明、执行与逐项核对。

| 核对项 | 当前实码 | 施工落点 |
| --- | --- | --- |
| ① 单一序列与 Post-History | `assemble` 分别收集前缀、历史插入项和 suffix，最后固定追加当轮 user。独立历史后置段没有通用声明位置。 | 作品提供有序原生数据，宿主只编译一次。餐厨和低语复用同一实现。[组装器](../src/koma-app/text-pipeline.ts#L12) · [低语与餐厨入口](../src/koma-app/director.ts#L240) |
| ② 三种位置 | 已有按历史消息数回数、超界钳到开头和同条 user 尾锚。缺少同深度 `order`；旧快照对位置直接 `String(p.placement)`，对象位置无法完整留证。 | 协议用可辨识的位置类型，编译时同时记录声明深度、有效深度和挂载目标。[实际写法](../src/koma-app/text-pipeline.ts#L50) · [旧快照 schema](../../koma-stage/packages/protocol/src/index.ts#L13) |
| ③ 六个 Marker 与双轨 | 世界书字段目前合成一条 user JSON，GM 场记固定插在历史前。作品已有脱敏投影、结构化历史、按模式的格式说明与 decode。`clean(raw)` 传空规则数组，阅读块直接从解析结果生成，Hosted 尚无可发布的双轨规则接口。 | 拆分脱敏字段的归属；把格式与 codec 锁在同一作品版本。纯数据规则分别作用于历史副本和阅读副本。[组装与投影](../src/koma-app/text-pipeline.ts#L47) · [清洗](../src/koma-app/text-pipeline.ts#L94) · [房间投影](../src/llm/context.ts#L216) |
| ④ 合并、预填与报文 | 现有 `WriterPreset` 由作品直接交付 `messages[]`，格式修复另组请求。中间件的 `model_start` 记录 SDK 处理过的 `params.prompt`。 | 替换作品输入契约。在调用 AI SDK 前记录实际传入的最终 `messages[]` 与合并、预填元数据。修复请求仍单独留证。[协议](../../koma-stage/packages/protocol/src/index.ts#L178) · [Writer](../../koma-stage/packages/server/src/agent.ts#L69) · [模型中间件](../../koma-stage/packages/server/src/models.ts#L120) |
| 装配台与旧楼层 | 现有三个页签与原位展开可用，但依据消息文本回推挂载，遇到重复内容和整包压扁就失去条目身份。 | 新楼层保存本轮展开条目。读取 SQLite 旧楼层时按可用字段展示，缺失的新字段留空。[序列视图](../../koma-stage/packages/workbench/src/stage-deck.ts#L71) · [三个页签](../../koma-stage/packages/workbench/src/StageDeck.vue#L17) · [楼层回读](../../koma-stage/packages/server/src/ledger.ts#L193) |

**既有离线勘探。** 仓内锁定的 AI SDK 6.0.343 的 Google 适配器会拒绝中段和后置 system。四种适配器在离线样本中均能构造含末尾 assistant 的请求。施工按下节规则处理 Google 角色和预填，验收直接检查 SDK 入参。[适配器入口](../../koma-stage/packages/server/src/models.ts#L58) · [依赖锁](../../koma-stage/pnpm-lock.yaml)

## 2. 原生契约与编译顺序

`packages/protocol` 用 Zod 声明唯一的 Writer 作品输入。预设头含版本、`presetId / codecRef / sequence[]`，可配置逻辑模型档、显示密度、`mergePolicy`、角色包裹、分隔符和 `assistantPrefill`。Lutie 同步切换，调用方统一提供原生预设、已脱敏的插槽数据和当轮输入。

**编译器只返回 `{ entries, messages }`。** `entries` 是按实际挂载顺序展开的条目与插槽，保存各自的 ID、标题、角色、位置和文本。`messages` 是最终交给 SDK 的消息数组。StageDeck 直接读前者，执行审计直接读后者。两者按同一次 Writer 调用关联，无需到合并字符串内查找或计算字符偏移。

1. **绑定插槽。** `world_lore_before / world_lore_after`、`character_and_scene`、`gm_notes` 按声明挂载本分支的可见数据。未声明的可选 Marker 直接跳过。已声明但无内容的槽可显示 0 项，不发空消息。`chat_history` 末端放当轮输入及尾锚，轻量预设省略历史槽时，将当轮输入及尾锚放在默认尾位。`output_protocol` 取作品当前模式的 codec 格式，省略显式槽时由作品默认位置补入。最终保证玩家输入与作品协议各出现一次。
2. **定位与展开。** `sequence` 按声明顺序发出独立消息，历史后的相对段支持 system、user、assistant。`in_chat {depth, role, order}` 只数裁剪后的历史消息。历史长度为 H 时，插入索引为 `H − min(depth, H)`；同一索引按 order 升序，相同 order 按声明顺序。独立深度零位于当轮输入之前。`user_suffix` 按声明顺序拼进该条 user，装配台缩进标作同条尾锚。
3. **合并与角色处理。** `none` 保留各消息；`merge_adjacent_role` 合并连续同角色；`system_then_user` 将开头非空的前置系统段合为一条 system，其余内容原序合为一条 user。没有非空前置系统段时，直接得到单条 user。`single_user` 将全部内容压成一条 user。压扁时先按来源角色应用可选纯文本包裹，再用分隔符连接。仅对目标协议为 Google 的 `none / merge_adjacent_role`，在合并后保留开头连续的 system，自首条非 system 起将之后的每条 system 原位改为 user。文本和顺序照旧，发生改写时在审计中记一条说明。
4. **预填与返回。** 只要 `assistantPrefill` 非空，直接在最终数组末尾追加 `{ role: 'assistant', content: prefill }`，保留前缀原文。一律走所选适配器，无需供应商或中转站声明续写能力。返回后，前缀为空，或 `returnedText.startsWith(prefill)` 为真，取 `fullRaw = returnedText`；其余情况取 `fullRaw = prefill + returnedText`。先重组，再进入 `extractAuditBlocks`、双轨规则与作品 codec。例：预填 `<planning>`，返回从正文开始时补开标签；返回自带该开标签时只保留一份。审计保存该次的 `prefill` 和完整 `fullRaw`。首次格式校验失败时，修复请求使用重组后的完整初稿。修复响应按修复调用自己的前缀处理。现有采用稿原文的 `rawText` 保留实际返回文本的语义。

**同一份小样即可验证四种合并。** 设开头为系统文风 `S1` 和锁定协议 `S2`，世界书提供 `U:W`，历史含 `U:H、A:R`。GM 在深度 1 插入 `S:N`，当前输入为 `U:Q`，同条尾锚为 `Z`，历史后另有独立 `S:P`。下表中的加号表示按约定的分隔与包裹规则连接。此基准关闭预填与 Google 角色改写。

| 策略 | 基准消息数组 |
| --- | --- |
| `none` | `S:S1 ｜ S:S2 ｜ U:W ｜ U:H ｜ S:N ｜ A:R ｜ U:(Q+Z) ｜ S:P` |
| `merge_adjacent_role` | `S:(S1+S2) ｜ U:(W+H) ｜ S:N ｜ A:R ｜ U:(Q+Z) ｜ S:P` |
| `system_then_user` | `S:(S1+S2) ｜ U:(W+H+N+R+Q+Z+P)` |
| `single_user` | `U:(S1+S2+W+H+N+R+Q+Z+P)` |

Google 的同一份 `none` 样本保留开头 `S1、S2` 的 system 角色，将 `N、P` 原位改为 user。以上四种策略若配置了非空预填，均在各自结果末尾另加一条 assistant。

## 3. 实施顺序与各步验收

| 切片 | 交付及责任文件 | 完成条件 |
| --- | --- | --- |
| **1 · 协议与纯函数** | `packages/protocol` 将 `sequence[]` 定为唯一预设输入，与 Lutie 的 `projectWriter` 及现有夹具同步迁移。宿主纯函数只返回 `entries` 和 `messages`。旧作品预编译输入分派直接移除。 | 逐字核对上表四行；验证历史后置角色、同深度排序、越界钳位、同条尾锚。空系统前缀的双消息策略得到单一 user，缺可选槽的低语照常编译，玩家输入与作品协议各一份。 |
| **2 · Lutie 与双轨** | `src/koma-app/text-pipeline.ts` 提供原生序列和已脱敏的槽位；`director.ts` 提供模式对应的格式与 codec。宿主两条 Writer 车道共用编译器。预填重组先于清洗与解析，`Prompt-Only` 只改历史副本，`Display-Only` 只改阅读副本。 | 低语、开场、续演、告别分别走实际入口。Mock 覆盖无预填、仅返回续文、已回显完整前缀三种返回；预填开标签的样本可正常解析。格式修复核对完整初稿、独立请求与采用稿，GM 结算和五个锁定文件做既有回归。 |
| **3 · SDK 入参与执行证据** | 在 `packages/server/src/agent.ts` 调用 AI SDK 之前，将本次实际传入的最终 `messages[]` 连同 `mergePolicy`、`prefill` 记入现有 journal。Google 发生角色兼容时附一条说明。响应关联同一次调用的 `fullRaw`。证据终点是 SDK 入参，不拦截 fetch 或采集供应商 HTTP body。 | 用 SDK 调用替身逐项比对实际入参与留证数组。覆盖 Google 的两种保留分段策略、多个前置 system、中段及后置 system、其他协议原序、可选预填，以及异常与修复归属。远端报错沿用既有错误审计。 |
| **4 · 装配台与旧楼层读取** | `StageDeck.vue / StagePromptRow.vue` 读本轮 `entries`；`StageDebugDialog.vue` 显示同次调用的最终 `messages[]`。三个页签与原位展开沿用现有界面。SQLite 旧楼层的新字段按可选值读取。 | 验收历史前后相对段、有效深度、空槽和缩进尾锚。即使 `single_user` 合并为单条，同文条目仍在各自卡片中显示。审计可看合并数组与预填；旧楼层能打开，缺项留空。复验 A → B → A、失败未落楼、390 / 1440px Mock 预览，浏览不推进 head。 |

首个施工交件为四种合并样例及对应的两份编译输出。三份外部预设只留作场外创作参考。[Lutie 适配规范](lutie-koma-stage-adapter-draft.md) · [装配台规范](koma-stage-frontend-style-draft.md)

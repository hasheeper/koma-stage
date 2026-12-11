# Koma Stage 与 SillyTavern 聊天补全预设兼容性勘探

2026-12-11。三份样本均采用 **SillyTavern Chat Completion 完整预设**的文件结构。顶层同时保存生成设置、提示段定义、分组顺序与扩展配置。Koma 当前能展示本轮 Writer 实际收到的消息，Hosted Writer 的提示段仍由作品代码组装。此处核查的是文件结构、现有代码和可验证的兼容边界。样本只按 JSON 数据读取，未运行其中脚本或正则，也未调用模型。[酒馆完整预设导出](https://github.com/SillyTavern/SillyTavern/blob/release/public/scripts/openai.js#L4849) · [Koma Writer 契约](../../koma-stage/packages/protocol/src/index.ts#L178)

## 三份文件实测

“入列”和“启用”均取全局组 `character_id = 100001` 的 `order[]`，启用数包含插槽。最后一列是把原文件直接传给 Lutie 现有 `extractCleanStPresetPrompts()` 得到的文本段数。

| 文件 | 定义 | 入列 | 启用 | 启用的 Marker | 启用的 In-Chat | 正则规则（启用 / 总数） | 现有函数提取 |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| Kemini Aether-fr-3.72.(1).json | 100 | 86 | 36 | 8 | 1 条，`@D2 · SYS`，order `-100` | 14 / 18 | 17 |
| Izumi 0629(1).json | 204 | 173 | 52 | 8 | 0 | 16 / 26 | 19 |
| Meowssiah_1.9.12(1).json | 54 | 52 | 36 | 8 | 0 | 8 / 14 | 0 |

三份全局组的引用都能找到唯一定义。定义库中各有 14、31、2 项未入列。Izumi 有 25 项的定义级 `enabled` 与顺序组开关不同，16 项在定义中关闭却在全局组启用。Meowssiah 同时带有空的 `100000` 组和有 52 项的 `100001` 组。酒馆的 Chat Completion 默认配置指定全局组 `100001`，并用匹配的组读取顺序。[全局组选取](https://github.com/SillyTavern/SillyTavern/blob/release/public/scripts/openai.js#L697) · [按组查找](https://github.com/SillyTavern/SillyTavern/blob/release/public/scripts/PromptManager.js#L1207) · [按条目开关和生成类型收集](https://github.com/SillyTavern/SillyTavern/blob/release/public/scripts/PromptManager.js#L1517)

## 酒馆如何解释这份文件

1. **顺序骨架。** `prompts[]` 按 `identifier` 定义条目，`prompt_order[].order[]` 依次引用它们。相对条目可位于历史之后。三份全局组在 `chatHistory` 后分别还有 10、15、20 个启用引用。把启用提示统一堆到开头，会改变这三份样本的含义。
2. **动态内容。** 三份都启用了相同的八个 Marker，且八项正文均为空。它们是 `worldInfoBefore`、`worldInfoAfter`、`personaDescription`、`charDescription`、`charPersonality`、`scenario`、`dialogueExamples`、`chatHistory`。这里保存的是插槽身份及顺序。激活哪些世界书条目取决于当次会话，历史槽里的各条消息也保留各自角色。导入预览应能在尚无游戏上下文时展示空插槽。[Prompt Manager](https://docs.sillytavern.app/usage/prompts/prompt-manager/) · [世界书插入位置](https://docs.sillytavern.app/usage/core-concepts/worldinfo/#insertion-position)
3. **深度与角色。** `injection_position = 0` 或缺省表示相对顺序，`1` 表示 In-Chat。Izumi 有 202 项带 `injection_depth: 4`，全部采用相对位置；Meowssiah 有 5 项写了深度 0，也全部采用相对位置。Kemini 才真正启用了一个深度 2 的系统段。同一深度还要处理 `injection_order` 和角色；酒馆可合并同深度、同优先级、同角色的内容。Lutie 的 `current-user-suffix` 则明确拼进同一条 user 消息，不能用它通译酒馆的 In-Chat 深度 0。[位置与深度](https://docs.sillytavern.app/usage/prompts/prompt-manager/#depth) · [酒馆实际注入代码](https://github.com/SillyTavern/SillyTavern/blob/release/public/scripts/openai.js#L822)
4. **运行时依赖。** Kemini 和 Izumi 的启用文本使用 `setvar/getvar`，Izumi 还引用最近一条玩家消息。Meowssiah 使用 `user`、`char`、`lastUserMessage` 等宏。三份都有 `extensions.regex_scripts`；规则还区分送模和 Markdown 展示等用途。Kemini、Meowssiah 均带启用的 Tavern Helper 脚本与 SPreset ChatSquash；Meowssiah 另启用了最终请求处理。因此，仅凭声明顺序可以核对预设作者的排列，精确复现某轮请求还需要同样的角色、世界书、历史、变量和实际启用的扩展环境。[宏](https://docs.sillytavern.app/usage/core-concepts/macros/) · [正则阶段](https://docs.sillytavern.app/extensions/regex/)

## Koma 实码差距

| 当前入口 | 已有行为 | 用三份样本能看到的缺口 |
| --- | --- | --- |
| Lutie 文风提取函数 | 取第一个带 `order` 数组的组，按引用取正文，经内容与角色过滤返回 `{name, content}`。源码调用点在解析测试。 | Meowssiah 的空数组先命中，结果为 0。用同一函数在内存中单独选 `100001` 组后得到 24 段。即便组选对，结果也不保留 Marker、角色和注入规则。[函数](../src/llm/preset.ts#L207) · [调用点](../tests/llm-parser.test.mjs#L156) |
| Lutie Hosted Writer | 从内置预设与作品投影组装固定前缀、按历史深度插入的消息、当轮 user 尾锚。世界书投影目前汇入一条消息。 | 尚无按外部 Prompt Order 展开任意相对段与八类 Marker 的生产入口。特别是历史之后的普通提示和世界书两个不同锚点。[组装器](../src/koma-app/text-pipeline.ts#L12) · [作品实参](../src/koma-app/text-pipeline.ts#L47) |
| Koma 装配台 | 按该次 Writer 的 `toolCallId/contextSeq` 读取实发证据，再与 `StageDeck.layers/lore/injections` 匹配并展示。 | 能回答“这一轮发了什么”。外部文件中的禁用段、空 Marker、变量与扩展依赖还没有独立的声明模型；某条历史报文也不能反推出完整预设文件。[证据读取](../../koma-stage/packages/workbench/src/writer-evidence.ts#L4) · [序列投影](../../koma-stage/packages/workbench/src/stage-deck.ts#L71) |

## 已定的产品边界

三份文件只用于创作期场外 Agent 转译。样本计数记录原材料特征。Koma Stage 不加载或预览原生酒馆 JSON，不运行酒馆选组逻辑、宏引擎与第三方脚本。前述提取函数的空组行为保留为历史勘探事实，未列入宿主施工。发布给作品的是经过核对的原生 `sequence[]` 及纯数据双轨规则。运行时验收以原生插槽、深度和后置段、四种消息合并、可选预填及执行证据为准。[原生预设实施计划](koma-stage-native-preset-plan.md)

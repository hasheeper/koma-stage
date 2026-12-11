# Koma Stage 宪章更新与双仓实码核对

2026-12-11 初核（0.4.1 基线）。范围为 Koma Stage 宿主、正式 Workbench、4337 设计稿及 Lutie Hosted 适配。本次核对以源文件和已有测试的断言为依据。文中「3.0 宪章」沿用本轮讨论简称。磁盘上的最高宪章题签为 v1.0，架构与适配稿为 v2.0，前端规范为 v0.8。协议包已到 0.4.1，适配稿把本轮目标列为 0.5.0。[文档索引](README.md) · [协议版本](../../koma-stage/packages/protocol/package.json) · [适配目标](lutie-koma-stage-adapter-draft.md#step-3--餐厨单房间主代理闭环040-基线与宪章对齐升级050)

## 0.5.0 第 1、2 步交验

4337 现运行正式 Workbench 和真实 Lutie 作品包，演出由确定性 Mock 生成。主区和子区的截图来自同一分支、同一检查点。以下历史差距表记录升级前的基线。

- 单场身份、轮号和继承的场记进入不可变检查点；本轮采用稿、可选初稿、实际装配与请求事件引用随可达楼层读取。A、B 从同一轮分出后各自续演，合上 A 的手记后 B 仍可继续。
- 主区只显示一次入场与一张入口卡。子区直接从开场读起，两轮四幕完整，第二轮场记可直达该轮装配。单轮脚标悬停或键盘聚焦才显示，格式修复微显。所有阅读切换实测检查点零增量。
- 1440 × 900 下游戏全视口，抽屉 448px；390px 窄窗复验。正式字体包括 400、500、700，正文 13px，菜单行 32px。第 3、4 步待看稿后施工。

[主区](figures/koma-stage-v050/main.png) · [餐厨](figures/koma-stage-v050/zone.png) · [装配台](figures/koma-stage-v050/deck.png) · [采用稿](figures/koma-stage-v050/raw.png) · [Opus 5.5 最终布局意见](figures/koma-stage-v050/opus-5.5-reading.md)

## 影响施工的变化

| 核对项 | 当前源码 | 新稿要求与调整 |
| --- | --- | --- |
| 一场戏的身份 | 主流按 execution 排轮，每轮的 `TurnOutputs` 为每份 `scene` 回复画入口。阅读器只保存本次选中的一份回复，切支或开合抽屉会清空选择。 | 开房确定唯一 `zoneId`，一个世界检查点最多一个激活场景。入场、对话、离场共享场景身份。主区只出现一张卡，场内按 `zoneTurn` 连读。拉开抽屉默认到活跃现场，手动返回主区可继续看导演记录，杀青后回到主区。[宪章 §三](koma-stage-design-philosophy.md#三-拓扑与空间主区导演流--单激活精品小酒馆子区) · [逐轮入口](../../koma-stage/packages/workbench/src/TurnOutputs.vue#L16) · [阅读器](../../koma-stage/packages/workbench/src/SceneReaderLayout.vue#L7) |
| 阅读、原文和上下文 | Lutie 的低语与餐厨都声明 `publication.format='json'`。宿主保存解码后的 `value`，阅读器将它重新序列化，复制的也是这串 JSON。模型中间件另有实际请求和响应事件。 | 默认按作品 `Display-Only` 呈现全部文学段落和 cue。每轮可看进入清洗前的 Writer 正文与当轮实发上下文。结构化值进审计，长代码块沿用限高、内部滚动和完整复制。保留玩家来源、显式发布的 Agent 答复、未提交的演出只留 Trace 三条边界。[发布声明](../src/koma-app/director.ts#L217) · [当前复制源](../../koma-stage/packages/workbench/src/public-output.ts#L7) · [请求与回包](../../koma-stage/packages/server/src/models.ts#L120) · [界面契约](koma-stage-frontend-style-draft.md#子区双轨呈现忠于原文与回复归属) |
| 本场装配台 | 作品已有分层提示拼装、感官投影和可查阅工具。传入 Writer 的是编译后的消息。工具清单没有追加本场规则的入口，账本也没有按轮保存的装配台。 | 从同一次 Writer 组装中记录实际预设层、已脱敏的状态世界书和带来源轮次的 GM 注入。GM 可按需追加规则，Writer 继承当前分支、当前轮可见条目。旧轮重放显示当时与请求相符的配方。[消息组装](../src/koma-app/text-pipeline.ts#L32) · [工具清单](../src/koma-app/director.ts#L138) · [装配台契约](koma-stage-architecture-draft.md#钩子-2--子区装配台分层预设--状态世界书--gm-动态注入) |
| 谁能结束场景 | 导演任务书明确让 GM 判 `continue / close`。解析器拒绝与预判不符的返回，作品随后写入 `closingDecisionId`。宿主从 pending 状态发起后台执行，生成可绕过同支队列，仅提交再排队。 | Lutie 默认弹性串行，开场与自由回应经 GM，确定意图和低语可直达 Writer。Writer 的休止建议只亮书签，玩家可继续输入或主动离场。全量串行时每轮先经 GM，双方独立建议一致才亮书签。玩家确认离场后才启动同支事后结算，旧挂载恢复仅续办已确认的结算。[导演任务书](../src/koma-app/SKILL.md#L7) · [解析器](../src/koma-app/text-pipeline.ts#L69) · [物化](../src/koma-app/game-actions.ts#L68) · [后台执行](../../koma-stage/packages/server/src/ledger.ts#L285) |
| 结算与记忆 | 场结算工具接收一份提议，`settleSlice()` 追加一条本场留影，`recall_snapshots` 检索现有数组。主区当前能显示一组状态差文字。 | 玩家离场后由 GM 按语义切出一至多个分事件，各自有轮次范围、留影和实际生效变化。整场合并守门、结算一次。每个分事件与独立短场景平权检索、折叠，主区曲目可定位真实首轮并从其世界检查点分叉。[现有结算工具](../src/koma-app/director.ts#L120) · [留影写入](../src/game/engine-v3.ts#L474) · [检索](../src/llm/gm-tools.ts#L34) · [适配约定](lutie-koma-stage-adapter-draft.md#3-单激活子区生命周期事后赋权分幕结算终局与真折叠) |
| 低语与异步旁路 | 宿主有分支队列。低语输入框只在 `input` 状态显示，发送后进入 `sending`，桥在发送命令时取 head。正式抽屉仍可渲染 `emitted / dropped_stale` 脚标。 | Hosted 输入层可连录三句，分支 FIFO 一句完成提交后才给下一句绑定新 head；切换挂载时作废旧队列。保留正式低语的 compact 聚合、单句执行和落盘。旧旁路记录仅供历史审计，当前阅读流取消脚标。[输入状态](../prototype/js/whisper.js#L32) · [桥接命令](../src/hosted/bridge-client.ts#L170) · [旧脚标](../../koma-stage/packages/workbench/src/StageStream.vue#L220) |

## 文档与实码之间还需钉牢的边界

1. **表数与分叉可见性。** 架构稿的七表是 0.4.0 历史基线。当前 DDL 有八张，新增的 `branch_public_reads` 用于继承已发布的只读答复，`zones / sub_episodes` 尚未建表。单激活约束落在当前世界检查点上。若直接覆盖共享 `zones.status` 或用 `zoneId + zoneTurn` 跨支唯一，A 在第 17 轮关闭场景会污染从第 5 轮分出的 B。建议用不可变检查点记录激活状态，让索引、注入、分幕及其轮次位置都按 head 的可达谱系查询。沿用现有 fork 指向源检查点的机制。[当前 DDL](../../koma-stage/packages/server/src/database.ts#L49) · [谱系读史](../../koma-stage/packages/server/src/ledger.ts#L157) · [分叉](../../koma-stage/packages/server/src/ledger.ts#L397)
2. **格式修复后“原文”究竟是哪一次。** 已有证据按角色和工具关联，但提交的 Writer 结果只存解析值与调用元数据。建议楼层显式关联首次 Writer 尝试和最终通过校验的尝试，可直接复用各自的事件序号。定案为默认显示最终通过校验的采用稿；发生修复才另列初稿和修复提示。上下文页显示原 Writer 请求，修复提示随修复记录查看。旧楼层缺失可信证据时显示「原文未留存」。展示、复制和打开装配台都不增加检查点。[修复及结果写入](../../koma-stage/packages/server/src/agent.ts#L93) · [旧楼层读取](../../koma-stage/packages/server/src/ledger.ts#L175)
3. **弹性与全量分开验。** 宪章 §五的雨夜示例演示双模型共振，适用于一切实际经过 GM 的场内轮次；Lutie 适配表的固定选项直达 Writer 属于弹性条件。文档宜把测试样本的模式写上。自由输入“晚安”与点告别选项都可以顺应语气，只有点「合上手记」或常驻离场控件才改变场景状态。禁止抢拍和中断恢复并不冲突，恢复依据是已落盘的玩家离场确认。[休止语义](koma-stage-design-philosophy.md#1-休止建议权与双模型共振废除-ai-强行关门权) · [入口车道](lutie-koma-stage-adapter-draft.md#4-子区装配台双轨-textpipeline休止建议权与-fifo-低语记账) · [启动器恢复](koma-stage-launcher-plan.md#3-第二份交付--大厅及分支直达)
4. **分事件与“幕”用不同的锚点。** Writer 一轮可以有多个 beat，GM 散场后定义的一个分事件可以跨多轮。守门层先按起点排序，将轻微漏轮和重叠吸附缝合为连续、无重叠的 1..N；保存边界楼层或检查点。点击「定位该幕」只跳转阅读，从该轮「分叉」才改世界线。成长、退潮和离场消耗都不能因分出三幕而执行三次。[十七轮示例](koma-stage-design-philosophy.md#五-完整标杆场景推演雨夜餐厨的十七轮长谈) · [整场守门](lutie-koma-stage-adapter-draft.md#3-单激活子区生命周期事后赋权分幕结算终局与真折叠)
5. **字号与设计稿的证据。** 初核时稿件规定正文 14/22、元数据 12、顶栏 48px、抽屉 448px。正式包的 Koma Rounded 仅声明 400；4337 设计稿曾单独验证真实 400/500/700。正式菜单另有 15/22、行高至少 38px 的可读性调整。定案为正文与气泡 13px、工具与脚标 12px、菜单 32px。跨预览与正式构建核对实际中文字形、字重和可点击高度。先对齐两处构建的中文字重，将长 JSON 的限高与内部滚动用于审计面板。样式稿 §2.3 将玩家来源写作提案，协议 0.4.1 与正式流已实现，应更新实况标记。场外指导仍是预留入口。[样式尺度](koma-stage-frontend-style-draft.md#22-颜色字体与阅读密度) · [预览字体核对](koma-stage-frontend-style-audit.md#4337-模型配置与整窗排版复核2026-12-10) · [正式字体](../../koma-stage/packages/workbench/public/fonts/index.css) · [菜单](../../koma-stage/packages/workbench/src/style.css#L248) · [来源协议](../../koma-stage/packages/protocol/src/index.ts#L44)

## 建议交付顺序

1. **先贯通一场两轮和一次分叉。** 在 0.4.1 的三条车道、不可变检查点、CAS 与执行日志上补场景身份、场次内轮号、装配来源和 Writer 尝试引用。用同一场餐厨的开场与续演验证一张入口卡，两轮各自对应一个检查点。A → B → A 核对场次、注入、当前轮和已发布答复。保留旧存档原字节与哈希。
2. **用这两轮重做主区与子区。** 主区保留玩家进房行动、导演记录和唯一场景卡。子区采用 ASK 连续阅读，玩家来源、全部对白、cue、Stage Deck、原文与上下文来自同一个已提交轮次。兼顾激活后自动进入、手动返回、取消后的错误就地保留。在 1440 × 900 和 390px 窄窗复核字重、滚动、焦点与全屏 iframe 的零几何增量。
3. **接玩家终审与散场分幕。** 调整 Hosted 任务书、codec、物化、排队与前端按钮。先验“建议后继续聊”和“主动离场后只结一次”，再验短聊一幕与长聊多幕、结算失败重试及挂载恢复。保留 Standalone 原有时序。
4. **用新断言交验，再进入 Step 4。** 把现有“进入一条回复并读取完整 JSON”的成功条件移至二级审计。Step 3 以同场多轮、文学正文、真实原文、装配和玩家终审交验。Step 4 用 17 轮餐厨检验分幕定位与第 5 轮分叉，另验三条低语 FIFO 和第 42 切面实际请求的摘要消费。4337 的样例和截图只作视觉参照，正式证据来自同一份已提交楼层。[正式页面旧断言](../../koma-stage/tests/dining-ui.ts#L185) · [设计稿旧断言](../../koma-stage/packages/workbench/design/v07/check.ts#L81) · [新版验收顺序](koma-stage-frontend-style-draft.md#4-看稿顺序与验收证据)

# Koma Stage 工作台与 Agent 界面规范（v0.9 · 蓝宝石背透与宪章对齐）

> **最高宪章**：本文视觉结构与交互细则一律服从 [Koma Stage 叙事微内核设计哲学与交互宪章（v1.0 定稿）](design-philosophy.md)。启动器与分支图 1:1 物理复用 RP `a262cfc` 源码样式与布局常量；抽屉、主区导演流与连贯小酒馆子区 1:1 物理复用 Koma Image `d057965` 的 ASK 组件结构与三档字号层级。  
> **版本状态**（2026-12-18，同步 `0.5.15` 实码）：主区唯一入口卡、单激活小酒馆子区、StageDeck 三页签与 Obsidian 风格多世界书树、事后分幕归档卡、左缘轮次时间轴（`StageTimeline.vue`）、`playerOrigin` 来源标识与全局模型中心均已落码；启动器与会话切换已接入。归档卡分列 GM 提案和守门后的生效差分，原文翻面分列模型返回与含预填的采用稿。[架构总纲](architecture.md) · [历史看稿勘探](archive/koma-stage-frontend-style-audit.md) · [双仓集成路线图](../../project-lutie/docs/hosted/integration-roadmap.md)

---

## 0. 设计题眼：机械表的蓝宝石背透（Sapphire Caseback）

一块好的机械表有两面。正面的表盘给佩戴者看时间；翻过来，蓝宝石后盖透出机芯，擒纵、游丝和齿轮咬合，给懂行的人看时间是怎么被造出来的。后盖不是维修舱门，而是第二张表盘。

Koma Stage 的主窗就是这块表：

| 一侧 | 意象 | 本质 | 不可破的契约 |
| --- | --- | --- | --- |
| **底层 · `100vw × 100vh` 游戏底座** | 感性的「光与水」 | 游戏铺满视口，收起工作台即可看到零打扰的纯粹舞台；休止建议仅在边缘浮起非侵入式微光书签，绝不锁死输入框 | 宿主操作带来的缩放、位移与 `resize` 增量为 0（§1.1） |
| **右侧 · `#1b1b1b` 黑曜石浮层** | 理性的「精密机芯」 | 第四面墙外的主区导演工作手记与单激活透明小酒馆子区，从服务端账本投影，不寄生游戏 DOM | 实色直边、运行时 `blur()` 为 0，覆盖而不挤压（§2.2） |

两侧是同一块表。主区展示宏观因果与散场曲目单，激活子区承接一整场连贯对话与透明配方，可视化[架构总纲 §2 交付物因果链](architecture.md#2-控制反转一切游戏推进都是-agent-的主动交付物)：

| 齿轮 | 抽屉里看到什么 | 数据来源 |
| --- | --- | --- |
| ① 玩家触发了什么 | 手打、选项与行动都以右侧气泡回显；渠道与方式保留在楼层 `playerOrigin` 与执行审计中 | `floor.presentation.display.playerOrigin` |
| ② 导演翻阅了什么、装配了什么 | 工具行按实际调用从「正在查阅星图…」原位长成「已查阅星图 · 已更新子区场记」；更多菜单首项打开 **本场装配台（Stage Deck）** 即见原生预设序列、多世界书树与 `GM 第 N 轮注入` | Trace `execution_events` + 当前楼层装配快照 |
| ③ 写手呈上了哪几幕文学现场 | 一整场戏收敛在同一子区，默认经 **`Display-Only`** 渲染连续旁白和对白；单轮脚标一键切换 **`[ </> 原文 \| 上下文 ]`** 看真实 `rawText` 与实发上下文 | 已提交楼层 + 双轨变换规则 + 采用稿 `rawText` |
| ④ 散场如何赋权、何处可分叉平行宇宙 | 杀青退回主区后，唯一场景卡下呈黑胶曲目单式分事件列表（`[定位该幕 ›]` 精准滑入子区 `#startTurn`）；任意可恢复检查点脚标可「从此处分叉」 | `recap.episodes[]` 分幕锚点 + `canFork && featured` |

工具行只按本次执行**实际发生**的调用生长，绝不预画固定工序。判断一版抽屉是否达标，先问一句：**一个没看过源码的人，能否只靠这块后盖说出「刚才那一幕为什么会这样演、配了哪些词条、从哪一轮可以改写」？**

---

## 1. 全视口游戏、右侧浮层和独立副窗

### 1.1 主窗口几何契约

运行态游戏 `iframe` 恒定 `100vw × 100vh`，与宿主浮层同级挂在视口根下，祖先无变换；顶部与侧面预留均为 0。抽屉关闭动画期间设 `inert`，结束后设 `hidden`。

```css
.game-frame {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  border: 0;
  display: block;
}
.workbench-overlay {
  position: fixed;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}
.workbench-trigger, .inspector-drawer { pointer-events: auto; }
.inspector-drawer {
  position: absolute;
  inset: 0 0 0 auto;
  width: min(448px, 100%);
  box-sizing: border-box;
  background: #1b1b1b;
  border-radius: 0;
}
```

| 对象 | 实现约定 | 可观察结果 |
| --- | --- | --- |
| 游戏底座 | 固定原点 `(0,0)`、无边框、持续挂载，抽屉开关不改其父级布局、宽高、`src` 或 Vue `key`。 | 1440 × 900 下开关抽屉与动画中间帧的游戏外框、舞台矩阵、HUD 坐标及 `resize` / Rig 重挂载增量均为 0。 |
| 收起态胶囊 | 仅边缘微胶囊响应点击（Lutie 默认右缘 `top: 68%` 窄侧耳，避开三圆钮与 VIEW 晶核）。纯玩态彻底隐藏胶囊及其热区。 | 临时隐藏后仍可由快捷键唤回。 |
| 展开态抽屉 | 右侧不透明实色 `#1b1b1b` 直边覆盖，桌面默认 **448px**，窄窗上限 `100%`（390px 复验），内部独立滚动。 | 覆盖而不挤压；不出现外层滚动条或点击穿透。 |

### 1.2 独立调试副窗（可选扩展）

从抽屉「更多」打开同 `sessionId` 的只读 Inspector 路由，复用 ASK 展示组件，不持有游戏 iframe 或写入权限；关闭仅释放订阅，主窗运行不受影响。

### 1.3 跨 iframe 快捷键与焦点恢复

握手完成且 `capabilities.inspector === true` 时启用：macOS `Cmd + \`、Windows `Ctrl + \`（`code === 'Backslash'`），跳过重复长按、IME 组合态（含 229）与可编辑控件焦点。游戏内记住焦点并经唯一 `MessagePort` 发 `ui.inspector.toggle`；抽屉打开聚焦阅读区，Esc 逐层关菜单后收起，再经同一端口发 `ui.surface.restoreFocus` 归还焦点。开关与焦点往返的数据库提交为 0。[Lutie 焦点契约](../../project-lutie/docs/hosted/lutie-adapter.md#2-工作台快捷键与焦点恢复)

---

## 2. RP 视觉参考与 ASK 界面的统一样式规范

源版本固定为 RP `a262cfc` 与 Koma Image `d057965`。

### 2.1 启动器大厅与分支谱系（复用 RP，待接正式 `App.vue`）

| 区域 | 布局与交互定案 |
| --- | --- |
| 主窗与左导航 | 整窗 `#181818`，左导航收纳「作品库」「模型与供应商」，大厅内 0 iframe、0 游戏提交；进入游戏时整套撤下。 |
| 作品库 & 详情 | 沿用 RP `HomeView` 24px 边距与中性选中态；详情列版本、校验结果、「▶ 继续最近观测」「＋ 新建观测会话」与观测会话列表（行尾「▶ 继续」直读该会话最近分支 head，点行主体进谱系）。 |
| 唯一分支谱系 | 复用 RP `BranchManagerView`，上方父子折线谱系图（节点 190 × 48px、6px 圆角），下方分支与检查点详情。读 head 直挂原支，历史点确认后原地读取，历史手动档另可选「保留原进度并分叉」。 |
| 返回路径 | 空闲时点击「← 返回启动器」直接退回；生成中或场结算待交时原位确认，确认后按当前挂载撤销执行、回收资源。 |

### 2.2 颜色、字体与阅读密度（统一色板）

| 视觉角色 | 取值与用途 |
| --- | --- |
| 表面与边界 | 窗底 `#181818`，抽屉/侧栏 `#1b1b1b`，顶栏 `#202020`，弹出菜单 `#1e1e1e`，控件 `#242424`，内凹输入框 `#151515`（聚焦 `#191919`）；1px 弱线分界，所有浮层实色零 `blur()`。 |
| 字色 | 标题 `#f2f2f2`，正文 `#c8c8c8`，字段值 `#d0d0d0`，副行与工具摘要 `#a0a0a0`，元数据 `#7a7a7a`。 |
| 选中与焦点 | 悬停 3.2% 白叠底，选中 2.4% 白叠底 + `#cecece` 2px 左侧线；常态导航、菜单勾与 `:focus-visible` 均用中性灰 `#cecece`。 |
| 状态与点光源 | 分支折线 1px（普通 12% 白 / 祖先 28% 白）；**暖琥珀 `#cda779` 仅点亮正在执行的 `AskMark` 中心格或侧耳指示**，空闲即熄。成功 `#7f9b78`，失败 `#ad7474`，均配文字与图标。 |
| 字体与实测密度 | Agent 用 Koma Rounded（400/500/700 完整字重），ID/模型/用量用 JetBrains Mono，目录用 Inter/中文系统栈。ASK 顶栏 **48px**，阅读列内距 **20px**；正文与气泡统一 **13px / 22px**，工具/脚标/底栏 **12px**，菜单行 **32px**（外圆角 10px）。气泡圆角 14px（右下 4px），轮距 30px，气泡到正文 15px，段距 11px，末段到脚标 12px。 |

### 2.3 主区导演流 ⇄ 单激活小酒馆子区 × 忠于原文

- **主区导演流**：顶栏左为 Koma 点阵与品牌，右为分支、更多、关闭（28 × 28px SVG 按钮）。入场行动在右侧气泡出现一次，其下凝结**唯一一张场景入口卡**（进行中 `正在演出 · 第 N 轮 · 回到现场 ›`，杀青后 `共 N 轮 · 查看回放 ›`，预览最近台词与装配计数）。杀青后卡下展开**黑胶曲目单式分事件归档**（`01 [#1 ~ #4] 标题 ──── [定位该幕 ›]`、留影原话、生效变更），点击 `[定位该幕 ›]` 即滑入子区精准滚动至 `#startTurn`。季末演化沿用 ASK 归档条。
- **单激活小酒馆子区**：`activeZoneId !== null` 时拉开抽屉默认停在此处，顶栏左换为 `< 主区` 返回键与场景名。首轮直接从开场幕文起笔，后续玩家输入居右；当轮新增场记或格式修复合为正文上方的一条可展开过程行。
- **双轨呈现与回复归属**（彻底废止子区正文渲染内部 JSON 代码块）：

| 视图 / 归属 | 渲染依据 | 页面行为 |
| --- | --- | --- |
| **子区默认视图（`Display-Only`）** | 已提交 `scope: 'scene'` 楼层经纯数据 `Display-Only` 规则变换 | 渲染全部连续旁白与对白，绝不截断；cue 留在单轮详情。 |
| **子区翻面（`[ </> 原文 \| 上下文 ]`）** | 同楼层采用稿真实 `rawText` 与该轮实际上下文（修复时另列初稿与修复提示） | 单轮一键翻面看一字未改的模型原输出或实发上下文，零检查点增量。 |
| **Agent 公开回复（`scope: 'agent'`）** | 未来场外指导等面向玩家的只读答复 | 左侧正文上方标「Agent 回复」，不推进游戏 head。 |
| **调用审计（`StageDebugDialog`）** | 单次 `executionId` 的完整 `Execution Evidence` | 查看结构化解析值、最终 SDK `messages[]`、`mergePolicy`、`prefill`、`fullRaw` 与真实错误栈。 |

- **玩家消息来源（`playerOrigin`，已落地）**：楼层与执行审计记录 `playerOrigin.method`（`free_text | option | action`）与可选 `channel`（如房间对话、观察窗低语、游戏操作、预留场外指导）。主区/子区右侧气泡保持极简，完整渠道与输入方式可在执行记录与左缘 `StageTimeline.vue` 预览中核对。
- **全局模型中心与抽屉快选（已落地）**：供应商整页复用 RP `ProviderCenter`（密钥脱敏尾号、留空保原值、目录发现、单次测试、GM/Writer/Fast 绑定）；抽屉底栏用 ASK `StageModelPicker` 原位换绑与切换 `live / mock`，在途执行仍锁定受理时的绑定。

### 2.4 本场装配台（Stage Deck）与多世界书树规范

子区更多菜单首项打开 **本场装配台**，顶部保留「预设序列｜世界书｜GM 场记」三页签及切轮控件，全部只读、零检查点增量；二级入口「查看最终报文」打开同轮 SDK `messages[]` 审计。[StageDeck.vue](../packages/workbench/src/StageDeck.vue) · [StageLoreBooks.vue](../packages/workbench/src/StageLoreBooks.vue)

- **预设序列**：读取编译器展开的 `entries`。相对段标圆点、条目名、有效角色 `SYS / USER / ASST` 与字数；六个原生插槽以 SVG 小图标原位展开，空槽示 `0 项`；`in_chat` 标有效 `@Dn`，`user_suffix` 缩进标 `@D0 · USER`。即便合并为 `single_user`，各条目仍保持独立卡片身份。
- **世界书树（Obsidian File Explorer 层级）**：
  - 左侧分段筛选 **`本轮激活 (N) | 全部词条 (M)`**（默认激活）；
  - 全部挂载书头始终可见（书本 SVG、书名、主/辅助徽章、激活数/总数、本轮有效字数，零激活书头亦保留）；
  - 书下按 `folderPath` 逐级折叠（12px 折角、1px `#2a2a2a` 缩进线，有激活后代点亮微点）；叶子以实心/暗空心点区分状态，右侧标「常驻 / 条件触发 / 导演点亮 / 未触发」与字数；展开行首给中文属性（如 `角色设定前 · 当前场地为餐厨 · 用户消息`）与独立正文（未触发静态项标“本轮未发送”，空动态项只给原因、贡献 0 字）；
  - 完整键盘支持（Tab / Enter / Space、`aria-expanded` 同步）。

### 2.5 ASK 组件迁移与实码落点

| Stage 组件 | 来源与职责 |
| --- | --- |
| [App.vue](../packages/workbench/src/App.vue) / [StageInspector.vue](../packages/workbench/src/StageInspector.vue) | 全视口 iframe 底座、右缘 68% 侧耳、448px 抽屉几何与跨框热键（待顶层接入 Launcher / Runtime 分流） |
| [StageHeader.vue](../packages/workbench/src/StageHeader.vue) | 48px 顶栏；主区态切分支/更多/关闭，子区态切 `< 主区`、场景名与装配台入口 |
| [StageZoneCard.vue](../packages/workbench/src/StageZoneCard.vue) / [StageRecapCard.vue](../packages/workbench/src/StageRecapCard.vue) / [StageRecapBody.vue](../packages/workbench/src/StageRecapBody.vue) | 主区唯一场景入口卡与散场曲目单式分事件归档，支持 `[定位该幕 ›]` 精准滚动 |
| [StageDeck.vue](../packages/workbench/src/StageDeck.vue) / [StagePresetTree.vue](../packages/workbench/src/StagePresetTree.vue) / [StageLoreBooks.vue](../packages/workbench/src/StageLoreBooks.vue) | 本场装配台三页签（预设序列、Obsidian 风格三本书树、GM 场记）与轮次切换 |
| [StageStream.vue](../packages/workbench/src/StageStream.vue) / [StageTimeline.vue](../packages/workbench/src/StageTimeline.vue) / [StageWriterPage.vue](../packages/workbench/src/StageWriterPage.vue) | 连续阅读流、左缘轮次刻度预览、单轮 `Display-Only` 与 `[</> 原文 \| 上下文]` 翻面、关键锚点分叉 |
| [StageToolGroup.vue](../packages/workbench/src/StageToolGroup.vue) / [StageDebugDialog.vue](../packages/workbench/src/StageDebugDialog.vue) | 原位生长的单行工具组与原生模态调用审计（展开不跳滚动） |
| [StageStatusBar.vue](../packages/workbench/src/StageStatusBar.vue) / [StageModelPicker.vue](../packages/workbench/src/StageModelPicker.vue) / [StageModelSettings.vue](../packages/workbench/src/StageModelSettings.vue) | 底栏单行模型快选、活跃执行停止键与 RP 风格全局模型中心 |

### 2.6 五项交付否决条件（与宪章 §六 一一对齐）

检查器允许在检查点控件下使用透明 `select`，并用 `details` 展开原始字段。保留可见焦点、键盘操作和有意义的无障碍名称。

1. 正文上方出现常驻原生 `select`、大号表单按钮栏，或手搓山寨 UI。
2. 用默认收起的 `<details>` 藏起正文，或每调一次 Writer 就在主区生成一个切碎的孤立子区盒子。
3. 在子区把内部解析的 `JSON.stringify` 代码块冒充对话正文或原输出，或阉割 Stage Deck 透明度。
4. 打开抽屉即套全局 2px 琥珀色焦点框（焦点轮廓限定 `:focus-visible` 中性灰 `#cecece`，暖琥珀只留给执行中的点阵）。
5. 截断剧幕、只取末幕、草稿冒充正式演出，或以强制关门锁死玩家输入框。

---

## 3. 验收标准与实机基准

### 3.1 核心三组验收（1440 × 900 与 390px 窄窗）

1. **全屏零缩放与子区往返**：在胶囊、滑出中、展开（自动停留激活子区）、打开 Stage Deck（校验三本书树与未触发 0 字）、切换 `[</> 原文]`、点 `< 主区` 回唯一入口卡、收起全过程，核对游戏 iframe 尺寸、舞台矩阵、HUD 坐标、游戏 `resize` 与 Rig 重挂载增量均为 0；检查游戏边缘微光休止书签不遮挡核心控件、不锁输入框。
2. **连续低语 FIFO 与异常审计**：连续三条低语在抽屉折为同组 compact 入口，展开可见三次独立串行执行、楼层与检查点（无任何已废除的 `emitted / dropped_stale` 旁路脚标）；含格式修复的轮次可核对干净正文、采用稿 `rawText` 与初稿修复审计，全程零检查点增量。
3. **事后分幕定位、子区内分叉与跨框热键**：杀青退回主区核对黑胶曲目单，点第 2 幕 `[定位该幕 ›]` 精准滚到 `#startTurn` 并从该轮分叉 B，验证 `A → B → A` 现场、子区状态、曲目单与游戏画面精确隔离；验证 `Cmd/Ctrl + \`、IME/编辑态跳过、Esc 逐层返回与纯玩隐藏胶囊。

### 3.2 启动器与分支设计稿参考（`design/v07`）

RP 风格大厅、多会话、分支谱系图与供应商中心的可操作设计稿保留在 [design/v07/](../packages/workbench/design/v07/Preview.vue)，正式接入按 [双仓集成路线图](../../project-lutie/docs/hosted/integration-roadmap.md) 切片推进。

[rp-shell]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/styles/00-base-tokens.css#L61
[rp-branch-manager]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/branch/branch-manager-view.tsx#L155
[rp-home]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/catalog/home-view.tsx#L15
[ask-window]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskDrawer.vue#L169
[ask-mark]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskMark.vue#L4

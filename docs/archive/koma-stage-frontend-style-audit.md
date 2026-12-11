# Koma Stage 前端样式勘探 · RP 与 ASK 实图复核

本文记录两个可独立查看的版本。4337 是使用 RP 与 ASK 源组件的可操作设计稿，4312 是使用宿主模型仓的餐厨手测版。下列最新复核针对 4337。后文保留 4312 与原版参考的取景及操作记录。

## 4337 模型配置与整窗排版复核（2026-12-10）

| 原先在设计稿看到的问题 | 修订与复验 |
| --- | --- |
| 从大厅找不到 RP 的 Model Providers，在游戏底栏点「管理模型」会另开 4312。读者看到的是旧编辑器。 | 大厅侧栏和游戏内「管理模型」现在都在本窗挂载 RP 的 `ProviderCenter`。供应商目录、连接编辑、模型列表、二级设置、反馈弹窗及三份页面样式均来自 RP `a262cfc`。进入游戏再返回管理页，关页后回到原分支与底栏模型按钮。设计稿使用内存样例。[打开模型页](http://127.0.0.1:4337/?view=models) · [RP 页面源码](https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/centers/provider-center.tsx) |
| 首次接入原件时，后加载的通用样式把供应商标志压成 26px、列表项间距压成 7px，区头间距压成 10px。 | 按 RP 的实际加载顺序叠加壳层与页面样式。在 1440 × 900 选中 OpenAI，以两个独立浏览器页面比对 15 组节点的边界、内距、间距、字号、字重与前景背景色。采样值逐项一致，包括 40px 方形标志、8px 列表间距、12px 区头间距、284px 目录、26px 输入框及编辑区左右 24px 内距。[左 RP 原版，右 4337](figures/koma-stage-v07/provider-comparison.webp) · [浏览器回归](../../koma-stage/packages/workbench/design/v07/check-models.ts) |
| 根页直接显示两条会话，作品库的搜索、最近会话与作品表均被跳过。「Applications」点不回作品库，左栏点第二条会话仍打开第一条。 | 根页直接挂载原版 `HomeView`；从作品进入会话列表，选中会话再进谱系。两个导航动作纳入点击回归。[原版首页与修前默认页](figures/koma-stage-ui-audit/launcher-default-comparison.webp) · [原版 Records 与修前作品详情](figures/koma-stage-ui-audit/launcher-records-comparison.webp) · [修后作品库整窗](figures/koma-stage-v07/library.png) |
| ASK 已声明标题与正文的不同字重，设计稿仅加载 Regular 中文字库。额外的 34px 导航行又占去一行阅读高度。 | 设计构建直接使用 ASK 的字体资源。Edge 实测同一组汉字在 400、500、700 分别命中 Koma Rounded Regular、Medium、Bold，会话标题命中 Medium。返回入口并入原 48px 顶栏。打开轮内工具后，其标题在视口中的位置变化不超过 1px。[左 ASK 原窗，右 4337](figures/koma-stage-v07/ask-comparison.webp) · [展开工具](figures/koma-stage-v07/tool-open.png) |

模型页的 15 组测量范围为桌面选中供应商后的目录与编辑区。应用侧栏随作品数量变化；GM、Writer、Fast 分配使用 RP 现有字段和页壳组合。390px 窄窗单独验证了供应商选择与 Base URL 编辑。[角色槽位](http://127.0.0.1:4337/?view=bindings)

<details>
<summary>展开 1440 × 900 模型页的 15 组同尺寸读数</summary>

在两边选中第一家供应商、显示一个模型。边界取整为 CSS px，字号与字重取自浏览器计算样式。行内子元素可单独覆盖父元素的字号。

| DOM 选择器 | 左、上 | 宽 × 高 | 内边距 | 行隙 / 列隙 | 字号 / 字重 |
| --- | --- | --- | --- | --- | --- |
| `.asset-center-header` | 48, 0 | 1392 × 99 | `16px 20px` | 20px / 20px | 16px / 400 |
| `.asset-title-line` | 68, 32 | 1304 × 24 | `0px` | 10px / 10px | 18px / 600 |
| `.asset-title-line span:last-child` | 102, 33 | 142 × 22 | `0px` | normal / normal | 18px / 600 |
| `.provider-sidebar` | 48, 99 | 284 × 801 | `0px` | normal / normal | 16px / 400 |
| `.provider-pane-head` | 48, 99 | 284 × 55 | `16px 14px 12px` | 12px / 12px | 10px / 700 |
| `.provider-row` | 54, 184 | 272 × 49 | `8px 6px` | 8px / 8px | 16px / 400 |
| `.provider-workbench` | 333, 99 | 1107 × 801 | `14px 24px 48px` | normal / normal | 16px / 400 |
| `.provider-editor-head` | 357, 113 | 1059 × 48 | `0px` | 16px / 16px | 16px / 400 |
| `.provider-title-cluster` | 357, 113 | 985 × 48 | `0px` | 12px / 12px | 16px / 400 |
| `.provider-section-head` | 357, 175 | 1059 × 20 | `0px 0px 6px` | 10px / 10px | 16px / 400 |
| `.provider-form-grid` | 357, 205 | 1059 × 289 | `0px` | 10px / 10px | 16px / 400 |
| `.provider-config-section` | 357, 175 | 1059 × 319 | `0px` | normal / normal | 16px / 400 |
| `.provider-field input` | 357, 237 | 1059 × 26 | `0px 6px` | normal / normal | 10px / 400 |
| `.provider-model-card` | 357, 518 | 1059 × 96 | `0px` | normal / normal | 16px / 400 |
| `.provider-detail-icon` | 357, 117 | 40 × 40 | `0px` | 7px / 7px | 24px / 650 |

</details>

## RP 的分支管理整页

![RP 原版 Branch Manager，选中来自 main 第 1 楼的子分支，中央是来源图与选中支详情，右缘是楼层时间线](figures/koma-stage-ui-audit/rp-branch-manager.png)

**入口**　RP → Sessions → 选中会话 → **Open Branch Manager**。实拍页面的路由为 `/#/threads/:threadId/branches/:branchId`。在原版 Abyssa 测试会话中输入两轮，再编辑第二轮输入生成版本支，选中该支后截取 1440 × 900 完整窗口。图中版本支由 RP 的编辑操作实际产生。该样本显示 `No restorable Fork anchor`，右上 `Create Branch` 禁用。代码要求选中楼层有可恢复的终态检查点且当前未在生成。[会话页入口][rp-branch-entry] · [路由][rp-branch-route] · [按钮启用条件][rp-branch-create]

| 整页位置 | 画面与操作 |
| --- | --- |
| 左侧会话目录与顶部路径 | 当前作品是 Abyssa，左栏选中的会话行显示 3F / 2B；上方路径连续显示 Home、作品、会话、所选支。两个同名会话仍可用楼层/分支数及选中侧线区分。 |
| 中央上方 Branch Map | 根节点 `main` 连向版本支。节点内第一行名称，第二行 `main · Floor 01`，右缘 `3F`。选中节点有亮点、侧线，通往祖先的折线加亮；图面可平移，图头可缩放、复位。这里点击节点更新详情，仍停在分支管理页。[节点与连线][rp-map-nodes] · [布局与选中样式][rp-map-css] |
| 中央下方 Branch Management | 选中支显示 `Materialized`、`1 own · 2 inherited`、运行绑定、上下文版本与检查点状态。底部单列 `Enter → Latest floor · Floor 2`。读者能先查来源，再决定进入。1440px 实图中地图和详情**上下排布**。[详情与读取][rp-branch-detail] |
| 最右侧 Timeline 与会话正文 | 侧栏上段可展开本会话的分支小树，下段按所选支列三个楼层。进入聊天后，正文的继承楼层与分叉点就地标记为 `Inherited`、`Fork point`。因此从地图回到正文仍能找到分界。[原版聊天整窗](figures/koma-stage-ui-audit/rp-thread-lineage.png) · [侧栏组件][rp-branch-timeline] · [正文继承标记][rp-fork-marker] |

**对 Stage 的落点。** 作品详情选会话后，在大厅独立页或全窗弹层放「分支关系 → 所选支详情 → 读取」；在这里看父支、来源轮次、继承/自有楼层、场景与更新时间。448px 游戏抽屉保留同会话快切及原轮分叉，当前支标题旁给出可读会话身份，历史与本支新增之间标一处来源。游戏仍占满主窗；底栏保留模型与停止操作。RP 的节点操作和信息顺序可用，RP 的桌面多栏无需搬进游戏。[现有几何与会话规范](koma-stage-frontend-style-draft.md) · [大厅查询与来源约定](koma-stage-launcher-plan.md)

## 1. 这次实际看了什么

| 样本 | 取得方式与边界 |
| --- | --- |
| **RP Style Lab** | GitHub `main` 与本地取景源码均为 `a262cfc61f8df6b2600229a11cbae76a5f291ae7`。使用该提交的前端与仓内确定性 E2E 服务，实拍分支管理、分支聊天两个整窗。另逐张查看仓库的 10 张 Chromium/Darwin 局部基线，对照供应商、会话行、节点、字段及弹窗。[整页组件][rp-branch-create] · [仓内浏览器操作样本][rp-fork-fixture] · [官方局部截图][rp-shots] |
| **Koma Image / ASK** | 本地源码 HEAD `d057965`。在 1440 × 900 的可见 Edge 中打开本地发布页面，使用隔离浏览器配置和合成数据，实拍 ASK 的「提问 → 查工具 → 回复」、模型选择器、已有连接、供应商编辑弹窗与调用上下文。对照同名 Vue 源件。[ASK 设计约定][ask-ui] · [模型菜单][ask-picker] · [连接目录][ask-connections] |
| **Koma Stage** | 读取 4312 的 HTML 和公开 bootstrap。采样时为 Lutie 0.4.0、Mock、空供应商池。为保护手测会话，在隔离实例挂载相同发布前端；4312 与取景实例引用同一 `index-CqoN2NTW.js`、`index-B02ExXHW.css`。空库、三供应商含重复长模型名、两级菜单在独立数据目录取景；三幕餐厨与失败样本使用项目既有 Mock 夹具。另拍 390 × 700 窄窗。所有取景均无真实模型调用。[模型中心验收夹具](../../koma-stage/tests/model-settings-ui.ts) · [餐厨夹具](../../koma-stage/tests/workbench-preview.ts) |
| **之前反馈的黄框截图** | 重新看过原图。图中的 `local`、常驻分支和检查点下拉、默认折叠轮次、关闭键黄框属于旧画面。现版阅读流已有真实多幕、失败卡和 ASK 顶栏。当前的表单感主要来自后来新增的模型编辑器，不能用旧图替代现状举证。 |

### 1.1 Stage 的分叉实际走到哪里

在与 4312 发布资源相同的隔离实例，使用真实 Lutie 作品和内存账本。以下是点击分叉/快切、在 B 发出一条 Mock 餐厨回应后，从 `/api/view`、`/api/history` 与可见轮次交叉读出的结果。head 为便于比对截取前六位。餐厨入场与开场并作一个可见轮次，失败执行留在本支执行记录，所以「已提交楼层」与「可见轮次」会不同。[取景夹具](../../koma-stage/tests/workbench-preview.ts) · [谱系历史查询](../../koma-stage/packages/server/src/ledger.ts#L155) · [轮次合并](../../koma-stage/packages/workbench/src/stream.ts#L177)

| 动作 | 分支 / head / mountEpoch | 已提交楼层 / 可见轮次 | 画面 |
| --- | --- | --- | --- |
| 打开餐厨 A | 主分支 / `1eb98e` / 2 | 3 / 3 | 低语、三幕开场、模拟 Writer 超时原轮。 |
| 从当前 head 创建 B | 分支 2 / `1eb98e` / 3 | 3 / 2 | 低语和开场继承；A 的失败记录留在 A。 |
| B 再回应一次 | 分支 2 / `de6bd7` / 3 | 4 / 3 | 新的玩家句子与三幕出现在开场之后。两轮之间没有继承边界。[B 支整窗](figures/koma-stage-ui-audit/stage-branch-menu.webp) |
| 从菜单读取 A | 主分支 / `1eb98e` / 4 | 3 / 3 | 回到原 head，恢复 A 的失败轮；B 的新句子留在 B，分支总数仍为 2。 |
| 显示全部锚点，从 A 的低语楼层显式分叉 | 分支 3 / `8e6f8d` / 5 | 1 / 1 | 游戏回到观察窗，头部列三个名字和当前项的勾，菜单无法解释两个子支分别从哪里产生。[历史分叉整窗](figures/koma-stage-ui-audit/stage-fork-from-whisper.webp) · [390px 原图](figures/koma-stage-ui-audit/stage-branches-390.png) |

**数据与页面各缺一层。** `branches` 行存 `id / sessionId / name / head`，快照给浏览器的每支条目只有 `id / name`。分支头菜单使用这个数组，菜单内的小标题来自作品名。仅凭两个相同的 head 不能确定是谁从谁分出；在数据库已有 `checkpoints.parent` 的情况下，这个歧义依然存在。落实大厅切片时，按既有规划在建支事务里记录来源分支及来源检查点，按需查询可见/自有楼层与轻量摘要，旧来源未知如实显示。UI 可给分支行加“主分支 · 餐厨开场”等第二行，帮助玩家在进入前判断。已验证的 A→B→A 隔离应保留。[协议](../../koma-stage/packages/protocol/src/index.ts#L19) · [建表](../../koma-stage/packages/server/src/database.ts#L51) · [实际建支](../../koma-stage/packages/server/src/ledger.ts#L350) · [现有分支菜单](../../koma-stage/packages/workbench/src/StageHeader.vue#L38)

**三个点击要有三种结果。** ① 轮次刻度只在阅读区定位，实测点击后分支、head、mountEpoch 均相同。② 读取分支行挂载该支当前 head。③ 读取非 head 历史点，要在进入前明示会新建分支；显式「从此处分叉」支持在当前 head 建支。③ 的大厅读取入口仍属规划，本次实测走的是抽屉的显式分叉按钮。[轮次跳转](../../koma-stage/packages/workbench/src/StageStream.vue#L83) · [快切与分叉](../../koma-stage/packages/server/src/ledger.ts#L340) · [规划的读取契约](koma-stage-launcher-plan.md)

**参考分工。** 宿主目录、供应商对象行、信息密度、证据分类取 RP；整个 Agent 的会话标题、阅读流、工具展开、底栏菜单与调试操作取 ASK。Lutie 继续使用全屏游戏与 448px 实色覆盖层。图中 ASK 原生浮窗的圆角、玻璃、紫色、输入框，以及 RP 桌面主窗的多栏和分隔条，都有各自的产品用途。下文的迁移落点遵守 Stage 已确认的固定画幅、零毛玻璃和游戏内输入契约。[既有几何与迁移规范](koma-stage-frontend-style-draft.md)

## 2. 供应商中心的问题首先出在信息组织

![RP 的目录与连接字段、Koma Image 的连接摘要、Stage 的三供应商抽屉](figures/koma-stage-ui-audit/providers.png)

**从图上顺着一次操作看。** RP 左侧有目录标题、数量、添加入口；每条供应商占两行。第一行是图标与名称，第二行是弱化的说明，模型数靠右。选择对象后，详情自己有标题，连接字段与模型清单分节。Koma Image 的已有连接首屏也能直接读出名称、协议、主机、模型数与连接状态；修改凭据才进入专用编辑表单。Stage 选择“实验中转”后，下一行是其他供应商，再往下直接接名称、协议、Base URL、Key、删除、模型输入、测试单选、三槽和模式。当前编辑对象缺少独立标题；要知道这家有几个模型，只能自己数。[RP 目录][rp-sidebar] · [RP 连接编辑][rp-connection] · [ASK 连接概要][ask-connections] · [Stage 页面结构](../../koma-stage/packages/workbench/src/StageModelSettings.vue#L156)

| 层次 | RP 可复核基准 | Stage 当前实测 | 对使用者的影响 |
| --- | --- | --- | --- |
| 底板与文字 | 主底 `#181818`、面板 `#1b1b1b`、正文 `#c8c8c8`；字段、选中行、元数据有各自的材质与字阶 | 抽屉确实为 `#1b1b1b`，正文基准也为 `#c8c8c8` | 基础色已对齐。继续调面板灰度，解决不了目录、编辑区和正文同权的问题。 |
| 供应商行 | 48px 最小行高、8px 间隔、标题与元数据双行；模型数独立尾列 | 413 × 30px，一行左边名称、右边协议；没有摘要副行和模型计数 | 两家名称相近或协议相同时，扫一眼看不出差别。 |
| 选中态 | 浅色叠底 `rgba(255,255,255,.024)`，左侧 2px 识别线，上下各缩进 6px，选中标题增重 | 整条 `#343434`，无选择侧线 | 远看像填满的按钮，点进详情后目录位置不醒目。 |
| 凭据字段 | Provider 的 dense 字段 26px 高、5px 圆角、`#151515` 底、`#d0d0d0` 字；字段标签单独分层 | 控件 30px 高、5px 圆角、`#232323` 底、`#3b3b3b` 实边、12px 圆体；62px 横向标签列 | RP 字段比底板深，Stage 字段比底板亮。圆角近似，明暗方向相反。中文可维持可读字号，优先纠正底色、对齐和字段身份。 |
| 操作权重 | 目录头放新增；详情头/字段旁放关联动作。已有对象优先呈现读数 | “获取模型列表”和“移除供应商”同排两端；每个模型常驻单选与删除；无修改时白色“保存设置”也可点 | 测试目标、槽位选择、删除操作三种用途混在一起。隔离库中直接点未改动的保存，修订号从 1 变为 2。 |
| 长文本与窄窗 | 对象名、技术 ID、计数分别有占位和省略规则；技术元数据使用等宽字体 | 448px 时手填模型旁的“添加”按钮实测宽约 36.9px、高 45.2px，两个汉字各占一行。390 × 700 时内容 780px、可滚区 569px，初始画面看不到角色绑定 | 挤掉空间的是控件之间的宽度分配。桌面已经复现，单改手机断点无效。 |

数值分别取 RP 的 Provider 专项断言及 Stage 浏览器计算样式。RP 创建弹窗另用 31px 字段；26px 只对应 Provider dense 行。推荐保留这种“同一种字段有适用密度”的区分。[RP 选中行与字段断言][rp-measure] · [RP 语义色与状态][rp-theme] · [Stage 字段布局](../../koma-stage/packages/workbench/src/StageModelSettings.vue#L412) · [Stage 保存与修订](../../koma-stage/packages/server/src/model-settings.ts#L180)

![Stage 首次设置和窄窗初始阅读位置](figures/koma-stage-ui-audit/settings-states.png)

**建议给 448px 两个阅读层次。** 首层提供运行模式、当前 GM / Writer / Fast 摘要、供应商目录；每个供应商显示身份、协议或主机摘要和模型数。进入某家后再编辑凭据、发现/手填模型、选定测试目标，保存或返回原处。空库用一个明确的“添加供应商”动作和 Fast 回退提示；有改动再启用保存。连接状态只显示已有检查产生的结果；“已配置 Key”与“刚刚测试成功”应有各自文案。两层都在原抽屉内导航，继续复用同一份草稿、修订检查与宿主 API。后续大厅的宽主区可以并列目录和详情，游戏视口始终独占整窗。[RP 编辑区的标题与分节][rp-provider-css] · [ASK 独立编辑表单][ask-supplier] · [Stage 编辑器与返回位置](../../koma-stage/packages/workbench/src/StageInspector.vue#L74)

## 3. 底栏快切已经复用了弹出层，菜单行仍缺少选择反馈

![相同长模型名在 ASK 和 Stage 两层菜单中的阅读差异](figures/koma-stage-ui-audit/model-picker.png)

- **当前选择在二级菜单里不可见。** 一级 Live/Mock 有勾；进入 Writer 之后，模型行只渲染文本和 `aria-checked`。样本中两个供应商都有同一个 Gemini 模型，鼠标用户看不出哪一行已绑定。ASK 给图标、名称、选中勾各留一列，长名称单行省略，完整 ID 放在 `title`。Stage 二级菜单实测 224px 宽，模型 ID 折成两行，所选行也没有勾。两级结构适合三槽位，优先把 ASK 的行实现迁过来。[ASK 模型行][ask-picker] · [Stage 模型行](../../koma-stage/packages/workbench/src/StageModelPicker.vue#L123)
- **同一控件在不同页面有两种读法。** 阅读流底栏可点击时显示角色摘要，进入编辑器后底栏变成只读斜杠串；编辑器另有模式和槽位区。窄窗同时占用约 48px 保存栏和 35px 状态栏。建议编辑态保留一处提交动作和必要的执行/停止状态；阅读态维持紧凑、可直接点击的当前绑定。菜单中的 Fast 未绑应始终读作“跟随 Writer”。[状态栏](../../koma-stage/packages/workbench/src/StageStatusBar.vue#L10) · [编辑态切换](../../koma-stage/packages/workbench/src/StageInspector.vue#L105)
- **交互原语有可验证的迁移。** Stage 的 `PopoverMenu.vue`、`use-popover.ts`、`AskMark.vue` 与本地 ASK 对应文件逐字节相同。Stage 的 102 个 WOFF2 与 ASK 同路径文件逐一相同。原生 popover 的定位、键盘导航、焦点归还和字体资产值得保留。ASK 的 `AskModelPicker` 选项模板与勾选布局则没有随之迁入。模型图标在 Stage 可用已知协议或中性图标，展示选择不得改变宿主的协议和绑定判定。[ASK 弹出层][ask-popover] · [Stage 弹出层](../../koma-stage/packages/workbench/src/shared/ui/PopoverMenu.vue) · [Stage 底栏菜单](../../koma-stage/packages/workbench/src/StageModelPicker.vue#L63)

## 4. Agent 整窗的三个问题：当前会话、阅读位置、委派关系

![原版 ASK 三轮对话，标题直接标识当前任务，第一轮带单行工具过程，第三轮的操作贴在答复下](figures/koma-stage-ui-audit/ask-three-turns.png)

**先看 ASK 整窗。** 这三轮从「看看杯底的亮纹往哪走？」开始，首句进入可点击的会话标题。玩家从第二轮的回答下分支，子会话的正文当即只剩前两轮，标题补上分支图标。会话菜单中原支与新支同名，各用会话/分支图标和勾表示身份。若在游戏里有多个存档，照搬同名标题仍辨不出来源，应补 RP 的来源信息。ASK 左缘刻度在第三轮出现，悬停预览问题和回复；它把读者带到某轮，进入新支则要在那一轮的回答下操作。[ASK 分支后的整窗](figures/koma-stage-ui-audit/ask-conversation-fork.png) · [左缘刻度预览](figures/koma-stage-ui-audit/ask-turn-navigation.png) · [会话标题与菜单][ask-conversations] · [回答下的分支动作][ask-turn-fork]

| 实际操作 | Stage 当前表现 | 布局应如何承接 |
| --- | --- | --- |
| 打开抽屉，判断自己正在哪段观测 | 顶栏是固定品牌和「主分支 / 分支 2」，作品名要打开菜单才出现。两轮餐厨之间没有“在这里分出”的标记。切支后流回到该支末尾，图中前两轮同样的文字看不出谁继承谁。[分支 B 整窗](figures/koma-stage-ui-audit/stage-branch-menu.webp) | 顶栏优先给会话可读名、当前分支；进入新支，在继承末轮与本支首轮之间给一次有来源的标记。左缘轮次定位和历史来源各守一个用途。 |
| 正在读开场，点「已查阅星图 · 已委派演出」 | 817px 高的阅读视口内，餐厨轮从 **334px 变为 1511px**；首次展开就有五块原始数据，详情本身高 1171px。贴底时，点击的工具行从屏幕 **y=278 跳到 y=−847**，滚动量 0→1125px。点击后的首屏已是工具结果末段；向上找回标题才看到星图输入与导演小纸条。[刚点开时的整窗](figures/koma-stage-ui-audit/stage-tool-after-click.webp) · [手动找回标题后的整窗](figures/koma-stage-ui-audit/stage-tool-from-top.webp) | 用户主动展开时锁住该行在视口的位置。第一层按 ASK 展示动词、对象、结果或失败原因，导演小纸条一次呈现；原始输入/结果按调用在第二层查。流尾跟随只在读者选择追实时内容时生效。[ASK 工具展开结构][ask-tools] · [Stage 展开模板](../../koma-stage/packages/workbench/src/StageToolGroup.vue#L29) · [阅读区尺寸观察与贴底](../../koma-stage/packages/workbench/src/StageStream.vue#L52) |
| 当前轮已查星，正等待 Writer | 正文最新一行和底栏同时显示「正在委派演出…」。停止键可见。默认收起的行只给活动动词；必须展开才知道这轮已查过什么，展开又把检视者带离该轮。失败原位留卡和 ID，仍能查此前成功的工具。[Writer 正在生成的整窗](figures/koma-stage-ui-audit/stage-writer-active.webp) | 当前轮一行读出「已查光、水 → Writer 正在写餐厨回应」。展开能顺着同一次委派看简报、尝试、结果；底栏负责可操作的停止与绑定。成功后全部剧幕展开，失败后已完成步骤仍在原轮，错误栈由该步骤进入。真实模型未返回的推理内容不补造。[活动行](../../koma-stage/packages/workbench/src/StageToolGroup.vue#L15) · [底栏](../../koma-stage/packages/workbench/src/StageStatusBar.vue#L13) |

**长会话还有一项实码差异。** ASK 初始挂载最近十轮，浏览早期内容时按段展开；Stage 遍历所有可见组，仅连续同源低语有自己的收起机制。现版也有轮次刻度与“回到最近”，适合继续使用。长会话看稿应实际翻到旧轮、展开证据、接收新事件，再自行回到最新；本次三轮取景没有测量百轮性能。[ASK 最近十轮][ask-window] · [Stage 挂载方式](../../koma-stage/packages/workbench/src/StageStream.vue#L133) · [刻度与回到最近](../../koma-stage/packages/workbench/src/StageStream.vue#L248)

**后台是否真在委派。** 这次 Mock 实际走宿主 `ToolLoopAgent`，先有 `inspect_stars`，随后 `run_writer` 携工具调用 ID 进入 Writer，成功后一轮拿到三幕。模型事件提供角色、模型、尝试及可用的 `toolCallId`。Stage 把工具按 ID 配对，但调试首屏把模型事件平铺为 Prompt/Raw；主阅读区又把委派结果同其他工具输出一起展开。面板可以用同一份 journal 把“GM 此轮 → 委派 → Writer 尝试 → 已交付三幕”呈现清楚。分支树表示存档从哪里来，轮次刻度定位玩家对话，委派缩进表示谁调用谁。三者需要各自的交互。[宿主工具循环](../../koma-stage/packages/server/src/agent.ts#L182) · [Writer 委派](../../koma-stage/packages/server/src/agent.ts#L64) · [模型留痕字段](../../koma-stage/packages/server/src/models.ts#L105) · [前端配对](../../koma-stage/packages/workbench/src/stream.ts#L99)

![同一桌面视口下的 ASK 原生窗口与 Stage 餐厨、失败执行](figures/koma-stage-ui-audit/agent-stream.png)

**可保留的具体部分。** 玩家原话靠右，剧幕左对齐，三幕餐厨默认完整可读；Lutie 底栏给模型和运行控制留位。桌面实测 iframe 为 `(0, 0, 1440, 900)`，打开的抽屉为 `(992, 0, 448, 900)`，窄窗二者均为 390 × 700。后续排版改在这块浮层里完成。[整窗餐厨实图](figures/koma-stage-ui-audit/runtime.webp) · [ASK 阅读流][ask-stream] · [Stage 阅读流](../../koma-stage/packages/workbench/src/StageStream.vue#L123)

**正文与元数据现在争夺同一条视线。** 一句低语下面出现 `body peek`、`expression curious`、`glassTouch false`、`glow steady`、`water none` 五个角标，换行后再排检查点和审计入口；餐厨的每一幕另带说话者和 cue。ASK 示例里，视线能从“已读取工作台”直接落到答复。建议保留每幕原文与完整 cue 可查性，将角标统一为低对比度的轻量键值行，长串允许原位展开，正文和说话者维持稳定左边线。不要在投影或落盘阶段删除默认值，也无需向宿主注册 Lutie 专用组件。展开工具时，“导演小纸条”和完整工具入参里目前会出现两份 brief，可先展示可读简报，将整包输入留在审计层。[Stage cue 投影](../../koma-stage/packages/workbench/src/stream.ts#L43) · [舞台与脚标](../../koma-stage/packages/workbench/src/StageStream.vue#L173) · [工具展开](../../koma-stage/packages/workbench/src/StageToolGroup.vue#L46)

![ASK 与 Stage 的执行审计首屏对照](figures/koma-stage-ui-audit/execution.png)

**证据看得到，但追一次委派成本高。** ASK 先显示调用用途、模型、完成状态与耗时；再给请求结构，最后展开原始分块。RP 的 Prompt Inspector 将编译消息、转换、最终消息、诊断和执行证据按问题分类。Stage 首屏目前依次是执行状态、总耗时、去重模型名、executionId，以及逐条 Prompt/Raw。摘要计数取全部事件数，可展开条目又只选部分事件；用户要自己把 GM 请求、Writer 返回与修复配对。建议按同一工具调用/尝试组织摘要，先回答“哪次委派、用哪家模型、在哪一步完成或失败”，下钻看原文和堆栈。保留服务端原始 journal、完整楼层、失败现场与检查点；缺失的用量显示“未报告”。这里复核的是审计呈现，没有据此重新判定后端 Agent 调度。[ASK 调用上下文][ask-debug] · [RP 证据分节][rp-inspector] · [Stage 事件筛选与计数](../../koma-stage/packages/workbench/src/StageDebugDialog.vue#L9)

## 5. 后续大厅怎样承接 RP

| 对象 | 已有参考与读法 | Stage 将来的落点 |
| --- | --- | --- |
| 作品与最近会话 | RP Home 先列活动会话，再列作品。作品截图在同一条基线上放识别图、标题、轻标签和尾部数据。 | 大厅左侧为作品库及模型中心；主区提供最近观测、Lutie 身份、版本与校验状态。单作品时也应能直接找到继续与新建。 |
| 会话、分支、检查点 | Records 选会话，Branch Manager 独立展示亲缘图、来源、继承与自有楼层，选中分支后有单独读取动作。 | 分支管理作为大厅独立视图或全窗弹层。先查祖先和分叉位置，再决定读 head 或从旧检查点另开；游戏抽屉留同会话快捷切换。[分支管理整页](figures/koma-stage-ui-audit/rp-branch-manager.png) |
| 宽屏模型中心 | RP 全页 Provider 有索引与详情。两个区域可共享选中对象，在自己区域内滚动。 | 大厅宽主区复用同一目录行、详情组件与宿主模型仓。448px 游戏抽屉按层进退。RP 的桌面顶栏与分隔条只作为参考仓几何，不写入游戏挂载契约。 |

当前 4312 仍直接进入 Runtime；大厅、存档树和返回大厅后的现场恢复属于切片③④的后续工作。本节给出视觉接续关系。[RP Home][rp-home] · [RP Records][rp-records] · [RP 目录与分支原图][rp-shots] · [启动器施工计划](koma-stage-launcher-plan.md#4-施工与交验顺序)

## 6. 建议的返工顺序与肉眼验收

| 优先顺序 | 应复用或调整的对象 | 看稿通过条件 |
| --- | --- | --- |
| **1 · 分支与阅读位置** | 先对照 RP 整页画出大厅管理与运行态快切两张独立稿，标清会话、来源与继承边界。 | 桌面两个同名会话、A/B/C 三支。从图指出 B 的父支与分出位置，再读 B head。回到 A 仍见原失败轮。点击轮次刻度只移动阅读位置；读取非 head 历史点时预告新支，进入后有来源回执。390px 也能返回原处。 |
| **2 · Agent 整窗** | 明确当前任务、工具对象、委派和交付层级。工具摘要原位展开，只在可继续下钻时给证据入口。 | 将 GM 查星、Writer 正在生成、三幕交付、故障定格放在同一视口先后对照。点击旧轮摘要后标题仍在原位可见；三幕完整。读旧轮时到达的新事件不抢滚动；能主动回最新、停止当前执行，从错误处进审计后回原轮。 |
| **3 · 模型与供应商目录** | 目录、详情与凭据编辑分层；复用 ASK 的模型名称格、尾部勾选列和管理入口。 | 准备空库及三家供应商，两家提供同一个长模型名。可辨认当前供应商、模型、测试目标和三槽绑定。无修改时保存安静，Fast 回退可读，390px 与 448px 下按钮不折字。 |
| **4 · 大厅正式接线** | 在已批准的③④切片落地会话/分支摘要、来源与载入；本次仅完成勘探与取景。 | 大厅独立管理，读取后整窗进入对应现场，窗口内游戏几何保持原位；用真实存档查验来源，旧来源未知如实显示。 |

上轮的类型检查、单测和浏览器用例证明了配置能保存、热切换不串执行、游戏 head 稳定。它们没有比对 RP 的选中行、ASK 的模型勾选、按钮断字或首屏信息层级。后续交验应同时交付**同视口的参考与实装截图**，并单独列出有意保留的 Stage 差异。此文为审阅稿，未改业务代码或运行中的 4312 配置。

[rp-shots]: https://github.com/hasheeper/rp-style-lab/tree/a262cfc61f8df6b2600229a11cbae76a5f291ae7/e2e/frontend-mcss-r1-visual.spec.ts-snapshots
[rp-test]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/e2e/frontend-mcss-r1-visual.spec.ts#L13
[rp-measure]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/e2e/frontend-mcss-r1-visual.spec.ts#L369
[rp-theme]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/packages/ui/src/theme.css#L1
[rp-sidebar]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/centers/provider/sidebar.tsx#L26
[rp-connection]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/centers/provider/connection-editor.tsx#L41
[rp-provider-css]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/centers/provider-center.css#L84
[rp-home]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/catalog/home-view.tsx#L15
[rp-records]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/catalog/records-view.tsx#L48
[rp-inspector]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/prompt-inspector/prompt-inspector.tsx#L189
[ask-ui]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/docs/ask/ui.md#L5
[ask-picker]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskModelPicker.vue#L19
[ask-connections]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/overlays/settings/ConnectionsSection.vue#L86
[ask-supplier]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/overlays/settings/SupplierDialog.vue#L196
[ask-popover]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/shared/ui/PopoverMenu.vue
[ask-stream]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskStream.vue#L358
[ask-debug]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskDebug.vue#L129
[rp-branch-entry]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/catalog/records-view.tsx#L133
[rp-branch-route]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/routing/paths.ts#L91
[rp-branch-create]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/branch/branch-manager-view.tsx#L163
[rp-map-nodes]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/branch/branch-manager-view.tsx#L287
[rp-map-css]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/styles/30-chat-workspace.css#L948
[rp-branch-detail]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/branch/branch-manager-view.tsx#L410
[rp-branch-timeline]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/timeline/timeline-sidebar.tsx#L133
[rp-fork-marker]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/src/preview/react/components/main-workspace/chat/conversation-surface.tsx#L45
[rp-fork-fixture]: https://github.com/hasheeper/rp-style-lab/blob/a262cfc61f8df6b2600229a11cbae76a5f291ae7/e2e/critical-workflows.spec.ts#L191
[ask-conversations]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskConversations.vue#L64
[ask-turn-fork]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskStream.vue#L340
[ask-tools]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskToolGroup.vue#L18
[ask-window]: https://github.com/hasheeper/koma-image/blob/d057965634ff885d22e543274c38007436ef3ea3/src/ask/AskStream.vue#L31

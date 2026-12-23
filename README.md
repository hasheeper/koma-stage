<p align="center">
  <img src="docs/assets/koma-stage-logo.svg" width="340" height="112" alt="Koma Stage">
</p>

<p align="center">
  <strong>通用 AI 互动叙事引擎与观测工作台</strong><br>
  作品自定玩法，Stage 管理模型、存档与回放。
</p>

<p align="center">
  <a href="#工作台">工作台</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#作品接入">作品接入</a> ·
  <a href="#模型接入">模型</a> ·
  <a href="#存档与更新">更新</a> ·
  <a href="#文档导航">文档</a>
</p>

![Koma Stage 工作台一览。左上为多作品库，右上为本场装配台，左下为分幕复盘，右下为另一部作品的分支谱系与检查点。](docs/assets/screenshots/workspaces.jpg)

## ✨ 简介

**Koma Stage** 是面向文字冒险、角色扮演和模拟养成等互动作品的本地运行底座。创作者把游戏规则、网页界面和资源放进 `.koma-app` 作品包。玩家从同一个浏览器大厅进入不同作品，每部作品都有自己的会话、分支和存档。

- **自定义游戏界面**　作品可以用按钮、自由输入或自绘场景接收操作。页面提交命令，作品规则决定状态如何变化，Stage 保存检查点并把新的视图交回页面。
- **按需调用模型**　开门可以直接执行游戏规则。对话意图明确时，写手（Writer）可以直接生成台词。需要查证线索时，导演（GM）可以调用作品授权的工具。作品决定哪些结果能写入游戏状态。
- **在游戏里查看推演**　展开工作台，沿着一轮操作查阅模型收到的上下文、调用过的工具和实际生效的变化。从检查点另开分支，可以比较不同选择的后果。

<a id="工作台"></a>

## 🧩 工作台

### 🎮 作品库与会话谱系

大厅列出已挂载的作品和最近游玩记录。点击作品查看它的全部会话，点击会话名查看分支谱系与时间线。每个分支都有自己的当前进度，作品还可以提供带便签的手动快照。

- **换一条路线**　在检查点选「从此处分叉」，原分支及其后续进度会保留。
- **读取旧快照**　直接读取会把所属分支移到快照处。选择「保留原进度并分叉」可以同时保留两条路线。
- **整理分支**　暂时收起的分支可以从「已隐藏」恢复。

### 🎬 观测工作台

点画面边缘的「打开观测工作台」，或按 <kbd>Ctrl</kbd> + <kbd>&#92;</kbd>（macOS 用 <kbd>⌘</kbd> + <kbd>&#92;</kbd>）。收起工作台即可回到完整游戏画面。

- **主区导演流**　按玩家行动查看 GM 查了哪些资料、调用了什么工具、给写手留了什么场记。展开调用详情可以检查实际发送的消息和供应商报告的用量。
- **场景子区**　集中阅读一场戏里的玩家输入、角色对白与动作。选中一轮，可在阅读排版、模型原文和上下文之间切换。发生过格式修复时，还能对照初稿和采用稿。
- **本场装配台**　在场景子区的「工作台选项」中打开，沿预设序列查看提示词顺序，核对本轮激活的世界书条目、变量、记忆与 GM 场记。
- **分幕复盘**　散场后按实际发生的对话分幕。展开一幕，对照 GM 提案和作品规则最终采纳的变化，或跳回对应轮次阅读原文。

<a id="快速开始"></a>

## 🚀 快速开始

### 运行随仓示例

准备 **Node.js 26** 和 **pnpm 11**。在本仓库根目录构建 Stage 和示例作品「临时法庭」。默认的 **Mock** 模式使用作品提供的示例回答，首次体验无需 API Key。

```sh
pnpm install --frozen-lockfile
pnpm build
node --import tsx --input-type=module -e "import { buildHearing } from './tests/hearing-fixture.ts'; await buildHearing('test-results/hearing.koma-app')"
pnpm start --app test-results/hearing.koma-app --data .stage/hearing
```

打开 [本地作品库](http://127.0.0.1:28637/)，选择「新建观测会话 → 创建并进入」。依次点击「开庭 → 发问 → 保存笔录 → 答复 → 签署」。看到「证词已采纳」后，打开工作台回放庭审，或点「读回笔录」回到发问之后。[示例源码](tests/hearing/) · [浏览器验收](tests/hearing-ui.ts)

### 挂载自己的作品

按 <kbd>Ctrl</kbd> + <kbd>C</kbd> 停止示例服务。将 `--app` 指向包含 `manifest.json` 的作品包目录。重复传入 `--app` 就能在同一大厅运行多部作品。下面假设你的作品包位于 `./works/example.koma-app`，第二部作品沿用刚才生成的法庭示例。

```sh
pnpm start --app ./works/example.koma-app --app test-results/hearing.koma-app --data .stage/library
```

大厅默认监听 `127.0.0.1:28637`，两部作品的页面依次使用 `28638` 和 `28639`。端口冲突时可以在命令末尾加上 `--port 28640 --surface-port 28641`，再打开终端显示的地址。

<details>
<summary>常用启动参数</summary>

| 参数 | 用途 |
| --- | --- |
| `--app <目录>` | 加载一个已构建的作品包。重复传入可以挂载多个作品 |
| `--port` / `--surface-port` | 分别指定大厅端口与作品页面的起始端口 |
| `--surface <目录>` | 联调时从源码目录提供作品页面和资源 |
| `--surface-url <地址>` | 接入已运行的本机 HTTP 开发服务 |
| `--data <目录>` | 指定存档与模型设置目录，源码启动默认使用 `.stage/` |
| `--lorebooks <目录>` | 指定作品世界书目录 |
| `--models <文件>` | 首次初始化模型设置时导入已有连接。原始文件由使用者保管 |
| `--play` | 直接进入游玩界面，隐藏观测工作台 |
| `--demo` | 使用确定性演示模式 |

当前版本在多作品模式下，第二部作品的封面请求可能返回 404。需要展示封面的作品可以放在第一个 `--app` 参数中。

</details>

<a id="作品接入"></a>

## 🛠️ 作品接入

最小作品包包含一份清单、一个服务端模块和一个网页入口。先让页面发出一条命令，由作品规则更新状态、页面显示结果，再按需加入模型、世界书和场景记忆。

| 接入点 | 作品负责 | Stage 负责 |
| --- | --- | --- |
| [`manifest.json`](tests/hearing-fixture.ts) | 声明 `appId`、发行版本、页面、服务端入口、公开资源目录和模块摘要 | 校验版本与文件，注册到作品库，提供静态资源 |
| [`defineKomaApp`](tests/hearing/server.ts) | 定义状态结构、初始状态 `initial`、动作规则 `apply` 和页面视图 `projectView` | 执行命令、记录检查点、维护会话和分支 |
| [`connectSurface`](tests/hearing/web/court.ts) | 订阅视图、渲染界面、发送命令，按需读写手动快照 | 通过 MessagePort 连接作品页面与工作台，校验命令所属的会话和分支 |
| [`agent.dispatch`](packages/protocol/src/index.ts)（可选） | 为动作指定任务、工具权限和交付条件 | 调度 GM 与 Writer，记录模型请求、工具结果和恢复点 |

### 动作如何执行

| 调度方式 | 适用操作 | 「临时法庭」的实现 |
| --- | --- | --- |
| `reducer` | 可以直接按规则判定的操作 | 「开庭」初始化庭审状态 |
| `direct_writer` | 已经确定说话人和意图的对白 | 「答复」由 Writer 写出证词 |
| `agent` | 需要查证、调用工具或委派的任务 | 「发问」由 GM 委派 Writer，「归档」由 GM 提交证词 |

庭审里的「已采纳」由作品规则判定。玩家签署和 GM 归档可以先后到达，只有两者指向同一案号且都完成，作品才更新证词状态。[查看实现](tests/hearing/server.ts)

<details>
<summary>场景、预设、品牌配置与作品包校验</summary>

- **页面与资源**　`entries.publicDirs` 指定静态服务公开的目录，例如 `web` 和 `assets`。省略时默认开放入口所在目录，旧版 `prototype` 布局沿用原有资源目录。调用方中止等待后，已提交的回执仍会更新视图，同一执行只交付一次。[页面协议](packages/protocol/src/surface.ts)
- **场景与状态**　从 `@koma/protocol/zone` 引入进场、进轮、离场、场记、世界书与分幕函数。`sceneLens` 与 `prepareLens` 配合选择本场关注的变量，宿主校验候选并合并目标。启用子区或两步结算时声明 `sceneFactsVersion: 1`，用 `facts.zone`、`facts.closes`、`facts.settlement` 和 `facts.recap` 交付场景事实。自定义决定载荷需配套实现 `settlementKey` 和 `pending.payload`。[场景协议](packages/protocol/src/zone.ts)
- **动作与权限**　`floorActions` 预分配叙事楼层，`stateOnlyActions` 提交无楼层的检查点，`kind: 'read'` 用于只读操作。操作权限由 `actionPolicies` 定义，展示词典控制可见项、文案和阅读方式。[动作校验](packages/server/src/scene-facts.ts)
- **写作与预设**　GM 的原生工具和文本工具都使用作品的 `writerSchema`。直接委派 Writer 时可使用基础字段或作品声明的扩展，场景指令放入 `brief`。预设通过 `generationProfileRef` 选择模型，例如 `fast`。[写作调用](packages/server/src/agent.ts)
- **标题、图标与相关链接**　`stage` 配置宿主，`works[appId]` 配置作品。`title`、`icon` 和 `links` 均可选。图标使用工作台本地路径，如 `/koma-stage.svg`。链接按数组顺序展示，每条提供 `label` 和 HTTP(S) `url`，可选图标有 `github`、`website`、`book-open`、`messages` 和 `link`。[品牌配置](packages/workbench/public/branding.json)
- **加载边界**　作品服务端入口在本机 Node.js 进程中执行，请加载可信来源的作品包。Stage 载入前校验入口和 `entries.shared` 中各模块的 SHA-256。发布检查会拒绝包含原生可执行文件或 Native Addon 的生产依赖与作品包。[加载器](packages/server/src/app-package.ts) · [发布检查](tests/release.ts)

</details>

<a id="模型接入"></a>

## 🔌 模型接入

从大厅左下角或「工作台选项」打开 **模型与供应商**。

1. 点「添加供应商」，选择 OpenAI API、OpenAI 兼容格式、Anthropic Messages 或 Gemini GenerateContent，按接口要求填写 Base URL 和 API Key。
2. 点「获取模型列表」或手动添加模型 ID，按需「测试连接」。GM 的工具传输可选「原生调用」或「文本兼容」。
3. 在「角色绑定」中为 GM 和 Writer 选择模型，按需配置 Fast。切到 **Live**，点「保存设置」。游玩时可以在工作台底栏换绑模型，下一次执行生效。

| 角色 | 职责 | 绑定方式 |
| --- | --- | --- |
| **GM · 导演** | 查证资料、选择工具、追加场记、提出结算方案 | Live 模式必填，可选择原生工具调用或文本兼容模式 |
| **Writer · 写手** | 根据作品预设、世界书和场记生成对白、动作与选项 | Live 模式必填，可与 GM 使用同一个模型 |
| **Fast · 可选** | 处理格式修复和作品指定的轻量任务 | 留空时由 Writer 承担 |

Live 模式会把本轮所需的对话、设定和相关游戏状态发送给所选供应商。模型请求由本机的 Stage 服务发出。

<details>
<summary>长会话的上下文管理与中断恢复</summary>

- **查看预算**　在「角色绑定」里按模型设置上下文窗口与最大输出。底栏圆环显示当前分支、当前周目的 GM 上下文估算。默认窗口为 250,000 tokens，预留 8,192 后，输入预算为 241,808。
- **整理记忆**　场间结算后达到输入预算的 90% 时自动压缩。GM 发送前计入本轮任务和工具结果，达到 95% 时触发应急压缩。也可从工作台选项选择「压缩上下文」或「本场结束后压缩」，完成后展开交接备忘录查看内容和用量。手动压缩只写入 GM 记忆与任务记录。
- **压缩重试**　每次压缩或重试都用一次请求整理全部材料。首次压缩沿用模型的最大输出设置，留空时由供应商决定。自动档在同一检查点截断后，手动重试会提高请求的输出额度。
- **继续推演**　GM 中断且已有恢复点时，选择「继续推演」沿用已完成的工具结果。Writer 生成或修复失败时，选择「重试本轮」保留已完成的查证与委派，重新发送完整写作上下文。

[上下文管理与恢复](docs/context-and-recovery-plan.md) · [预算计算](packages/server/src/gm-budget.ts)

</details>

<a id="存档与更新"></a>

## 💾 存档与更新

**存档归属**　Stage 按 `appId` 查找作品会话。作品通过 `saveLine` 标记可以沿用同一份存档的版本，通过 `minStageVersion` 声明最低宿主版本。新作品省略 `saveLine` 时，存档按发行版本精确匹配。[版本规则](packages/server/src/versions.ts)

**备份与迁移**　退出本地服务后，复制整个数据目录。便携包使用 `Koma Stage/data/`，源码运行使用 `--data` 指定的目录。会话、分支和快照保存在 `stage.sqlite`，模型连接保存在 `settings/models.json`。迁移到新完整包时，把备份放入新包的 `Koma Stage/data/`。

**API Key**　Stage 按本机系统账户加密保存，首次读取旧明文配置时自动迁移。编辑同一连接时，协议和地址相同即可留空沿用原 Key。换电脑或系统账户后，如果绑定的 Key 无法解密，Stage 会以 Mock 启动。重新输入 Key 并切回 Live 即可沿用原来的绑定和存档。

<details>
<summary>本机账户密钥的存储位置</summary>

模型 Key 使用 AES-256-GCM 加密，绑定供应商 ID、协议和地址。macOS 通过钥匙串保管加密密钥，Windows 使用当前用户的 DPAPI 保护 `%LOCALAPPDATA%\Koma Stage\model-key.v1`。其他系统使用用户私有文件 `~/.local/share/koma-stage/model-key.v1`，权限为 `0600`。[密钥存储实现](packages/server/src/model-keys.ts)

</details>

### 便携包更新

配有启动器和更新源的发行包会在大厅启动后检查更新。点作品版本号查看该作品的日志，左下角的「Koma Stage 更新」展示宿主版本、日志和新版下载入口。

- **应用补丁**　存档兼容且宿主满足版本要求时，可以下载作品补丁。Stage 校验清单签名与补丁摘要。校验通过后，可以选择「应用并重启」，也可以等到下次启动时生效。
- **恢复版本**　新版本启动失败时，启动器自动恢复上一版。主动选择「回退到上一版」会保留当前游玩进度。作品文件损坏时，可按面板提示重新下载同版本修复。
- **迁移完整包**　升级宿主或跨存档兼容线时，按发行方提供的完整包和迁移说明操作。

[更新清单与兼容性判断](packages/server/src/update-package.ts) · [启动与恢复](packages/server/src/launcher.ts)

## 🏗️ 工程架构与验收

| 模块 | 职责 |
| --- | --- |
| [`@koma/protocol`](packages/protocol/src/) | TypeScript 作品契约、视图通信、场景规则、世界书与状态查询 |
| [`@koma/server`](packages/server/src/) | Node.js 本地服务、SQLite WAL 账本、模型调用、检查点、启动器与更新 |
| [`@koma/workbench`](packages/workbench/src/) | Vue 3 作品库、会话谱系、游戏容器、观测工作台与模型设置 |

完成构建后，在 `koma-stage` 根目录运行以下命令即可独立验收。首次运行浏览器用例前执行 `pnpm exec playwright install chromium`。

| 命令 | 验收范围 |
| --- | --- |
| `pnpm typecheck` | 三个包与测试代码的严格类型检查 |
| `pnpm test:core` | 独立协议、账本、模型设置、恢复与更新测试 |
| `pnpm test:browser:core` | 在 Chromium 中完成法庭会话、两轮质询、归档、读档与分支操作 |
| `pnpm verify:release test-results/hearing.koma-app` | 检查指定的作品包与生产依赖，可把路径换成自己的 `.koma-app` 目录 |

## 🧪 示例作品

| 作品 | 适合参考的内容 |
| --- | --- |
| [临时法庭](tests/hearing/) | 随仓的最小示例。一个 HTML 页面、两轮质询、一个手动存档槽，展示从发出命令到结算和读档的完整流程 |
| [光与水的孩子 · Lutie](https://github.com/hasheeper/project-lutie) | 独立维护的完整作品。展示自定义游戏界面、动态立绘、世界书、跨场景记忆和分幕复盘 |

<details>
<summary>运行 Lutie 与完整联调测试</summary>

**便携包**　完整解压 ZIP，保持启动文件和 `Koma Stage/` 文件夹同级。Windows x64 双击 `Lutie.exe`，macOS arm64 双击 `Lutie.command`。游玩时保持终端窗口开启。[发行与迁移指南](https://github.com/hasheeper/project-lutie/blob/main/docs/hosted/release-packaging-plan.md) · [版本与更新规范](https://github.com/hasheeper/project-lutie/blob/main/docs/hosted/versioning-and-updater-spec.md)

**源码联调**　先停止正在运行的示例服务，把 [project-lutie](https://github.com/hasheeper/project-lutie) 与 `koma-stage` 放在同一父目录。完成 Stage 构建后，从 `koma-stage` 根目录执行以下命令。

```sh
cd ../project-lutie
npm ci
npm run build
cd ../koma-stage
pnpm start --app ../project-lutie/dist-koma/lutie.koma-app --data .stage/agent-v05
```

打开 [作品库](http://127.0.0.1:28637/) 管理会话，或直接进入 [观测工作台](http://127.0.0.1:28637/?inspector=open)。这里沿用 0.5 版的开发数据目录 `.stage/agent-v05`，旧版 0.4 的观测记录位于 `.stage/agent-v04`。

观察窗低语使用 `whisper_writer`，默认由 Writer 处理。驻留温习使用 Fast。进入场景后，「重新生成第一幕」在新稿成功后替换原幕，「取消入场」回到入场前。[接入方案](https://github.com/hasheeper/project-lutie/blob/main/docs/hosted/lutie-adapter.md) · [完整接入路线](https://github.com/hasheeper/project-lutie/blob/main/docs/hosted/integration-roadmap.md) · [场景示例](tests/zone-fixture.ts) · [分幕复盘](tests/scene-recap-ui.ts)

| 命令 | 验收范围 |
| --- | --- |
| `pnpm test:integration` | 使用已构建的 Lutie 作品包进行联调 |
| `pnpm test` / `pnpm test:browser` | 分别运行完整测试集和浏览器流程，均需 Lutie |
| `pnpm verify:release` | 默认检查相邻仓库的 `dist-koma/lutie.koma-app` 和 Stage 生产依赖 |

联调用例默认查找 `../project-lutie`，可用 `LUTIE_ROOT` 指定已构建的作品根目录。浏览器测试使用临时数据库和随机本机端口。

- [观测舱](tests/observation.ts)的游戏画面、工作台与键盘焦点截图位于 `test-results/step1/`。
- [星图](tests/ecology.ts)覆盖牵线、结算兑现和分支隔离，截图位于 `test-results/step2/`。
- [餐厨](tests/dining-ui.ts)覆盖两种结算时序和归档。执行 `STAGE_HEADED=1 pnpm exec tsx tests/dining-ui.ts` 可在 Edge 中观看 Mock 流程。报告默认写入 `test-results/step3/`，可用 `STAGE_SHOTS_DIR` 改路径。
- 使用已有模型配置运行 `KOMA_MODELS=.stage/models-step3.json pnpm test:dining-live` 会向供应商发出真实请求，记录请求和首段可见耗时。报告位于 `test-results/step3/live-browser/`。

</details>

<a id="文档导航"></a>

## 📚 文档导航

- **引擎设计**　[文档总索引](docs/README.md) · [设计哲学与交互宪章](docs/design-philosophy.md) · [核心架构](docs/architecture.md)
- **观测与记忆**　[工作台界面规范](docs/workbench-ui-spec.md) · [变量、因果记忆与调焦](docs/memory-microkernel-rfc.md) · [上下文与重试](docs/context-and-recovery-plan.md)

## 💜 Koma 系列与致谢

- **Koma Image**　创作角色与场景插画，在 Koma Layer 里拆层、补画，导出分层 PSD 或切片包。[项目仓库](https://github.com/hasheeper/koma-image) · [在线体验](https://koma-image.pages.dev/) · [立绘分层](https://github.com/hasheeper/koma-image/blob/main/docs/workspaces/layer.md)
- **Koma Live**　为分层立绘绑骨，制作动态演出并导出 WebGL 运行时。作品页面可以通过 `mountPerformance` 驱动角色。[项目仓库](https://github.com/hasheeper/koma-live) · [前端接入](https://github.com/hasheeper/koma-live#前端接入)

感谢 Vue、Vite、Hono、AI SDK、Zod、SQLite 和 Playwright 等开源项目。工作台内置字体的许可见 [Koma Rounded](packages/workbench/public/fonts/koma-rounded/LICENSE) · [Fredoka](packages/workbench/public/fonts/fredoka/LICENSE) · [JetBrains Mono](packages/workbench/public/fonts/jetbrains-mono/LICENSE)。

# Koma Stage

Node 26、pnpm 11 与严格 TypeScript 的本地作品宿主。工作台使用 Vue 3，通过唯一的 MessagePort 挂载游戏。Server 在 SQLite WAL 中保存权威状态。

## 启动《光与水的孩子》

将 `koma-stage` 与 `project-lutie` 放在同一父目录。在各自仓库安装依赖并构建。

```sh
cd project-lutie
npm ci
npm run build
cd ../koma-stage
pnpm install --frozen-lockfile
pnpm build
pnpm start --app ../project-lutie/dist-koma/lutie.koma-app --surface ../project-lutie --data .stage/agent-v05 --port 4312 --surface-port 4313
```

默认端口为大厅 `28637`、作品页面 `28638`。上面的开发命令单独指定了端口，打开 [4312 观测工作台](http://127.0.0.1:4312/?inspector=open)。4313 提供游戏资源。Lutie 0.5.0（`@koma/protocol` 0.5.22）的观测会话和宿主模型设置位于 `.stage/agent-v05`，原 0.4.0 存档保存在 `.stage/agent-v04`。开发期也可用 `--surface-url` 指定运行中的作品服务。

新实例以 Mock 和空供应商池启动。抽屉「… → 模型与供应商」里可选择协议、填写 Base URL 与 Key、获取模型列表或手动添加 ID。按需点「测试连接」，分配 GM、Writer 与可选 Fast，选择 Live 后保存。底栏模型菜单支持原位换绑，下一次受理的执行使用新配置。Lutie 的低语选择 `whisper_writer` 档，默认使用 Writer。驻留温习显式选择 Fast，格式修复也优先使用 Fast，未绑定时使用 Writer。

在「模型与供应商 → 角色绑定」展开参数，可按供应商和模型设置上下文窗口与最大输出。悬停、聚焦或点按底栏圆环，查看当前分支和周目已提交的 GM 上下文估算。默认窗口按 250,000 tokens 估算，预留 8,192 后的输入预算为 241,808。常规压缩在场间汇合后达到输入预算 90%（217,628）时触发。应急压缩在 GM 发送前计入本轮任务和工具结果，达到 95%（229,718）时触发。每次压缩或重试都用一次请求整理全部材料。首次压缩沿用模型的最大输出设置，留空时由供应商决定。自动档在同一检查点截断后手动重试会提高请求的输出额度。单轮详情列出每次实发消息，调用调试显示供应商报告的用量。

GM 推演中断且已有恢复点时，工作台点「继续推演」，游戏内点「继续」，沿用已完成的工具结果重发中断请求。Writer 生成或修复失败时，工作台点「重试本轮」，游戏内点「重新尝试」。宿主保留有效委派与已完成的查证，重新发送完整 Writer 上下文。Lutie 的「重新生成第一幕」在新稿成功后原地替换，失败保留原幕。「取消入场」退回入场前。

读取历史快照会将所属分支的进度移到快照处。需要同时保留两条进度时，选「保留原进度并分叉」或在检查点选「从此处分叉」。启动器可隐藏分支，在「已隐藏」中选中分支即可恢复显示。

「… → 压缩上下文」可在场间立即整理，也可在场内预约，等玩家确认和 GM 结算汇合后执行。主区展示压缩进度和失败重试入口，展开已完成的压缩行可阅读交接备忘录与用量。手动整理只写入 GM 记忆和任务记录。

宿主把连接存入数据根的 `settings/models.json`。API Key 由服务端按本机账户加密，旧版明文配置在首次读取时自动迁移。macOS 将随机加密密钥存入钥匙串，Windows 用当前用户的 DPAPI 保护 `%LOCALAPPDATA%\Koma Stage\model-key.v1`，其他系统使用用户私有文件 `~/.local/share/koma-stage/model-key.v1`（0600）。同一协议、同一地址下编辑留空可沿用原 Key，重新打开仅显示脱敏尾号。换机或切换系统账户后，绑定的 Key 无法读取时以 Mock 启动。进入「模型与供应商」重新输入 Key 并选择 Live 即可恢复。

新数据目录首次启动时可通过 `--models` 导入一次。原始导入文件由用户自行保管。`--play` 隐藏调试界面，`--demo` 可启动原确定性观察舱演示。

## 接入与独立验收

工作台在启动时读取 [branding.json](packages/workbench/public/branding.json)。`stage` 配置宿主，`works` 以作品的 `appId` 为键。可分别省略 `title`、`icon` 和 `links`。标题默认使用作品名，图标填写工作台本地路径（如 `/lutie.svg`），同时用于更新面板和浏览器标签。每条相关链接填写 `label`、HTTP 或 HTTPS 的 `url`，可选图标 `icon` 支持 `github`、`website`、`book-open`、`messages` 和默认的 `link`。多条链接按配置顺序显示。

内置的[法庭示例](tests/hearing/server.ts)使用一个证词状态、两轮质询和一个手动槽。浏览器从 [web/index.html](tests/hearing/web/index.html) 进入。Manifest 的 `entries.publicDirs` 声明可直接加载的目录，示例公开 `web` 与 `assets`。未声明时默认开放入口所在目录，旧版 `prototype` 布局沿用原有资源目录。

- 浏览器通过 `@koma/protocol/surface` 的 `connectSurface({appId,decode})` 连接。作品负责视图类型、命令时限与演出。调用方中止等待后，已提交的回执继续更新视图，同一执行只交付一次。[客户端接入](tests/hearing/web/court.ts)
- 作品按需从 `@koma/protocol/zone` 引入进场、进轮、离场、场记、书目、Lens、休止和分幕函数。作品声明 `sceneLens` 与 `prepareLens` 共同接收调焦，宿主校验候选并合并目标。确定性状态写入由作品 `apply` 负责。
- `floorActions` 预分配叙事楼层，`stateOnlyActions` 提交无楼层的检查点，`kind: 'read'` 只读。使用子区或两步结算的作品声明 `sceneFactsVersion: 1`，用 `facts.zone`、`facts.closes`、`facts.settlement`、`facts.recap` 交付事实。自定义决定载荷由 `settlementKey` 与 `pending.payload` 配套。操作权限来自 `actionPolicies`，展示词典只控制可见项、文案与阅读方式。
- GM 原生工具与文本工具都采用作品 `writerSchema`。直达 Writer 同时支持基础信封和已声明的扩展。场景指令放在 `brief`。普通预设名 `whisper` 使用 Writer，显式 `generationProfileRef: 'fast'` 选择 Fast。

仅有 Stage 的干净目录在安装依赖和 Playwright Chromium 后可以执行以下命令。

```sh
pnpm build
pnpm typecheck
pnpm test:core
pnpm test:browser:core
node --import tsx --input-type=module -e "import {buildHearing} from './tests/hearing-fixture.ts'; await buildHearing('test-results/hearing.koma-app')"
pnpm verify:release test-results/hearing.koma-app
```

## 验收

`pnpm test:integration` 单跑真实 Lutie 包。全量 `pnpm test` 和 `pnpm test:browser` 同时覆盖独立契约与真实作品。

```sh
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:browser
pnpm verify:release
```

浏览器用例串行使用临时数据库、随机回环端口和已构建的真实 Lutie。可用 `LUTIE_ROOT` 指定其根目录。观察舱、工作台与键盘焦点截图输出到 `test-results/step1`。星图用例从玩家牵线走到结算兑现，校验 A → B → A 分支隔离与认识来源的实际楼层，截图输出到 `test-results/step2/{pending,fulfilled}.png`。[星图用例](tests/ecology.ts)

餐厨用例从真实标题进舱，经空间调度进入餐厨。`STAGE_HEADED=1 pnpm exec tsx tests/dining-ui.ts` 用可见 Edge 和本地 Mock 核对两种结算时序与单张归档卡。报告在 `test-results/step3/`，可通过 `STAGE_SHOTS_DIR` 改路径。设定 `KOMA_MODELS=.stage/models-step3.json pnpm test:dining-live` 可用实配供应商记录实际请求与首段可见耗时，报告在 `test-results/step3/live-browser/`。

三包分工见 [共享协议](packages/protocol/src/index.ts)、[账本](packages/server/src/ledger.ts) 与 [工作台](packages/workbench/src/App.vue)。作品包服务端入口是受信代码。加载前核对入口及 Manifest `entries.shared` 中每个共享模块的 SHA-256，内置静态服务从包内提供这些模块。生产依赖和作品包禁止第三方原生可执行文件与 Native Addon。

## 文档

- [文档总索引](docs/README.md)
- [设计哲学与交互宪章（v1.0 定稿）](docs/design-philosophy.md)
- [立项与核心架构总纲（v2.1 · 0.5.16 基线）](docs/architecture.md)
- [工作台与 Agent 界面规范（v0.9）](docs/workbench-ui-spec.md)
- [Lutie 适配总案](../project-lutie/docs/hosted/lutie-adapter.md) · [双仓集成路线图](../project-lutie/docs/hosted/integration-roadmap.md)

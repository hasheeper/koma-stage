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

打开 [4312 观测工作台](http://127.0.0.1:4312/?inspector=open)。4313 提供游戏资源。Lutie 0.5.0（`@koma/protocol` 0.5.7）的观测会话和宿主模型设置位于 `.stage/agent-v05`，原 0.4.0 存档保存在 `.stage/agent-v04`。开发期也可用 `--surface-url` 指定运行中的作品服务。

新实例以 Mock 和空供应商池启动。抽屉「… → 模型与供应商」里可选择协议、填写 Base URL 与 Key、获取模型列表或手动添加 ID。按需点「测试连接」，分配 GM、Writer 与可选 Fast，选择 Live 后保存。底栏模型菜单支持原位换绑，下一次受理的执行使用新配置。低语与格式修复在 Fast 留空时使用 Writer。

宿主把连接存入数据根的 `settings/models.json`，密钥仅保存在服务端。编辑留空保留原 Key；重新打开仅显示脱敏尾号。已有旧配置时可在新数据目录首次启动时通过 `--models` 导入一次。`--play` 隐藏调试界面，`--demo` 可启动原确定性观察舱演示。

## 验收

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
- [立项与核心架构总纲（v2.1 · 0.5.7 基线）](docs/architecture.md)
- [工作台与 Agent 界面规范（v0.9）](docs/workbench-ui-spec.md)
- [Lutie 适配总案](../project-lutie/docs/hosted/lutie-adapter.md) · [双仓集成路线图](../project-lutie/docs/hosted/integration-roadmap.md)

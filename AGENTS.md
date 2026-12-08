# session-tiler 开发指南（AI Native L3）

> 全局规范：AI 与人共同遵守。四步法运行规则见 workspace `L3-RULES.md`（本项目为 **P2** 级：④以本地门禁替代 CI）。
> 本插件是 OpenClaw Control UI 的多会话平铺布局插件（纯浏览器端，后端零工具注册）。

## 项目概况

- 这是什么：Control UI 插件——多会话按优先级加权平铺（Tiler 页 + 悬浮 HUD + 工作区替换 + 自动布局引擎）
- 技术栈：TypeScript（strict）/ OpenClaw plugin-sdk control-ui（peerDep `>=2026.11.10`）/ esbuild 打包
- 关键文件：
  - `src/control-ui.ts` —— 全部 UI 逻辑（偏好持久化 / 评分排序 / autoTick 状态机 / 三个挂载面）
  - `src/contract.ts`、`src/index.ts` —— feature contract（保持空 operations/events）
  - `openclaw.plugin.json` —— 插件清单（controlUi.entry 由内容哈希生成，`openclaw plugins build` 自动写）
- 实验室测试档案：workspace `temp/session-tiler-qa/`（FACTS / TEST-PLAN / HOST-SEMANTICS / defects.json / 回归 harness）

## 常用命令

```bash
npm install                                   # 注意：内网镜像对 openclaw/typescript 等常 502，
                                              # 受阻时改用 --registry=https://registry.npmjs.org 装同版本依赖
npm run build                                 # tsc + openclaw plugins build（产物进 dist/，清单自动更新）
scripts/deploy-from-ci.sh                      # 部署唯一路径（CI 绿 artifact → EXT → reload）
                                               # ⚠️ 禁止本地构建直接 rsync 部署：产物必须来自 CI 验证过的 artifact
                                               #    （2026-12-08 方案2，小M 拍板；CI 失败 = 无部署资格）
npm run validate                              # openclaw plugins validate --json（期望 valid:true）
npx tsc -p tsconfig.json --noEmit             # 严格类型检查（门禁①）
node tests/run-all.mjs                        # 实验室回归 harness（workspace temp/session-tiler-qa/tests）
```

- 判定命令成败必须查真实退出码（`PIPESTATUS`/`pipestatus`），不许被 `| tail` 吞掉
- `openclaw plugins build` 会重写 `openclaw.plugin.json` 的键序（CLI 行为，非语义变化）

## 开发流程（L3 · P2）

- 每个需求开工回复声明：级别（P2）/ 当前步骤 / 下一个停止点
- 缺陷修复走快速通道的口径：红灯复现脚本 + 修法唯一；有设计自由的修复写 spec/plan（授权编写制，开工回复提交审核）
- **本地门禁（= ④，每次交付前全跑并贴输出）**：
  1. `tsc --noEmit` rc=0
  2. 回归 harness 全绿（FAIL=0；OBS 为已仲裁/行为记录项）
  3. `openclaw plugins build` ×2 产物逐字节一致
  4. `openclaw plugins validate --json` valid=true
  5. 变更涉及评分/布局语义时：跑 workspace QA 目录 `suite-r1.mjs`（缺陷回归基线）

## Demo 引擎同源标准（Demo SSOT · 2026-12-07 定稿 · 机械守卫：tests/demo-ssot.test.ts）

> **适用范围：本仓库一切 session/agent** 创建或修改 `Docs/` 下 demo 页面时强制执行。本节即标准本体；守卫测试是它的执行面——门禁 vitest 自动拦截违例，不依赖自觉。
>
> **技术底座**：引擎唯一真身 `src/engine.ts`（scoreSession/scoreCell/recencyScore/allocateMin/minHeightOf/shrinkMins/maskStateOf/spatialOrder…）→ `npm run build:demo` → `Docs/_engine/engine.js`（IIFE，`window.STEngine`，入库产物）。引擎演进后重跑 build:demo，所有接入 demo 自动跟随最新版本——不需要也不允许逐个手迁。

1. **禁令**：demo 禁止内联复刻引擎逻辑（评分/零和分配/最小档/蒙版状态机/空间排序）。历史教训：内联快照演示已退役语义（γ 均权分配、88/52 旧档、聚焦 80 权重），引擎演进后全员漂移。
2. **创建基准**：新建 demo 一律以最新 `Docs/_engine/engine.js` 为基准：`<script src="./_engine/engine.js"></script>` + `const { scoreCell, allocateMin, minHeightOf, maskStateOf, spatialOrder } = window.STEngine`；**禁止从其他 demo 拷贝引擎段落**（要抄就抄引法，不抄实现）。
3. **demo 本地只允许**：场景编排、模拟数据、mock 状态判定（hasDataOf/isImportant 类）、demo 特有设计语义（如面积档 maskState）——设计语义建议文件头注明定位。
4. **更新义务**：改动 `src/engine.ts` 或生产引擎语义，同分支必须重跑 `npm run build:demo` 并提交新 `engine.js`（与 dist 同为构建产物）。
5. **豁免**：需刻意展示旧引擎对照的设计文档，文件头加 `<!-- ssot-exempt: <理由> -->`，守卫放行。
6. **存量迁移（棘轮）**：未迁移 demo 登记 `tests/demo-ssot.whitelist.json`（附理由）；**触碰即迁**（改该文件时必须同步迁移并移出白名单）；白名单只减不增——新建 demo 不许入名单。
7. **预览服务器**：`python3 Docs/tools/serve-docs.py --port 4173 --bind 0.0.0.0 --directory Docs`（显式 UTF-8 charset）；禁用裸 `python -m http.server`——它对 .md 返回无 charset 的 text/markdown，浏览器回退 GBK 直接乱码（2026-12-07 小M 报障根因）。

## Demo 版本留存纪律（2026-12-07 小M 指示）

> **需求 demo 迭代时，旧版本不得原地覆盖丢失**——版本演进要可见、可回看、可对比。

- **默认形态**：同一页面用**大的 DIV 区块**按版本分区并存（每区块自带醒目版本横幅 V1/V2 + 一句口径说明，各自独立状态与控件，id 加前缀防冲突）
- **兑底形态**：同页 DIV 区分不可行时（全局状态冲突/体积过大）→ 拆**独立 HTML 文件**，两版互相加**双链**（V1 页头尾链到 V2，V2 链回 V1，互跳可达）
- 区块/文件头注明版本日期与口径差异要点，方便对照验收
- 适用所有需求 demo 的后续迭代；非 demo 的交付文档版本管理不在此列

## 测试要求

- 动态测试 harness 在 `temp/session-tiler-qa/`（esbuild 从 src 真实打包 + happy-dom + 可控时钟 + mock host）
- **mock 必须对齐宿主真实事件链**（invalidate→publish→subscribe；open→selectedKey）——mock 偏差会产出假观察项（2026-12-04 OBS-07 教训）
- 依赖宿主语义的疑点先查 `temp/session-tiler-qa/HOST-SEMANTICS.md`（openclaw@2026.11.13 bundle 行级证据）
- 每条修复：「红灯复现 → 修复 → 绿灯」三段齐备，回归基线（REGRESSION-BASELINE）逐条更新

## Demo 创建与本地服务（4173/4174，2026-12-08）

> 背景：4173 服务根 = 主仓工作区 `Docs/`（静态目录服务），demo 写到别处（worktree/子仓）就等于没挂。本节是 demo 从创建到可访问的强制流程。

- **落位**：demo 一律写进主仓工作区 `Docs/`（worktree 的 Docs 不会被 4173 服务；richv 线专属 demo 例外，放 `st-richv-demo/Docs` 走 4174）
- **服务**：4173 = `python3 ~/.openclaw/workspace/scripts/serve-docs.py --port 4173 --bind 0.0.0.0 --directory <主仓>/Docs`（进程见 `ss -tlnp | grep 4173`）；4174 = `python3 -m http.server 4174 --bind 127.0.0.1`（cwd = st-richv-demo/Docs）。挂了按原参数原目录重启，不换端口
- **创建后三件套（缺一不可）**：
  1. 验证可达：`curl -s -o /dev/null -w '%{http_code}' http://localhost:4173/<相对路径>` 必须 200——写完 ≠ 可访问，路径大小写/子目录都要验
  2. 补导航：在 `Docs/index.html` 对应分组追加一行条目（导航页是唯一入口，不补 = 找不到）；index.html 是共享文件，只追加不重排他人分组
  3. 同批提交：demo 文件 + index.html 一起 commit（commit 是私有边界）
- **命名**：需求名前缀 kebab-case；换名绕缓存时旧版保留并双链（版本留存纪律，见 workspace AGENTS.md「Demo 版本留存纪律」）
- **交付**：给小M 的报告直接附 `http://localhost:4173/<路径>` 完整链接，不给相对路径

## 边界与禁止事项

- 公司内部代码目录纪律不适用于本仓库（公开开源插件），但 workspace 全局红线仍然有效
- 不新增运行时依赖（当前零直接依赖）；构建工具链只在 devDependencies
- `dist/` 是提交产物（构建可复现验证过），手工改动 dist 禁止
- README 评分公式与代码边界必须一致（严格 `<`，2026-12-04 修正过 ≤ 措辞）

## 分支与提交

- 迭代性修改一律先开分支（`fix/` `feat/` + 短主题），验证 + 门禁全绿后经小M验收再合并主分支
- 默认提交纪律：AI 不 commit 不 push，改动留工作区由小M检查提交（小M明确授权除外）

## 停下来问人

- 布局循环顺序等 UX 规格决策（OBS-01 待仲裁项）→ 先问小M
- plugin API compat 下限变更（当前 `>=2026.11.10`）→ 先问小M
## 多 session 并发协作（2026-12-07）

> 多 session 并发 git 协作纪律已固化到**全局** workspace AGENTS.md（🤝 多 session 并发协作纪律，2026-12-07）——原则/三查一核对/恢复三招/worktree 进阶以全局版为准。
> 本仓库要点回顾：工作区共享、commit 是私有边界（WIP commit 合法，验收 squash）；**禁止 rsync/cp 覆盖 git 工作区**；commit message 带 `[sess:<短id>]` 标识。
> 首发案例（三次踩踏复盘）保留在 git 历史：commit 445b32c 的 diff。

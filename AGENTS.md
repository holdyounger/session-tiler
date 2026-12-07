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

## Demo 引擎同源纪律（2026-12-07）

- **Docs demo 禁止内联复刻引擎逻辑**——评分/零和分配/最小档/蒙版状态机一律引 `Docs/_engine/engine.js`（`window.STEngine`），历史快照式内联副本是漂移根源（12-07 曾查出 demo 演示已退役的 γ 分配与 88/52 旧档）
- 改引擎后跑 `npm run build:demo`（esbuild → `Docs/_engine/engine.js`，入库产物），所有接入 demo 自动跟随最新版本（单一事实源 `src/engine.ts`）
- demo 本地只保留：场景编排、模拟数据、demo 特有设计语义（如面积档 maskState）
- 接法：`<script src="./_engine/engine.js"></script>` → `const { scoreCell, allocateMin, minHeightOf } = window.STEngine`

## 测试要求

- 动态测试 harness 在 `temp/session-tiler-qa/`（esbuild 从 src 真实打包 + happy-dom + 可控时钟 + mock host）
- **mock 必须对齐宿主真实事件链**（invalidate→publish→subscribe；open→selectedKey）——mock 偏差会产出假观察项（2026-12-04 OBS-07 教训）
- 依赖宿主语义的疑点先查 `temp/session-tiler-qa/HOST-SEMANTICS.md`（openclaw@2026.11.13 bundle 行级证据）
- 每条修复：「红灯复现 → 修复 → 绿灯」三段齐备，回归基线（REGRESSION-BASELINE）逐条更新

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

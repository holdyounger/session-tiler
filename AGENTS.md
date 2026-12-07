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

## 多 session 并发协作规范（2026-12-07 固化）

> 背景：多个 AI session 同时在本仓库工作（布局/蒙版/部署等多线并行）。git 原生支持多分支多人并发提交——**任何并发问题优先用 git 机制解决**，禁止用文件级操作（rsync/cp 覆盖工作区）绕过 git。
> 案例：2026-12-05~06 三次踩踏（迁移 rsync 覆盖未提交改动、切分支吞掉他人 WIP、cherry-pick 等价内容重复）——全部可用下列规则避免。

### 原则

1. **工作区是共享资源，commit 是私有边界。** 未提交的改动不属于任何人——想让自己的改动安全，第一件事是 commit 到自己的分支（WIP commit 合法且 encouraged，验收时 squash）。
2. **git 语义优先。** 迁移/同步/备份走 fetch/merge/push/bundle/tar（全仓库级），**禁止 rsync/cp 覆盖已 git 管理的工作区**（文件级同步会把别人的未提交改动抹掉且无历史可恢复）。
3. **动工前三查**：`git status`（工作区归属——有别人的未提交改动就先让它 commit 或 stash）、`git branch --show-current`（我在谁的分支上）、`git log --oneline -3`（HEAD 在哪）。
4. **commit 前一核对**：`git diff HEAD --stat` 核对本次提交内容——发现混入他人改动时，只 `git add` 自己的 hunk（`git add -p`）。
5. **commit message 带会话标识**：`[sess:<短id>]` 前缀或尾注，可追溯归属（如 `wip(P1)[sess:0a501]`）。

### 并发冲突恢复三招（按序尝试）

| 场景 | 恢复手段 |
| --- | --- |
| 自己的未提交改动被切分支/同步覆盖 | `git reflog` 找 checkout 前位置 + `git fsck --lost-found` 找悬空 blob；或从 tar/Bundle 备份恢复 |
| commit 落错了分支 | `git cherry-pick <hash>` 摘到正确分支；原分支合并时 git 对等价内容通常无冲突 |
| 与远端/他人分叉 | `git pull --rebase`；内容等价的重复 commit 在 merge 时 git 自动跳过 |

### 进阶（可选，大改动隔离）

- 大规模/长周期改动用 `git worktree add ../st-<topic> <branch>` 独立工作目录（共享 .git 对象库，零克隆成本）；node_modules 可 symlink 主工作区的。
- 文件级全量备份（tar/rsync 到仓库外）作为**灾难兜底**保留，但不可作为日常同步手段。

### 与现有纪律的关系

- 「改动留工作区由小M验收」不变——但**验收对象是 commit 后的分支**（WIP commit 后仍可在 squash 时重写message/精简内容），不再以裸工作区为交付形态（裸工作区在多 session 下无归属保护）。
- 分支优先纪律不变；本规范是其在多 session 场景下的细化。

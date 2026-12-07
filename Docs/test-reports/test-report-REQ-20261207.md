# REQ-20261207-spatial-hotkey 准入测试报告

- **分支**：`feat/spatial-hotkey`（worktree `/tmp/req-spatial-wt`，HEAD `7a49f59`）
- **被测**：`src/hotkey.ts`（`spatialOrder` / `handleHotkey`）+ `src/control-ui.ts` 接线（`spatialSlots` / `maskTick` 角标）
- **日期**：2026-12-07 · 执行人：测试 subagent（main 派单）
- **红圈确认**：未改 `src/`（`git diff --stat -- src/` 为空）；未触碰主仓 `~/.openclaw/extensions`；无任何 git push/merge；仅新增 `tests/hotkey-boundary.test.ts`（未提交，留工作区待小M 验收）

---

## 一、结论：✅ 通过

准入测试全项执行、无 S1-S3 缺陷；2 项 S4 级备注（规格边界语义 + 理论性比较器非传递），均已有测试锁定当前行为，不阻塞准入。建议小M 对「恰 32px 列归属」做一次语义拍板（见缺陷备注 D1）。

## 二、执行率 / 通过率

| 项 | 结果 |
| --- | --- |
| 测试用例执行率 | 19/19 = 100%（现有 9 + 新补 10，全部执行） |
| 用例通过率 | 19/19 = **100%**（含回归 9 用例） |
| `npx tsc --noEmit` | exit=0，无类型错误 |
| bundle 指纹 | 4/4 命中 |
| 任务范围 ①②③④⑤ | 5/5 执行完毕 |

## 三、新补用例清单（tests/hotkey-boundary.test.ts，10 例）

| 编号 | 场景 | 断言要点 | 结果 |
| --- | --- | --- | --- |
| b1 | 空集 | 返回 `[]` 不抛异常 | ✅ |
| b2 | 单窗格 + 负坐标 | 原样返回、入参不变 | ✅ |
| b3 | 容差边界 31/32/33px | 31px 同列（top 主序）；**恰 32px 异列**（left 主序）；33px 异列 | ✅ |
| b4 | left+top 完全相同 | 稳定保持输入序（编号确定） | ✅ |
| b5 | 负坐标（多显示器 left=-1920） | 列优先正常排序 | ✅ |
| b6 | 10 窗格 N>9 | 纯函数全量排序返回 10 项；截断由 `handleHotkey /^[1-9]$/`（hotkey.ts:53）与角标 `sIdx<9` 守卫（control-ui.ts:1246）承担 | ✅ |
| b7 | `getSlot` 恒 null | ignored，`activatePane` 零调用 | ✅ |
| b8 | `activatePane` 抛异常 | 纯函数层原样向上传播（不吞）；接线层 `onKeyDown` try/catch 兜底（control-ui.ts:1360-1365） | ✅ |
| b9 | `ev.key`='0'/非数字/空/'!' | 一律 ignored | ✅ |
| b10 | 链式容差 left=0/31/62 | 三种输入序输出一致（B,A,C），行为锁定 | ✅ |

## 四、发现的缺陷 / 备注（无 S1-S3；2 项 S4）

### D1（S4 · 规格边界语义确认）：恰 32px 归「异列」

- **环境**：`feat/spatial-hotkey` worktree，`spatialOrder` 纯函数
- **前置**：两窗格 `|Δleft|` 恰为 32px
- **步骤**：`spatialOrder([{left:100,top:500},{left:132,top:100}])`
- **实际**：判定异列，按 left 主序（x 在前）——与实现自述一致（hotkey.ts:18-19 注释「left 差**小于**此值视为同一列」）
- **期望**：需求文本「同列容差 32px」可读作「≤32 同列」；如需闭区间语义须改比较器为 `<=`
- **定级**：S4（需求语义歧义，非实现缺陷；现有测试 s3 用 TOLERANCE±1/±20 亦未触此边界，已由新用例 b3 锁定当前行为）。**建议小M 拍板：31/32/33 三值中恰 32 的归属是否符合预期。**

### D2（S4 · 理论性设计备注）：容差比较器非传递

- **环境**：同上
- **前置**：窗格 left 值链式相邻（如 0→31→62：相邻差 31<32 同列，首尾差 62>32 异列），比较器理论违反传递性
- **步骤/实际**：node 预演 + 用例 b10：三窗格 3 种输入序输出一致（`B,A,C`），本次样本未复现顺序不稳定
- **期望**：任何输入序下同几何输出唯一（「布局不变编号永不变」）
- **定级**：S4。实际布局中列间距远大于 32px、且固定布局的 DOM 扫描序（`querySelectorAll`，control-ui.ts:1342）确定，现实触发需极端链式坐标（如窗口缩放过渡态）。不建议为此改比较器（改严格列聚类会引入新的复杂度），留档备查即可。

### 观察项（不计缺陷）

- `getSlot` 每次按键现算 `spatialSlots`（全量 DOM 扫描 + N 次 `getBoundingClientRect`）：≤9 窗格量级无性能问题；`maskTick` 500ms 亦全量重算，符合「布局变化自动跟随」设计。
- Ctrl+Alt+Meta+1 仍激活（实现只校验 ctrl+alt，hotkey.ts:52）：超集行为，与「无输入干扰排除」拍板一致，无副作用。

## 五、bundle 指纹复核（④）

目标：`dist/control-ui/73016683d43dbea8a6dae8c4512fb3a2118c8759ff1e56336363905d4ec9a214/index.js`
（指纹表达说明：任务书 `xxx=1` 按「字符串出现 ≥1 次」解读，grep -c 计数验证）

| 指纹串 | 计数 | 回归意义 |
| --- | --- | --- |
| `split-layout` | 1 | 布局注册能力不丢（control-ui.ts:1492） |
| `Ctrl+Alt+` | 1 | 快捷键角标文案不丢（control-ui.ts:1246） |
| `--st-minh` | 1 | 格级调衡最小高不丢（control-ui.ts:1333/css:18） |
| `<32?t.top-n.top:t.left-n.left` | 1 | 本期空间比较器已入 bundle（最小化为 `J` 函数，上下文抽取确认 `Y`=handleHotkey 同片） |

## 六、交叉验证（⑤，每项结论 ≥2 独立证据源）

| 结论 | 证据源 A | 证据源 B |
| --- | --- | --- |
| 现有 9 用例绿 | vitest run 输出（9 passed, exit 0） | 与新 10 用例合并 19/19 复跑一致 |
| 边界行为（32px/相同坐标/链式） | node 独立预演输出 | 用例 b3/b4/b10 断言 + 源码行号（hotkey.ts:27） |
| N>9 截断 | b6 纯函数全量返回断言 | 代码审查 hotkey.ts:53（`/^[1-9]$/`）+ control-ui.ts:1246（`sIdx<9` 角标守卫） |
| 异常传播契约 | b8 断言纯函数层抛出 | control-ui.ts:1360-1365 接线层 try/catch 兜底审查 |
| bundle 回归能力 | 4 项 grep -c 计数 | 比较器最小化上下文抽取（`J`/`Y` 函数体可见） |

## 七、覆盖缺口（不影响本期准入）

1. `maskTick` 角标 DOM 渲染（`st-pm-hotkey` 填充）未做 DOM 级单测——需完整蒙版层装配，本期以 b6 + control-ui.ts:1246 行级审查交叉覆盖。
2. `startHotkeyLayer` 事件接线（capture 注册/注销 dispose）无单测——接线层薄代码，审查确认；异常传播契约已由 b8 锁定。
3. 真实浏览器布局的亚像素/浮点 `getBoundingClientRect` 坐标未覆盖（happy-dom 无真实布局引擎），属 e2e/手工验收范畴。
4. 多显示器负坐标在真实 Chrome 多屏会话中的实测建议由小M 手工抽验一次（单测已覆盖纯函数语义）。

---

**遗留工作区状态**：`?? tests/hotkey-boundary.test.ts`（新增，未提交）；`src/` 零改动。提交/合并由小M 验收后决定。

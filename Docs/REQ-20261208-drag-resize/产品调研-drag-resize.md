# REQ-20261208-drag-resize 产品调研：session-tiler 支持拖拽分割条

> 日期：2026-12-08 ｜ 来源：小M 实测报障「session-tiler 不支持拖拽分割条」
> 性质：产品调研（机制确诊 + 行业对比 + 交互模式候选 + 决策点清单），未动 src。
> 结论适用基线：插件 src/control-ui.ts @ main（2026-12-08）；宿主 fork /home/montarius/git/openclaw @ c94d93504。

---

## 1. 结论速览（TL;DR）

- **回弹/不跟手不是单点 bug，是三层覆盖源叠加**：① 插件格级调衡 `balanceTick` 每 500ms 用 `!important` CSS 压过拖拽的 inline flexGrow（拖拽全程不跟手）；② 插件列宽管理器在快照重建触发时按自己模型重写列宽（列间拖拽松手后被回写）；③ **宿主 fork 自身缺陷**——拖拽帧只直写 DOM 不提交状态，`resize-end` 持久化的是旧权重（c94d93504），任意快照重建都会按旧 state 重写 inline flex，拖拽结果再次丢失。
- **推荐方案**：候选 B「手动态让位（manual latch）」——拖拽开始插件全面停写（含列级），`resize-end` 后该 split 视图进入手动态、自动化退位，结构事件（窗格增减）或显式按钮才恢复自动；前置依赖宿主 fork 一并修复 resize-end 提交 ratio（一行 handler 改动）。
- 决策点 9 个（§6），每点附推荐默认值。

---

## 2. 机制事实（代码级确诊）

### 2.1 宿主拖拽链（fork 现状 @ c94d93504）

分割条组件 `ui/src/components/resizable-divider.ts`（自定义元素 `<resizable-divider>`）：

- `pointerdown`（左键）→ `drag.start`，`host.classList.add("dragging")`，派发 `resize-start`（无 detail）
- `pointermove` → rAF 节流（`flushPointerMove` 每帧一次）→ 派发 `resize`，`detail: { splitRatio }`（clamp 0.15–0.85 由 props 提供，列间/格间均 `minRatio:0.15, maxRatio:0.85`）
- `pointerup/cancel` → 取消挂起帧 → 最后一次 flush → 派发 `resize-end`（detail.splitRatio = 终值）→ `classList.remove("dragging")`
- 键盘（分隔条聚焦时）：方向键 ±2%（Shift ±5%）、Home/End → `emitResize` + 立即 `resize-end`——与拖拽同一事件链

事件全部 `bubbles: true, composed: true` → **document 级监听可收到**（§2.4）。

页面侧消费 `ui/src/pages/chat/chat-page-pane-render.tsx` `SplitDivider`（fork 修改点）：

```ts
onResize={(event) => {
  // 拖拽帧：只做直接样式写入，绕过 SolidJS 状态/快照重建（性能修复）
  prev.style.flexGrow = String(ratio * 2);
  next.style.flexGrow = String((1 - ratio) * 2);
  return;  // 不调用 onResizePanes/onResizeColumns
}}
onResize-end={() => props.options.onResizeEnd()}
```

- 列间分割条（vertical）相邻元素 = 两个 `__column`；列内分割条（horizontal）相邻元素 = 两个 `__cell`。同一 handler，同一套直写。
- 状态提交 `chat-page-state.ts:635-646`：`onResizePanes/onResizeColumns` 做 `state.splitLayout` 不可变更新；`onResizeEnd: () => persistLayout(state.splitLayout)`。
- 渲染绑定：column `style={{ flex: `${columnWeights[i]} 1 0` }}`，cell `style={{ flex: `${paneWeights[j]} 1 0` }}`（`chat-page-pane-render.tsx:245,352`）——SolidJS 在快照重建时按 state 重写这些 inline style。
- 持久化：`persistLayout` → `patchSettings({ chatSplitLayout })`（跨刷新，权重归一化 sum=1；pane id `p1/c1` 与 sessionKey 绑定一并持久）。

### 2.2 插件覆盖链（回弹根因）

**格级调衡**（`src/control-ui.ts`）：

- `startBalanceLayer`：`setInterval(500ms)` 独立驱动 `balanceTick`（已与蒙版解耦）。
- `balanceTick` 每轮给所有 `.chat-split-view` 挂 `st-balance-on` 类，然后逐列计算：`cellScoreOf`（工作 +100 / 选中 +150 / 钉选 +60 / 输入 +40 / 近时热度）+ `minHOf`（聚焦 300 / 有状态 132 / 闲置 96 px，Σ 超列高 92% 按比收缩）→ `allocateMin` 聚焦抢占分配（非聚焦格 weight=0 只保最小档，聚焦格按 score^0.6 分剩余）→ 写 `cell.style.setProperty("--st-grow", ...)` / `--st-minh`。
- 消费规则（`src/control-ui.css:18`）：

```css
.chat-split-view.st-balance-on .chat-split-view__column>.chat-split-view__cell{
  flex-grow:var(--st-grow,1)!important; flex-basis:0!important;
  min-height:var(--st-minh,200px)!important
}
```

`!important` 直接压过拖拽帧写入的 inline `flex-grow`（无 important）。

**列宽管理器**（`mountSplitLayoutManager`，激活即全局挂载在 body）：

- 触发：MutationObserver（`childList + class` 属性，**不含 style**）+ 列上 mousedown（lastCol 倾斜）。
- `apply()`：列评分（lastCol +100 / 活动格 +10 / 基数 1）+ 列最小宽（聚焦 260 / 有数据 150 / 闲置 88 px）→ `allocateMin` → 写 `column.style.width = px; style.flex = "0 1 auto"; style.minWidth = "0px"`（同时解除宿主 CSS `min-width: min(320px,100%)` 钉制）。
- 300ms 写节流 + 熔断（连续 24 次写停用）。

### 2.3 冲突时序与症状矩阵

| 拖拽方向 | 覆盖源 | 竞争机制 | 用户可见症状 |
| --- | --- | --- | --- |
| 列内（上下调格高） | balanceTick 的 CSS `!important` | 拖拽帧 inline flexGrow 被 `var(--st-grow)!important` 压制；tick 每 500ms 重写 | **拖拽全程不跟手**；松手 ≤500ms 被权重模型覆盖 |
| 列间（左右调列宽） | 列宽管理器直写 width/flex | 拖拽帧与 apply 互不监听对方写入；快照重建（任意消息/状态变化改 class）触发 apply → 按模型重写 | 拖拽瞬间能跟手；**松手后下一次快照重建被回写回弹** |
| 两者的共同背景源 | 宿主 SolidJS 快照重建 | state.splitLayout 是旧权重（§2.5）→ 重建时按旧值重写 inline flex | 即使插件全部停写，宿主自身也会还原拖拽结果 |

时序（列内拖拽，现状）：`pointerdown → resize-start`（插件无感知，未监听）→ 每帧 `resize`（宿主直写被 `!important` 压制）→ `balanceTick` 500ms 重写 `--st-grow` → `pointerup → flush → resize-end`（宿主 persistLayout 旧权重）→ 下一次快照重建按旧 state 重写。与「小M 实测拖不动/回弹」完全对上。

### 2.4 插件可用的感知通道

| 通道 | 证据 | 可靠性 |
| --- | --- | --- |
| document 级监听 `resize-start` / `resize` / `resize-end` CustomEvent | divider 派发时 `bubbles+composed:true`；插件已有 document capture 监听先例（`suppressNonPrimaryPanePointer`） | **主通道**。start/end 驱动状态机，`resize` 高频帧不需要逐帧处理 |
| divider 元素 `dragging` 类 | `host.classList.add/remove("dragging")` | 兜底探测（`document.querySelector("resizable-divider.dragging")`） |
| 窗格结构变化 | MutationObserver childList（列宽管理器已有同款）；或 cells 数量对比 | 结构事件（新会话加入/关闭）检测 |
| `ControlUiHost` API | 类型定义（plugin-sdk/control-ui.d.ts:542+）**不暴露 splitLayout / resize 事件 / 布局读写** | 插件拿不到宿主布局状态，事件感知是唯一正道 |

### 2.5 宿主侧前置缺陷（本调研新发现）

fork commit c94d93504（拖拽性能修复）改成了「拖拽帧直写 DOM、resize-end 才提交状态」，但实际代码 **resize-end 并没有提交 ratio**：

```ts
onResize-end={() => props.options.onResizeEnd()}          // event.detail.splitRatio 被丢弃
onResizeEnd: () => persistLayout(state.splitLayout)       // 提交的是拖拽前的旧权重
```

后果（与插件无关独立成立）：

1. **持久化失效**：settings `chatSplitLayout` 存的是旧权重，刷新后拖拽结果丢失。
2. **快照重建回弹**：state 旧 → SolidJS 重建快照时按旧权重重写 inline flex，DOM 直写残留被清除。
3. commit message 声称「resize-end 一次性提交状态」与实现不符——疑为修复未完成（工作区干净，无后续提交）。

修法（一行级）：`onResize-end` 接收 event，按 detail.splitRatio 调 `onResizePanes/onResizeColumns` 一次再 persist。**这是插件方案成立的前提（§5）**，需要小M拍板是否纳入本需求范围（D1）。

---

## 3. 行业模式对比（三种所有权策略）

| 模式 | 代表 | 动作 | 用户心智 | 边界 |
| --- | --- | --- | --- | --- |
| **A. 手动即权威** | VS Code 编辑器分屏（sash 拖拽改比例并保持）；i3 容器树（手动 resize 修改容器比例且无自动 rebalance，新窗口按树插入） | 拖拽直接改布局数据；自动化只在**结构事件**（新增/关闭窗格）时重算 | 「我调过的就是对的」；自动化只在格局变化时介入 | 长期不调可能失衡；但结构事件天然提供回归时机 |
| **B. manual flag + 自动退出** | 平铺 WM 的 float 语义（yabai float、Amethyst float：手动/浮动窗口脱离自动平铺） | 手动操作把对象标记为手动所有，自动算法完全绕开；显式操作或新对象加入恢复自动化 | 「我手动管这块，别碰」；确定性最强 | 容易滞留手动态忘了恢复（需要显式出口可见） |
| **C. 宽限窗 + 自动回归** | 自动化布局系统的通用 grace-window 实践（本插件列宽管理器的 300ms 节流+熔断即同族） | 手动后一段时间内自动化静默，超时恢复自动覆盖 | 「暂时听我的，之后各归各位」 | 可预测性弱：松手后布局还会动，与「拖拽结果保持」诉求冲突 |

对齐本需求：小M 的诉求是「支持拖拽分割条」——即拖拽结果要**稳**，不只是「拖的过程不打架」。模式 C 单独使用只解决打架；模式 A/B 的「结构事件重算/退出」才是拖拽结果的保持机制。推荐以 A 的心智（手动即权威、结构事件重算）为产品语义，用 B 的机制（手动态标志）实现，C 的宽限窗只作消抖细节保留（§4 候选 B 内）。

---

## 4. 交互模式候选

### 候选 A：拖拽暂停权（宽限窗，最小改动）

拖拽期间与松手后 N 秒内，插件全部停写；宽限结束恢复自动调衡（从宿主当前实际几何重新出发）。

- **拖拽后自动调衡行为**：静默 → N 秒后恢复 tick 覆盖（拖拽结果仅短暂保持）。
- **持久化**：无。
- **重置入口**：无（自动回归）。
- **新会话加入/会话关闭**：恢复后照常覆盖（现状行为）。
- **边界（拖拽+聚焦切换叠加）**：拖拽中聚焦切换只更新评分不写入；恢复后一次到位（用户刚拖完看到布局再动，轻微意外感）。
- 评价：改动最薄（一个事件状态机 + tick 门禁），但**不满足「拖拽结果保持」**——回弹延迟 N 秒而已。仅当小M只要「不打架」时可选。

### 候选 B：手动态让位（manual latch，⭐推荐）

`resize-end` 后该 split 视图进入「手动态」：插件自动化（格级 balanceTick + 列宽管理器）对该视图**全面退位**，宿主布局成为唯一权威。

- **拖拽后自动调衡行为**：拖拽期间停写（`resize-start` 起，挂预置的 `st-split-dragging` 类禁过渡）；松手进入手动态，balanceTick 摘除 `st-balance-on`、列宽管理器停写——拖拽结果完全保持。
- **退出手动态**（自动 + 显式双出口）：
  1. **结构事件自动退出**：窗格数变化（新会话加入拆分 / 会话关闭窗格合并）→ 恢复自动（行业模式 A/B 共同心智：新窗口自动）；
  2. **显式恢复按钮**：HUD 现有「自动:开/关」旁加「恢复自动调衡」（见 D4）。
- **持久化**：比例由宿主 settings 承担（依赖 D1 修复）；插件**不**持久化手动态标志（刷新回自动，见 D5）。
- **重置入口**：上述显式按钮。
- **新会话加入/会话关闭**：即退出点，自动化回归接管。
- **边界（拖拽+聚焦切换叠加）**：手动态内聚焦切换无布局效果（自动化已退位，蒙版/热键照常）；拖拽中聚焦切换只累积评分（D9）。
- 评价：直接对齐诉求本体；插件侧改动集中在两处写入门禁 + 一个退出入口，不动权重模型，最小完备。

### 候选 C：权重融合（拖拽写入插件权重模型）

拖拽结束后读取实际几何，换算为 per-cell 手动权重注入评分模型（覆盖 score 基线），自动调衡继续运行。

- **拖拽后自动调衡行为**：继续自动，但以手动权重为基线分配。
- **持久化**：手动权重按 sessionKey 存 localStorage（跨刷新）。
- **重置入口**：「恢复自动」清除全部手动权重。
- **新会话加入/会话关闭**：新格按默认权重参与，手动格保持基线。
- **边界（拖拽+聚焦切换叠加）**：最难——需定义手动权重与聚焦抢占（γ=0.6、非聚焦 0 权重）的合成语义（手动大的格聚焦时还要更大吗？聚焦格抢剩余时手动格的 0 权重保不保？），现有 allocateMin 模型需要重新设计。
- 评价：自动+手动统一于一个模型，理论最优雅；但语义纠缠、实现/验收成本最高，违背克制原则。**列为不推荐，除非小M想要「手动微调长期参与自动分配」的产品形态。**

---

## 5. 推荐方案落地轮廓（候选 B + D1 前置修复）

克制边界内的最小工作集：

1. **宿主 fork（前置，D1）**：`SplitDivider` 的 `onResize-end` 接收 event，提交终值 ratio 进 state 再 persistLayout（修 §2.5 缺陷）。无此修复，插件退位后宿主自身快照重建仍会回弹，方案不成立。
2. **插件事件层**：activate 时 document 级监听 `resize-start/resize-end`（同 `suppressNonPrimaryPanePointer` 挂载模式）；`resize-start` → 全局挂 `st-split-dragging`（LAYOUT_ANIM_CSS 已预置该规则，接线即可，D8）；`resize-end` + 1s 消抖（D7）→ 标记手动态。
3. **写入门禁（两处覆盖源统一，D6）**：手动态下 balanceTick 对该视图摘 `st-balance-on` 并跳过写入；列宽管理器 `apply()` 对该视图 return（tripped 同路径）。
4. **退出条件**：MutationObserver/快照对比窗格数变化 → 清手动态；HUD 显式按钮 → 清手动态（D3/D4）。
5. **不做的**（克制原则）：候选 C 权重融合、手动态持久化、per-pane 手动态、手动态角标/提示 UI——均明确排除（§6 相关决策点的「不做」即拍板项）。

验收口径（供后续 spec 参考）：拖拽全程跟手；松手后任意消息到达/快照重建布局不动；新增拆分窗格或关闭窗格后自动化回归；刷新后回到自动调衡。

---

## 6. 决策点清单（需小M拍板，每点附推荐默认值）

| # | 决策点 | 选项 | 推荐默认 |
| --- | --- | --- | --- |
| D1 | 宿主 fork 修复（resize-end 提交 ratio）是否纳入本需求 | 纳入（前置项）/ 只做插件侧 | **纳入**——方案成立前提，一行级 handler 改动 |
| D2 | 手动态粒度 | 整棵 split 视图 / 单格 per-pane | **整棵视图**——拖一格必动相邻格，per-pane 语义碎且状态多 |
| D3 | 手动态退出条件 | 仅显式按钮 / 结构事件自动+按钮兜底 / 另加超时回归 | **结构事件自动 + 按钮兜底**；不加超时（超时=候选 C 混入，可预测性差） |
| D4 | 显式恢复入口形态 | HUD 按钮 / 平铺台工具条 / 双入口 | **HUD「自动:开/关」旁加一枚**（单入口，克制） |
| D5 | 手动态标志是否跨刷新持久化（localStorage） | 持久化 / 不持久化 | **不持久化**——刷新回自动；比例已由宿主 settings 持久，手动态持久化会产生「僵尸手动态」排查负担 |
| D6 | 列宽管理器是否与格级共用同一手动态门禁 | 共用 / 只管格级 | **共用**——只管格级则列间拖拽仍回弹，等于没修完 |
| D7 | resize-end 后消抖宽限窗时长 | 0 / 500ms / 1s | **1s**——仅吸收连点/惯性抖动，不承担语义（语义在手动态，不在此窗） |
| D8 | 拖拽中过渡动画禁用（`.st-split-dragging` 预置规则接线） | 接线 / 不接 | **接线**——CSS 已预置（DEF-14 遗留），拖拽跟手性必要条件 |
| D9 | 手动/拖拽期间优先级评分是否继续累积（typing/recency 等） | 继续累积 / 一并冻结 | **继续累积、只暂停写入**——恢复自动时一次到位，避免恢复后连续追赶抖动 |

明确不做（如需推翻请指出）：候选 C 权重融合；手动态角标/横幅提示；per-pane 手动粒度；手动态持久化；拖拽中的逐帧插件响应（`resize` 高频事件只用于探测，不做逐帧写）。

---

## 7. 附：证据文件索引

| 事实 | 位置 |
| --- | --- |
| divider 事件派发/`dragging` 类/rAF 节流 | 宿主 `ui/src/components/resizable-divider.ts` |
| 拖拽帧直写 + resize-end 空提交 | 宿主 `ui/src/pages/chat/chat-page-pane-render.tsx` SplitDivider（c94d93504） |
| onResizePanes/onResizeEnd/persistLayout | 宿主 `ui/src/pages/chat/chat-page-state.ts:635-646, 397` |
| column/cell inline flex 绑定 | `chat-page-pane-render.tsx:245, 352` |
| 宿主基础 CSS（cell min-height:200px、column min-width:320px） | 宿主 `ui/src/styles/chat/startup-layout.css:995-1030` |
| 持久化格式（chatSplitLayout 归一化/pane id 保留） | 宿主 `ui/src/pages/chat/split-layout-persistence.ts` + `split-layout-types.ts` |
| balanceTick/allocateMin/minHOf/--st-grow 写入 | 插件 `src/control-ui.ts`（格级调衡节） |
| `!important` 消费规则 | 插件 `src/control-ui.css:18` |
| 列宽管理器（触发面/写入/熔断） | 插件 `src/control-ui.ts` mountSplitLayoutManager |
| 预置拖拽宽限规则（未接线） | 插件 `src/control-ui.ts` LAYOUT_ANIM_CSS 第 4 条 + `Docs/layout-anim-proposal.md` §4/§5 |
| host API 无布局暴露 | 插件依赖 `node_modules/openclaw/dist/plugin-sdk/control-ui.d.ts:542+` |

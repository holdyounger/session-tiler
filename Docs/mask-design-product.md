# session-tiler · 非活动窗格蒙版（Mask）状态语义方案

- 版本 v1.0 · 2026-12-05 · 产出角色：产品经理（agency-agents-full / product-manager）
- 对象：`projects/session-tiler/Docs/workspace-tiler-demo.html`（v3.0 列×格零和平铺）
- 原则：判定条件只用 demo 现有字段（可直译 JS）；需要扩展字段的地方单独标注为「扩展项」。

## 0. 一句话方案

非聚焦窗格在消息区上方盖一层近底色蒙版（opacity .94），蒙版只显示「**一个主状态行 + ≤2 个条件徽标**」；hover 降到 .45 预览底层消息，点击聚焦后蒙版溶解；面积份额 <9% 时蒙版降级为纯色层+状态点，≥20% 时追加最新输出预览。**聚焦窗格永远无蒙版**。

## 1. 数据基础：现有字段 → 蒙版用途

| 字段 | 类型 | 蒙版用途 |
| --- | --- | --- |
| `name` | string | 仅 phead 展示（ellipsis），蒙版**不重复** |
| `running` | bool | 「工作中」主判定 |
| `pinned` | bool | 条件徽标 📌 |
| `lastMin` | number | 相对时间（空闲/等你输入多久） |
| `lastTs` | ts | score 已用（<120s 加权）；蒙版不重复展示 |
| `msgs` | `[who,text][]` | `lastWho` 派生 + 最新一条预览 + 未读计数 |
| focused（`s.id===focusId`） | 派生 | 蒙版开关 |
| area（relayout 的 `areaMap`） | 0~1 | 三档降级阈值 |

蒙版渲染前的派生量（一次算出）：

```js
const last = s.msgs[s.msgs.length - 1] || ["sys", ""];
const lastWho = last[0];              // "user" | "agent" | "sys"
const unread = s.unread || 0;         // 扩展项：派生计数器，见 §8.3
const isFocused = s.id === focusId;
```

## 2. 状态分类学（判定式可直译 JS）

判定顺序 = 优先级，取第一个命中；每窗格同一时刻**只有一个主状态**（蒙版仅存在于非聚焦窗格，故全部条件含 `!isFocused`）：

| 优先级 | 状态 | key | 判定条件 | 主行文案示例 | 视觉 |
| --- | --- | --- | --- | --- | --- |
| 1 | 出错 | `err` | 真插件：`s.error != null`（扩展项）；demo fallback：`lastWho==="sys" && !s.running && /失败\|错误\|error\|fail/i.test(last[1])` | ⚠ 出错 · 点击查看 | 红 tint `rgba(239,83,80,.10)` + 红 dot |
| 2 | 工作中 | `work` | `s.running === true` | ● 工作中 · 〈最新 agent 句截 40 字〉 | 绿 tint `rgba(76,175,80,.10)`，dot pulse |
| 3 | 有新回复 | `reply` | `!s.running && lastWho==="agent" && unread>0` | ✦ 有新回复 · N 条未读 | 蓝 tint `rgba(79,140,255,.14)`（同 `--accent-dim`） |
| 4 | 等你输入 | `waityou` | `!s.running && lastWho==="agent" && unread===0` | ◇ 等你输入 · 〈lastMin〉分钟 | 无 tint，灰主行 |
| 5 | 空闲 | `idle` | 其余（`lastWho` 为 user/sys：刚建、系统消息结尾） | ○ 空闲 · 〈lastMin〉分钟前 | 弱灰 |

设计说明：

1. **「排队中」v1 砍掉**：demo 无队列字段，且 `send()` 即刻 `running=true` 会吞掉排队窗口期。真插件若存在并发排队，由 provider 事件置 `s.queued`（扩展项），在 work 与 reply 之间插一级。
2. **「出错」字段缺失**：demo 先用 sys 消息关键词 fallback，真插件接线 OpenClaw 错误事件后写 `s.error`。
3. **状态生命周期免状态机**：running 窗格流式输出时 unread 同步累积，主行仍是「工作中」（未读降级为徽标并列）；一旦停止，自动命中 reply → waityou → idle。work→reply→idle 链条由判定式天然形成，无需额外状态迁移代码。

## 3. 信息优先级与蒙版布局

**永远展示（蒙版之外，phead 原样保留）**：name（ellipsis + `title` 悬停全名）、share 份额徽章、dot（改映射主状态色）。→ 蒙版本体不重复 name 与份额。

**蒙版内容**（覆盖 msgs + pinput 区域）：

1. **主状态行（唯一）**：`[状态图标] [状态词] [· 补充短语]`，补充短语全部字段派生（见 §2 示例列）。
2. **条件徽标组**（右上角 absolute，最多 2 个）：
   - 未读 `N`：`unread > 0` 时显示，封顶 `99+`，accent 底；
   - 📌：`pinned === true` 时显示，中性底。
3. **副行（仅 tier-rich）**：最新一条 agent/user 消息单行 ellipsis 预览 + 右下角相对时间。

**多状态并存规则**：主状态行只出现一个（按 §2 优先级）；其余信息一律降为徽标或副行；任何蒙版元素总数 ≤3（主行 + 徽标组 + 副行）。

## 4. 交互规则

| 交互 | 行为 | 实现 |
| --- | --- | --- |
| hover | 蒙版 opacity `.94 → .45`，露出下层消息预览，蒙版不消失 | `.pane:not(.focused):hover .mask { opacity:.45 }`，`150ms var(--ease)` |
| mouseleave | 回 `.94` | 同 transition |
| 点击 | 聚焦该窗格 + 蒙版溶解 + caret 进输入框 | 复用现有 pane mousedown → `setFocus()`（mask 不拦截冒泡）；`.pane.focused .mask { opacity:0; visibility:hidden; pointer-events:none }`，`220ms var(--t-fade)`；`setFocus` 内补 `input.focus({preventScroll:true})`（现有 input focus handler 幂等，无循环） |
| hover ≠ 已读 | hover 不清零 unread，仅 focus 清零 | `setFocus` 内 `s.unread = 0` |
| 面积变化 | 蒙版档位实时跟随 `areaMap`（含 auto=false 冻结值） | 挂现有 `lastBadgeSig` 增量机制，见 §8.2 |

## 5. 面积降级三档（信息密度随份额衰减）

| 档 | 条件 | 蒙版内容 |
| --- | --- | --- |
| compact | `area < 0.09` 或窗格高 < 110px | 无文字：纯色层 + dot 状态色（名字仍在 header） |
| std | `0.09 ≤ area < 0.20` | 主状态行 |
| rich | `area ≥ 0.20` | 主行 + 副行预览 + 相对时间 |

```js
const tier = area < 0.09 ? 0 : area < 0.20 ? 1 : 2;   // area 取自 areaMap
```

徽标组三档都保留（未读数是最小不可降信息）。阈值可调，先用份额档验证，真插件可换像素阈值（ResizeObserver）。

## 6. 边缘情况

1. **全部空闲**：`focusId` 必有归属（该窗格无蒙版），其余 idle 蒙版**去图标、纯文字、无动画**——防止「满屏同款蒙版」噪音。demo 初始即此形态（1 work + 7 非聚焦）。
2. **多个 running**：各窗格独立显示「工作中」；dot pulse 只给「最近一次 tick 内 `msgs.length` 增长」的窗格（msig 含 `msgs.length` 天然实现）；不叠进度条、不加轮询动画。
3. **长会话名**：蒙版不含名字；phead `.pname` 已有 CSS ellipsis，补 `title={s.name}` 出全名悬停提示。不做 JS 丈量截断。
4. **消息爆发**：unread 逐条 +1；徽标**单次** pulse（animation 播 1 次结束，不循环）；封顶 `99+`；更新走 `scheduleRelayout` 的 rAF 节流，不逐条 DOM 抖动。
5. **只剩一个窗格**：即 focused，蒙版系统整体不渲染——零蒙版是合法态。
6. **关闭窗格**：mask 是 pane 子节点，随 `pane.remove()` 一并销毁，无清理负担。
7. **auto=false**：面积冻结，蒙版按冻结份额取档；结构操作触发的 `relayout("struct")` 照常刷新状态。

## 7. 反模式清单（蒙版不展示）

1. ❌ 消息流镜像 / 滚动日志——蒙版只做状态摘要，日志用 hover 预览或点击进详情。
2. ❌ 进度条 / 百分比——没有进度数据，假装精确。
3. ❌ idle 状态的常转 spinner / 呼吸动画——撒谎且制造集体噪动；动画仅限 work（dot pulse）与 reply 徽标单次 pulse。
4. ❌ 在蒙版重复 name 与份额——phead 已有，双份即冗余。
5. ❌ 纯颜色编码——色 + 图标 + 文案三重编码（色弱可用）。
6. ❌ 聚焦窗格挂未读徽标——focused 即已读。
7. ❌ 蒙版上放操作按钮（关闭/钉住/停止）——操作收在 header；蒙版纯展示，整面就是「点击=聚焦」的大热区。
8. ❌ 绝对时间戳时钟——只用 lastMin 相对时间；绝对时钟诱导逐秒刷新。
9. ❌ 蒙版全遮死（hover 也不透）——至少留 .45 预览，否则平铺失去「多会话同屏」的意义。
10. ❌ 错误红屏大面积高对比 + 闪烁——红 tint ≤10% 透明度、无闪烁；恐慌分级交给点击后的详情页。
11. ❌ 单窗格塞 >3 个信息元素——超出即降档，不许堆。

## 8. 实现挂点（对接现有 demo 代码）

1. **CSS**：`.pane { position:relative }`；`.mask { position:absolute; left:0; right:0; top:33px; bottom:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; background:rgba(18,20,24,.90); opacity:.94; z-index:5; transition:opacity 150ms var(--ease), visibility 220ms; }`（top=33px：phead min-height 32 + border-bottom 1）。状态 tint 用 `data-state` 属性驱动：`pane.dataset.state = st.key`，CSS 按 `[data-state="err"] .mask { background:rgba(239,83,80,.10) }` 等着色，dot 同法。
2. **渲染挂点**：relayout 内与 badge 同机制，新增独立签名：

```js
const st = maskState(s, area, isFocused);          // §2 判定 + §5 档位
const msig = st.key + ":" + st.tier + ":" + s.msgs.length + ":" + (s.unread || 0);
if (p.lastMaskSig !== msig) { p.lastMaskSig = msig; renderMask(p, s, st); }
```

（`ensurePane` 的 recP 初始补 `lastMaskSig: null`。）

3. **unread 计数**（`renderMsgs` 的追加 while 循环内，天然只计新消息）：

```js
if (s.id !== focusId) s.unread = (s.unread || 0) + 1;
```

清零在 `setFocus` 内：`const ss = byId(id); if (ss) ss.unread = 0;`

4. **出错演示注入**（header 临时按钮，验收后删除）：

```js
const s = sessions[Math.floor(Math.random() * sessions.length)];
s.running = false;
s.msgs.push(["sys", "编译失败：exit code 1"]);
relayout("err");
```

5. **扩展字段汇总**：`s.unread`（派生计数，demo 即可加）；`s.error` / `s.queued`（真插件事件接线，demo 可缓）。其余全部用现有字段。

## 9. 待小M确认（2 项）

1. 「出错」是否接受 demo 阶段 sys 关键词 fallback 的误报率？真插件建议直接接 OpenClaw 错误事件写 `s.error`。
2. 「排队中」v1 砍掉（无字段且窗口期被 `running=true` 吞并）——真插件有并发排队场景时再补一级，是否同意？

# session-tiler 等待主题色饱和度衰减 · 产品方案

> 版本：v2.2 提案稿（2026-12-07；v2 换道重写，v2.2 追加 bar-fill 章节，历史见文末变更记录）｜ 撰写：产品部 product-manager ｜ 仓库：session-tiler
> 事实边界：本文所有色值、行号、函数名均实测自 `src/control-ui.ts`（2026-12-07 工作区版本）；ramp 色值为对实测锚点的确定性 HSL 换算；未核实项显式标注「待核实」。本文为提案，不含任何代码改动。

## 一句话描述

平铺台蒙版「底色只讲年龄、语义色只讲状态」：底色统一为中性 graphite 五档（5 分钟一档离散跳变，T0 新鲜最亮、T4 久置沉底），状态语义收缩到状态点+左边条+徽章的恒定色、不随时间衰减，新鲜档独享静态光晕、头行 mono quiet 档位 chip——密集多会话墙上扫视即可数档、辨态，色相噪声归零。

## 背景与目标

### 背景与换道原因

- v1.0/v1.1 饱和度衰减路线（hue 锁定、饱和度随时间连续下降）经小M 实机验收否决（2026-12-07 18:49），两点：
  1. 密集多会话墙「什么色彩都有」，年龄信号淹没在六种色相的噪声里，视觉差不出；
  2. 连续时间梯度阈值不合理，应 5 分钟一档离散。
- 失败根因复盘与设计判据见下节「饱和度路线失败审计」；v2 换道：底色归中性、年龄走明度档位、语义色收缩恒定（one channel one job）。

### 目标

1. 底色中性化：蒙版底色从「按状态染色」改为统一 graphite ramp——深色主题自真机 idle 底 `#232830/#1e232b` 家族派生、浅色自 `#e9ebef` 家族派生；年龄是底色的唯一编码维度。
2. 档位离散化：5 分钟一档（T0-T4），档间跳变瞬时、可感知；六态各沿自身时长轴入档（等待族=等待时长、work=运行时长、err=出错距今）。
3. 语义色恒定收缩：状态点+左边条保留语义色、恒定不衰减；fresh 光晕仅 T0 存在、T1 起熄灭。
4. 档位 chip：头行 mono quiet 文本（如 `15'+`），非 pill、无 glow。
5. 密集墙可读：12 格混合六态五档同屏，扫视可数档、可辨态。

### 非目标

见文末「不做范围」。

## 现状审计（实测）

### 六态色值总表（事实基线）

来源：`MASK_CSS`（L1059 起）。CSS 注释自称「五态底色」（L1063、L1070），因 idle 复用 `.st-pmask` 默认底色；叠加 `maskStateOf` 的 idle key（L1342、L1387）后实际六态。H·S0 为 hex 的标准 sRGB HSL 换算（bg 主色）。注意：v2 中本表 bg 列仅作现状基线与 C3b 子变体的 work/err 语义底参照；C3a 下六态 bg 全部退役、换 graphite ramp。

| 状态 | 语义 | 深色 bg / bg2 | 深色 H·S0 | 浅色 bg / bg2 | 浅色 H·S0 | 行号（深/浅） |
|---|---|---|---|---|---|---|
| idle | 空闲 | `#232830` / `#1e232b` | 217°·15.7% | `#e9ebef` / `#e2e5ea` | 220°·15.8% | L1064 / L1071 |
| work | 工作中 | `#1e3024` / `#182a1e` | 140°·23.1% | `#dfefe2` / `#d5e9d9` | 131°·33.3% | L1065 / L1071 |
| reply | 有新回复 | `#332a14` / `#2c2410` | 43°·43.7% | `#f8ead0` / `#f4e2c0` | 39°·74.1% | L1066 / L1071 |
| waityou | 等你输入 | `#2f2713` / `#292210` | 43°·42.4% | `#f7e9cf` / `#f3e1bd` | 39°·71.4% | L1067 / L1071 |
| err | 出错 | `#361d1d` / `#2e1818` | 0°·30.1% | `#f8e4e4` / `#f4d9d9` | 0°·58.8% | L1068 / L1071 |
| waitsub | 子任务执行中 | `#122b2e` / `#0e2326` | 186°·43.8% | `#d8ebe7` / `#cde5e0` | 167°·32.2% | L1069 / L1072 |

底色使用方式：双色线性渐变 `linear-gradient(180deg, var(--st-mask-bg,#232830), var(--st-mask-bg2,#1e232b))`（L1062）；样式注入点 `styleEl.textContent = MASK_CSS`（L1708）。

### 语义色与文本元素清单（实测，C3 的恒定语义载体）

| 元素 | 色值 | 行号 |
|---|---|---|
| 边条 `--st-side`（5px，`::before`） | work `#4caf50` / reply `#4f8cff` / waityou `#ffb74d` / err `#ef5350` / waitsub `#26a69a`；idle 无覆盖 → 默认 `#5c636e` | L1074-L1079 |
| 状态点 `.st-pm-dot`（8px） | work `#4caf50`+光晕 / err `#ef5350` / waityou `#ffb74d` / waitsub `#26a69a`+光晕；兜底灰 `rgba(127,127,127,.5)`（reply 无专属规则） | L1087-L1091 |
| 徽章 | work `#4caf50` 系（L1115）、err `#ef5350` 系（L1119） | L1115、L1119 |
| err 标题色 | `#ef9a9a`（`.st-pmask[data-state="err"] .st-pm-ntitle`） | L1097 |
| 头行时间槽位 `.st-pm-time` | mono 字族 / 9px / quiet（color-mix 48%）/ tabular-nums；renderMask 写入 `st.when \|\| st.meta` | L1093、L1401-L1402 |

边条/点/徽章色两主题同值（L1075-1079、L1087-1091 均无 `[data-theme-mode]` 前缀）。宿主页底色不在 `control-ui.ts` 内 → 待核实（影响浅色 T4 档与页底的贴近度校准）。

### 状态机、时长轴与渲染链（实测，v2 继续复用）

- `maskStateOf`（L1330）：互斥优先级注释 L1347，分支 err L1348 / work L1357 / waitsub L1367 / reply L1374 / waityou L1380 / idle L1386。
- 时长兜底链（L1339-1340）：

```ts
const activityMs = s ? (s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0) : 0;
const waitMin = activityMs > 0 ? Math.max((now - activityMs) / 60000, 0) : 0;
```

- `durMin` 已是逐态正确的时长轴（v2 档位化直接消费，零新增管线）：work = 本地 `runStartAt` 运行时长（L1358-1359）；err / waitsub / reply / waityou / idle = `waitMin`（L1352、L1368、L1375、L1381、L1386），真实时长不封顶（L1350 注释）。
- 渲染链：

```text
boot: window.setInterval(tick, 500)     （L1698、L1724）
  └─ maskTick
       ├─ const st = maskStateOf(...)                  L1492
       ├─ sig 签名（含 Math.round(st.durMin)，分钟粒度）L1493-1498
       ├─ sig 变化才调 renderMask(...)                 L1499
       │    ├─ 只写 dataset.state（L1393）与文本/宽度；颜色由 CSS 驱动
       │    └─ time 槽位写入：time.textContent = st.when || st.meta   L1401-L1402
       └─ styleEl.textContent = MASK_CSS（样式注入）    L1708
```

- 既有过渡仅 opacity 220ms（L1082）与 `prefers-reduced-motion` 降级（L1084）；hover 退霜 `opacity:.28`（L1081）。既有热力条封顶 `DUR_CAPS = { WAIT: 30, RUN: 10, ERR: 60, IDLE: 480 }`（L1309）。

## 饱和度路线失败审计（v1.x 否决复盘）

### 实机否决结论（小M，2026-12-07 18:49）

v1.0/v1.1 的「hue 锁定 + 饱和度随时间连续衰减」在真机密集多会话墙验收中被否决：① 「什么色彩都有」，年龄信号视觉差不出；② 连续时间梯度不合理，应 5 分钟一档。以下三条根因均有 unslop 设计判据支撑（判据原文引自 `/home/montarius/.openclaw/workspace/skills/unslop/SKILL.md`）。

### 根因①：色彩通道双任务，hue 噪声淹没饱和度信号

v1.x 让同一块底色同时承载两个维度——hue=状态、饱和度=年龄。单通道双任务下，密集墙 6 种色相本身就是 6 股噪声源，而深色主题饱和度信号每分钟步长仅约 0.15pp（曲线 B、Smin=13% 实测换算），扫视时完全被色相差异吞没——这就是实机「什么色彩都有、差不出」的机制。对应判据，语义色只应承载语义、表面保持中性：

> Semantic colors only carry meaning, like green for a good change and red for an error, and they are toned down to sit inside the palette.
> —— unslop SKILL.md §2 Color

### 根因②：连续渐变不符合分类感知，扫视读不出档

人对平铺墙的扫视是分类判断（新 / 旧 / 很旧），不是插值读数。v1.x 连续曲线每分钟微步长（深色底 0.15pp、边条最大约 3.5pp）单步不可感、又无档位可归堆，实机读不出年龄差。v2 改为 5 分钟离散档位 + 深色相邻档 ≥6pp 明度差，跳变瞬间可感知、档位可数——扫视从「读数」变「数档」。

### 根因③：大面积彩色热力底违反 quiet chrome

v1.x 六态彩色底就是六块大面积彩色表面，占满整个视口，正是「slop 把丰富度铺在 chrome 上」的形态。unslop 对应用表面的判据是明确的：

> In apps and dashboards the backgrounds, surfaces, borders and text stay neutral, the graphite ramp or something just as grey. People look at them for hours and the content has to carry the color. A screen whose background reads as orange, brown, blue or green has gone too far.
> —— unslop SKILL.md §2 Color

> Quiet chrome. Navigation, buttons and text use the tinted neutrals and one accent. Nothing glows, nothing competes with the bright element.
> —— unslop SKILL.md「What good looks like」

### v1.x 遗产中仍然有效的部分

- 逐态时长轴（`durMin`：work=runStartAt，其余=waitMin，L1358-1359/L1340）——v2 档位化直接复用；
- sig 分钟粒度重渲（L1493-1498）——5 分钟档位跨越必然触发重渲，零新增 timer；
- 渲染链接线收敛点（renderMask L1392/L1393）——v2 接线位置不变；
- 六态色值表与语义色清单（上文）——现状基线与 C3b 参照。

## 主推方案 C3「中性归底 + 5 分钟档位」

### C3-1 中性 graphite ramp（两主题五档）

深色主题：H=217°、S=15% 恒定（自 `#232830` 家族派生），仅降明度——档位越高越「沉」；T0（27%）略高于现 idle 底（16.3%），新鲜格呈「抬起」感、久置格沉向页底。相邻档 6pp，满足档间明度差 ≥6pp 的建议下限。

| 档 | 时长区间 | L | 换算 bg | 相邻步长 | 观感 |
|---|---|---|---|---|---|
| T0 | 0-5 min（新鲜） | 27% | `#3b424f` | — | 抬起、醒目 |
| T1 | 5-10 min | 21% | `#2e343e` | −6pp | 归位 |
| T2 | 10-15 min | 15% | `#21252c` | −6pp | ≈现 idle 底水位 |
| T3 | 15-30 min | 9% | `#14161a` | −6pp | 沉 |
| T4 | ≥30 min（封顶） | 3% | `#070709` | −6pp | 沉底（文字对比反而更高） |

浅色主题：H=220°、S=15.8% 恒定（自 `#e9ebef` 家族派生），档位越高越「升向背景」（页底方向）。

| 档 | 时长区间 | L | 换算 bg | 相邻步长 |
|---|---|---|---|---|
| T0 | 0-5 min | 83% | `#cdd1da` | — |
| T1 | 5-10 min | 86% | `#d6d9e1` | +3pp |
| T2 | 10-15 min | 89% | `#dfe1e7` | +3pp |
| T3 | 15-30 min | 92% | `#e7eaee` | +3pp |
| T4 | ≥30 min | 95% | `#f0f2f4` | +3pp |

两点诚实说明：

1. 浅色主题 3pp 步长低于 ≥6pp 建议下限——浅色可用明度域仅约 13pp（83→95，页底约 97-98% 待核实），5 档 × 6pp = 24pp 物理不可达。浅色的辨档以 chip 为兜底通道（见 C3-4）+ 档位边框明度辅助，demo 校准；深色主题完全满足下限。
2. 渐变结构保留：每档 bg2 = 同档 L−2pp 换算（对齐现 `#232830→#1e232b` 的 ΔL≈2pp 结构），即「单一中性内的微渐变」，符合 unslop 对渐变的许可边界：

> A gradient is allowed only as a small tone shift inside one neutral, like an active row going from #2b2b2b to #1f1f1f. Never from one hue to another.
> —— unslop SKILL.md §2 Color

### C3-2 档位离散化（5 分钟一档，小M 指定口径）

```text
T0 新鲜:  t <  5        chip 不显示（新鲜由 T0 亮档 + 光晕表达）
T1:       5  ≤ t < 10   chip「5'+」
T2:       10 ≤ t < 15   chip「10'+」
T3:       15 ≤ t < 30   chip「15'+」
T4 封顶:  t ≥ 30        chip「30'+」

t = st.durMin（分钟）：
  等待族 waityou/waitsub/reply 与 idle = waitMin（L1340，即出错距今/等待/闲置各自语义）
  work = runStartAt 运行时长（L1358-1359）
```

档宽 5/5/5/15/∞——前密后疏：注意力集中在「刚发生」的半小时，30 分钟后统一「很旧」，无需再细分。档位判定是纯函数（三次比较），跨档由 sig 的分钟粒度重渲天然驱动（L1493-1498），零新增 timer。

### C3-3 语义色恒定收缩（one channel one job）

- 状态点+左边条保留语义色、恒定不随时间衰减（v2 核心承诺，语义色清单见现状审计表）；徽章与 err 标题红 `#ef9a9a`（L1097）同样恒定。
- fresh 光晕从「work/waitsub 常亮」（L1088、L1091）改为「T0 档位专属」：仅 `[data-age-tier="0"]` 的点带同色静态光晕，T1 起熄灭；静态、无呼吸（不做呼吸光晕——unslop 动效趟：移除无理由循环的 breathing glows）。
- reply 点色补齐建议（现状缺口）：reply 无专属点色规则（L1087 兜底灰），建议补 `#4f8cff`（与边条同源，L1076），使 T0 光晕通道五态统一；idle 点保持灰、无光晕（终态语义，刚空闲的格子也无需「新鲜」强调）。此为建议项、非现状事实。
- 收缩的含义：语义色的「面积」从整块底色收缩到 5px 边条 + 8px 点 + 小徽章，色相只出现在语义小元素上——正是 quiet chrome 的表面判据所要求的形态。

### C3-4 档位 chip（头行 mono quiet 文本）

- 复用既有头行时间槽位 `.st-pm-time`（mono 字族 / 9px / color-mix 48% quiet / tabular-nums，L1093），renderMask 写入点在 L1401-L1402——零新增 DOM、零新增样式类。
- 内容按档映射：`5'+` / `10'+` / `15'+` / `30'+`；T0 维持现有 `st.when` 相对时间文案。确切文案措辞 demo 定。
- 非 pill、无 glow、无图标。unslop 细节趟判据原文：

> Counts and meta become quiet text, often mono and muted, instead of glowing pills.
> —— unslop SKILL.md §7 Details

- chip 与明度 ramp 互为冗余双通道：深色扫视看明度档位，浅色主题（步长物理受限）与色弱场景读 chip。

### 子变体：C3a 全态中性 vs C3b 等待族中性

| 维度 | C3a：全六态中性底 | C3b：等待族中性 + work/err 保留淡语义底 |
|---|---|---|
| 底色规则 | 六态 bg 全部退役，统一 ramp（现状审计表 bg 列整体废弃） | waityou/waitsub/reply/idle 入 ramp；work/err 保留现语义底（L1065/L1068、L1071）恒定不入档 |
| quiet chrome 纯度 | 最高：色只存在于点/边条/徽章等小元素 | work/err 密集时墙上仍有大片绿/红底，色彩噪声未根除 |
| 与实机否决点的对应 | 直接根除「什么色彩都有」 | 只治理等待族一半 |
| err 外周显著性 | 靠红边条（L1078）+红点（L1089）+红徽章（L1119）+红标题（L1097）四重恒定语义色 | 额外有淡红底，外周视觉最保险 |
| 规则复杂度 | 单轨：一套 ramp | 双轨：ramp + 保留语义底两套并存 |
| 主要风险 | err 在密集墙的外周可辨性下降 | 治理不彻底；双轨规则长期维护成本 |

推荐：C3a。理由：实机否决的根因是「大面积彩色底 + 色彩通道双任务」，C3b 保留了其中一半；C3a 才是根因级治理，且 err 的显著性已由四重恒定语义色兜底（v2 中语义色恒定，比 v1.x「err 也会被衰减变淡」反而更强）。放行门槛：12 格密集墙盲测（≥2 个 err 格混入五档分布），err 定位 ≤3s；不通过则回退 C3b（仅改 CSS 档位规则的覆盖范围，接线不变）。

## 备选案（留档，均不作为主案）

- Q 案：年龄消耗条（几何通道）。设想：蒙版底边一条 2px 线性缩短的中性条，几何长度编码年龄。保留理由：几何与色彩零冲突、读数精确、对色弱用户友好。否决为主案的理由：每个 tile 新增一条几何元素，本身就是密集墙的新视觉噪音（与「少元素、quiet chrome」的精神相悖）；且明度档 + chip 双通道已覆盖年龄表达。定位：C3 的可选附加件——若 demo 后浅色主题辨档仍不足再评估。
- R 案：等待族单色热力（等待族底色保留单一 hue，以饱和/明度编码年龄）。否决理由：①仍是大面积彩色底，正面违反 quiet chrome 判据（见失败审计根因③引文）；②单色连续梯度在密集墙回到「连续渐变扫视读不出档」的同一机制坑（失败审计根因②），只是缩小了范围、没有改变机制。全案否决，仅留档。

## bar-fill 显示逻辑问题与优化（v2.2 追加）

### 现状问题审计（实测）

热度条结构：容器 `.st-pm-bar`（4px 高、中性底，L1108）；填充 `.st-pm-bar-fill`（宽度过渡 400ms、默认 accent 色，L1109），颜色由 `data-level` 决定：low `#4caf50`（L1110）/ mid `#ffb74d`（L1111）/ high `#ef5350`（L1112）/ neutral `#566070`（L1113）。宽度与 level 由 renderMask 写入（L1420-L1421），ratio 与 level 逐态产出于 `maskStateOf` 六处 return（L1354、L1362、L1371、L1377、L1383、L1388）：

```ts
// 六处同构，仅 cap 不同（L1309：DUR_CAPS = { WAIT: 30, RUN: 10, ERR: 60, IDLE: 480 }）
ratio: Math.min(durMin / DUR_CAPS.ERR, 1),
level: durMin < DUR_CAPS.ERR * 0.4 ? "low" : durMin < DUR_CAPS.ERR * 0.75 ? "mid" : "high",
```

三个问题：

1. 信号饱和失效：`Math.min(durMin / cap, 1)` 把 ratio 钳制在 1——超过 cap 的会话恒满宽。cap（10-480 分钟）远小于真实会话寿命，大多数真实格子都处于超 cap 状态，密集墙实际呈现满屏满宽条：宽度通道对使用者失效（小M 22:01 报障①）。
2. 四态 cap 不一致：RUN 10 / WAIT 30 / ERR 60 / IDLE 480（L1309）——同一条 100% 宽的条，work 只跑了 10 分钟、idle 已闲置 8 小时，同宽不同龄，跨状态比较无意义；level 三段阈值（cap×0.4 / ×0.75，L1354 等）随之失真（报障②）。
3. 与年龄色彩通道无分工约定：bar（连续、cap 截断）与档位通道（v2 的 5 分钟离散 ramp + chip）都在表达时间，粒度不同（连续 vs 5 分钟档）且从未约定分工边界。注：v1.x 时代此冲突的对象是边条+点（当时也随时间衰减），v2 的语义色恒定收缩已消解该对冲突；现存的未约定分工是 bar vs 档位通道。

### 三个优化方向并列

#### 方向一「耗尽式」（推荐）

条从满开始随年龄消耗：100% → 0% @30min，语义 =「剩余注意力」；耗尽后进入静默端态（hairline 空条或整条降透明度，约 0.35，demo 校准），永远不会卡死在 100%。

```text
fill%  = 100 × max(0, 1 − t/30)        t = durMin（分钟），全态统一 30min 窗口
t ≥ 30 → 端态：宽 0%，容器降级 hairline / opacity 约 0.35
level 重映射（复用既有色板 L1110-L1113，驱动变量由「已消耗」换为「剩余」）：
  剩余 >60% → low（绿·平静）   30%~60% → mid（橙·注意）   ≤30% → high（红·将耗尽）   端态 → neutral 灰
```

推荐理由（对照 unslop 判据）：

1. 根治信号饱和：宽度全区间单调有效，不存在卡死在 100% 的状态——报障①的直接解；
2. 端态可辨且安静：hairline/降透明度端态符合 quiet chrome——退出注意力而不消失，不新增图形元素；
3. 通道分工清晰：条 = 30min 窗口内的分钟级连续读数，档位色 = 5 分钟粒度粗分类，chip = 文本兜底——三层粒度递进、互不重叠；
4. 与档位制同刻收敛：t=30 时条恰好耗尽、底色恰好落 T4、chip 恰好 `30'+`——三通道同一时刻达成「很旧」共识，无歧义；
5. 实现量小：复用既有 bar-fill 元素、400ms 宽度过渡（L1109）与四色板（L1110-L1113），仅改 ratio 公式与 level 阈值。

#### 方向二「分段点亮式」

30min 窗口 6 段（每段 5min）逐段点亮，与档位制共享 5 分钟基准网格（v2 档位为五档 T0-T4、档宽 5/5/5/15/∞；同源的是 5min 网格，段数 6 与档数 5 不必相等）；满格后降透明度转灰端态。

不推荐为主案的理由：① 点亮即累积，满宽仍是卡死语义，端态只是补丁，报障①的根因未解；② 分段把 4px 条变成 6 格格纹，密集墙上格纹是新增视觉噪音，且「分段进度」的心智暗示与年龄语义相斥（进度条暗示任务推进）；③ 段边界在非整数 DPR 下易渲染模糊。

#### 方向三「满格转灰端态」

保持 ratio 填充至 100%，cap 后整条降饱和转中性灰——保留「完成感」但视觉退出。

不推荐为主案的理由：满宽卡死本身未修——cap 后所有格子都是 100% 灰条，宽度信号依旧失效（问题①原样存在），仅靠颜色退出；且「完成感」收益存疑：年龄条不是任务进度条，满格并无完成语义可言。

### 四态 cap 不一致的处理：统一 30min 窗口（推荐）

- bar 统一 30min 窗口（与档位制 T3 上沿、chip `30'+` 对齐）：条通道完全状态无关，同宽 = 同龄，跨状态可比（修复问题②）；
- err/work 的紧急语义不依赖条：v2 语义色恒定通道（红边条 L1078 / 红点 L1089 / 红徽章 L1119）已承担状态紧急度，条只管年龄——one channel one job；
- DUR_CAPS（L1309）统一后仅 WAIT=30 被 bar 消费，RUN/ERR/IDLE 三值失去消费者（ratio 是唯一使用处，L1354-L1388）——实现时建议移除或注释保留历史；
- 保留逐态 cap 的唯一理由是「work 想更快进入满宽提示」，但 work 的新鲜度已由 T0 光晕与「已跑 X」nmeta 真实时长文案（L1419）表达，bar 无需差异化。

### 实现接线（行级定位，随方向一）

1. 公式替换点：`maskStateOf` 六处 return 的 ratio/level 字段（L1354、L1362、L1371、L1377、L1383、L1388）改为耗尽式计算——建议抽为纯函数（如 `attentionBar(durMin)` 返回 `{ fill, level }`）由六处共用，可单测；
2. 宽度写入点：renderMask 的 `barFill.style.width = Math.max(4, …)`（L1421）——端态分支需放行 0%（现有 4% 残宽逻辑与耗尽归零冲突，必须处理）；端态容器降级在此处加 class；
3. 端态样式：`.st-pm-bar` / `.st-pm-bar-fill`（L1108-L1113）追加端态规则（hairline / opacity），不新增动画、不动既有 400ms 宽度过渡；
4. 更新时机：复用 sig 分钟粒度重渲（L1493-1498），跨分钟必重渲，零新增 timer。

## 实现路线（两条，含接线点行级定位）

### 路线 1：dataset 档位 + CSS 档位类（推荐）

思路：档位是离散状态，用 `data-age-tier` 属性驱动 CSS 档位规则——比 v1.x 的连续计算更简单，CSS 单一来源。

```ts
// 纯函数（示意命名，实现时可调整）；sig 分钟粒度（L1493-1498）天然驱动跨档重渲
function ageTierOf(durMin: number): 0 | 1 | 2 | 3 | 4 {
  if (durMin < 5) return 0;
  if (durMin < 10) return 1;
  if (durMin < 15) return 2;
  if (durMin < 30) return 3;
  return 4;
}
```

接线点（三处）：

1. CSS 档位规则：L1064-1072 的六态底色选择器（C3a）改为五档规则，ramp hex 落常量：

```css
/* 示意：C3a 下六态 bg 规则（L1064-1072、L1065-1069 的 data-state 选择器）整体退役 */
.st-pmask{--st-mask-bg:#3b424f;--st-mask-bg2:#343a45}          /* T0 默认 */
.st-pmask[data-age-tier="1"]{--st-mask-bg:#2e343e;--st-mask-bg2:#282d36}
.st-pmask[data-age-tier="2"]{--st-mask-bg:#21252c;--st-mask-bg2:#1b1f26}
.st-pmask[data-age-tier="3"]{--st-mask-bg:#14161a;--st-mask-bg2:#101215}
.st-pmask[data-age-tier="4"]{--st-mask-bg:#070709;--st-mask-bg2:#060608}
```

（bg2 = 同档 L−2pp 换算，示例值按此式给出；浅色主题同构走 `[data-theme-mode="light"]` 前缀规则，替换 L1071-L1072。）

2. TS 注入：renderMask（L1392）内 `mp.mask.dataset.state = st.key`（L1393）之后写 `mp.mask.dataset.ageTier = String(ageTierOf(st.durMin))`；光晕档控把 L1088/L1091 的常亮 box-shadow 规则移入 `[data-age-tier="0"]` 作用域。
3. chip 写入：复用 L1401-L1402 的 time 槽位——T0 写 `st.when`，T1-T4 写档位文本（`5'+` 等）；C3b 回退时仅恢复 work/err 的 data-state 底色规则，其余接线不动。

优点：离散类名切换、无逐帧计算；CSS 单一来源、两主题规则集中；去掉 dataset 注入即整体回退现状；档位跳变天然瞬时（无过渡叠加）。
缺点：MASK_CSS 常量段需要一次结构改造（约 10-14 行）。

### 路线 2：renderMask 直写 inline style（仅限 demo 快速通道）

同一接线位置直接 `mp.mask.style.background = <档位色>`、L1402 写 chip 文本，不动 MASK_CSS 常量，约 10 分钟出可玩 demo。
缺点：inline style 会盖掉主题分派（需 JS 自查主题）、色值散落 TS 无法 CSS 兜底回退、与「CSS 单一来源」相悖——仅限手感验证，验收版必须走路线 1。
附注：v1.x 的 `filter:saturate()` 路线随饱和度方案一并废弃（见失败审计），不再列为备选。

## 可读性与无障碍约束

1. 文字对比度：深色最浅档 T0 `#3b424f` × 主文字 `#e4e6ea`（var fallback，L1092）按 WCAG 相对亮度式估算约 8:1，T4 近黑更高——深色全档余量充足；浅色最浅档 T4 `#f0f2f4` 的深色文字对比充足，但 secondary/muted 文字（color-mix 48-72% 透明度系，L1083、L1093）在 T0/T4 两端需抽样实测（浅色主题文字色值由宿主注入，MASK_CSS 内无字面量 → 待核实，验收抽样覆盖）。
2. 辨档双通道：深色相邻档 ≥6pp 明度差（满足建议下限）供扫视；浅色 3pp 物理受限、由 chip 兜底；色弱用户走 chip 文本通道。
3. 辨态恒定通道：边条/点/徽章/err 标题四重语义色恒定不衰减——v2 相比 v1.x 的本质改进是 err 显著性不再随年龄衰减（v1.x 中 err 也会被褪色）。
4. 「灰度化红线」语义更新：底色本就是中性 graphite（设计意图，非退化），红线对象由「底色不得变灰」转为「语义色永不灭失」——状态点/边条恒色即红线，任何档位下不得熄灭（reply 未读徽章同理）。
5. 动静合规：档位切换为瞬时类切换，无 transition 叠加（L1082 既有 opacity 过渡不动、不新增）；光晕为静态存在/消失，无呼吸动画；`prefers-reduced-motion`（L1084）行为不变。

## 验收标准

### 应该发生

1. t<5min 的六态格子：底色 = 各主题 T0 档；状态点/边条/徽章/标题语义色与现状一致（新鲜态语义零回归）；work/waitsub 点光晕点亮（仅 T0）。
2. 每态沿自身时长轴跨档（work=运行时长、err=出错距今、其余=等待/闲置时长）；跨档瞬间底色整档跳变、肉眼可感知（深色相邻档 6pp）；无渐变过渡。
3. T1 起光晕熄灭、chip 出现且随档更新（`5'+` → `10'+` → `15'+` → `30'+`）；T0 无 chip、光晕静态。
4. 12 格密集墙（六态混合、五档分布）同屏：扫视可数档（明度 + chip 双通道）、可辨态（恒定语义色）；err 格盲测定位 ≤3s（C3a 放行门槛）。
5. 任意档位下边条/点/徽章色值恒定——抓任意两时刻对比，语义色零漂移。
6. 深/浅主题切换时 ramp 正确映射；500ms tick 架构不变（L1698/L1724），重渲频率维持分钟级。

### 绝对不能发生

1. 语义色（状态点/边条/徽章/err 标题红）随时间衰减、变淡或熄灭——真机红线，任何档位、任何主题不得发生。
2. 出现任何呼吸、闪烁、脉动或档位间的过渡渐变——档位跳变必须瞬时；`prefers-reduced-motion` 行为不变（L1084）。
3. 底色按状态染色回归（C3a 口径下；除非小M 明确选择 C3b 回退，work/err 语义底除外）。
4. 蒙版布局、尺寸、排版档位（tier / rich / richv / st-h）或 hover 退霜行为（L1081）发生任何变化。
5. 任何主题、任何档位下文字对比度低于现状同组合（含 secondary/muted 角色）。
6. demo 代码进入 src/（demo 页面只允许存在于 Docs/ 或工作区 temp，验收后删除）。

## 不做范围

- 语义色恒定承诺：状态点/边条色值不随年龄衰减、不熄灭（one channel one job，v2 核心边界）。
- 不引入动画、过渡、呼吸光晕；不新增 transition；不改 L1082 既有 opacity 过渡。
- 不改布局尺寸与排版体系：tier / rich / richv / st-h 及 L1062 起的结构样式全部不动。
- chip 不新增图形组件（无 pill、无 glow、无图标），复用 L1093 既有槽位与字体口径。
- 不动既有文本通道：nmeta「等了 X / 已跑 X」文案与 DUR_CAPS 热度条（L1309）保持原样。
- 不做 R 案（等待族单色热力，已否决）；不默认做 Q 案（年龄消耗条，仅留档为可选附加件）。
- 不做设置面板、手动覆盖、按窗格差异化档位（如有需求另立提案）。
- demo 不进 src：临时验证页面置于 Docs/ 或工作区 temp，验收后即弃。

## 变更记录

| 版本 | 日期 | 变更内容 | 影响范围 | 依据 |
|---|---|---|---|---|
| v1.0 | 2026-12-07 | 初稿：等待族四态饱和度衰减、Smin=35%、衰减面=底色+边条、三曲线对比推荐 B | 全文 | 主会话下发的原始需求与方案骨架 |
| v1.1 | 2026-12-07 | 范围扩六态（逐态时长轴+Tfull 表）；Smin 35%→12~15%；衰减面主次倒转（边条+点为主）；err/work 改「hue 零变化、饱和可衰减」；新增变更记录段 | 全文 | 小M 三点验收反馈（18:28） |
| v2 | 2026-12-07 | 饱和度路线经实机验收否决（密集墙色彩噪声差不出 + 时间梯度应 5 分钟一档），新增「饱和度路线失败审计」章节（引 unslop 判据原文：quiet chrome / 中性表面 / 语义色只承载语义 / mono quiet meta）；主推方案换道为 C3「中性归底 + 5 分钟档位」：graphite 五档 ramp（深色 6pp 步长/浅色物理受限声明）、语义色恒定收缩（点+边条恒色不衰减、T0 专属静态光晕、reply 点色补齐建议）、档位 chip（复用 L1093 槽位）、子变体 C3a/C3b 并列推荐 C3a（放行门槛=12 格密集墙盲测）；备选 Q/R 留档；实现路线改档位类方案；验收新增密集墙可辨与跳变可感知；不做范围新增语义色恒定承诺 | 全文 | 小M 两点实机验收反馈（18:49） |
| v2.2 | 2026-12-07 | 追加「bar-fill 显示逻辑问题与优化」章节：审计三问题（ratio=min(durMin/cap,1) cap 后恒 100% 信号饱和失效、四态 cap 10/30/60/480 不一致跨状态不可比、与档位通道分工未约定）；三方向并列（耗尽式/分段点亮式/满格转灰端态），推荐耗尽式 + 统一 30min 窗口（剩余注意力语义、hairline 静默端态、与 T4/`30'+` chip 同刻收敛、复用既有四色板、处理 4% 残宽冲突）；附行级接线点（L1354-L1388 公式、L1421 写入、L1108-L1113 端态样式） | 新增章节；C3 主案与一句话描述不变 | 小M bar-fill 报障（22:01） |

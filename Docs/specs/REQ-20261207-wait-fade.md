# REQ-20261207-wait-fade · 等待主题色饱和度衰减 V2（真机部署版）

> 级别：P1 ｜ 会话：[sess:6fda] ｜ 日期：2026-12-07 ｜ 状态：已获小M 部署授权（19:03「先部署 V2 版本吧」）
> 选型历程：V1（等待族衰减）→ V2（全态衰减）→ V3（中性档位，方案 Docs/wait-saturation-proposal.md）→ **小M 拍板回选 V2 + 渐进式 1/3/5/7 分钟锚点**。V3/C3 方案留档不实施。

## 一、目标

会话蒙版的主题色（状态边条 + 状态点）随该状态持续时长渐进式降饱和（hue 保留），让「刚有动静」的窗格在密集墙上立刻跳出来，「等了很久」的自然退后。全六态参与（idle 本底低于地板恒定）。

## 二、用户行为（真机可感）

- 打开平铺台，观察任意蒙版窗格：状态边条（左侧 5px）与状态点的颜色饱和度在 **1 / 3 / 5 / 7 分钟**四个锚点各降一档，肉眼可辨；
- 状态色相不变（waitsub 恒 teal、waityou 恒 amber…），辨状态能力不受衰减影响；
- 新鲜（<1 分钟）的 work/waitsub 状态点带光晕；进入 1 分钟档后光晕消失（去装饰，防久置格伪活跃）；
- 每分钟整点自动跨档（复用既有 sig 分钟粒度重渲，无新增 timer）。

## 三、应该发生什么

1. 档位映射（按各态时长轴 durMin）：`<1min→0 档；1-3→1；3-5→2；5-7→3；≥7→4（地板）`；
2. 饱和衰减：`S' = max(12, S0 × FACTOR[step])`，FACTOR = `[1, 0.72, 0.5, 0.32, 0.12]`；S0 ≤ 12%（如 idle 灰）恒定不抬升；
3. 亮度补偿：`L' = min(L0 + 2×step, L0 + 8)`（衰减同时微提亮，保感知权重单调）；
4. 衰减面：边条（`--st-side`）+ 状态点（`--st-dot`），以 inline CSS 变量注入、原 CSS 状态色保留为 step 0 回退值；
5. work 按 RUN 轴（运行时长）、err 按 ERR 轴（出错距今）、waitsub/waityou/reply 按 WAIT 轴（等待时长）入档（durMin 既有语义，零新增管线）；
6. hue 全程不变（HSL 换算确定性，hex→hsl 纯函数）。

## 四、绝对不能发生什么

1. **语义色 hue 不得漂移**——waitsub 任何档位都必须仍是 teal 系（不得偏绿/偏灰到不可辨）；
2. **不得引入新的定时器**——颜色刷新只能复用既有 500ms tick + sig 分钟粒度；
3. **idle 本底不得被抬饱和**（地板只降不抬原则）；
4. 文字对比度不得低于现状（衰减只作用于边条/点装饰元素，正文/标题/meta 零改动）；
5. 不得回退既有特性：waitsub 六态、balance-layer、richv v2.2、icon 双元素、anim-switch-latency（rIC 调度/安静窗）全部保留——本分支为部署态超集。

## 五、边界与非目标

- 蒙版底色（--st-mask-bg 热力板）**不做衰减**（demo V2 的 ≤+4pp 微亮补偿不实施，保持底色现状，缩小回归面）；
- HUD 队列面板 / 墙徽章颜色不在本单范围；
- 真机浅色主题与深色主题同逻辑生效（HSL 纯函数与主题无关）；
- 时间锚点常量集中于 `src/wait-fade.ts`，后续调参改常量即可。

## Plan

### 任务拆解

1. `src/wait-fade.ts` 新模块：`FADE_ANCHORS=[1,3,5,7]`、`FADE_FACTORS=[1,0.72,0.5,0.32,0.12]`、`S_FLOOR=12`、`ageStepOf(durMin)`、`fadeHexColor(hex, step)`（hex→HSL→S/L 调整→`hsl()` 串）纯函数；
2. `tests/wait-fade.test.ts`：先红灯（模块不存在），覆盖档位边界/地板钳制/hue 保留/idle 恒定/L 补偿上限/单调性；
3. `src/control-ui.ts` 接线：renderMask 内按 `ageStepOf(st.durMin)` 注入 `--st-side`/`--st-dot` inline 变量 + `dataset.faded`；CSS：状态点 background 改 `var(--st-dot, 原hex)` 回退、`[data-faded] .st-pm-dot{box-shadow:none}`；
4. 门禁：tsc --noEmit / vitest 全量 / plugins build ×2 / validate；
5. 部署：单写窗口（已向 e5d497be、acc19e7b 申请）→ origin-path 回同步 EXT + manifest 自洽检查 + reloadAndResume。

### 测试策略

- 新增 `tests/wait-fade.test.ts` ≥10 例（红灯→绿灯）；
- 回归：全量 vitest（基线 64+ 新增用例数）+ tsc 0 错 + run-all FAIL 集与基线一致（26 存量）。

### 交付门禁（DoD）

- [ ] tsc rc=0
- [ ] vitest 全量绿（新增用例全绿）
- [ ] plugins build ×2 逐字节一致 / validate valid:true
- [ ] manifest 自洽（entry 与 styles 同 hash 目录）
- [ ] EXT 部署后 bundle 指纹验证（FADE_ANCHORS/ageStep 特征在产物）+ generation 递增
- [ ] 真机验收清单交小M（1/3/5/7 分钟跳档、hue 辨识、光晕消失）

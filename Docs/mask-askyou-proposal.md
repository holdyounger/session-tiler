# session-tiler · 蒙版「等你输入」盲区分析与 askyou 状态提案

- 版本 v1.0 · 2026-12-07 · 产出角色：产品（爪爪 dashboard 主会话）
- 触发：小M 2026-12-07 19:33 反馈——「某一个处于蒙版状态的 session 给了我几种选项让我要选，这时候我没有办法通过蒙版现有的状态判断哪 session 需要我来选择输入」
- 交付形态：本文档只做现状分析 + 方案提案，**不改 src、不部署**；demo 待方向拍板后再做（沿用「先提案后 demo」流程）
- 可信度标注：✅ = 已对照宿主 bundle（OpenClaw 2026.12.3，`dist/control-ui/assets`）或插件源码核实；⚠️ = 待 dev 实测/待小M 仲裁

---

## 1. 问题陈述

蒙版现有的「等你输入」（waityou）是**兜底推断态**，不是「有选项挂着等你选」的真实信号。后果：

1. **语义稀释**：普通答完闲着的会话和真正挂着 ask_user 选项/审批卡的会话，在蒙版上是同一个橙色 waityou（`--st-side:#ffb74d`），无法区分；
2. **更坏的形态（⚠️ 待实测）**：ask_user 挂起期间宿主 run 并未结束，roster 行 `hasActiveRun`/`status` 很可能仍是 running——此时蒙版按现有优先级会显示绿色「工作中」；用户看到的是"它还在干活"，实际是"它停下来等我拍板"，方向完全相反；
3. **多窗格并发时**：小M 原话场景——多个蒙版窗格里只有一个在等选择，现有状态没有任何一档能把这一个挑出来。

## 2. 现状与根因

### 2.1 现有状态机（src/control-ui.ts `maskStateOf`，✅ 源码核实）

判定顺序：`err > work > waitsub > reply > waityou > idle`

| 状态 | 触发条件（真实数据源） | 问题 |
| --- | --- | --- |
| err | `s.status === "failed"` | ✅ 真信号 |
| work | `hasActiveRun / running / queued` | ⚠️ ask_user 挂起时可能误吞进这一档 |
| waitsub | 子树活跃计数（session-state.ts） | ✅ 真信号 |
| reply | `s.unread === true` | ✅ 真信号 |
| waityou | 不 running、无未读、`lastMessagePreview` 非空 | ❌ **兜底推断**，本提案要修的盲区 |
| idle | 其余 | — |

### 2.2 根因

roster（宿主会话名册）没有「待人工输入」字段——插件侧消费的 `ControlUiSession` 只有 `hasActiveRun / status / unread / lastMessagePreview / lastAssistantMessage / activitySummary` 等字段（✅ 插件源码核实，无 ask/approval 相关字段）。所以 waityou 当年只能拿「最后一条是谁说的 + 有没有未读」做近似。

但**窗格 DOM 里有真信号**（见 §3）——插件本来就运行在宿主页面里、每 500ms tick 逐窗格扫 DOM，检测成本可控。

## 3. 可用信号盘点（✅ 宿主 bundle 2026.12.3 核实）

| 信号 | DOM 特征 | 说明 |
| --- | --- | --- |
| ask_user 待回答 | `.chat-tool-row--running` + 工具名 `ask_user`（卡片头部 toolName/aria-label）；文案态 "Asking you a question"（答完变 "Asked…"） | 卡片渲染于窗格消息列表内，随窗格可定位；选项按钮挂在卡内 |
| exec 审批待决 | `.exec-approval-card` 系列类（`exec-approval-card / -header / -title / -actions`） | 同样在消息列表内；⚠️ 已批准后类名如何回落需 dev 确认，防误报 |

工程侧注意（写进 spec 的边界）：
- 类名/文案基于宿主 **2026.12.3 bundle**，升级可能脱节——沿用 harness HOST-SEMANTICS 的既有先例，检测失败时**降级回现状 waityou**，不做硬依赖；
- i18n 文案不可作主判据（随语言变），类名 + 工具名为主、文案为辅。

## 4. 产品方案

### P1（核心）新增第一梯队状态 `askyou`「需要你决策」

- **判定**：窗格消息列表存在未决 ask_user 卡 或 未决 exec 审批卡（§3 特征 + 防抖，见 P4）。
- **优先级**：插到 `err` 之后、`work` 之前——即新顺序 **`err > askyou > work > waitsub > reply > waityou > idle`**。理由：ask_user 挂起时若 roster 仍报 running（V1 待实测），askyou 必须压过 work 才能修正「假工作中」；err 仍保持最高（红=故障必看，且与 askyou 同现概率极低）。⚠️ 此排序是开放点，小M 可改。
- **视觉**：独立色相 **紫**（建议 `#ab47bc`，与现有 绿/蓝/橙/红/青 五色均拉开）；dot + 侧条 + tint 同步换色（沿用现有 `data-state` 变量机制，暗/亮两套主题各补一档）。
- **文案**（pickTitle 池，同会话哈希稳定）：「等你选择」「挂着问题等你答」「需要你拍板」；审批场景 label「待批准」。badgeCls 同名 `askyou`。
- **动效**：askyou 是唯一允许**呼吸脉冲**的状态（dot 微呼吸，2s 周期，`prefers-reduced-motion` 关闭）。⚠️ 现有反模式清单禁循环动画——本条作为刻意的唯一例外提请拍板；不同意则用静态高亮边框替代。

### P2 列表与角标联动

- 窗格数字徽章（session-icon 空间编号，已有 `maskRuntime.list.update` 同源链路）：askyou 窗格的序号徽章叠加 askyou 色 + 小感叹点；
- 侧栏列表行（st-user-rail）：同 tick 推送 ask 标志，行尾加同色点。让用户在列表视图也能一眼看到「哪几个在等我」。

### P3 全形态保底信号

compact / st-h 横条 / st-richv 竖条各档，askyou 至少保留：dot 变紫 + 侧条变紫（与「未读数是最小不可降信息」同级）。富通知卡（rich 档）动作行给「点击去选择 →」。

### P4 防抖与降级

- 连续 2 个 tick（1s）命中才置 askyou；卡片消失（已答/已批）下一 tick 即回落，不闪烁（复用现有 `sig` 幂等签名机制）；
- DOM 检测抛错或特征失配 → 该窗格回落现状 waityou，整体功能不劣化。

### P5（可选增强，默认不做）

- ask_user 多问时显示「N 问待答」（计数需读卡内 questions 结构，⚠️ 脆弱）；
- 聚合提示：列表头部「2 个会话等你决策」。
- **不做调衡加权**：2026-12-07 小M 已拍板聚焦抢占（非聚焦格 weight=0），cellScore 加权无生效面，此路封死。

## 5. 判定优先级修订表（P1 落地后）

| 优先级 | 状态 | 判定 | 视觉 |
| --- | --- | --- | --- |
| 1 | err | `status==="failed"` | 红 |
| 2 | **askyou（新）** | 未决 ask_user / 审批卡（DOM，防抖） | **紫 + 呼吸（待拍板）** |
| 3 | work | roster 运行态 | 绿 |
| 4 | waitsub | 子树活跃 | 青 |
| 5 | reply | unread | 蓝 |
| 6 | waityou | 兜底推断（语义收窄为「闲着，最后一句是它说的」） | 橙 |
| 7 | idle | 其余 | 灰 |

## 6. 验证项（dev 实测清单，spec 阶段转用例）

1. **V1**：ask_user 挂起期间，roster 行 `hasActiveRun`/`status` 实际值——决定 askyou 压过 work 的必要性是否成立（本文档 §1.2 的前提）；
2. **V2**：exec 审批卡批准前后的类名差异（防「已批仍报未决」误报）；
3. **V3**：同一 session 被多窗格引用/粘滞绑定期间，DOM 检测的窗格归属正确性（复用 assignSessions 的绑定结论，不自行另判）;
4. **V4**：暗/亮主题两套色板下 askyou 紫色的可读性；
5. **V5**：检测失败降级路径——人为改类名后蒙版回落 waityou、不报错不空白。

## 7. 开放点（等小M 仲裁）

1. askyou 优先级放 err 后还是最顶？
2. 呼吸脉冲要不要（反模式清单的唯一例外）？
3. 紫色 `#ab47bc` 是否顺眼，还是要换色相？
4. P5 聚合提示这期做不做？

## 8. Demo 交付记录

- **mask-askyou V1**（2026-12-07 22:0x）：`Docs/mask-askyou-demo.html`——四区块：基线（现网盲区演示）+ 方案A 紫·呼吸 + 方案B 紫·静态 + 方案C 琥珀强化 + 方案D 聚合提示（叠加层）；各区块独立控件（A 呼吸开关 / D 聚合条显隐+定位闪烁）；尾部方案对比表。小M 反馈：动画不可见。
- **mask-askyou V2**（2026-12-08 14:0x，小M 指令「动画优化+unslop」）：V1 区块留档，新增三档强化动画 + 诊断横幅：
  - V2-A 雷达 ping（推荐）：状态点扩散环 1.6s/圈，直播/录制同款语义，chrome 保持安静；
  - V2-B 顶条扫掠：状态条亮段周期扫过 2.4s/趟，横条档适配好，窄竖条档（2px 顶条）建议回退 A；
  - V2-C 底色呼吸：整卡紫 tint 0.06→0.32 起伏 2.8s/轮，任意形态档可见，多卡并发需限幅；
  - 环境诊断横幅：检测 prefers-reduced-motion（V1 看不到动画的两个可能原因：①V1 动画本身过弱——主因；②系统减弱动态效果禁用循环动画）；各区块「重播一次」按钮 reflow 重启 + .force 强制播放有限次；
  - unslop 对齐：动效只挂「需要你决策」活状态、解释状态而非装饰；◆ 字形改为 CSS 圆点；无新增发光/渐变装饰。访问：`http://localhost:4173/mask-askyou-demo.html`
- 待小M 审核（V2 更新）：①动画形态 ping/扫掠/底色呼吸择一或组合；②V1 窗格色彩形态；③D 聚合条；④优先级。审核后出 spec/plan 派单。
- **V2.2（2026-12-08 14:5x，小M 三报 ping「全无」→ 截图实证修复）**：真因不是环境——ping 环渲染在结霜蒙版层**下面**（demo 的 dot 在真实窗格头，蒙版盖顶），被暗色渐变罩死；此前只采样 opacity 数值证明"动画在跑"，未亲眼看可见性（unslop 第一步教训：必须 render + look）。修复：dot+环搬进蒙版头行（与生产 st-pm-dot 同位，生产实现无此 bug），环 2px 描边、扩张 3.5 倍（14→49px），chromium 四帧连拍复核环清晰扩散（20→28→40→46px 渐隐）。
- 拍板状态不变：动画形态已选 **V2-C 底色呼吸**（已合并主线 80bd94e）；V2-A ping 现已可见，可作对照评审。访问加版本参数防旧缓存：`http://localhost:4173/mask-askyou-demo.html?v=4`；区块头「自检 N」计数器每 0.8s 跳数（不跳=旧缓存）。
- **拍板（2026-12-08 14:18）**：动画形态选定 **V2-C 底色呼吸**（紫 askyou 态，tint 0.06→0.32、2.8s/轮）；demo V2-C 区块已标「已选定」。剩余开放点：优先级排序、D 聚合条是否本期做——确认后出 spec/plan 派单。

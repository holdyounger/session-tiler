# REQ-20261208-mask-askyou · 蒙版新增 askyou「需要你决策」状态

> 级别：P2（session-tiler · OpenClaw Control UI 本机插件）· 2026-12-07 小M 反馈
> 现象：会话挂着 ask_user 选项 / exec 审批卡等待人工选择时，蒙版现有状态区分不出来——
> 要么混进橙色 waityou（兜底推断），要么（ask_user 挂起期间 run 未结束）误显绿色「工作中」。
> 产品/demo 线：`Docs/mask-askyou-proposal.md` + `Docs/mask-askyou-demo.html`（小M 已选 **V2-C 底色呼吸**）。
> 分支：`feat/mask-askyou`（基于 main）。

## 1. 目标

窗格消息列表存在**未决 ask_user 卡**或**未决 exec 审批卡**时，蒙版显示独立第一梯队状态
**askyou「需要你决策」**（紫 #ab47bc + 底色呼吸动画），与普通 waityou/work 明确区分，
让小M 一眼定位到哪个窗格在等他选。

## 2. 用户行为

小M 看非活动窗格蒙版：等选择的窗格整卡紫色 tint 缓慢呼吸、dot 紫、徽标「待选择」（审批场景「待批准」）、
动作行「点击去选择 →」；点击聚焦后揭霜直接看到选项卡。普通答完的会话仍为橙 waityou，无动效。

## 3. 应该发生什么

- **检测（DOM，每 tick 逐窗格）**：
  - ask_user 未决：窗格内存在 `.chat-tool-row--running` 且该行文本含 `ask_user`（宿主卡片头部渲染原工具名；i18n 文案不作主判据）；
  - exec 审批未决：窗格内存在 `.exec-approval-card`（宿主 2026.12.3 bundle 实证类名家族）。
- **防抖**：连续 ≥2 tick（1s）命中才置 askyou；信号消失下一 tick 即回落（复用 tick 周期，不引入常驻定时器）。
- **优先级（修订）**：`err > askyou > work > waitsub > reply > waityou > idle`——askyou 压过 work
  （修正「假工作中」），err 仍最高（红=故障必看）。err 与 askyou 同现概率极低，若同现按 err。
- **视觉**：紫 `#ab47bc`（深色主题 bg #2c2033/#241a2b，浅色 #f2e8f8/#ecdff3，侧条/dot 同色）；
  底色呼吸动画 tint 0.08→0.28、2.8s ease-in-out；`prefers-reduced-motion: reduce` 时动画停用、
  静态 tint 固定 0.18（状态色区分度保留）。
- **文案**（pickTitle 池，同会话哈希稳定）：「等你选择」「挂着问题等你答」「需要你拍板」；meta「已等 N 分」。

## 4. 绝对不能发生什么

1. **不得误报「已答完」**：ask_user 已回答（行不再是 running 态）不得继续判 askyou；检测失败
   （选择器失配/异常）必须降级回现有判定链，不允许 askyou 常驻。
2. **不得覆盖更高优先级**：`status==="failed"` 时仍显示 err；askyou 分支插在 err 之后、work 之前。
3. **不得串窗格**：检测只在当前窗格子树内进行（复用 assignSessions 的绑定结论），不得把其他
   窗格的 ask 卡算到本窗格头上。
4. **不得无未决卡时挂动画**：非 askyou 状态不得出现任何循环动画（反模式清单维持）。
5. 不得改 roster 数据获取方式与 assignSessions 绑定逻辑（检测是叠加信号，不是替代）。

## 5. 边界与非目标

- **非目标（本期不做）**：列表数字徽章/侧栏 st-user-rail 的 askyou 联动标记；页面顶部聚合条
  「N 个会话等你决策」（小M 未拍板做，留后续）；ask_user 多问计数「N 问待答」。
- 检测特征基于宿主 **2026.12.3 bundle**，升级可能脱节——降级路径必须始终可用（⇒ §4.1）。
- 真实实现的呼吸动画**遵循系统减弱动态偏好**（demo 为审核用 WAAPI 驱动不受偏好影响，
  生产遵循——小M 本机若开启该偏好则生产显示静态紫 tint 0.18，状态仍可区分）。
- ⚠️ 待实测（实现时验证）：① ask_user 挂起期间 roster `status/hasActiveRun` 实际值
  （验证「假工作中」前提）；② exec 审批卡批准后类名回落形态（防「已批仍报未决」）。

## 6. 实现切片（plan）

1. **新模块 `src/ask-signal.ts`**：`detectAskSignal(root: ParentNode): boolean` 纯查询函数
   （只用 `querySelectorAll`，便于桩测试；零 SDK 依赖）。
2. **`src/control-ui.ts`**：
   - `MaskView["key"]` 联合类型加 `"askyou"`；`TITLE_POOLS` 加 askyou 池；
   - `maskStateOf(…, askPending = false)` 新参数 + askyou 分支（err 之后、working 之前）；
   - `maskTick`：每窗格 `detectAskSignal(el)` + 2-tick 防抖计数 → 传入 maskStateOf；
     sig 签名追加 askyou 位；窗格清理循环同步清防抖计数；
   - `MASK_CSS`：askyou 深浅两套色板 + dot 辉光 + 呼吸动画 + reduce-motion 静态降级。
3. **测试 `tests/ask-signal.test.ts`（先红灯）**：
   - detectAskSignal：running 行含 ask_user→true；running 行无 ask_user→false；ask_user 文本但行非
     running→false；exec-approval-card 存在→true；空窗格→false；
   - maskStateOf：askPending 优先于 work（假工作中被修正）、低于 err；无 askPending 时行为与现状
     逐字段一致（反向守卫）；askyou 各字段（label/ntitle 池/动作行/时长档）断言。
4. **门禁**：vitest 全量 + `tsc --noEmit`（退出码逐条核验，不吞管道）。

## 7. 交付与合并（小M 2026-12-08 14:19 授权：测试通过后可合并主线）

- 分支 `feat/mask-askyou` 实现 → 红灯证据 → 实现 → 全量绿 → `tsc` 0 →
  **commit（[sess:zhuazhua-main] 标签）→ merge main → push origin**。
- 部署（EXT 单写窗口流程）不在本次授权内，合并后另行协调。

## 8. DoD

- [ ] vitest 全量绿（新用例 + 存量回归）+ tsc --noEmit 0
- [ ] main 已含 askyou 状态（合并 + 推送）
- [ ] spec 全文已提交小M审核（打回则返工）

## 9. R2 迭代（2026-12-08 15:17 小M：雷达 ping 也不错，保留，进插件配置用户自选）

- **决策**：ping 与底色呼吸两种动效并存，插件头部新增「askyou动效：呼吸/雷达」切换按钮，
  持久化 `session-tiler.mask-anim.v1`，默认 breathe（原拍板不变）。
- **实现**：`parseMaskAnimStyle` 白名单（非 ping 一律回落 breathe）；蒙版层 `data-st-anim`
  属性门控两套 CSS 动画（breathe=::after 紫 tint 起伏；ping=头行 dot 的 .st-pm-ring 扩散环，
  MASK_HEAD_HTML 加 ring 元素）；建层时应用 + 按钮切换即时生效。
- **测试**：tests/mask-anim.test.ts 5 例（白名单解析 + 持久化降级），全量 94/94、tsc 0。
- **合并授权沿用**：本需求线小M 已授权测试过即并主线。

## 10. R3 迭代（2026-12-08 15:34 小M：/new 新建会话蒙版显示「空闲会话」不合适）

- **语义裁定**：从未启动的会话 ≠ 空闲（空闲=干完活在歇）。无助手输出且无消息预览 → 新状态
  **fresh「新会话 · 待开工」**：中性灰复用 idle 色板（不新增色相）、无动效、文案「刚创建 · 待开工」，
  rich 档动作行「发第一条消息启动 →」；优先级仅高于 idle：
  `err > askyou > work > waitsub > reply > waityou > fresh > idle`。
- **判定**：`!lastAssistantMessage && !lastMessagePreview`（从未产生任何可见内容）；有用户消息但
  无助手回复的场景维持现状（罕见且语义不明，留待真实样本再议）。
- **否决项**：复用 waityou（会污染「等你输入」=已答完待回应 语义）；无蒙版留白（空窗格观感差）。
- **测试**：fresh 判定 + 反向守卫（有助手输出仍 waityou）；存量 m2「idle 基线」用例随行为变更
  同步更新（bare 会话现判 fresh，用例目的=waitsub 回落不受影响，改断言并注明）。

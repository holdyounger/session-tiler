# REQ-20261207-waitsub-mask-state · 蒙版误报「空闲」：等待子智能体识别

> 级别：P2（OpenClaw Control UI 本机插件）· 2026-12-07 小M 报障
> 现象：某会话实际在等待子智能体（spawn 后 yield/agents_wait 挂起），蒙版显示「空闲会话」。
> 分支：`fix/waitsub-mask-state`（基于 main；部署超集另融合 fix/balance-decouple-mask）

## 1. 目标

父会话自身 run 已结束（`hasActiveRun` 假/缺、`status=done`），但名下仍有**活跃子智能体**时，
蒙版不得判为 idle「空闲会话」（也不得误判为 waityou「等你输入」/reply「有新回复」），
应显示独立状态 **waitsub「等待子智能体返回」**，并按「忙碌」语义参与优先级评分与格级调衡。

## 2. 用户行为

小M 在平铺台/工作区看非活动窗格蒙版：子智能体执行期间，父会话窗格显示
teal 色「等待子智能体返回」通知卡（N 个子智能体执行中 + 已等时长），不再灰显为空闲；
优先级评分、窗格权重、min-height 分档（88px 档）同步按忙碌处理。

## 3. 应该发生什么

- 识别依据（子行反查，已实证网关真实数据下发该投影）：
  名册行满足 `subagentRole 非空 && parentSessionKey === 父.key && 活跃`
  （活跃 = `hasActiveRun===true || status∈{running,queued}`）→ 父会话 waitsub。
- 状态互斥链（新）：`err > work > waitsub > reply > waityou > idle`。
- 每轮 tick（500ms）由名册全量重算子活跃映射，子会话全部结束后父会话立即回落原有判定。

## 4. 绝对不能发生什么

1. **fork 行不得误判**：`forkedFromParent=true` 的分流行有 `parentSessionKey` 但无
   `subagentRole`，不得计入子智能体（实测数据中两类行并存，已验证可区分）。
2. **不得覆盖更高优先级**：父自身 `failed` → err；父自身 running/queued → work；
   waitsub 只在两者都不成立时生效。
3. **不得永久卡死在 waitsub**：子行消失/全部终态后必须回落 reply/waityou/idle
   （映射每 tick 重算，无任何跨 tick 残留状态）。
4. 独立可见会话（sessions_create 类，无 subagentRole）不得被当作子智能体证据。

## 5. 边界与非目标

- 不改子智能体会话的平铺排除规则（DEF-13 维持）。
- 不依赖父行 `childSessions`/`swarm` 字段（真实投影未下发，只信子行关联）。
- 不做子智能体逐个列出/进度百分比（名册只有计数）。
- 不改宿主数据获取方式（仍 `host.sessions.rows` + 观察行 extraRows 合并）。

## 6. 实现切片

1. 新模块 `src/session-state.ts`：`activeSubParents()` / `isBusyRow()` 纯函数（零依赖，可独立测试）。
2. `src/control-ui.ts` 接线：`refreshSubBusy()`（rankedSessions/maskTick/balanceTick 三个入口刷新）
   + `isBusy()` 语义替换（score/cellWeight/minh/卡片点/HUD/墙徽章）
   + `maskStateOf` 增 waitsub 分支 + `MASK_CSS` 六态色板（teal #26a69a 系，深浅两套）。
3. 测试 `tests/session-state.test.ts`（先红灯：等待子代理会话当前判为 idle）。
4. 门禁：vitest 全量 + `tsc --noEmit`。

## 7. 验收口径

- [ ] vitest 全量绿（新用例 + 存量回归）
- [ ] tsc --noEmit 0 错
- [ ] 单写窗口部署后，真实 spawn 子智能体场景蒙版显示 waitsub（小M 视觉验收）

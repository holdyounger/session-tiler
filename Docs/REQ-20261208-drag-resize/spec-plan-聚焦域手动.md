# REQ-20261208-drag-resize spec/plan（聚焦域手动优先 · 切换全量重算）

> 性质：session-tiler 插件功能 + 宿主 fork 前置修复。L3 P2。授权编写制，本文档即开工回复提交物。
> 依据：小M 18:20 拍板「聚焦域手动 · 切换全量重算」+ 调研二轮（21 来源）+ 产品调研一轮（9 决策点，按推荐默认值走）。

## spec

### 目标
session-tiler 支持宿主拖拽分割条：拖拽时插件让位（跟手），松手后手动尺寸在**当前聚焦期间**保持稳定；**切换聚焦或窗格结构变化时，自动调衡全量重算**（manual 丢弃）。

### 用户行为与应该发生什么
1. 用户拖拽分割条（列内/列间）→ 窗格**跟手**移动（插件停写、摘 `st-balance-on`，宿主内联 flex 接管）
2. 松手 → 尺寸保持（宿主提交 ratio 到状态 = fork 前置修复；插件进入手动态 latch，绑定当前聚焦格）
3. 手动态期间 → 插件停写该 view（无回弹）
4. 切换聚焦 / 窗格增删 → latch 清除，自动调衡全量重算（320ms 过渡动画回归）

### 绝对不能发生
1. 手动态期间插件写任何 grow/minh 变量（回弹）
2. 拖拽帧期间出现 320ms 过渡动画（必须跟手）
3. 拖拽/手动态影响非当前 split view 或蒙版内容渲染
4. focus 未变但结构未变时触发全量重算（误清）
5. 调衡开关关闭（balance disabled）时手动逻辑改变既有禁用语义

### 边界与非目标
- 单窗格/无 divider：不触发
- 不持久化 manual 到 localStorage（重启回自动，符合 1a 语义）
- 列宽管理器：当前架构列宽由 cell var 统一 allocate，无需单独挂点（实现时验证，若有独立写点则一并门禁）
- 非目标：触摸端、跨 view 拖拽、manual 持久化

## plan

| # | 任务 | 验证 |
|---|---|---|
| 1 | 宿主 fork 补丁 v2：resize-end 提交最终 ratio（前置缺陷修复） | fork 构建 + 代码在服务 chunk |
| 2 | 插件 red：tests/drag-manual.test.ts 5 例（r1 摘 balance-on / r2 拖拽期停写 / r3 手动态保持 / r4 聚焦变化清 latch 全量重算 / r5 结构变化清 latch） | 红灯 |
| 3 | 插件实现：manualLatch 状态机 + balanceTick 门禁 + 事件接线（resize-start/resize-end capture） | 绿灯 |
| 4 | 门禁：tsc / vitest 全量 / build / validate / suite-anim + run-all 对账 | 全绿零新增红 |
| 5 | 部署：插件 reload（gen++）+ 宿主 UI swap（戳对齐） | 服务链验证 |
| 6 | 小M 验收：拖拽跟手、松手保持、切聚焦全量重算 | 体感 |

## 决策点落定（按调研推荐默认值）
- D2 粒度：列级 suspension（拖拽影响整列，实现最简）
- D3 退出条件：聚焦变化 OR 结构变化（1a 语义）
- D4 恢复入口：无需显式按钮（切换即恢复）；重置=切走再切回
- D5 持久化：不做
- D7 消抖：balanceTick 500ms 天然节流
- D8：拖拽期摘 st-balance-on 同时禁过渡（跟手）

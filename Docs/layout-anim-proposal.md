# 布局动画方案提案（自动调整窗格尺寸的过渡效果）

> 日期：2026-12-07 ｜ 需求：小M 反馈自动调整时窗格大小变动生硬、无动画 ｜ Demo：`Docs/layout-anim-proposal.html`
> 状态：方案提案（产品+技术分析），待小M 选型 + 研发评审接线点。未动 src。

## 1. 现状

布局引擎 `relayout` 直接重写 `el.style.flexGrow = Math.round(share × 1000)`，尺寸变化瞬时跳变。窗格数量级 2–8 个，每次 relayout 涉及全部窗格的列宽（flex-grow）与格高（flex-grow）。

## 2. 技术路线对比（研发评审用）

| 路线 | 原理 | 优点 | 代价 | 结论 |
| --- | --- | --- | --- | --- |
| **A. CSS transition on flex-grow**（推荐） | 声明式 `transition: flex-grow <dur> <curve>` | 一行 CSS；可中断续接（transition 天然支持）；零 JS 状态 | flex-grow 插值是布局动画（每帧 reflow）——但窗格数量级小（2–8），开销可接受 | **推荐** |
| B. JS rAF 补间 flexGrow | 每帧插值写 style | 可控性最强（自定义 easing/可暂停） | 维护成本高于声明式，无额外收益（效果与 A 等价） | 否决 |
| C. FLIP / transform 缩放 | 合成层动画零 reflow | 理论最流畅 | 聊天内容会被 transform 缩放→文字模糊变形；活内容窗格不可接受；实现复杂度高一档 | 否决 |

## 3. 两档参数（同一实现，不同时长/曲线）

| 档位 | 参数 | 气质 | 适用 |
| --- | --- | --- | --- |
| **A 柔和** | `320ms cubic-bezier(.22,.8,.3,1)` | 克制、跟手；与蒙版过渡同款曲线（全局一致性） | 默认推荐 |
| **B 利落** | `200ms cubic-bezier(.33,.66,.66,1)` | 动画存在感低，工具感 | 高频自动调整嫌晃时 |

## 4. 约束（unslop §9 Motion 采纳）

- **一条 easing 曲线 + 少量时长**，全局唯一（与蒙版 220ms/400ms 过渡曲线家族一致）
- **prefers-reduced-motion 禁用**（项目已有先例：蒙版 transition none）
- **拖拽手动调整期间禁用过渡**——跟手性优先；否则每 tick 重写 flexGrow 会与拖拽打架（这是本需求唯一的工程接线点，见 §5）
- 不做弹性 spring/bounce、不做入场 stagger、不循环动画
- 中断续接：CSS transition 天然支持（过渡中重设目标值会从当前值续接），连续触发场景（输入焦点快速切换）无需额外处理

## 5. 研发接线点（实现时的已知工作项）

1. `.chat-split-view__cell`（宿主窗格类）加 `transition: flex-grow <dur> <curve>`——具体类名以宿主实际 DOM 为准
2. **拖拽宽限**：分隔条拖拽期间给布局根挂 `.dragging` 类（CSS 里 transition:none），拖拽结束移除——与列宽管理器的「手动拖拽宽限窗」增强项（DEF-14 分诊提出）天然互补，建议一并设计
3. `prefers-reduced-motion` 媒体查询兜底
4. 位置冻结哲学不变：动画只作用于尺寸/位置过渡，列序/格序永不动画

## 6. Demo 使用

`layout-anim-proposal.html`（4173 可访问）：

- 顶部「布局动画方案」组：无动画（现状基线）/ A 柔和 / B 利落
- 点「后台会话开始工作」触发一次布局重排，对比三档效果
- 「连续触发×3」模拟 2.4s 内三次布局变化（输入焦点快速切换场景），观察中断续接表现
- A/B/C 蒙版模板照旧可切（动画独立于蒙版形态）

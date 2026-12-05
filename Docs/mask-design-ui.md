# session-tiler · 非活动窗格蒙版（pmask）视觉规范

- 适用对象：`projects/session-tiler/Docs/workspace-tiler-demo.html`（v3.0，深色主题）
- 角色：UI 设计部 design-ui-designer 产出；产品侧提供状态语义（工作中 / 空闲 / 需要关注），本文负责视觉呈现
- 精度承诺：所有数值可直接落进 `<style>`；色值均给出 rgba/hex
- 设计基调一句话：**聚焦窗格是亮着的工作台，非活动窗格是结霜的玻璃卡片**——保留身份可辨（是谁/在干嘛/占多大），隐去内容细节；hover 或聚焦时霜层融化。

## 0. 分层模型

```text
┌─ .pane（需补 position:relative）────────────────┐
│  .phead    真实 UI，被霜层覆盖（z 自动）         │
│  .msgs     真实 UI，被霜层遮蔽                   │
│  .pinput   霜层底部渐透 → 输入框保持可辨          │
│  .pmask    inset:0 霜层+信息层  z-index:5        │
│   ├─ ::before   顶部 2px 状态条（签名细节）       │
│   ├─ .pm-row    会话名 + 状态徽章 + 份额徽章      │
│   └─ .pm-meta   最近活跃时间                      │
└─────────────────────────────────────────────────┘
```

DOM 约定（在 `.pane` 末尾追加一个子元素，phead/msgs/pinput 不动）：

```html
<div class="pane" tabindex="0">
  <!-- 现有 .phead / .msgs / .pinput 保持原样 -->
  <div class="pmask" aria-hidden="true">
    <div class="pm-row">
      <span class="dot"></span>
      <span class="pm-name">CI 构建排障</span>
      <span class="badge work">工作中</span>
      <span class="badge share">23%</span>
    </div>
    <div class="pm-meta">最近活跃 12 分钟前</div>
  </div>
</div>
```

- `aria-hidden="true"`：屏幕阅读器读底层真实 DOM（phead 有同名/同徽章），蒙版层不重复朗读
- `pointer-events: none`：点击穿透——点输入框 = 聚焦并直接输入（现有 input focus 逻辑不变），点空白 = setFocus（现有 mousedown 逻辑不变）；触屏无 hover，首点即聚焦，天然成立
- 徽章直接复用现有 `.badge` 类名体系；JS 渲染时同一 sig 同时写 phead 与 pm-row（phead 被盖住无妨，揭霜瞬间两层网格完全对齐、信息零跳动）

## 1. 蒙版材质（§1 overlay 规格）

### 1.1 霜层本体

```css
/* 追加到 demo 样式表末尾（cascade 在 .pane:hover 之后，见 §3/§4 说明） */
.pane { position: relative; }        /* 关键：demo 现文件缺失，必须补 */

.pane:not(.focused) {
  /* 三段渐变变量，状态差异只换这三个值（见 §3） */
  --veil-hi:  rgba(27,30,36,.58);    /* 顶部：对齐 phead 区 */
  --veil-mid: rgba(18,20,24,.76);    /* 中段：消息正文区 */
  --veil-lo:  rgba(18,20,24,.14);    /* 底部：pinput 渐透区 */
  --state-strip: rgba(231,233,238,.12);
}

.pmask {
  position: absolute; inset: 0; z-index: 5;
  display: flex; flex-direction: column;
  pointer-events: none;
  -webkit-backdrop-filter: blur(6px) saturate(.85);   /* Safari */
  backdrop-filter: blur(6px) saturate(.85);
  background: linear-gradient(180deg,
    var(--veil-hi)  0%,
    var(--veil-mid) 16%,
    var(--veil-mid) 60%,
    var(--veil-lo)  88%,
    var(--veil-lo)  100%);
}
.pmask::before {                     /* 状态条：2px，贴蒙版顶缘 */
  content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px;
  background: var(--state-strip);
}
```

参数依据：

| 参数 | 值 | 理由 |
| --- | --- | --- |
| blur | 6px | msgs 正文 ≈11px，6px 使笔画融合为不可读的色块，同时保留块状布局轮廓（霜感） |
| saturate(.85) | 轻微去饱和 | 被盖内容进一步"退后"，状态色相（§3）更突出 |
| 中段 α=.76 | 不用 .9+ | 保留一点内容明度起伏，霜层更真实；配合 blur 已足够遮挡 |
| 底部 α=.14 | 渐透 | pinput 边框/按钮形状可辨、光标位置可感知，满足"输入框可辨性" |
| 状态条 2px | 顶部 | 扫视锚点：多格并排时无需读字即可分辨状态 |

### 1.2 落霜/揭霜过渡

复用现有 `--t-fade`(220ms) + `--ease`；**不复用 `--t-morph`**——560ms 属于几何形变（flex-grow），霜层是表面状态，两者解耦后形成三段编舞：**揭示(0ms) → 落霜(120ms 后,220ms) → 形变(--t-morph 560ms 压轴)**。

```css
.pmask {
  opacity: 0; visibility: hidden;
  transition: opacity var(--t-fade) var(--ease) 0ms,
              visibility 0s var(--t-fade);          /* 淡出结束后再停渲染 */
}
.pane:not(.focused) .pmask {
  opacity: 1; visibility: visible;
  /* 落霜带 120ms 延迟：聚焦格先揭霜，其余格随后跟上；hover 快速掠过不闪烁 */
  transition: opacity var(--t-fade) var(--ease) 120ms,
              visibility 0s 0ms;
}
```

## 2. 状态信息层级（§2 排版网格）

网格对齐原则：**pm-row 与 .phead 完全同网格**（min-height 32px / padding 8px 12px / gap 8px），揭霜瞬间两层信息严丝合缝。

| 元素 | 位置 | 规格 | 说明 |
| --- | --- | --- | --- |
| `.pm-row` | 蒙版顶部 | min-height 32px · padding 8px 12px · gap 8px · flex | 与 .phead 同网格 |
| `.dot` | pm-row 首位 | 8×8 圆点（沿用 .dot） | running 态沿用绿色脉冲 |
| `.pm-name` | pm-row，flex:1 | 12px / weight 500 / `rgba(228,230,234,.92)`，单行 ellipsis | 比 phead 的 .84em(≈11.3px) 大半档，补偿霜面可读性 |
| 状态徽章 | pm-row 右缘 1 | 复用 `.badge`（.64em≈8.6px / padding 2px 6px / radius 4px） | `.badge.work` / 新增 `.badge.idle` / `.badge.attention` |
| 份额徽章 | pm-row 右缘 2 | 复用 `.badge.share`（mono + tabular-nums + min-width 34px） | 与 phead 完全一致 |
| `.pm-meta` | 第二行 | margin `4px 12px 0 28px` · 10px · var(--mono) · var(--muted) | 28px = phead 的 12 padding + 8 dot + 8 gap，与 pm-name 左缘对齐 |

信息强度递减：**会话名 > 状态徽章 ≥ 份额徽章 > 活跃时间**（10px 为全蒙版最小字号，承载最弱信息）。

```css
.pm-row  { display: flex; align-items: center; gap: 8px; min-height: 32px; padding: 8px 12px; }
.pm-name {
  flex: 1; min-width: 0; font-size: 12px; font-weight: 500;
  color: rgba(228,230,234,.92);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.pm-meta { margin: 4px 12px 0 28px; font-family: var(--mono); font-size: 10px;
  color: var(--muted); font-variant-numeric: tabular-nums; }

.badge.idle      { background: rgba(228,230,234,.07); color: var(--muted); }
.badge.attention { background: var(--warn-dim); color: #ffd9a0; }
```

## 3. 状态配色（§3 三态色调差）

原则：全部 veil 保持 L≈12–16% 的深底（与 `--bg`/`--panel` 同明度域），**只做 ±15° 色相偏移**——绿=进行、琥珀=待办、中性=闲置；不引入高饱和面，深色主题统一性不破。

| 状态 | --veil-hi | --veil-mid | --veil-lo | 状态条 --state-strip | 徽章 |
| --- | --- | --- | --- | --- | --- |
| 空闲 idle | `rgba(27,30,36,.58)` | `rgba(18,20,24,.76)` | `rgba(18,20,24,.14)` | `rgba(231,233,238,.12)` | `.badge.idle` |
| 工作中 running | `rgba(23,31,27,.60)` | `rgba(14,22,18,.78)` | `rgba(14,22,18,.16)` | `rgba(76,175,80,.50)` | `.badge.work`（绿 #4caf50 系） |
| 需要关注 attention | `rgba(33,28,20,.60)` | `rgba(26,21,13,.78)` | `rgba(26,21,13,.16)` | `rgba(255,183,77,.60)` | `.badge.attention`（#ffb74d 系） |

```css
/* 新增变量（追加进 :root，不动现有变量） */
:root { --warn: #ffb74d; --warn-dim: rgba(255,183,77,.14); }

.pane.running:not(.focused) {
  --veil-hi: rgba(23,31,27,.60); --veil-mid: rgba(14,22,18,.78); --veil-lo: rgba(14,22,18,.16);
  --state-strip: rgba(76,175,80,.50);
}
.pane.attention:not(.focused) {
  --veil-hi: rgba(33,28,20,.60); --veil-mid: rgba(26,21,13,.78); --veil-lo: rgba(26,21,13,.16);
  --state-strip: rgba(255,183,77,.60);
}
/* 需要关注的格级提示：蒙版之外唯一的格级色彩介入，镜像 .focused 的边框语言 */
.pane.attention:not(.focused) {
  border-color: rgba(255,183,77,.45);
  box-shadow: 0 0 0 1px rgba(255,183,77,.18);
}
```

注意 `:not(.focused)` 限定：聚焦态蓝环语言（`.pane.focused`）永远优先；本块需追加在 demo 既有规则之后（`.pane.attention` 与 `.pane:hover` 同为 (0,2,0)，后写者胜，attention 边框 hover 时保持，属预期）。

## 4. hover 与焦点行为（§4）

```css
/* hover 渐退：霜层退至 32%，内容可预览但仍在霜后（层级仍是"非活动"） */
.pane:not(.focused):hover .pmask {
  opacity: .32;
  transition-delay: 0ms;                 /* 退霜立即响应 */
}
/* 键盘可达：Tab 遍历窗格，focus-visible 与 hover 同待遇 */
.pane:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
.pane:not(.focused):focus-visible .pmask { opacity: .32; }
```

行为规格：

- **hover 退霜**：opacity 1 → .32，220ms（`--t-fade`）`--ease`，0ms 延迟；离开后 120ms 延迟回霜（防指针掠过闪烁，形成自然 crossfade）
- **hover 不减 blur、只动 opacity**：滤镜值常量 → 无逐帧重渲染，合成器直接改层透明度（§5 性能关键）；.32 而非 0 是刻意的——退到全透会被误读为聚焦格
- **聚焦切换揭霜**：`.pane.focused .pmask` opacity → 0（220ms、0ms 延迟），visibility 在 220ms 后 hidden（停止渲染，GPU 零成本）；与 560ms 形变叠加后是"旧格揭霜 → 新格落霜 → 面积蠕动"的层次动效
- **键盘**：JS 注入 `pane.tabIndex = 0`；Enter/Space → `setFocus(id)`（Space 需 preventDefault 防页面滚动）；Tab 顺序 = 列×格 DOM 序；`prefers-reduced-motion` 下 demo 全局规则将过渡归零，落/揭霜瞬时切换，功能不受损

JS 最小接线（供产品侧参考）：

```js
// ensurePane 内追加：
pane.tabIndex = 0;
pane.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFocus(s.id); }
});
// relayout 徽章渲染处：同一 sig 同步写 pm-row 徽章；pm-name 建后静态；
// pm-meta 随 relayout 更新「最近活跃 N 分钟前」
```

## 5. 性能与兼容（§5）

### 5.1 backdrop-filter 降级（纯色蒙版）

```css
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .pmask { backdrop-filter: none; -webkit-backdrop-filter: none; }
  .pane:not(.focused) {
    --veil-hi:  rgba(27,30,36,.72);
    --veil-mid: rgba(18,20,24,.88);   /* 无模糊时 α+.12：保证正文不可读，遮挡目标不变 */
    --veil-lo:  rgba(18,20,24,.24);
  }
  .pane.running:not(.focused)  { --veil-mid: rgba(14,22,18,.90); }
  .pane.attention:not(.focused){ --veil-mid: rgba(26,21,13,.90); }
}
```

徽章/信息网格/状态条在降级下完全不变。Firefox 103+ / Chrome 76+ / Safari 需 `-webkit-` 前缀（已并行声明）。

### 5.2 GPU 合成注意

1. **只动 opacity / visibility，永远不动 backdrop-filter 值**——逐帧重滤是最大开销源；opacity 由合成器处理
2. demo 8 格 = 至多 **7 层常驻 blur**，每层采样区域=窗格面积；运行中窗格每次 append 消息都会触发其上层蒙版重采样——2.4s 一次的节奏可接受。低端机掉帧的递进降档：先去 `saturate` → blur 降 4px → 非活动格 >6 时整体退纯色（`#tiles.dense .pmask { backdrop-filter:none }` + §5.1 高 α）
3. **不要给 .pmask 常驻 `will-change: opacity`**：7 层常驻提升反增内存；transition 本身会临时提升合成层
4. **不要给 .pane 及其祖先加 opacity/filter/mask 过渡**——会创建新 backdrop root，破坏子蒙版采样域（demo 现有 .pane 过渡仅 bg/border/shadow/flex-grow，安全）
5. 可选 `.pane { contain: paint }`：隔离本格重绘并使蒙版采样边界稳定于本格内容；demo 面板底色不透明、视觉等价，若出现蒙版采样异常则移除
6. 聚焦格 visibility:hidden 后完全退出渲染，常驻 blur 层 = 非活动格数而非全部格数

## 6. 验收清单

- [ ] 聚焦格无霜，既有蓝环/阴影不变
- [ ] 非活动格：正文不可读；霜上会话名/徽章可辨；底部输入框形状可辨
- [ ] 三状态色调可辨（取色对照 §3 表；状态条 2px 肉眼可分辨绿/琥珀/灰）
- [ ] hover 退霜 220ms、离开 120ms 后回霜，快速掠过无闪烁
- [ ] Tab 可达任一窗格：focus-visible 有 accent 环且霜层半退；Enter/Space 聚焦
- [ ] DevTools 禁用 backdrop-filter 后蒙版仍遮挡正文（降级生效）
- [ ] prefers-reduced-motion 下落/揭霜瞬时、功能正常

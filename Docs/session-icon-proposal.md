# session-tiler · Session 身份 Icon 方案（压缩态识别）

- 版本 v1.0 · 2026-12-07 · 产出角色：产品经理（agency-agents-full / product-manager）
- 对象：`Docs/workspace-tiler-demo.html`（v3.0 列×格零和平铺 + v4 横向蒙版）
- 关联：`Docs/mask-design-product.md`（蒙版状态语义 v1.0，本文沿用其状态判定与反模式清单）
- 命名约定：**本文以真插件类名 `st-pm-*` 为准**（任务书口径）；demo 中对应 `pm-*`（`st-pm-row` ↔ `pm-row`、`st-pm-name` ↔ `pm-name`）。CSS 示例按真插件命名给出，demo 接线时替换前缀即可。
- 数据可信度声明：§5.3/§5.4 中 demo 会话的 hue 与字形均为 **2026-12-07 以 FNV-1a 实算验证**（非估算）；§3 业界对照为**模式级参照，均为模型印象、未逐一考证**（见该节标注）。

## 0. 一句话方案

每个非聚焦窗格蒙版的状态行（st-pm-row）里、会话名称前，插入一个 14–18px 的「哈希色圆角方块 + 标题字形」身份 icon：颜色与字形由会话标题**确定性**生成（0 配置、无网络、无图片资源）；tier0 极窄条上名称归零时，icon 成为唯一身份锚点。用户手选 emoji 作为后续增强层（只给规格，本期不实现）。

## 1. 问题定义：压缩态识别困难的根因

**现象**：split 多窗格下，非聚焦窗格被零和分配压缩到 tier0（面积 <12%，宽度可低至 ~40–90px），蒙版名称截断到 0–2 个残字，用户分不清哪个窄条是哪个 session。

**根因链**（四步，全部来自 demo 现有代码事实）：

1. 零和分配（`allocateMin`）把非聚焦窗格压到面积下限，tier0 是常态而非极端；
2. 蒙版现有元素**全部是「状态维度」**：2px 语义色状态条（红/绿/琥珀/灰）、状态点（dot）、徽章（份额%/工作中/未读/置顶）、meta 时间文案——**没有任何一个是「身份维度」**；
3. 唯一的身份线索是 `st-pm-name`，而它恰恰是 `flex:1; min-width:0` 的弹性元素——压缩时**最先被牺牲归零**的正是身份信息；
4. 结果：多个 tier0 窄条的蒙版视觉近同构（同一套状态点 + 徽章体系），区分只能靠残字或逐个 hover 读 `title`。

**用户代价**：误点/误关（关错 session、向错的 session 发指令）+ 高频 hover 识别成本 + 状态色全屏重复（多个绿条/琥珀条）无法辅助区分。

**需求推导**：需要一个**不随宽度衰减的身份锚点**——面积越小越要靠它，而不是越面积小越没有它。

## 2. 设计目标与约束

| # | 目标 | 验收口径 |
| --- | --- | --- |
| G1 | 0 配置可用 | 无任何设置项，建格即有 icon |
| G2 | 同屏区分度 | 8+ 窗格两两可指认；色相相近时字形兜底（§5.3 有实撞案例） |
| G3 | dark/light 自适配 | 两主题下字形均可读（目标 icon 内 fg/bg 对比 ≥3:1） |
| G4 | tier0 可辨 | 40–90px 窄条不展开也能指认是谁 |
| G5 | 不干扰状态语义 | 状态点/状态条/徽章的既有识别不受影响 |

**不做清单（纪律，逐条对应验收）**：

- ❌ 不改布局/调衡逻辑：`allocateMin` / `minShareOf` / `relayout` 评分与面积分配**零改动**
- ❌ 不加任何网络请求
- ❌ 不引入图片资源（无 SVG/PNG/字体文件；纯 CSS + DOM 文本）
- ❌ 不动 phead（聚焦窗格头部）与 HUD（v1 范围仅蒙版 st-pm-row，见 §5.8 与待确认③）
- ❌ git 不 commit（改动留工作区）

## 3. 候选方案对比

| 方案 | 机制 | 识别力 | 真机可行性 | 成本 | 业界对照（⚠️ 均为模型印象，未逐一考证） |
| --- | --- | --- | --- | --- | --- |
| **A 哈希色字形 tile**（推荐） | 标题哈希 → hue，固定 S/L 圆角方块 + 首字/首二字 | **高**：颜色×字形双线索；单线索碰撞有另一线索兜底 | 高：纯 DOM/CSS，pm-row 插一个 span | 低：~1 个渲染函数 + ~40 行 CSS | Slack workspace 彩色字母块、Chrome 无 favicon 站点的字母 tile、GitHub 默认头像（用户名哈希图案）、Linear 项目 icon |
| B 纯身份色条 | 同一哈希 hue 画在蒙版左缘/顶缘 2–3px 色条，无字形 | **中低**：只有色相一个线索，蓝紫相邻色难分 | 高（更简单） | 极低 | tmux window 手工配色、终端 prompt 色环 |
| C 用户手选 emoji | 用户为每 session 选 emoji，渲染于名称前 | **最高**：人择语义 icon | 中：需 picker UI + 持久化 + 生命周期管理；未选时无 icon，不满足 G1 | 中高 | Notion 页面 icon、Linear project icon |
| D agent 级固定色 | 按 agentId 分配固定色（同 agent 全部 session 同色） | **中**：分组维度错位——多 session 同 agent 时失效（恰是本痛点场景） | 高 | 低 | Slack workspace 图标按 workspace 分色 |

**淘汰理由**：

- **B**：与既有 2px 状态条（红/绿/琥珀语义）空间与语义双重冲突——顶缘撞状态条、左缘与窗格边框语言打架；且纯色相在 40px 条上无形状/字形冗余，正是业界「纯颜色编码」反模式（既有设计文档反模式清单⑤：色+图标+文案三重编码）。
- **C**：v1 不满足 G1（0 配置）；且需要 picker UI 与存储生命周期，超出本次「纯渲染」范围 → 转为 §5.10 增强层规格。
- **D**：粒度错位。用户要区分的是 **session** 不是 agent；同一 agent 开 3 个 session 正是当前最痛的场景，D 在该场景下三个窗格完全同色。

> ⚠️ **业界对照可信度说明**：上表「颜色/字母 token 作为对象身份」是**多款成熟产品的共性模式**，此模式级结论把握较高；但各产品的具体实现细节（配色算法、tile 形状、是否自动生成）**均为模型印象、未逐一考证**，仅作方向佐证，**本方案实现不以它们为依据**——颜色/字形算法以下文 §5 规格与实算数据为准。

## 4. 推荐：方案 A（+ C 作为后续增强层）

**理由（逐条对照目标）**：

- **G1 0 配置**：哈希自动生成，无设置、无选择流程，建格即有。
- **G2 同色系区分度**：颜色 + 字形双编码。demo 真实数据已证明单编码必翻车（§5.3 实撞：两会话 hue 仅差 8°，但字形「内/CV」完全可分；另两会话字形同为「新」，但 hue 差 28° 可辨）。
- **G3 主题自适配**：hue 由数据生成，饱和度/亮度取**固定区间、按主题两套常量**（§5.3），dark/light 均控制在可读带内。
- **G4 tier0 可辨**：icon 是固定尺寸的非弹性元素，40px 地板算账成立（§5.7）；名称归零时身份锚点仍在。
- **G5 状态层次不冲突**：状态点与身份 icon 在**角色/形状/尺寸/色彩来源/动画**五个维度全部错开：

| 维度 | 状态点 dot（既有） | 身份 icon st-pm-ico（新增） |
| --- | --- | --- |
| 角色 | 状态（红/绿/琥珀/灰 语义色） | 身份（标题哈希 hue） |
| 形状 | 圆 | 圆角方块 |
| 尺寸 | 8px（tier0 收 6px） | 14 / 16 / 18px |
| 动画 | work 时 pulse | **永不动画**（呼应既有反模式③：身份不制造噪动） |
| 数据来源 | 状态机 | 确定性哈希（同名恒同色） |

**为什么不是 C（emoji）直接上位**：C 识别力天花板更高，但依赖用户配置（违背 G1）且需 UI/存储投入；A 为默认底层、C 为覆盖层是 Notion/Linear 式成熟分层（自动默认 + 用户可覆写，⚠️ 模式印象），两期投入都花在刀刃上。

## 5. 实现规格（研发直接照做）

### 5.1 DOM 结构与位置

插入点：**st-pm-row 内、状态点之后、名称之前**（demo：`ensurePane` 模板串中 `<span class="pm-name">` 前插一个 span，建格时一次性创建，符合「DOM 只建一次」既有原则）。

```html
<div class="st-pm-row">
  <span class="dot"></span>                              <!-- 既有状态点：不动 -->
  <span class="st-pm-ico" aria-hidden="true">内</span>   <!-- 新增：身份 icon -->
  <span class="st-pm-name">内存崩溃栈分析</span>          <!-- 既有：title 悬停全名保留 -->
  <span class="st-pm-badges">…</span>
  <span class="badge share">12%</span>
</div>
```

- `aria-hidden="true"`：icon 是装饰性冗余编码，可访问名仍由 st-pm-name 承载（勿给 icon 重复挂 name）。
- 全名可达性不变：`st-pm-name` 的 `title` 属性照旧（demo 已有 `p.pmname.title = s.name`）。

### 5.2 尺寸 / 形状 / 字形（分档）

| tier | 触发（既有 relayout 判定） | icon 尺寸 | 圆角 | 字号（1 字形 / 2 字形） |
| --- | --- | --- | --- | --- |
| tier0 | 面积 <12% | 14×14 | 4px | 9px / 7.5px |
| tier1 | 12–22% | 16×16（基准） | 4px | 10px / 8px |
| tier2 | ≥22% | 18×18 | 5px | 11px / 8.5px |

**形状 = 圆角方块**（半径 = 边长 25%），不选圆，理由：① 与状态点（圆）形状区分，两个圆并排会糊成一组；② 方形内字形的视觉中心更稳；③ 延续徽章 4px 圆角的既有视觉语言。

tier 切换复用现有 `.pane.tier0/1/2` class（relayout 已在切，**不需要新 JS**），icon 尺寸纯 CSS 跟随。

### 5.3 颜色生成算法（title hash → HSL 固定 S/L 区间）

哈希：FNV-1a 32 位（无依赖、确定性、`Math.imul` 防溢出）；hue = hash % 360。S/L 不参与哈希，取按主题固定的常量区间，保证任意 hue 落在可读带内：

| 主题 | 底色 | 字色 | 常量 |
| --- | --- | --- | --- |
| dark（默认，demo 即 dark） | `hsl(H 52% 24%)` | `hsl(H 78% 80%)` | bg S52/L24 · fg S78/L80 |
| light | `hsl(H 62% 90%)` | `hsl(H 68% 34%)` | bg S62/L90 · fg S68/L34 |
| 回退（无 title 无 agentId） | hue 固定 **215**（中性蓝，同 `--accent` 色系） | 同上 | 字形 "S"，见 §5.5 |

```js
/* 确定性身份：同名重建 → 同色同形（验收项） */
function fnv1a(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function identOf(session) {
  const title = (session.title || "").trim();          // 真插件字段名以实际为准；demo 为 s.name
  const src = title || (session.agentId || "").trim();
  const hue = src ? fnv1a(src) % 360 : 215;            // 回退默认 hue：215
  return { hue, glyph: glyphOf(src) };
}
```

**demo 8 会话实算数据**（2026-12-07 FNV-1a 实算，验收时逐格比对）：

| 会话 | hue | 字形 |
| --- | --- | --- |
| 内存崩溃栈分析 | 22° | 内 |
| CI 构建排障 | 315° | CI |
| 规则白名单评审 | 212° | 规 |
| 网段策略改造 | 47° | 网 |
| CVE 检测脚本 | 14° | CV |
| 站点日报 | 337° | 站 |
| VM 现场批量验证 | 81° | VM |
| 临时记事 | 234° | 临 |

**双编码必要性的实锤**（就用 demo 默认数据）：「内存崩溃栈分析」(22°) 与「CVE 检测脚本」(14°) hue 仅差 **8°**，纯颜色编码直接混淆——但字形「内 / CV」完全可分；反之「新格会话 9」(159°) 与「新会话 10」(187°) 字形同为「新」，hue 差 28° 可辨。**任何单编码在 demo 真实数据上都会翻车，A 方案的双编码是必需结构，不是锦上添花。**

```css
/* 身份 icon：真插件命名；demo 接线时 st-pm-ico → pm-ico（demo 无同名冲突） */
.st-pm-ico {
  --st-ico-h: 215;                                   /* JS 按哈希写入，仅此一个变量 */
  --st-ico-bg-s: 52%; --st-ico-bg-l: 24%;            /* dark 底 */
  --st-ico-fg-s: 78%; --st-ico-fg-l: 80%;            /* dark 字 */
  flex: none;
  width: 16px; height: 16px; border-radius: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 600; line-height: 1;
  letter-spacing: -0.02em;
  user-select: none;
  background: hsl(var(--st-ico-h) var(--st-ico-bg-s) var(--st-ico-bg-l));
  color: hsl(var(--st-ico-h) var(--st-ico-fg-s) var(--st-ico-fg-l));
}
.st-pm-ico[data-len="2"] { font-size: 8px; }
/* tier 尺寸：复用既有 .pane.tier0/1/2，无新增 JS */
.pane.tier0 .st-pm-ico { width: 14px; height: 14px; font-size: 9px; }
.pane.tier0 .st-pm-ico[data-len="2"] { font-size: 7.5px; }
.pane.tier2 .st-pm-ico { width: 18px; height: 18px; border-radius: 5px; font-size: 11px; }
.pane.tier2 .st-pm-ico[data-len="2"] { font-size: 8.5px; }
```

主题接入（demo 现状仅 dark 单套变量，light 为真插件预留）：

```css
/* 首选：宿主主题信号（选择器按 Control UI 实际实现接入，示例为 data-theme） */
[data-theme="light"] .st-pm-ico {
  --st-ico-bg-s: 62%; --st-ico-bg-l: 90%;
  --st-ico-fg-s: 68%; --st-ico-fg-l: 34%;
}
/* 兜底：宿主未提供主题信号时跟随系统；demo 用它 + DevTools Rendering 面板模拟 light 验收 */
@media (prefers-color-scheme: light) {
  .st-pm-ico {
    --st-ico-bg-s: 62%; --st-ico-bg-l: 90%;
    --st-ico-fg-s: 68%; --st-ico-fg-l: 34%;
  }
}
```

### 5.4 字形提取（中英文都适配）

规则：**表意/音节文字（汉/假名/谚文）取首字；拉丁/数字取首两个字母数字并大写**。汉字单字信息密度高（一个字即强身份），拉丁字母单字熵太低（demo 里「CI/CVE」两个会话首字母同为 C）故取两字。

```js
function glyphOf(src) {
  if (!src) return "S";                                            // 全空回退
  const m = src.match(/[\p{L}\p{N}]/gu);                           // 跳过符号/emoji，从首个字母数字起
  if (!m) return "S";
  const han = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;
  if (han.test(m[0])) return m[0];                                 // 表意/音节文字：单字
  return (m.length >= 2 && !han.test(m[1])) ? (m[0] + m[1]).toUpperCase() : m[0].toUpperCase();
}
```

实算验证（node 24 实跑）：

```text
内存崩溃栈分析 → 内      CI 构建排障  → CI      CVE 检测脚本 → CV
VM 现场批量验证 → VM     3D 打印调试  → 3D      A内存        → A（第二字为汉字，只取首字）
(未命名)       → 未      temp-2026   → TE      ""（空）      → S（回退）
```

已知边界（v1 接受）：标题以 emoji 开头（如「🚀 部署」→「部」）不提取 emoji 作字形——规则简单优先；该需求归 §5.10 emoji 覆盖层。

### 5.5 数据来源与回退链

```text
session title（首选：人类可读、稳定、哈希分布好）
  → agentId（title 为空时：如 "openclaw" → hue=hash("openclaw")%360，字形 "O"）
    → 固定默认（二者皆空：hue 215 + 字形 "S"）
```

- 字段名以真插件实际为准（demo 为 `s.name`；真插件若为 `session.title` 则按实际替换）。
- 多个回退默认 session会同色同形——此时它们本就无身份差异，可接受；需人工区分时用 §5.10。

### 5.6 渲染时机与签名（性能纪律）

- **建格时渲染一次**（demo：`ensurePane` 尾部调用 `renderIcon(recP, s)`）；真插件在「会话标题变更」事件处重渲染。
- 重渲染按签名幂等：`sig = hue + ":" + glyph`，与 `lastBadgeSig`/`lastMaskSig` 同机制（recP 增 `lastIconSig: null`）。
- **明确禁止放入 relayout / scheduleRelayout 热路径**——tier 切换已由 CSS class 承载，每帧不产生任何 icon DOM 写入。

```js
function renderIcon(p, s) {
  const { hue, glyph } = identOf(s);
  const sig = hue + ":" + glyph;
  if (p.lastIconSig === sig) return;
  p.lastIconSig = sig;
  p.icoEl.style.setProperty("--st-ico-h", String(hue));
  p.icoEl.textContent = glyph;
  p.icoEl.dataset.len = glyph.length > 1 ? "2" : "1";
}
```

### 5.7 tier0 极窄算账（40–90px）

tier0 现状 `st-pm-row`：水平 padding 16px、gap 6px、dot 8px。加 14px icon 后：

```text
现状占位（40px 地板）：16(pad) + 8(dot) + 6(gap)                 = 30px，名称余 10px ≈ 1 字
加 icon 不调整：      16 + 8 + 6 + 14 + 6                      = 50px > 40px  ❌ 溢出
tier0 特例调整后：    16 + 6(dot收) + 4(gap收) + 14 + 4         = 44px → 名称归零，icon 完整  ✅
90px 上限：           16 + 6 + 4 + 14 + 4                      = 44px → 名称余 46px ≈ 4 个汉字（现状约 5 字）
```

- **tier0 专属 override**（其余档不动）：行 `gap: 6px → 4px`；dot `8px → 6px`。
- 名称在 40px 地板归零是**可接受的**：那 1 个残字本来就不具备识别力，让位给 icon 是净收益；全名仍可 hover `title` 或展开窗格看。
- 状态信息在 tier0 不丢失：2px 语义状态条 + 语义徽章仍在（蒙版本就是「色+形+文案多重编码」），dot 收缩只减一份冗余。
- 备选（若小M不接受 dot 收缩）：保 dot 8px、icon 降 12px、gap 收 3px（16+8+3+12+3=42px，超出的 2px 由名称弹性吸收）——待确认①。

```css
/* tier0 特例：仅极窄档生效 */
.pane.tier0 .st-pm-row { gap: 4px; }
.pane.tier0 .st-pm-row > .dot { width: 6px; height: 6px; }
```

### 5.8 范围说明（不新增逻辑的三处）

- **横向蒙版 st-h**：`st-pm-row` 在横排下 `flex: 0 1 auto`，icon 自然出现在左区名称前，零特殊处理；横排窗格面积通常 ≥tier2，icon 18px。
- **聚焦态**：蒙版整体隐藏，icon 随之隐藏；聚焦窗格面积大、phead 全名可见，身份由 phead 承载——符合「蒙版 = 非聚焦摘要」既有语义。phead 加 icon 列为可选后续（默认不做，待确认③）。
- **HUD 列表**：v1 不做（待确认③），HUD 已有全名无截断问题。

### 5.9 已知取舍（明确不做处理项）

1. **哈希 hue 可能落入语义色相带**（红 ≈0–25° / 琥珀 ≈30–55° / 绿 ≈95–145°）：icon 底色 L=24%（dark）远深于高饱和语义色点，且形状/尺寸/动画三维错开（§4 层次表）；v1 **不做禁带重映射**（砍掉约 1/3 色相空间会加剧碰撞，得不偿失）。备选增强：命中禁带时 ±40° 确定性重映射，待验收目测后再定（待确认②）。
2. 黄（≈60°）/蓝（≈220°）两端 hue 在特定主题下底色区分度略弱：固定 S/L 区间的已知代价，验收覆盖，不做逐 hue 校正。
3. 同屏 hue+字形双撞：概率极低，v1 不做同屏去重。

### 5.10 后续增强：用户手选 emoji 覆盖层（**只给规格，本期不实现**）

- **存储**：插件持久化 storage；key = 稳定 session id（无 id 时回退 title+agentId 哈希），value = emoji 字符。
- **渲染**：有 emoji 时替换字形；底色改中性固定 tint（hue 固定 220、S 降至 ~15%），保证任意 emoji 在任意主题可读（emoji 本身彩色，底色必须退场）。
- **入口**：蒙版 icon 右键 / 长按 → 简易 picker（常用 emoji 网格或唤起系统输入）。
- **清除**：picker 内提供「恢复自动」项，清 key 后回到哈希生成。
- **不实现原因**：需 picker UI + 存储生命周期，超出本次纯渲染范围；A 方案已满足 G1–G5。

## 6. demo 验收清单

### 6.1 研发自检

- [ ] 确定性：同名重建（改 name 再改回）→ 同 hue 同字形
- [ ] demo 8 会话 hue/字形与 §5.3 实算表逐格一致（22/315/212/47/14/337/81/234）
- [ ] tier 切换：icon 14/16/18 正确跟随 `.pane.tier*`，无布局抖动
- [ ] tier0 窄条（缩窗压出 40–90px）：icon 不裁切不溢出；dot 收 6px 且 work pulse 照常
- [ ] 对比度：dark/light 各抽 3 个 hue（红带 22 / 绿带 81 / 蓝带 212 各一），icon 内 fg/bg ≥3:1（DevTools 取色器或对比度工具）
- [ ] 回退链：空 title → agentId → 默认「S + hue215」，全程无空框、无报错
- [ ] 状态不受扰：work pulse / err 红条 / reply 琥珀条 / meta 文案全部照常
- [ ] 横向 st-h 蒙版：icon 正常出现在左区名称前
- [ ] 性能：icon 仅建格/签名变化时写入 DOM；relayout 热路径零新增写入（断点或日志核对）
- [ ] DevTools Network 面板无新增请求；无图片/字体资源引入

### 6.2 小M验收

- [ ] **核心项**：8 个 tier0 窄条不点开也能逐个指认是谁
- [ ] 色相相近对不混淆（实撞案例：「内存崩溃栈分析」vs「CVE 检测脚本」，hue 差 8°）
- [ ] dark / light 两主题目测均舒适
- [ ] 状态识别不受影响：一眼能找到「工作中的」「出错的」窗格
- [ ] 字形合理性：内 / 规 / 网 / 站 / 临 / CI / CV / VM 中英混排均自然
- [ ] 全屏 8 个 icon 的视觉噪音可接受（不花、不抢状态色的戏）

## 7. 待小M确认（3 项）

1. **tier0 状态点 8→6px 收缩**是否接受？（备选：保 8px、icon 降 12px，见 §5.7）
2. **哈希 hue 落入语义色带不做禁带重映射**，v1 直接上、验收目测后再定，是否接受？（§5.9-1）
3. **phead / HUD 是否同步挂 icon**？v1 默认不做（范围仅蒙版 st-pm-row），若要身份跨聚焦态连续可作二期。

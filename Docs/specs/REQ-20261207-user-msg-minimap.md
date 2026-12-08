# REQ-20261207-user-msg-minimap：用户消息预览与定位小组件（Message Locator / Scroll Minimap）

- **状态**：✅ demo 阶段验收通过（小M 2026-12-07 18:57「可以了」）；实装待开工指令（按第八节拍板：宿主窗口式 rail + 用户 tick 主题色，插件层 DOM 侧注入）
- **提出**：小M 2026-12-07 17:43「openclaw 自带消息预览与定位小组件，但缺用户消息的；session-tiler 添加这个功能」
- **级别**：P1（session-tiler 产品功能，demo 先行）
- **交付形态**：本方案 + `Docs/user-msg-minimap-demo.html`（4173 可交互验收）→ 验收通过后实装进插件
- **不做**：不改宿主源码/宿主 rail 行为；不做消息内容搜索；不做跨会话聚合

---

## 一、参照物现状（宿主自带 rail，2026-12-07 bundle 逆向）

宿主的 Message Locator / Scroll Minimap 实现为 **`chat-position-rail`**（✅ 以下均从 2026.12.3 宿主 bundle 实证）：

| 维度 | 宿主实现 |
| --- | --- |
| 结构 | `.chat-position-rail`（sticky 贴消息流侧边）→ `__track`（44px）→ `__marks` → `__item`(display:contents) → `__marker`(button) + `__tick` |
| 密度 | 每 marker 消息占 10px 虚拟行高；总高 `min(45vh, count×10px, viewport−2×60px)` |
| 滚动同步 | scroller 滚动位置写 `--chat-position-scroll-top`；上下溢出 `data-overflow-top/bottom` + mask 渐隐 |
| 交互 | hover/focus 出预览（`previewId`）；Escape 关闭预览；点击跳转；roving tabindex 键盘导航（Home/End/↑↓）；`activeId` 当前位 |
| 数据源 | `positions.markers` + `markerIdsByMessageId`（按 messageId 索引） |
| **缺口（小M 报障点）** | markers 由宿主 positions 生成器产出，**用户消息不在其中**（组件入参带 `assistant` 字段，倾向 assistant 锚点；⚠️ 生成端 role 过滤具体逻辑待实装时在活页核对，不影响本方案） |

**用户视角的痛点**：长会话里助手回复占满 rail，用户自己「问过什么、问在哪」无法预览与快速跳转——回溯多轮任务时只能滚动手找。

## 二、目标

给 session-tiler 窗格补一条**用户消息维度的预览+定位**：

1. 每条用户消息在 rail 上有一个可点击、可 hover 的锚点
2. hover 显示预览卡（提问摘要 + 时间 + 序号）；点击平滑滚动定位 + 目标消息闪烁高亮
3. 滚动实时同步：视口位置指示带 + 「当前提问」锚点放大
4. 键盘可达（宿主同款 roving tabindex）
5. 与宿主 rail 视觉语言一致（tick/密度/渐隐/预览），不抢宿主交互

## 三、方案变体（demo 全部实现，供验收挑选）

### 变体 A：双轨补全（推荐 ⭐）
同一 44px 轨道内，assistant tick（灰，宿主同款）+ user tick（主题色菱形/加宽）共存。
- 优点：一处视线、零学习成本、与宿主 rail 并排自然
- 缺点：轨道拥挤时 tick 密（>30 条时需按宿主同款 fade/压缩策略）

### 变体 B：独立用户轨（左缘）+「我的提问」快捷列表
仅用户消息的细轨（贴窗格左缘），另配顶部快捷 chips（最近 5 问，点击直达）。
- 优点：用户维度纯净、chips 免滚动直达、最适合「找回我问过什么」场景
- 缺点：占用左缘空间；与未来左侧元素需协调

### 变体 C：比例缩略图（真 minimap）
消息按真实文档偏移比例渲染成块：assistant 淡块、user 高亮短条；视口为可拖拽带。
- 优点：空间比例真实（一眼看出哪段是自己的提问密集区）；可拖拽巡航
- 缺点：窄窗格（session-tiler 常态 88px 小格）放不下，仅适合聚焦大格；实现成本最高

**推荐组合**：A 为默认（跟随宿主心智），B 作为可切换项；C 列为探索项不进首批实装。

## 四、交互细节（demo 与实装共用口径）

- **预览卡**：hover/focus 300ms 内出现；内容=序号+时间+提问前 120 字（超长省略）；贴 tick 弹出、空间不足自动翻边；Escape/移出关闭（宿主 dismissed 语义）
- **点击定位**：`scrollIntoView({behavior:'smooth',block:'center'})`（居中比宿主 start 更符合「找回提问」语义，demo 中对比）+ 目标消息 1.2s 闪烁描边
- **当前位置**：视口顶最近用户消息 tick 放大 + 描边（滚动 rAF 节流同步）
- **视口指示带**：半透明带显示可视区占全流比例（C 变体可拖拽；A/B 只读指示）
- **键盘**：tick 序列 roving tabindex，↑↓ 移动、Enter 跳转、Home/End 首尾（宿主同款）
- **空态**：会话无用户消息（如纯系统流）时整轨隐藏（宿主 `display:none` 同语义）

## 五、实装映射（插件层，供研发参考）

- 数据获取：**纯 DOM 侧**——在插件已挂接的每个窗格 scroller 内选取用户消息节点（宿主消息节点带 role 标识，⚠️ 具体类名实装时活页核对，不依赖宿主内部 API/不可信样式钩子）
- 挂载点：每窗格独立 rail（session-tiler 多窗格各自一条），随窗格 split/close 增删（复用现有窗格生命周期）
- 不触碰宿主 `chat-position-rail` 本体；与宿主 rail 并存时做同侧堆叠或对侧布置（开放问题 ①）
- 性能：tick 位置构建用一次性 offset 测量 + ResizeObserver 增量更新（宿主同款）；tick 数 >80 时启用聚合（连续 user 消息合并为一段 tick 组）

## 六、验收标准

**Demo 阶段（本次）**：
- [ ] 三变体可切换，滚动同步/预览/点击定位/键盘导航全部可用
- [ ] 会话搬家无、布局无跳动（rail 挂载不改变消息流宽度）
- [ ] 小M 主观验收「找回提问」效率提升

**实装阶段（后续）**：
- [ ] 真实宿主会话中 user tick 与消息一一对应（含长会话 100+ 条）
- [ ] 多窗格每格独立 rail；split/close 生命周期正确
- [ ] 窄窗格（88px 档）下 rail 不溢出不遮挡输入框
- [ ] 与宿主 rail 并存无重叠遮挡

## 七、开放问题（请小M 验收时拍板）

1. ~~与宿主 rail 的并存位置~~ → 已拍板：不并存，直接在宿主 rail 形态内做
2. ~~点击定位落点~~ → demo 默认 center，实装沿用
3. ~~是否需要「未回复提问」状态标注~~ → 拍板为不做（不做大改）
4. ~~变体 C 是否进首批~~ → 已拍板：不进（不做大改）

## 八、方案拍板（2026-12-07 18:12 小M）

> 「不想大改，直接在当前 openclaw 实现的基础上，修改用户节点的颜色就行，用主题色标注，和 agent 的节点区分开。」

- **最终方案**：宿主 chat-position-rail 形态完全不变（同款 tick 形状/密度/交互），**唯一差异 = 用户消息 tick 用主题色标注**（agent tick 保持宿主原样）
- 变体 A（双轨）/B（独立轨+提问列表）/C（比例缩略图）全部废弃，不进实装
- 交付物：`Docs/user-msg-minimap-demo2.html`（宿主同款单轨 + 用户 tick 主题色 + 「宿主现状对照」开关可看缺口）
- 实装要点：宿主 rail 为 **10px 槽位窗口式**（每消息一个 9×2px tick，marks 列表随文档滚动平移，当前位白条，上下溢出渐隐）——插件层在宿主 rail 的 marks 内按同机制注入用户消息 tick（DOM 侧，宿主同款样式类 + 主题色覆盖），交互沿用宿主（hover 预览/点击定位/键盘导航）；demo3 即此形态
- 验收：demo 已确认（2026-12-07 18:12 三轮反馈修复后收敛：蓝/灰 tick 可辨、无横向滚动条、hover 预览可用）

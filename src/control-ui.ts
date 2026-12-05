import {
  defineControlUiPlugin,
  type ControlUiHost,
  type ControlUiSession,
  type ControlUiSurfaceProps,
  type ControlUiViewContext,
} from "openclaw/plugin-sdk/control-ui";
import "./control-ui.css";

/* ------------------------------------------------------------------ */
/* 偏好与钉选（localStorage 持久化，浏览器本地）                        */
/* ------------------------------------------------------------------ */

type LayoutMode = "focus" | "balance" | "monitor";

type Prefs = {
  auto: boolean; // 总开关：自动把"工作中"的会话顶到前面（副屏）
  autoDock: boolean; // 自动副屏：running 会话自动进 dock
  keepFocusFront: boolean; // 正在输入的会话保持主位
  layout: LayoutMode; // 平铺台卡片密度风格
};

const PREFS_KEY = "session-tiler.prefs.v1";
const PINS_KEY = "session-tiler.pins.v1";
const LAYOUT_ORDER: LayoutMode[] = ["focus", "balance", "monitor"];

const DEFAULT_PREFS: Prefs = {
  auto: true,
  autoDock: true,
  keepFocusFront: true,
  layout: "balance",
};

/** R1（DEF-02/DEF-05）：prefs 运行时校验——布尔强制转换 + layout 枚举白名单，非对象整体回退。 */
function sanitizePrefs(raw: unknown): Prefs {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ...DEFAULT_PREFS };
  const r = raw as Partial<Prefs>;
  const bool = (v: unknown, d: boolean): boolean => {
    if (typeof v === "boolean") return v;
    if (v === "true") return true;
    if (v === "false") return false;
    return d;
  };
  const layout = LAYOUT_ORDER.includes(r.layout as LayoutMode) ? (r.layout as LayoutMode) : DEFAULT_PREFS.layout;
  return {
    auto: bool(r.auto, DEFAULT_PREFS.auto),
    autoDock: bool(r.autoDock, DEFAULT_PREFS.autoDock),
    keepFocusFront: bool(r.keepFocusFront, DEFAULT_PREFS.keepFocusFront),
    layout,
  };
}

function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return sanitizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** 蒙版/调衡等布尔面开关的宽松读取（结构固定的小对象）。 */
function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 隐私模式等场景下静默失败 */
  }
}

/** R1（DEF-09）：非字符串脏成员过滤。 */
function loadPins(): Set<string> {
  try {
    const raw = window.localStorage.getItem(PINS_KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];
    return new Set(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function savePins(pins: Set<string>): void {
  saveJson(PINS_KEY, [...pins]);
}

/* ------------------------------------------------------------------ */
/* 优先级评分与排序                                                     */
/* ------------------------------------------------------------------ */

type TilerState = {
  prefs: Prefs;
  pins: Set<string>;
  /** 最近在输入框里打字的会话（composer focus 观测） */
  typingKey: string | null;
  typingAt: number;
  /** 防抖：上次自动布局动作时间 / 目标 */
  lastAutoActionAt: number;
  lastAutoTarget: string | null;
};

const state: TilerState = {
  prefs: loadPrefs(),
  pins: loadPins(),
  typingKey: null,
  typingAt: 0,
  lastAutoActionAt: 0,
  lastAutoTarget: null,
};

function isActive(s: ControlUiSession): boolean {
  return s.hasActiveRun === true || s.status === "running" || s.status === "queued";
}

/** R1（DEF-06）：时间戳合法性钳制——非法/未来时间戳不得得 recency 分。 */
function recencyScore(s: ControlUiSession, now: number): number {
  const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0;
  if (!Number.isFinite(t) || t <= 0) return 0;
  const ageMin = (now - t) / 60_000;
  if (ageMin < 0) return 0;
  if (ageMin < 5) return 20;
  if (ageMin < 30) return 12;
  if (ageMin < 120) return 6;
  return 0;
}

function sessionTitle(s: ControlUiSession): string {
  return s.displayName || s.label || s.derivedTitle || s.autoLabel || s.key;
}

/** 分数越高越靠前：工作中 > 输入中/选中 > 手动钉选 > 最近活跃。 */
function score(s: ControlUiSession, selectedKey: string, now: number): number {
  let v = 0;
  if (isActive(s)) v += 100;
  if (s.key === selectedKey) v += 80;
  if (state.typingKey === s.key && now - state.typingAt < 120_000) v += 40;
  if (state.pins.has(s.key)) v += 60;
  if (s.unread) v += 15;
  v += recencyScore(s, now);
  return v;
}

/** R1（DEF-03）：roster 优先合并——extras 只回填名册缺失的展示字段，不覆盖既有行。 */
function mergeExtraIntoRoster(rosterRow: ControlUiSession, extraRow: ControlUiSession): ControlUiSession {
  const merged = { ...rosterRow };
  if (merged.lastMessagePreview === undefined && extraRow.lastMessagePreview !== undefined)
    merged.lastMessagePreview = extraRow.lastMessagePreview;
  if (merged.lastAssistantMessage === undefined && extraRow.lastAssistantMessage !== undefined)
    merged.lastAssistantMessage = extraRow.lastAssistantMessage;
  if (merged.derivedTitle === undefined && extraRow.derivedTitle !== undefined)
    merged.derivedTitle = extraRow.derivedTitle;
  if (merged.autoLabel === undefined && extraRow.autoLabel !== undefined) merged.autoLabel = extraRow.autoLabel;
  return merged;
}

function rankedSessions(host: ControlUiHost, rowsOverride?: readonly ControlUiSession[]): ControlUiSession[] {
  const now = Date.now();
  const rows = rowsOverride ?? host.sessions.rows;
  const byKey = new Map<string, ControlUiSession>();
  for (const row of rows) byKey.set(row.key, row);
  for (const row of extraRows) {
    const existing = byKey.get(row.key);
    byKey.set(row.key, existing ? mergeExtraIntoRoster(existing, row) : row);
  }
  // R1（DEF-09）：archived 行的钉选顺手修剪，正常 pin 不动
  for (const s of byKey.values()) {
    if (s.archived && state.pins.has(s.key)) {
      state.pins.delete(s.key);
      savePins(state.pins);
    }
  }
  const selectedKey = host.sessions.selectedKey;
  return [...byKey.values()]
    // R1（DEF-13）：subagent 会话（subagentRole 非空）不入平铺榜
    .filter((s) => !s.archived && !s.isDock && s.kind !== "global" && s.kind !== "unknown" && !s.subagentRole)
    .sort((a, b) => score(b, selectedKey, now) - score(a, selectedKey, now));
}

/** 平铺台独立观察查询拿到的会话行（与主名册合并）。 */
let extraRows: readonly ControlUiSession[] = [];

/** R1（DEF-06）：时间非法不显示相对时间；负差值钳为 0。 */
function relativeTime(s: ControlUiSession): string {
  const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp;
  if (!t || !Number.isFinite(t)) return "";
  const diff = Math.max(0, Date.now() - t);
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

/* ------------------------------------------------------------------ */
/* 布局动作（主位 / 副屏）                                              */
/* ------------------------------------------------------------------ */

/** R1（DEF-07）：主位/副屏/右键动作统一走同一 agentId 解析。 */
function resolveAgentId(host: ControlUiHost, s: ControlUiSession): string {
  return s.agentId ?? host.agents.selectedId ?? "";
}

function openMain(host: ControlUiHost, s: ControlUiSession): void {
  host.sessions.open({ sessionKey: s.key, agentId: resolveAgentId(host, s) });
}

function openDock(host: ControlUiHost, s: ControlUiSession): void {
  if (!host.dock) return;
  host.dock.openSession({
    sessionKey: s.key,
    agentId: resolveAgentId(host, s),
    label: sessionTitle(s),
  });
}

/** R1（DEF-11）：同帧事件合帧——rAF 调度器，风暴下多次 schedule 只渲染一次。 */
function createRenderScheduler(render: () => void): { schedule: () => void; cancel: () => void } {
  let scheduled = false;
  let rafId = 0;
  return {
    schedule() {
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(() => {
        scheduled = false;
        render();
      });
    },
    cancel() {
      if (rafId) cancelAnimationFrame(rafId);
      scheduled = false;
    },
  };
}

/* ------------------------------------------------------------------ */
/* 平铺台页面（会话马赛克：按优先级自动伸展卡片）                        */
/* ------------------------------------------------------------------ */

function buildCard(host: ControlUiHost, s: ControlUiSession, rank: number): HTMLElement {
  const card = document.createElement("article");
  card.className = `st-card rank${Math.min(rank, 5)}`;
  if (isActive(s)) card.classList.add("st-active");
  if (s.key === host.sessions.selectedKey) card.classList.add("st-selected");
  if (state.pins.has(s.key)) card.classList.add("st-pinned");

  const head = document.createElement("div");
  head.className = "st-card-head";
  const dot = document.createElement("span");
  dot.className = "st-dot";
  dot.title = isActive(s) ? "运行中" : "空闲";
  const title = document.createElement("span");
  title.className = "st-title";
  title.textContent = sessionTitle(s);
  title.title = sessionTitle(s);
  head.append(dot, title);

  const preview = document.createElement("p");
  preview.className = "st-preview";
  preview.textContent = s.lastMessagePreview || s.lastAssistantMessage?.text || "（暂无消息）";

  const foot = document.createElement("div");
  foot.className = "st-card-foot";
  const time = document.createElement("span");
  time.className = "st-time";
  time.textContent = relativeTime(s);
  const btns = document.createElement("div");
  btns.className = "st-btns";

  const openBtn = document.createElement("button");
  openBtn.textContent = "主位";
  openBtn.title = "在主窗口打开该会话";
  openBtn.onclick = (e) => {
    e.stopPropagation();
    openMain(host, s);
  };

  const dockBtn = document.createElement("button");
  dockBtn.textContent = "副屏";
  dockBtn.title = host.dock ? "在副屏（dock）打开该会话" : "当前连接不支持副屏";
  dockBtn.disabled = !host.dock;
  dockBtn.onclick = (e) => {
    e.stopPropagation();
    openDock(host, s);
  };

  const pinBtn = document.createElement("button");
  pinBtn.textContent = state.pins.has(s.key) ? "已钉" : "钉住";
  pinBtn.title = "钉选会提高该会话的布局优先级";
  pinBtn.onclick = (e) => {
    e.stopPropagation();
    if (state.pins.has(s.key)) state.pins.delete(s.key);
    else state.pins.add(s.key);
    savePins(state.pins);
    host.ui.invalidate();
  };

  btns.append(openBtn, dockBtn, pinBtn);
  foot.append(time, btns);
  card.append(head, preview, foot);
  card.onclick = () => openMain(host, s);
  return card;
}

function mountTilerPage(
  container: HTMLElement,
  context: ControlUiViewContext,
): { dispose: () => void } {
  const host = context.host;
  const root = document.createElement("div");
  root.className = "st-page";

  const head = document.createElement("div");
  head.className = "st-page-head";
  const h1 = document.createElement("h1");
  h1.textContent = "平铺台";
  const desc = document.createElement("p");
  desc.className = "st-desc";
  desc.textContent = "按优先级自动伸展：工作中 > 输入中 > 已钉选 > 最近活跃。点击卡片切主位，副屏按钮放入 dock。";

  const tools = document.createElement("div");
  tools.className = "st-tools";

  const autoBtn = document.createElement("button");
  autoBtn.className = "st-toggle";
  const layoutBtn = document.createElement("button");
  const layoutLabel: Record<LayoutMode, string> = { focus: "布局：聚焦", balance: "布局：均衡", monitor: "布局：监控" };

  const syncTools = () => {
    autoBtn.textContent = state.prefs.auto ? "自动布局：开" : "自动布局：关";
    autoBtn.classList.toggle("on", state.prefs.auto);
    autoBtn.title = "自动布局作用于「平铺工作区」表面（Plugins → Advanced → Customize UI 可启用）";
    layoutBtn.textContent = layoutLabel[state.prefs.layout];
    root.dataset.layout = state.prefs.layout;
  };
  autoBtn.onclick = () => {
    state.prefs.auto = !state.prefs.auto;
    saveJson(PREFS_KEY, state.prefs);
    syncTools();
  };
  layoutBtn.onclick = () => {
    const i = LAYOUT_ORDER.indexOf(state.prefs.layout);
    state.prefs.layout = LAYOUT_ORDER[(i + 1) % LAYOUT_ORDER.length]!;
    saveJson(PREFS_KEY, state.prefs);
    syncTools();
  };
  tools.append(autoBtn, layoutBtn);
  head.append(h1, desc, tools);

  const grid = document.createElement("div");
  grid.className = "st-mosaic";
  const empty = document.createElement("p");
  empty.className = "st-empty";
  empty.textContent = "加载会话中…";
  grid.append(empty);

  root.append(head, grid);
  container.append(root);
  syncTools();

  // 位置冻结（R-16/17/18，小M 2026-12-04 拍板）：评分只改卡片大小（rank class），
  // 槽位顺序一旦分配不再随评分重排——新会话追加尾部、删除保序、槽位上限裁剪。
  let slotOrder: string[] = [];
  const slotSeen = new Set<string>();

  const render = () => {
    const ranked = rankedSessions(host);
    const visible = ranked.slice(0, 24);
    const visibleKeys = visible.map((s) => s.key);
    const visibleSet = new Set(visibleKeys);
    for (const k of visibleKeys) {
      if (!slotSeen.has(k)) {
        slotSeen.add(k);
        slotOrder.push(k);
      }
    }
    if (slotOrder.length > 128) {
      slotOrder = slotOrder.filter((k) => visibleSet.has(k));
      slotSeen.clear();
      for (const k of slotOrder) slotSeen.add(k);
    }
    grid.textContent = "";
    if (!visibleKeys.length) {
      empty.textContent = "没有可展示的会话";
      grid.append(empty);
      return;
    }
    const rankOf = new Map<string, number>();
    visible.forEach((s, i) => rankOf.set(s.key, i));
    for (const key of slotOrder) {
      if (!visibleSet.has(key)) continue;
      const s = visible.find((x) => x.key === key);
      if (s) grid.append(buildCard(host, s, rankOf.get(key) ?? 24));
    }
  };

  render();
  const scheduleRender = createRenderScheduler(render);

  // 独立会话查询（带最后一条消息预览），与主名册合并后渲染
  const sub = host.sessions.observe(
    { includeLastMessage: true, includeDerivedTitles: true, limit: 60, archived: false },
    (snapshot) => {
      if (snapshot.result) extraRows = snapshot.result.sessions;
      scheduleRender.schedule();
    },
  );

  const unsub = host.subscribe(() => scheduleRender.schedule());
  return { dispose: () => {
    unsub();
    sub.dispose();
    scheduleRender.cancel();
    root.remove();
    extraRows = [];
    slotOrder = [];
    slotSeen.clear();
  } };
}

/* ------------------------------------------------------------------ */
/* session-list 平铺墙（零和份额 + 位置冻结 + 聚焦保护）                */
/* ------------------------------------------------------------------ */

/** 墙内手动聚焦的会话（mousedown 置顶意图），与宿主 selectedKey 共同决定 focused 态。 */
let wallFocusKey: string | null = null;
/** 零和平铺份额（HUD 侧栏同步展示百分比）。 */
let wallShares: Map<string, number> = new Map();

type SessionWallOptions = {
  dockAvailable: boolean;
  onOpenSession: (s: ControlUiSession) => void;
  onDockSession: (s: ControlUiSession) => void;
};

function mountSessionWall(
  host: ControlUiHost,
  getSessions: () => readonly ControlUiSession[],
  opts: SessionWallOptions,
): { el: HTMLElement; schedule: () => void; dispose: () => void } {
  const el = document.createElement("div");
  el.className = "st-wall";

  const bar = document.createElement("div");
  bar.className = "st-wall-bar";
  const sumEl = document.createElement("span");
  sumEl.className = "st-wall-sum";
  sumEl.textContent = "Σ 份额 = 100%";
  const modeSel = document.createElement("select");
  modeSel.className = "st-mini";
  modeSel.title = "平铺模式";
  modeSel.innerHTML = `<option value="single">单行平铺（按权重全展开）</option><option value="dual">双行平铺（上排=高权重）</option>`;
  let mode: "single" | "dual" = "single";
  modeSel.onchange = () => {
    mode = modeSel.value === "dual" ? "dual" : "single";
    schedule();
  };
  bar.append(sumEl, modeSel);

  const rowsEl = document.createElement("div");
  rowsEl.className = "st-wall-rows";
  const rowA = document.createElement("div");
  rowA.className = "st-wall-row";
  const rowB = document.createElement("div");
  rowB.className = "st-wall-row hidden";
  rowsEl.append(rowA, rowB);
  el.append(bar, rowsEl);

  const paneMap = new Map<string, {
    pane: HTMLElement;
    badgesEl: HTMLElement;
    previewEl: HTMLElement;
    timeEl: HTMLElement;
    lastGrow: number;
    lastBadgeSig: string;
    lastPreview: string;
  }>();
  // 位置冻结：槽位顺序分配后不随评分重排（R-16/17/18 同口径）
  const slotOrder: string[] = [];
  const slotSeen = new Set<string>();
  let queued = false;

  const containsActive = (el0: HTMLElement): boolean => {
    try {
      return !!(document.activeElement && el0.contains(document.activeElement));
    } catch {
      return false;
    }
  };

  const ensurePane = (s: ControlUiSession) => {
    const existing = paneMap.get(s.key);
    if (existing) return existing;
    const pane = document.createElement("div");
    pane.className = "st-pane";
    const head = document.createElement("div");
    head.className = "st-pane-head";
    const dot = document.createElement("span");
    dot.className = "st-dot";
    const nameEl = document.createElement("span");
    nameEl.className = "st-pane-name";
    nameEl.textContent = sessionTitle(s);
    const badgesEl = document.createElement("span");
    head.append(dot, nameEl, badgesEl);
    const previewEl = document.createElement("div");
    previewEl.className = "st-pane-preview";
    previewEl.textContent = "（暂无消息）";
    const foot = document.createElement("div");
    foot.className = "st-pane-foot";
    const timeEl = document.createElement("span");
    timeEl.className = "st-time";
    const openBtn = document.createElement("button");
    openBtn.className = "st-pane-open";
    openBtn.textContent = "聚焦";
    openBtn.title = "聚焦该会话并打开真实聊天";
    const dockBtn = document.createElement("button");
    dockBtn.className = "st-pane-dock";
    dockBtn.textContent = "副屏";
    dockBtn.title = opts.dockAvailable ? "在副屏打开该会话" : "当前连接不支持副屏";
    if (!opts.dockAvailable) dockBtn.disabled = true;
    foot.append(timeEl, openBtn, dockBtn);
    pane.append(head, previewEl, foot);
    pane.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement | null)?.tagName === "BUTTON") return;
      wallFocusKey = s.key;
      schedule();
    });
    openBtn.onclick = (e) => {
      e.stopPropagation();
      opts.onOpenSession(s);
    };
    dockBtn.onclick = (e) => {
      e.stopPropagation();
      opts.onDockSession(s);
    };
    const rec = { pane, badgesEl, previewEl, timeEl, lastGrow: -1, lastBadgeSig: "", lastPreview: "" };
    paneMap.set(s.key, rec);
    return rec;
  };

  const relayout = () => {
    const ranked = rankedSessions(host, getSessions());
    const visible = ranked.slice(0, 12);
    const visibleKeys = visible.map((s) => s.key);
    const visibleSet = new Set(visibleKeys);
    for (const k of visibleKeys) {
      if (!slotSeen.has(k)) {
        slotSeen.add(k);
        slotOrder.push(k);
      }
    }
    if (slotOrder.length > 128) {
      const kept = slotOrder.filter((k) => visibleSet.has(k));
      slotOrder.splice(0, slotOrder.length, ...kept);
      slotSeen.clear();
      for (const k of slotOrder) slotSeen.add(k);
    }
    const list = slotOrder
      .filter((k) => visibleSet.has(k))
      .map((k) => visible.find((s) => s.key === k))
      .filter((s): s is ControlUiSession => !!s);

    const now = Date.now();
    const selectedKey = host.sessions.selectedKey;
    const scores = list.map((s) => Math.max(score(s, selectedKey, now), 1));
    const sum = scores.reduce((a, b) => a + b, 0);
    let shares = scores.map((v) => Math.max(v / sum, 0.08));
    const sum2 = shares.reduce((a, b) => a + b, 0);
    shares = shares.map((v) => v / sum2);
    wallShares = new Map();
    list.forEach((s, i) => wallShares.set(s.key, shares[i] ?? 0));

    const groups: [HTMLElement, ControlUiSession[], number[]][] =
      mode === "dual"
        ? [
            [rowA, list.slice(0, 6), shares.slice(0, 6)],
            [rowB, list.slice(6, 12), shares.slice(6, 12)],
          ]
        : [[rowA, list, shares]];
    rowB.classList.toggle("hidden", mode !== "dual");
    groups.forEach(([containerEl, group]) => group.forEach((s) => ensurePane(s)));

    let anyDeferred = false;
    groups.forEach(([containerEl, group, groupShares]) => {
      group.forEach((s, i) => {
        const p = ensurePane(s);
        const share = groupShares[i] ?? 0;
        const nextPane = group[i + 1] ? paneMap.get(group[i + 1]!.key)?.pane ?? null : null;
        const needMove =
          p.pane.parentNode !== containerEl ||
          p.pane.nextElementSibling !== (nextPane && nextPane.parentNode === containerEl ? nextPane : null);
        if (needMove) {
          // 聚焦保护：正在交互的窗格本轮不挪动 DOM（防输入焦点丢失），600ms 后重试
          if (wallFocusKey === s.key || containsActive(p.pane)) {
            anyDeferred = true;
          } else {
            containerEl.insertBefore(p.pane, nextPane && nextPane.parentNode === containerEl ? nextPane : null);
          }
        }
        const grow = Math.round(share * 1e3);
        if (p.lastGrow !== grow) {
          p.pane.style.flexGrow = String(grow);
          p.lastGrow = grow;
        }
        const slim = share < 0.13;
        p.pane.classList.toggle("slim", slim);
        p.pane.classList.toggle("running", isActive(s));
        const focused = s.key === selectedKey || wallFocusKey === s.key;
        p.pane.classList.toggle("focused", focused);

        const sig = `${focused ? "F" : ""}${isActive(s) ? "W" : ""}${Math.round(share * 100)}`;
        if (p.lastBadgeSig !== sig) {
          p.lastBadgeSig = sig;
          p.badgesEl.textContent = "";
          if (focused) {
            const b = document.createElement("span");
            b.className = "st-pane-badge";
            b.textContent = "聚焦";
            p.badgesEl.append(b);
          }
          if (isActive(s)) {
            const b = document.createElement("span");
            b.className = "st-pane-badge work";
            b.textContent = "工作中";
            p.badgesEl.append(b);
          }
          const pc = document.createElement("span");
          pc.className = slim ? "st-pane-badge muted" : "st-pane-badge st-pane-share";
          pc.textContent = `${Math.round(share * 100)}%`;
          p.badgesEl.append(pc);
        }

        const previewText = s.lastMessagePreview || s.lastAssistantMessage?.text || "";
        if (p.lastPreview !== previewText) {
          p.previewEl.textContent = previewText || "（暂无消息）";
          p.lastPreview = previewText;
        }
        p.timeEl.textContent = relativeTime(s);
      });
    });

    const keepKeys = new Set(list.map((s) => s.key));
    for (const [key, rec] of paneMap) {
      if (!keepKeys.has(key) && rec.pane.parentNode) rec.pane.remove();
    }
    if (anyDeferred) setTimeout(() => schedule(), 600);
    sumEl.textContent = `Σ 份额 = ${Math.round(list.reduce((t, s0) => t + (wallShares.get(s0.key) ?? 0), 0) * 100)}%`;
  };

  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      relayout();
    });
  };

  const dispose = () => {
    queued = false;
    paneMap.clear();
    slotOrder.length = 0;
    slotSeen.clear();
    el.remove();
  };

  relayout();
  return { el, schedule, dispose };
}

function mountHud(
  host: ControlUiHost,
  getSessions?: () => readonly ControlUiSession[],
): { el: HTMLElement; refresh: () => void; dispose: () => void } {
  const el = document.createElement("aside");
  el.className = "st-hud";

  const head = document.createElement("div");
  head.className = "st-hud-head";
  const label = document.createElement("span");
  label.textContent = "优先级队列";
  const autoBtn = document.createElement("button");
  autoBtn.className = "st-mini";
  const syncAuto = () => {
    autoBtn.textContent = state.prefs.auto ? "自动:开" : "自动:关";
    autoBtn.classList.toggle("on", state.prefs.auto);
    autoBtn.title = "自动布局作用于「平铺工作区」表面";
  };
  autoBtn.onclick = () => {
    state.prefs.auto = !state.prefs.auto;
    saveJson(PREFS_KEY, state.prefs);
    syncAuto();
  };
  head.append(label, autoBtn);

  const list = document.createElement("ol");
  list.className = "st-hud-list";

  el.append(head, list);
  syncAuto();

  const refresh = () => {
    const ranked = rankedSessions(host, getSessions?.()).slice(0, 6);
    list.textContent = "";
    const dockKey = host.dock?.openSessionKey ?? null;
    ranked.forEach((s, i) => {
      const li = document.createElement("li");
      li.className = "st-hud-item";
      if (isActive(s)) li.classList.add("st-active");
      if (s.key === host.sessions.selectedKey) li.classList.add("st-selected");
      if (s.key === dockKey) li.classList.add("st-docked");

      const dot = document.createElement("span");
      dot.className = "st-dot";
      const name = document.createElement("span");
      name.className = "st-name";
      name.textContent = `${i + 1}. ${sessionTitle(s)}`;
      name.title = sessionTitle(s);
      const shareEl = document.createElement("span");
      shareEl.className = "st-hud-share";
      shareEl.textContent = wallShares.size ? `${Math.round((wallShares.get(s.key) ?? 0) * 100)}%` : "";
      shareEl.title = "零和平铺面积份额";
      const front = document.createElement("button");
      front.className = "st-mini";
      front.textContent = "跟前";
      front.title = "把该会话提到主位";
      front.onclick = (e) => {
        e.stopPropagation();
        openMain(host, s);
      };
      li.onclick = () => openMain(host, s);
      li.append(dot, name, shareEl, front);
      list.append(li);
    });
    if (!ranked.length) {
      const li = document.createElement("li");
      li.className = "st-hud-item";
      li.textContent = "（无会话）";
      list.append(li);
    }
  };

  refresh();
  return { el, refresh, dispose: () => el.remove() };
}

function mountSessionListWall(
  container: HTMLElement,
  context: ControlUiViewContext<ControlUiSurfaceProps["session-list"]>,
): { update: (ctx: ControlUiViewContext<ControlUiSurfaceProps["session-list"]>) => void; dispose: () => void } {
  const host = context.host;
  let ctx = context;
  let disposed = false;
  const getSessions = () => ctx.props?.sessions ?? [];

  const hud = mountHud(host, getSessions);
  const wall = mountSessionWall(host, getSessions, {
    dockAvailable: !!host.dock,
    onOpenSession: (s) => {
      host.sessions.open({ sessionKey: s.key, agentId: resolveAgentId(host, s) });
    },
    onDockSession: (s) => {
      if (host.dock) {
        host.dock.openSession({
          sessionKey: s.key,
          agentId: resolveAgentId(host, s),
          label: sessionTitle(s),
        });
      }
    },
  });

  const refresh = () => {
    if (disposed) return;
    wall.schedule();
    hud.refresh();
  };
  const unsub = host.subscribe(refresh);
  container.append(wall.el, hud.el);
  wall.schedule();
  hud.refresh();

  return {
    update(newCtx) {
      ctx = newCtx;
      refresh();
    },
    dispose() {
      disposed = true;
      unsub();
      wall.dispose();
      hud.dispose();
    },
  };
}

/* ------------------------------------------------------------------ */
/* 工作区替换（managed 简版）：内置 split 原样保留宿主布局              */
/* ------------------------------------------------------------------ */
/* 列宽管理器不加（宿主框架锁定列宽，DOM 抢写无效——已验证）；            */
/* 蒙版/格级调衡在宿主原生布局之上工作，不依赖本替换面改布局。           */

function mountWorkspaceManaged(
  container: HTMLElement,
  context: ControlUiViewContext<ControlUiSurfaceProps["workspace"]>,
): { update: (ctx: ControlUiViewContext<ControlUiSurfaceProps["workspace"]>) => void; dispose: () => void } {
  const inner = document.createElement("div");
  inner.className = "st-workspace-inner";
  container.append(inner);

  let disposeDefault: () => void;
  try {
    disposeDefault = context.mountDefault(inner);
  } catch (err) {
    inner.remove();
    throw err;
  }

  return {
    update() {},
    dispose() {
      try {
        disposeDefault();
      } catch {
        /* 宿主内置视图清理失败不阻断插件卸载 */
      }
      inner.remove();
    },
  };
}

/* ------------------------------------------------------------------ */
/* 非活动窗格蒙版（布局无关叠加层）                                      */
/* ------------------------------------------------------------------ */
/* 原则：不动宿主布局与 DOM 树——独立 fixed overlay 层按窗格 rect 跟随；   */
/* pointer-events:none 点击穿透到窗格（点击=激活窗格的宿主行为保留）；    */
/* 状态数据全部来自 host.sessions（status/hasActiveRun/unread/           */
/* lastAssistantMessage），窗格↔会话按标题匹配；                        */
/* 关闭方式：localStorage.setItem("session-tiler.mask.v1",'{"enabled":false}') 后刷新。 */

type MaskPrefs = { enabled: boolean };
const MASK_KEY = "session-tiler.mask.v1";

const MASK_CSS = [
  "#st-mask-layer{position:fixed;inset:0;pointer-events:none;z-index:30}",
  // 全部引用宿主主题变量（data-theme-mode=dark/light 自动适配）；color-mix 与宿主同代
  ".st-pmask{position:fixed;border-radius:var(--radius-md,10px);pointer-events:none;opacity:1;transition:opacity 220ms cubic-bezier(.22,.8,.3,1);-webkit-backdrop-filter:blur(6px) saturate(.85);backdrop-filter:blur(6px) saturate(.85);background:linear-gradient(180deg,color-mix(in srgb,var(--chat-surface,var(--bg)) 55%,transparent) 0%,color-mix(in srgb,var(--bg) 76%,transparent) 16%,color-mix(in srgb,var(--bg) 76%,transparent) 60%,color-mix(in srgb,var(--bg) 15%,transparent) 88%,color-mix(in srgb,var(--bg) 15%,transparent) 100%);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--border) 80%,transparent);display:flex;flex-direction:column}",
  ".st-pmask.st-hover{opacity:.32;transition-delay:0ms}",
  ".st-pmask::before{content:\"\";position:absolute;top:0;left:0;right:0;height:2px;background:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 14%,transparent)}",
  ".st-pmask[data-state=\"work\"]::before{background:color-mix(in srgb,#4caf50 60%,transparent)}",
  ".st-pmask[data-state=\"reply\"]::before{background:color-mix(in srgb,#ffb74d 60%,transparent)}",
  ".st-pmask[data-state=\"err\"]::before{background:color-mix(in srgb,#ef5350 55%,transparent)}",
  ".st-pmask[data-state=\"reply\"]{box-shadow:inset 0 0 0 1px color-mix(in srgb,#ffb74d 30%,transparent)}",
  ".st-pmask[data-state=\"err\"]{box-shadow:inset 0 0 0 1px color-mix(in srgb,#ef5350 35%,transparent)}",
  ".st-pm-row{position:relative;display:flex;align-items:center;gap:6px;min-height:26px;padding:5px 8px}",
  ".st-pm-name{flex:1;min-width:0;font-size:11px;font-weight:500;color:var(--chat-text,var(--text,#e4e6ea));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".st-pm-badges{display:flex;gap:4px;flex:none;flex-wrap:wrap}",
  ".st-badge{font-size:10px;line-height:1.4;padding:2px 6px;border-radius:var(--radius-sm,4px);background:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 8%,transparent);color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 72%,transparent);white-space:nowrap;font-variant-numeric:tabular-nums}",
  ".st-badge.work{background:color-mix(in srgb,#4caf50 16%,transparent);color:color-mix(in srgb,#4caf50 80%,var(--chat-text,var(--text,#e4e6ea)))}",
  ".st-badge.reply,.st-badge.waityou{background:color-mix(in srgb,#ffb74d 16%,transparent);color:color-mix(in srgb,#ffb74d 75%,var(--chat-text,var(--text,#e4e6ea)))}",
  ".st-badge.err{background:color-mix(in srgb,#ef5350 16%,transparent);color:color-mix(in srgb,#ef5350 78%,var(--chat-text,var(--text,#e4e6ea)))}",
  ".st-badge.unread{background:color-mix(in srgb,var(--accent) 18%,transparent);color:var(--accent)}",
  ".st-badge.share{background:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 10%,transparent);color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 80%,transparent);font-family:ui-monospace,SFMono-Regular,Consolas,monospace}",
  ".st-pm-user{position:relative;margin:2px 8px 0;font-size:10px;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 66%,transparent);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".st-pm-preview{position:relative;margin:2px 8px 0;font-size:10.5px;line-height:1.45;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 62%,transparent);display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap;word-break:break-word}",
  ".st-pm-meta{position:relative;margin:4px 8px 0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9.5px;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 48%,transparent);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".st-pm-foot{position:relative;margin:4px 8px 6px;display:flex;gap:4px}",
  "/* 面积三档 = 数据密度递减（数据行全保留，靠字号/预览行数/指令行显隐适配）：tier0 极窄 9.5px+预览1行+隐指令；tier1 窄 10.5px+预览2行；tier2 中大 全量3行 */",
  ".st-pmask.st-tier0 .st-pm-preview{-webkit-line-clamp:1;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}",
  ".st-pmask.st-tier0 .st-pm-user{display:none}",
  ".st-pmask.st-tier0 .st-pm-name{font-size:10px}",
  ".st-pmask.st-tier1 .st-pm-preview{-webkit-line-clamp:2;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}",
  ".st-pmask.st-tier1 .st-pm-name{font-size:10.5px}",
  ".st-pmask.st-tier2 .st-pm-preview{-webkit-line-clamp:3;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden}",
  "@media (prefers-reduced-motion: reduce){.st-pmask{transition:none!important}}",
].join("\n");

type MaskedPane = { el: HTMLElement; mask: HTMLDivElement; sig: string };

const maskRuntime: {
  styleEl: HTMLStyleElement | null;
  layer: HTMLDivElement | null;
  tickTimer: number | null;
  panes: Map<HTMLElement, MaskedPane>;
  hoverMask: HTMLDivElement | null;
  onMove: ((e: MouseEvent) => void) | null;
} = { styleEl: null, layer: null, tickTimer: null, panes: new Map(), hoverMask: null, onMove: null };

function clipText(t: string, n: number): string {
  return t.length > n ? t.slice(0, n) + "…" : t;
}

/** 窗格根探测：宿主拆分视图的 cell 直选；降级——含窗格内部标记的最近 cell 祖先。 */
function findChatPanes(): HTMLElement[] {
  const direct = [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")];
  if (direct.length) return direct;
  const roots = new Set<HTMLElement>();
  const inner = document.querySelectorAll<HTMLElement>(".chat-pane__crumbs, .chat-pane__agent-name");
  inner.forEach((n) => {
    const root = n.closest<HTMLElement>(".chat-split-view__cell");
    if (root) roots.add(root);
  });
  return [...roots];
}

function paneSessionTitle(el: HTMLElement): string {
  const nm = el.querySelector<HTMLElement>(".chat-pane__agent-name");
  const crumb = el.querySelector<HTMLElement>(".chat-pane__crumbs");
  return (nm?.textContent || crumb?.textContent || "").trim();
}

function matchSessionByTitle(host: ControlUiHost, title: string): ControlUiSession | null {
  if (!title) return null;
  let best: ControlUiSession | null = null;
  for (const row of host.sessions.rows ?? []) {
    const t = sessionTitle(row);
    if (!t) continue;
    if (t === title) return row;
    if (t.includes(title) || title.includes(t)) best = best ?? row;
  }
  return best;
}

type MaskView = {
  key: "work" | "reply" | "err" | "waityou" | "idle";
  label: string;
  badgeCls: string;
  meta: string;
  lastUser: string;
  tier: 0 | 1 | 2;
  area: number;
  preview: string;
  unread: boolean;
};

function maskStateOf(s: ControlUiSession | null, area: number): MaskView {
  const tier: 0 | 1 | 2 = area < 0.12 ? 0 : area < 0.22 ? 1 : 2;
  if (!s) return { key: "idle", label: "空闲", badgeCls: "idle", meta: "空闲", lastUser: "", preview: "", unread: false, tier, area };
  const working = s.hasActiveRun === true || s.status === "running" || s.status === "queued";
  const unread = s.unread === true;
  const when = relativeTime(s);
  const lastUser = s.lastMessagePreview ? clipText(s.lastMessagePreview, tier === 0 ? 24 : tier === 1 ? 40 : 60) : "";
  const preview = s.lastAssistantMessage?.text ? clipText(s.lastAssistantMessage.text, tier === 0 ? 24 : tier === 1 ? 40 : 60) : "";
  // 状态互斥：err > work > reply > waityou（有 agent 输出等你回应）> idle；徽章克制：idle/waityou 不挂语义徽章
  if (s.status === "failed") {
    return { key: "err", label: "出错 · 点击查看", badgeCls: "err", meta: "最近一次执行失败 " + when, lastUser, preview, unread, tier, area };
  }
  if (working) return { key: "work", label: "工作中", badgeCls: "work", meta: "最近活跃 " + when, lastUser, preview, unread, tier, area };
  if (unread) return { key: "reply", label: "有新回复", badgeCls: "reply", meta: when + " 到达，点击查看", lastUser, preview, unread, tier, area };
  if (preview) return { key: "waityou", label: "等你输入", badgeCls: "waityou", meta: "等了 " + when, lastUser, preview, unread: false, tier, area };
  return { key: "idle", label: "空闲", badgeCls: "idle", meta: "空闲 " + when, lastUser: "", preview: "", unread: false, tier, area };
}

function renderMask(mp: MaskedPane, s: ControlUiSession | null, st: MaskView, paneTitle: string): void {
  mp.mask.dataset.state = st.key;
  mp.mask.classList.toggle("st-tier0", st.tier === 0);
  mp.mask.classList.toggle("st-tier1", st.tier === 1);
  mp.mask.classList.toggle("st-tier2", st.tier === 2);
  const name = mp.mask.querySelector<HTMLElement>(".st-pm-name");
  if (name) name.textContent = s ? sessionTitle(s) : paneTitle;
  // 徽章克制：work/reply/err 挂语义徽章；waityou/idle 由状态条+meta 承载；unread 数字化（99+）
  const badges = mp.mask.querySelector<HTMLElement>(".st-pm-badges");
  if (badges) {
    badges.textContent = "";
    const put = (cls: string, txt: string) => {
      if (!txt) return;
      const b = document.createElement("span");
      b.className = "st-badge " + cls;
      b.textContent = txt;
      badges.append(b);
    };
    if (st.key !== "idle" && st.key !== "waityou") put(st.key, st.label);
    if (st.unread) put("unread", "未读");
    if (s?.pinned) put("pin", "置顶");
    put("share", Math.round(st.area * 100) + "%");
  }
  const user = mp.mask.querySelector<HTMLElement>(".st-pm-user");
  if (user) user.textContent = st.lastUser ? "你：" + st.lastUser : "";
  const preview = mp.mask.querySelector<HTMLElement>(".st-pm-preview");
  if (preview) preview.textContent = st.preview;
  const meta = mp.mask.querySelector<HTMLElement>(".st-pm-meta");
  if (meta) meta.textContent = st.meta;
}

function maskTick(host: ControlUiHost): void {
  const layer = maskRuntime.layer;
  if (!layer) return;
  const seen = new Set<HTMLElement>();
  for (const el of findChatPanes()) {
    seen.add(el);
    const title = paneSessionTitle(el);
    const s = matchSessionByTitle(host, title);
    // 活动窗格双保险：宿主原生 --active 修饰类优先，selectedKey 匹配兜底
    const active = el.classList.contains("chat-split-view__cell--active") || (!!s && s.key === host.sessions.selectedKey);
    // 窗格面积占比（视口为基准）→ 蒙版数据密度三档
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const area = Math.min(Math.max((rect.width * rect.height) / (vw * vh), 0.01), 0.95);
    let mp = maskRuntime.panes.get(el);
    if (active) {
      if (mp) {
        mp.mask.remove();
        maskRuntime.panes.delete(el);
      }
      continue;
    }
    if (!mp) {
      const mask = document.createElement("div");
      mask.className = "st-pmask";
      mask.setAttribute("aria-hidden", "true");
      mask.innerHTML =
        '<div class="st-pm-row"><span class="st-pm-name"></span><span class="st-pm-badges"></span></div><div class="st-pm-preview"></div><div class="st-pm-meta"></div>';
      layer.append(mask);
      mp = { el, mask, sig: "" };
      maskRuntime.panes.set(el, mp);
    }
    const st = maskStateOf(s, area);
    const lastMin = Math.round((s?.lastActivityAt ?? 0) / 60000);
    const sig = st.key + "|" + st.label + "|" + (s?.unread === true ? "u" : "") + "|" + lastMin + "|" + st.preview.length;
    if (mp.sig !== sig) {
      mp.sig = sig;
      renderMask(mp, s, st, title);
    }
    const r = el.getBoundingClientRect();
    const compact = r.height < 110;
    mp.mask.classList.toggle("st-compact", compact);
    mp.mask.classList.toggle("st-tier0", compact || st.tier === 0);
    mp.mask.style.left = r.left + "px";
    mp.mask.style.top = r.top + "px";
    mp.mask.style.width = r.width + "px";
    mp.mask.style.height = r.height + "px";
  }
  for (const [el, mp] of [...maskRuntime.panes]) {
    if (!seen.has(el) || !el.isConnected) {
      mp.mask.remove();
      maskRuntime.panes.delete(el);
    }
  }
  balanceTick(host);
}

/* ---- 格级自动调衡（零和 flex-grow，位置冻结）----
   格高=列内格评分零和分配；结构（列序/格序）永不改变；
   宿主 CSS min-width/min-height 兜底最小尺寸；
   （列级 flexGrow 写入已按事故恢复清单移除，保留格级——格高刚修好的版本）
   关闭方式：localStorage.setItem("session-tiler.balance.v1",'{"enabled":false}') 后刷新。 */
type BalancePrefs = { enabled: boolean };
const BAL_KEY = "session-tiler.balance.v1";
const BAL_GAMMA = 0.45; // 2026-12-05 优化：γ 0.6→0.45，高评分窗格面积占比更突出（原分布近似均分）

function allocateBal(values: number[], minRatio: number): number[] {
  const n = values.length;
  const floor = Math.min(minRatio, 1 / n);
  const pool = 1 - floor * n;
  const ws = values.map((v) => Math.pow(Math.max(v, 1), BAL_GAMMA));
  const wsum = ws.reduce((a, b) => a + b, 0);
  return ws.map((w) => floor + (pool * w) / wsum);
}

function cellScoreOf(el: HTMLElement, host: ControlUiHost): number {
  const s = matchSessionByTitle(host, paneSessionTitle(el));
  let v = 1;
  if (s) {
    const now = Date.now();
    if (isActive(s)) v += 100;
    if (s.key === host.sessions.selectedKey) v += 150; // 当前会话窗格显著加大（2026-12-05 优化：80→150）
    if (state.pins.has(s.key)) v += 60;
    if (state.typingKey === s.key && now - state.typingAt < 120_000) v += 40;
    v += recencyScore(s, now);
  }
  return v;
}

function balanceTick(host: ControlUiHost): void {
  if (!loadJson<BalancePrefs>(BAL_KEY, { enabled: true }).enabled) return;
  const cols = [...document.querySelectorAll<HTMLElement>(".chat-split-view__column")];
  if (!cols.length) return;
  const vh = window.innerHeight || 720;
  for (const col of cols) {
    // 格级（格高）零和分配：列结构不动，列内格按评分伸缩
    const cells = [...col.querySelectorAll<HTMLElement>(":scope > .chat-split-view__cell")];
    const cellScores = cells.map((c) => cellScoreOf(c, host));
    const cellShares = allocateBal(cellScores, 120 / vh); // 保底下调：闲置格压缩，工作/当前格拿到大头
    cells.forEach((cell, j) => {
      cell.style.flexGrow = String(Math.max(1, Math.round(cellShares[j] * 1000)));
      cell.style.flexBasis = "0";
    });
  }
}

function startMaskLayer(host: ControlUiHost): () => void {
  const prefs = loadJson<MaskPrefs>(MASK_KEY, { enabled: true });
  if (!prefs.enabled || maskRuntime.styleEl) return () => {};
  const styleEl = document.createElement("style");
  styleEl.id = "st-mask-css";
  styleEl.textContent = MASK_CSS;
  document.head.append(styleEl);
  const layer = document.createElement("div");
  layer.id = "st-mask-layer";
  layer.setAttribute("aria-hidden", "true");
  document.body.append(layer);
  maskRuntime.styleEl = styleEl;
  maskRuntime.layer = layer;
  const tick = () => {
    try {
      maskTick(host);
    } catch {
      /* 宿主 DOM 变化窗口期静默，下一轮恢复 */
    }
  };
  maskRuntime.tickTimer = window.setInterval(tick, 500);
  tick();
  // hover 退霜：蒙版与窗格无 DOM 关系，用 elementFromPoint 反查（节流 80ms）
  let lastMove = 0;
  const onMove = (e: MouseEvent) => {
    const now = Date.now();
    if (now - lastMove < 80) return;
    lastMove = now;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const pane = hit?.closest<HTMLElement>(".chat-split-view__cell");
    const target = pane ? maskRuntime.panes.get(pane)?.mask ?? null : null;
    if (target !== maskRuntime.hoverMask) {
      maskRuntime.hoverMask?.classList.remove("st-hover");
      maskRuntime.hoverMask = target;
      maskRuntime.hoverMask?.classList.add("st-hover");
    }
  };
  document.addEventListener("mousemove", onMove, { passive: true });
  maskRuntime.onMove = onMove;
  return () => {
    if (maskRuntime.onMove) document.removeEventListener("mousemove", maskRuntime.onMove);
    maskRuntime.onMove = null;
    maskRuntime.hoverMask = null;
    if (maskRuntime.tickTimer != null) window.clearInterval(maskRuntime.tickTimer);
    maskRuntime.tickTimer = null;
    for (const [, mp] of maskRuntime.panes) mp.mask.remove();
    maskRuntime.panes.clear();
    maskRuntime.layer?.remove();
    maskRuntime.styleEl?.remove();
    maskRuntime.layer = null;
    maskRuntime.styleEl = null;
  };
}

/* ------------------------------------------------------------------ */
/* 插件入口                                                            */
/* ------------------------------------------------------------------ */

export default defineControlUiPlugin({
  id: "session-tiler",
  activate(host: ControlUiHost) {
    extraRows = [];
    wallShares = new Map();
    wallFocusKey = null;

    // R1（DEF-08）：单项注册失败不阻断其余面，dispose 逐步容错
    const safeRegister = (label: string, fn: () => (() => void) | null): (() => void) | null => {
      try {
        return fn();
      } catch (err) {
        console.warn(`[session-tiler] register ${label} failed:`, err);
        return null;
      }
    };

    // 侧边栏入口
    const disposeNav = safeRegister("navigation", () =>
      host.ui.registerNavigation({
        id: "tiler",
        label: "平铺台",
        page: { id: "tiler" },
        icon: "activity",
      }),
    );

    // 平铺网格墙页（slotOrder 位置冻结）
    const disposePage = safeRegister("page", () =>
      host.ui.registerPage({
        id: "tiler",
        label: "平铺台",
        mount: mountTilerPage,
      }),
    );

    // session-list 替换面：平铺会话墙
    const disposeSessionList = safeRegister("session-list", () =>
      host.ui.registerReplacement({
        id: "tiler-session-list",
        surface: "session-list",
        label: "平铺会话墙",
        mount: mountSessionListWall,
      }),
    );

    // workspace 替换面：managed 简版（内置 split 原样，保留宿主布局；列宽管理器不加）
    const disposeWorkspace = safeRegister("workspace", () =>
      host.ui.registerReplacement({
        id: "tiler-workspace",
        surface: "workspace",
        label: "平铺工作区",
        mount: mountWorkspaceManaged,
      }),
    );

    // 非活动窗格蒙版 + 格级调衡（布局无关叠加层）
    const disposeMask = safeRegister("mask-layer", () => startMaskLayer(host)) ?? (() => {});

    // 会话右键动作：直接进副屏
    const disposeAction = safeRegister("action", () =>
      host.ui.registerAction({
        id: "dock-session",
        label: "在副屏打开",
        placement: "session",
        resolve: (ctx) => ({ disabled: !host.dock || !ctx.session }),
        run: async (ctx) => {
          if (ctx.session && host.dock) {
            host.dock.openSession({
              sessionKey: ctx.session.key,
              agentId: resolveAgentId(host, ctx.session),
              label: sessionTitle(ctx.session),
            });
          }
        },
      }),
    );

    // 注册 ≠ 启用：显式选择两个替换面；宿主 UI 未就绪时有界重试（≤3 次）
    let selectorStopped = false;
    const selectAll = (attempt = 0): void => {
      if (selectorStopped) return;
      try {
        host.ui.selectReplacement?.("session-list", "tiler-session-list");
        host.ui.selectReplacement?.("workspace", "tiler-workspace");
      } catch (err) {
        console.warn("[session-tiler] enable replacements failed:", err);
      }
      if (attempt < 3) setTimeout(() => selectAll(attempt + 1), 500 * (attempt + 1));
    };
    queueMicrotask(() => selectAll());

    return () => {
      selectorStopped = true;
      const all = [disposeAction, disposeMask, disposeWorkspace, disposeSessionList, disposePage, disposeNav];
      for (let i = all.length - 1; i >= 0; i--) {
        try {
          all[i]?.();
        } catch (err) {
          console.warn("[session-tiler] dispose step failed:", err);
        }
      }
    };
  },
});

import {
  defineControlUiPlugin,
  type ControlUiHost,
  type ControlUiSession,
  type ControlUiSurfaceProps,
  type ControlUiViewContext,
} from "openclaw/plugin-sdk/control-ui";
import { handleHotkey, spatialOrder, type HotkeyDeps, type HotkeySlot } from "./hotkey.js";
import { VERSION } from "./version.js";
import { dragManualState, manualGate, enterManualLatch, clearManualLatch } from "./drag-manual.js";
import { startUserRailLayer } from "./user-rail.js";
import { activeDescendants, isBusyRow, type SubBusyRow } from "./session-state.js";
import { detectAskSignal } from "./ask-signal.js";
import { extractPrevPoints, extractSteps, prevViewOf } from "./prev-extract.js";
import { ICON_CSS, MASK_HEAD_HTML, identOf, renderIcon, startListBadgeLayer, type ListBadgeRuntime } from "./session-icon.js";
import { assignByTitles, matchRowsByTitle, sessionTitle, type PaneAssign, type PaneBind } from "./pane-match.js";
import { ageStepOf, fadeHexColor, barLevelOf, barFillPct, BAR_WINDOW_MIN } from "./wait-fade.js";
import { loadProfCfg, profCfg, layerOff, profSpan } from "./prof.js";
import "./control-ui.css";
/* 引擎单源（2026-12-07）：纯引擎核心抽至 engine.ts——评分/零和分配/最小档/蒙版状态机一律走同源实现，
   本文件只保留 DOM 解析与上下文组装薄包装；Docs demo 经 build:demo 消费同一引擎（window.STEngine）。 */
import {
  allocateMin,
  clipText,
  fmtDur,
  maskStateOf,
  minHeightOf,
  recencyScore,
  relativeTime,
  scoreCell,
  scoreSession,
  shrinkMins,
  type MaskView,
} from "./engine.js";
export { fmtDur, maskStateOf }; // 准入测试（tests/mask-bind）经 control-ui 消费，保持原导入路径

/* ------------------------------------------------------------------ */
/* 偏好与钉选（localStorage 持久化，浏览器本地）                        */
/* ------------------------------------------------------------------ */

type LayoutMode = "focus" | "balance" | "monitor";

type Prefs = {
  auto: boolean; // 总开关：自动把"工作中"的会话顶到前面（副屏）
  autoDock: boolean; // 自动副屏：running 会话自动进 dock
  keepFocusFront: boolean; // 正在输入的会话保持主位
  layout: LayoutMode; // 平铺台卡片密度风格
  hudCollapsed: boolean; // HUD 侧栏折叠态（防右下角遮挡，REQ-20261211 体检 D 包）
};

const PREFS_KEY = "session-tiler.prefs.v1";
const PINS_KEY = "session-tiler.pins.v1";
const LAYOUT_ORDER: LayoutMode[] = ["focus", "balance", "monitor"];

const DEFAULT_PREFS: Prefs = {
  auto: true,
  autoDock: true,
  keepFocusFront: true,
  layout: "balance",
  hudCollapsed: false,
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
    hudCollapsed: bool(r.hudCollapsed, DEFAULT_PREFS.hudCollapsed),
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

/* R2（REQ-20261208 小M 15:17）：askyou 动效样式进插件配置——雷达 ping / 底色呼吸二选一，默认呼吸 */
export type MaskAnimStyle = "breathe" | "ping";
const MASK_ANIM_KEY = "session-tiler.mask-anim.v1";
/** @brief 白名单解析：仅接受 "ping"，其余（含缺失/脏值）回落默认 breathe */
export function parseMaskAnimStyle(raw: unknown): MaskAnimStyle {
  return raw === "ping" ? "ping" : "breathe";
}
function loadMaskAnimStyle(): MaskAnimStyle {
  try {
    const raw = window.localStorage.getItem(MASK_ANIM_KEY);
    return parseMaskAnimStyle(raw ? JSON.parse(raw) : undefined);
  } catch {
    return "breathe";
  }
}
/** 蒙版层属性门控两套动画（CSS 按 data-st-anim 切换；层未建时静默，建层时再应用） */
function applyMaskAnim(): void {
  maskRuntime.layer?.setAttribute("data-st-anim", loadMaskAnimStyle());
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

/* ---- 窗格自适应开关（平铺台配置项，REQ-20261214）----
   关闭范围：列宽自动分配（widthApply 的 inline width/flex/minWidth）+ 格高自动调衡
   （balanceTick 的 --st-grow/--st-minh + st-balance-on 过渡 class）。蒙版层不在范围内——
   状态提示（工作中/等待/askyou）保留。关闭时主动清除已写入的 inline，否则旧宽度/旧 grow 会卡住。
   独立 localStorage key（与 BAL_KEY/MASK_KEY/MASK_ANIM_KEY 同惯例）：不污染 prefs 四字段契约
   （QA 基线 suite-b B-02 冻结该契约为四字段白名单）。 */
type PaneTunePrefs = { enabled: boolean };
const PANE_TUNE_KEY = "session-tiler.pane-autotune.v1";
export function paneAutoTuneEnabled(): boolean {
  return loadJson<PaneTunePrefs>(PANE_TUNE_KEY, { enabled: true }).enabled;
}

/** 清除插件写入宿主 DOM 的自动调整样式，交还原生 flex 布局。关闭开关时调用一次。 */
function clearPaneAutoTuneStyles(): void {
  for (const col of document.querySelectorAll<HTMLElement>(".chat-split-view__column")) {
    col.style.width = "";
    col.style.flex = "";
    col.style.minWidth = "";
  }
  for (const cell of document.querySelectorAll<HTMLElement>(".chat-split-view__cell")) {
    cell.style.removeProperty("--st-grow");
    cell.style.removeProperty("--st-minh");
  }
  for (const v of document.querySelectorAll<HTMLElement>(".chat-split-view")) {
    v.classList.remove("st-balance-on");
  }
  // 手动态快照 inline 一并剥离，避免关闭后残留旧 flexGrow
  stripManualFlex();
}

export function setPaneAutoTune(enabled: boolean): void {
  saveJson(PANE_TUNE_KEY, { enabled } satisfies PaneTunePrefs);
  if (!enabled) clearPaneAutoTuneStyles();
}

function isActive(s: ControlUiSession): boolean {
  return s.hasActiveRun === true || s.status === "running" || s.status === "queued";
}

/* ---- 等待子任务（REQ-20261207-waitsub 第二轮）：派生子树活跃度沿 parentSessionKey 向上传递 ----
   多级派生树（根 → dashboard 子 → 子智能体）的根会话也能感知深层在工作；fork 边不传递。 */
let subActiveCount: ReadonlyMap<string, number> = new Map();

/** 合并主名册与观察查询行后重算子树活跃映射（rankedSessions / maskTick / balanceTick 入口调用） */
function refreshSubBusy(host: ControlUiHost): void {
  const rows = host.sessions.rows ?? [];
  const seen = new Set(rows.map((r) => r.key));
  const merged: readonly SubBusyRow[] = [...rows, ...extraRows.filter((e) => !seen.has(e.key))];
  subActiveCount = activeDescendants(merged);
}

/* REQ-20261210 卡顿三刀之一：双 tick（maskTick/balanceTick 各 500ms）各自全量调 refreshSubBusy——
   每 500ms 重复两遍 rows 扫描+activeDescendants。节流窗内共享一次结果
   （subActiveCount 是模块级标量，两 tick 相位差最多滞后半周期，与 500ms 判定粒度同阶）。
   审计采纳：节流窗与 TICK_MS 常量绑定（调 tick 频率时同步生效），不双魔法数字。 */
const TICK_INTERVAL_MS = 500;
const SUB_BUSY_SHARED_WINDOW_MS = TICK_INTERVAL_MS - 100;
let subBusyLastRun = 0;
function refreshSubBusyShared(host: ControlUiHost): void {
  const now = Date.now();
  if (now - subBusyLastRun < SUB_BUSY_SHARED_WINDOW_MS) return;
  subBusyLastRun = now;
  refreshSubBusy(host);
}

/* REQ-20261210 卡顿治理第一刀：合并 balanceTick/maskTick 双 500ms interval 为单一主 tick。
   原两层各起一个 interval（相位固定错开），切换 session 时两轮读写交叉叠加 transitionrun 反扑
   → 实测 5fps / gBCR 1174（详见 .workbuddy/memory/2026-12-10.md 拆分 A/B）。
   合并后单一 interval、按 priority 排序执行：maskTick(0) 读几何在前，balanceTick(1) 写 --st-grow 在后，
   消除"写 grow → 同 tick 读 rect"的强制同步布局。订阅者独立退订；最后一个退订时清表，
   逐层 dispose 容错与测试隔离（f3: dispose 后 interval 不再触发）均保持。 */
type TickSubscriber = { fn: () => void; priority: number };
const tickSubscribers: TickSubscriber[] = [];
let sharedTickTimer: number | null = null;
const runSharedTick = (): void => {
  for (const sub of tickSubscribers) sub.fn(); // 各 sub 自带 try/catch，单层失败不阻断另一层
};
/** 注册共享 tick；返回退订函数（最后一个订阅者退订时自动停表）。priority 小者先执行。 */
function subscribeTick(fn: () => void, priority: number): () => void {
  const sub: TickSubscriber = { fn, priority };
  tickSubscribers.push(sub);
  tickSubscribers.sort((a, b) => a.priority - b.priority);
  if (sharedTickTimer == null) sharedTickTimer = window.setInterval(runSharedTick, TICK_INTERVAL_MS);
  return () => {
    const i = tickSubscribers.indexOf(sub);
    if (i >= 0) tickSubscribers.splice(i, 1);
    if (tickSubscribers.length === 0 && sharedTickTimer != null) {
      window.clearInterval(sharedTickTimer);
      sharedTickTimer = null;
    }
  };
}

/** 忙碌语义：自身运行中 或 派生子树中有活跃后代（等待子任务返回） */
function isBusy(s: ControlUiSession): boolean {
  return isBusyRow(s, subActiveCount);
}

/* sessionTitle 已收敛至 pane-match.ts（2026-12-07 P1 塌缩修复：匹配核心纯函数化） */

/** 分数越高越靠前：工作中 > 输入中/选中 > 手动钉选 > 最近活跃（纯式见 engine.scoreSession；
    本函数仅组装 UI 态后委托引擎，命名避开引擎函数字面量以便残留扫描） */
function scoreLocal(s: ControlUiSession, selectedKey: string, now: number): number {
  return scoreSession(s, {
    selectedKey,
    now,
    busy: isBusy(s),
    pinned: state.pins.has(s.key),
    typingKey: state.typingKey,
    typingAt: state.typingAt,
  });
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
  refreshSubBusy(host); // REQ-20261207-waitsub：评分前重算（等待子智能体=忙碌）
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
    .sort((a, b) => scoreLocal(b, selectedKey, now) - scoreLocal(a, selectedKey, now));
}

/** 平铺台独立观察查询拿到的会话行（与主名册合并）。 */
let extraRows: readonly ControlUiSession[] = [];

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
  if (isBusy(s)) card.classList.add("st-active");
  if (s.key === host.sessions.selectedKey) card.classList.add("st-selected");
  if (state.pins.has(s.key)) card.classList.add("st-pinned");

  const head = document.createElement("div");
  head.className = "st-card-head";
  const dot = document.createElement("span");
  dot.className = "st-dot";
  dot.title = isBusy(s) ? (isActive(s) ? "运行中" : "子代理执行中") : "空闲";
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
  /* REQ-20261211 小M：页头右上角常驻插件版本号（构建自提升链路，验收版本唯一化）。 */
  const verEl = document.createElement("span");
  verEl.className = "st-page-ver";
  verEl.textContent = `v${VERSION}`;
  verEl.title = "session-tiler 插件版本（构建自提升）";
  const desc = document.createElement("p");
  desc.className = "st-desc";
  desc.textContent = "按优先级自动伸展：工作中 > 输入中 > 已钉选 > 最近活跃。点击卡片切主位，副屏按钮放入 dock。";

  /* REQ-20261209 小M：蒙版风格切换器（A1 HUD/A2 OLED/A3 玻璃——四风格变奏 demo 拍板三保留） */
  const styleRow = document.createElement("div");
  styleRow.className = "st-style-row";
  styleRow.style.cssText = "display:flex;gap:6px;align-items:center;margin:2px 0 8px";
  const styleLabel = document.createElement("span");
  styleLabel.textContent = "蒙版风格";
  styleLabel.style.cssText = "font-size:11px;color:rgba(228,230,234,.5)";
  styleRow.appendChild(styleLabel);
  const applyStyle = (style: string) => {
    const layer = document.getElementById("st-mask-layer");
    if (style === "glass") layer?.removeAttribute("data-mask-style");
    else layer?.setAttribute("data-mask-style", style);
    try { localStorage.setItem("st-mask-style", style); } catch { /* 私有模式忽略 */ }
  };
  const restoreStyle = () => {
    try {
      const saved = localStorage.getItem("st-mask-style");
      if (saved && saved !== "glass") applyStyle(saved);
    } catch { /* 忽略 */ }
  };
  for (const [key, label] of [["glass", "玻璃"], ["oled", "OLED"], ["hud", "HUD"]] as const) {
    const btn = document.createElement("button");
    btn.textContent = label;
    btn.dataset.styleKey = key;
    btn.style.cssText = "padding:3px 12px;font-size:11px;border:1px solid rgba(228,230,234,.2);background:transparent;color:rgba(228,230,234,.7);border-radius:6px;cursor:pointer";
    btn.addEventListener("click", () => {
      applyStyle(key);
      styleRow.querySelectorAll("button").forEach((b) => {
        const active = b.dataset.styleKey === key;
        b.style.background = active ? "rgba(96,165,250,.2)" : "transparent";
        b.style.borderColor = active ? "#60a5fa" : "rgba(228,230,234,.2)";
        b.style.color = active ? "#7cb3f7" : "rgba(228,230,234,.7)";
      });
    });
    styleRow.appendChild(btn);
  }
  restoreStyle();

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
  /* R2：askyou 动效样式切换按钮（雷达 ping / 底色呼吸，小M 15:17 两种并存用户自选） */
  const animBtn = document.createElement("button");
  const animLabel: Record<MaskAnimStyle, string> = { breathe: "askyou动效：呼吸", ping: "askyou动效：雷达" };
  let maskAnim = loadMaskAnimStyle();
  const syncAnim = () => {
    animBtn.textContent = animLabel[maskAnim];
    animBtn.title = "等待你决策（askyou）状态的提醒动效样式；默认呼吸，可切雷达 ping";
  };
  animBtn.onclick = () => {
    maskAnim = maskAnim === "ping" ? "breathe" : "ping";
    saveJson(MASK_ANIM_KEY, maskAnim);
    applyMaskAnim();
    syncAnim();
  };
  /* REQ-20261214 小M：窗格自适应开关——关闭后切 session 时窗格列宽/格高不再自动调整（尺寸锁定），
     蒙版状态提示保留。即时生效：无需刷新。 */
  const tuneBtn = document.createElement("button");
  tuneBtn.className = "st-toggle";
  const syncTune = () => {
    const on = paneAutoTuneEnabled();
    tuneBtn.textContent = on ? "窗格自适应：开" : "窗格自适应：关";
    tuneBtn.classList.toggle("on", on);
    tuneBtn.title = "关闭后切会话时窗格尺寸不再自动调整（列宽/格高锁定）；蒙版状态提示保留，手动拖拽仍可用";
  };
  tuneBtn.onclick = () => {
    setPaneAutoTune(!paneAutoTuneEnabled());
    syncTune();
    host.ui.invalidate(); // 触发一次重绘，让宿主原生 flex 布局立即接管
  };
  tools.append(autoBtn, layoutBtn, animBtn, tuneBtn);
  head.append(h1, verEl, desc, styleRow, tools);

  const grid = document.createElement("div");
  grid.className = "st-mosaic";
  const empty = document.createElement("p");
  empty.className = "st-empty";
  empty.textContent = "加载会话中…";
  grid.append(empty);

  root.append(head, grid);
  container.append(root);
  syncTools();
  syncAnim();
  syncTune();

  // 密度自适应：侧边栏窄容器（~400px）自动切紧凑单列，主内容区保持马赛克网格
  const applyDensity = () => {
    const w = container.clientWidth || root.clientWidth || 1200;
    root.dataset.density = w < 560 ? "narrow" : w < 940 ? "mid" : "wide";
  };
  applyDensity();
  const densityRo = new ResizeObserver(applyDensity);
  densityRo.observe(container);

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
    densityRo.disconnect();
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
  const verEl = document.createElement("span");
  verEl.className = "st-wall-ver";
  verEl.textContent = `v${VERSION}`;
  verEl.title = "session-tiler 插件版本（构建时自动自提升）";
  bar.append(verEl);

  const rowsEl = document.createElement("div");
  rowsEl.className = "st-wall-rows";
  const rowA = document.createElement("div");
  rowA.className = "st-wall-row";
  const rowB = document.createElement("div");
  rowB.className = "st-wall-row hidden";
  const emptyEl = document.createElement("div");
  emptyEl.className = "st-wall-empty hidden";
  emptyEl.textContent = "暂无可平铺的会话——去 Control UI 新建会话后自动上墙";
  rowsEl.append(rowA, rowB, emptyEl);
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
    pane.tabIndex = 0;
    pane.setAttribute("role", "button");
    pane.setAttribute("aria-label", `选择会话 ${sessionTitle(s)}`);
    pane.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        wallFocusKey = s.key;
        schedule();
      }
    });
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
    const scores = list.map((s) => Math.max(scoreLocal(s, selectedKey, now), 1));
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
    emptyEl.classList.toggle("hidden", list.length > 0);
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
          const delta = Math.abs(grow - (p.lastGrow ?? 0)) / Math.max(grow, 1);
          p.pane.style.flexGrow = String(grow);
          p.lastGrow = grow;
          if (delta > 0.08) markJustMoved(p.pane);
        }
        const slim = share < 0.13;
        p.pane.classList.toggle("slim", slim);
        p.pane.classList.toggle("running", isBusy(s));
        const focused = s.key === selectedKey || wallFocusKey === s.key;
        p.pane.classList.toggle("focused", focused);

        const sig = `${focused ? "F" : ""}${isBusy(s) ? (isActive(s) ? "W" : "S") : ""}${Math.round(share * 100)}`;
        if (p.lastBadgeSig !== sig) {
          p.lastBadgeSig = sig;
          p.badgesEl.textContent = "";
          if (focused) {
            const b = document.createElement("span");
            b.className = "st-pane-badge";
            b.textContent = "聚焦";
            p.badgesEl.append(b);
          }
          if (isBusy(s)) {
            const b = document.createElement("span");
            b.className = isActive(s) ? "st-pane-badge work" : "st-pane-badge waitsub";
            b.textContent = isActive(s) ? "工作中" : "子代理执行中";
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
  head.tabIndex = 0;
  head.setAttribute("role", "button");
  head.setAttribute("aria-expanded", String(!state.prefs.hudCollapsed));
  head.title = "点击折叠/展开 HUD（防右下角遮挡）";
  const label = document.createElement("span");
  label.textContent = "优先级队列";
  const autoBtn = document.createElement("button");
  autoBtn.className = "st-mini";
  const syncAuto = () => {
    autoBtn.textContent = state.prefs.auto ? "自动:开" : "自动:关";
    autoBtn.classList.toggle("on", state.prefs.auto);
    autoBtn.title = "自动布局作用于「平铺工作区」表面";
  };
  autoBtn.onclick = (e) => {
    e.stopPropagation();
    state.prefs.auto = !state.prefs.auto;
    saveJson(PREFS_KEY, state.prefs);
    syncAuto();
  };
  const syncCollapsed = () => {
    el.classList.toggle("collapsed", state.prefs.hudCollapsed);
    head.setAttribute("aria-expanded", String(!state.prefs.hudCollapsed));
  };
  const toggleCollapsed = () => {
    state.prefs.hudCollapsed = !state.prefs.hudCollapsed;
    saveJson(PREFS_KEY, state.prefs);
    syncCollapsed();
  };
  head.onclick = toggleCollapsed;
  head.onkeydown = (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggleCollapsed();
    }
  };
  head.append(label, autoBtn);

  const list = document.createElement("ol");
  list.className = "st-hud-list";

  el.append(head, list);
  syncAuto();
  syncCollapsed();

  const refresh = () => {
    const ranked = rankedSessions(host, getSessions?.()).slice(0, 6);
    list.textContent = "";
    const dockKey = host.dock?.openSessionKey ?? null;
    ranked.forEach((s, i) => {
      const li = document.createElement("li");
      li.className = "st-hud-item";
      li.tabIndex = 0;
      li.setAttribute("role", "button");
      li.setAttribute("aria-label", `打开会话 ${sessionTitle(s)}`);
      if (isBusy(s)) li.classList.add("st-active");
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
      li.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openMain(host, s);
        }
      };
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

let activeLayoutMgr: { dispose: () => void } | null = null;

/* 列宽管理器 R6（gen13 实测 style.width 注入有效——442→1633 曾被误判为覆盖，实为基准污染复利；
   本版基准解耦+mousedown 驱动+节流熔断+调试钩子，小M 确认某版可改即此路径） */
function mountSplitLayoutManager(scope: HTMLElement, host?: ControlUiHost): { dispose: () => void } {
  if (activeLayoutMgr) {
    // 全局管理器已活动：body 包含一切作用域，替换面等局部挂载一律让位（防双写竞争）
    return { dispose: () => {} };
  }
  // 旧固定 MIN_COL=320 已退役（REQ-20261207 v2）：列最小宽按格状态分档（聚焦 260/有数据 150/闲置 88），
  // 宿主钳制已被 min-width:0 写入解除，下限由 allocateMin 逐列保底保证，窄窗格由蒙版三档密度适配
  let lastSig = "";
  let queued = false;
  let rafId = 0;
  let lastCol: HTMLElement | null = null;
  let lastWriteAt = 0;
  let writeCount = 0;
  let tripped = false;

  const applyInner = () => {
    if (tripped) return;
    if (lastCol && !lastCol.isConnected) lastCol = null;
    const cols = Array.from(scope.querySelectorAll<HTMLElement>(".chat-split-view__column"));
    if (cols.length < 2) return;
    const layoutEl = (cols[0].parentElement as HTMLElement) ?? scope;
    const total = layoutEl.getBoundingClientRect().width;
    let gap = 0;
    if (cols.length > 1) {
      const gapStr = getComputedStyle(layoutEl).columnGap || getComputedStyle(layoutEl).gap;
      const gapNum = parseFloat(gapStr);
      gap = Number.isFinite(gapNum) ? gapNum * (cols.length - 1) : 0;
    }
    const budget = total - gap;
    if (!budget || !Number.isFinite(budget) || budget <= 0) return;
    // 聚焦抢占列宽（REQ-20261207 v2，workspace-tiler 同源）：列评分（lastCol 倾斜 + active 加成）幂分配；
    // 列最小宽 = 列内格动态最小宽（聚焦 260 / 有状态数据 150 / 纯闲置 88）；只有含聚焦格的列抢宽，
    // 其余列保最小宽；保底总和超预算时按比例收缩（物理约束）
    const colScores = cols.map((c) => ({
      v: (lastCol === c ? 100 : 0) + (c.querySelector(".chat-split-view__cell--active") ? 10 : 0) + 1,
    }));
    const colImp = cols.map((c) => {
      const cellsIn = [...c.querySelectorAll<HTMLElement>(":scope > .chat-split-view__cell")];
      return cellsIn.some((cell) => (host ? isFocusedCell(cell, host) : cell.classList.contains("chat-split-view__cell--active")));
    });
    const colMinW = cols.map((c) => {
      const cellsIn = [...c.querySelectorAll<HTMLElement>(":scope > .chat-split-view__cell")];
      let w = 88;
      for (const cell of cellsIn) {
        const focused = host ? isFocusedCell(cell, host) : cell.classList.contains("chat-split-view__cell--active");
        if (focused) return 260;
        const s = host ? resolvePaneSession(host, cell) : null;
        if (s && (isActive(s) || s.unread === true)) w = Math.max(w, 150);
      }
      return w;
    });
    let alloc = allocateMin(colScores.map((x) => x.v), colMinW.map((w) => w / budget), colImp).map((r) => r * budget);
    const sig = alloc.map((v) => Math.round(v)).join(",");
    if (sig === lastSig) return;
    const nowT = Date.now();
    if (nowT - lastWriteAt < 300) {
      setTimeout(schedule, 300 - (nowT - lastWriteAt));
      return;
    }
    lastWriteAt = nowT;
    writeCount++;
    if (writeCount > 24) {
      tripped = true;
      console.warn("[session-tiler] split 列宽管理器熔断：写入过于频繁，已自动停用（保护页面响应性）");
      return;
    }
    lastSig = sig;
    cols.forEach((c, i) => {
      // 允许收缩（shrink=1）防溢出；解除宿主 min-width 钉制（否则窄窗口下全部列被钉死无弹性）——
      // 分配下限由本管理器逐列保底（allocateMin）保证，窄窗格由蒙版三档密度适配
      c.style.width = `${Math.round(alloc[i])}px`;
      c.style.flex = "0 1 auto";
      c.style.minWidth = "0px";
    });
  };
  const apply = () => {
    if (layerOff("disableWidth")) return;
    /* REQ-20261214 窗格自适应开关：关闭时不再写入列宽，并清掉可能残留的 inline（含开关切到关之前批次） */
    if (!paneAutoTuneEnabled()) {
      for (const c of scope.querySelectorAll<HTMLElement>(".chat-split-view__column")) {
        c.style.width = "";
        c.style.flex = "";
        c.style.minWidth = "";
      }
      return;
    }
    profSpan("widthApply", applyInner);
  };

  function schedule() {
    if (queued || tripped) return;
    queued = true;
    // rAF 前台帧同步写宽；后台 tab / rAF 节流场景（快捷键切换时页面可能在后台）
    // rAF 永不执行 → 80ms 兜底强制消费，保证程序化聚焦（hotkey/openMain）也触发列宽跟随
    rafId = requestAnimationFrame(() => {
      queued = false;
      apply();
    });
    setTimeout(() => {
      if (!queued) return;
      cancelAnimationFrame(rafId);
      queued = false;
      apply();
    }, 80);
  }

  const onMouseDownRaw = (e: MouseEvent) => {
    const col = (e.target as HTMLElement | null)?.closest<HTMLElement>(".chat-split-view__column");
    if (col && col !== lastCol) {
      lastCol = col;
      schedule();
    }
  };
  const onMouseDown = (e: MouseEvent) => profSpan("pd:width", () => onMouseDownRaw(e));

  /* REQ-20261210 卡顿第四刀·拆自激环：原实现把 schedule 直接当 MutationObserver 回调，
     document.body 子树内任何 class 变化都触发列宽重算。切换 session 时 markJustMoved 的
     st-just-moved、跟随环的 st-anim、hover 的 st-hover、调衡的 st-balance-on 同时翻转，
     → widthApply 反复读 rect + getComputedStyle + 写 style.width（1 次 1486ms 阻塞）。
     列宽分配实际只依赖结构（childList）与聚焦类转移（cell--active），其余 class 与列宽无关。
     收窄为：结构变化照常调度；class 变化仅当落在 cell--active 时才调度。 */
  const onMutate: MutationCallback = (records) => {
    for (const r of records) {
      if (r.type === "childList") {
        schedule();
        return;
      }
      if (r.type === "attributes" && (r.target as HTMLElement).classList?.contains("chat-split-view__cell--active")) {
        schedule();
        return;
      }
    }
  };
  const obs = new MutationObserver(onMutate);
  obs.observe(scope, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  scope.addEventListener("mousedown", onMouseDown, true);
  schedule();

  (window as unknown as Record<string, unknown>).__tilerDebug = {
    apply,
    state: () => ({
      lastSig,
      writeCount,
      tripped,
      cols: Array.from(scope.querySelectorAll<HTMLElement>(".chat-split-view__column")).map((c) => ({
        w: Math.round(c.getBoundingClientRect().width),
        styleW: c.style.width || "",
        isLast: c === lastCol,
      })),
    }),
    forceApply: () => {
      lastSig = "";
      apply();
    },
  };

  const handle: { dispose: () => void } = {
    dispose() {
      activeLayoutMgr = null;
      obs.disconnect();
      scope.removeEventListener("mousedown", onMouseDown, true);
      if (rafId) cancelAnimationFrame(rafId);
      delete (window as unknown as Record<string, unknown>).__tilerDebug;
      scope.querySelectorAll<HTMLElement>(".chat-split-view__column").forEach((c) => {
        c.style.width = "";
        c.style.flex = "";
        c.style.minWidth = "";
      });
    },
  };
  activeLayoutMgr = handle;
  return handle;
}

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

  const layout = mountSplitLayoutManager(inner);

  return {
    update() {},
    dispose() {
      try {
        disposeDefault();
      } catch {
        /* 宿主内置视图清理失败不阻断插件卸载 */
      }
      layout.dispose();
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

/* ============ 布局动画（REQ-20261207，小M 拍板：柔和 320ms + 变化微呼吸）============
   unslop §9 采纳：一条 easing 曲线（与蒙版同款）；prefers-reduced-motion 禁用；
   拖拽宽限（.st-split-dragging 规则预置，接线待 DEF-14 增强项）；呼吸 = 变化窗格 outline 微亮反馈 */
const LAYOUT_ANIM_CSS = [
  ".st-balance-on .chat-split-view__cell{transition:flex-grow 320ms cubic-bezier(.22,.8,.3,1);contain:layout style}",
  ".st-pane{transition:flex-grow 320ms cubic-bezier(.22,.8,.3,1)}",
  ".chat-split-view__column{transition:width 320ms cubic-bezier(.22,.8,.3,1)}",
  ".st-split-dragging .chat-split-view__column,.st-split-dragging .chat-split-view__cell,.st-split-dragging .st-pane{transition:none}",
  /* 后台 tab 渲染冻结（rAF 停）→ 过渡无法展示且切回前台积压跳变：hidden 时全局禁用过渡立即落位 */
  ".st-page-hidden .chat-split-view__cell,.st-page-hidden .st-pane,.st-page-hidden .chat-split-view__column{transition:none !important}",
  ".st-page-hidden .chat-split-view__cell.st-just-moved,.st-page-hidden .st-pane.st-just-moved{animation:none !important}",
  ".chat-split-view__cell.st-just-moved,.st-pane.st-just-moved{outline:1px solid transparent;outline-offset:-1px}",
  ".chat-split-view__cell.st-just-moved,.st-pane.st-just-moved{animation:st-breathe-ring 260ms cubic-bezier(.22,.8,.3,1)}",
  "@keyframes st-breathe-ring{from{outline-color:rgba(79,140,255,.45)}to{outline-color:transparent}}",
  "@media (prefers-reduced-motion: reduce){.st-balance-on .chat-split-view__cell,.st-pane,.chat-split-view__column{transition:none !important}.chat-split-view__cell.st-just-moved,.st-pane.st-just-moved{animation:none !important}}",
  /* ---- V7 γ 单面（redesign-v7-mainline 同构）：steps 清单行 + prev 增量要点行 + ntitle 状态 accent ---- */
  ".st-pm-nbody{display:flex;flex-direction:column;gap:6px;overflow:hidden;font-size:13px;line-height:1.65;color:rgba(228,230,234,.88)}",
  ".st-pmask.st-tier0 .st-pm-nbody{font-size:12.5px;line-height:1.6}",
  ".st-pm-nbody .st-step{display:flex;gap:8px;align-items:flex-start}",
  ".st-pm-nbody .st-step .si{flex:none;font-size:12px;line-height:1.5}",
  ".st-pm-nbody .st-step .sa{flex:1;min-width:0;font-weight:600}",
  ".st-pm-nbody .st-step .sa .sd{margin-top:2px;font-size:10.5px;font-weight:400;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 55%,transparent)}",
  ".st-pm-nbody .st-point{padding:4px 8px;border-left:3px solid var(--pt-c,transparent);background:color-mix(in srgb,var(--pt-c,transparent) 8%,transparent);border-radius:4px}",
  ".st-pm-nbody .st-point .pt{display:block;font:9px ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--pt-c,#8a93a3);margin-bottom:2px}",
  ".st-pm-nbody .st-point .px{font-size:12.5px}",
  ".st-pm-nbody .tone-amber{--pt-c:#ffb74d}.st-pm-nbody .tone-green{--pt-c:#4caf50}.st-pm-nbody .tone-blue{--pt-c:#4f8cff}.st-pm-nbody .tone-red{--pt-c:#ef5350}.st-pm-nbody .tone-purple{--pt-c:#ab47bc}.st-pm-nbody .tone-teal{--pt-c:#26a69a}.st-pm-nbody .tone-gray{--pt-c:#8a93a3}",
  ".st-pm-nbody .st-points-collapsed{font-size:11px;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 55%,transparent)}",
  ".st-pm-ntitle{border-left:3px solid var(--st-side,transparent);padding-left:9px;border-radius:3px}",
].join("\n");

/** 布局变化呼吸反馈：变化的窗格 outline 微亮→消退（变化微呼吸，柔和档位伴生效果） */
function markJustMoved(el: HTMLElement): void {
  profSpan("justMoved", () => {
    /* REQ-20261210 卡顿第四刀·拆自激环：原实现 remove → void offsetWidth（强制同步 reflow）→ add
       只为重启 st-breathe-ring 动画，但这次强制 reflow 与其引发的 class 变更会被列宽管理器
       MutationObserver（监听 class）捕获，触发 widthApply 读 rect + getComputedStyle → 写
       style.width → width 320ms 过渡 → transitionrun 再起 followLoop 逐帧读 rect —— 切换时
       多窗格并发，profiler 实测 widthApply 单次阻塞 1486ms。改用 rAF 跨帧 add 重启动画：
       帧 A remove、帧 B add，浏览器天然在帧间提交样式，无需强制同步 reflow。 */
    el.classList.remove("st-just-moved");
    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      el.classList.add("st-just-moved");
      window.setTimeout(() => el.classList.remove("st-just-moved"), 300);
    });
  });
}

const MASK_CSS = [
  "#st-mask-layer{position:fixed;inset:0;pointer-events:none;z-index:30}",
  /* 方案 B「状态热力板」：实心热力底色随状态切换（无毛玻璃），中央大号状态+份额，底部单行消息 */
  /* 真毛玻璃（REQ-20261209 小M 拍板「需求就是真毛玻璃」；demo 基准 redesign-v9-extremes v9.3m）：
     per-state 底色体系保留，透明度经 color-mix 注入（深色 55%/48% = Mica 深色区间）+ backdrop blur+saturate(1.8)；
     浅色主题玻璃 tint 双态（V8.2 遗留补课，72%/66% 浅色区间）；prefers-reduced-transparency 降级回实底无 blur */
  ".st-pmask{position:fixed;overflow:hidden;border-radius:var(--radius-md,10px);pointer-events:none;display:flex;flex-direction:column;gap:6px;padding:10px 12px 9px;background:linear-gradient(180deg,color-mix(in srgb,var(--st-mask-bg,#232830) 55%,transparent),color-mix(in srgb,var(--st-mask-bg2,#1e232b) 48%,transparent));backdrop-filter:blur(16px) saturate(1.8);-webkit-backdrop-filter:blur(16px) saturate(1.8);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--border) 80%,transparent)}",
  /* REQ-20261210 卡顿三刀之三：动画期实底降级（跟随环活跃时 toggle .st-anim）——blur 整窗格每帧重采样是 GPU 巨兽。
   特异性用 #st-mask-layer 前缀压过 [data-theme-mode="light"] .st-pmask（同序后置会覆盖）；
   背景走主题变量（--st-mask-bg 在 light/OLED/HUD 各自定义），实底色自动跟随主题。 */
  "#st-mask-layer .st-pmask.st-anim{backdrop-filter:none !important;-webkit-backdrop-filter:none !important;background:linear-gradient(180deg,var(--st-mask-bg,#232830) 82%,var(--st-mask-bg2,#1e232b) 78%)}",
  "[data-theme-mode=\"light\"] .st-pmask{background:linear-gradient(180deg,color-mix(in srgb,var(--st-mask-bg,#e9ebef) 72%,transparent),color-mix(in srgb,var(--st-mask-bg2,#e2e5ea) 66%,transparent))}",
  "@media (prefers-reduced-transparency: reduce){.st-pmask{background:linear-gradient(180deg,var(--st-mask-bg,#232830),var(--st-mask-bg2,#1e232b));backdrop-filter:none;-webkit-backdrop-filter:none}}",
  /* 五态底色（深色） */
  ".st-pmask{--st-mask-bg:#16181d;--st-mask-bg2:#121418}",
  /* 五态底色（浅色主题：宿主 data-theme-mode=light） */
  "[data-theme-mode=\"light\"] .st-pmask{--st-mask-bg:#e9ebef;--st-mask-bg2:#e2e5ea}",
  /* P1 通知卡：状态色左边条（::before 相对 pmask 定位） */
  ".st-pmask::before{content:\"\";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--st-side,#5c636e)}",
  ".st-pmask[data-state=\"work\"]{--st-side:#4caf50}",
  ".st-pmask[data-state=\"reply\"]{--st-side:#4f8cff}",
  ".st-pmask[data-state=\"waityou\"]{--st-side:#ffb74d}",
  ".st-pmask[data-state=\"err\"]{--st-side:#ef5350}",
  ".st-pmask[data-state=\"waitsub\"]{--st-side:#26a69a}",
  /* askyou（REQ-20261208）：紫 #ab47bc「需要你决策」+ 底色呼吸（spec §3） */
  "[data-theme-mode=\"light\"] .st-pmask[data-state=\"askyou\"]{--st-mask-bg:#f2e8f8;--st-mask-bg2:#ecdff3}",
  ".st-pmask[data-state=\"askyou\"]{--st-side:#ab47bc}",
  ".st-pmask[data-state=\"askyou\"] .st-pm-dot{background:#ab47bc}",
  ".st-pmask[data-state=\"askyou\"] .st-pm-ntitle{color:#b869c6}",
  "#st-mask-layer:not([data-st-anim=\"ping\"]) .st-pmask[data-state=\"askyou\"] .st-pm-dot{animation:stDotPulse 2.8s ease-in-out infinite}",
  "@keyframes stDotPulse{0%,100%{box-shadow:0 0 0 0 rgba(171,71,188,.5)}50%{box-shadow:0 0 0 5px rgba(171,71,188,0)}}",
  "#st-mask-layer[data-st-anim=\"ping\"] .st-pmask[data-state=\"askyou\"] .st-pm-ring{border-color:#ab47bc;animation:stAskPing 1.6s cubic-bezier(.22,.8,.3,1) infinite}",
  "@keyframes stAskPing{0%{transform:scale(.5);opacity:.95}70%{opacity:.35}100%{transform:scale(3.5);opacity:0}}",
  "@media (prefers-reduced-motion: reduce){#st-mask-layer:not([data-st-anim=\"ping\"]) .st-pmask[data-state=\"askyou\"] .st-pm-dot{animation:none}#st-mask-layer[data-st-anim=\"ping\"] .st-pmask[data-state=\"askyou\"] .st-pm-ring{animation:none}}",
  /* hover 退霜：整板透明度降低露出窗格原内容 */
  ".st-pmask.st-hover{/* hover 退霜暂时移除（小M 12-09 15:05）；恢复=还原本行 opacity:.28 */}",
  ".st-pmask{transition:opacity 220ms cubic-bezier(.22,.8,.3,1)}",
  ".st-pm-hotkey{margin-inline-start:auto;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 55%,transparent);background:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 8%,transparent);padding:1px 5px;border-radius:4px;white-space:nowrap}",
  "@media (prefers-reduced-motion: reduce){.st-pmask{transition:none!important}}",
  /* 头部 */
  ".st-pm-head{flex:0 0 auto;display:flex;align-items:center;gap:6px;min-height:26px;padding:5px 8px;border-bottom:1px solid color-mix(in srgb,var(--border) 60%,transparent)}",
  ".st-pm-dot{flex:none;position:relative;width:8px;height:8px;border-radius:50%;background:rgba(127,127,127,.5)}",
  ".st-pm-ring{position:absolute;inset:-3px;border-radius:50%;border:2px solid transparent;opacity:0;pointer-events:none}",
  ".st-pmask[data-state=\"work\"] .st-pm-dot{background:var(--st-dot,#4caf50);box-shadow:0 0 6px #4caf50}",
  ".st-pmask[data-state=\"err\"] .st-pm-dot{background:var(--st-dot,#ef5350)}",
  ".st-pmask[data-state=\"waityou\"] .st-pm-dot{background:var(--st-dot,#ffb74d)}",
  ".st-pmask[data-state=\"waitsub\"] .st-pm-dot{background:var(--st-dot,#26a69a);box-shadow:0 0 6px #26a69a}",
  ".st-pmask[data-faded] .st-pm-dot{box-shadow:none}",
  ".st-pm-name{flex:1;min-width:0;font-size:13px;font-weight:600;color:var(--chat-text,var(--text,#e4e6ea));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".st-pm-time{flex:none;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 48%,transparent);font-variant-numeric:tabular-nums}",
  /* 中央热力区：大状态字 + 份额大数字 + 进度条 */
  /* P1 任务标题 + 摘要正文 */
  ".st-pm-ntitle{font-size:13px;font-weight:650;line-height:1.3;color:var(--chat-text,var(--text,#e4e6ea))}",
  ".st-pmask[data-state=\"err\"] .st-pm-ntitle{color:#ef9a9a}",
  ".st-pm-nbody{flex:0 1 auto;min-height:0;font-size:11px;line-height:1.55;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 72%,transparent);white-space:normal;word-break:break-word;overflow:hidden}",
  ".st-pmask[data-state=\"reply\"] .st-pm-nbody,.st-pmask[data-state=\"waityou\"] .st-pm-nbody{color:var(--chat-text,var(--text,#e4e6ea))}",
  ".st-pmask.st-tier0 .st-pm-nbody{flex:0 1 auto;min-height:0;overflow:hidden}",
  ".st-pmask.st-tier1 .st-pm-nbody{max-height:3.2em}",
  ".st-pmask.st-tier2 .st-pm-nbody{max-height:5.2em}",
  /* P1 时长元数据行 + 动作提示 */
  ".st-pm-nmeta{flex:none;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 48%,transparent);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".st-pm-naction{flex:none;font-size:10px;color:var(--accent,#4f8cff)}",
  ".st-pmask.st-tier0 .st-pm-naction{display:none}",
  ".st-pm-bar{position:relative;flex:none;height:4px;width:100%;border-radius:2px;background:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 18%,transparent);overflow:hidden}",
  /* 档位刻度覆盖层：每 16.667%（=5min/30min 窗口）一条 hairline，全程可见不受填充宽度影响（小M 12-08：保留档位方便观察进度） */
  ".st-pm-bar::after{content:\"\";position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(90deg,transparent 0,transparent calc(16.6667% - 1px),rgba(0,0,0,.38) calc(16.6667% - 1px),rgba(0,0,0,.38) 16.6667%)}",
  "/* REQ-20261209 窄档进度竖条：左缘 3px，fill 顶部向下收缩，纵向五线刻度；状态边条（::before）让位隐藏 */",
  ".st-pmask.st-tier0 .st-pm-bar,.st-pmask.st-richv .st-pm-bar{position:absolute;left:0;top:0;bottom:0;width:3px;height:auto;border-radius:0 2px 2px 0}",
  ".st-pmask.st-tier0 .st-pm-bar .st-pm-bar-fill,.st-pmask.st-richv .st-pm-bar .st-pm-bar-fill{width:100%;height:auto}",
  ".st-pmask.st-tier0 .st-pm-bar::after,.st-pmask.st-richv .st-pm-bar::after{background:repeating-linear-gradient(180deg,transparent 0,transparent calc(16.6667% - 1px),rgba(0,0,0,.38) calc(16.6667% - 1px),rgba(0,0,0,.38) 16.6667%)}",
  ".st-pmask.st-tier0::before,.st-pmask.st-richv::before{display:none}",
  ".st-pmask.st-h .st-pm-bar .st-pm-bar-fill{width:auto;height:100%}",
  ".st-pmask.st-tier0{padding-left:8px}.st-pmask.st-richv{padding-left:8px}",
  ".st-pm-bar-fill{height:100%;width:0%;border-radius:2px;background:var(--accent,#4f8cff);transition:width 400ms cubic-bezier(.22,.8,.3,1),height 400ms cubic-bezier(.22,.8,.3,1),background-color 400ms cubic-bezier(.22,.8,.3,1)}",
  "/* 方案 B 状态形态分叉动画（小M 17:59 拍板）：flow 运行流动条纹 / breath 等待呼吸 / blink 出错闪烁 */",
  ".st-pm-bar-fill.flow{background-image:repeating-linear-gradient(180deg,currentColor 0 6px,rgba(0,0,0,.35) 6px 12px);animation:stFlowStripes 900ms linear infinite}",
  "@keyframes stFlowStripes{0%{background-position:0 0}100%{background-position:0 -24px}}",
  ".st-pm-bar-fill.breath{animation:stBreathOp 2.2s ease-in-out infinite}",
  "@keyframes stBreathOp{0%,100%{opacity:1}50%{opacity:.35}}",
  ".st-pm-bar-fill.blink{animation:stErrBlink 1.1s ease-in-out infinite}",
  "@keyframes stErrBlink{0%,100%{opacity:1}50%{opacity:.45}}",
  "@media (prefers-reduced-motion: reduce){.st-pm-bar-fill.flow,.st-pm-bar-fill.breath,.st-pm-bar-fill.blink{animation:none}}",
  ".st-pm-bar-fill[data-level=\"low\"]{background:#4caf50}",
  ".st-pm-bar-fill[data-level=\"mid\"]{background:#ffb74d}",
  ".st-pm-bar-fill[data-level=\"high\"]{background:#ef5350}",
  ".st-pm-bar-fill[data-level=\"neutral\"]{background:#566070}",
  /* 徽章（保留语义徽章能力） */
  ".st-badge{font-size:10px;line-height:1.4;padding:2px 6px;border-radius:var(--radius-sm,4px);background:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 8%,transparent);color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 72%,transparent);white-space:nowrap;font-variant-numeric:tabular-nums}",
  ".st-badge.work{background:color-mix(in srgb,#4caf50 16%,transparent);color:color-mix(in srgb,#4caf50 80%,var(--chat-text,var(--text,#e4e6ea)))}",
  /* 身份 icon（方案 A：标题哈希色 + 字形 tile · session-icon-proposal v1.0）：蒙版唯一的「身份维度」锚点，
     tier0 名称归零时仍可指认（§1 根因链）。CSS 与渲染算法在 src/session-icon.ts。 */
  ICON_CSS,
  ".st-badge.err{background:color-mix(in srgb,#ef5350 16%,transparent);color:color-mix(in srgb,#ef5350 78%,var(--chat-text,var(--text,#e4e6ea)))}",
  /* ---- REQ-20261207 v2 蒙版空间自适应（rich 档：高≥320 且宽≥316）----
     指令区 + 输出区 flex 填满消除下部空白；idle 态无内容数据 → 垂直居中大状态排版；置底保证覆盖 tier 截断规则 */
  ".st-pm-user{flex:none;font-size:11px;line-height:1.5;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 66%,transparent);border-left:2px solid color-mix(in srgb,var(--accent,#4f8cff) 45%,transparent);padding:2px 0 2px 8px;white-space:normal;word-break:break-word;overflow:hidden}",
  ".st-pm-sep{flex:none;height:1px;background:color-mix(in srgb,var(--border) 55%,transparent);margin:2px 0}",
  ".st-pmask.st-rich{justify-content:center}",
  ".st-pmask.st-rich .st-pm-ntitle{font-size:15px}",
  ".st-pmask.st-rich .st-pm-nbody{flex:1 1 auto;max-height:none}",
  ".st-pmask.st-rich[data-state=\"idle\"] .st-pm-nmeta{font-size:11px;color:color-mix(in srgb,var(--chat-text,var(--text,#e4e6ea)) 60%,transparent)}",
  /* ---- REQ-20261207 v2.2 窄竖条 st-richv 排版优化（已验收 demo/richv-mask richvDeltaStyle 回写，DOM 零改动）----
     R1 head 2×2 grid：row1=dot+time 两端对齐 / row2=icon 14px+名字 12.5px/600 两行 clamp；hairline 分隔
     R2 正文 clamp3（≥500px xl 档放宽 5 行）R3 元数据底锚 R4 呼吸间距（head pb9/名→题10/题→正7/meta pt12）R5 hotkey/naction 维持隐藏 */
  ".st-pmask.st-richv{padding:12px 12px 10px}",
  ".st-pmask.st-richv .st-pm-head{display:grid;grid-template-columns:auto 1fr;column-gap:6px;row-gap:9px;align-items:start;padding:0 0 9px;border-bottom:1px solid color-mix(in srgb,var(--border) 60%,transparent)}",
  ".st-pmask.st-richv .st-pm-dot{grid-row:1;grid-column:1;margin-top:3px}",
  ".st-pmask.st-richv .st-pm-time{grid-row:1;grid-column:2;justify-self:end;font-size:10px}",
  ".st-pmask.st-richv .st-pm-ico{grid-row:2;grid-column:1;margin-top:1px}",
  ".st-pmask.st-richv .st-ico-glyph{height:14px;min-width:14px;font-size:9px;padding:0 3px}",
  ".st-pmask.st-richv .st-pm-name{grid-row:2;grid-column:2;font-size:12.5px;font-weight:600;line-height:1.35;white-space:normal;word-break:normal;overflow-wrap:break-word;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}",
  ".st-pmask.st-richv .st-pm-hotkey{display:none}",
  ".st-pmask.st-richv .st-pm-ntitle{margin-top:10px;font-size:13.5px;font-weight:650;line-height:1.3;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}",
  /* nbody 的 max-height:none 承接自 v2.1 旧段（demo delta 层未含因基线已带）：豁免 tier0 1.6em 截断，正文以 clamp3/xl clamp5 为准 */
  ".st-pmask.st-richv .st-pm-nbody{margin-top:6px;font-size:10.5px;line-height:1.5;flex:0 1 auto;min-height:0;overflow:hidden}",
  ".st-pmask.st-tier0 .st-pm-nbody{font-size:10.5px;line-height:1.5}",
  ".st-pmask.st-tier0 .st-step .sd,.st-pmask.st-richv .st-step .sd{display:none}",
  ".st-pmask.st-tier0 .st-step,.st-pmask.st-richv .st-step{margin-bottom:4px}",
  ".st-pmask.st-richv.st-richv-xl .st-pm-nbody{}/* clamp5 随 block 级 st-step 失效一并移除（flex 预算制接管）*/",
  ".st-pmask.st-richv .st-pm-nmeta{margin-top:auto;padding-top:12px;font-size:9.5px}",
  ".st-pmask.st-richv .st-pm-bar{margin-top:8px}",
  ".st-pmask.st-richv .st-pm-naction{display:none}",
  /* ---- 扁横条 st-h（高<110 且宽≥480）——单行横排，一行装下全部关键数据 ---- */
  ".st-pmask.st-h{flex-direction:row;align-items:center;gap:10px;padding:6px 12px;justify-content:flex-start}",
  ".st-pmask.st-h .st-pm-head{border-bottom:none;padding:0;min-height:0;flex:0 1 auto;min-width:0}",
  ".st-pmask.st-h .st-pm-ntitle{flex:0 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
  ".st-pmask.st-h .st-pm-nmeta{flex:0 0 auto}",
  ".st-pmask.st-h .st-pm-naction{flex:0 0 auto}",
  ".st-pmask.st-h .st-pm-nbody,.st-pmask.st-h .st-pm-user,.st-pmask.st-h .st-pm-sep{display:none!important}",
  /* ── REQ-20261209 蒙版风格切换（小M：A1/A2/A3 全保留，/ 命令+配置+平铺台切换器）──
     data-mask-style 属性挂 #st-mask-layer；glass=默认（无覆盖=现状毛玻璃中性）。 */
  "/* 风格 HUD：monospace+切角直角+neon 绿状态（饱和度收敛） */",
  "#st-mask-layer[data-mask-style=\"hud\"] .st-pmask{background:#0d0d0d;border:1px solid #1f3d1f;border-radius:0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}",
  "#st-mask-layer[data-mask-style=\"hud\"] .st-pm-dot{border-radius:0;background:#00e67a}",
  "#st-mask-layer[data-mask-style=\"hud\"] .st-pm-name{color:#c8ffc8;letter-spacing:.02em}",
  "#st-mask-layer[data-mask-style=\"hud\"] .st-pm-ntitle{color:#00e67a}",
  "#st-mask-layer[data-mask-style=\"hud\"] .st-pm-nbody{color:rgba(200,255,200,.62);font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9.5px}",
  "#st-mask-layer[data-mask-style=\"hud\"] .st-pm-nmeta{color:rgba(200,255,200,.45)}",
  "#st-mask-layer[data-mask-style=\"hud\"] .st-pm-bar{background:rgba(0,230,122,.14)}",
  "/* 风格 OLED：#000 真黑+高对比+无 glow（长挂监控友好） */",
  "#st-mask-layer[data-mask-style=\"oled\"] .st-pmask{background:#000;border:1px solid rgba(255,255,255,.08)}",
  "#st-mask-layer[data-mask-style=\"oled\"] .st-pm-dot{box-shadow:none}",
  "#st-mask-layer[data-mask-style=\"oled\"] .st-ico-num{background:#111;border:1px solid rgba(255,255,255,.22);color:#e0e0e0;border-radius:50%}",
  "#st-mask-layer[data-mask-style=\"oled\"] .st-pm-ntitle{color:#fff}",
  "#st-mask-layer[data-mask-style=\"oled\"] .st-pm-nbody{color:rgba(224,224,224,.66)}",
  "#st-mask-layer[data-mask-style=\"oled\"] .st-pm-nmeta{color:rgba(224,224,224,.55)}",
  "#st-mask-layer[data-mask-style=\"oled\"] .st-pm-bar{background:rgba(255,255,255,.1)}",
  "/* REQ-20261209 st-h 横条档恢复细底条（demo sh 同构） */",
  ".st-pmask.st-h .st-pm-bar{position:absolute;left:0;right:0;bottom:0;height:3px;flex:none}",
].join("\n");

type MaskedPane = { el: HTMLElement; mask: HTMLDivElement; sig: string; icoEl: HTMLElement; lastIconSig: string };

const maskRuntime: {
  styleEl: HTMLStyleElement | null;
  layer: HTMLDivElement | null;
  panes: Map<HTMLElement, MaskedPane>;
  hoverMask: HTMLDivElement | null;
  onMove: ((e: MouseEvent) => void) | null;
  onPtrDown: ((e: PointerEvent) => void) | null;
  list: ListBadgeRuntime | null;
} = { styleEl: null, layer: null, panes: new Map(), hoverMask: null, onMove: null, onPtrDown: null, list: null };

/* BUG2（2026-12-07 小M 报障）：宿主 handlePaneFocus 绑 cell pointerdown 且不过滤鼠标按键，
   右键穿透会把非激活窗格置为 active → 蒙版被摘 + 布局重调。非主键（右/中键）在 capture
   阶段拦截（宿主监听在 cell 自身，target 阶段拦不住）；仅 stopPropagation，
   contextmenu 独立派发，右键菜单原生行为保留。 */
export function suppressNonPrimaryPanePointer(e: PointerEvent): void {
  profSpan("pd:suppress", () => {
    if (e.button === 0) return;
    const t = e.target as Element | null;
    if (t?.closest?.(".chat-split-view__cell")) e.stopPropagation();
  });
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

/* ---- 窗格↔会话匹配（2026-12-07 P1 塌缩修复）----
   原实现：`t.includes(title) || title.includes(t)` 双向模糊取 first match。
   热键切换时 SolidJS 重渲染中间态里 agent-name 短暂显示 agent 名/空串（1-3 字），
   大量 session title includes 短串 → 多格同 tick 命中同一行 → 1,2,3,4,5,6 塌缩为 1,1,1,1,1,6。
   现拆为两层：
   ① matchSessionByTitle：纯匹配收紧（短 title 只允许精确；反向包含限 ≥6 字 session title）——
      精确路径行为零变化；spatialSlots/hotkey 等既有消费方自动受益（消费代码零改动）；
   ② assignSessions：per-pane 粘滞绑定 + 同 tick 去重（maskTick 主链路批量决策）。 */
function matchSessionByTitle(host: ControlUiHost, title: string): ControlUiSession | null {
  return matchRowsByTitle(host.sessions.rows ?? [], title);
}

/** 窗格粘滞绑定表（pane-match.ts PaneBind）：WeakMap 随 pane 元素生命周期，key 稳定跨 roster 重建 */
const paneBindings = new WeakMap<HTMLElement, PaneBind>();

/**
 * 批量分配（P1 塌缩修复主入口，maskTick 每 tick 调一次）：
 * - 精确匹配立即绑定/换绑（行为零变化）；
 * - 模糊命中需连续 2 tick 一致才换绑/转正；中间态（无候选）保持粘滞 → 不塌缩；
 * - 同 tick 已被精确占用的 session，其余窗格模糊跳过（同名/包含关系不再多格吸附同一行）。
 */
/** 宿主结构化绑定（REQ-20261207 v2.2）：窗格内 [data-chat-session-key] 携带精确 sessionKey。
 *  背景：2026.12.x 宿主 DOM 已无 agent-name/crumbs 类，标题提取全空 → 匹配全 null（蒙版退化 idle、快捷键无编号、新绑定无法建立）。 */
function paneSessionKeyOf(el: HTMLElement): string | null {
  const holder = el.querySelector<HTMLElement>("[data-chat-session-key]")
    ?? (el.hasAttribute("data-chat-session-key") ? el : null);
  return holder?.getAttribute("data-chat-session-key")?.trim() || null;
}

/** 精确 key 匹配优先（宿主结构化绑定），标题匹配兜底（旧宿主/降级场景）。 */
function matchPaneSession(host: ControlUiHost, el: HTMLElement): ControlUiSession | null {
  const key = paneSessionKeyOf(el);
  if (key) {
    const exact = (host.sessions.rows ?? []).find((r) => r.key === key);
    if (exact) return exact;
  }
  return matchSessionByTitle(host, paneSessionTitle(el));
}

export function assignSessions(host: ControlUiHost, panes: HTMLElement[]): PaneAssign[] {
  /* v2.2：宿主结构化 key 精确预绑定（streak=2 稳固态，绕过标题模糊流程；绑定后模糊流程对已精确格天然跳过）
     BUG3（2026-12-07 小M 报障）：去掉 rows 门槛——宿主一次只加载最近 100/336 个 session（hasMore），
     切换到窗口外 session 时 key 不在 rows → 预绑定被跳过 → 粘滞永久保留旧会话（蒙版显示旧数据）。
     结构化 key 是宿主权威事实：row 在 → 正常显示；row 不在 → stickyUsable=false → s=null（空闲态），
     绝不回显错误旧会话；rows 补齐后下一 tick 自动跟随。 */
  const rows = host.sessions.rows ?? [];
  /* BUG4（2026-12-11 小M 报障「蒙版数据和 session 不是同一个」）：宿主会把当前 active 会话
     同时渲染进多个窗格（现场 pane0 与 pane2 同为 e7a6b49c）。原实现对每个携 key 的 pane
     无条件预绑定 boundKey → 多格拿到同一 session → 蒙版/内容重复显示同一会话。
     修法：同 tick 内结构化 key 精确占位——同一 key 只让首个（数组/空间序）窗格预绑定，
     其余 pane 清空旧绑定走 assignByTitles 模糊分支（无候选 → s=null 空闲态，绝不回显重复会话）。
     与 pane-match.ts Phase A「同名多行只首个精确占用」同源口径。 */
  const claimedPrefixKeys = new Set<string>();
  panes.forEach((el) => {
    const key = paneSessionKeyOf(el);
    if (key) {
      if (claimedPrefixKeys.has(key)) {
        paneBindings.set(el, { boundKey: null, streak: 0, pendingKey: null });
      } else {
        claimedPrefixKeys.add(key);
        paneBindings.set(el, { boundKey: key, streak: 2, pendingKey: null });
      }
    }
  });
  const titles = panes.map(paneSessionTitle);
  const idx = new Map<number, PaneBind>();
  panes.forEach((el, i) => {
    const b = paneBindings.get(el);
    if (b) idx.set(i, b);
  });
  const out = assignByTitles(host.sessions.rows ?? [], titles, idx);
  panes.forEach((el, i) => paneBindings.set(el, idx.get(i) ?? { boundKey: null, streak: 0, pendingKey: null }));
  return out;
}

/** 读路径（调衡/聚焦/激活等单格消费）：宿主结构化 key 精确匹配优先，严格标题匹配次之，无命中回粘滞绑定（中间态保持既有判定）。
 *  BUG3（2026-12-07）：结构化 key 存在但 row 未加载（宿主 rows 窗口外）→ 直接 null，不回退粘滞旧 key/标题匹配。 */
export function resolvePaneSession(host: ControlUiHost, el: HTMLElement): ControlUiSession | null {
  const key = paneSessionKeyOf(el);
  if (key) {
    const exact = (host.sessions.rows ?? []).find((r) => r.key === key);
    if (exact) return exact;
    return null;
  }
  const strict = matchSessionByTitle(host, paneSessionTitle(el));
  if (strict) return strict;
  const bk = paneBindings.get(el)?.boundKey;
  if (bk != null) return (host.sessions.rows ?? []).find((r) => r.key === bk) ?? null;
  return null;
}


/* REQ-20261207-wait-fade：六态语义色表（与 MASK_CSS 同源，衰减注入用）；reply 无专属点色（默认灰）不注入 */
const ST_SIDE_HEX: Record<MaskView["key"], string> = { work: "#4caf50", reply: "#4f8cff", waityou: "#ffb74d", err: "#ef5350", waitsub: "#26a69a", askyou: "#ab47bc", idle: "#5c636e", fresh: "#5c636e" };
const ST_DOT_HEX: Partial<Record<MaskView["key"], string>> = { work: "#4caf50", err: "#ef5350", waityou: "#ffb74d", waitsub: "#26a69a", askyou: "#ab47bc" };

function renderMask(mp: MaskedPane, s: ControlUiSession | null, st: MaskView, paneTitle: string, hotkey: string): void {
  profSpan("renderMask", () => renderMaskInner(mp, s, st, paneTitle, hotkey));
}

function renderMaskInner(mp: MaskedPane, s: ControlUiSession | null, st: MaskView, paneTitle: string, hotkey: string): void {
  mp.mask.dataset.state = st.key;
  /* REQ-20261207-wait-fade：渐进式饱和衰减（1/3/5/7min 锚点，hue 保留）。inline 变量优先于 CSS 状态色；step 0 撤回变量回归原色；idle 灰本底低于地板由 fadeHexColor 恒定兜底 */
  const fadeStep = st.key === "idle" ? 0 : ageStepOf(st.durMin);
  if (fadeStep === 0) {
    mp.mask.style.removeProperty("--st-side");
    mp.mask.style.removeProperty("--st-dot");
    delete mp.mask.dataset.faded;
  } else {
    mp.mask.style.setProperty("--st-side", fadeHexColor(ST_SIDE_HEX[st.key], fadeStep));
    const dotHex = ST_DOT_HEX[st.key];
    if (dotHex) mp.mask.style.setProperty("--st-dot", fadeHexColor(dotHex, fadeStep));
    else mp.mask.style.removeProperty("--st-dot");
    mp.mask.dataset.faded = "1";
  }
  mp.mask.classList.toggle("st-tier0", st.tier === 0);
  mp.mask.classList.toggle("st-tier1", st.tier === 1);
  mp.mask.classList.toggle("st-tier2", st.tier === 2);
  /* REQ-20261207 v2 蒙版空间自适应：rich 档（高≥320 且宽≥316）——指令区+输出区 flex 填满，idle 态居中排版 */
  mp.mask.classList.toggle("st-rich", st.rich);
  const name = mp.mask.querySelector<HTMLElement>(".st-pm-name");
  if (name) name.textContent = s ? sessionTitle(s) : paneTitle;
  const time = mp.mask.querySelector<HTMLElement>(".st-pm-time");
  if (time) time.textContent = st.when || st.meta;
  const hk = mp.mask.querySelector<HTMLElement>(".st-pm-hotkey");
  if (hk) { hk.textContent = hotkey; hk.style.display = st.richV ? "none" : ""; }
  /* 指令区（rich 档）：lastMessagePreview（空则隐藏，不留空壳） */
  const userEl = mp.mask.querySelector<HTMLElement>(".st-pm-user");
  const sepEl = mp.mask.querySelector<HTMLElement>(".st-pm-sep");
  const showUser = st.rich && !!st.lastUser;
  if (userEl) {
    userEl.style.display = showUser ? "" : "none";
    if (showUser) { userEl.textContent = "你：" + st.lastUser; userEl.title = userEl.textContent; }
  }
  if (sepEl) sepEl.style.display = showUser ? "" : "none";
  /* P1 通知卡：标题 / 摘要正文 / 时长元数据 / 强度条 / 动作提示 */
  const ntitle = mp.mask.querySelector<HTMLElement>(".st-pm-ntitle");
  if (ntitle) ntitle.textContent = st.ntitle;
  /* V7 γ：steps 结构化清单 + prev 增量要点（状态驱动展开/折叠/隐藏）替代字墙正文（redesign-v7-mainline γ 区同构） */
  const nbody = mp.mask.querySelector<HTMLElement>(".st-pm-nbody");
  const srcText = s?.lastAssistantMessage?.text || st.body || "";
  const lifecycle = st.key === "fresh" || st.key === "idle";
  if (nbody) {
    if (!srcText || lifecycle) { nbody.style.display = "none"; nbody.replaceChildren(); }
    else {
      nbody.style.display = "";
      const rows = extractSteps(srcText);
      const covered = rows.map((r) => r.title + " " + r.detail).join(" ");
      const points = extractPrevPoints(srcText, { covered });
      const pv = prevViewOf(st.key, points);
      const frag = document.createDocumentFragment();
      for (const r of rows) {
        const row = document.createElement("div"); row.className = "st-step";
        const si = document.createElement("span"); si.className = "si"; si.textContent = r.mark; row.appendChild(si);
        const sa = document.createElement("div"); sa.className = "sa";
        const t = document.createElement("div"); t.textContent = r.title; sa.appendChild(t);
        if (r.detail) { const sd = document.createElement("div"); sd.className = "sd"; sd.textContent = r.detail; sa.appendChild(sd); }
        row.appendChild(sa); frag.appendChild(row);
      }
      if (pv.mode === "expanded") for (const p of pv.rows) {
        const pt = document.createElement("div"); pt.className = "st-point tone-" + p.tone;
        const tag = document.createElement("span"); tag.className = "pt"; tag.textContent = p.tag; pt.appendChild(tag);
        const px = document.createElement("span"); px.className = "px"; px.textContent = p.txt; pt.appendChild(px);
        frag.appendChild(pt);
      } else if (pv.mode === "collapsed") {
        const c = document.createElement("div"); c.className = "st-points-collapsed"; c.textContent = "增量要点 ×" + pv.rows.length; frag.appendChild(c);
      }
      nbody.replaceChildren(frag);
    }
  }
  const nmeta = mp.mask.querySelector<HTMLElement>(".st-pm-nmeta");
  if (nmeta) {
    /* V7 分组/仓库（降级：tier0 只显 repo，tier1/2 全显 group·repo）——SessionRow 现成字段（D3 结案） */
    /* D3 注：groups/worktree/repository 字段在新版 gateway schema 存在，本仓 pin 的 plugin-sdk 类型未含——
       结构化安全读 + 缺席优雅降级（不阻塞旧版 gateway） */
    /* REQ-20261209 16:31 二次勘查更正：SessionRow schema（sessions-row-BBbrJChe.d.ts）全字段在位——
       worktree{branch,repoRoot} / repository{branch} / groups[] / projectId / workspaceDir 均为可选字段；
       sessions_list 工具此前返回 compact 投影（rowMode 字段裁剪）误导「API 无字段」结论。
       nmeta 升级标签式属性行（demo 形态）：分组/仓库/分支/项目——字段缺席段优雅跳过 */
    const row = s as ControlUiSession & {
      group?: string; groups?: { groupId: string }[];
      worktree?: { branch?: string; repoRoot?: string };
      repository?: { branch?: string; url?: string };
      projectId?: string; workspaceDir?: string;
    };
    const repoName = row?.worktree?.repoRoot ? row.worktree.repoRoot.split("/").filter(Boolean).pop() : row?.workspaceDir ? row.workspaceDir.split("/").filter(Boolean).pop() : "";
    const branch = row?.worktree?.branch || row?.repository?.branch || "";
    const group = (row as { group?: string })?.group || (row?.groups?.length ? row.groups[row.groups.length - 1].groupId : (row as { swarmGroupId?: string })?.swarmGroupId || "");
    const proj = row?.projectId || "";
    const parts: string[] = [];
    if (group) parts.push("分组 " + group);
    if (repoName) parts.push("仓库 " + repoName);
    if (branch) parts.push("分支 " + branch);
    if (proj) parts.push("项目 " + proj);
    nmeta.textContent = st.durCapLabel + " " + fmtDur(st.durMin) + (parts.length ? " · " + parts.join(" · ") : "") + (st.unread ? " · 有未读消息" : "");
  }
  const barFill = mp.mask.querySelector<HTMLElement>(".st-pm-bar-fill");
  /* P1B：切换安静窗（1s）内跳过强度条样式写入——每 tick 触发 width/bg 400ms 过渡是切换期过渡泛滥源之一 */
  /* REQ-20261207-wait-fade 终版：耗尽式年龄条（统一 30min 窗口 + 紧急度三色 + CSS 档位刻度 ::after）。Math.max(4) 残宽移除（PM v2.2 归零语义），cap 后空条+轨道静默端态，永不卡死满宽 */
  /* REQ-20261209 小M：轨道条按状态语义显示——idle/fresh 无时长行动价值，隐藏（5 态显示：work/waityou/err/askyou/waitsub/reply） */
  const barEl = mp.mask.querySelector<HTMLElement>(".st-pm-bar");
  if (barEl) barEl.style.display = (st.key === "idle" || st.key === "fresh") ? "none" : "";
  if (barFill && Date.now() >= switchQuietUntil) {
    const barLvl = barLevelOf(st.durMin / BAR_WINDOW_MIN);
    /* REQ-20261209 小M：窄档（tier0/richv 竖窗）进度条移左缘竖条（demo sv v9.3j 同构）——fill 写 height；宽档保持横向 width */
    const verticalBar = !mp.mask.classList.contains("st-h") && (mp.mask.classList.contains("st-tier0") || mp.mask.classList.contains("st-richv"));
    /* REQ-20261209 小M 17:59 拍板方案 B（demo redesign-v9-bar-states 四案对照选定）：状态形态分叉——
       work/waitsub 流动条纹（运行中动态感，残宽≥12% 保流动可见）；waityou/askyou 呼吸透明度（召唤动作）；
       err 满条闪烁（强提示）；reply 蓝增长；idle/fresh 已由上方 barEl 分支隐藏。恒状态色（内联覆盖 data-level 映射） */
    const barRatio = Math.min(1, st.durMin / BAR_WINDOW_MIN);
    let fillPct = 0, fillColor = "#566070", fillCls = "";
    switch (st.key) {
      case "work": fillPct = Math.max(12, (1 - barRatio) * 100); fillColor = "#4caf50"; fillCls = "flow"; break;
      case "waitsub": fillPct = Math.max(12, (1 - barRatio) * 100); fillColor = "#26a69a"; fillCls = "flow"; break;
      case "waityou": fillPct = barRatio * 100; fillColor = "#ffb74d"; fillCls = "breath"; break;
      case "askyou": fillPct = barRatio * 100; fillColor = "#ab47bc"; fillCls = "breath"; break;
      case "err": fillPct = 100; fillColor = "#ef5350"; fillCls = "blink"; break;
      case "reply": fillPct = barRatio * 100; fillColor = "#4f8cff"; break;
    }
    if (verticalBar) barFill.style.height = fillPct + "%";
    else barFill.style.width = fillPct + "%";
    barFill.style.background = fillColor;
    barFill.className = "st-pm-bar-fill" + (fillCls ? " " + fillCls : "");
    barFill.dataset.level = barLvl;
  }
  const action = mp.mask.querySelector<HTMLElement>(".st-pm-naction");
  if (action) action.textContent = st.actionHint;
}

/* P1D 骨架模板：蒙版创建与几何跟随补挂共用同一 DOM 结构（renderMask/renderIcon 按 class 查询） */
const MASK_PANE_HTML =
  MASK_HEAD_HTML +
  '<div class="st-pm-user" style="display:none"></div>' +
  '<div class="st-pm-sep" style="display:none"></div>' +
  '<div class="st-pm-ntitle"></div>' +
  '<div class="st-pm-nbody"></div>' +
  '<div class="st-pm-nmeta"></div>' +
  '<div class="st-pm-bar"><div class="st-pm-bar-fill"></div></div>' +
  '<div class="st-pm-naction"></div>';

/* richv 超高条阈值（demo/richv-mask richvDeltaStyle 同源）：mask 高≥500px → st-richv-xl，正文 3→5 行（proposal R2 自适应档） */
const ST_RICHV_XL_H = 500;

/* askyou 防抖（REQ-20261208）：连续 ≥2 tick 命中才置 askyou；窗格移除时同步清理 */
const askRuntime = new Map<HTMLElement, number>();

/** 单窗格批量采集结果：几何 + 标题 + 激活态 + 精确匹配的 session key。
 *  第五刀（REQ-20261212）：一次遍历同时采全部读项，供 maskTick 与空间槽位共用，消除双批 gBCR。 */
export type PaneFrame = {
  el: HTMLElement;
  r: DOMRect;
  title: string;
  active: boolean;
  area: number;
  key: string | null;
};

/** 批量采集窗格几何/标题/激活态/key——每格恰好一次 gBCR + 一次 querySelector。
 *  修法唯一：maskTick 原本先 spatialSlots(host)（每格 gBCR）再 frame=panes.map（每格 gBCR），
 *  同样几何一 tick 读两遍。抽出本函数后两路共用一份 frame。 */
export function collectPaneFrames(host: ControlUiHost, panes: HTMLElement[]): PaneFrame[] {
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  return panes.map((el) => {
    const r = el.getBoundingClientRect();
    const s = matchPaneSession(host, el); // 即时精确匹配（与旧 spatialSlots 同源，保语义）
    return {
      el,
      r,
      title: paneSessionTitle(el),
      active: el.classList.contains("chat-split-view__cell--active"),
      area: Math.min(Math.max((r.width * r.height) / (vw * vh), 0.01), 0.95),
      key: s?.key ?? null,
    };
  });
}

function maskTick(host: ControlUiHost): void {
  profSpan("maskTick", () => maskTickInner(host));
}

function maskTickInner(host: ControlUiHost): void {
  const layer = maskRuntime.layer;
  if (!layer) return;
  refreshSubBusyShared(host); // REQ-20261210：双 tick 共享（400ms 节流窗，砍重复全量扫描）
  const seen = new Set<HTMLElement>();
  const panes = findChatPanes();
  /* P1 塌缩修复（2026-12-07）：每轮一次批量决策（粘滞绑定 + 同 tick 去重），
     中间态风暴期间粘滞保持 → 蒙版显示不塌缩；精确匹配路径行为零变化 */
  const assigned = assignSessions(host, panes);
  /* 第五刀：一次性批量采集（几何/标题/active/key），空间槽位与蒙版共用同一批——
     取消原 spatialSlots(host) 的第二批 gBCR（实测 3 窗格 14 次 → 3 次）。 */
  const frame = collectPaneFrames(host, panes);
  const slots = spatialSlotsFromFrames(frame); // REQ-20261207 空间编号，改从已采 frame 算，零额外 gBCR
  for (let pi = 0; pi < frame.length; pi++) {
    const { el, r, title, active: nativeActive, area } = frame[pi];
    seen.add(el);
    const { s } = assigned[pi];
    const quiet = Date.now() < switchQuietUntil; // P1G：切换安静窗——内容渲染推迟（几何由 P1D 逐帧跟随，文字陈旧 ≤1s 无感）
    // 活动窗格双保险：宿主原生 --active 修饰类优先，selectedKey 匹配兜底（nativeActive 已在批量读阶段采集）
    const active = nativeActive || (!!s && s.key === host.sessions.selectedKey);
    const paneWidth = r.width;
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
      mask.innerHTML = MASK_PANE_HTML;
      layer.append(mask);
      mp = { el, mask, sig: "", icoEl: mask.querySelector<HTMLElement>(".st-pm-ico")!, lastIconSig: "" };
      maskRuntime.panes.set(el, mp);
      // 建格渲染由本 tick 下方无条件调用承担（同一调用内，免双写）
    }
    /* askyou 检测（REQ-20261208）：DOM 信号 + 2-tick 防抖；信号消失即刻回落 */
    let askPending = false;
    if (s) {
      const hits = detectAskSignal(el) ? (askRuntime.get(el) ?? 0) + 1 : 0;
      askRuntime.set(el, hits);
      askPending = hits >= 2;
    } else {
      askRuntime.delete(el);
    }
    const st = maskStateOf(s, paneWidth, area, s ? subActiveCount.get(s.key) ?? 0 : 0, r.height, askPending);
    const lastMin = Math.round((s?.lastActivityAt ?? 0) / 60000);
    const sIdx = slots.findIndex((x) => x.el === el); // REQ-20261207：空间编号（列优先，左上=1）
    const hotkey = sIdx >= 0 && sIdx < 9 ? "Ctrl+Alt+" + (sIdx + 1) : "";
    const sig = st.key + "|" + st.label + "|" + (s?.unread === true ? "u" : "") + "|" + lastMin + "|" + st.preview.length + "|" + hotkey + "|" + Math.round(st.durMin) + "|" + st.level + "|" + Math.round(st.ratio * 100) + "|" + (st.rich ? "r" : "") + "|" + st.lastUser.length + "|" + (askPending ? "a" : "");
    if (!quiet && mp.sig !== sig) {
      mp.sig = sig;
      renderMask(mp, s, st, title, hotkey);
    }
    if (!quiet) renderIcon(mp, s, title, sIdx >= 0 ? String(sIdx + 1) : ""); // 双元素：序号=spatialSlots 空间位（与 Ctrl+Alt+N 同源同值）；hue:glyph:seq 签名幂等零多余写入（§5.6）
    const compact = r.height < 110;
    mp.mask.classList.toggle("st-compact", compact);
    mp.mask.classList.toggle("st-tier0", compact || st.tier === 0);
    /* REQ-20261207 v2.1 四象限形态：扁横条→单行横排（st-h）；窄竖条→纵排填满（st-richv，元数据底锚+热键隐藏） */
    const horizontal = compact && r.width >= 480;
    const richV = !compact && r.height >= 320 && r.width < 220;
    mp.mask.classList.toggle("st-h", horizontal);
    mp.mask.classList.toggle("st-richv", richV);
    mp.mask.classList.toggle("st-richv-xl", richV && r.height >= ST_RICHV_XL_H); // 超高条正文放宽 5 行（蒙版高度=窗格 rect 高，同源口径）
    mp.mask.style.left = r.left + "px";
    mp.mask.style.top = r.top + "px";
    mp.mask.style.width = r.width + "px";
    // 顶部信息条模式：高度由内容自适应（不盖满窗格），上限为窗格高——剩余区域露出窗格原内容，无空白蒙版
    mp.mask.style.height = r.height + "px";
  }
  for (const [el, mp] of [...maskRuntime.panes]) {
    if (!seen.has(el) || !el.isConnected) {
      mp.mask.remove();
      maskRuntime.panes.delete(el);
      askRuntime.delete(el); /* askyou 防抖计数同步清理 */
      paneBindings.delete(el); // P1：去 tick 清理已断开窗格的粘滞绑定（重连后重新走 provisional→转正）
    }
  }
  /* session 列表数字徽章（窗格↔列表双向对应）：序号=spatialSlots 同源同值（与 hotkey 角标一致），
     色相=sessionKey 恒色（与窗格徽章成对）；每 tick 现算推送，装饰器侧签名幂等零多余写入 */
  if (maskRuntime.list) {
    const byKey = new Map((host.sessions.rows ?? []).map((r) => [r.key, r] as const));
    const entries = slots.map((slot, i) => ({ key: slot.key, seq: i + 1, hue: identOf(byKey.get(slot.key) ?? null, "").hue }));
    maskRuntime.list.update(entries);
  }
  // balanceTick 已解耦至独立 balance-layer（蒙版关闭时调衡不再死链）
}

/* P1D（2026-12-07 切换流畅度）：动画期间蒙版几何逐帧跟随。
   maskTick 500ms 一跳 → 窗格 320ms 过渡期间蒙版几何陈旧后瞬移（小M 实测「不流畅」主视觉源）。
   只同步：存在性（active 摘除/骨架补挂）+ 几何 + 形态类；内容仍由 500ms tick 全量更新（骨架 sig="" 必触发下一 tick 渲染）。 */
export function maskGeometrySync(): void {
  profSpan("geoSync", () => maskGeometrySyncInner());
}

function maskGeometrySyncInner(): void {
  const layer = maskRuntime.layer;
  if (!layer) return;
  const panes = findChatPanes();
  const seen = new Set<HTMLElement>();
  const rects = panes.map((el) => ({ el, r: el.getBoundingClientRect(), active: el.classList.contains("chat-split-view__cell--active") }));
  for (const { el, r, active } of rects) {
    seen.add(el);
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
      mask.innerHTML = MASK_PANE_HTML;
      layer.append(mask);
      mp = { el, mask, sig: "", icoEl: mask.querySelector<HTMLElement>(".st-pm-ico")!, lastIconSig: "" };
      maskRuntime.panes.set(el, mp);
    }
    const compact = r.height < 110;
    const horizontal = compact && r.width >= 480;
    const richV = !compact && r.height >= 320 && r.width < 220;
    mp.mask.classList.toggle("st-compact", compact);
    mp.mask.classList.toggle("st-h", horizontal);
    mp.mask.classList.toggle("st-richv", richV);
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
}

/** 测试辅助：当前悬挂蒙版的窗格元素（与 maskRuntime.panes 同源） */
export function maskedPaneEls(): HTMLElement[] {
  return [...maskRuntime.panes.keys()];
}

/* ---- 格级自动调衡（零和 flex-grow，位置冻结）----
   格高=列内格评分零和分配；结构（列序/格序）永不改变；
   宿主 CSS min-width/min-height 兜底最小尺寸；
   （列级 flexGrow 写入已按事故恢复清单移除，保留格级——格高刚修好的版本）
   关闭方式：localStorage.setItem("session-tiler.balance.v1",'{"enabled":false}') 后刷新。 */
type BalancePrefs = { enabled: boolean };
const BAL_KEY = "session-tiler.balance.v1";
/* 旧 allocateBal（γ=0.45 均权幂分配）已退役（REQ-20261207 v2）：格级/列级均改用聚焦抢占 allocateMin。 */

function cellScoreOf(el: HTMLElement, host: ControlUiHost): number {
  const s = resolvePaneSession(host, el);
  const now = Date.now();
  return scoreCell({
    busy: !!s && isBusy(s),
    selected: !!s && s.key === host.sessions.selectedKey,
    pinned: !!s && state.pins.has(s.key),
    typingRecent: !!s && state.typingKey === s.key && now - state.typingAt < 120_000,
    recency: s ? recencyScore(s, now) : 0,
  });
}

/* ---- 聚焦抢占分配（REQ-20261207 v2，引擎同源 workspace-tiler-demo）----
   小M 2026-12-07 拍板：用户活动窗格最高优先——非聚焦格（含工作/未读）weight=0，
   只保各自最小蒙版数据档（minHOf）；聚焦格按 score^0.6 抢剩余全部高度。 */
function isFocusedCell(el: HTMLElement, host: ControlUiHost): boolean {
  const s = resolvePaneSession(host, el);
  return el.classList.contains("chat-split-view__cell--active") || (!!s && s.key === host.sessions.selectedKey);
}

/** 动态最小高度（px）：聚焦 300 / 有状态数据(工作|等待子任务|未读) 132（头部+标题+两行正文+元数据+条完整可见）/ 纯闲置 96。
    2026-12-07 11:11 小M 反馈：88/52 档压缩太极限，蒙版数据显示不全 → 抬高。
    REQ-20261207-waitsub：等待子任务（isBusy）按「有状态数据」档 132 处理，不压成闲置条。 */
function minHOf(el: HTMLElement, host: ControlUiHost): number {
  if (isFocusedCell(el, host)) return minHeightOf(true, false);
  const s = resolvePaneSession(host, el);
  return minHeightOf(false, !!s && (isBusy(s) || s.unread === true));
}

/** 格级调衡 tick（export 供集成测试：快捷键切换后目标面板跟随放大） */
export function balanceTick(host: ControlUiHost): void {
  profSpan("balanceTick", () => balanceTickInner(host));
}

function balanceTickInner(host: ControlUiHost): void {
  /* REQ-20261214 窗格自适应开关：关闭时不再写 --st-grow/--st-minh，并摘 st-balance-on 交还宿主原生 flex。
     与 BAL_KEY 隐藏开关同一退出路径（后者为调试用，前者为平铺台可见配置项）。 */
  if (!paneAutoTuneEnabled() || !loadJson<BalancePrefs>(BAL_KEY, { enabled: true }).enabled) {
    for (const v of document.querySelectorAll<HTMLElement>(".chat-split-view")) v.classList.remove("st-balance-on");
    return;
  }
  /* REQ-20261208-drag-resize 手动态门禁：拽拽期/手动态停写（摘 st-balance-on 禁过渡，D8 跟手）；
     聚焦/结构变化清 latch → 落入下方全量写入（320ms 过渡回归，spec 行为 4）；
     防误清：view/聚焦/窗格数三者全变才清（spec 绝对不能发生 #4） */
  const viewEl = document.querySelector<HTMLElement>(".chat-split-view");
  const gate = manualGate(dragManualState, {
    view: viewEl,
    focusKey: host.sessions.selectedKey,
    cells: viewEl ? viewEl.querySelectorAll(":scope > .chat-split-view__cell").length : 0,
  });
  const views = [...document.querySelectorAll<HTMLElement>(".chat-split-view")];
  if (gate.clearLatch) clearManualLatch(dragManualState);
  if (gate.suspend) {
    for (const v of views) v.classList.remove("st-balance-on");
    enforceManualFlex(); /* 手动态期间主动执行拖拽终态几何快照（顶回宿主旧 state 还原） */
    return;
  }
  stripManualFlex(); /* 清 latch：剥离快照 inline，自动调衡 var 机制重获主权 */
  for (const v of views) v.classList.add("st-balance-on");
  refreshSubBusyShared(host); // REQ-20261210：双 tick 共享
  const colEls = [...document.querySelectorAll<HTMLElement>(".chat-split-view__column")];
  if (!colEls.length) return;
  const vh = window.innerHeight || 720;
  for (const col of colEls) {
    // 聚焦抢占（REQ-20261207 v2）：非聚焦格（含工作/未读）只保最小蒙版档；聚焦格按 score^0.6 抢剩余；列结构冻结不动
    const cells = [...col.querySelectorAll<HTMLElement>(":scope > .chat-split-view__cell")];
    const cellScores = cells.map((c) => cellScoreOf(c, host));
    let cellMinsPx = cells.map((c) => minHOf(c, host));
    // 溢出保护：Σ最小档 > 92% 列高时按比例收缩（引擎 shrinkMins，下限 48px，2026-12-07 11:11 反馈）
    cellMinsPx = shrinkMins(cellMinsPx, vh);
    const cellImp = cells.map((c) => isFocusedCell(c, host));
    const shares = allocateMin(cellScores, cellMinsPx.map((p) => p / vh), cellImp);
    cells.forEach((cell, j) => {
      // CSS 变量注入（BUG2 根治）：宿主 SolidJS 重渲染只重写自己的内联 style，自定义属性不被管理
      const growNext = String(Math.max(1, Math.round(shares[j] * 1000)));
      cell.style.setProperty("--st-grow", growNext);
      cell.style.setProperty("--st-minh", cellMinsPx[j] + "px");
      /* 变化微呼吸：--st-grow 变化的窗格 outline 微亮；幅度 >8% 才呼吸（微变化不呼吸，减频防抖） */
      if (cell.dataset.stGrowLast !== growNext) {
        const delta = Math.abs(Number(growNext) - Number(cell.dataset.stGrowLast ?? 0)) / Math.max(Number(growNext), 1);
        cell.dataset.stGrowLast = growNext;
        if (delta > 0.08) markJustMoved(cell);
      }
    });
  }
}

/* ---- 窗格快捷键（REQ-20261206 → REQ-20261207）：Ctrl+Alt+1..9 按空间坐标聚焦窗格
   （小M 2026-12-07 拍板「按坐标顺序排序」：左上=1、右下=N，列优先；布局不变编号永不变） */
/** 空间槽位扫描：全部窗格按几何坐标列优先排序（编号=索引+1）；会话匹配失败的窗格不编号。 */
function spatialSlots(host: ControlUiHost): HotkeySlot[] {
  const items = [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")].flatMap((el) => {
    const s = matchPaneSession(host, el); // v2.2：结构化 key 精确匹配优先（宿主 DOM 无标题类，标题匹配仅兑底）
    if (!s) return [];
    const r = el.getBoundingClientRect();
    return [{ key: s.key, el, left: r.left, top: r.top }];
  });
  return spatialOrder(items);
}

/** 第五刀：从已批量采集的 PaneFrame 直接算空间槽位——零 gBCR、零重复 querySelector。
 *  语义与 spatialSlots(host) 完全一致（同一 matchPaneSession key + 同一 spatialOrder）；
 *  仅供 maskTick 热路径复用，hotkey 按键路径仍走原 spatialSlots(host)（低频、行为不变）。 */
export function spatialSlotsFromFrames(frames: readonly PaneFrame[]): HotkeySlot[] {
  const items = frames.flatMap((f) => (f.key ? [{ key: f.key, el: f.el, left: f.r.left, top: f.r.top }] : []));
  return spatialOrder(items);
}

function startHotkeyLayer(host: ControlUiHost): () => void {
  const deps: HotkeyDeps = {
    // 空间槽位现算：布局变化（split/close）自动跟随，布局不变编号不变
    getSlot: (n: number) => spatialSlots(host)[n - 1] ?? null,
    // 聚焦窗格实际实现：原生窗格激活——宿主 cell 以 SolidJS 委托事件监听 pointerdown/focusin
    // → onFocusPane(paneId)（切 activePaneId，会话留在自己窗格），蒙版/调衡 tick 自动跟随呈现。
    // 不可用 sessions.open：那是 navigate 语义，会把目标会话拉进当前激活窗格
    // （2026-12-07 小M 报「快捷键把目标 session 切进当前窗格」巨型 BUG 的根因）。
    activatePane: (el: HTMLElement) => {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    },
  };
  const onKeyDown = (ev: KeyboardEvent) => {
    try {
      handleHotkey(ev, deps);
    } catch {
      /* 快捷键链路异常不影响宿主 */
    }
  };
  document.addEventListener("keydown", onKeyDown, { capture: true });
  return () => document.removeEventListener("keydown", onKeyDown, { capture: true });
}

/** 布局动画 CSS 层（export 供测试：hidden 门控豁免接线） */
export function startLayoutAnimCss(): (() => void) | null {
  if (document.getElementById("st-layout-anim-css")) return null;
  const styleEl = document.createElement("style");
  styleEl.id = "st-layout-anim-css";
  styleEl.textContent = LAYOUT_ANIM_CSS;
  document.head.append(styleEl);
  /* 可见性感知：后台 tab 渲染冻结（rAF 停），过渡无法展示且切回前台积压跳变——hidden 时全局禁用，立即落位
     P1C（2026-12-07 切换卡顿专项）：加活跃豁免——窗口持有焦点（遮挡误判/临时遮挡）时保留过渡，
     仅「hidden 且失焦」才禁（focus/blur 同步重评；后台落位防重放语义不变） */
  const root = document.documentElement;
  const sync = () => root.classList.toggle("st-page-hidden", hiddenGateActive(document.hidden, document.hasFocus()));
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("focus", sync);
  window.addEventListener("blur", sync);
  sync();
  return () => {
    styleEl.remove();
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("focus", sync);
    window.removeEventListener("blur", sync);
    root.classList.remove("st-page-hidden");
  };
}

/* ---- 手动态拖拽终态快照（REQ-20261208-drag-resize 补充）：宿主 fork 缺陷（resize-end 持久化旧权重，
    53ad9a013 已修但 UI swap 未上线）会让快照重建按旧 state 还原拖拽结果——插件在手动态期间
    主动执行 resize-end 瞬间观测到的真实几何（各列/各格 computed flexGrow），顶回宿主还原；
    清 latch 时剥离快照 inline，交还 var 机制。宿主 UI swap 上线后本快照层自然闲置（无变化可顶） */
let manualFlexPairs: { el: HTMLElement; grow: string }[] = [];

/** resize-end 瞬间快照：全部列与格的 computed flexGrow（含宿主拖拽直写结果） */
function captureManualFlex(view: HTMLElement | null): void {
  manualFlexPairs = [];
  if (!view) return;
  const els = [
    ...view.querySelectorAll<HTMLElement>(".chat-split-view__column, :scope > .chat-split-view__cell"),
  ];
  els.forEach((el) => {
    const grow = getComputedStyle(el).flexGrow;
    if (grow && grow !== "0") manualFlexPairs.push({ el, grow });
  });
}

/** 手动态期间逐 tick 顶回快照（宿主快照重建按旧 state 写 inline 时立即覆盖） */
function enforceManualFlex(): void {
  manualFlexPairs = manualFlexPairs.filter((p) => p.el.isConnected);
  for (const p of manualFlexPairs) {
    if (p.el.style.flexGrow !== p.grow) p.el.style.flexGrow = p.grow;
  }
}

/** 清 latch：剥离快照 inline flex，交还自动调衡 var 机制 */
function stripManualFlex(): void {
  for (const p of manualFlexPairs) if (p.el.isConnected) p.el.style.removeProperty("flex-grow");
  manualFlexPairs = [];
}

/** P1C 门控判定（export 供测试）：hidden 且失焦才全局禁过渡；hidden+有焦点=遮挡误判/临时遮挡，保留动画 */
export function hiddenGateActive(hidden: boolean, hasFocus: boolean): boolean {
  return hidden && !hasFocus;
}

/* ---- 格级调衡独立层（REQ-20261207 修复：原寄生在 maskTick 末尾，蒙版关闭时 if(!layer) return 导致调衡整条死链）---- */
/* P1B（2026-12-07 切换卡顿专项）：切换安静窗——pointerdown 落点后 ~1s 内 maskTick 跳过强度条样式写入，
   削减切换窗口期的并发过渡与样式抖动（取证：单次切换 ~46 个 transition 事件并发） */
let switchQuietUntil = 0;

/** 格级调衡层（export 供测试）：500ms interval 兜底 + P1A 选择变化即时跟随 */
export function startBalanceLayer(host: ControlUiHost): () => void {
  const tick = () => {
    try {
      balanceTick(host);
    } catch {
      /* 宿主 DOM 变化窗口期静默，下一轮恢复 */
    }
  };
  /* P1A（2026-12-07 切换卡顿专项）：选择变化即时跟随——宿主 SolidJS 委托 pointerdown 更新 --active 类。
     P1F（同日 17:2x，小M 二次反馈「还是不流畅」）：固定 60ms 会撞进宿主重挂载冻结窗（实测 ~400ms），
     动画在冻结帧里播=又变瞬跳；改 requestIdleCallback(timeout 250)——主线程一喘气就写：
     空闲时 ~16ms 起步（跟手），繁忙时冻结一结束立即起步（320ms 动画完整可见）；无 rIC 环境回退 60ms。 */
  let follow: ReturnType<typeof setTimeout> | undefined;
  let followIdle = 0;
  const cancelFollow = () => {
    clearTimeout(follow);
    follow = undefined;
    const cic = (window as unknown as { cancelIdleCallback?: (h: number) => void }).cancelIdleCallback;
    if (followIdle && typeof cic === "function") cic(followIdle);
    followIdle = 0;
  };
  const onCellPointerRaw = (ev: Event) => {
    const t = ev.target;
    if (!(t instanceof Element) || !t.closest(".chat-split-view__cell")) return;
    if ((ev as PointerEvent).button > 0) return; // 与 BUG2 守卫同口径：仅左键激活语义
    if (!profCfg().disableQuiet) switchQuietUntil = Date.now() + 1000; // P1B：切换后 1s 安静窗（prof: disableQuiet 可关）
    cancelFollow();
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (typeof ric === "function") {
      followIdle = ric(() => {
        followIdle = 0;
        tick();
      }, { timeout: 250 });
    } else {
      follow = setTimeout(tick, 60); // 测试环境（无 rIC）/兜底
    }
  };
  const onCellPointer = (ev: Event) => profSpan("pd:balance", () => onCellPointerRaw(ev));
  document.addEventListener("pointerdown", onCellPointer, { capture: true });
  const unsubscribeTick = subscribeTick(tick, 1); // 优先级 1：maskTick(0) 读几何之后才写 --st-grow
  tick();
  /* REQ-20261208-drag-resize 手动态事件接线：divider 事件 bubbles+composed → document 捕获可达
     （调研二轮 §2.4 主通道）；resize-start 拽拽帧停写+摘 st-balance-on（D8 跟手），
     resize-end 进入手动态 latch（绑定当前聚焦，D3 退出条件由 balanceTick 门禁按帧判定） */
  const onResizeStart = (): void => {
    dragManualState.dragging = true;
    for (const v of document.querySelectorAll<HTMLElement>(".chat-split-view")) v.classList.remove("st-balance-on");
  };
  const onResizeEnd = (): void => {
    dragManualState.dragging = false;
    const view = document.querySelector<HTMLElement>(".chat-split-view");
    enterManualLatch(dragManualState, view, host.sessions.selectedKey, view ? view.querySelectorAll(":scope > .chat-split-view__cell").length : 0);
    captureManualFlex(view); /* 拖拽终态几何快照：宿主 fork 缺陷（resize-end 持久化旧权重）未上线前，由插件主动执行快照保拖拽结果 */
  };
  document.addEventListener("resize-start", onResizeStart, { capture: true });
  document.addEventListener("resize-end", onResizeEnd, { capture: true });
  return () => {
    unsubscribeTick();
    cancelFollow();
    document.removeEventListener("pointerdown", onCellPointer, { capture: true });
    document.removeEventListener("resize-start", onResizeStart, { capture: true });
    document.removeEventListener("resize-end", onResizeEnd, { capture: true });
  };
}

/** 蒙版层（export 供测试：P1D 几何跟随接线） */
export function startMaskLayer(host: ControlUiHost): () => void {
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
  applyMaskAnim(); // R2：建层即应用用户选择的 askyou 动效样式（data-st-anim）
  maskRuntime.list = startListBadgeLayer(document); // session 列表数字徽章（窗格↔列表双向对应）
  const tick = () => {
    try {
      maskTick(host);
    } catch {
      /* 宿主 DOM 变化窗口期静默，下一轮恢复 */
    }
  };
  const unsubscribeTick = subscribeTick(tick, 0); // 优先级 0：先读几何，balanceTick(1) 后写 --st-grow
  tick();
  /* P1D：切换动画期间蒙版几何逐帧跟随（rAF 环；隐藏 tab rAF 停 → 500ms tick 兜底不受影响） */
  /* REQ-20261210 卡顿第三刀·消除 700ms 无效白读：
     原实现在 pointerdown 就 kick(+700ms)，而 --st-grow 由 balanceTick 经
     rIC(timeout 250) 延迟写入（宿主重挂载冻结窗实测 ~400ms）——环前 250~400ms
     在"等 grow"，几何未变却每帧对 5 个 pane 读 rect + 写蒙版几何（纯白读）；过渡结束后
     又空跑到 700ms 截止。改：环只由 transitionrun（grow 真正开始变化）启动，窗口 =
     320ms 过渡 + 80ms 派发/rAF 对齐余量 = 400ms——前段等待期零白读，尾部最多多跑 80ms。
     active 蒙版摘除由 maskTick(500ms) 与环内 maskGeometrySync 共同兜底，不依赖 pointerdown 提前起环。 */
  const LAYOUT_TRANSITION_MS = 320; // 与 MASK_CSS 的 flex-grow/width 320ms 过渡同值
  const FOLLOW_WINDOW_MS = LAYOUT_TRANSITION_MS + 80; // transitionrun 派发 + rAF 对齐余量
  let followRaf = 0;
  let animClassOn = false; // st-anim class 当前态（只在翻转帧写 DOM）
  let followUntil = 0;
  const followLoop = () => {
    try {
      maskGeometrySync();
    } catch {
      /* 窗格结构变化窗口期静默，下一帧恢复 */
    }
    /* REQ-20261210 卡顿三刀之三：跟随环活跃期蒙版关 blur——backdrop-filter blur(16px) saturate(1.8)
       对整窗格面积每帧重采样是 GPU 巨兽（demo 无此项）；动画期实底渐变（背景已有 55%/48% 不透明度），
       环退场后恢复毛玻璃。（审计采纳：class 只在翻转帧写入，非每帧 toggle） */
    const layerNow = maskRuntime.layer;
    const animating = Date.now() < followUntil;
    if (animating !== animClassOn) {
      animClassOn = animating;
      layerNow?.classList.toggle("st-anim", animating);
    }
    if (animating) followRaf = requestAnimationFrame(followLoop);
    else {
      followRaf = 0;
      if (animClassOn) {
        animClassOn = false;
        layerNow?.classList.remove("st-anim");
      }
    }
  };
  const kickFollow = () => {
    followUntil = Date.now() + FOLLOW_WINDOW_MS;
    if (!followRaf) followRaf = requestAnimationFrame(followLoop);
  };
  /* REQ-20261210 卡顿第三刀：pointerdown 不再起持续环，改一次性 rAF 同步（与 wait-fade-v2 的
     采样包装融合：Raw 实现体 + profSpan FPS 采样外壳）。pointerdown 只在下一帧做一次
     maskGeometrySync（保留 active 蒙版即时摘/挂契约，m2 测试依赖）；真正需要逐帧跟随的
     320ms 过渡由 transitionrun 起 400ms 环。 */
  let oneShotRaf = 0;
  const onCellPointerFollowRaw = (ev: Event) => {
    const t = ev.target;
    if (!(t instanceof Element) || !t.closest(".chat-split-view__cell")) return;
    if ((ev as PointerEvent).button > 0) return; // 与 BUG2 守卫同口径：仅左键激活语义
    if (oneShotRaf) cancelAnimationFrame(oneShotRaf);
    oneShotRaf = requestAnimationFrame(() => {
      oneShotRaf = 0;
      try {
        maskGeometrySync();
      } catch {
        /* 宿主 DOM 变化窗口期静默，过渡环/500ms tick 会兜底 */
      }
    });
  };
  const onCellPointerFollow = (ev: Event) => profSpan("pd:mask", () => onCellPointerFollowRaw(ev));
  /* transitionrun 才是 320ms 过渡的真正起点（grow 已写入、几何开始变化）——
     环由它启动，窗口 400ms（320ms 过渡 + 80ms 派发/rAF 对齐余量），覆盖完整过渡且尾部不留白读。
     第二刀的“环活着不续命”守卫保留：同一批并发 transitionrun 只起一次环，防无限续命。 */
  const onLayoutTransitionRaw = (ev: Event) => {
    const te = ev as TransitionEvent;
    if (te.propertyName !== "flex-grow" && te.propertyName !== "width") return;
    const t = ev.target;
    if (!(t instanceof Element) || !t.closest(".chat-split-view__cell,.chat-split-view__column")) return;
    if (followRaf && Date.now() < followUntil) return; // 环活着（或窗口未到）不重启，防并发过渡反复续命
    kickFollow();
  };
  const onLayoutTransition = (ev: Event) => profSpan("trRun", () => onLayoutTransitionRaw(ev));
  document.addEventListener("pointerdown", onCellPointerFollow, { capture: true });
  document.addEventListener("transitionrun", onLayoutTransition, { capture: true });
  void balanceTick; // 调衡已解耦至独立层（balance-layer），此处不再重复驱动
  // hover 退霜：蒙版与窗格无 DOM 关系，用 elementFromPoint 反查（节流 80ms）
  let lastMove = 0;
  const onMove = (e: MouseEvent) => {
    const now = Date.now();
    if (now - lastMove < 80) return;
    if (now < switchQuietUntil) return; // P1G：安静窗跳过 elementFromPoint（强制 hit-test 与动画争帧）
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
  document.addEventListener("pointerdown", suppressNonPrimaryPanePointer, { capture: true });
  maskRuntime.onPtrDown = suppressNonPrimaryPanePointer;
  return () => {
    if (maskRuntime.onMove) document.removeEventListener("mousemove", maskRuntime.onMove);
    maskRuntime.onMove = null;
    if (maskRuntime.onPtrDown) document.removeEventListener("pointerdown", maskRuntime.onPtrDown, { capture: true });
    maskRuntime.onPtrDown = null;
    maskRuntime.hoverMask = null;
    unsubscribeTick();
    if (followRaf) cancelAnimationFrame(followRaf);
    followRaf = 0;
    if (oneShotRaf) cancelAnimationFrame(oneShotRaf);
    oneShotRaf = 0;
    document.removeEventListener("pointerdown", onCellPointerFollow, { capture: true });
    document.removeEventListener("transitionrun", onLayoutTransition, { capture: true });
    for (const [, mp] of maskRuntime.panes) mp.mask.remove();
    maskRuntime.panes.clear();
    maskRuntime.list?.dispose(); // 列表徽章：断开 observer + 摘除全部徽章 + 移除样式
    maskRuntime.list = null;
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
    loadProfCfg(); // prof: 页面加载期读取 A/B 开关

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

    // 优先级队列面板（侧栏保持 openclaw 原生会话列表；队列以面板形式随开随用，小M 2026-12-05 拍板）
    const disposeQueuePanel = safeRegister("queue-panel", () =>
      host.ui.registerPanel({
        id: "tiler-queue",
        label: "优先级队列",
        mount: (container, context) => {
          const hud = mountHud(context.host);
          container.append(hud.el);
          hud.refresh();
          const unsub = context.host.subscribe(() => hud.refresh());
          const timer = window.setInterval(hud.refresh, 2000);
          return {
            update() {},
            dispose: () => {
              unsub();
              window.clearInterval(timer);
              hud.dispose();
            },
          };
        },
      }),
    );

    // 版本标记（REQ-20261210 版本自提升机制）：验收版本唯一化——DOM/控制台一眼可查
    safeRegister("version-mark", () => {
      window.__ST_VERSION = VERSION;
      document.documentElement.dataset.stVersion = VERSION;
      console.info(`[session-tiler] v${VERSION}`);
      return () => {};
    }) ?? (() => {});

    // R5/R6：split 列宽管理器全局挂载（激活即生效，不依赖替换面路由——
    // dashboard 等路由替换面不挂载导致管理器缺席的实测教训；替换面内的局部挂载会自动让位）
    const disposeLayout = layerOff("disableWidth")
      ? (() => {})
      : (safeRegister("split-layout", () => {
          const mgr = mountSplitLayoutManager(document.body, host);
          return () => mgr.dispose();
        }) ?? (() => {}));

    // workspace 替换面：managed 简版（内置 split 原样，保留宿主布局；管理器由全局实例承担）
    const disposeWorkspace = safeRegister("workspace", () =>
      host.ui.registerReplacement({
        id: "tiler-workspace",
        surface: "workspace",
        label: "平铺工作区",
        mount: mountWorkspaceManaged,
      }),
    );

    // 非活动窗格蒙版（布局无关叠加层）
    const disposeMask = layerOff("disableMask") ? (() => {}) : (safeRegister("mask-layer", () => startMaskLayer(host)) ?? (() => {}));
    const disposeBalance = layerOff("disableBalance") ? (() => {}) : (safeRegister("balance-layer", () => startBalanceLayer(host)) ?? (() => {}));

    // 布局动画（REQ-20261207）：柔和 320ms flex-grow 过渡 + 变化微呼吸（outline 反馈）
    safeRegister("layout-anim", () => startLayoutAnimCss()) ?? (() => {});

    // 窗格快捷键（Ctrl+Alt+1..9 空间坐标聚焦，REQ-20261207）
    const disposeHotkey = safeRegister("hotkey-layer", () => startHotkeyLayer(host)) ?? (() => {});

    // 用户消息定位 tick：宿主 chat-position-rail 注入主题色 tick（REQ-20261207-user-msg-minimap，小M 18:12 拍板收敛版）
    if (!layerOff("disableUserRail")) safeRegister("user-rail", () => startUserRailLayer());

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

    // 启用替换面（workspace 列宽管理器）——session-list 替换面已废弃（1a234e3：侧栏回归原生+队列面板），
    // 不能再 select 未注册的 tiler-session-list（会把宿主原生会话列表替换成空 → 「无最近会话/无分组」报障根因）
    let selectorStopped = false;
    const enableReplacements = (attempt = 0): void => {
      if (selectorStopped) return;
      try {
        host.ui.selectReplacement?.("workspace", "tiler-workspace");
      } catch (err) {
        console.warn("[session-tiler] enable replacements failed:", err);
      }
      if (attempt < 2) setTimeout(() => enableReplacements(attempt + 1), 800 * (attempt + 1));
    };
    queueMicrotask(() => enableReplacements());

    return () => {
      selectorStopped = true;
      const all = [disposeLayout, disposeHotkey, disposeAction, disposeMask, disposeBalance, disposeWorkspace, disposeQueuePanel, disposePage, disposeNav];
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

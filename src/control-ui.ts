import {
  defineControlUiPlugin,
  type ControlUiHost,
  type ControlUiSession,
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

const DEFAULT_PREFS: Prefs = {
  auto: true,
  autoDock: true,
  keepFocusFront: true,
  layout: "balance",
};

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

function loadPins(): Set<string> {
  try {
    const raw = window.localStorage.getItem(PINS_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    return new Set(Array.isArray(list) ? list : []);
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
  prefs: loadJson(PREFS_KEY, DEFAULT_PREFS),
  pins: loadPins(),
  typingKey: null,
  typingAt: 0,
  lastAutoActionAt: 0,
  lastAutoTarget: null,
};

function isActive(s: ControlUiSession): boolean {
  return s.hasActiveRun === true || s.status === "running" || s.status === "queued";
}

function recencyScore(s: ControlUiSession, now: number): number {
  const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0;
  if (!t) return 0;
  const ageMin = (now - t) / 60_000;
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

function rankedSessions(host: ControlUiSessionListHost): ControlUiSession[] {
  const now = Date.now();
  const byKey = new Map<string, ControlUiSession>();
  for (const row of host.sessions.rows) byKey.set(row.key, row);
  for (const row of extraRows) {
    const existing = byKey.get(row.key);
    byKey.set(row.key, existing ? { ...existing, ...row } : row);
  }
  const selectedKey = host.sessions.selectedKey;
  return [...byKey.values()]
    .filter((s) => !s.archived && !s.isDock && s.kind !== "global" && s.kind !== "unknown")
    .sort((a, b) => score(b, selectedKey, now) - score(a, selectedKey, now));
}

/** host.sessions 的最小结构视图，便于观察者列表与主名册合并。 */
type ControlUiSessionListHost = Pick<ControlUiHost, "sessions" | "dock"> & {
  sessions: ControlUiHost["sessions"];
};

/** 平铺台独立观察查询拿到的会话行（与主名册合并）。 */
let extraRows: readonly ControlUiSession[] = [];

function relativeTime(s: ControlUiSession): string {
  const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp;
  if (!t) return "";
  const diff = Date.now() - t;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

/* ------------------------------------------------------------------ */
/* 布局动作（主位 / 副屏）                                              */
/* ------------------------------------------------------------------ */

function openMain(host: ControlUiHost, s: ControlUiSession): void {
  host.sessions.open({ sessionKey: s.key, agentId: s.agentId ?? host.agents.selectedId ?? undefined });
}

function openDock(host: ControlUiHost, s: ControlUiSession): void {
  if (!host.dock) return;
  host.dock.openSession({
    sessionKey: s.key,
    agentId: s.agentId ?? host.agents.selectedId ?? "",
    label: sessionTitle(s),
  });
}

/**
 * 自动布局引擎：让"工作中"的会话进副屏（dock），正在输入的会话保持主位。
 * 带节流与同目标冷却，避免事件风暴下反复跳动。
 */
function autoTick(host: ControlUiHost): void {
  const prefs = state.prefs;
  if (!prefs.auto) return;
  const now = Date.now();
  if (now - state.lastAutoActionAt < 4_000) return;

  const ranked = rankedSessions(host);
  const selectedKey = host.sessions.selectedKey;

  // 1) 正在输入的会话优先靠前（主位）
  if (prefs.keepFocusFront && state.typingKey && state.typingKey !== selectedKey) {
    const typing = ranked.find((s) => s.key === state.typingKey);
    if (typing && now - state.typingAt < 120_000) {
      openMain(host, typing);
      state.lastAutoActionAt = now;
      state.lastAutoTarget = typing.key;
      return;
    }
  }

  // 2) 工作中的会话自动进副屏（不占用主位、不覆盖已选会话）
  if (prefs.autoDock && host.dock) {
    const dockedKey = host.dock.openSessionKey;
    const working = ranked.filter(isActive);
    const dockedStillWorking = dockedKey ? working.some((s) => s.key === dockedKey) : false;
    if (!dockedStillWorking) {
      const next = working.find(
        (s) => s.key !== selectedKey && s.key !== dockedKey && !(state.lastAutoTarget === s.key && now - state.lastAutoActionAt < 30_000),
      );
      if (next) {
        openDock(host, next);
        state.lastAutoActionAt = now;
        state.lastAutoTarget = next.key;
      }
    }
  }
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
  const layoutOrder: LayoutMode[] = ["focus", "balance", "monitor"];
  const layoutLabel: Record<LayoutMode, string> = { focus: "布局：聚焦", balance: "布局：均衡", monitor: "布局：监控" };

  const syncTools = () => {
    autoBtn.textContent = state.prefs.auto ? "自动布局：开" : "自动布局：关";
    autoBtn.classList.toggle("on", state.prefs.auto);
    layoutBtn.textContent = layoutLabel[state.prefs.layout];
    root.dataset.layout = state.prefs.layout;
  };
  autoBtn.onclick = () => {
    state.prefs.auto = !state.prefs.auto;
    saveJson(PREFS_KEY, state.prefs);
    syncTools();
  };
  layoutBtn.onclick = () => {
    const i = layoutOrder.indexOf(state.prefs.layout);
    state.prefs.layout = layoutOrder[(i + 1) % layoutOrder.length]!;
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

  const render = () => {
    const ranked = rankedSessions(host).slice(0, 24);
    grid.textContent = "";
    if (!ranked.length) {
      empty.textContent = "没有可展示的会话";
      grid.append(empty);
      return;
    }
    ranked.forEach((s, i) => grid.append(buildCard(host, s, i)));
  };

  render();

  // 独立会话查询（带最后一条消息预览），与主名册合并后渲染
  const sub = host.sessions.observe(
    { includeLastMessage: true, includeDerivedTitles: true, limit: 60, archived: false },
    (snapshot) => {
      if (snapshot.result) extraRows = snapshot.result.sessions;
      render();
    },
  );

  const unsub = host.subscribe(() => render());
  return { dispose: () => {
    unsub();
    sub.dispose();
    root.remove();
  } };
}

/* ------------------------------------------------------------------ */
/* 工作区替换：包裹内置视图 + 悬浮优先级 HUD + 输入观测                 */
/* ------------------------------------------------------------------ */

function mountHud(host: ControlUiHost): { el: HTMLElement; refresh: () => void; dispose: () => void } {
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
    const ranked = rankedSessions(host).slice(0, 6);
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
      const front = document.createElement("button");
      front.className = "st-mini";
      front.textContent = "跟前";
      front.title = "把该会话提到主位";
      front.onclick = () => {
        openMain(host, s);
        state.typingKey = s.key;
        state.typingAt = Date.now();
      };
      li.onclick = () => openMain(host, s);
      li.append(dot, name, front);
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

function mountWorkspaceReplacement(
  container: HTMLElement,
  context: ControlUiViewContext,
): { update: (ctx: ControlUiViewContext) => void; dispose: () => void } {
  const host = context.host;

  const wrapper = document.createElement("div");
  wrapper.className = "st-workspace";
  const inner = document.createElement("div");
  inner.className = "st-workspace-inner";
  wrapper.append(inner);
  container.append(wrapper);

  // 内置工作区继续挂在 inner 里，聊天状态/会话归属保持不变
  const disposeDefault = context.mountDefault(inner);

  // 输入观测：focusin 命中输入控件即认为"该会话正在输入"
  const onFocusIn = (event: FocusEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const tag = target.tagName;
    const editable = tag === "TEXTAREA" || tag === "INPUT" || target.isContentEditable;
    if (!editable) return;
    state.typingKey = host.sessions.selectedKey;
    state.typingAt = Date.now();
    autoTick(host);
    hud.refresh();
  };
  container.addEventListener("focusin", onFocusIn, true);

  const hud = mountHud(host);
  wrapper.append(hud.el);

  let unsub: (() => void) | null = host.subscribe(() => {
    autoTick(host);
    hud.refresh();
  });

  const update = (ctx: ControlUiViewContext) => {
    autoTick(host);
    hud.refresh();
  };

  const dispose = () => {
    unsub?.();
    unsub = null;
    container.removeEventListener("focusin", onFocusIn, true);
    hud.dispose();
    disposeDefault();
    wrapper.remove();
  };

  // 挂载即先跑一轮自动布局
  queueMicrotask(() => autoTick(host));

  return { update, dispose };
}

/* ------------------------------------------------------------------ */
/* 插件入口                                                            */
/* ------------------------------------------------------------------ */

export default defineControlUiPlugin({
  id: "session-tiler",
  activate(host: ControlUiHost) {
    extraRows = [];

    // 侧边栏入口
    const disposeNav = host.ui.registerNavigation({
      id: "tiler",
      label: "平铺台",
      page: { id: "tiler" },
      icon: "activity",
    });

    const disposePage = host.ui.registerPage({
      id: "tiler",
      label: "平铺台",
      mount: mountTilerPage,
    });

    // 工作区替换：自动化 div 布局调整的主体
    const disposeReplacement = host.ui.registerReplacement({
      id: "tiler-workspace",
      surface: "workspace",
      label: "平铺工作区",
      mount: mountWorkspaceReplacement,
    });

    // 会话右键动作：直接进副屏
    const disposeAction = host.ui.registerAction({
      id: "dock-session",
      label: "在副屏打开",
      placement: "session",
      resolve: (ctx) => ({ disabled: !host.dock || !ctx.session }),
      run: async (ctx) => {
        if (ctx.session && host.dock) {
          host.dock.openSession({
            sessionKey: ctx.session.key,
            agentId: ctx.session.agentId ?? host.agents.selectedId ?? "",
            label: sessionTitle(ctx.session),
          });
        }
      },
    });

    return () => {
      disposeNav();
      disposePage();
      disposeReplacement();
      disposeAction();
    };
  },
});

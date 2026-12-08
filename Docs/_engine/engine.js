"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };

  // src/engine.ts
  var engine_exports = {};
  __export(engine_exports, {
    DUR_CAPS: () => DUR_CAPS,
    TITLE_POOLS: () => TITLE_POOLS,
    allocateMin: () => allocateMin,
    clipText: () => clipText,
    fmtDur: () => fmtDur,
    maskStateOf: () => maskStateOf,
    minHeightOf: () => minHeightOf,
    recencyScore: () => recencyScore,
    relativeTime: () => relativeTime,
    scoreCell: () => scoreCell,
    scoreSession: () => scoreSession,
    shrinkMins: () => shrinkMins
  });
  function recencyScore(s, now) {
    const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0;
    if (!Number.isFinite(t) || t <= 0) return 0;
    const ageMin = (now - t) / 6e4;
    if (ageMin < 0) return 0;
    if (ageMin < 5) return 20;
    if (ageMin < 30) return 12;
    if (ageMin < 120) return 6;
    return 0;
  }
  function scoreSession(s, ctx) {
    let v = 0;
    if (ctx.busy) v += 100;
    if (s.key === ctx.selectedKey) v += 80;
    if (ctx.typingKey === s.key && ctx.now - ctx.typingAt < 12e4) v += 40;
    if (ctx.pinned) v += 60;
    if (s.unread) v += 15;
    v += recencyScore(s, ctx.now);
    return v;
  }
  function scoreCell(ctx) {
    let v = 1;
    if (ctx.busy) v += 100;
    if (ctx.selected) v += 150;
    if (ctx.pinned) v += 60;
    if (ctx.typingRecent) v += 40;
    v += ctx.recency;
    return v;
  }
  function allocateMin(values, minRatios, importances) {
    const n = values.length;
    const mins = minRatios.map((r) => Math.min(Math.max(r, 0), 0.9));
    const used = mins.reduce((a, b) => a + b, 0);
    if (used >= 0.98) return mins.map((m) => m / used);
    const pool = 1 - used;
    const ws = values.map((v, i) => importances && !importances[i] ? 0 : Math.pow(Math.max(v, 1), 0.6));
    const wsum = ws.reduce((a, b) => a + b, 0);
    if (wsum <= 0) {
      const base = mins.map((m) => Math.max(m, 0));
      const bsum = base.reduce((a, b) => a + b, 0);
      if (bsum <= 0) return mins.map(() => 1 / n);
      return base.map((m) => m + pool * m / bsum);
    }
    return mins.map((m, i) => m + pool * ws[i] / wsum);
  }
  function minHeightOf(focused, hasStateData) {
    if (focused) return 300;
    if (hasStateData) return 132;
    return 96;
  }
  function shrinkMins(minsPx, vh, capRatio = 0.92, floorPx = 48) {
    const cap = vh * capRatio;
    const sumMin = minsPx.reduce((a, b) => a + b, 0);
    if (sumMin <= cap) return minsPx;
    const k = cap / sumMin;
    return minsPx.map((p) => Math.max(floorPx, Math.round(p * k)));
  }
  function relativeTime(s, now = Date.now()) {
    const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp;
    if (!t || !Number.isFinite(t)) return "";
    const diff = Math.max(0, now - t);
    if (diff < 6e4) return "刚刚";
    if (diff < 36e5) return `${Math.floor(diff / 6e4)} 分钟前`;
    if (diff < 864e5) return `${Math.floor(diff / 36e5)} 小时前`;
    return `${Math.floor(diff / 864e5)} 天前`;
  }
  function clipText(t, n) {
    return t.length > n ? t.slice(0, n) + "…" : t;
  }
  function fmtDur(m) {
    if (m < 1) return "刚刚";
    if (m < 60) return Math.round(m) + " 分";
    if (m < 1440) return Math.floor(m / 60) + " 时 " + Math.round(m % 60) + " 分";
    return Math.floor(m / 1440) + " 天 " + Math.floor(m % 1440 / 60) + " 时";
  }
  var runStartAt = /* @__PURE__ */ new Map();
  var DUR_CAPS = { WAIT: 30, RUN: 10, ERR: 60, IDLE: 480 };
  var TITLE_POOLS = {
    reply: ["已回复你的问题", "有新回复等你查看", "给你回了消息"],
    waityou: ["等你下一步指示", "等你发话", "停在你这里", "轮到你输入了"],
    fresh: ["新会话", "待你启动", "还没开工"],
    err: ["任务执行失败"],
    askyou: ["等你选择", "挂着问题等你答", "需要你拍板"],
    work: ["正在执行任务"],
    waitsub: ["子任务执行中"],
    idle: ["空闲会话"]
  };
  function pickTitle(key, s) {
    const pool = TITLE_POOLS[key];
    if (pool.length === 1) return pool[0];
    let h = 0;
    for (const ch of s?.key ?? "") h = h * 31 + ch.charCodeAt(0) >>> 0;
    return pool[h % pool.length];
  }
  function maskStateOf(s, paneWidth, area, subCount = 0, paneHeight = 0, askPending = false, opts = {}) {
    const tier = paneWidth < 220 ? 0 : paneWidth < 316 ? 1 : 2;
    const rich = paneHeight >= 320 && paneWidth >= 316;
    const richV = !rich && paneHeight >= 320 && paneWidth < 220;
    const now = opts.now ?? Date.now();
    const when = s ? relativeTime(s, now) : "";
    const activityMs = s ? s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0 : 0;
    const waitMin = activityMs > 0 ? Math.max((now - activityMs) / 6e4, 0) : 0;
    const base = { tier, area, when, rich, richV };
    if (!s) return { key: "idle", label: "空闲", badgeCls: "idle", meta: "空闲", lastUser: "", preview: "", unread: false, ntitle: pickTitle("idle", null), body: "", actionHint: "", durMin: 0, durCapLabel: "闲置", ratio: 0, level: "neutral", ...base };
    const working = s.hasActiveRun === true || s.status === "running" || s.status === "queued";
    const unread = s.unread === true;
    const lastUser = s.lastMessagePreview ? clipText(s.lastMessagePreview, rich ? 200 : tier === 0 ? 24 : tier === 1 ? 60 : 120) : "";
    const preview = s.lastAssistantMessage?.text ? clipText(s.lastAssistantMessage.text, rich ? 600 : tier === 0 ? 40 : tier === 1 ? 90 : 170) : "";
    if (s.status === "failed") {
      runStartAt.delete(s.key);
      const durMin2 = waitMin;
      return {
        key: "err",
        label: "出错 · 点击查看",
        badgeCls: "err",
        meta: "最近一次执行失败 " + when,
        lastUser,
        preview,
        unread,
        durMin: durMin2,
        durCapLabel: "已失败",
        ratio: Math.min(durMin2 / DUR_CAPS.ERR, 1),
        level: durMin2 < DUR_CAPS.ERR * 0.4 ? "low" : durMin2 < DUR_CAPS.ERR * 0.75 ? "mid" : "high",
        ntitle: pickTitle("err", s),
        body: s.lastMessagePreview ? clipText(s.lastMessagePreview, tier === 0 ? 40 : tier === 1 ? 90 : 170) : "任务执行失败",
        actionHint: "点击查看出错现场 →",
        ...base
      };
    }
    if (askPending) {
      const durMin2 = waitMin;
      return {
        key: "askyou",
        label: "等你选择",
        badgeCls: "askyou",
        meta: "等了 " + when,
        lastUser,
        preview,
        unread,
        durMin: durMin2,
        durCapLabel: "已等",
        ratio: Math.min(durMin2 / DUR_CAPS.WAIT, 1),
        level: durMin2 < DUR_CAPS.WAIT * 0.4 ? "low" : durMin2 < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
        ntitle: pickTitle("askyou", s),
        body: preview || "需要你选择",
        actionHint: "点击去选择 →",
        ...base
      };
    }
    if (working) {
      if (!runStartAt.has(s.key)) runStartAt.set(s.key, now);
      const durMin2 = Math.max((now - (runStartAt.get(s.key) ?? now)) / 6e4, 0);
      const body = s.activitySummary?.text ? clipText(s.activitySummary.text, tier === 0 ? 40 : tier === 1 ? 90 : 170) : preview || "正在执行…";
      return {
        key: "work",
        label: "工作中",
        badgeCls: "work",
        meta: "最近活跃 " + when,
        lastUser,
        preview,
        unread,
        durMin: durMin2,
        durCapLabel: "已跑",
        ratio: Math.min(durMin2 / DUR_CAPS.RUN, 1),
        level: durMin2 < DUR_CAPS.RUN * 0.4 ? "low" : durMin2 < DUR_CAPS.RUN * 0.75 ? "mid" : "high",
        ntitle: pickTitle("work", s),
        body,
        actionHint: "点击插队查看 →",
        ...base
      };
    }
    runStartAt.delete(s.key);
    if (subCount > 0) {
      const durMin2 = waitMin;
      return {
        key: "waitsub",
        label: "子任务执行中",
        badgeCls: "waitsub",
        meta: subCount + " 个子任务执行中 · " + when,
        lastUser,
        preview,
        unread,
        durMin: durMin2,
        durCapLabel: "已等",
        ratio: Math.min(durMin2 / DUR_CAPS.WAIT, 1),
        level: durMin2 < DUR_CAPS.WAIT * 0.4 ? "low" : durMin2 < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
        ntitle: pickTitle("waitsub", s),
        body: subCount + " 个子任务执行中" + (preview ? " · " + clipText(preview, tier === 0 ? 40 : tier === 1 ? 90 : 170) : ""),
        actionHint: "点击查看进度 →",
        ...base
      };
    }
    if (unread) {
      const durMin2 = waitMin;
      return {
        key: "reply",
        label: "有新回复",
        badgeCls: "reply",
        meta: when + " 到达，点击查看",
        lastUser,
        preview,
        unread,
        durMin: durMin2,
        durCapLabel: "已等",
        ratio: Math.min(durMin2 / DUR_CAPS.WAIT, 1),
        level: durMin2 < DUR_CAPS.WAIT * 0.4 ? "low" : durMin2 < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
        ntitle: pickTitle("reply", s),
        body: preview || "（无摘要）",
        actionHint: "点击查看回复 →",
        ...base
      };
    }
    if (preview) {
      const durMin2 = waitMin;
      return {
        key: "waityou",
        label: "等你输入",
        badgeCls: "waityou",
        meta: "等了 " + when,
        lastUser,
        preview,
        unread: false,
        durMin: durMin2,
        durCapLabel: "已等",
        ratio: Math.min(durMin2 / DUR_CAPS.WAIT, 1),
        level: durMin2 < DUR_CAPS.WAIT * 0.4 ? "low" : durMin2 < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
        ntitle: pickTitle("waityou", s),
        body: preview,
        actionHint: "",
        ...base
      };
    }
    if (!s.lastAssistantMessage && !s.lastMessagePreview) {
      const durMin2 = waitMin;
      return {
        key: "fresh",
        label: "新会话",
        badgeCls: "idle",
        meta: "刚创建 · 待开工",
        lastUser: "",
        preview: "",
        unread: false,
        durMin: durMin2,
        durCapLabel: "已创建",
        ratio: 0,
        level: "neutral",
        ntitle: pickTitle("fresh", s),
        body: "",
        actionHint: rich ? "发第一条消息启动 →" : "",
        ...base
      };
    }
    const durMin = waitMin;
    return {
      key: "idle",
      label: "空闲",
      badgeCls: "idle",
      meta: "空闲 " + when,
      lastUser: "",
      preview: "",
      unread: false,
      durMin,
      durCapLabel: "闲置",
      ratio: Math.min(durMin / DUR_CAPS.IDLE, 1),
      level: "neutral",
      ntitle: pickTitle("idle", s),
      body: "",
      actionHint: "",
      ...base
    };
  }

  // src/hotkey.ts
  var COLUMN_TOLERANCE_PX = 32;
  function spatialOrder(cells) {
    return [...cells].sort((a, b) => {
      if (Math.abs(a.left - b.left) < COLUMN_TOLERANCE_PX) return a.top - b.top;
      return a.left - b.left;
    });
  }

  // src/pane-match.ts
  function sessionTitle(s) {
    return s.displayName || s.label || s.derivedTitle || s.autoLabel || s.key;
  }

  // src/session-state.ts
  function isRowActive(r) {
    return r.hasActiveRun === true || r.status === "running" || r.status === "queued";
  }
  function activeDescendants(rows) {
    const byKey = /* @__PURE__ */ new Map();
    for (const r of rows ?? []) if (r && r.key && !byKey.has(r.key)) byKey.set(r.key, r);
    const childrenOf = /* @__PURE__ */ new Map();
    const addEdge = (parentKey, child) => {
      if (!child || !child.key || child.key === parentKey) return;
      if (child.forkedFromParent) return;
      const list = childrenOf.get(parentKey) ?? [];
      if (!list.some((c) => c.key === child.key)) list.push(child);
      childrenOf.set(parentKey, list);
    };
    for (const r of rows ?? []) {
      if (!r || !r.key) continue;
      if (r.parentSessionKey) addEdge(r.parentSessionKey, r);
      for (const ck of r.childSessions ?? []) {
        const c = byKey.get(ck);
        if (c) addEdge(r.key, c);
      }
    }
    const memo = /* @__PURE__ */ new Map();
    const done = /* @__PURE__ */ new Set();
    const visiting = /* @__PURE__ */ new Set();
    const countOf = (key) => {
      if (done.has(key)) return memo.get(key) ?? 0;
      if (visiting.has(key)) return 0;
      visiting.add(key);
      let n = 0;
      for (const c of childrenOf.get(key) ?? []) {
        if (isRowActive(c)) n += 1;
        n += countOf(c.key);
      }
      visiting.delete(key);
      done.add(key);
      if (n > 0) memo.set(key, n);
      return n;
    };
    for (const r of rows ?? []) if (r && r.key) countOf(r.key);
    for (const key of [...childrenOf.keys()]) countOf(key);
    return memo;
  }
  function isBusyRow(s, subActive) {
    return isRowActive(s) || (subActive.get(s.key) ?? 0) > 0;
  }

  // src/demo-engine.ts
  var STEngine = {
    ...engine_exports,
    /** 空间排序（列优先，同列容差 32px） */
    spatialOrder,
    COLUMN_TOLERANCE_PX,
    /** 会话标题派生（窗格匹配同源口径） */
    sessionTitle,
    /** 忙碌语义：自身运行中或派生子树活跃 */
    isBusyRow,
    isRowActive,
    activeDescendants
  };
  globalThis.STEngine = STEngine;
})();

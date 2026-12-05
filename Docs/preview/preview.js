(() => {
  // stubs/plugin-sdk/control-ui.mjs
  var defineControlUiPlugin = (plugin) => plugin;

  // ../../projects/session-tiler/src/control-ui.ts
  var PREFS_KEY = "session-tiler.prefs.v1";
  var PINS_KEY = "session-tiler.pins.v1";
  var LAYOUT_ORDER = ["focus", "balance", "monitor"];
  var DEFAULT_PREFS = {
    auto: true,
    autoDock: true,
    keepFocusFront: true,
    layout: "balance"
  };
  function sanitizePrefs(raw) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ...DEFAULT_PREFS };
    const r = raw;
    const bool = (v, d) => {
      if (typeof v === "boolean") return v;
      if (v === "true") return true;
      if (v === "false") return false;
      return d;
    };
    const layout = LAYOUT_ORDER.includes(r.layout) ? r.layout : DEFAULT_PREFS.layout;
    return {
      auto: bool(r.auto, DEFAULT_PREFS.auto),
      autoDock: bool(r.autoDock, DEFAULT_PREFS.autoDock),
      keepFocusFront: bool(r.keepFocusFront, DEFAULT_PREFS.keepFocusFront),
      layout
    };
  }
  function loadPrefs() {
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      if (!raw) return { ...DEFAULT_PREFS };
      return sanitizePrefs(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }
  function saveJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
    }
  }
  function loadPins() {
    try {
      const raw = window.localStorage.getItem(PINS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
    } catch {
      return /* @__PURE__ */ new Set();
    }
  }
  function savePins(pins) {
    saveJson(PINS_KEY, [...pins]);
  }
  var state = {
    prefs: loadPrefs(),
    pins: loadPins()
  };
  function isActive(s) {
    return s.hasActiveRun === true || s.status === "running" || s.status === "queued";
  }
  function recencyScore(s, now2) {
    const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0;
    if (!Number.isFinite(t) || t <= 0) return 0;
    const ageMin = (now2 - t) / 6e4;
    if (ageMin < 0) return 0;
    if (ageMin < 5) return 20;
    if (ageMin < 30) return 12;
    if (ageMin < 120) return 6;
    return 0;
  }
  function sessionTitle(s) {
    return s.displayName || s.label || s.derivedTitle || s.autoLabel || s.key;
  }
  function score(s, selectedKey, now2) {
    let v = 0;
    if (isActive(s)) v += 100;
    if (s.key === selectedKey) v += 80;
    if (state.pins.has(s.key)) v += 60;
    if (s.unread) v += 15;
    v += recencyScore(s, now2);
    return v;
  }
  function mergeExtraIntoRoster(rosterRow, extraRow) {
    const merged = { ...rosterRow };
    if (merged.lastMessagePreview === void 0 && extraRow.lastMessagePreview !== void 0) merged.lastMessagePreview = extraRow.lastMessagePreview;
    if (merged.lastAssistantMessage === void 0 && extraRow.lastAssistantMessage !== void 0) merged.lastAssistantMessage = extraRow.lastAssistantMessage;
    if (merged.derivedTitle === void 0 && extraRow.derivedTitle !== void 0) merged.derivedTitle = extraRow.derivedTitle;
    if (merged.autoLabel === void 0 && extraRow.autoLabel !== void 0) merged.autoLabel = extraRow.autoLabel;
    return merged;
  }
  function rankedSessions(host2, rowsOverride) {
    const now2 = Date.now();
    const rows2 = rowsOverride ?? host2.sessions.rows;
    const byKey = /* @__PURE__ */ new Map();
    for (const row of rows2) byKey.set(row.key, row);
    for (const row of extraRows) {
      const existing = byKey.get(row.key);
      byKey.set(row.key, existing ? mergeExtraIntoRoster(existing, row) : row);
    }
    for (const s of byKey.values()) {
      if (s.archived && state.pins.has(s.key)) {
        state.pins.delete(s.key);
        savePins(state.pins);
      }
    }
    const selectedKey = host2.sessions.selectedKey;
    return [...byKey.values()].filter((s) => !s.archived && !s.isDock && s.kind !== "global" && s.kind !== "unknown" && !s.subagentRole).sort((a, b) => score(b, selectedKey, now2) - score(a, selectedKey, now2));
  }
  var extraRows = [];
  function relativeTime(s) {
    const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp;
    if (!t || !Number.isFinite(t)) return "";
    const diff = Math.max(0, Date.now() - t);
    if (diff < 6e4) return "\u521A\u521A";
    if (diff < 36e5) return `${Math.floor(diff / 6e4)} \u5206\u949F\u524D`;
    if (diff < 864e5) return `${Math.floor(diff / 36e5)} \u5C0F\u65F6\u524D`;
    return `${Math.floor(diff / 864e5)} \u5929\u524D`;
  }
  function resolveAgentId(host2, s) {
    return s.agentId ?? host2.agents.selectedId ?? "";
  }
  function openMain(host2, s) {
    host2.sessions.open({ sessionKey: s.key, agentId: resolveAgentId(host2, s) });
  }
  function openDock(host2, s) {
    if (!host2.dock) return;
    host2.dock.openSession({
      sessionKey: s.key,
      agentId: resolveAgentId(host2, s),
      label: sessionTitle(s)
    });
  }
  function createRenderScheduler(render) {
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
      }
    };
  }
  function buildCard(host2, s, rank) {
    const card = document.createElement("article");
    card.className = `st-card rank${Math.min(rank, 5)}`;
    if (isActive(s)) card.classList.add("st-active");
    if (s.key === host2.sessions.selectedKey) card.classList.add("st-selected");
    if (state.pins.has(s.key)) card.classList.add("st-pinned");
    const head = document.createElement("div");
    head.className = "st-card-head";
    const dot = document.createElement("span");
    dot.className = "st-dot";
    dot.title = isActive(s) ? "\u8FD0\u884C\u4E2D" : "\u7A7A\u95F2";
    const title = document.createElement("span");
    title.className = "st-title";
    title.textContent = sessionTitle(s);
    title.title = sessionTitle(s);
    head.append(dot, title);
    const preview = document.createElement("p");
    preview.className = "st-preview";
    preview.textContent = s.lastMessagePreview || s.lastAssistantMessage?.text || "\uFF08\u6682\u65E0\u6D88\u606F\uFF09";
    const foot = document.createElement("div");
    foot.className = "st-card-foot";
    const time = document.createElement("span");
    time.className = "st-time";
    time.textContent = relativeTime(s);
    const btns = document.createElement("div");
    btns.className = "st-btns";
    const openBtn = document.createElement("button");
    openBtn.textContent = "\u4E3B\u4F4D";
    openBtn.title = "\u5728\u4E3B\u7A97\u53E3\u6253\u5F00\u8BE5\u4F1A\u8BDD";
    openBtn.onclick = (e) => {
      e.stopPropagation();
      openMain(host2, s);
    };
    const dockBtn = document.createElement("button");
    dockBtn.textContent = "\u526F\u5C4F";
    dockBtn.title = host2.dock ? "\u5728\u526F\u5C4F\uFF08dock\uFF09\u6253\u5F00\u8BE5\u4F1A\u8BDD" : "\u5F53\u524D\u8FDE\u63A5\u4E0D\u652F\u6301\u526F\u5C4F";
    dockBtn.disabled = !host2.dock;
    dockBtn.onclick = (e) => {
      e.stopPropagation();
      openDock(host2, s);
    };
    const pinBtn = document.createElement("button");
    pinBtn.textContent = state.pins.has(s.key) ? "\u5DF2\u9489" : "\u9489\u4F4F";
    pinBtn.title = "\u9489\u9009\u4F1A\u63D0\u9AD8\u8BE5\u4F1A\u8BDD\u7684\u5E03\u5C40\u4F18\u5148\u7EA7";
    pinBtn.onclick = (e) => {
      e.stopPropagation();
      if (state.pins.has(s.key)) state.pins.delete(s.key);
      else state.pins.add(s.key);
      savePins(state.pins);
      host2.ui.invalidate();
    };
    btns.append(openBtn, dockBtn, pinBtn);
    foot.append(time, btns);
    card.append(head, preview, foot);
    card.onclick = () => openMain(host2, s);
    return card;
  }
  function mountTilerPage(container2, context) {
    const host2 = context.host;
    const root = document.createElement("div");
    root.className = "st-page";
    const head = document.createElement("div");
    head.className = "st-page-head";
    const h1 = document.createElement("h1");
    h1.textContent = "\u5E73\u94FA\u53F0";
    const desc = document.createElement("p");
    desc.className = "st-desc";
    desc.textContent = "\u6309\u4F18\u5148\u7EA7\u81EA\u52A8\u4F38\u5C55\uFF1A\u5DE5\u4F5C\u4E2D > \u8F93\u5165\u4E2D > \u5DF2\u9489\u9009 > \u6700\u8FD1\u6D3B\u8DC3\u3002\u70B9\u51FB\u5361\u7247\u5207\u4E3B\u4F4D\uFF0C\u526F\u5C4F\u6309\u94AE\u653E\u5165 dock\u3002";
    const tools = document.createElement("div");
    tools.className = "st-tools";
    const autoBtn2 = document.createElement("button");
    autoBtn2.className = "st-toggle";
    const layoutBtn = document.createElement("button");
    const layoutOrder = ["focus", "balance", "monitor"];
    const layoutLabel = { focus: "\u5E03\u5C40\uFF1A\u805A\u7126", balance: "\u5E03\u5C40\uFF1A\u5747\u8861", monitor: "\u5E03\u5C40\uFF1A\u76D1\u63A7" };
    const syncTools = () => {
      autoBtn2.textContent = state.prefs.auto ? "\u81EA\u52A8\u5E03\u5C40\uFF1A\u5F00" : "\u81EA\u52A8\u5E03\u5C40\uFF1A\u5173";
      autoBtn2.classList.toggle("on", state.prefs.auto);
      autoBtn2.title = "\u81EA\u52A8\u5E03\u5C40\u4F5C\u7528\u4E8E\u300C\u5E73\u94FA\u5DE5\u4F5C\u533A\u300D\u8868\u9762\uFF08Plugins \u2192 Advanced \u2192 Customize UI \u53EF\u542F\u7528\uFF09";
      layoutBtn.textContent = layoutLabel[state.prefs.layout];
      root.dataset.layout = state.prefs.layout;
    };
    autoBtn2.onclick = () => {
      state.prefs.auto = !state.prefs.auto;
      saveJson(PREFS_KEY, state.prefs);
      syncTools();
    };
    layoutBtn.onclick = () => {
      const i = layoutOrder.indexOf(state.prefs.layout);
      state.prefs.layout = layoutOrder[(i + 1) % layoutOrder.length];
      saveJson(PREFS_KEY, state.prefs);
      syncTools();
    };
    tools.append(autoBtn2, layoutBtn);
    head.append(h1, desc, tools);
    const grid = document.createElement("div");
    grid.className = "st-mosaic";
    const empty = document.createElement("p");
    empty.className = "st-empty";
    empty.textContent = "\u52A0\u8F7D\u4F1A\u8BDD\u4E2D\u2026";
    grid.append(empty);
    root.append(head, grid);
    container2.append(root);
    syncTools();
    let slotOrder = [];
    const slotSeen = /* @__PURE__ */ new Set();
    const render = () => {
      const ranked = rankedSessions(host2);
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
        empty.textContent = "\u6CA1\u6709\u53EF\u5C55\u793A\u7684\u4F1A\u8BDD";
        grid.append(empty);
        return;
      }
      const rankOf = /* @__PURE__ */ new Map();
      visible.forEach((s, i) => rankOf.set(s.key, i));
      for (const key of slotOrder) {
        if (!visibleSet.has(key)) continue;
        const s = visible.find((x) => x.key === key);
        if (s) grid.append(buildCard(host2, s, rankOf.get(key) ?? 24));
      }
    };
    render();
    const scheduleRender = createRenderScheduler(render);
    const sub = host2.sessions.observe(
      { includeLastMessage: true, includeDerivedTitles: true, limit: 60, archived: false },
      (snapshot) => {
        if (snapshot.result) extraRows = snapshot.result.sessions;
        scheduleRender.schedule();
      }
    );
    const unsub = host2.subscribe(() => scheduleRender.schedule());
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
  function mountHud(host2, getSessions) {
    const el = document.createElement("aside");
    el.className = "st-hud";
    const head = document.createElement("div");
    head.className = "st-hud-head";
    const label = document.createElement("span");
    label.textContent = "\u4F18\u5148\u7EA7\u961F\u5217";
    const autoBtn2 = document.createElement("button");
    autoBtn2.className = "st-mini";
    const syncAuto = () => {
      autoBtn2.textContent = state.prefs.auto ? "\u81EA\u52A8:\u5F00" : "\u81EA\u52A8:\u5173";
      autoBtn2.classList.toggle("on", state.prefs.auto);
      autoBtn2.title = "\u81EA\u52A8\u5E03\u5C40\u4F5C\u7528\u4E8E\u300C\u5E73\u94FA\u5DE5\u4F5C\u533A\u300D\u8868\u9762";
    };
    autoBtn2.onclick = () => {
      state.prefs.auto = !state.prefs.auto;
      saveJson(PREFS_KEY, state.prefs);
      syncAuto();
    };
    head.append(label, autoBtn2);
    const list = document.createElement("ol");
    list.className = "st-hud-list";
    el.append(head, list);
    syncAuto();
    const refresh = () => {
      const ranked = rankedSessions(host2, getSessions?.()).slice(0, 6);
      list.textContent = "";
      const dockKey = host2.dock?.openSessionKey ?? null;
      ranked.forEach((s, i) => {
        const li = document.createElement("li");
        li.className = "st-hud-item";
        if (isActive(s)) li.classList.add("st-active");
        if (s.key === host2.sessions.selectedKey) li.classList.add("st-selected");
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
        shareEl.title = "\u96F6\u548C\u5E73\u94FA\u9762\u79EF\u4EFD\u989D";
        const front = document.createElement("button");
        front.className = "st-mini";
        front.textContent = "\u8DDF\u524D";
        front.title = "\u628A\u8BE5\u4F1A\u8BDD\u63D0\u5230\u4E3B\u4F4D";
        front.onclick = (e) => {
          e.stopPropagation();
          openMain(host2, s);
        };
        li.onclick = () => openMain(host2, s);
        li.append(dot, name, shareEl, front);
        list.append(li);
      });
      if (!ranked.length) {
        const li = document.createElement("li");
        li.className = "st-hud-item";
        li.textContent = "\uFF08\u65E0\u4F1A\u8BDD\uFF09";
        list.append(li);
      }
    };
    refresh();
    return { el, refresh, dispose: () => el.remove() };
  }
  var wallFocusKey = null;
  var wallShares = /* @__PURE__ */ new Map();
  function mountSessionWall(host2, getSessions, opts) {
    const el = document.createElement("div");
    el.className = "st-wall";
    const bar = document.createElement("div");
    bar.className = "st-wall-bar";
    const sumEl = document.createElement("span");
    sumEl.className = "st-wall-sum";
    sumEl.textContent = "\u03A3 \u4EFD\u989D = 100%";
    const modeSel = document.createElement("select");
    modeSel.className = "st-mini";
    modeSel.title = "\u5E73\u94FA\u6A21\u5F0F";
    modeSel.innerHTML = `<option value="single">\u5355\u884C\u5E73\u94FA\uFF08\u6309\u6743\u91CD\u5168\u5C55\u5F00\uFF09</option><option value="dual">\u53CC\u884C\u5E73\u94FA\uFF08\u4E0A\u6392=\u9AD8\u6743\u91CD\uFF09</option>`;
    let mode = "single";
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
    const paneMap = /* @__PURE__ */ new Map();
    const slotOrder = [];
    const slotSeen = /* @__PURE__ */ new Set();
    let queued = false;
    const containsActive = (el0) => {
      try {
        return !!(document.activeElement && el0.contains(document.activeElement));
      } catch {
        return false;
      }
    };
    const ensurePane = (s) => {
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
      previewEl.textContent = "\uFF08\u6682\u65E0\u6D88\u606F\uFF09";
      const foot = document.createElement("div");
      foot.className = "st-pane-foot";
      const timeEl = document.createElement("span");
      timeEl.className = "st-time";
      const openBtn = document.createElement("button");
      openBtn.className = "st-pane-open";
      openBtn.textContent = "\u805A\u7126";
      openBtn.title = "\u805A\u7126\u8BE5\u4F1A\u8BDD\u5E76\u6253\u5F00\u771F\u5B9E\u804A\u5929";
      const dockBtn = document.createElement("button");
      dockBtn.className = "st-pane-dock";
      dockBtn.textContent = "\u526F\u5C4F";
      dockBtn.title = opts.dockAvailable ? "\u5728\u526F\u5C4F\u6253\u5F00\u8BE5\u4F1A\u8BDD" : "\u5F53\u524D\u8FDE\u63A5\u4E0D\u652F\u6301\u526F\u5C4F";
      if (!opts.dockAvailable) dockBtn.disabled = true;
      foot.append(timeEl, openBtn, dockBtn);
      pane.append(head, previewEl, foot);
      pane.addEventListener("mousedown", (e) => {
        if (e.target?.tagName === "BUTTON") return;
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
      const rec2 = { pane, badgesEl, previewEl, timeEl, lastGrow: -1, lastBadgeSig: "", lastPreview: "" };
      paneMap.set(s.key, rec2);
      return rec2;
    };
    const relayout = () => {
      const ranked = rankedSessions(host2, getSessions());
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
      const list = slotOrder.filter((k) => visibleSet.has(k)).map((k) => visible.find((s) => s.key === k)).filter((s) => !!s);
      const now2 = Date.now();
      const selectedKey = host2.sessions.selectedKey;
      const scores = list.map((s) => Math.max(score(s, selectedKey, now2), 1));
      const sum = scores.reduce((a, b) => a + b, 0);
      let shares = scores.map((v) => Math.max(v / sum, 0.08));
      const sum2 = shares.reduce((a, b) => a + b, 0);
      shares = shares.map((v) => v / sum2);
      wallShares = /* @__PURE__ */ new Map();
      list.forEach((s, i) => wallShares.set(s.key, shares[i] ?? 0));
      const groups = mode === "dual" ? [
        [rowA, list.slice(0, 6), shares.slice(0, 6)],
        [rowB, list.slice(6, 12), shares.slice(6, 12)]
      ] : [[rowA, list, shares]];
      rowB.classList.toggle("hidden", mode !== "dual");
      groups.forEach(([containerEl, group]) => group.forEach((s) => ensurePane(s)));
      let anyDeferred = false;
      groups.forEach(([containerEl, group, groupShares]) => {
        group.forEach((s, i) => {
          const p = ensurePane(s);
          const share = groupShares[i] ?? 0;
          const nextPane = group[i + 1] ? paneMap.get(group[i + 1].key)?.pane ?? null : null;
          const needMove = p.pane.parentNode !== containerEl || p.pane.nextElementSibling !== (nextPane && nextPane.parentNode === containerEl ? nextPane : null);
          if (needMove) {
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
              b.textContent = "\u805A\u7126";
              p.badgesEl.append(b);
            }
            if (isActive(s)) {
              const b = document.createElement("span");
              b.className = "st-pane-badge work";
              b.textContent = "\u5DE5\u4F5C\u4E2D";
              p.badgesEl.append(b);
            }
            const pc = document.createElement("span");
            pc.className = slim ? "st-pane-badge muted" : "st-pane-badge st-pane-share";
            pc.textContent = `${Math.round(share * 100)}%`;
            p.badgesEl.append(pc);
          }
          const previewText = s.lastMessagePreview || s.lastAssistantMessage?.text || "";
          if (p.lastPreview !== previewText) {
            p.previewEl.textContent = previewText || "\uFF08\u6682\u65E0\u6D88\u606F\uFF09";
            p.lastPreview = previewText;
          }
          p.timeEl.textContent = relativeTime(s);
        });
      });
      const keepKeys = new Set(list.map((s) => s.key));
      for (const [key, rec2] of paneMap) {
        if (!keepKeys.has(key) && rec2.pane.parentNode) rec2.pane.remove();
      }
      if (anyDeferred) setTimeout(() => schedule(), 600);
      sumEl.textContent = `\u03A3 \u4EFD\u989D = ${Math.round(list.reduce((t, s0) => t + (wallShares.get(s0.key) ?? 0), 0) * 100)}%`;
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
  function mountSessionListWall(container2, context) {
    const host2 = context.host;
    let ctx = context;
    let disposed = false;
    const getSessions = () => ctx.props?.sessions ?? [];
    const hud = mountHud(host2, getSessions);
    const wall = mountSessionWall(host2, getSessions, {
      dockAvailable: !!host2.dock,
      onOpenSession: (s) => {
        host2.sessions.open({ sessionKey: s.key, agentId: resolveAgentId(host2, s) });
      },
      onDockSession: (s) => {
        if (host2.dock) {
          host2.dock.openSession({
            sessionKey: s.key,
            agentId: resolveAgentId(host2, s),
            label: sessionTitle(s)
          });
        }
      }
    });
    const refresh = () => {
      if (disposed) return;
      wall.schedule();
      hud.refresh();
    };
    const unsub = host2.subscribe(refresh);
    container2.append(wall.el, hud.el);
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
      }
    };
  }
  var control_ui_default = defineControlUiPlugin({
    id: "session-tiler",
    activate(host2) {
      extraRows = [];
      wallShares = /* @__PURE__ */ new Map();
      wallFocusKey = null;
      const safeRegister = (label, fn) => {
        try {
          return fn();
        } catch (err) {
          console.warn(`[session-tiler] register ${label} failed:`, err);
          return null;
        }
      };
      const disposeNav = safeRegister("navigation", () => host2.ui.registerNavigation({
        id: "tiler",
        label: "\u5E73\u94FA\u53F0",
        page: { id: "tiler" },
        icon: "activity"
      }));
      const disposePage = safeRegister("page", () => host2.ui.registerPage({
        id: "tiler",
        label: "\u5E73\u94FA\u53F0",
        mount: mountTilerPage
      }));
      const disposeReplacement = safeRegister("session-list", () => host2.ui.registerReplacement({
        id: "tiler-session-list",
        surface: "session-list",
        label: "\u5E73\u94FA\u4F1A\u8BDD\u5899",
        mount: mountSessionListWall
      }));
      const disposeAction = safeRegister("action", () => host2.ui.registerAction({
        id: "dock-session",
        label: "\u5728\u526F\u5C4F\u6253\u5F00",
        placement: "session",
        resolve: (ctx) => ({ disabled: !host2.dock || !ctx.session }),
        run: async (ctx) => {
          if (ctx.session && host2.dock) {
            host2.dock.openSession({
              sessionKey: ctx.session.key,
              agentId: resolveAgentId(host2, ctx.session),
              label: sessionTitle(ctx.session)
            });
          }
        }
      }));
      return () => {
        const all = [disposeAction, disposeReplacement, disposePage, disposeNav];
        for (let i = all.length - 1; i >= 0; i--) {
          try {
            all[i]?.();
          } catch (err) {
            console.warn("[session-tiler] dispose step failed:", err);
          }
        }
      };
    }
  });

  // preview/preview-entry.ts
  var now = Date.now();
  var MIN = 6e4;
  var seq = 0;
  var mkSession = (key, label, opts = {}) => ({
    key,
    kind: "direct",
    label,
    status: "done",
    unread: false,
    archived: false,
    isDock: false,
    hasActiveRun: !!opts.running,
    lastActivityAt: now - (opts.min ?? 60) * MIN,
    lastMessagePreview: opts.preview ?? "\u4F1A\u8BDD\u5C31\u7EEA\uFF0C\u7B49\u5F85\u6307\u4EE4\u2026"
  });
  var rows = [
    mkSession("s0", "Dnrsp CAS \u5D29\u6E83\u5206\u6790", { running: true, min: 0, preview: "\u6B63\u5728\u8BFB\u53D6\u8C03\u7528\u6808\u5E27\u2026\u5B9A\u4F4D\u5230 DemandPermission \u89E6\u53D1\u70B9" }),
    mkSession("s1", "QBuild \u6784\u5EFA\u6392\u969C", { min: 12, preview: "\u5BF9\u7167 v145 \u5DE5\u5177\u96C6\u91CD\u8BD5\u7F16\u8BD1\u901A\u8FC7" }),
    mkSession("s2", "geelib 456982 \u767D\u540D\u5355", { min: 25, preview: "\u626B\u63CF SnortLogInWhitelist \u653E\u884C\u5206\u652F" }),
    mkSession("s3", "NetAction IP \u6BB5\u6539\u9020", { min: 90, preview: "\u5DF2\u751F\u6210\u53D8\u66F4\u6E05\u5355\u8349\u7A3F" }),
    mkSession("s4", "PhpProbe CVE \u68C0\u6D4B", { min: 200, preview: "\u6837\u672C\u6C60\u6784\u5EFA\u4E2D" }),
    mkSession("s5", "wiki_ming \u65E5\u62A5", { min: 400, preview: "\u6628\u65E5\u53D8\u66F4\u5DF2\u5F52\u6863" }),
    mkSession("s6", "VM \u73B0\u573A\u6279\u91CF\u9A8C\u8BC1", { min: 600, preview: "\u6279\u6B21 3/7 \u5B8C\u6210" }),
    mkSession("s7", "\u4E34\u65F6\u8BB0\u4E8B", { min: 1500, preview: "\uFF08\u7A7A\uFF09" })
  ];
  var rec = { open: [], dockOpen: [] };
  var replDef = null;
  var host = {
    sessions: {
      rows,
      selectedKey: "s0",
      normalizeKey: (k) => k,
      refresh: async () => {
      },
      open: (...a) => {
        rec.open.push(a);
      },
      observe: () => ({ dispose: () => {
      } }),
      create: async () => null,
      patch: async () => {
      }
    },
    agents: { rows: [], selectedId: "agent-1", defaultId: null, scopeId: null, select() {
    }, setScope() {
    }, refresh: async () => {
    } },
    subscribe: (cb) => {
      host.__fire = () => cb();
      return () => {
      };
    },
    navigation: { openPage() {
    }, pageHref: () => "#" },
    dock: {
      openSessionKey: null,
      openSession: (...a) => {
        rec.dockOpen.push(a);
        host.dock.openSessionKey = a[0]?.sessionKey ?? null;
      },
      close: () => {
        host.dock.openSessionKey = null;
      }
    },
    ui: {
      invalidate: () => {
      },
      registerPage: () => () => {
      },
      registerNavigation: () => () => {
      },
      registerReplacement: (def) => {
        replDef = def;
        return () => {
        };
      },
      registerAction: () => () => {
      }
    }
  };
  host.__fire = () => {
  };
  control_ui_default.activate(host);
  if (!replDef) throw new Error("session-list replacement \u672A\u6CE8\u518C");
  var container = document.getElementById("app-root");
  var mkCtx = () => ({
    host,
    signal: new AbortController().signal,
    props: { sessions: rows.map((s) => ({ ...s })) },
    presented: false,
    mountDefault: () => () => {
    }
  });
  var view = replDef.mount(container, mkCtx());
  var controls = document.getElementById("controls");
  var btn = (label, fn, title = "") => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.onclick = fn;
    controls.append(b);
  };
  var push = () => view.update({ ...mkCtx(), props: { sessions: rows.map((s) => ({ ...s })) } });
  btn("\u26A1 \u968F\u673A\u4F1A\u8BDD\u5F00\u59CB\u5DE5\u4F5C", () => {
    const idle = rows.filter((s2) => !s2.hasActiveRun);
    const s = idle[Math.floor(Math.random() * idle.length)];
    if (!s) return;
    s.hasActiveRun = true;
    s.lastActivityAt = Date.now();
    s.lastMessagePreview = "\u540E\u53F0\u4EFB\u52A1\u89E6\u53D1\uFF0C\u5F00\u59CB\u6267\u884C\u2026";
    push();
  }, "\u8BC4\u5206 +100 \u2192 \u9762\u79EF\u6269\u5F20\uFF0C\u4F4D\u7F6E\u4E0D\u53D8");
  btn("\u23F9 \u5168\u90E8\u505C\u6B62", () => {
    rows.forEach((s) => s.hasActiveRun = false);
    push();
  }, "\u9762\u79EF\u56DE\u843D\u57FA\u7840\u4EFD\u989D");
  btn("\u2795 \u65B0\u4F1A\u8BDD\u51FA\u73B0", () => {
    seq++;
    rows.push(mkSession(`demo${seq}`, `\u65B0\u4F1A\u8BDD ${seq}`, { running: true, min: 0, preview: "\u521A\u521B\u5EFA\uFF0C\u6B63\u5728\u521D\u59CB\u5316\u2026" }));
    push();
  }, "\u8FFD\u52A0\u5230\u5899\u5C3E\u90E8\uFF0C\u4E0D\u63D2\u961F\uFF08\u4F4D\u7F6E\u51BB\u7ED3\uFF09");
  btn("\u{1F5D1} \u5220\u9664\u4E2D\u95F4\u4F1A\u8BDD", () => {
    if (rows.length > 3) rows.splice(Math.floor(rows.length / 2), 1);
    push();
  }, "\u69FD\u4F4D\u56DE\u6536\uFF0C\u5176\u4F59\u76F8\u5BF9\u987A\u5E8F\u4E0D\u53D8");
  var tip = document.createElement("span");
  tip.style.cssText = "color:rgba(228,230,234,.45);font-size:12px";
  tip.textContent = "\u9A8C\u8BC1\u70B9\uFF1A\u7A97\u683C\u53EA\u53D8\u5BBD\u7A84\u548C\u9AD8\u4EAE\uFF0C\u4F4D\u7F6E\u7EB9\u4E1D\u4E0D\u52A8\uFF1B\u65B0\u4F1A\u8BDD\u8FFD\u52A0\u5230\u5899\u5C3E\u3002";
  controls.append(tip);
  var autoDemo = true;
  var autoBtn = document.createElement("button");
  autoBtn.className = "on";
  autoBtn.textContent = "\u81EA\u52A8\u6F14\u793A\uFF1A\u5F00";
  autoBtn.onclick = () => {
    autoDemo = !autoDemo;
    autoBtn.textContent = "\u81EA\u52A8\u6F14\u793A\uFF1A" + (autoDemo ? "\u5F00" : "\u5173");
    autoBtn.classList.toggle("on", autoDemo);
  };
  controls.prepend(autoBtn);
  var LOG_LINES = [
    "\u6B63\u5728\u8BFB\u53D6\u8C03\u7528\u6808\u5E27\u2026",
    "\u5B9A\u4F4D\u5230 DemandPermission \u89E6\u53D1\u70B9",
    "\u5DF2\u751F\u6210\u6700\u5C0F\u590D\u73B0\u8865\u4E01",
    "\u5BF9\u7167 v145 \u5DE5\u5177\u96C6\u91CD\u8BD5\u7F16\u8BD1",
    "\u626B\u63CF\u653E\u884C\u5206\u652F",
    "\u5BF9\u9F50\u9A71\u52A8 1022 \u7248\u672C\u95E8\u7981",
    "\u6C47\u603B\u8BC1\u636E\u94FE\u5E76\u5199\u5165 Docs/",
    "\u8DD1\u65AD\u8A00\u811A\u672C 10/10 \u901A\u8FC7",
    "\u68C0\u67E5 diff\uFF0C\u65E0 EOL \u566A\u97F3"
  ];
  setInterval(() => {
    if (!autoDemo) return;
    const working = rows.filter((s) => s.hasActiveRun);
    if (!working.length) return;
    for (const s of working) {
      s.lastActivityAt = Date.now();
      s.lastMessagePreview = LOG_LINES[Math.floor(Math.random() * LOG_LINES.length)];
    }
    for (const s of rows) if (!s.hasActiveRun) s.lastActivityAt -= 3e4;
    push();
  }, 2400);
})();

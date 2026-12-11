import os

fn = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fold-badge-demo.html")
t = open(fn, encoding="utf-8").read()

# 1) 会话数据：key + 分支父子关系
old_mk = 'const mk = (name, opts = {}) => ({\n  id: "s" + (++idSeq), name,'
assert old_mk in t, "mk"
new_mk = 'const mk = (name, opts = {}) => ({\n  id: "s" + (++idSeq), key: "agent:main:dashboard:s" + idSeq, name,'
t = t.replace(old_mk, new_mk, 1)

# 分支关系（在 sessions 数组定义后追加）
sess_end = t.index("];", t.index("const sessions = [")) + 2
parent_wire = """

/* 分支会话（subagent/fork）：parent 指向父会话 key；侧栏树形挂在父节点下，可折叠（fold-badge 演示域） */
sessions[3].parent = sessions[2].key;   /* 网段策略改造 ← 白名单评审 的分支 */
sessions[4].parent = sessions[2].key;   /* CVE 检测脚本 ← 白名单评审 的分支 */
sessions[6].parent = sessions[5].key;   /* VM 现场批量验证 ← 站点日报 的分支 */"""
t = t[:sess_end] + parent_wire + t[sess_end:]

# 2) JS：树渲染 + 折叠 + 徽章聚合 + 三方向（插在 renderHud 函数定义前）
hud_fn = "function renderHud(areaMap) {"
assert hud_fn in t, "renderHud fn"
tree_js = """/* ================= 侧栏树：父子会话 + 折叠态序号徽章（fold-badge v1） ================= */
/* foldMode: current=折叠即隐（现状）/ agg=折叠聚合（父行显示子序号）/ force=有窗格子会话的父节点不可折叠 */
let foldMode = "current";
const collapsedSet = new Set();

function spatialSlots(host) {
  /* 空间序号：窗格按几何坐标列优先排序（与 Ctrl+Alt+N 同源同值） */
  return [...document.querySelectorAll(".chat-split-view__cell, .pane[data-session]")].flatMap((el) => {
    const id = el.dataset.session;
    if (!id) return [];
    const s = sessions.find(x => x.id === id || x.key === id);
    if (!s) return [];
    const rect = el.getBoundingClientRect();
    return [{ key: s.key, el, left: rect.left, top: rect.top, slot: 0 }];
  }).sort((a, b) => a.top - b.top || a.left - b.left).map((x, i) => ({ ...x, slot: i + 1 }));
}

function paneBadges(host) {
  /* 窗格身份 icon 的序号数据（与 spatialSlots 同源） */
  return spatialSlots(host).map(x => {
    const s = sessions.find(y => y.key === x.key);
    return { key: x.key, slot: x.slot, parent: s ? s.parent : null };
  });
}

function mkRow(s, slot, state, role, isChild) {
  const row = document.createElement("div");
  row.className = "st-row " + role + (isChild ? " child" : "");
  row.dataset.key = s.key;
  const dot = document.createElement("span");
  dot.className = "stt-dot" + (state ? " " + state : "");
  const badge = document.createElement("span");
  badge.className = "stt-badge";
  const h = slot ? fnv1a(s.key) % 360 : 215;
  badge.style.setProperty("--h", String(h));
  badge.textContent = slot ? String(slot.slot ?? slot.seq ?? "?") : "";
  badge.title = slot ? "窗格序号 " + (slot.slot ?? slot.seq) + "（Ctrl+Alt+" + (slot.slot ?? slot.seq) + " 聚焦）" : "未在平铺台";
  const name = document.createElement("span");
  name.className = "stt-name";
  name.textContent = s.name;
  row.append(dot, badge, name);
  return row;
}

function renderTree(host) {
  const box = document.getElementById("treeEl");
  if (!box) return;
  box.textContent = "";
  const slots = spatialSlots(host);
  const byKey = new Map(slots.map(s => [s.key, s]));
  const parents = sessions.filter(s => !s.parent);
  parents.forEach((p) => {
    const row = mkRow(p, byKey.get(p.key), p.running ? "work" : p.unread ? "reply" : "", "parent", false);
    /* 折叠切换按钮 */
    const btn = document.createElement("button");
    btn.className = "st-fold-btn";
    btn.textContent = collapsedSet.has(p.key) ? "▸" : "▾";
    const children = sessions.filter(s => s.parent === p.key);
    const hasPaneChild = children.some(c => byKey.has(c.key));
    if (foldMode === "force" && hasPaneChild) {
      btn.classList.add("disabled");
      btn.title = "方向 B：含窗格子会话的父节点不可折叠";
    } else {
      btn.onclick = () => {
        if (collapsedSet.has(p.key)) collapsedSet.delete(p.key); else collapsedSet.add(p.key);
        renderTree(host);
      };
      btn.title = "折叠/展开";
    }
    row.prepend(btn);
    box.append(row);
    const collapsed = collapsedSet.has(p.key);
    const childSlots = children.map(c => byKey.get(c.key)).filter(Boolean);
    if (collapsed && foldMode === "agg" && childSlots.length) {
      /* 方向 A：折叠聚合——子窗格序号聚合到父行 */
      const agg = document.createElement("span");
      agg.className = "stt-agg";
      childSlots.forEach(s => {
        const b = document.createElement("span");
        b.className = "stt-badge";
        b.style.setProperty("--h", fnv1a(s.key) % 360);
        b.textContent = String(s.slot ?? "?");
        agg.append(b);
      });
      row.append(agg);
    } else if (collapsed) {
      return;
    }
    children.forEach((c) => {
      const crow = mkRow(c, byKey.get(c.key), c.running ? "work" : c.unread ? "reply" : "", "child", true);
      box.append(crow);
    });
  });
}
"""
t = t[:t.index(hud_fn)] + tree_js + "\n" + t[t.index(hud_fn):]
open(fn, "w", encoding="utf-8").write(t)
print("step C ✓（树渲染 JS + 折叠逻辑）")

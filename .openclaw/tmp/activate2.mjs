const ver = await fetch("http://127.0.0.1:9222/json/version").then((r) => r.json());
const ws = new WebSocket(ver.webSocketDebuggerUrl);
let id = 0; const p = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { p.get(m.id)(m); p.delete(m.id); } };
await new Promise((r) => ws.onopen = r);
const s = (m, q = {}) => new Promise((r) => { const i = ++id; p.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: q })); });

const ts = await fetch("http://127.0.0.1:9222/json/list").then((r) => r.json());
const target = ts.find((x) => x.type === "page" && x.url.includes("e7a6b") && x.title.includes("修复勾选框"));
console.log("activating:", target?.id, target?.title);
if (target) {
  const r = await s("Target.activateTarget", { targetId: target.id });
  console.log("activate result:", JSON.stringify(r.error || "ok"));
}
await new Promise((r) => setTimeout(r, 800));
// 验证
if (target) {
  const w2 = new WebSocket(target.webSocketDebuggerUrl);
  let id2 = 0; const p2 = new Map();
  w2.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && p2.has(m.id)) { p2.get(m.id)(m); p2.delete(m.id); } };
  await new Promise((r) => w2.onopen = r);
  const r = await new Promise((resolve) => { p2.set(1, resolve); w2.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "JSON.stringify({h:document.hidden,f:document.hasFocus(),v:document.visibilityState})", returnByValue: true } })); });
  console.log("after:", r.result?.result?.value);
  w2.close();
}
ws.close();

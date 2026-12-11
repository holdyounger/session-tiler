const ts = await fetch("http://127.0.0.1:9222/json/list").then((r) => r.json());
const target = ts.find((x) => x.type === "page" && x.url.includes("e7a6b") && x.url.includes("chat/main"));
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0; const p = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && p.has(m.id)) { p.get(m.id)(m); p.delete(m.id); } };
await new Promise((r) => ws.onopen = r);
const s = (m, q = {}) => new Promise((r) => { const i = ++id; p.set(i, r); ws.send(JSON.stringify({ id: i, method: m, params: q })); });
const ev = async (e) => (await s("Runtime.evaluate", { expression: e, returnByValue: true })).result?.result?.value;

console.log("before:", await ev("JSON.stringify({h:document.hidden,f:document.hasFocus(),vis:document.visibilityState})"));
const w = await s("Browser.getWindowForTarget");
console.log("win:", JSON.stringify(w.result?.bounds));
if (w.result?.windowId) {
  await s("Browser.setWindowBounds", { windowId: w.result.windowId, bounds: { windowState: "normal" } });
  await new Promise((r) => setTimeout(r, 300));
  await s("Browser.setWindowBounds", { windowId: w.result.windowId, bounds: { windowState: "maximized", left: 0, top: 0, width: 1477, height: 881 } });
  await new Promise((r) => setTimeout(r, 300));
}
await s("Page.bringToFront");
await new Promise((r) => setTimeout(r, 500));
console.log("after:", await ev("JSON.stringify({h:document.hidden,f:document.hasFocus(),vis:document.visibilityState})"));
ws.close();

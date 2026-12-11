// CDP 探针：连接指定 target，执行表达式，输出 JSON
// 用法: node cdp-probe.mjs <url-substr> <js-file-or-inline>
import fs from "node:fs";

const urlSub = process.argv[2] || "e7a6b49c-8922-4245";
const exprArg = process.argv[3] || "1+1";
const expr = fs.existsSync(exprArg) ? fs.readFileSync(exprArg, "utf8") : exprArg;

const targets = await fetch("http://127.0.0.1:9222/json/list").then((r) => r.json());
const target = targets.find((t) => t.type === "page" && t.url.includes(urlSub));
if (!target) {
  console.error("TARGET NOT FOUND for", urlSub);
  process.exit(2);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

const r = await send("Runtime.evaluate", {
  expression: expr,
  awaitPromise: true,
  returnByValue: true,
  userGesture: true,
});
if (r.result?.exceptionDetails) {
  console.error("EXCEPTION:", JSON.stringify(r.result.exceptionDetails, null, 2));
} else {
  const v = r.result?.result?.value;
  console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
}
ws.close();

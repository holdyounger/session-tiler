/* 共享 tick 调度器逻辑等价验证（不依赖 npm 包，Node 原生可跑）
   忠实复制 src/control-ui.ts 中 subscribeTick/runSharedTick 的实现，验证：
   T1 单一 interval（两个订阅者不产生两个 setInterval）
   T2 priority 排序执行顺序（mask 0 先读、balance 1 后写）
   T3 最后一个订阅者退订时清表
   T4 部分退订后剩余订阅者仍工作
*/
let intervalCount = 0;
let clearedCount = 0;
const TICK_INTERVAL_MS = 500;
const tickSubscribers = [];
let sharedTickTimer = null;

const runSharedTick = () => {
  for (const sub of tickSubscribers) sub.fn(); // 与源码一致：直接遍历
};
function subscribeTick(fn, priority) {
  const sub = { fn, priority };
  tickSubscribers.push(sub);
  tickSubscribers.sort((a, b) => a.priority - b.priority);
  if (sharedTickTimer == null) { sharedTickTimer = ++intervalCount; }
  return () => {
    const i = tickSubscribers.indexOf(sub);
    if (i >= 0) tickSubscribers.splice(i, 1);
    if (tickSubscribers.length === 0 && sharedTickTimer != null) {
      sharedTickTimer = null;
      clearedCount++;
    }
  };
}

let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log("  PASS", name); } else { fail++; console.log("  FAIL", name); } };

console.log("T1 单一 interval");
const un1 = subscribeTick(() => {}, 0);
const un2 = subscribeTick(() => {}, 1);
ok("两个订阅者只起一个 interval", intervalCount === 1);

console.log("T2 priority 排序执行顺序");
const order = [];
const unA = subscribeTick(() => order.push("balance-write"), 1);
const unB = subscribeTick(() => order.push("mask-read"), 0);
runSharedTick();
const maskIdx = order.indexOf("mask-read");
const balanceIdx = order.indexOf("balance-write");
ok("mask(0) 先于 balance(1)", maskIdx >= 0 && balanceIdx >= 0 && maskIdx < balanceIdx);
ok("执行顺序 = [mask-read, balance-write]", order.join(",") === "mask-read,balance-write");
unA(); unB();

console.log("T3 全部退订清表");
un1(); un2();
ok("最后一个退订触发 clearInterval", clearedCount === 1);
ok("订阅表清空", tickSubscribers.length === 0);

console.log("T4 部分退订后剩余仍工作");
let hit = 0;
const u3 = subscribeTick(() => hit++, 0);
const u4 = subscribeTick(() => hit++, 1);
u3();
runSharedTick();
ok("仅剩余订阅者执行（hit=1）", hit === 1);
u4();
ok("退订后表空", tickSubscribers.length === 0);

console.log(`\nRESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);

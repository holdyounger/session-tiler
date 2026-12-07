/* 会话身份 icon 冒烟（最小 node 断言脚本 · 无 vitest 依赖）
 *
 * 背景：仓库 vitest harness（tests/*.test.ts）依赖 vitest+happy-dom，当前共享工具链
 * （temp/session-tiler-qa/toolchain）未装 vitest；本脚本按任务书兜底口径用纯 node 断言。
 * happy-dom 从实验室 QA 目录解析（createRequire 锚定其 package.json）。
 * 被测对象 = esbuild 对 src/session-icon.ts 的真实 bundle（非复制品，同 QA harness 原则）。
 * demo 参考实现运行时从 Docs/workspace-tiler-demo.html 原文提取，与真机实现同场比对。
 *
 * 用法：node tests/session-icon.smoke.mjs   （仓库根目录执行；任何断言失败 exit 1）
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { readFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const QA = "/home/montarius/.openclaw/workspace/temp/session-tiler-qa";

let failed = 0;
function ok(cond, name, extra = "") {
  if (cond) console.log(`PASS ${name}${extra ? " · " + extra : ""}`);
  else { failed++; console.log(`FAIL ${name}${extra ? " · " + extra : ""}`); }
}

/* ① esbuild 真实 bundle src/session-icon.ts（类型导入被擦除，产物自包含 ESM） */
const reqRepo = createRequire(path.join(ROOT, "package.json"));
const esbuild = reqRepo("esbuild");
const tmp = await mkdtemp(path.join(tmpdir(), "st-icon-smoke-"));
const bundle = path.join(tmp, "session-icon.bundle.mjs");
await esbuild.build({ entryPoints: [path.join(ROOT, "src/session-icon.ts")], bundle: true, format: "esm", outfile: bundle, logLevel: "silent" });
const icon = await import(pathToFileURL(bundle).href);

/* ② demo 参考实现：从 demo HTML 原文提取 fnv1a/ST_HAN/glyphOf/remapHue/identOf（§5.6「与 demo 实现一致」直证） */
const html = await readFile(path.join(ROOT, "Docs/workspace-tiler-demo.html"), "utf8");
const d0 = html.indexOf("function fnv1a");
const d1 = html.indexOf("\nfunction renderIcon", d0);
ok(d0 > 0 && d1 > d0, "demo 源码定位 fnv1a..renderIcon 区段");
const demo = new Function(html.slice(d0, d1) + "\nreturn { fnv1a: fnv1a, glyphOf: glyphOf, remapHue: remapHue, identOf: identOf };")();

/* ③ happy-dom（实验室 QA node_modules） */
const reqQA = createRequire(path.join(QA, "package.json"));
const happyPath = reqQA.resolve("happy-dom");
const { Window } = await import(pathToFileURL(happyPath).href);
const win = new Window({ url: "https://control.local/workspace" });
const document = win.document;

/* ============ 1. 规格基准表：8 会话 hue（remapHue 避让后）+字形 逐一比对（demo identOf 实算） ============ */
const SPEC = [
  ["内存崩溃栈分析", 20, "内"],
  ["CI 构建排障", 315, "CI"],
  ["规则白名单评审", 212, "规"],
  ["网段策略改造", 60, "网"],
  ["CVE 检测脚本", 20, "CV"], // 14→与「内」22 同被 band40 推至同一带边 20：禁带推外的算法固有碰撞
  ["站点日报", 337, "站"],
  ["VM 现场批量验证", 81, "VM"],
  ["临时记事", 234, "临"],
];
for (const [title, hue, glyph] of SPEC) {
  const real = icon.identOf({ displayName: title }, "");
  const demoId = demo.identOf({ name: title });
  ok(real.hue === hue && real.glyph === glyph, `基准表「${title}」`, `hue=${real.hue} glyph=${real.glyph}（期望 ${hue}/${glyph}）`);
  ok(real.hue === demoId.hue && real.glyph === demoId.cat, `与 demo 实现一致「${title}」`, `demo hue=${demoId.hue} cat=${demoId.cat}`);
}

/* ============ 2. glyphOf 边界（spec §5.4 实算验证组） ============ */
const GLYPHS = [["3D 打印调试", "3D"], ["A内存", "A"], ["(未命名)", "未"], ["temp-2026", "TE"], ["", "S"], ["🚀 部署", "部"]];
for (const [src, want] of GLYPHS) ok(icon.glyphOf(src) === want, `glyphOf「${src}」→ ${want}`, `实得 ${icon.glyphOf(src)}`);

/* ============ 2b. remapHue 禁带避让（红 0±20 / 琥珀 40±20 / 绿 120±20 推外，demo 同源直证） ============ */
const BAND_PROBE = [19, 20, 60, 100, 140, 340, 350, 5, 25, 45, 115, 125, 315, 337, 81];
for (const h of BAND_PROBE) {
  const got = demo.remapHue(h);
  const inBand = [[0, 20], [40, 20], [120, 20]].some(([c, half]) => { let d = Math.abs(got - c); d = Math.min(d, 360 - d); return d < half; });
  ok(!inBand, `remapHue(${h})=${got} 落带外`);
}
ok(demo.remapHue(315) === 315 && demo.remapHue(337) === 337 && demo.remapHue(81) === 81, "带外色不受影响");
ok(demo.remapHue(19) === 20 && demo.remapHue(5) === 20, "band0 内右侧/左侧推至带右缘 +20（demo 分支语义）", `19→${demo.remapHue(19)} 5→${demo.remapHue(5)}`);
ok(demo.remapHue(350) === 340, "band0 左近带（跨 0 环绕）推 340", `350→${demo.remapHue(350)}`);
ok(demo.remapHue(25) === 20 && demo.remapHue(60) === 60, "band40 内左推 20 / 带边恰好不动", `25→${demo.remapHue(25)}`);

/* ============ 3. 回退链：字形 title→agentId；hue sessionKey→title→agentId（§5.5 + 同 session 恒色） ============ */
const byAgent = icon.identOf({ displayName: "", label: "", derivedTitle: "", autoLabel: "", agentId: "openclaw" }, "");
// 字形期望 OP：spec §5.5 示例写「O」为文档笔误，§5.4 规则与已验收 demo 实现均为拉丁首二字大写 → OP（下行 demo 比对直证）
ok(byAgent.glyph === "OP" && byAgent.hue === demo.remapHue(icon.fnv1a("openclaw") % 360), "回退 agentId「openclaw」", `hue=${byAgent.hue} glyph=${byAgent.glyph}`);
const byDemoAgent = demo.identOf({ name: "", agentId: "openclaw" });
ok(byAgent.hue === byDemoAgent.hue && byAgent.glyph === byDemoAgent.cat, "agentId 回退与 demo 一致");
const dflt = icon.identOf({}, "");
ok(dflt.hue === 215 && dflt.glyph === "S", "双空默认 hue215+S", `实得 ${dflt.hue}/"${dflt.glyph}"`);
const dfltNull = icon.identOf(null, "");
ok(dfltNull.hue === 215 && dfltNull.glyph === "S", "null session 默认 hue215+S");
const viaFallbackTitle = icon.identOf(null, "CVE 检测脚本");
ok(viaFallbackTitle.hue === 20 && viaFallbackTitle.glyph === "CV", "无会话时走窗格 DOM 标题回退（经禁带避让）", `hue=${viaFallbackTitle.hue} glyph=${viaFallbackTitle.glyph}`);
/* sessionKey 优先：同 key 不同标题 → 同色恒定（色彩记忆）；hue=remapHue(fnv1a(key)) */
const k1 = icon.identOf({ key: "agent:main:dashboard:demo-1234", displayName: "甲标题" }, "");
const k2 = icon.identOf({ key: "agent:main:dashboard:demo-1234", displayName: "乙标题完全不同" }, "");
ok(k1.hue === k2.hue, "同 sessionKey 异标题 → 同色恒定（同 session 恒色）", `hue=${k1.hue}`);
ok(k1.hue === demo.remapHue(demo.fnv1a("agent:main:dashboard:demo-1234") % 360), "hue 源=key 哈希（非标题哈希）");
ok(k1.hue === demo.identOf({ name: "甲标题", key: "agent:main:dashboard:demo-1234" }).hue, "key 优先与 demo 一致");
ok(icon.identOf({ displayName: "甲标题" }, "").hue === demo.remapHue(demo.fnv1a("甲标题") % 360), "无 key 时回退标题哈希（链路存活）");
const a1 = icon.identOf({ displayName: "临时记事" }, ""), a2 = icon.identOf({ displayName: "临时记事" }, "");
ok(a1.hue === a2.hue && a1.glyph === a2.glyph, "确定性：同名重建 → 同色同形（§6.1）");

/* ============ 4. 骨架：icon 元素存在、aria-hidden、位置点后名前（§5.1） ============ */
const mask = document.createElement("div");
mask.innerHTML = icon.MASK_HEAD_HTML;
const ico = mask.querySelector(".st-pm-ico");
ok(!!ico, "骨架含 .st-pm-ico 元素");
ok(ico && ico.getAttribute("aria-hidden") === "true", "icon aria-hidden=true（可访问名仍由 name 承载）");
ok(ico && ico.previousElementSibling && ico.previousElementSibling.classList.contains("st-pm-dot"), "icon 位于状态点之后");
ok(ico && ico.nextElementSibling && ico.nextElementSibling.classList.contains("st-pm-name"), "icon 位于名称之前");

/* ============ 5. 双元素渲染 + sig 幂等：签名不变零写入；hue/glyph/seq 变更才重写（§5.6） ============ */
const sink = { icoEl: ico, lastIconSig: "" };
let setCalls = 0, htmlWrites = 0;
const origSet = ico.style.setProperty.bind(ico.style);
ico.style.setProperty = (...a) => { setCalls++; return origSet(...a); };
/* innerHTML 拦截透传（保留真实解析，仅计数） */
const htmlDesc = Object.getOwnPropertyDescriptor(win.Element.prototype, "innerHTML");
if (htmlDesc && htmlDesc.set) {
  Object.defineProperty(ico, "innerHTML", { get() { return htmlDesc.get.call(ico); }, set(v) { htmlWrites++; htmlDesc.set.call(ico, v); }, configurable: true });
}

const s1 = { key: "agent:main:dashboard:s1", displayName: "内存崩溃栈分析" };
icon.renderIcon(sink, s1, "", "1");
ok(sink.lastIconSig === "71:内:1", "建格渲染：sig=hue:glyph:seq（hue=sessionKey 哈希）", sink.lastIconSig);
ok(setCalls === 1 && htmlWrites === 1, "建格恰一次写入", `set=${setCalls} html=${htmlWrites}`);
const glyphEl = ico.querySelector(".st-ico-glyph");
const numEl = ico.querySelector(".st-ico-num");
ok(!!glyphEl && glyphEl.textContent === "内", "字形药丸在位（类别字形）", (glyphEl && glyphEl.textContent) || "");
ok(!!numEl && numEl.textContent === "1", "数字方块在位（序号）", (numEl && numEl.textContent) || "");
ok(glyphEl === ico.firstElementChild && numEl === ico.lastElementChild, "药丸前、方块后（demo 结构）");
ok(ico.style.getPropertyValue("--st-ico-h") === "71", "写入 hue（sessionKey 哈希，禁带避让后）");
ok(ico.title === "#1 内存崩溃栈分析", "容器 title=#seq 名称（demo 逐值）", ico.title);
icon.renderIcon(sink, s1, "", "1");
ok(setCalls === 1 && htmlWrites === 1, "同签名重渲染零 DOM 写入", `set=${setCalls} html=${htmlWrites}`);
icon.renderIcon(sink, s1, "", "2");
ok(sink.lastIconSig === "71:内:2" && htmlWrites === 2 && ico.querySelector(".st-ico-num").textContent === "2", "序号变更 → 恰一次重写", `html=${htmlWrites}`);
ok(setCalls === 2, "签名变更同帧双写 hue+innerHTML（demo 同构）", `set=${setCalls}`);
const s2 = { key: "agent:main:dashboard:s2", displayName: "CI 构建排障" };
icon.renderIcon(sink, s2, "", "7");
ok(sink.lastIconSig === "250:CI:7" && htmlWrites === 3 && ico.querySelector(".st-ico-glyph").textContent === "CI", "会话变更 → 双元素同帧重建", `sig=${sink.lastIconSig} html=${htmlWrites}`);
const s3 = { displayName: "无窗格会话" };
icon.renderIcon(sink, s3, "", "");
ok(ico.querySelector(".st-ico-num").textContent === "?", "无序号 → 「?」占位（demo 逐值）", ico.querySelector(".st-ico-num").textContent);

/* ============ 6. tier 三档：class 切换机制 + CSS 常量逐值在位（§5.2/§5.7） ============ */
for (const cls of ["st-tier0", "st-tier1", "st-tier2"]) {
  mask.classList.remove("st-tier0", "st-tier1", "st-tier2");
  mask.classList.add(cls);
  const others = ["st-tier0", "st-tier1", "st-tier2"].filter((c) => c !== cls);
  ok(mask.classList.contains(cls) && others.every((c) => !mask.classList.contains(c)), `tier class 切换 ${cls}（互斥）`);
}
mask.className = "st-pmask st-tier0";
ok(mask.classList.contains("st-tier0"), "tier0 态在位（药丸/方块 14px 档由 CSS 承载）");
const CSS_NEEDLES = [
  ".st-pm-ico{--st-ico-h:215;--st-ico-bg-s:52%;--st-ico-bg-l:24%;--st-ico-fg-s:78%;--st-ico-fg-l:80%;flex:none;display:inline-flex;align-items:center;gap:4px;line-height:1;user-select:none}",
  ".st-ico-glyph{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:8px",
  ".st-ico-num{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 3px;border-radius:8px",
  ".st-pmask.st-tier0 .st-ico-glyph{height:14px;min-width:14px;font-size:8px;padding:0 3px}",
  ".st-pmask.st-tier0 .st-ico-num{height:14px;min-width:14px;font-size:9px;padding:0 2px}",
  ".st-pmask.st-tier2 .st-ico-glyph{height:18px;min-width:18px;font-size:11px}",
  ".st-pmask.st-tier2 .st-ico-num{height:18px;min-width:18px;font-size:11px}",
  ".st-pmask.st-rich .st-ico-num,.st-pmask.st-richv .st-ico-num{display:none}",
  ".st-pmask.st-tier0 .st-pm-head{gap:4px}",
  ".st-pmask.st-tier0 .st-pm-head > .st-pm-dot{width:6px;height:6px}",
  "[data-theme-mode=\"light\"] .st-pm-ico{--st-ico-bg-s:62%;--st-ico-bg-l:90%;--st-ico-fg-s:68%;--st-ico-fg-l:34%}",
];
for (const n of CSS_NEEDLES) ok(icon.ICON_CSS.includes(n), `CSS 常量在位 ${n.slice(0, 44)}…`);
ok(icon.ICON_CSS.includes("ui-monospace,SFMono-Regular,Consolas,monospace"), "数字方块 mono 字族（demo 逐值）");

/* ============ 6b. 列表徽章 CSS + 装饰器（startListBadgeLayer：匹配/幂等/清理） ============ */
ok(icon.LIST_BADGE_CSS.includes(".st-hud-num{display:inline-flex;align-items:center;justify-content:center;min-width:14px;height:14px;padding:0 2px;border-radius:4px"), "列表徽章 CSS demo 逐值");
const wrap = document.createElement("div");
wrap.className = "sidebar-recent-sessions";
document.body.append(wrap);
const mkRow = (key) => {
  const r = document.createElement("div");
  r.className = "sidebar-recent-session";
  r.setAttribute("data-session-key", key);
  r.innerHTML = '<a class="sidebar-recent-session__link"><span class="sidebar-recent-session__name"></span></a>';
  wrap.append(r);
  return r;
};
const row1 = mkRow("agent:main:dashboard:s1");
const row2 = mkRow("agent:main:dashboard:s2");
const rt = icon.startListBadgeLayer(document);
rt.update([{ key: "agent:main:dashboard:s1", seq: 1, hue: 20 }, { key: "agent:main:dashboard:s2", seq: 7, hue: 315 }]);
await new Promise((r) => setTimeout(r, 60)); // rAF 调度窗口
const b1 = row1.querySelector(":scope > .st-hud-num");
const b2 = row2.querySelector(":scope > .st-hud-num");
ok(!!b1 && b1.textContent === "1" && b1.style.getPropertyValue("--st-ico-h") === "20", "行徽章：序号+恒色同源推送", (b1 && b1.textContent) || "无");
ok(!!b2 && b2.textContent === "7" && b2.style.getPropertyValue("--st-ico-h") === "315", "行徽章 s2", (b2 && b2.textContent) || "无");
ok(b1 === row1.firstElementChild, "徽章插行首（宿主内容前）");
rt.update([{ key: "agent:main:dashboard:s1", seq: 3, hue: 20 }]);
await new Promise((r) => setTimeout(r, 60));
ok(row1.querySelector(":scope > .st-hud-num").textContent === "3", "序号变更跟随推送");
ok(!row2.querySelector(":scope > .st-hud-num"), "无窗格会话行徽章摘除（无序号不显示）");
row2.setAttribute("data-session-key", "agent:main:dashboard:s1"); // 宿主行复用换 key
await new Promise((r) => setTimeout(r, 60));
ok(row2.querySelector(":scope > .st-hud-num") && row2.querySelector(":scope > .st-hud-num").textContent === "3", "observer 跟随行属性变更重装饰");
rt.dispose();
ok(!document.querySelector(".st-hud-num") && !document.getElementById("st-list-badge-css"), "dispose：徽章/样式全清理");
const rt2 = icon.startListBadgeLayer(document);
rt2.dispose();
ok(!document.getElementById("st-list-badge-css"), "dispose 幂等可重复");

/* ============ 7. 静态接线核查：control-ui.ts 用骨架常量、热路径零新增 icon 写入 ============ */
const cuiSrc = await readFile(path.join(ROOT, "src/control-ui.ts"), "utf8");
ok(cuiSrc.includes("ICON_CSS,"), "MASK_CSS 挂接 ICON_CSS");
ok((cuiSrc.match(/renderIcon\(/g) || []).length === 1, "renderIcon 恰一处调用（tick 无条件，建格同帧覆盖）", `实得 ${(cuiSrc.match(/renderIcon\(/g) || []).length}`);
const maskZone = cuiSrc.indexOf("const MASK_CSS");
const calls = [...cuiSrc.matchAll(/renderIcon\(/g)].map((m) => m.index);
ok(calls.every((i) => i > maskZone), "renderIcon 调用均在蒙版区（不在 relayout/平铺卡区）");
const b0 = cuiSrc.indexOf("function balanceTick");
const b1f = cuiSrc.indexOf("\nfunction ", b0);
const balanceBody = cuiSrc.slice(b0, b1f > b0 ? b1f : undefined);
ok(!balanceBody.includes("renderIcon") && !balanceBody.includes("st-pm-ico"), "balanceTick 热路径零 icon 写入");
ok(cuiSrc.includes("MASK_HEAD_HTML +"), "蒙版骨架 innerHTML 使用 MASK_HEAD_HTML 常量");
ok(!cuiSrc.includes("prefers-color-scheme"), "真机未引入 prefers-color-scheme 兜底（dark 宿主防误翻，见 session-icon.ts 适配②）");
ok(cuiSrc.includes("startListBadgeLayer(document)"), "列表徽章装饰器随蒙版层挂载");
ok(cuiSrc.includes("maskRuntime.list?.dispose()"), "列表徽章随蒙版层清理");
ok(cuiSrc.includes("maskRuntime.list.update(entries)"), "每 tick 同源推送序号/色相");
ok(cuiSrc.includes('sIdx >= 0 ? String(sIdx + 1) : ""'), "窗格序号=spatialSlots 空间位（同源同值）");
ok(!cuiSrc.includes("LIST_BADGE_CSS"), "列表徽章 CSS 封装在 session-icon.ts 内（control-ui 仅接线）");

console.log(failed === 0 ? "\nSMOKE: ALL PASS" : `\nSMOKE: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);

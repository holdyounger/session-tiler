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

/* ② demo 参考实现：从 demo HTML 原文提取 fnv1a/ST_HAN/glyphOf/identOf（§5.6「与 demo 实现一致」直证） */
const html = await readFile(path.join(ROOT, "Docs/workspace-tiler-demo.html"), "utf8");
const d0 = html.indexOf("function fnv1a");
const d1 = html.indexOf("\nfunction renderIcon", d0);
ok(d0 > 0 && d1 > d0, "demo 源码定位 fnv1a..renderIcon 区段");
const demo = new Function(html.slice(d0, d1) + "\nreturn { fnv1a: fnv1a, glyphOf: glyphOf, identOf: identOf };")();

/* ③ happy-dom（实验室 QA node_modules） */
const reqQA = createRequire(path.join(QA, "package.json"));
const happyPath = reqQA.resolve("happy-dom");
const { Window } = await import(pathToFileURL(happyPath).href);
const win = new Window({ url: "https://control.local/workspace" });
const document = win.document;

/* ============ 1. 规格基准表：8 会话 hue+字形 逐一比对（spec §5.3 实算表） ============ */
const SPEC = [
  ["内存崩溃栈分析", 22, "内"],
  ["CI 构建排障", 315, "CI"],
  ["规则白名单评审", 212, "规"],
  ["网段策略改造", 47, "网"],
  ["CVE 检测脚本", 14, "CV"],
  ["站点日报", 337, "站"],
  ["VM 现场批量验证", 81, "VM"],
  ["临时记事", 234, "临"],
];
for (const [title, hue, glyph] of SPEC) {
  const real = icon.identOf({ displayName: title }, "");
  const demoId = demo.identOf({ name: title });
  ok(real.hue === hue && real.glyph === glyph, `基准表「${title}」`, `hue=${real.hue} glyph=${real.glyph}（期望 ${hue}/${glyph}）`);
  ok(real.hue === demoId.hue && real.glyph === demoId.glyph, `与 demo 实现一致「${title}」`, `demo hue=${demoId.hue} glyph=${demoId.glyph}`);
}

/* ============ 2. glyphOf 边界（spec §5.4 实算验证组） ============ */
const GLYPHS = [["3D 打印调试", "3D"], ["A内存", "A"], ["(未命名)", "未"], ["temp-2026", "TE"], ["", "S"], ["🚀 部署", "部"]];
for (const [src, want] of GLYPHS) ok(icon.glyphOf(src) === want, `glyphOf「${src}」→ ${want}`, `实得 ${icon.glyphOf(src)}`);

/* ============ 3. 回退链 title → agentId → 默认（spec §5.5） ============ */
const byAgent = icon.identOf({ displayName: "", label: "", derivedTitle: "", autoLabel: "", agentId: "openclaw" }, "");
// 字形期望 OP：spec §5.5 示例写「O」为文档笔误，§5.4 规则与已验收 demo 实现均为拉丁首二字大写 → OP（下行 demo 比对直证）
ok(byAgent.glyph === "OP" && byAgent.hue === icon.fnv1a("openclaw") % 360, "回退 agentId「openclaw」", `hue=${byAgent.hue} glyph=${byAgent.glyph}`);
const byDemoAgent = demo.identOf({ name: "", agentId: "openclaw" });
ok(byAgent.hue === byDemoAgent.hue && byAgent.glyph === byDemoAgent.glyph, "agentId 回退与 demo 一致");
const dflt = icon.identOf({}, "");
ok(dflt.hue === 215 && dflt.glyph === "S", "双空默认 hue215+S", `实得 ${dflt.hue}/"${dflt.glyph}"`);
const dfltNull = icon.identOf(null, "");
ok(dfltNull.hue === 215 && dfltNull.glyph === "S", "null session 默认 hue215+S");
const viaFallbackTitle = icon.identOf(null, "CVE 检测脚本");
ok(viaFallbackTitle.hue === 14 && viaFallbackTitle.glyph === "CV", "无会话时走窗格 DOM 标题回退", `hue=${viaFallbackTitle.hue} glyph=${viaFallbackTitle.glyph}`);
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

/* ============ 5. sig 幂等：签名不变零写入；标题变更才重写（§5.6） ============ */
const sink = { icoEl: ico, lastIconSig: "" };
let setCalls = 0, textWrites = 0;
const origSet = ico.style.setProperty.bind(ico.style);
ico.style.setProperty = (...a) => { setCalls++; return origSet(...a); };
let textCur = "";
Object.defineProperty(ico, "textContent", { get: () => textCur, set: (v) => { textWrites++; textCur = v; }, configurable: true });

const s1 = { displayName: "内存崩溃栈分析" };
icon.renderIcon(sink, s1, "");
ok(sink.lastIconSig === "22:内", "建格渲染：sig=hue:glyph", sink.lastIconSig);
ok(setCalls === 1 && textWrites === 1, "建格恰一次写入", `set=${setCalls} text=${textWrites}`);
ok(ico.style.getPropertyValue("--st-ico-h") === "22" && textCur === "内" && ico.dataset.len === "1", "写入 hue/字形/data-len 正确");
icon.renderIcon(sink, s1, "");
ok(setCalls === 1 && textWrites === 1, "同签名重渲染零 DOM 写入", `set=${setCalls} text=${textWrites}`);
const s2 = { displayName: "CI 构建排障" };
icon.renderIcon(sink, s2, "");
ok(sink.lastIconSig === "315:CI" && setCalls === 2 && textWrites === 2, "标题变更 → 签名变更 → 恰一次重写", `sig=${sink.lastIconSig} set=${setCalls} text=${textWrites}`);
ok(textCur === "CI" && ico.dataset.len === "2", "二字形 data-len=2");

/* ============ 6. tier 三档：class 切换机制 + CSS 常量逐值在位（§5.2/§5.7） ============ */
for (const cls of ["st-tier0", "st-tier1", "st-tier2"]) {
  mask.classList.remove("st-tier0", "st-tier1", "st-tier2");
  mask.classList.add(cls);
  const others = ["st-tier0", "st-tier1", "st-tier2"].filter((c) => c !== cls);
  ok(mask.classList.contains(cls) && others.every((c) => !mask.classList.contains(c)), `tier class 切换 ${cls}（互斥）`);
}
mask.className = "st-pmask st-tier0";
ok(mask.classList.contains("st-tier0"), "tier0 态在位（icon 14px / dot 6px / gap 4px 由 CSS 承载）");
const CSS_NEEDLES = [
  ".st-pm-ico{--st-ico-h:215",
  "--st-ico-bg-s:52%;--st-ico-bg-l:24%;--st-ico-fg-s:78%;--st-ico-fg-l:80%",
  ".st-pm-ico[data-len=\"2\"]{font-size:8px}",
  ".st-pmask.st-tier0 .st-pm-ico{width:14px;height:14px;font-size:9px}",
  ".st-pmask.st-tier0 .st-pm-ico[data-len=\"2\"]{font-size:7.5px}",
  ".st-pmask.st-tier2 .st-pm-ico{width:18px;height:18px;border-radius:5px;font-size:11px}",
  ".st-pmask.st-tier2 .st-pm-ico[data-len=\"2\"]{font-size:8.5px}",
  ".st-pmask.st-tier0 .st-pm-head{gap:4px}",
  ".st-pmask.st-tier0 .st-pm-head > .st-pm-dot{width:6px;height:6px}",
  "[data-theme-mode=\"light\"] .st-pm-ico{--st-ico-bg-s:62%;--st-ico-bg-l:90%;--st-ico-fg-s:68%;--st-ico-fg-l:34%}",
];
for (const n of CSS_NEEDLES) ok(icon.ICON_CSS.includes(n), `CSS 常量在位 ${n.slice(0, 44)}…`);

/* ============ 7. 静态接线核查：control-ui.ts 用骨架常量、热路径零新增 icon 写入 ============ */
const cuiSrc = await readFile(path.join(ROOT, "src/control-ui.ts"), "utf8");
ok(cuiSrc.includes("ICON_CSS,"), "MASK_CSS 挂接 ICON_CSS");
ok((cuiSrc.match(/renderIcon\(/g) || []).length === 2, "renderIcon 恰两处调用（建格 + tick 幂等）", `实得 ${(cuiSrc.match(/renderIcon\(/g) || []).length}`);
const maskZone = cuiSrc.indexOf("const MASK_CSS");
const calls = [...cuiSrc.matchAll(/renderIcon\(/g)].map((m) => m.index);
ok(calls.every((i) => i > maskZone), "renderIcon 调用均在蒙版区（不在 relayout/平铺卡区）");
const b0 = cuiSrc.indexOf("function balanceTick");
const b1 = cuiSrc.indexOf("\nfunction ", b0);
const balanceBody = cuiSrc.slice(b0, b1 > b0 ? b1 : undefined);
ok(!balanceBody.includes("renderIcon") && !balanceBody.includes("st-pm-ico"), "balanceTick 热路径零 icon 写入");
ok(cuiSrc.includes("MASK_HEAD_HTML +"), "蒙版骨架 innerHTML 使用 MASK_HEAD_HTML 常量");
ok(!cuiSrc.includes("prefers-color-scheme"), "真机未引入 prefers-color-scheme 兜底（dark 宿主防误翻，见 session-icon.ts 适配②）");

console.log(failed === 0 ? "\nSMOKE: ALL PASS" : `\nSMOKE: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);

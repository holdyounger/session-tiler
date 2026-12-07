import type { ControlUiSession } from "openclaw/plugin-sdk/control-ui";

/* ------------------------------------------------------------------ */
/* 会话身份 Icon（方案 A：标题哈希色 + 字形 tile · 压缩态识别锚点）      */
/* 规格：Docs/session-icon-proposal.md v1.0 §5.3–5.7                   */
/* 参考实现：Docs/workspace-tiler-demo.html（2026-12-07 已验收 demo，   */
/* fnv1a/glyphOf/identOf/renderIcon 与 .st-pm-ico CSS 逐值对齐）        */
/* ------------------------------------------------------------------ */

/** 蒙版头行骨架：身份 icon 插在状态点之后、名称之前（§5.1）。control-ui.ts 建格 innerHTML 使用。 */
export const MASK_HEAD_HTML =
  '<div class="st-pm-head"><span class="st-pm-dot"></span><span class="st-pm-ico" aria-hidden="true"></span><span class="st-pm-name"></span><span class="st-pm-hotkey"></span><span class="st-pm-time"></span></div>';

/**
 * 身份 icon CSS（demo .st-pm-ico 逐值一致）。
 * 与 demo 的两处有意适配（其余逐值相同）：
 * ① tier 选择器：demo 为 .pane.tier0/1/2，真机蒙版 tier class 是 .st-pmask.st-tier0/1/2
 *   （renderMask/maskTick 既有 class，零新增 JS，尺寸纯 CSS 跟随）；
 * ② light 主题：只跟宿主 data-theme-mode 信号（与蒙版底色主题同源）。demo 的
 *   @media (prefers-color-scheme: light) 兜底在真机不引入——宿主 dark + 系统 light 时
 *   media 查询会误翻 icon 字色（dark 蒙版底 + light 字不可读）。
 */
export const ICON_CSS = [
  /* 身份 icon：JS 仅写 --st-ico-h 一个变量（哈希 hue）；双主题常量 §5.3；永不动画（§4 层次表） */
  ".st-pm-ico{--st-ico-h:215;--st-ico-bg-s:52%;--st-ico-bg-l:24%;--st-ico-fg-s:78%;--st-ico-fg-l:80%;flex:none;width:16px;height:16px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;line-height:1;letter-spacing:-0.02em;user-select:none;background:hsl(var(--st-ico-h) var(--st-ico-bg-s) var(--st-ico-bg-l));color:hsl(var(--st-ico-h) var(--st-ico-fg-s) var(--st-ico-fg-l))}",
  ".st-pm-ico[data-len=\"2\"]{font-size:8px}",
  /* tier 三档尺寸 14/16/18（§5.2） */
  ".st-pmask.st-tier0 .st-pm-ico{width:14px;height:14px;font-size:9px}",
  ".st-pmask.st-tier0 .st-pm-ico[data-len=\"2\"]{font-size:7.5px}",
  ".st-pmask.st-tier2 .st-pm-ico{width:18px;height:18px;border-radius:5px;font-size:11px}",
  ".st-pmask.st-tier2 .st-pm-ico[data-len=\"2\"]{font-size:8.5px}",
  /* tier0 特例（§5.7 算账）：行 gap 6→4、dot 8→6——40px 地板名称归零、icon 完整不裁切 */
  ".st-pmask.st-tier0 .st-pm-head{gap:4px}",
  ".st-pmask.st-tier0 .st-pm-head > .st-pm-dot{width:6px;height:6px}",
  /* light 主题常量：宿主 data-theme-mode=light（适配②，见上） */
  "[data-theme-mode=\"light\"] .st-pm-ico{--st-ico-bg-s:62%;--st-ico-bg-l:90%;--st-ico-fg-s:68%;--st-ico-fg-l:34%}",
].join("\n");

/** 真机身份标题链：与 sessionTitle 同源但**不含 key 兜底**——key 是会话路由非人类可读标题，
 *  按 §5.5 回退链把空标题交给 agentId，最后落默认（hue 215 + "S"）。 */
function identityTitle(s: ControlUiSession): string {
  return (s.displayName || s.label || s.derivedTitle || s.autoLabel || "").trim();
}

/** FNV-1a 32 位：无依赖、确定性、Math.imul 防溢出；UTF-16 code unit 口径与 demo 逐值一致。 */
export function fnv1a(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

const HAN_LIKE = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;

/** 字形：表意/音节文字（汉/假名/谚文）取首字；拉丁/数字取首二字大写；跳过符号/emoji；全空回退 "S"（§5.4）。 */
export function glyphOf(src: string): string {
  if (!src) return "S";
  const m = src.match(/[\p{L}\p{N}]/gu);
  if (!m) return "S";
  if (HAN_LIKE.test(m[0])) return m[0];
  return m.length >= 2 && !HAN_LIKE.test(m[1]) ? (m[0] + m[1]).toUpperCase() : m[0].toUpperCase();
}

/** hue 禁带避让：语义色带（红 0±20 / 琥珀 40±20 / 绿 120±20）推到最近带外（PM 搁置禁带项 v1 启用，
 *  红=err/琥珀=reply/绿=work 语义专属；demo workspace-tiler-demo.html remapHue 逐值一致）。 */
function remapHue(h: number): number {
  const bands: Array<[number, number]> = [[0, 20], [40, 20], [120, 20]];
  for (const [c, half] of bands) {
    let d = Math.abs(h - c);
    d = Math.min(d, 360 - d);
    if (d < half) {
      const cw = h < c || h - c > 180 ? c - half : c + half;
      h = ((cw % 360) + 360) % 360;
    }
  }
  return h;
}

/** 身份：字形=标题（语义识别）标题→agentId；hue=sessionKey 优先（同 session 恒色）key→标题→agentId，
 *  经 remapHue 避让语义色带；全空回退默认 hue 215 + "S"（§5.3/§5.5，demo identOf 同构）。 */
export function identOf(s: ControlUiSession | null, fallbackTitle: string): { hue: number; glyph: string } {
  const title = s ? identityTitle(s) : fallbackTitle.trim();
  const glyphSrc = title || (s?.agentId ?? "").trim();
  const hueSrc = (s?.key || title || (s?.agentId ?? "")).trim();
  return { hue: hueSrc ? remapHue(fnv1a(hueSrc) % 360) : 215, glyph: glyphOf(glyphSrc) };
}

/** icon 渲染载体：蒙版记录持有元素与独立签名——与 lastBadgeSig/lastMaskSig 同机制（§5.6）。 */
export type IconSink = { icoEl: HTMLElement; lastIconSig: string };

/** 渲染：独立签名 hue:glyph 幂等，签名不变零 DOM 写入；tier 尺寸由 CSS class 承载，永不在此写（§5.6）。 */
export function renderIcon(sink: IconSink, s: ControlUiSession | null, fallbackTitle: string): void {
  const { hue, glyph } = identOf(s, fallbackTitle);
  const sig = hue + ":" + glyph;
  if (sink.lastIconSig === sig) return;
  sink.lastIconSig = sig;
  sink.icoEl.style.setProperty("--st-ico-h", String(hue));
  sink.icoEl.textContent = glyph;
  sink.icoEl.dataset.len = glyph.length > 1 ? "2" : "1";
}

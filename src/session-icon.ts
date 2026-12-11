import type { ControlUiSession } from "openclaw/plugin-sdk/control-ui";
import { layerOff, profSpan } from "./prof.js";

/* ------------------------------------------------------------------ */
/* 会话身份 Icon（方案 A：标题哈希色 + 字形 tile · 压缩态识别锚点）      */
/* 规格：Docs/session-icon-proposal.md v1.0 §5.3–5.7                   */
/* 参考实现：Docs/workspace-tiler-demo.html（2026-12-07 已验收 demo，   */
/* fnv1a/glyphOf/identOf/renderIcon 与 .st-pm-ico CSS 逐值对齐）        */
/* ------------------------------------------------------------------ */

/** 蒙版头行骨架：身份 icon 插在状态点之后、名称之前（§5.1）。control-ui.ts 建格 innerHTML 使用。 */
export const MASK_HEAD_HTML =
  '<div class="st-pm-head"><span class="st-pm-dot"></span><span class="st-pm-ring" aria-hidden="true"></span><span class="st-pm-ico" aria-hidden="true"></span><span class="st-pm-name"></span><span class="st-pm-hotkey"></span><span class="st-pm-time"></span></div>';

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
  /* 身份 icon 容器：JS 仅写 --st-ico-h 一个变量（哈希 hue）；双元素（字形药丸+序号方块）gap 4px；永不动画（§4 层次表） */
  ".st-pm-ico{--st-ico-h:215;--st-ico-bg-s:52%;--st-ico-bg-l:24%;--st-ico-fg-s:78%;--st-ico-fg-l:80%;flex:none;display:inline-flex;align-items:center;gap:7px;line-height:1;user-select:none}",
  /* 彩色字形药丸（类别 + 色彩记忆）：demo .st-ico-glyph 逐值；s/l 经 var 消费（适配③，见下） */
  ".st-ico-glyph{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:8px;box-sizing:border-box;font-size:10px;font-weight:600;letter-spacing:-0.02em;background:hsl(var(--st-ico-h) var(--st-ico-bg-s) var(--st-ico-bg-l));color:hsl(var(--st-ico-h) var(--st-ico-fg-s) var(--st-ico-fg-l))}",
  /* 彩色数字方块（个体身份 + 热键位，与药丸同 session 恒色同色系）：demo .st-ico-num 逐值 */
  ".st-ico-num{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 3px;border-radius:8px;box-sizing:border-box;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:10px;font-weight:600;background:hsl(var(--st-ico-h) var(--st-ico-bg-s) calc(var(--st-ico-bg-l) + 7%));color:hsl(var(--st-ico-h) var(--st-ico-fg-s) var(--st-ico-fg-l))}",
  "/* 数字方块前置描边（fold-badge v1 小M 拍板形态，2026-12-08）：半透明蓝不挑主题 */",
  ".st-ico-num{box-shadow:0 0 0 1px rgba(79,140,255,.55)}",
  /* tier 三档尺寸 14/18（§5.2）：demo tier0/tier2 逐值 */
  ".st-pmask.st-tier0 .st-ico-glyph{height:14px;min-width:14px;font-size:8px;padding:0 3px}",
  ".st-pmask.st-tier0 .st-ico-num{height:14px;min-width:14px;font-size:9px;padding:0 2px}",
  ".st-pmask.st-tier2 .st-ico-glyph{height:18px;min-width:18px;font-size:11px}",
  ".st-pmask.st-tier2 .st-ico-num{height:18px;min-width:18px;font-size:11px}",
  /* 数字方块全档位统一显示（2026-12-07 21:4x 小M 反馈「横屏没有数字 icon」）：原 rich/richv/st-h 隐藏规则撤销——
     与常规档「方块+角标双显」既有形态对齐；hotkey 角标保留（right-aligned Ctrl+Alt+N 全文） */,
  /* tier0 特例（§5.7 算账）：行 gap 6→4、dot 8→6——40px 地板名称归零、icon 完整不裁切 */
  ".st-pmask.st-tier0 .st-pm-head{gap:4px}",
  ".st-pmask.st-tier0 .st-pm-head > .st-pm-dot{width:6px;height:6px}",
  /* light 主题常量：宿主 data-theme-mode=light（适配②，见上）。适配③：demo 字形/方块 bg/color 为字面值
     （52%/24%/78%/80%）、其 light 覆写为死变量；真机改经 var 消费（字面值即 dark 默认），light 接线保持可用 */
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

/* ---- session 列表数字徽章（窗格↔列表双向对应，demo .st-hud-num 逐值一致） ---- */

/** 列表徽章 CSS：与窗格数字方块同色系（同 session 恒色），色相由行根 --st-ico-h 承载。 */
export const LIST_BADGE_CSS = [
  ".st-hud-num{display:inline-flex;align-items:center;justify-content:center;min-width:14px;height:14px;padding:0 2px;border-radius:4px;box-sizing:border-box;flex:none;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:9px;font-weight:600;background:hsl(var(--st-ico-h,215) 52% 24%);color:hsl(var(--st-ico-h,215) 78% 80%)}",
].join("\n");

/** 列表徽章运行时：update 推送同源序号/色相（spatialSlots 序号 + sessionKey 恒色），dispose 清理。 */
export type ListBadgeRuntime = { update(entries: Array<{ key: string; seq: number; hue: number }>): void; dispose(): void };

/** 宿主侧边栏 session 行数字徽章装饰器（参考 startMaskLayer 挂载/清理模式）。
 *  行↔会话匹配：宿主行根元素 data-session-key 精确匹配（2026.12.3 宿主 bundle 实证：
 *  .sidebar-recent-session 根携 data-session-key，精确性强于 assignByTitles 标题匹配；
 *  序号侧仍消费与蒙版/hotkey 同源的 spatialSlots 结果，同源同值不变）。
 *  MutationObserver 跟随宿主重渲染（分组展开/行重建）；徽章是行子元素，行销毁时随行移除。 */
export function startListBadgeLayer(doc: Document): ListBadgeRuntime {
  const ROW_SEL = ".sidebar-recent-session[data-session-key]";
  const BADGE_CLS = "st-hud-num";
  const styleEl = doc.createElement("style");
  styleEl.id = "st-list-badge-css";
  styleEl.textContent = LIST_BADGE_CSS;
  doc.head.append(styleEl);
  let entries: Array<{ key: string; seq: number; hue: number }> = [];
  let raf = 0;
  const decorateInner = (): void => {
    raf = 0;
    const byKey = new Map(entries.map((e) => [e.key, e] as const));
    doc.querySelectorAll<HTMLElement>(ROW_SEL).forEach((row) => {
      const key = (row.getAttribute("data-session-key") ?? row.getAttribute("data-catalog-session-key") ?? "").trim();
      if (!key) return;
      const e = byKey.get(key);
      let badge = row.querySelector<HTMLElement>(":scope > ." + BADGE_CLS);
      if (!e) {
        if (badge) badge.remove(); // 会话无窗格/无序号 → 摘除徽章
        return;
      }
      if (!badge) {
        badge = doc.createElement("span");
        badge.className = BADGE_CLS;
        row.prepend(badge);
      }
      const sig = e.seq + ":" + e.hue;
      if (badge.dataset.stHudSig === sig) return; // 签名幂等：零多余写入
      badge.dataset.stHudSig = sig;
      badge.style.setProperty("--st-ico-h", String(e.hue));
      badge.textContent = String(e.seq);
    });
    // 孤儿兑底清理：结构变更窗口期残留的游离徽章
    doc.querySelectorAll<HTMLElement>("." + BADGE_CLS).forEach((b) => {
      if (!b.closest(ROW_SEL)) b.remove();
    });
  };
  const decorate = (): void => profSpan("listBadge", decorateInner);
  const schedule = (): void => {
    if (raf) return;
    const w = doc.defaultView;
    raf = w && w.requestAnimationFrame ? w.requestAnimationFrame(() => decorate()) : (w as unknown as { setTimeout: (f: () => void, t: number) => number }).setTimeout(decorate, 80);
  };
  const scope = doc.querySelector(".sidebar-recent-sessions") ?? doc.body;
  const MO = (doc.defaultView as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver ?? globalThis.MutationObserver;
  const obs = new MO(schedule);
  obs.observe(scope, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-session-key", "data-catalog-session-key"] });
  schedule(); // 首轮装饰（存量行）
  return {
    update(next) {
      entries = next;
      schedule(); // 序号/布局变化不经侧栏 DOM，需主动推送重装饰
    },
    dispose() {
      if (raf && doc.defaultView?.cancelAnimationFrame) doc.defaultView.cancelAnimationFrame(raf);
      raf = 0;
      obs.disconnect();
      doc.querySelectorAll<HTMLElement>("." + BADGE_CLS).forEach((b) => b.remove());
      styleEl.remove();
    },
  };
}

/** 渲染：双元素（字形药丸=类别 + 序号方块=个体身份/热键位）；独立签名 hue:glyph:seq 幂等，
 *  签名不变零 DOM 写入；tier 尺寸/撞位隐藏由 CSS class 承载，永不在此写（§5.6，demo renderIcon 同构）。 */
export function renderIcon(sink: IconSink, s: ControlUiSession | null, fallbackTitle: string, seq = ""): void {
  if (layerOff("disableIcon")) return; // prof: A/B 关层——icon 装饰器零写入
  profSpan("renderIcon", () => renderIconInner(sink, s, fallbackTitle, seq));
}

function renderIconInner(sink: IconSink, s: ControlUiSession | null, fallbackTitle: string, seq = ""): void {
  const { hue, glyph } = identOf(s, fallbackTitle);
  const sig = hue + ":" + glyph + ":" + seq;
  if (sink.lastIconSig === sig) return;
  sink.lastIconSig = sig;
  sink.icoEl.style.setProperty("--st-ico-h", String(hue));
  sink.icoEl.innerHTML = '<span class="st-ico-num">' + (seq || "?") + "</span>" +
    (glyph ? '<span class="st-ico-glyph">' + glyph + "</span>" : "");
  const t = s ? identityTitle(s) : fallbackTitle.trim();
  if (t) sink.icoEl.title = "#" + (seq || "?") + " " + t;
}

/**
 * @file 用户消息定位 tick——宿主 chat-position-rail 注入层（REQ-20261207-user-msg-minimap）
 * @author holdyounger
 * @date 2026-12-07
 * @brief 在宿主 chat-position-rail 的 virtual-space 内注入用户消息 tick（主题色），
 *        槽位由「宿主 marker ↔ 消息元素 offset」标定曲线线性插值得出，自动跟随宿主窗口滚动。
 *
 * 机制（2026-12-07 宿主 bundle + 活页实证）：
 * - 宿主 marker：button.chat-position-rail__marker（position:absolute，top=槽位×10px，
 *   data-position-marker-id=消息 id），tick 形态 span.chat-position-rail__tick（8×2px，currentColor）。
 * - marks 容器自带滚动窗口（overflow:auto），virtual-space 高度=marker 数×10px——
 *   注入其内的绝对定位子节点自动跟随宿主窗口平移，无需自行同步滚动。
 * - 用户消息识别：.chat-group 内含 .chat-avatar.user（宿主头像按 role 标类 user/tool/other）。
 * - 唯一视觉差异（小M 2026-12-07 拍板）：用户 tick 用主题色，agent tick 保持宿主原样。
 *
 * 约束：
 * - 不改宿主源码、不动宿主自有 marker（只读其槽位做标定）。
 * - 宿主 SolidJS 重渲染可能移除外来节点——MutationObserver 监听 virtual-space，
 *   缺失即重注入，槽位变化即重算。
 */

/** 标定点：宿主 marker 的消息文档偏移 ↔ rail 内槽位像素 */
export interface RailCalibrationPoint {
  /** 消息元素在 thread 滚动内容中的文档偏移（px，含 scrollTop 修正） */
  offset: number;
  /** 宿主 marker 在 virtual-space 内的槽位像素（index×10） */
  top: number;
}

/** 单个用户 tick 的注入载荷 */
export interface UserTickPlan {
  /** 消息 id（data-message-id） */
  id: string;
  /** rail 内槽位像素（virtual-space 内绝对 top） */
  top: number;
  /** 预览摘要（消息纯文本前 120 字） */
  excerpt: string;
  /** 消息时间戳文本（若有） */
  time?: string;
}

/** 预览摘要截取长度 */
export const EXCERPT_LEN = 120;

/**
 * 纯文本摘要：剥离多余空白并截断
 * @param raw 元素原始文本
 * @returns 预览摘要（≤120 字）
 */
import { profSpan } from "./prof.js";

export function excerptOf(raw: string): string {
  const flat = raw.replace(/\s+/g, " ").trim();
  return flat.length > EXCERPT_LEN ? flat.slice(0, EXCERPT_LEN) + "…" : flat;
}

/**
 * 计算用户 tick 的槽位像素：按标定曲线线性插值，端点外钳制
 * @param calibration 标定点（offset 升序；调用方保证）
 * @param offset 用户消息文档偏移
 * @returns 槽位像素（virtual-space 内绝对 top）；无标定点时返回 null（无从锚定）
 */
export function computeUserTickTop(
  calibration: RailCalibrationPoint[],
  offset: number,
): number | null {
  if (calibration.length === 0) return null;
  if (offset <= calibration[0].offset) return calibration[0].top;
  const last = calibration[calibration.length - 1];
  if (offset >= last.offset) return last.top;
  for (let i = 0; i < calibration.length - 1; i++) {
    const a = calibration[i];
    const b = calibration[i + 1];
    if (offset >= a.offset && offset <= b.offset) {
      if (b.offset === a.offset) return a.top;
      const frac = (offset - a.offset) / (b.offset - a.offset);
      return a.top + frac * (b.top - a.top);
    }
  }
  return last.top;
}

/**
 * 从 thread 滚动容器收集标定点：宿主 marker 的消息 id → 消息元素文档偏移
 * @param scroller thread 滚动容器（.chat-thread）
 * @param markerIds 宿主 marker 的 data-position-marker-id 列表（槽位序）
 * @param markerTops 对应槽位像素列表（与 markerIds 等长同序）
 * @returns 标定点列表（offset 升序；无法映射的 marker 跳过）
 */
export function buildCalibration(
  scroller: HTMLElement,
  markerIds: string[],
  markerTops: number[],
): RailCalibrationPoint[] {
  const scrollerTop = scroller.getBoundingClientRect().top;
  const points: RailCalibrationPoint[] = [];
  markerIds.forEach((id, i) => {
    if (!id) return;
    const msgEl = scroller.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
    if (!msgEl) return;
    const offset =
      msgEl.getBoundingClientRect().top - scrollerTop + scroller.scrollTop;
    points.push({ offset, top: markerTops[i] });
  });
  points.sort((a, b) => a.offset - b.offset);
  return points;
}

/** rail 增强会话内部状态 */
interface RailEnhancerState {
  rail: HTMLElement;
  scroller: HTMLElement;
  injected: Map<string, HTMLButtonElement>;
  observers: (MutationObserver | ResizeObserver)[];
  disposed: boolean;
  recalcScheduled: boolean;
}

/** 全局预览卡（单例，随层创建） */
let previewEl: HTMLElement | null = null;

/**
 * 创建/获取共享预览卡（宿主预览只服务宿主 marker，用户 tick 用自有轻量卡）
 * @param doc 文档对象
 * @returns 预览卡元素（fixed 定位）
 */
function ensurePreview(doc: Document): HTMLElement {
  if (previewEl && previewEl.isConnected) return previewEl;
  const el = doc.createElement("div");
  el.className = "st-user-rail-preview";
  el.setAttribute("role", "tooltip");
  doc.body.appendChild(el);
  previewEl = el;
  return el;
}

/**
 * 定位并显示预览卡（贴 tick 左侧，空间不足翻右侧，垂直钳制视口内）
 * @param doc 文档对象
 * @param who 标题（如「用户提问 #3」）
 * @param text 摘要文本
 * @param tickEl 锚定 tick 按钮
 */
function showPreview(doc: Document, who: string, text: string, tickEl: HTMLElement): void {
  const el = ensurePreview(doc);
  el.innerHTML = "";
  const head = doc.createElement("div");
  head.className = "st-urp-head";
  head.textContent = who;
  const body = doc.createElement("div");
  body.className = "st-urp-body";
  body.textContent = text;
  el.appendChild(head);
  el.appendChild(body);
  el.classList.add("show");
  const pr = el.getBoundingClientRect();
  const tr = tickEl.getBoundingClientRect();
  const left = tr.left >= pr.width + 16 ? tr.left - pr.width - 12 : tr.right + 12;
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(60, Math.min(window.innerHeight - pr.height - 20, tr.top + tr.height / 2 - pr.height / 2))}px`;
}

/** 隐藏预览卡 */
function hidePreview(): void {
  previewEl?.classList.remove("show");
}

/**
 * 层样式：一次注入（用户 tick 主题色 + hover 反馈 + 预览卡）
 * @param doc 文档对象
 */
function ensureLayerCss(doc: Document): void {
  if (doc.getElementById("st-user-rail-css")) return;
  const style = doc.createElement("style");
  style.id = "st-user-rail-css";
  style.textContent = `
.st-user-rail-tick{color:var(--st-user-tick-color,#4f9cf9)}
.st-user-rail-tick .chat-position-rail__tick{box-shadow:0 0 4px color-mix(in srgb,var(--st-user-tick-color,#4f9cf9) 55%,transparent)}
.st-user-rail-tick:hover .chat-position-rail__tick,.st-user-rail-tick:focus-visible .chat-position-rail__tick{width:12px}
.st-user-rail-preview{position:fixed;z-index:60;width:250px;background:#202a38;border:1px solid var(--st-user-tick-color,#4f9cf9);border-radius:10px;padding:10px 12px;font-size:12.5px;color:var(--text,#d7dee8);box-shadow:0 6px 22px rgba(0,0,0,.5);display:none}
.st-user-rail-preview.show{display:block}
.st-user-rail-preview .st-urp-head{display:flex;justify-content:space-between;color:var(--accent,var(--st-user-tick-color,#7ab8ff));font-size:11px;margin-bottom:4px}
.st-user-rail-preview .st-urp-body{max-height:96px;overflow:hidden}
`;
  doc.head.appendChild(style);
}

/**
 * 读取宿主 marker 槽位几何：id 列表 + 槽位像素列表
 * @param rail rail 根元素
 * @returns {ids, tops}（槽位序）；无 marker 时两列表为空
 */
function readHostMarkers(rail: HTMLElement): { ids: string[]; tops: number[] } {
  const btns = [
    ...rail.querySelectorAll<HTMLElement>("button.chat-position-rail__marker"),
  ].filter((b) => !b.classList.contains("st-user-rail-tick"));
  const ids: string[] = [];
  const tops: number[] = [];
  btns.forEach((b) => {
    const id = b.dataset.positionMarkerId ?? "";
    const top = parseFloat(b.style.top || "0");
    if (!Number.isNaN(top)) {
      ids.push(id);
      tops.push(top);
    }
  });
  return { ids, tops };
}

/**
 * 收集用户消息元素（含 .chat-avatar.user 的 .chat-group 内的 data-message-id 节点）
 * @param scroller thread 滚动容器
 * @returns 用户消息元素列表（文档序）
 */
function collectUserMessages(scroller: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const groups = scroller.querySelectorAll<HTMLElement>(".chat-group");
  groups.forEach((g) => {
    if (!g.querySelector(".chat-avatar.user")) return;
    out.push(...g.querySelectorAll<HTMLElement>("[data-message-id]"));
  });
  return out;
}

/**
 * 单个 rail 的增强会话：标定→注入→事件→观察宿主变化重算
 * @param rail rail 根元素（.chat-position-rail）
 * @returns dispose（解除观察、移除注入节点）
 */
function enhanceRail(rail: HTMLElement): () => void {
  const doc = rail.ownerDocument;
  const scroller = rail.closest<HTMLElement>(".chat-thread");
  if (!scroller) return () => {};
  const state: RailEnhancerState = {
    rail,
    scroller,
    injected: new Map(),
    observers: [],
    disposed: false,
    recalcScheduled: false,
  };

  const recalcInner = (): void => {
    if (state.disposed) return;
    const vs = rail.querySelector<HTMLElement>(
      ".chat-position-rail__virtual-space",
    );
    if (!vs) return;
    const { ids, tops } = readHostMarkers(rail);
    if (ids.length === 0) {
      /* 宿主无 marker：清空注入（无从锚定，且与宿主空态一致） */
      state.injected.forEach((n) => n.remove());
      state.injected.clear();
      return;
    }
    const calibration = buildCalibration(scroller, ids, tops);
    const users = collectUserMessages(scroller);
    const scrollerTop = scroller.getBoundingClientRect().top;
    const seen = new Set<string>();
    users.forEach((msgEl, idx) => {
      const id = msgEl.dataset.messageId ?? `idx-${idx}`;
      const offset =
        msgEl.getBoundingClientRect().top - scrollerTop + scroller.scrollTop;
      const top = computeUserTickTop(calibration, offset);
      if (top === null) return;
      seen.add(id);
      let btn = state.injected.get(id);
      if (!btn || !btn.isConnected) {
        btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "chat-position-rail__marker st-user-rail-tick";
        const tick = doc.createElement("span");
        tick.className = "chat-position-rail__tick";
        tick.setAttribute("aria-hidden", "true");
        btn.appendChild(tick);
        btn.addEventListener("click", () => {
          const target = Math.max(
            0,
            msgEl.getBoundingClientRect().top -
              scrollerTop +
              scroller.scrollTop -
              scroller.clientHeight / 2,
          );
          scroller.scrollTo({ top: target, behavior: "smooth" });
          hidePreview();
        });
        btn.addEventListener("mouseenter", () => {
          const label = `用户提问 #${idx + 1}`;
          const time =
            msgEl.querySelector<HTMLElement>("[class*=time],[class*=meta]")?.textContent?.trim() ??
            "";
          showPreview(doc, label, excerptOf(msgEl.textContent ?? ""), btn!);
          void time;
        });
        btn.addEventListener("mouseleave", hidePreview);
        btn.addEventListener("focus", () => {
          showPreview(doc, `用户提问 #${idx + 1}`, excerptOf(msgEl.textContent ?? ""), btn!);
        });
        btn.addEventListener("blur", hidePreview);
        vs.appendChild(btn);
        state.injected.set(id, btn);
      }
      btn.dataset.positionMarkerId = id;
      btn.style.top = `${top}px`;
      btn.setAttribute(
        "aria-label",
        `用户提问 #${idx + 1}：${excerptOf(msgEl.textContent ?? "")}`,
      );
    });
    /* 用户消息已消失（会话切换/重载）→ 移除残留注入 */
    state.injected.forEach((node, id) => {
      if (!seen.has(id)) {
        node.remove();
        state.injected.delete(id);
      }
    });
  };
  const recalc = (): void => profSpan("userRail", recalcInner);

  const schedule = (): void => {
    if (state.recalcScheduled) return;
    state.recalcScheduled = true;
    requestAnimationFrame(() => {
      state.recalcScheduled = false;
      recalc();
    });
  };

  /* 宿主重渲染/会话内容变化 → 重算（offsetTop 只随内容变化，不随滚动，无需 scroll 监听） */
  const vs = rail.querySelector(".chat-position-rail__virtual-space");
  const mo = new MutationObserver(schedule);
  if (vs) mo.observe(vs, { childList: true, attributes: true, subtree: true });
  mo.observe(scroller, { childList: true, subtree: true });
  const ro = new ResizeObserver(schedule);
  ro.observe(scroller);
  state.observers.push(mo, ro);
  scroller.addEventListener("mouseleave", hidePreview);
  doc.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") hidePreview();
  });
  schedule();
  return () => {
    state.disposed = true;
    state.observers.forEach((o) => o.disconnect());
    state.injected.forEach((n) => n.remove());
    state.injected.clear();
    hidePreview();
  };
}

/**
 * 启动用户消息定位 tick 注入层
 * @brief 文档级发现 .chat-position-rail（含 split/close 生命周期），逐 rail 增强；
 *        rail 退出 DOM 自动清理。重复调用安全（单例守卫）。
 * @returns dispose（解除全部观察与注入）
 */
export function startUserRailLayer(): () => void {
  const doc = document;
  if ((doc as Document & { __stUserRail?: boolean }).__stUserRail) {
    return () => {};
  }
  (doc as Document & { __stUserRail?: boolean }).__stUserRail = true;
  ensureLayerCss(doc);
  const states = new Map<HTMLElement, () => void>();
  let pending = false;
  const scan = (): void => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      /* 清理已退出 DOM 的 rail */
      states.forEach((dispose, rail) => {
        if (!rail.isConnected) {
          dispose();
          states.delete(rail);
        }
      });
      /* 发现新 rail（未增强过） */
      doc.querySelectorAll<HTMLElement>(".chat-position-rail").forEach((rail) => {
        if (states.has(rail)) return;
        const dispose = enhanceRail(rail);
        if (dispose) states.set(rail, dispose);
      });
    });
  };
  const mo = new MutationObserver(scan);
  mo.observe(doc.documentElement, { childList: true, subtree: true });
  scan();
  return () => {
    mo.disconnect();
    states.forEach((dispose) => dispose());
    states.clear();
    (doc as Document & { __stUserRail?: boolean }).__stUserRail = false;
  };
}

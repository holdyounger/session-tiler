/**
 * @file 会话窗格快捷键快速切换（REQ-20261206-pane-hotkey）
 * @author holdyounger
 * @date 2026-12-06
 * @brief Ctrl+Alt+1..9 按优先级队列排名聚焦窗格；输入框打字零干扰。
 *
 * 设计约束（spec §4 绝对不能发生）：
 * - 不修改宿主布局，只切焦点（选中态）；
 * - 不注册系统/浏览器全局拦截——调用方在插件上下文 addEventListener(capture)；
 * - 数字超出排名数、输入框打字、缺修饰键时一律 "ignored" 零副作用。
 */

/** 宿主能力注入（依赖倒置：便于 happy-dom 单测与 control-ui 接线解耦）。 */
export type HotkeyDeps = {
  /** 优先级队列排名（与 HUD/蒙版同源同序），前 9 名可被快捷键命中 */
  getRanked: () => readonly { key: string }[];
  /** 当前宿主选中会话 key */
  getSelectedKey: () => string;
  /** 会话 key → 所在窗格 DOM（未打开时返回 null） */
  getPaneBySession: (key: string) => HTMLElement | null;
  /** 激活窗格（宿主选中态切换；由接线层决定 open/事件派发实现） */
  activatePane: (el: HTMLElement) => void;
  /** 会话未在任何窗格打开时的回退：以宿主 open 语义聚焦/打开 */
  openSession: (s: { key: string }) => void;
  /** 宿主 document（isTextTarget 判定用） */
  document: Document;
};

export type HotkeyResult = "activated" | "opened" | "ignored";

const TEXT_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/** 输入场景判定：文本控件或 contentEditable 内时快捷键必须让位。 */
function isTextTarget(target: EventTarget | null, doc: Document): boolean {
  const View = doc.defaultView;
  if (!View || !(target instanceof View.HTMLElement)) return true; // 未知宿主对象：保守让位
  const el = target as HTMLElement;
  if (TEXT_TAGS.has(el.tagName)) return true;
  return el.isContentEditable === true;
}

/**
 * 处理一次 keydown：命中 Ctrl+Alt+<1..9> 时切换到排名对应会话的窗格。
 * @param ev keydown 事件（target 用于输入场景判定）
 * @param deps 宿主能力注入
 * @returns activated=聚焦窗格 / opened=回退打开 / ignored=不响应
 */
export function handleHotkey(ev: KeyboardEvent, deps: HotkeyDeps): HotkeyResult {
  if (!ev.ctrlKey || !ev.altKey) return "ignored";
  if (!/^[1-9]$/.test(ev.key)) return "ignored";
  if (isTextTarget(ev.target, deps.document)) return "ignored";

  const rank = parseInt(ev.key, 10); // 1..9
  const ranked = deps.getRanked();
  const target = ranked[rank - 1];
  if (!target) return "ignored"; // 超出当前排名数：静默无操作

  const pane = deps.getPaneBySession(target.key);
  if (pane) {
    deps.activatePane(pane);
    return "activated";
  }
  deps.openSession(target);
  return "opened";
}

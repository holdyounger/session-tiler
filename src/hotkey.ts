/**
 * @file 会话窗格快捷键快速切换（REQ-20261206-pane-hotkey → REQ-20261207-spatial-hotkey）
 * @author holdyounger
 * @date 2026-12-07
 * @brief Ctrl+Alt+1..9 按空间坐标固定绑定聚焦窗格：左上=1、右下=N（列优先扫描）。
 *
 * 生效范围（小M 2026-12-06 BUG1 拍板）：Ctrl+Alt+数字 是组合键，不产生文本输入，
 * 在任何上下文（含输入框打字中）均响应——无输入干扰排除逻辑。
 * REQ-20261207（小M 2026-12-07 拍板「按坐标顺序排序」）：编号改空间固定绑定，
 * 与窗格大小、优先级队列排名无关；布局结构不变则编号永不变（肌肉记忆稳定），
 * 布局增删窗格时编号按新几何重算。
 */

/** 空间排序输入：窗格几何位置（视口坐标） */
export type SpatialCell = { left: number; top: number };

/** 同列判定容差（px）：left 差小于此值视为同一列，列内按 top 排 */
export const COLUMN_TOLERANCE_PX = 32;

/**
 * 空间列优先排序：先按列（left 升序），同列内按行（top 升序）；左上第一、右下最后。
 * @param cells 窗格集合（含几何坐标）
 * @returns 排序后的新数组（不改入参；编号 = 索引 + 1）
 */
export function spatialOrder<T extends SpatialCell>(cells: readonly T[]): T[] {
  return [...cells].sort((a, b) => {
    if (Math.abs(a.left - b.left) < COLUMN_TOLERANCE_PX) return a.top - b.top;
    return a.left - b.left;
  });
}

/** 空间槽位：编号 n 对应的窗格（会话 key + DOM 引用） */
export type HotkeySlot = { key: string; el: HTMLElement };

/** 宿主能力注入（依赖倒置：便于 happy-dom 单测与 control-ui 接线解耦）。 */
export type HotkeyDeps = {
  /** 空间槽位查询：编号 n（1..9）→ 该位置窗格；编号超出窗格数返回 null */
  getSlot: (n: number) => HotkeySlot | null;
  /** 激活窗格（宿主选中态切换；由接线层决定 open/事件派发实现） */
  activatePane: (el: HTMLElement) => void;
};

export type HotkeyResult = "activated" | "ignored";

/**
 * 处理一次 keydown：命中 Ctrl+Alt+<1..9> 时聚焦对应空间编号的窗格。
 * @param ev keydown 事件（全上下文响应，含输入框打字中）
 * @param deps 宿主能力注入
 * @returns activated=聚焦窗格 / ignored=不响应（缺修饰键或编号无对应窗格）
 */
export function handleHotkey(ev: KeyboardEvent, deps: HotkeyDeps): HotkeyResult {
  if (!ev.ctrlKey || !ev.altKey) return "ignored";
  if (!/^[1-9]$/.test(ev.key)) return "ignored";

  const n = parseInt(ev.key, 10); // 1..9
  const slot = deps.getSlot(n);
  if (!slot) return "ignored"; // 超出窗格数：静默无操作

  deps.activatePane(slot.el);
  return "activated";
}

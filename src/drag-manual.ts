/**
 * @file 手动拖拽尺寸 vs 自动调衡共存——手动态状态机（REQ-20261208-drag-resize）
 * @author holdyounger
 * @date 2026-12-08
 * @brief 拖拽分割条时插件全面停写（跟手），松手后进入手动态 latch（绑定当前聚焦），
 *        聚焦变化或窗格结构变化时 latch 清除、自动调衡全量重算。
 *
 * 机制依据（Docs/REQ-20261208-drag-resize/调研二轮-带来源.md）：
 * - 宿主 divider 派发 resize-start/resize-end CustomEvent（bubbles+composed）→ document 级可听；
 * - 三层覆盖源：插件 balanceTick !important 写、列宽管理器重写、宿主 fork 快照重建按旧 state 还原
 *   （宿主侧缺陷由 fork 补丁 53ad9a013 修复，本模块只管插件侧停写/恢复）。
 *
 * 小M 2026-12-08 拍板（spec-plan-聚焦域手动.md）：
 * - D2 粒度：拖拽期停写该 view（实现最简）
 * - D3 退出：聚焦变化 OR 结构变化（1a 语义）
 * - D5 持久化：不做（重启回自动）
 * - D8 拖拽期摘 st-balance-on 同时禁过渡（跟手）
 */

/** 手动态/拖拽期共享状态（balanceTick 与事件接线共用同一单例） */
export interface DragManualState {
  /** divider 拖拽帧窗口（resize-start..resize-end） */
  dragging: boolean;
  /** 手动态 latch 绑定的 split view（undefined=未 latch） */
  latchView: unknown | null;
  /** latch 时的聚焦会话 key */
  latchFocusKey: string | null;
  /** latch 时的窗格数（结构变化检测） */
  latchCells: number;
}

/** balanceTick 当帧观测 */
export interface DragManualObs {
  /** 当前 split view 元素（null=无视图） */
  view: unknown | null;
  /** 当前聚焦会话 key */
  focusKey: string | null;
  /** 当前窗格数 */
  cells: number;
}

/** 门禁决策 */
export interface GateDecision {
  /** true=插件本帧停写（拖拽期/手动态） */
  suspend: boolean;
  /** true=latch 失效，本帧全量重算并清 latch（聚焦/结构变化） */
  clearLatch: boolean;
}

/**
 * 纯决策函数：手动态门禁
 * @param st 共享状态（dragging/latch）
 * @param obs 本帧观测（view/focusKey/cells）
 * @returns 决策：suspend=停写；clearLatch=清 latch 并全量重算（两者互斥，clearLatch 优先帧执行写入）
 *
 * 规则：
 * - 拖拽帧窗口（dragging）→ 停写（D8 跟手），latch 不动
 * - 未 latch → 正常写入（自动调衡）
 * - 已 latch 且 view/聚焦/窗格数全部未变 → 停写（手动态保持，spec 行为 3）
 * - 已 latch 且任一变化 → 清 latch + 写入（全量重算，spec 行为 4；防误清=三者必须全变）
 */
export function manualGate(st: DragManualState, obs: DragManualObs): GateDecision {
  if (st.dragging) return { suspend: true, clearLatch: false };
  if (st.latchView === null) return { suspend: false, clearLatch: false };
  const same =
    st.latchView === obs.view &&
    st.latchFocusKey === obs.focusKey &&
    st.latchCells === obs.cells;
  if (same) return { suspend: true, clearLatch: false };
  return { suspend: false, clearLatch: true };
}

/** 全局单例（control-ui 接线层使用） */
export const dragManualState: DragManualState = {
  dragging: false,
  latchView: null,
  latchFocusKey: null,
  latchCells: 0,
};

/**
 * 进入手动态 latch（resize-end 时调用）：绑定当前 view/聚焦/窗格数
 * @param st 共享状态
 * @param view 当前 split view（null=无视图则不 latch，维持自动）
 * @param focusKey 当前聚焦会话 key
 * @param cells 当前窗格数
 */
export function enterManualLatch(
  st: DragManualState,
  view: unknown | null,
  focusKey: string | null,
  cells: number,
): void {
  if (view === null) return;
  st.latchView = view;
  st.latchFocusKey = focusKey;
  st.latchCells = cells;
}

/**
 * 清除手动态 latch（聚焦/结构变化触发全量重算时调用）
 * @param st 共享状态
 */
export function clearManualLatch(st: DragManualState): void {
  st.latchView = null;
  st.latchFocusKey = null;
  st.latchCells = 0;
}

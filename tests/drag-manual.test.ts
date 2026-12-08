/**
 * REQ-20261208-drag-resize 手动态状态机测试（2026-12-08）
 *
 * 覆盖 spec-plan-聚焦域手动.md plan#2 五例：
 * r1 拖拽期摘 balance-on（suspend 决策）/ r2 拖拽期停写 / r3 手动态保持 /
 * r4 聚焦变化清 latch 全量重算 / r5 结构变化清 latch。
 * 另含：未 latch 默认写、进入/清除 latch、防误清（三要素未全变不清）。
 */
import { describe, it, expect } from "vitest";
import {
  manualGate,
  enterManualLatch,
  clearManualLatch,
  type DragManualState,
} from "../src/drag-manual";

function st(over: Partial<DragManualState> = {}): DragManualState {
  return { dragging: false, latchView: null, latchFocusKey: null, latchCells: 0, ...over };
}

describe("manualGate", () => {
  it("未 latch：正常自动调衡写入", () => {
    const d = manualGate(st(), { view: "v1", focusKey: "s1", cells: 3 });
    expect(d).toEqual({ suspend: false, clearLatch: false });
  });

  it("r1/r2 拖拽帧窗口：停写（跟手），latch 不动", () => {
    const s = st({ latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
    const d = manualGate({ ...s, dragging: true }, { view: "v1", focusKey: "s1", cells: 3 });
    expect(d).toEqual({ suspend: true, clearLatch: false });
    /* 未 latch 的拖拽同样停写 */
    expect(manualGate(st({ dragging: true }), { view: "v1", focusKey: "s1", cells: 3 }).suspend).toBe(true);
  });

  it("r3 手动态保持：三要素未变 → 持续停写", () => {
    const s = st({ latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
    const d = manualGate(s, { view: "v1", focusKey: "s1", cells: 3 });
    expect(d).toEqual({ suspend: true, clearLatch: false });
  });

  it("r4 聚焦变化：清 latch + 全量重算（写入帧）", () => {
    const s = st({ latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
    const d = manualGate(s, { view: "v1", focusKey: "s2", cells: 3 });
    expect(d).toEqual({ suspend: false, clearLatch: true });
  });

  it("r5 结构变化（窗格增删）：清 latch + 全量重算", () => {
    const s = st({ latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
    const d = manualGate(s, { view: "v1", focusKey: "s1", cells: 4 });
    expect(d).toEqual({ suspend: false, clearLatch: true });
  });

  it("防误清：同一 view 且聚焦/结构均未变 → 不清", () => {
    const s = st({ latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
    expect(manualGate(s, { view: "v1", focusKey: "s1", cells: 3 }).clearLatch).toBe(false);
    /* view 变了（split view 重建）也算结构变化 → 清 */
    expect(manualGate(s, { view: "v2", focusKey: "s1", cells: 3 }).clearLatch).toBe(true);
  });

  it("latch 下 view 消失（窗格全关）：视为结构变化 → 清 latch（写入自然空转）", () => {
    const s = st({ latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
    const d = manualGate(s, { view: null, focusKey: null, cells: 0 });
    expect(d).toEqual({ suspend: false, clearLatch: true });
  });
});

describe("enterManualLatch / clearManualLatch", () => {
  it("enter：绑定 view/聚焦/窗格数", () => {
    const s = st();
    enterManualLatch(s, "v1", "s1", 3);
    expect(s).toEqual({ dragging: false, latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
  });

  it("enter 传 null view：不 latch（单窗格/无 divider 边界）", () => {
    const s = st();
    enterManualLatch(s, null, "s1", 1);
    expect(s.latchView).toBeNull();
  });

  it("clear：三要素归零回自动", () => {
    const s = st({ latchView: "v1", latchFocusKey: "s1", latchCells: 3 });
    clearManualLatch(s);
    expect(s.latchView).toBeNull();
    expect(s.latchFocusKey).toBeNull();
    expect(s.latchCells).toBe(0);
  });
});

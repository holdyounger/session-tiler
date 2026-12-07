/**
 * REQ-20261207-spatial-hotkey 准入测试 · 边界用例补充（2026-12-07）
 *
 * 与 tests/hotkey.test.ts 互补：覆盖空间排序/快捷键处理的规格边界。
 * 全部用例基于纯函数与依赖注入，不改 src/；行为锁定以实现文档语义为准
 * （src/hotkey.ts:14「left 差小于此值视为同一列」→ |Δleft| < 32 同列，恰 32 异列）。
 */
import { describe, it, expect } from "vitest";
import {
  handleHotkey,
  spatialOrder,
  type HotkeyDeps,
  type HotkeySlot,
  type SpatialCell,
} from "../src/hotkey";
import { Window } from "happy-dom";

function keyEvt(window: Window, digit: string, ctrl = true, alt = true): KeyboardEvent {
  return new window.KeyboardEvent("keydown", {
    key: digit,
    code: "Digit" + digit,
    ctrlKey: ctrl,
    altKey: alt,
    bubbles: true,
    cancelable: true,
  });
}

describe("REQ-20261207 · spatialOrder 边界（准入补充）", () => {
  it("b1: 空集返回空数组，不抛异常", () => {
    expect(spatialOrder([])).toEqual([]);
  });

  it("b2: 单窗格原样返回（含负坐标），入参不变", () => {
    const cells = [{ id: "s", left: -1920, top: -40 }];
    const out = spatialOrder(cells);
    expect(out).toHaveLength(1);
    expect(out[0]!.id).toBe("s");
    expect(cells).toHaveLength(1); // 未改动入参
  });

  it("b3: 容差边界 31/32/33px——恰 32px 视为异列（实现语义 |Δleft|<32 同列）", () => {
    // 31px：同列 → top 主序（top=100 的 y 在前）
    expect(
      spatialOrder([
        { id: "x", left: 100, top: 500 },
        { id: "y", left: 100 + 31, top: 100 },
      ]).map((c) => c.id),
    ).toEqual(["y", "x"]);
    // 32px：异列 → left 主序（锁定当前行为；规格如需「≤32 同列」须改实现，见测试报告）
    expect(
      spatialOrder([
        { id: "x", left: 100, top: 500 },
        { id: "y", left: 100 + 32, top: 100 },
      ]).map((c) => c.id),
    ).toEqual(["x", "y"]);
    // 33px：异列 → left 主序
    expect(
      spatialOrder([
        { id: "x", left: 100, top: 500 },
        { id: "y", left: 100 + 33, top: 100 },
      ]).map((c) => c.id),
    ).toEqual(["x", "y"]);
  });

  it("b4: left+top 完全相同 → 稳定保持输入序（编号确定可预期）", () => {
    const out = spatialOrder([
      { id: "p", left: 5, top: 5 },
      { id: "q", left: 5, top: 5 },
    ]);
    expect(out.map((c) => c.id)).toEqual(["p", "q"]); // V8 稳定排序
  });

  it("b5: 负坐标（多显示器场景）正常列优先排序", () => {
    const out = spatialOrder([
      { id: "右屏", left: 100, top: 0 },
      { id: "左屏下", left: -1920, top: 500 },
      { id: "左屏上", left: -1920, top: 0 },
    ]);
    expect(out.map((c) => c.id)).toEqual(["左屏上", "左屏下", "右屏"]);
  });

  it("b6: 10 窗格全量排序返回（截断由 handleHotkey /^[1-9]$/ 与 maskTick sIdx<9 承担）", () => {
    const cells: (SpatialCell & { id: string })[] = [];
    for (let i = 9; i >= 0; i--) cells.push({ id: "n" + i, left: i * 400, top: 0 });
    const out = spatialOrder(cells);
    expect(out).toHaveLength(10); // 纯函数不截断，全量返回
    expect(out.map((c) => c.id)).toEqual([
      "n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9",
    ]);
    // 接线层编号 = 索引+1：前 9 个对应 Ctrl+Alt+1..9，索引 9（第 10 格）走 control-ui.ts:1246 sIdx<9 守卫 → 无角标
  });

  it("b10: 链式容差行为锁定：left=0/31/62（相邻差 31<32、首尾差 62>32）三种输入序输出一致", () => {
    // 比较器理论非传递（|0-31|<32、|31-62|<32、|0-62|>32）；实证三种输入序均得 B,A,C
    const A = { id: "A", left: 0, top: 100 };
    const B = { id: "B", left: 31, top: 0 };
    const C = { id: "C", left: 62, top: 100 };
    expect(spatialOrder([A, B, C]).map((c) => c.id)).toEqual(["B", "A", "C"]);
    expect(spatialOrder([B, A, C]).map((c) => c.id)).toEqual(["B", "A", "C"]);
    expect(spatialOrder([C, B, A]).map((c) => c.id)).toEqual(["B", "A", "C"]);
  });
});

describe("REQ-20261207 · handleHotkey 边界（准入补充）", () => {
  const window = new Window({ url: "http://localhost/" });

  function depsOf(slots: (HotkeySlot | null)[]): { deps: HotkeyDeps; activated: number[] } {
    const activated: number[] = [];
    return {
      activated,
      deps: {
        getSlot: (n: number) => slots[n - 1] ?? null,
        activatePane: (el: HTMLElement) => {
          activated.push(slots.findIndex((s) => s?.el === el));
        },
      },
    };
  }

  const el = (tag: string) => window.document.createElement(tag) as HTMLElement;

  it("b7: getSlot 恒 null → ignored，activatePane 零调用", () => {
    let calls = 0;
    const deps: HotkeyDeps = {
      getSlot: () => null,
      activatePane: () => {
        calls++;
      },
    };
    expect(handleHotkey(keyEvt(window, "1"), deps)).toBe("ignored");
    expect(handleHotkey(keyEvt(window, "9"), deps)).toBe("ignored");
    expect(calls).toBe(0);
  });

  it("b8: activatePane 抛异常 → 纯函数层原样向上传播（不吞异常；接线层 control-ui.ts onKeyDown try/catch 兜底）", () => {
    const deps: HotkeyDeps = {
      getSlot: () => ({ key: "k", el: el("div") }),
      activatePane: () => {
        throw new Error("host boom");
      },
    };
    expect(() => handleHotkey(keyEvt(window, "1"), deps)).toThrow("host boom");
  });

  it("b9: ev.key 为 '0' / 非数字 / 空串 → 一律 ignored", () => {
    const { deps, activated } = depsOf([{ key: "k", el: el("div") }]);
    expect(handleHotkey(keyEvt(window, "0"), deps)).toBe("ignored");
    expect(handleHotkey(keyEvt(window, "a"), deps)).toBe("ignored");
    expect(handleHotkey(keyEvt(window, ""), deps)).toBe("ignored");
    expect(handleHotkey(keyEvt(window, "!", true, true), deps)).toBe("ignored"); // Shift+1 产生 '!'
    expect(activated).toHaveLength(0);
  });
});

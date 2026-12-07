import { describe, it, expect, beforeEach } from "vitest";
import { handleHotkey, spatialOrder, COLUMN_TOLERANCE_PX, type HotkeyDeps } from "../src/hotkey";
import { Window } from "happy-dom";

/** 构造 keydown 事件（target 手动注入：handleHotkey 直接吃事件对象，不走 DOM 派发） */
function keyEvt(window: Window, target: EventTarget, digit: number, ctrl = true, alt = true): KeyboardEvent {
  const ev = new window.KeyboardEvent("keydown", {
    key: String(digit),
    code: "Digit" + digit,
    ctrlKey: ctrl,
    altKey: alt,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(ev, "target", { value: target, configurable: true });
  return ev;
}

describe("REQ-20261207-spatial-hotkey · spatialOrder 空间列优先排序", () => {
  it("s1: 列优先——先列后行，左上第一、右下最后", () => {
    const cells = [
      { id: "右下", left: 800, top: 400 },
      { id: "左上", left: 0, top: 0 },
      { id: "右上", left: 800, top: 0 },
      { id: "左下", left: 0, top: 400 },
    ];
    expect(spatialOrder(cells).map((c) => c.id)).toEqual(["左上", "左下", "右上", "右下"]);
  });

  it("s2: 同列按 top 升序（输入乱序不影响结果）", () => {
    const cells = [
      { id: "c1-低", left: 0, top: 600 },
      { id: "c1-高", left: 0, top: 100 },
      { id: "c1-中", left: 0, top: 300 },
    ];
    expect(spatialOrder(cells).map((c) => c.id)).toEqual(["c1-高", "c1-中", "c1-低"]);
  });

  it("s3: left 差在容差内视为同列（列内窗格呼吸空间），超出按列排", () => {
    expect(COLUMN_TOLERANCE_PX).toBeGreaterThanOrEqual(16);
    const sameCol = [
      { id: "a", left: 100, top: 500 },
      { id: "b", left: 100 + COLUMN_TOLERANCE_PX - 1, top: 100 },
    ];
    expect(spatialOrder(sameCol).map((c) => c.id)).toEqual(["b", "a"]); // 同列：top 主序
    const diffCol = [
      { id: "a", left: 100, top: 500 },
      { id: "b", left: 100 + COLUMN_TOLERANCE_PX + 20, top: 100 },
    ];
    expect(spatialOrder(diffCol).map((c) => c.id)).toEqual(["a", "b"]); // 不同列：left 主序
  });

  it("s4: 返回新数组，不改入参顺序", () => {
    const cells = [
      { id: "b", left: 100, top: 0 },
      { id: "a", left: 0, top: 0 },
    ];
    const sorted = spatialOrder(cells);
    expect(sorted.map((c) => c.id)).toEqual(["a", "b"]);
    expect(cells.map((c) => c.id)).toEqual(["b", "a"]);
  });
});

describe("REQ-20261207-spatial-hotkey · Ctrl+Alt+1..9 空间绑定快速切换", () => {
  let window: Window;
  let document: Document;
  let deps: HotkeyDeps;
  let activated: HTMLElement[];
  // 空间槽位表（模拟接线层 spatialSlots 输出：编号=索引+1）
  let slots: { key: string; el: HTMLElement }[];

  beforeEach(() => {
    window = new Window({ url: "http://localhost/" });
    document = window.document as unknown as Document;
    document.body.innerHTML = `
      <div class="chat-split-view">
        <div class="chat-split-view__column">
          <div class="chat-split-view__cell chat-split-view__cell--active" data-key="k1"><span class="chat-pane__agent-name">甲会话</span></div>
          <div class="chat-split-view__cell" data-key="k2"><span class="chat-pane__agent-name">乙会话</span></div>
        </div>
        <div class="chat-split-view__column">
          <div class="chat-split-view__cell" data-key="k3"><span class="chat-pane__agent-name">丙会话</span></div>
        </div>
      </div>
      <input id="composer" />`;
    activated = [];
    const cellOf = (key: string) =>
      document.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    // 布局：k1 左上、k2 左下、k3 右上 → 空间编号 1=k1、2=k2、3=k3
    slots = [
      { key: "k1", el: cellOf("k1") },
      { key: "k2", el: cellOf("k2") },
      { key: "k3", el: cellOf("k3") },
    ];
    deps = {
      getSlot: (n: number) => slots[n - 1] ?? null,
      activatePane: (el: HTMLElement) => {
        activated.push(el);
      },
    };
  });

  it("t1: Ctrl+Alt+2 激活空间编号 2 的窗格（左下）", () => {
    const result = handleHotkey(keyEvt(window, document.body, 2), deps);
    expect(result).toBe("activated");
    expect(activated).toHaveLength(1);
    expect(activated[0].dataset.key).toBe("k2");
  });

  it("t2: 数字超过窗格数时静默无操作", () => {
    expect(handleHotkey(keyEvt(window, document.body, 4), deps)).toBe("ignored");
    expect(activated).toHaveLength(0);
  });

  it("t3: 输入框打字中 Ctrl+Alt+数字 也响应切换（BUG1 拍板：组合键不产生文本输入）", () => {
    const input = document.getElementById("composer")!;
    const result = handleHotkey(keyEvt(window, input, 3), deps);
    expect(result).toBe("activated");
    expect(activated[0].dataset.key).toBe("k3");
  });

  it("t4: 缺少 Ctrl+Alt 修饰时不响应", () => {
    expect(handleHotkey(keyEvt(window, document.body, 2, false, true), deps)).toBe("ignored");
    expect(handleHotkey(keyEvt(window, document.body, 2, true, false), deps)).toBe("ignored");
  });

  it("t5: 布局重算后编号跟随新几何（槽位表刷新即可，handleHotkey 无状态）", () => {
    // 模拟关闭右列（k3 窗格消失）：编号 3 落空、编号 1/2 不变
    slots = slots.filter((s) => s.key !== "k3");
    expect(handleHotkey(keyEvt(window, document.body, 3), deps)).toBe("ignored");
    expect(handleHotkey(keyEvt(window, document.body, 2), deps)).toBe("activated");
    expect(activated[0].dataset.key).toBe("k2");
  });
});

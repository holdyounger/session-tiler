import { describe, it, expect, beforeEach } from "vitest";
import { handleHotkey, type HotkeyDeps } from "../src/hotkey";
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

describe("REQ-20261206-pane-hotkey · Ctrl+Alt+1..9 队列排名快速切换", () => {
  let window: Window;
  let document: Document;
  let deps: HotkeyDeps;
  let activated: HTMLElement[];
  let opened: string[];
  const sessions = [
    { key: "k1", displayName: "甲会话" },
    { key: "k2", displayName: "乙会话" },
    { key: "k3", displayName: "丙会话" },
  ];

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
    opened = [];
    deps = {
      getRanked: () => sessions as never[],
      getSelectedKey: () => "k1",
      getPaneBySession: (key: string) =>
        [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")].find(
          (c) => c.dataset.key === key,
        ) ?? null,
      activatePane: (el: HTMLElement) => {
        activated.push(el);
      },
      openSession: (s: { key: string }) => {
        opened.push(s.key);
      },
      document: document as unknown as Document,
    };
  });

  it("t1: Ctrl+Alt+2 激活排名第 2 的会话所在窗格", () => {
    const cell = document.querySelector<HTMLElement>('[data-key="k2"]')!;
    const result = handleHotkey(keyEvt(window, cell, 2), deps);
    expect(result).toBe("activated");
    expect(activated).toHaveLength(1);
    expect(activated[0].dataset.key).toBe("k2");
  });

  it("t2: 目标会话不在任何窗格时回退 openSession", () => {
    deps.getRanked = () => [{ key: "k1" }, { key: "k-unopen", displayName: "未打开会话" }] as never[];
    const result = handleHotkey(keyEvt(window, document.body, 2), deps);
    expect(result).toBe("opened");
    expect(opened).toEqual(["k-unopen"]);
  });

  it("t3: 输入框内按键零干扰（ignored，不触发任何切换）", () => {
    const input = document.getElementById("composer")!;
    const beforeA = activated.length;
    const beforeO = opened.length;
    expect(handleHotkey(keyEvt(window, input, 2), deps)).toBe("ignored");
    expect(activated.length).toBe(beforeA);
    expect(opened.length).toBe(beforeO);
  });

  it("t4: 数字超过当前排名数时静默无操作", () => {
    const cell = document.querySelector<HTMLElement>('[data-key="k1"]')!;
    expect(handleHotkey(keyEvt(window, cell, 7), deps)).toBe("ignored");
  });

  it("t5: 缺少 Ctrl+Alt 修饰时不响应", () => {
    const cell = document.querySelector<HTMLElement>('[data-key="k1"]')!;
    expect(handleHotkey(keyEvt(window, cell, 2, false, true), deps)).toBe("ignored");
    expect(handleHotkey(keyEvt(window, cell, 2, true, false), deps)).toBe("ignored");
  });
});

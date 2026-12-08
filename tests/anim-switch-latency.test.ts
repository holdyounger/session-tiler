import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { balanceTick, hiddenGateActive, startBalanceLayer, startLayoutAnimCss } from "../src/control-ui";

/**
 * REQ-20261207-anim-fix（2026-12-07 切换卡顿专项，CDP 活页取证后修复）：
 * - P1A 选择变化即时调衡跟随（原只靠 500ms interval，点击→grow 写入实测延迟 844ms/682ms）
 * - P1C hidden 门控加活跃豁免（窗口持有焦点时保留过渡；仅 hidden+失焦才全局禁过渡）
 * 取证数据见 memory/2026-12-07.md 动画节；探针归档 scripts/session-tiler-anim-20261207/。
 */

type Row = { key: string; displayName: string; status?: string; unread?: boolean };

function makeHost(selectedKey: string, rows: Row[]) {
  return {
    sessions: { selectedKey, rows: rows as never[] },
    agents: { selectedId: "" },
  } as never as { sessions: { selectedKey: string; rows: Row[] }; agents: { selectedId: string } };
}

const rowsOf = (): Row[] => [
  { key: "k1", displayName: "甲会话" },
  { key: "k2", displayName: "乙会话" },
  { key: "k3", displayName: "丙会话", status: "running" },
];

/** 模拟宿主 SolidJS 委托 pointerdown 后的效果：--active 类转移 */
function hostActivate(name: string) {
  document.querySelectorAll(".chat-split-view__cell--active").forEach((c) => c.classList.remove("chat-split-view__cell--active"));
  ([...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")].find(
    (c) => c.querySelector(".chat-pane__agent-name")?.textContent === name,
  ) as HTMLElement).classList.add("chat-split-view__cell--active");
}

const cellByName = (name: string): HTMLElement =>
  [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")].find(
    (c) => c.querySelector(".chat-pane__agent-name")?.textContent === name,
  )!;
const growOf = (name: string): number => parseInt(cellByName(name).style.getPropertyValue("--st-grow"), 10);
const minhOf = (name: string): string => cellByName(name).style.getPropertyValue("--st-minh");

describe("P1C · hidden 门控活跃豁免", () => {
  const doc = document as Document & { hidden: boolean; hasFocus: () => boolean };
  let hiddenVal = false;
  let focusVal = false;

  afterEach(() => {
    delete (document as unknown as { hidden?: unknown }).hidden;
    delete (document as unknown as { hasFocus?: unknown }).hasFocus;
  });

  it("g1: 仅 hidden+失焦 才禁过渡；hidden+有焦点（遮挡误判/临时遮挡）不禁", () => {
    expect(hiddenGateActive(true, false)).toBe(true); // 后台 tab：禁（保持后台落位防重放）
    expect(hiddenGateActive(true, true)).toBe(false); // 有焦点但被判遮挡：不禁（豁免）
    expect(hiddenGateActive(false, true)).toBe(false);
    expect(hiddenGateActive(false, false)).toBe(false);
  });

  it("g2: startLayoutAnimCss 接线——hidden+失焦挂 st-page-hidden；获焦（focus 事件）即摘除；dispose 还原", () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hiddenVal });
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => focusVal });
    hiddenVal = true;
    focusVal = false;
    const dispose = startLayoutAnimCss();
    const root = document.documentElement;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root.classList.contains("st-page-hidden")).toBe(true);
    // 窗口获焦（遮挡误判/临时遮挡场景）→ 过渡恢复
    focusVal = true;
    window.dispatchEvent(new Event("focus"));
    expect(root.classList.contains("st-page-hidden")).toBe(false);
    // 再失焦 → 回到禁用态（后台语义不变）
    focusVal = false;
    window.dispatchEvent(new Event("blur"));
    expect(root.classList.contains("st-page-hidden")).toBe(true);
    dispose();
    expect(root.classList.contains("st-page-hidden")).toBe(false);
  });
});

describe("P1A · 选择变化即时调衡跟随", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div class="chat-split-view">
        <div class="chat-split-view__column">
          <div class="chat-split-view__cell chat-split-view__cell--active"><span class="chat-pane__agent-name">甲会话</span></div>
          <div class="chat-split-view__cell"><span class="chat-pane__agent-name">乙会话</span></div>
        </div>
        <div class="chat-split-view__column">
          <div class="chat-split-view__cell"><span class="chat-pane__agent-name">丙会话</span></div>
        </div>
      </div>`;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("f1: 初始挂载即跑一轮调衡（grow 已写入）", () => {
    vi.useFakeTimers();
    const host = makeHost("k1", rowsOf());
    const dispose = startBalanceLayer(host as never);
    expect(growOf("甲会话")).toBeGreaterThan(growOf("乙会话"));
    dispose();
  });

  it("f2: pointerdown 后 ≤60ms 调衡已跟随（不依赖 500ms interval）——真实点击/快捷键合成 pointerdown 同路径", () => {
    vi.useFakeTimers();
    const host = makeHost("k1", rowsOf());
    const dispose = startBalanceLayer(host as never);
    // —— 切换发生：宿主 selectedKey 变化 + --active 类转移 ——
    host.sessions.selectedKey = "k3";
    hostActivate("丙会话");
    cellByName("丙会话").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    vi.advanceTimersByTime(60); // 只推进 60ms，未触及 500ms interval
    expect(growOf("丙会话")).toBeGreaterThan(growOf("甲会话")); // 即时跟随已发生
    expect(minhOf("丙会话")).toBe("300px"); // 聚焦档
    dispose();
  });

  it("f3: dispose 后 pointerdown/interval 均不再触发调衡", () => {
    vi.useFakeTimers();
    const host = makeHost("k1", rowsOf());
    const dispose = startBalanceLayer(host as never);
    const g3Initial = growOf("丙会话"); // 初始 tick（k1 分布）已写入
    dispose();
    host.sessions.selectedKey = "k3";
    hostActivate("丙会话");
    cellByName("丙会话").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    vi.advanceTimersByTime(1000); // 足以覆盖 60ms follow + 500ms interval 两轮
    expect(growOf("丙会话")).toBe(g3Initial); // 清理干净：无任何再写入
  });
});

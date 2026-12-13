/**
 * 第五刀（REQ-20261212）：maskTick 双批几何读取合并
 *
 * 背景：CDP 实测线上 v0.1.12 每 tick 对 3 窗格读 14 次 getBoundingClientRect（理论 3 次）。
 * 根因：spatialSlots(host) 内部每格读一次 gBCR（调用栈 flatMap），maskTick 的 frame=panes.map
 * 又读一次（调用栈 map）——同样的窗格几何一 tick 读两遍。第二刀只合并了循环内的重复读，
 * 遗漏了 spatialSlots 这一路。
 *
 * 修法：collectPaneFrames 一次遍历同时采集 rect + title + active + key（复用 matchPaneSession），
 * spatialSlotsFromFrames 从已采集 frame 直接算空间槽位——零额外 gBCR / 零重复 querySelector。
 */
import { describe, it, expect, vi } from "vitest";
import { collectPaneFrames, spatialSlotsFromFrames } from "../src/control-ui";

const rowA = { key: "agent:main:dashboard:aaaa", displayName: "会话A" };
const rowB = { key: "agent:main:dashboard:bbbb", displayName: "会话B" };

type FakeHost = { sessions: { rows: Record<string, unknown>[] } };

/** 造一个带精确 session key 的窗格（宿主 2026.12.x 真实 DOM 形态）。
 *  gBCR spy 挂到 cell.__gBcrCount 计数器上，既 mock 几何又记次数（避免二次 spy 递归）。 */
function cellWithKey(key: string, left: number, top: number): HTMLElement {
  const cell = document.createElement("div");
  cell.className = "chat-split-view__cell";
  const holder = document.createElement("div");
  holder.setAttribute("data-chat-session-key", key);
  cell.appendChild(holder);
  (cell as unknown as { __gBcrCount: number }).__gBcrCount = 0;
  // happy-dom 里 mock 几何：getBoundingClientRect 返回固定矩形 + 计数
  vi.spyOn(cell, "getBoundingClientRect").mockImplementation(() => {
    (cell as unknown as { __gBcrCount: number }).__gBcrCount++;
    return { left, top, width: 400, height: 300, right: left + 400, bottom: top + 300, x: left, y: top, toJSON: () => ({}) } as DOMRect;
  });
  return cell;
}
function gBcrCount(el: HTMLElement): number {
  return (el as unknown as { __gBcrCount: number }).__gBcrCount;
}

function makeHost(): FakeHost {
  return { sessions: { rows: [rowA, rowB] } };
}

describe("第五刀 · maskTick 双批 gBCR 合并为一批", () => {
  it("g0(红灯基线): 旧路径 spatialSlots + frame 各读一遍 = 每格 2 次 gBCR", () => {
    const host = makeHost();
    const a = cellWithKey(rowA.key, 0, 0);
    const b = cellWithKey(rowB.key, 420, 0);
    // 模拟旧 maskTick：spatialSlots 一路 + frame=panes.map 一路，各读一次几何
    for (const el of [a, b]) el.getBoundingClientRect(); // 旧 spatialSlots 那批
    for (const el of [a, b]) el.getBoundingClientRect(); // 旧 frame 那批
    expect(gBcrCount(a)).toBe(2); // 红灯：同样几何读两遍
    expect(gBcrCount(b)).toBe(2);
  });

  it("g1(红灯): collectPaneFrames 一次遍历采集全部几何 —— 每格恰好 1 次 gBCR", () => {
    const host = makeHost();
    const a = cellWithKey(rowA.key, 0, 0);
    const b = cellWithKey(rowB.key, 420, 0);
    const frames = collectPaneFrames(host as never, [a, b]);
    expect(frames).toHaveLength(2);
    // 核心断言：每格恰好 1 次 gBCR。旧实现 maskTick 一 tick 读两批（spatialSlots + frame）= 每格 2 次。
    expect(gBcrCount(a)).toBe(1);
    expect(gBcrCount(b)).toBe(1);
  });

  it("g2: frame 带 key/几何/title —— spatialSlotsFromFrames 零 gBCR 出槽位", () => {
    const host = makeHost();
    const a = cellWithKey(rowA.key, 0, 0);
    const b = cellWithKey(rowB.key, 420, 0);
    const frames = collectPaneFrames(host as never, [a, b]);
    // 采集后把所有格的 gBCR 换成抛错——若 spatialSlotsFromFrames 读几何必然失败
    for (const el of [a, b]) {
      vi.spyOn(el, "getBoundingClientRect").mockImplementation(() => { throw new Error("gBCR should NOT be called"); });
    }
    const slots = spatialSlotsFromFrames(frames);
    expect(slots).toHaveLength(2);
    expect(slots[0].key).toBe(rowA.key); // 左上=1
    expect(slots[1].key).toBe(rowB.key); // 右列=2
  });

  it("g3: 列优先排序语义不变（同列按 top，跨列按 left）", () => {
    const host = makeHost();
    // 同列两格（top 100 / 0）+ 右列一格
    const lower = cellWithKey(rowA.key, 0, 100);
    const upper = cellWithKey(rowB.key, 0, 0);
    const right = cellWithKey("agent:main:dashboard:cccc", 500, 0);
    host.sessions.rows.push({ key: "agent:main:dashboard:cccc", displayName: "会话C" });
    // 故意乱序传入，验证排序
    const frames = collectPaneFrames(host as never, [lower, right, upper]);
    const slots = spatialSlotsFromFrames(frames);
    expect(slots.map((s) => s.key)).toEqual([rowB.key, rowA.key, "agent:main:dashboard:cccc"]);
  });

  it("g4: 匹配失败的窗格不编号（与旧 spatialSlots 行为一致）", () => {
    const host = makeHost();
    const matched = cellWithKey(rowA.key, 0, 0);
    const unmatched = cellWithKey("agent:main:dashboard:missing", 500, 0); // row 不在 rows
    const frames = collectPaneFrames(host as never, [matched, unmatched]);
    const slots = spatialSlotsFromFrames(frames);
    expect(slots).toHaveLength(1);
    expect(slots[0].key).toBe(rowA.key);
  });
});

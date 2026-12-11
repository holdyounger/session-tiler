/**
 * BUG3（2026-12-07 小M 报障）：窗格切换 session 后蒙版仍显示旧 session 数据
 *
 * 根因（活页取证）：宿主 Control UI 一次只加载最近 100/336 个 session（hasMore/limitApplied=100），
 * assignSessions 的结构化 key 预绑定被 `rows.some(r => r.key === key)` 门控——
 * 切换到 rows 窗口外的 session 时门控失败 → 粘滞绑定保留旧 key → 蒙版永久显示旧会话。
 * 修复语义：结构化 key 是宿主权威事实——有 key 就预绑定；row 未加载时 s=null（空闲态），
 * 绝不回显错误旧会话；rows 补齐后自动跟随。
 */
import { describe, it, expect } from "vitest";
import { assignSessions, resolvePaneSession } from "../src/control-ui";

const rowOld = { key: "agent:main:dashboard:old-aaaa-old-aaaa", displayName: "旧会话A" };
const rowNew = { key: "agent:main:dashboard:new-bbbb-new-bbbb", displayName: "新会话B" };

type FakeHost = { sessions: { rows: Record<string, unknown>[] } };

function cellWithKey(key: string): HTMLElement {
  const cell = document.createElement("div");
  const inner = document.createElement("div");
  inner.setAttribute("data-chat-session-key", key);
  cell.appendChild(inner);
  return cell;
}

describe("assignSessions · BUG3 结构化 key 权威化", () => {
  it("a1(红灯·BUG3): 切换到 rows 窗口外的 session 不回显旧粘滞（s=null），rows 补齐后自动跟随", () => {
    const host: FakeHost = { sessions: { rows: [rowOld] } };
    const cell = cellWithKey(rowOld.key);
    // tick1：绑定旧会话 A（正常路径基线）
    const out1 = assignSessions(host as never, [cell]);
    expect(out1[0].s?.key).toBe(rowOld.key);
    // 小M 切换：结构化 key 变为 B，但 B 不在 rows（宿主 100/336 窗口外）
    cell.querySelector("[data-chat-session-key]")!.setAttribute("data-chat-session-key", rowNew.key);
    const out2 = assignSessions(host as never, [cell]);
    expect(out2[0].s).toBeNull(); // 红灯：现状回显旧会话 A
    expect(out2[0].kind).toBe("none");
    // rows 窗口补齐 B（宿主刷新）→ 下一 tick 自动跟随
    host.sessions.rows.push(rowNew);
    const out3 = assignSessions(host as never, [cell]);
    expect(out3[0].s?.key).toBe(rowNew.key);
  });

  it("a2(红灯·BUG3): resolvePaneSession 结构化 key 权威——row 未加载返回 null，不回退粘滞/标题", () => {
    const host: FakeHost = { sessions: { rows: [rowOld] } };
    const cell = cellWithKey("agent:main:dashboard:missing-cccc-missing");
    expect(resolvePaneSession(host as never, cell)).toBeNull();
  });

  it("a3: row 在窗口内时行为零变化（正常绑定）", () => {
    const host: FakeHost = { sessions: { rows: [rowOld, rowNew] } };
    const cell = cellWithKey(rowNew.key);
    const out = assignSessions(host as never, [cell]);
    expect(out[0].s?.key).toBe(rowNew.key);
    expect(out[0].kind).toBe("sticky");
  });

  it("a4(红灯·BUG4): 宿主把同一 session key 渲染进两个窗格 → 只绑首个，其余不回显重复会话", () => {
    // 现场复现（2026-12-11）：pane0 与 pane2 同为 e7a6b49c（当前 active 会话被宿主渲染两处），
    // 精确 key 预绑定对两个 pane 都写 boundKey → 两个蒙版显示同一会话。
    const host: FakeHost = { sessions: { rows: [rowOld, rowNew] } };
    const cellA = cellWithKey(rowNew.key);
    const cellB = cellWithKey(rowNew.key);
    const out = assignSessions(host as never, [cellA, cellB]);
    const boundCount = out.filter((a) => a.s?.key === rowNew.key).length;
    expect(boundCount).toBe(1); // 红灯：现状为 2（两格重复绑定）
    expect(out[0].s?.key).toBe(rowNew.key); // 首个保留
    expect(out[1].s).toBeNull(); // 重复格落空闲态，不回显同一会话
  });
});

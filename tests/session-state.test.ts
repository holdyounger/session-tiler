/**
 * REQ-20261207-waitsub-mask-state 准入测试 · 第二轮（2026-12-07）
 *
 * 小M 复测反馈：多级派生树的根会话（根 → dashboard 子会话 → 运行中子智能体）
 * 仍显示「等你输入」——第一轮只认「直接子行 + subagentRole」，中间 dashboard 行
 * 无 subagentRole 导致传递链断裂。第二轮改为 activeDescendants 子树活跃传递
 * （parentSessionKey ∪ childSessions 双向互证，fork 边不传递，记忆化 DFS 防环）。
 * 文案第二轮：reply/waityou/waitsub 标题带 Agent 名（不再写死「AI」）。
 */
import { describe, it, expect } from "vitest";
import { activeDescendants, isBusyRow, type SubBusyRow } from "../src/session-state";
import { maskStateOf } from "../src/control-ui";

function sub(over: Partial<SubBusyRow> = {}): SubBusyRow {
  return { key: "c1", ...over };
}

function parentSession(over: Record<string, unknown> = {}): Parameters<typeof maskStateOf>[0] {
  return {
    key: "p1",
    lastActivityAt: Date.now() - 5 * 60000,
    ...over,
  } as Parameters<typeof maskStateOf>[0];
}

const W = 320;
const A = 0.2;

describe("activeDescendants · 子树活跃传递", () => {
  it("r1: running 子行计入父会话", () => {
    const m = activeDescendants([
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "running" }),
    ]);
    expect(m.get("p1")).toBe(1);
  });

  it("r2: queued 与 hasActiveRun 子行均计入", () => {
    const m = activeDescendants([
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "queued" }),
      sub({ key: "c2", parentSessionKey: "p1", subagentRole: "leaf", hasActiveRun: true }),
    ]);
    expect(m.get("p1")).toBe(2);
  });

  it("r3: 终态子行不计入", () => {
    const m = activeDescendants([
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "done" }),
      sub({ key: "c2", parentSessionKey: "p1", subagentRole: "leaf", status: "failed" }),
      sub({ key: "c3", parentSessionKey: "p1", subagentRole: "leaf", status: "interrupted" }),
      sub({ key: "c4", parentSessionKey: "p1", subagentRole: "leaf", status: "killed" }),
      sub({ key: "c5", parentSessionKey: "p1", subagentRole: "leaf", status: "timeout" }),
    ]);
    expect(m.size).toBe(0);
  });

  it("r4: fork 子行（forkedFromParent）不向上传递，即便 running", () => {
    const m = activeDescendants([
      sub({ key: "f1", parentSessionKey: "p1", forkedFromParent: true, status: "running" }),
    ]);
    expect(m.size).toBe(0);
  });

  it("r7(红灯·小M复测场景): 根 → dashboard 子(无subagentRole,done) → running 孙代(subagentRole) — 根感知子树活跃", () => {
    const m = activeDescendants([
      sub({ key: "root", childSessions: ["mid"] }),
      sub({ key: "mid", parentSessionKey: "root", childSessions: ["leaf1"], status: "done" }),
      sub({ key: "leaf1", parentSessionKey: "mid", subagentRole: "leaf", status: "running" }),
    ]);
    expect(m.get("mid")).toBe(1);
    expect(m.get("root")).toBe(1);
  });

  it("r8: childSessions 边与 parentSessionKey 边互证不重复计数", () => {
    const m = activeDescendants([
      sub({ key: "p1", childSessions: ["c1"] }),
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "running" }),
    ]);
    expect(m.get("p1")).toBe(1);
  });

  it("r9: 多层聚合（直接活跃 + 深层活跃分层归属）", () => {
    const m = activeDescendants([
      sub({ key: "root", childSessions: ["mid", "leafA"] }),
      sub({ key: "mid", parentSessionKey: "root", childSessions: ["leafB"] }),
      sub({ key: "leafA", parentSessionKey: "root", subagentRole: "leaf", status: "running" }),
      sub({ key: "leafB", parentSessionKey: "mid", subagentRole: "leaf", status: "queued" }),
    ]);
    expect(m.get("root")).toBe(2); // leafA(直接) + leafB(经 mid)
    expect(m.get("mid")).toBe(1); // leafB
  });

  it("r10: 环引用不爆炸（有限非负返回）", () => {
    const m = activeDescendants([
      sub({ key: "a", parentSessionKey: "b", status: "running" }),
      sub({ key: "b", parentSessionKey: "a", status: "running" }),
    ]);
    const va = m.get("a"), vb = m.get("b");
    expect(Number.isFinite(va)).toBe(true);
    expect(Number.isFinite(vb)).toBe(true);
    expect(va ?? -1).toBeGreaterThan(0);
    expect(vb ?? -1).toBeGreaterThan(0);
  });

  it("r11: fork 子行自身有 running 子智能体也不向 fork 源传递", () => {
    const m = activeDescendants([
      sub({ key: "src", childSessions: ["fork"] }),
      sub({ key: "fork", parentSessionKey: "src", forkedFromParent: true, childSessions: ["g1"] }),
      sub({ key: "g1", parentSessionKey: "fork", subagentRole: "leaf", status: "running" }),
    ]);
    expect(m.get("src") ?? 0).toBe(0);
    expect(m.get("fork")).toBe(1);
  });
});

describe("isBusyRow · 忙碌语义", () => {
  const empty = new Map<string, number>();

  it("b1: 自身 running → busy", () => {
    expect(isBusyRow(sub({ key: "p1", status: "running" }), empty)).toBe(true);
  });

  it("b2: 自身 done + 子树有活跃 → busy", () => {
    expect(isBusyRow(sub({ key: "p1", status: "done" }), new Map([["p1", 2]]))).toBe(true);
  });

  it("b3: 自身 done + 子树无活跃 → 非 busy", () => {
    expect(isBusyRow(sub({ key: "p1", status: "done" }), empty)).toBe(false);
  });
});

describe("maskStateOf · waitsub 状态（err > work > waitsub > reply > waityou > idle）", () => {
  it("m1: 等待子任务的会话不再判为 idle", () => {
    expect(maskStateOf(parentSession(), W, A, 1).key).toBe("waitsub");
  });

  it("m2: 无活跃子树时同一会话保持 idle 基线", () => {
    expect(maskStateOf(parentSession(), W, A, 0).key).toBe("idle");
  });

  it("m3: 父自身 running → work 优先于 waitsub", () => {
    expect(maskStateOf(parentSession({ status: "running" }), W, A, 1).key).toBe("work");
  });

  it("m4: 父自身 failed → err 优先级最高", () => {
    expect(maskStateOf(parentSession({ status: "failed" }), W, A, 1).key).toBe("err");
  });

  it("m5: 有未读也判 waitsub（未读经 nmeta 展示不丢失）", () => {
    const st = maskStateOf(parentSession({ unread: true }), W, A, 1);
    expect(st.key).toBe("waitsub");
    expect(st.unread).toBe(true);
  });

  it("m6: 有预览也判 waitsub（不是『等你输入』）且正文带子任务计数", () => {
    const st = maskStateOf(
      parentSession({ lastAssistantMessage: { text: "已分派子任务", timestamp: Date.now() } }),
      W,
      A,
      2,
    );
    expect(st.key).toBe("waitsub");
    expect(st.body).toContain("2 个子任务执行中");
  });

  it("m7: 子树全部终态（subCount=0）回落 waityou 原判定", () => {
    expect(
      maskStateOf(parentSession({ lastAssistantMessage: { text: "已分派子任务", timestamp: Date.now() } }), W, A, 0).key,
    ).toBe("waityou");
  });

  it("m8: 元数据带子任务计数，时长口径『已等』且按 WAIT 上限封顶", () => {
    const st = maskStateOf(parentSession(), W, A, 3);
    expect(st.meta).toContain("3 个子任务执行中");
    expect(st.durCapLabel).toBe("已等");
    expect(st.durMin).toBeLessThanOrEqual(30);
  });

  it("m9(红灯·小M 13:08): waityou 标题去掉 Agent 名前缀，直接短语化且不含「AI」", () => {
    const st = maskStateOf(
      parentSession({ lastAssistantMessage: { text: "已分派子任务", timestamp: Date.now() } }),
      W,
      A,
      0,
    );
    expect(st.key).toBe("waityou");
    expect(st.ntitle).not.toContain("AI");
    expect(st.ntitle.length).toBeGreaterThan(0);
    expect(st.ntitle).not.toContain("Agent");
  });

  it("m10: reply 标题同样短语化，不含「AI」/「Agent」", () => {
    const st = maskStateOf(parentSession({ unread: true }), W, A, 0);
    expect(st.key).toBe("reply");
    expect(st.ntitle).not.toContain("AI");
    expect(st.ntitle).not.toContain("Agent");
  });

  it("m11: 同一会话标题稳定（哈希取词不随 tick 闪变）", () => {
    const s1 = maskStateOf(parentSession(), W, A, 0);
    const s2 = maskStateOf(parentSession(), W, A, 0);
    expect(s1.ntitle).toBe(s2.ntitle);
  });

  it("m12: waitsub 标题短语化（无前缀）+ 计数仍在正文", () => {
    const st = maskStateOf(parentSession(), W, A, 2);
    expect(st.key).toBe("waitsub");
    expect(st.ntitle).toBe("子任务执行中");
    expect(st.body).toContain("2 个子任务执行中");
  });
});

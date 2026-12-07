/**
 * REQ-20261207-waitsub-mask-state 准入测试（2026-12-07）
 *
 * 缺陷（小M 报障）：等待子智能体的父会话（spawn 后 yield/agents_wait 挂起：
 * hasActiveRun=false、status=done、无未读、无预览）被蒙版判为 idle「空闲会话」。
 * 修复语义：名册子行（subagentRole 非空且 parentSessionKey 指向该会话且自身活跃）
 * 反查父会话 → 新状态 waitsub；互斥链 err > work > waitsub > reply > waityou > idle。
 * fork 行（forkedFromParent=true、无 subagentRole）不得计入（实测两类行并存）。
 */
import { describe, it, expect } from "vitest";
import { activeSubParents, isBusyRow, type SubBusyRow } from "../src/session-state";
import { maskStateOf } from "../src/control-ui";

/** 构造子行（判定字段最小集） */
function sub(over: Partial<SubBusyRow> = {}): SubBusyRow {
  return { key: "c1", ...over };
}

/** 构造 maskStateOf 入参：等待子智能体的典型父会话（run 已结束、无未读、无预览） */
function parentSession(over: Record<string, unknown> = {}): Parameters<typeof maskStateOf>[0] {
  return {
    key: "p1",
    lastActivityAt: Date.now() - 5 * 60000,
    ...over,
  } as Parameters<typeof maskStateOf>[0];
}

const W = 320; // tier2 宽度
const A = 0.2; // 面积占比

describe("activeSubParents · 子行反查父会话", () => {
  it("r1: running 子行计入父会话", () => {
    const m = activeSubParents([
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "running" }),
    ]);
    expect(m.get("p1")).toBe(1);
  });

  it("r2: queued 子行与 hasActiveRun 子行均计入", () => {
    const m = activeSubParents([
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "queued" }),
      sub({ key: "c2", parentSessionKey: "p1", subagentRole: "leaf", hasActiveRun: true }),
    ]);
    expect(m.get("p1")).toBe(2);
  });

  it("r3: done/failed/interrupted/killed/timeout 子行不计入（子全部终态后父回落）", () => {
    const m = activeSubParents([
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "done" }),
      sub({ key: "c2", parentSessionKey: "p1", subagentRole: "leaf", status: "failed" }),
      sub({ key: "c3", parentSessionKey: "p1", subagentRole: "leaf", status: "interrupted" }),
      sub({ key: "c4", parentSessionKey: "p1", subagentRole: "leaf", status: "killed" }),
      sub({ key: "c5", parentSessionKey: "p1", subagentRole: "leaf", status: "timeout" }),
    ]);
    expect(m.size).toBe(0);
  });

  it("r4: fork 行（parentSessionKey 有值但无 subagentRole）不计入", () => {
    const m = activeSubParents([
      sub({ key: "f1", parentSessionKey: "p1", forkedFromParent: true, status: "running" } as Partial<SubBusyRow>),
    ]);
    expect(m.size).toBe(0);
  });

  it("r5: 多子聚合到同一父键，不同父互不串扰", () => {
    const m = activeSubParents([
      sub({ key: "c1", parentSessionKey: "p1", subagentRole: "leaf", status: "running" }),
      sub({ key: "c2", parentSessionKey: "p1", subagentRole: "leaf", status: "running" }),
      sub({ key: "c3", parentSessionKey: "p2", subagentRole: "orchestrator", status: "queued" }),
    ]);
    expect(m.get("p1")).toBe(2);
    expect(m.get("p2")).toBe(1);
  });

  it("r6: 无 parentSessionKey 或无 subagentRole 的行不计入", () => {
    const m = activeSubParents([
      sub({ key: "c1", status: "running" }),
      sub({ key: "c2", parentSessionKey: "p1", status: "running" }),
    ]);
    expect(m.size).toBe(0);
  });
});

describe("isBusyRow · 忙碌语义", () => {
  const empty = new Map<string, number>();

  it("b1: 自身 running → busy（与子无关）", () => {
    expect(isBusyRow(sub({ key: "p1", status: "running" }), empty)).toBe(true);
  });

  it("b2: 自身 done + 名下有活跃子 → busy（等待子智能体）", () => {
    expect(isBusyRow(sub({ key: "p1", status: "done" }), new Map([["p1", 2]]))).toBe(true);
  });

  it("b3: 自身 done + 无活跃子 → 非 busy", () => {
    expect(isBusyRow(sub({ key: "p1", status: "done" }), empty)).toBe(false);
  });
});

describe("maskStateOf · waitsub 状态（互斥链 err > work > waitsub > reply > waityou > idle）", () => {
  it("m1(红灯): 等待子智能体的会话不再判为 idle", () => {
    expect(maskStateOf(parentSession(), W, A, 1).key).toBe("waitsub");
  });

  it("m2: 无活跃子时同一会话保持 idle 基线", () => {
    expect(maskStateOf(parentSession(), W, A, 0).key).toBe("idle");
  });

  it("m3: 父自身 running → work 优先于 waitsub", () => {
    expect(maskStateOf(parentSession({ status: "running" }), W, A, 1).key).toBe("work");
  });

  it("m4: 父自身 failed → err 优先级最高", () => {
    expect(maskStateOf(parentSession({ status: "failed" }), W, A, 1).key).toBe("err");
  });

  it("m5: 有未读也判 waitsub（子代理在场=外勤中，未读经 nmeta 展示）", () => {
    const st = maskStateOf(parentSession({ unread: true }), W, A, 1);
    expect(st.key).toBe("waitsub");
    expect(st.unread).toBe(true);
  });

  it("m6: 有预览也判 waitsub（不是『等你输入』）且正文带子计数", () => {
    const st = maskStateOf(
      parentSession({ lastAssistantMessage: { text: "已分派子任务", timestamp: Date.now() } }),
      W,
      A,
      2,
    );
    expect(st.key).toBe("waitsub");
    expect(st.body).toContain("2 个子智能体执行中");
  });

  it("m7: 子全部终态（subCount=0）回落 waityou 原判定", () => {
    expect(
      maskStateOf(parentSession({ lastAssistantMessage: { text: "已分派子任务", timestamp: Date.now() } }), W, A, 0).key,
    ).toBe("waityou");
  });

  it("m8: 元数据行带子计数，时长口径『已等』且按 WAIT 上限封顶", () => {
    const st = maskStateOf(parentSession(), W, A, 3);
    expect(st.meta).toContain("3 个子智能体执行中");
    expect(st.durCapLabel).toBe("已等");
    expect(st.durMin).toBeLessThanOrEqual(30);
  });
});

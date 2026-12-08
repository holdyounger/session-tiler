/**
 * REQ-20261207-waitsub-mask-state 准入测试 · 第二轮（2026-12-07）
 *
 * 小M 复测反馈：多级派生树的根会话（根 → dashboard 子会话 → 运行中子智能体）
 * 仍显示「等你输入」——第一轮只认「直接子行 + subagentRole」，中间 dashboard 行
 * 无 subagentRole 导致传递链断裂。第二轮改为 activeDescendants 子树活跃传递
 * （parentSessionKey ∪ childSessions 双向互证，fork 边不传递，记忆化 DFS 防环）。
 * 文案第二轮：reply/waityou/waitsub 标题带 Agent 名（不再写死「AI」）。
 */
import { describe, it, expect, vi } from "vitest";
import { activeDescendants, isBusyRow, type SubBusyRow } from "../src/session-state";
import { maskStateOf, fmtDur, suppressNonPrimaryPanePointer } from "../src/control-ui";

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

  it("m2: 无活跃子树时回落基线（R3 后 bare 会话判 fresh 新会话，不再 idle）", () => {
    expect(maskStateOf(parentSession(), W, A, 0).key).toBe("fresh");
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

  it("m8: 元数据带子任务计数，时长口径『已等』显示真实时长（BUG1 修复：cap 只封热度不封文本）", () => {
    const st = maskStateOf(parentSession({ lastActivityAt: Date.now() - 2 * 3_600_000 }), W, A, 3);
    expect(st.meta).toContain("3 个子任务执行中");
    expect(st.durCapLabel).toBe("已等");
    expect(st.durMin).toBeGreaterThan(110); // ≈120 分，不再钳到 30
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

  /* ---- BUG 修复红灯（2026-12-07 小M 报障）----
     BUG1：蒙版时长文本被 DUR_CAPS 钳制——40 小时前回复显示「已等 30 分」。
     语义拍板：cap 只用于热度比例（ratio 饱和），文本显示真实时长。 */
  it("b1(红灯·BUG1): waityou 40 小时等待 durMin≈2400 不封顶 30，热度 ratio 饱和为 1", () => {
    const st = maskStateOf(
      parentSession({
        lastActivityAt: Date.now() - 40 * 3_600_000,
        lastAssistantMessage: { text: "已完成", timestamp: Date.now() - 40 * 3_600_000 },
      }),
      W,
      A,
      0,
    );
    expect(st.key).toBe("waityou");
    expect(st.durMin).toBeGreaterThan(2390);
    expect(st.durMin).toBeLessThan(2410);
    expect(st.ratio).toBe(1);
  });

  it("b2(红灯·BUG1): err 4 小时前失败 durMin≈240 不封顶 60，ratio ≤ 1", () => {
    const st = maskStateOf(parentSession({ status: "failed", lastActivityAt: Date.now() - 4 * 3_600_000 }), W, A, 0);
    expect(st.key).toBe("err");
    expect(st.durMin).toBeGreaterThan(230);
    expect(st.ratio).toBeLessThanOrEqual(1);
  });

  it("b3(红灯·BUG1): idle 10 小时 durMin≈600 不封顶 480，ratio ≤ 1（R3 后用仅用户消息会话命中 idle 残余路径）", () => {
    const st = maskStateOf(parentSession({ lastActivityAt: Date.now() - 10 * 3_600_000, lastMessagePreview: "仅有的用户消息" }), W, A, 0);
    expect(st.key).toBe("idle");
    expect(st.durMin).toBeGreaterThan(590);
    expect(st.ratio).toBeLessThanOrEqual(1);
  });

  it("b4(红灯·BUG1): fmtDur 时/天档——40 时显示 1 天 16 时，3 天显示 3 天 0 时", () => {
    expect(fmtDur(0.5)).toBe("刚刚");
    expect(fmtDur(30)).toBe("30 分");
    expect(fmtDur(600)).toBe("10 时 0 分");
    expect(fmtDur(2400)).toBe("1 天 16 时");
    expect(fmtDur(4320)).toBe("3 天 0 时");
    expect(fmtDur(4530)).toBe("3 天 3 时");
  });

  /* BUG2：宿主 handlePaneFocus 绑 cell pointerdown 且不过滤按键，右键穿透激活窗格
     （蒙版被摘+布局重调）。守卫：非主键 pointerdown 在 cell 内 → stopPropagation。 */
  function fakePtr(button: number, inCell: boolean): PointerEvent {
    return {
      button,
      target: inCell ? { closest: () => ({}) } : { closest: () => null },
      stopPropagation: vi.fn(),
    } as unknown as PointerEvent;
  }

  it("b5(红灯·BUG2): 右键在 cell 内被拦截，左键放行，cell 外不拦", () => {
    const right = fakePtr(2, true);
    suppressNonPrimaryPanePointer(right);
    expect(right.stopPropagation).toHaveBeenCalledTimes(1);

    const middle = fakePtr(1, true);
    suppressNonPrimaryPanePointer(middle);
    expect(middle.stopPropagation).toHaveBeenCalledTimes(1);

    const left = fakePtr(0, true);
    suppressNonPrimaryPanePointer(left);
    expect(left.stopPropagation).not.toHaveBeenCalled();

    const outside = fakePtr(2, false);
    suppressNonPrimaryPanePointer(outside);
    expect(outside.stopPropagation).not.toHaveBeenCalled();
  });
});

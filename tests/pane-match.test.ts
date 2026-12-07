import { describe, it, expect } from "vitest";
import {
  sessionTitle,
  matchRowsByTitle,
  assignByTitles,
  emptyBind,
  SHORT_TITLE_MIN,
  REVERSE_INCLUDE_MIN,
  FUZZY_CONFIRM_TICKS,
} from "../src/pane-match";

/**
 * REQ-20261207 P1 · 快捷键/窗格切换后多窗格塌缩（1,2,3,4,5,6 → 1,1,1,1,1,6）修复回归。
 * 与 2026-12-07 node 断言（/tmp/st-pm-assert.mjs，esbuild bundle 真实执行 28/28 PASS）1:1 对应；
 * 本文件供 devDependencies 完整的环境（CI）执行。
 */

type Row = { key: string; displayName: string };
const mk = (key: string, displayName: string): Row => ({ key, displayName });
const baseRows: Row[] = ["1", "2", "3", "4", "5", "6"].map((n) => mk("s" + n, "session-" + n));
const keysOf = (asg: { s: { key: string } | null }[]) => asg.map((a) => (a.s ? a.s.key : null));
const kindsOf = (asg: { kind: string }[]) => asg.map((a) => a.kind);
const asRows = (rows: Row[]) => rows as never[];

describe("pane-match · 稳定态精确匹配（精确路径零变化）", () => {
  it("a: 6 窗格稳定态全对 1..6，全部 exact", () => {
    const binds = new Map();
    const r1 = assignByTitles(
      asRows(baseRows),
      ["session-1", "session-2", "session-3", "session-4", "session-5", "session-6"],
      binds,
    );
    expect(keysOf(r1)).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
    expect(kindsOf(r1)).toEqual(Array(6).fill("exact"));
  });
});

describe("pane-match · 中间态风暴（塌缩根因回归）", () => {
  it("b: 全部 pane title 变 2 字 agent 名 → 粘滞保持 1..6 不塌缩，纯函数拒绝短 title 模糊", () => {
    const binds = new Map();
    assignByTitles(
      asRows(baseRows),
      ["session-1", "session-2", "session-3", "session-4", "session-5", "session-6"],
      binds,
    );
    const storm = ["op", "dev", "qa", "db", "ui", "sec"];
    for (let tick = 1; tick <= 3; tick++) {
      const r = assignByTitles(asRows(baseRows), storm, binds);
      expect(keysOf(r)).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
      expect(kindsOf(r)).toEqual(Array(6).fill("sticky"));
    }
    // 收紧后纯函数：2 字 title 一律拒绝模糊（旧实现此处返回 s1 → 多格吸附塌缩源头）
    for (const t of storm) expect(matchRowsByTitle(asRows(baseRows), t)).toBeNull();
  });

  it("c: 风暴结束恢复真实 title → 全部 exact 回正", () => {
    const binds = new Map();
    assignByTitles(
      asRows(baseRows),
      ["session-1", "session-2", "session-3", "session-4", "session-5", "session-6"],
      binds,
    );
    assignByTitles(asRows(baseRows), ["op", "dev", "qa", "db", "ui", "sec"], binds);
    const r = assignByTitles(
      asRows(baseRows),
      ["session-1", "session-2", "session-3", "session-4", "session-5", "session-6"],
      binds,
    );
    expect(keysOf(r)).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
    expect(kindsOf(r)).toEqual(Array(6).fill("exact"));
  });
});

describe("pane-match · 同名/包含关系去重", () => {
  it("d: 真实同名 fork——两行同名 proj，两格各得一行（f1/f2），不吸附同一行", () => {
    const rows = [mk("f1", "proj"), mk("f2", "proj"), mk("s9", "session-9")];
    const binds = new Map();
    const t1 = assignByTitles(asRows(rows), ["proj", "proj"], binds);
    expect(keysOf(t1)).toEqual(["f1", null]); // p0 精确占用，p1 provisional 不重复显示
    expect(kindsOf(t1)).toEqual(["exact", "none"]);
    const t2 = assignByTitles(asRows(rows), ["proj", "proj"], binds);
    expect(keysOf(t2)).toEqual(["f1", "f2"]); // p1 模糊去重转正 f2
    expect(kindsOf(t2)[1]).toBe("fuzzy");
  });

  it("f2: 长 title 塌缩路径去重——pB 截断串跳过 pA 精确占用的行", () => {
    const rows = [mk("s1", "session-1"), mk("s2", "session-1-b")];
    const binds = new Map();
    const q1 = assignByTitles(asRows(rows), ["session-1", "session-1"], binds);
    expect(keysOf(q1)).toEqual(["s1", null]);
    const q2 = assignByTitles(asRows(rows), ["session-1", "session-1"], binds);
    expect(keysOf(q2)).toEqual(["s1", "s2"]); // 旧实现双格同 s1
  });
});

describe("pane-match · 新 pane 绑定生命周期", () => {
  it("e: 模糊 provisional → 连续 2 tick 转正；精确立即绑定", () => {
    const rows = [...baseRows, mk("r7", "release-build-7")];
    const binds = new Map();
    const t1 = assignByTitles(asRows(rows), ["release-build"], binds);
    expect(t1[0].s).toBeNull(); // 不显示未转正候选
    expect(t1[0].kind).toBe("none");
    const t2 = assignByTitles(asRows(rows), ["release-build"], binds);
    expect(t2[0].s?.key).toBe("r7");
    expect(t2[0].kind).toBe("fuzzy");
    const b2 = new Map();
    const tx = assignByTitles(asRows(rows), ["session-3"], b2);
    expect(tx[0].s?.key).toBe("s3");
    expect(tx[0].kind).toBe("exact");
  });

  it("f3: 粘滞会话关闭 → 失效显示 null 不误吸；回归 roster → 精确回绑", () => {
    const binds = new Map();
    const six = ["op", "dev", "qa", "db", "session-5", "sec"];
    assignByTitles(
      asRows(baseRows),
      ["session-1", "session-2", "session-3", "session-4", "session-5", "session-6"],
      binds,
    );
    const gone = baseRows.filter((r) => r.key !== "s5");
    const g1 = assignByTitles(asRows(gone), six, binds);
    expect(g1[4].s).toBeNull();
    expect(g1[4].kind).toBe("none");
    const g3 = assignByTitles(asRows(baseRows), six, binds);
    expect(g3[4].s?.key).toBe("s5");
    expect(g3[4].kind).toBe("exact");
  });
});

describe("pane-match · 严格匹配门控", () => {
  it("f1: 短 session 名(<6 字)不被 pane 长 title 反向包含吸走；精确同名不受门控影响", () => {
    const rows = [mk("ops1", "ops"), mk("big1", "big-runner-pipeline")];
    expect(matchRowsByTitle(asRows(rows), "ops is deploying the service")).toBeNull();
    expect(matchRowsByTitle(asRows(rows), "ops")?.key).toBe("ops1");
  });

  it("g: 门控常量与 emptyBind 形状", () => {
    expect(SHORT_TITLE_MIN).toBe(4);
    expect(REVERSE_INCLUDE_MIN).toBe(6);
    expect(FUZZY_CONFIRM_TICKS).toBe(2);
    expect(emptyBind()).toEqual({ boundKey: null, streak: 0, pendingKey: null });
    expect(sessionTitle(mk("k9", ""))).toBe("k9"); // 空展示名回退 key
  });
});

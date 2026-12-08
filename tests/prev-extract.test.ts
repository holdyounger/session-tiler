import { describe, it, expect } from "vitest";
import {
  splitSegments,
  extractSteps,
  extractPrevPoints,
  prevViewOf,
  type PrevPoint,
} from "../src/prev-extract";
import { V3_BRIEFS } from "./fixtures/v3-briefs";

const A = V3_BRIEFS.find((b) => b.id === "sess-lab-a")!;
const B = V3_BRIEFS.find((b) => b.id === "sess-lab-b")!;
const C = V3_BRIEFS.find((b) => b.id === "sess-lab-c")!;
const D = V3_BRIEFS.find((b) => b.id === "sess-lab-d")!;

describe("splitSegments · lead-mark 段切分", () => {
  it("s1: lead 标记段切出（句终符后的 emoji 开新段）", () => {
    const segs = splitSegments(A.text);
    expect(segs.length).toBeGreaterThan(10);
    expect(segs.some((s) => s.startsWith("✅"))).toBe(true);
    expect(segs.some((s) => s.startsWith("📈"))).toBe(true);
    expect(segs.some((s) => s.startsWith("❓"))).toBe(true);
  });

  it("s2: 空文本 → 空数组", () => {
    expect(splitSegments("")).toEqual([]);
  });

  it("s3: 无标记纯文本 → 单段保留（不丢内容）", () => {
    expect(splitSegments("这是一段没有标记的普通说明文字。")).toEqual(["这是一段没有标记的普通说明文字。"]);
  });
});

describe("extractSteps · 步骤行提取", () => {
  it("t1: A 案长文切出带标题+副行的步骤行（冒号切分）", () => {
    const rows = extractSteps(A.text);
    expect(rows.length).toBeGreaterThanOrEqual(8);
    const first = rows[0];
    expect(first.mark).toBe("✅");
    expect(first.title).toContain("注释补全完成");
    expect(first.detail.length).toBeGreaterThan(0);
    const archive = rows.find((r) => r.mark === "📎");
    expect(archive?.title).toContain("产物");
  });

  it("t2: maxSteps 钳制上限", () => {
    expect(extractSteps(A.text, 3).length).toBe(3);
  });

  it("t3: 纯无标记段落 → 「·」句子回退行（demo idle 词表符号）", () => {
    const rows = extractSteps("第一句说明。第二句补充。");
    expect(rows.length).toBe(2);
    expect(rows[0].mark).toBe("·");
    expect(rows[1].title).toContain("第二句");
  });

  it("t4: 空文本 → 空（renderMask 据此隐藏 steps 区）", () => {
    expect(extractSteps("")).toEqual([]);
  });
});

describe("extractPrevPoints · 增量要点（V6 口径：待拍板/量化收益/风险/你侧待办）", () => {
  it("p1: A 案——量化收益（green）与 你侧待办（amber·问卷）要点成立（生产语义：传 covered）", () => {
    const steps = extractSteps(A.text);
    const covered = steps.map((r) => r.title + " " + r.detail).join(" ");
    const pts = extractPrevPoints(A.text, { covered });
    const benefit = pts.find((p) => p.tone === "green");
    expect(benefit).toBeTruthy();
    expect(benefit!.txt).toContain("41%");
    const todo = pts.find((p) => p.txt.includes("问卷"));
    expect(todo).toBeTruthy();
    expect(todo!.tag.includes("你侧待办")).toBe(true);
  });

  it("p2: C 案——待拍板（amber）与灰度基线（teal）要点成立", () => {
    const pts = extractPrevPoints(C.text);
    const decision = pts.find((p) => p.tag.includes("待拍板"));
    expect(decision).toBeTruthy();
    expect(decision!.txt).toContain("跳板机");
    const baseline = pts.find((p) => p.tone === "teal");
    expect(baseline).toBeTruthy();
    expect(baseline!.txt).toMatch(/丢包|基线/);
  });

  it("p3: B 案——交付形态（blue）要点成立", () => {
    const pts = extractPrevPoints(B.text);
    const deliv = pts.find((p) => p.tone === "blue");
    expect(deliv).toBeTruthy();
    expect(deliv!.txt).toMatch(/三档重排|升级工单/);
  });

  it("p4: D 案——待确认告警（amber/todo 系）要点成立", () => {
    const pts = extractPrevPoints(D.text);
    const todo = pts.find((p) => p.tone === "amber" || p.tone === "purple");
    expect(todo).toBeTruthy();
    expect(todo!.txt).toContain("告警");
  });

  it("p5: steps 覆盖过滤——同段信息已被 steps 呈现时不再进 prev", () => {
    const steps = extractSteps(D.text);
    const covered = steps.map((r) => r.title + " " + r.detail).join("\n");
    const without = extractPrevPoints(D.text, { covered });
    const with0 = extractPrevPoints(D.text);
    // 覆盖过滤后要点数不增（只减或持平），且确实发生了削减
    expect(without.length).toBeLessThanOrEqual(with0.length);
    expect(without.length).toBeLessThan(with0.length);
  });

  it("p6: 决策细分——「需要你决策/选择」走 purple", () => {
    const pts = extractPrevPoints("❓ 需要你决策：TCP 状态机注释是否补时序图，等你确认后归档。");
    expect(pts[0].tone).toBe("purple");
    expect(pts[0].tag).toContain("需要你决策");
  });

  it("p7: 上限钳制与确定性（同输入同输出）", () => {
    const x = extractPrevPoints(A.text, { max: 2 });
    expect(x.length).toBeLessThanOrEqual(2);
    expect(JSON.stringify(extractPrevPoints(A.text))).toBe(JSON.stringify(extractPrevPoints(A.text)));
  });

  it("p8: 空文本/纯闲聊不造要点", () => {
    expect(extractPrevPoints("")).toEqual([]);
    expect(extractPrevPoints("收到，我去看看。")).toEqual([]);
  });
});

describe("prevViewOf · γ 状态驱动（demo prevHTML gamma 分支同构）", () => {
  const pts: PrevPoint[] = [
    { tag: "⚠️ 待拍板", tone: "amber", txt: "① 跳板机走新策略还是旧通道" },
    { tag: "📊 灰度基线", tone: "teal", txt: "丢包 <0.1%" },
    { tag: "🧭 交付形态", tone: "blue", txt: "三档重排" },
  ];

  it("v1: waityou/askyou/err → expanded 全展开", () => {
    for (const st of ["waityou", "askyou", "err"]) {
      const v = prevViewOf(st, pts);
      expect(v.mode).toBe("expanded");
      expect(v.rows.length).toBe(3);
    }
  });

  it("v2: work/waitsub/reply → collapsed 1 行 + 计数", () => {
    for (const st of ["work", "waitsub", "reply"]) {
      const v = prevViewOf(st, pts);
      expect(v.mode).toBe("collapsed");
      expect(v.rows.length).toBe(1);
      if (v.mode === "collapsed") expect(v.hiddenCount).toBe(2);
    }
  });

  it("v3: idle/fresh 或无要点 → off 隐藏", () => {
    expect(prevViewOf("idle", pts).mode).toBe("off");
    expect(prevViewOf("fresh", pts).mode).toBe("off");
    expect(prevViewOf("waityou", []).mode).toBe("off");
  });
});

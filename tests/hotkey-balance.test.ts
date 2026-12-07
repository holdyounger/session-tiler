import { describe, it, expect, beforeEach } from "vitest";
import { balanceTick } from "../src/control-ui";

/**
 * 集成场景（小M 2026-12-07 09:12 质询）：快捷键切换后目标面板是否自动调整大小。
 * 链路：handleHotkey → activatePane → openMain → host.sessions.open（selectedKey 变化）
 *      → 下一轮 balanceTick → cellWeightOf(focused=120) → --st-grow/--st-minh 更新 → CSS 跟随。
 * 本测试直接驱动 balanceTick（500ms tick 的执行体），selectedKey 手动切换模拟 openMain 效果。
 * 注意：balanceTick 内部引用全局 document/window，DOM 必须构造在 vitest 环境全局上。
 */

type Row = { key: string; displayName: string; status?: string; unread?: boolean };


function makeHost(selectedKey: string, rows: Row[]) {
  return {
    sessions: { selectedKey, rows: rows as never[] },
    agents: { selectedId: "" },
  } as never;
}

const rowsOf = (selected: string): Row[] => [
  { key: "k1", displayName: "甲会话" },
  { key: "k2", displayName: "乙会话" },
  { key: "k3", displayName: "丙会话", ...(selected === "k3" ? {} : { status: "running" as const }) },
];

const keyOfName: Record<string, string> = { "甲会话": "k1", "乙会话": "k2", "丙会话": "k3" };

/** 模拟宿主 sessions.open 的完整效果：--active 类转移（SolidJS 行为）+ selectedKey 变化 */
function switchTo(name: string) {
  document
    .querySelectorAll(".chat-split-view__cell--active")
    .forEach((c) => c.classList.remove("chat-split-view__cell--active"));
  const target = [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")].find(
    (c) => c.querySelector(".chat-pane__agent-name")?.textContent === name,
  )!;
  target.classList.add("chat-split-view__cell--active");
  const key = keyOfName[name]!;
  return makeHost(key, rowsOf(key));
}

const growOf = (document: Document, name: string): number =>
  parseInt(
    [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")]
      .find((c) => c.querySelector(".chat-pane__agent-name")?.textContent === name)!
      .style.getPropertyValue("--st-grow"),
    10,
  );

const minhOf = (document: Document, name: string): string =>
    [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")]
      .find((c) => c.querySelector(".chat-pane__agent-name")?.textContent === name)!
      .style.getPropertyValue("--st-minh");

describe("REQ-20261207 集成 · 快捷键切换后目标面板调衡跟随", () => {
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

  it("i1: 初始态（甲=聚焦）甲面板 grow 最大且 minh=300px（v2 档）", () => {
    balanceTick(makeHost("k1", rowsOf("k1")));
    expect(growOf(document, "甲会话")).toBeGreaterThan(growOf(document, "乙会话"));
    expect(minhOf(document, "甲会话")).toBe("300px");
    expect(minhOf(document, "乙会话")).toBe("96px"); // 闲置保底档（v2）
  });

  it("i2: 快捷键切到丙后，下一轮 tick 丙面板变大（grow 反超）且 minh=300px（v2），甲退居保底档", () => {
    balanceTick(makeHost("k1", rowsOf("k1"))); // 初始态
    const g1Before = growOf(document, "甲会话");
    // —— 快捷键切换发生：openMain → selectedKey 变为 k3，宿主 --active 类转移到丙 ——
    balanceTick(switchTo("丙会话"));
    const g3After = growOf(document, "丙会话");
    const g1After = growOf(document, "甲会话");
    expect(g3After).toBeGreaterThan(g1After); // 目标面板吃大头
    expect(minhOf(document, "丙会话")).toBe("300px"); // 聚焦档（v2）
    expect(minhOf(document, "甲会话")).toBe("96px"); // 失焦降档（v2 闲置保底档）
    expect(g3After).toBeGreaterThan(g1Before); // 目标面板比切换前的甲还大
  });

  it("i3: 连续快捷键切换（丙→乙）每轮跟随，无双写残留", () => {
    balanceTick(switchTo("丙会话"));
    balanceTick(switchTo("乙会话"));
    balanceTick(switchTo("乙会话")); // 稳态再跑一轮（幂等）
    expect(minhOf(document, "乙会话")).toBe("300px");
    expect(minhOf(document, "丙会话")).toBe("132px"); // 失焦但 running：有状态数据档（v2，waitsub 同档）
    expect(minhOf(document, "甲会话")).toBe("96px");
  });

  it("i4: 调衡开关类挂载：balanceTick 后容器有 .st-balance-on（css 规则生效前提）", () => {
    balanceTick(makeHost("k1", rowsOf("k1")));
    expect(document.querySelector(".chat-split-view")!.classList.contains("st-balance-on")).toBe(true);
  });
});

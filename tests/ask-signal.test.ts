/**
 * @file REQ-20261208-mask-askyou · askyou「需要你决策」状态测试
 * @author 爪爪 [sess:zhuazhua-main]
 * @date 2026-12-08
 *
 * 覆盖：detectAskSignal（ask_user 未决卡 / exec 审批卡 DOM 检测）
 *      + maskStateOf askyou 分支（优先级插队 err 后 work 前；反向守卫现状不变）。
 */
import { describe, it, expect } from "vitest";
import { detectAskSignal } from "../src/ask-signal";
import { maskStateOf } from "../src/control-ui";

/** 构造窗格 DOM（happy-dom 真环境） */
function paneWith(html: string): HTMLElement {
  const pane = document.createElement("div");
  pane.innerHTML = html;
  return pane;
}

/** 宿主聊天视图工具行形态：running 态行 + 卡片头部渲染原工具名 */
const toolRow = (running: boolean, text: string) =>
  `<div class="chat-tool-row${running ? " chat-tool-row--running" : ""}"><div class="chat-tool-card"><span class="toolName">${text}</span></div></div>`;

describe("detectAskSignal · askyou DOM 检测", () => {
  it("a1(红灯): running 行内含 ask_user → true", () => {
    const el = paneWith(toolRow(true, "ask_user"));
    expect(detectAskSignal(el)).toBe(true);
  });

  it("a2(红灯): running 行不含 ask_user（exec 工具运行中）→ false", () => {
    const el = paneWith(toolRow(true, "exec"));
    expect(detectAskSignal(el)).toBe(false);
  });

  it("a3(红灯): ask_user 文本但行非 running（已答完）→ false", () => {
    const el = paneWith(toolRow(false, "ask_user") + toolRow(false, "exec"));
    expect(detectAskSignal(el)).toBe(false);
  });

  it("a4(红灯): exec 审批卡存在 → true", () => {
    const el = paneWith(
      `<div class="exec-approval-card"><div class="exec-approval-title">rm -rf dist/</div></div>`,
    );
    expect(detectAskSignal(el)).toBe(true);
  });

  it("a5(红灯): 空窗格 → false", () => {
    expect(detectAskSignal(paneWith(""))).toBe(false);
  });

  it("a6(守卫): 检测异常不抛出（降级 false）", () => {
    const broken = { querySelectorAll: () => { throw new Error("host dom changed"); } };
    expect(detectAskSignal(broken as unknown as ParentNode)).toBe(false);
  });
});

/** 会话行构造（与 session-state.test.ts 同模式） */
function session(over: Record<string, unknown> = {}): Parameters<typeof maskStateOf>[0] {
  return {
    key: "agent:main:dashboard:askyou-test",
    lastActivityAt: Date.now() - 3 * 60000,
    lastMessagePreview: "三种候选，选哪个？",
    lastAssistantMessage: { text: "三种候选，选哪个？", timestamp: Date.now() - 3 * 60000 },
    ...over,
  } as Parameters<typeof maskStateOf>[0];
}

const W = 320;
const A = 0.2;

describe("maskStateOf · askyou 优先级（err > askyou > work > waitsub > reply > waityou > idle）", () => {
  it("b1(红灯): askPending 压过 running——「假工作中」被修正为 askyou", () => {
    const st = maskStateOf(session({ hasActiveRun: true, status: "running" }), W, A, 0, 400, true);
    expect(st.key).toBe("askyou");
    expect(st.badgeCls).toBe("askyou");
  });

  it("b2(守卫): err 仍最高——failed + askPending 判 err", () => {
    const st = maskStateOf(session({ status: "failed" }), W, A, 0, 400, true);
    expect(st.key).toBe("err");
  });

  it("b3(红灯): askyou 元数据——动作行/时长档/标题池", () => {
    const st = maskStateOf(session(), W, A, 0, 400, true);
    expect(st.label).toBe("等你选择");
    expect(st.actionHint).toBe("点击去选择 →");
    expect(st.durCapLabel).toBe("已等");
    expect(st.level).toBe("low"); /* 3 分 < 30×0.4 */
    expect(st.ntitle.length).toBeGreaterThan(0);
  });

  it("b4(反向守卫): 无 askPending 时 running 仍判 work（现状不变）", () => {
    const st = maskStateOf(session({ hasActiveRun: true, status: "running" }), W, A, 0, 400, false);
    expect(st.key).toBe("work");
  });

  it("b5(反向守卫): 无 askPending 且有预览仍 waityou（现状不变）", () => {
    const st = maskStateOf(session(), W, A, 0, 400, false);
    expect(st.key).toBe("waityou");
  });

  it("b6(反向守卫): 子树活跃仍 waitsub——askyou 只在 askPending 时插队", () => {
    const st = maskStateOf(session(), W, A, 1, 400, false);
    expect(st.key).toBe("waitsub");
  });

  it("b7(红灯): askyou 压过 waitsub（askPending 时）", () => {
    const st = maskStateOf(session(), W, A, 1, 400, true);
    expect(st.key).toBe("askyou");
  });
});

describe("maskStateOf · fresh 新会话态（R3：/new 未启动 ≠ 空闲）", () => {
  const W2 = 320;
  const A2 = 0.2;

  it("d1(红灯): 无助手输出且无消息预览 → fresh「新会话」而非 idle", () => {
    const s = { key: "agent:main:dashboard:fresh-test", lastActivityAt: Date.now() } as Parameters<typeof maskStateOf>[0];
    const st = maskStateOf(s, W2, A2, 0, 400, false);
    expect(st.key).toBe("fresh");
    expect(st.label).toBe("新会话");
    expect(st.meta).toContain("待开工");
    expect(st.actionHint).toBe("发第一条消息启动 →");
  });

  it("d2(反向守卫): 有助手输出仍 waityou（fresh 只吃从未启动的会话）", () => {
    const s = {
      key: "agent:main:dashboard:fresh-test2",
      lastActivityAt: Date.now(),
      lastAssistantMessage: { text: "答复", timestamp: Date.now() },
    } as Parameters<typeof maskStateOf>[0];
    expect(maskStateOf(s, W2, A2, 0, 400, false).key).toBe("waityou");
  });

  it("d3(反向守卫): 无 askPending/waitsub 时 fresh 不抢更高优先级", () => {
    const s = { key: "agent:main:dashboard:fresh-test3", lastActivityAt: Date.now(), unread: true } as Parameters<typeof maskStateOf>[0];
    expect(maskStateOf(s, W2, A2, 0, 400, false).key).toBe("reply");
  });
});

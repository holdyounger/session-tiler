import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { startMaskLayer, maskGeometrySync, maskedPaneEls } from "../src/control-ui";

/**
 * P1D（2026-12-07 切换流畅度）：动画期间蒙版几何逐帧跟随。
 * 背景：maskTick 500ms 一跳，窗格 320ms 过渡期间蒙版几何陈旧后瞬移——小M 实测「不流畅」主视觉源。
 * maskGeometrySync 只同步存在性/几何/形态类，内容仍由 500ms tick 全量更新（骨架 sig="" 必触发渲染）。
 */

function makeHost(selectedKey: string) {
  return {
    sessions: {
      selectedKey,
      rows: [
        { key: "k1", displayName: "甲会话" },
        { key: "k2", displayName: "乙会话" },
      ],
    },
    agents: { selectedId: "" },
  } as never;
}

const DOM = `
  <div class="chat-split-view">
    <div class="chat-split-view__column">
      <div class="chat-split-view__cell chat-split-view__cell--active"><span class="chat-pane__agent-name">甲会话</span></div>
      <div class="chat-split-view__cell"><span class="chat-pane__agent-name">乙会话</span></div>
    </div>
  </div>`;

const cellByName = (name: string): HTMLElement =>
  [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")].find(
    (c) => c.querySelector(".chat-pane__agent-name")?.textContent === name,
  )!;

const raf2 = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

describe("P1D · 蒙版几何动画跟随", () => {
  let dispose: (() => void) | null = null;
  beforeEach(() => {
    document.body.innerHTML = DOM;
  });
  afterEach(() => {
    dispose?.();
    dispose = null;
  });

  it("m1: 初始 tick 后失焦格挂蒙版、聚焦格无蒙版", () => {
    dispose = startMaskLayer(makeHost("k1"));
    const els = maskedPaneEls();
    expect(els).toHaveLength(1);
    expect(els[0].textContent).toContain("乙会话");
    expect(document.querySelector(".st-pmask")).toBeTruthy();
  });

  it("m2: pointerdown 切换后 rAF 跟随摘/挂蒙版（--active 转移）", async () => {
    dispose = startMaskLayer(makeHost("k1"));
    const cellA = cellByName("甲会话");
    const cellB = cellByName("乙会话");
    expect(maskedPaneEls()).toEqual([cellB]);
    // —— 切换发生：宿主 --active 类转移 + 左键 pointerdown（真实点击/快捷键合成同路径）——
    cellA.classList.remove("chat-split-view__cell--active");
    cellB.classList.add("chat-split-view__cell--active");
    cellB.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    await raf2();
    expect(maskedPaneEls()).toEqual([cellA]); // 新聚焦格摘除、原聚焦格补挂
    expect(document.getElementById("st-mask-layer")!.querySelectorAll(".st-pmask").length).toBe(1);
  });

  it("m3: maskGeometrySync 直调——结构增删跟随（新窗格补挂/断连清理）", () => {
    dispose = startMaskLayer(makeHost("k1"));
    expect(maskedPaneEls()).toHaveLength(1);
    // 新增失焦窗格 → 直调同步补挂骨架
    const cellC = document.createElement("div");
    cellC.className = "chat-split-view__cell";
    cellC.innerHTML = '<span class="chat-pane__agent-name">丙会话</span>';
    document.querySelector(".chat-split-view__column")!.append(cellC);
    maskGeometrySync();
    expect(maskedPaneEls()).toContain(cellC);
    // 断连清理
    cellC.remove();
    maskGeometrySync();
    expect(maskedPaneEls()).not.toContain(cellC);
  });

  it("m4: dispose 后蒙版清空、跟随环停止", () => {
    const d = startMaskLayer(makeHost("k1"));
    expect(maskedPaneEls().length).toBeGreaterThan(0);
    d();
    expect(maskedPaneEls()).toHaveLength(0);
    expect(document.querySelectorAll(".st-pmask").length).toBe(0);
  });
});

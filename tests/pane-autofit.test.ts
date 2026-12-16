import { describe, it, expect, beforeEach } from "vitest";
import { balanceTick, setPaneAutoTune, paneAutoTuneEnabled } from "../src/control-ui";

/**
 * 会话窗格自动调整开关（平铺台配置项）。
 * 关闭范围：列宽（widthApply 的 inline width/flex/minWidth）+ 格高（balanceTick 的 --st-grow/--st-minh + st-balance-on）。
 * 蒙版层不在关闭范围内——状态提示保留。
 *
 * 红灯基线：旧代码无 setPaneAutoTune / paneAutoTuneEnabled 导出 → import 失败 = 红灯。
 * 绿灯：开关能切换、关闭瞬间清除已写入的 inline 样式、关闭后 balanceTick 不再写入。
 */

type Row = { key: string; displayName: string; status?: string };

function makeHost(selectedKey = "k1") {
  const rows: Row[] = [
    { key: "k1", displayName: "甲会话" },
    { key: "k2", displayName: "乙会话" },
  ];
  return { sessions: { selectedKey, rows: rows as never[] }, agents: { selectedId: "" } } as never;
}

const columns = () => [...document.querySelectorAll<HTMLElement>(".chat-split-view__column")];
const cells = () => [...document.querySelectorAll<HTMLElement>(".chat-split-view__cell")];
const views = () => [...document.querySelectorAll<HTMLElement>(".chat-split-view")];

describe("平铺台配置项 · 窗格自适应开关", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div class="chat-split-view">
        <div class="chat-split-view__column" style="width:400px;flex:0 1 auto;min-width:0px;">
          <div class="chat-split-view__cell chat-split-view__cell--active"><span class="chat-pane__agent-name">甲会话</span></div>
          <div class="chat-split-view__cell"><span class="chat-pane__agent-name">乙会话</span></div>
        </div>
      </div>`;
    setPaneAutoTune(true); // 每个用例从"开"起步，隔离状态
  });

  it("a1: 开关可切换且默认语义为开", () => {
    expect(paneAutoTuneEnabled()).toBe(true);
    setPaneAutoTune(false);
    expect(paneAutoTuneEnabled()).toBe(false);
    setPaneAutoTune(true);
    expect(paneAutoTuneEnabled()).toBe(true);
  });

  it("a2(红灯): 关闭瞬间清除已写入的列宽 inline 与格高变量/class", () => {
    // 模拟"已自动调整过"的 DOM
    views().forEach((v) => v.classList.add("st-balance-on"));
    cells().forEach((c) => {
      c.style.setProperty("--st-grow", "500");
      c.style.setProperty("--st-minh", "300px");
    });
    expect(columns()[0]!.style.width).toBeTruthy();

    setPaneAutoTune(false);

    // 列宽 inline 全清
    expect(columns()[0]!.style.width).toBe("");
    expect(columns()[0]!.style.flex).toBe("");
    expect(columns()[0]!.style.minWidth).toBe("");
    // 格高变量与 class 全清
    expect(views().some((v) => v.classList.contains("st-balance-on"))).toBe(false);
    expect(cells().every((c) => c.style.getPropertyValue("--st-grow") === "")).toBe(true);
    expect(cells().every((c) => c.style.getPropertyValue("--st-minh") === "")).toBe(true);
  });

  it("a3(红灯): 关闭后 balanceTick 不再写入格高变量/class", () => {
    setPaneAutoTune(false);
    balanceTick(makeHost());
    expect(views().some((v) => v.classList.contains("st-balance-on"))).toBe(false);
    expect(cells().every((c) => c.style.getPropertyValue("--st-grow") === "")).toBe(true);
  });

  it("a4: 重新开启后 balanceTick 恢复写入格高变量/class", () => {
    setPaneAutoTune(false);
    setPaneAutoTune(true);
    balanceTick(makeHost());
    expect(views().some((v) => v.classList.contains("st-balance-on"))).toBe(true);
    expect(cells().some((c) => c.style.getPropertyValue("--st-grow") !== "")).toBe(true);
  });

  it("a5: 开关状态持久化到独立 key，且不污染 prefs 四字段契约", () => {
    setPaneAutoTune(false);
    const saved = JSON.parse(localStorage.getItem("session-tiler.pane-autotune.v1") || "{}");
    expect(saved.enabled).toBe(false);
    // prefs 主对象不含 paneAutoTune（QA suite-b B-02 冻结四字段白名单）
    const prefsRaw = localStorage.getItem("session-tiler.prefs.v1");
    if (prefsRaw) expect(JSON.parse(prefsRaw).paneAutoTune).toBeUndefined();
  });
});

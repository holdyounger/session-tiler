/**
 * REQ-20261207-wait-fade 准入测试 · v2 终版（2026-12-08）
 *
 * 小M 终版拍板（12-08 13:59）：六档渐进锚点 5/10/15/20/25/30（七级因子平滑）、
 * 衰减面=左边条+状态点（hue 保留，地板 12 只降不抬，L 补偿 ≤+8pp）；
 * bar-fill=耗尽式年龄条（统一 30min 窗口、紧急度三色、档位刻度 CSS ::after），
 * 取代逐态 DUR_CAPS 封顶宽度（小M 22:01 报「cap 后恒 100% 无意义」）。
 */
import { describe, it, expect } from "vitest";
import {
  FADE_ANCHORS,
  FADE_FACTORS,
  S_FLOOR,
  BAR_WINDOW_MIN,
  BAR_LEVEL_COLORS,
  ageStepOf,
  fadeHexColor,
  barLevelOf,
  barFillPct,
} from "../src/wait-fade";

describe("REQ-20261207-wait-fade 档位映射（六档渐进）", () => {
  it("锚点常量为 5/10/15/20/25/30 分钟", () => {
    expect(FADE_ANCHORS).toEqual([5, 10, 15, 20, 25, 30]);
  });

  it("边界：5 分钟整点恰好跳档（七级 0-6）", () => {
    expect(ageStepOf(0)).toBe(0);
    expect(ageStepOf(4.99)).toBe(0);
    expect(ageStepOf(5)).toBe(1);
    expect(ageStepOf(9.99)).toBe(1);
    expect(ageStepOf(10)).toBe(2);
    expect(ageStepOf(14.99)).toBe(2);
    expect(ageStepOf(15)).toBe(3);
    expect(ageStepOf(19.99)).toBe(3);
    expect(ageStepOf(20)).toBe(4);
    expect(ageStepOf(24.99)).toBe(4);
    expect(ageStepOf(25)).toBe(5);
    expect(ageStepOf(29.99)).toBe(5);
    expect(ageStepOf(30)).toBe(6);
    expect(ageStepOf(120)).toBe(6);
  });

  it("负值与 NaN 兜底为 0 档（新鲜）", () => {
    expect(ageStepOf(-5)).toBe(0);
    expect(ageStepOf(Number.NaN)).toBe(0);
  });

  it("七级因子单调递减，末级为地板档", () => {
    expect(FADE_FACTORS).toEqual([1, 0.82, 0.66, 0.52, 0.38, 0.24, 0.12]);
    for (let i = 1; i < FADE_FACTORS.length; i++) {
      expect(FADE_FACTORS[i]).toBeLessThan(FADE_FACTORS[i - 1]);
    }
  });
});

describe("REQ-20261207-wait-fade 颜色衰减", () => {
  it("hue 全程保留：waityou #ffb74d 任何档位都是 amber 系（h≈36）", () => {
    for (let step = 0; step <= 6; step++) {
      const out = fadeHexColor("#ffb74d", step);
      const m = out.match(/hsl\(\s*(\d+)/);
      expect(m).not.toBeNull();
      expect(Math.abs(Number(m![1]) - 36)).toBeLessThanOrEqual(2);
    }
  });

  it("饱和度随档位单调下降且不低于地板 12", () => {
    let prevS = Infinity;
    for (let step = 0; step <= 6; step++) {
      const out = fadeHexColor("#ffb74d", step);
      const m = out.match(/,\s*(\d+)%/);
      expect(m).not.toBeNull();
      const s = Number(m![1]);
      expect(s).toBeLessThanOrEqual(prevS);
      expect(s).toBeGreaterThanOrEqual(S_FLOOR);
      prevS = s;
    }
    expect(prevS).toBe(S_FLOOR);
  });

  it("地板只降不抬：idle 灰 #5c636e（S≈9 < 12）任何档位恒定", () => {
    expect(fadeHexColor("#5c636e", 0)).toBe(fadeHexColor("#5c636e", 6));
  });

  it("L 补偿上限 +8pp", () => {
    const lOf = (s: string) => Number((s.match(/%\s*,\s*(\d+)%/) ?? [])[1]);
    const l0 = lOf(fadeHexColor("#ffb74d", 0));
    const l6 = lOf(fadeHexColor("#ffb74d", 6));
    expect(l6 - l0).toBeLessThanOrEqual(8);
    expect(l6).toBeGreaterThanOrEqual(l0);
  });
});

describe("REQ-20261207-wait-fade 耗尽式年龄条（bar-fill 终版语义）", () => {
  it("统一 30min 窗口常量", () => {
    expect(BAR_WINDOW_MIN).toBe(30);
  });

  it("紧急度三色映射：low 绿 / mid 琥珀 / high 红（沿用真机色）", () => {
    expect(BAR_LEVEL_COLORS.low).toBe("#4caf50");
    expect(BAR_LEVEL_COLORS.mid).toBe("#ffb74d");
    expect(BAR_LEVEL_COLORS.high).toBe("#ef5350");
  });

  it("barLevelOf 阈值：ratio <0.4 low / 0.4-0.75 mid / ≥0.75 high（30min 窗口即 12/22.5 分钟）", () => {
    expect(barLevelOf(0)).toBe("low");
    expect(barLevelOf(0.39)).toBe("low");
    expect(barLevelOf(0.4)).toBe("mid");
    expect(barLevelOf(0.74)).toBe("mid");
    expect(barLevelOf(0.75)).toBe("high");
    expect(barLevelOf(1)).toBe("high");
  });

  it("barFillPct 耗尽式：满宽起步随年龄消耗到 0，≥30min 恒 0（永不卡死满宽）", () => {
    expect(barFillPct(0)).toBe(100);
    expect(barFillPct(15)).toBe(50);
    expect(barFillPct(29)).toBeGreaterThan(0);
    expect(barFillPct(30)).toBe(0);
    expect(barFillPct(120)).toBe(0);
  });

  it("跨状态同宽同龄：err 20min 与 waityou 20min 均为 33.3%（旧逐态 cap 下为 66.7%/66.7→33.3 差异）", () => {
    expect(barFillPct(20)).toBeCloseTo(33.3, 0);
  });

  it("barFillPct 负值/NaN 兜底 100（满宽=新鲜）", () => {
    expect(barFillPct(-5)).toBe(100);
    expect(barFillPct(Number.NaN)).toBe(100);
  });
});

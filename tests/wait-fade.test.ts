/**
 * REQ-20261207-wait-fade 准入测试（2026-12-07）
 *
 * 等待主题色饱和度衰减 V2：渐进式 1/3/5/7 分钟锚点，语义 hue 保留，
 * 边条+状态点为衰减面，S 地板 12%（只降不抬），L 补偿 ≤+8pp。
 * 小M 拍板（19:03）：V2 口径胜出 + 渐进式档位，直接部署真机。
 */
import { describe, it, expect } from "vitest";
import {
  FADE_ANCHORS,
  FADE_FACTORS,
  S_FLOOR,
  ageStepOf,
  fadeHexColor,
} from "../src/wait-fade";

describe("REQ-20261207-wait-fade 档位映射", () => {
  it("锚点常量为渐进式 1/3/5/7 分钟", () => {
    expect(FADE_ANCHORS).toEqual([1, 3, 5, 7]);
  });

  it("边界：分钟整点恰好跳档（5 分钟一档口径的渐进式）", () => {
    expect(ageStepOf(0)).toBe(0);
    expect(ageStepOf(0.99)).toBe(0);
    expect(ageStepOf(1)).toBe(1);
    expect(ageStepOf(2.99)).toBe(1);
    expect(ageStepOf(3)).toBe(2);
    expect(ageStepOf(4.99)).toBe(2);
    expect(ageStepOf(5)).toBe(3);
    expect(ageStepOf(6.99)).toBe(3);
    expect(ageStepOf(7)).toBe(4);
    expect(ageStepOf(120)).toBe(4);
  });

  it("负值与 NaN 兜底为 0 档（新鲜）", () => {
    expect(ageStepOf(-5)).toBe(0);
    expect(ageStepOf(Number.NaN)).toBe(0);
  });
});

describe("REQ-20261207-wait-fade 颜色衰减", () => {
  it("step 因子单调递减，末档=地板系数", () => {
    expect(FADE_FACTORS).toEqual([1, 0.72, 0.5, 0.32, 0.12]);
    for (let i = 1; i < FADE_FACTORS.length; i++) {
      expect(FADE_FACTORS[i]).toBeLessThan(FADE_FACTORS[i - 1]);
    }
  });

  it("hue 全程保留：waityou #ffb74d 任何档位都是 amber 系（h≈36）", () => {
    for (let step = 0; step <= 4; step++) {
      const out = fadeHexColor("#ffb74d", step);
      const m = out.match(/hsl\(\s*(\d+)/);
      expect(m).not.toBeNull();
      const h = Number(m![1]);
      expect(Math.abs(h - 36)).toBeLessThanOrEqual(2);
    }
  });

  it("饱和度随档位单调下降且不低于地板 12", () => {
    let prevS = Infinity;
    for (let step = 0; step <= 4; step++) {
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

  it("step 0 输出与原色等值（S/L 不变）", () => {
    const out = fadeHexColor("#26a69a", 0);
    // waitsub #26a69a = hsl(174, 60%, 40%) 附近；只断言 S 接近原值且 hue=174
    expect(out).toMatch(/hsl\(\s*174/);
    const m = out.match(/,\s*(\d+)%/);
    const s = Number(m![1]);
    expect(Math.abs(s - 60)).toBeLessThanOrEqual(4);
  });

  it("地板只降不抬：idle 灰 #5c636e（S≈9 < 12）任何档位恒定", () => {
    const s0 = fadeHexColor("#5c636e", 0);
    const s4 = fadeHexColor("#5c636e", 4);
    expect(s4).toBe(s0);
  });

  it("L 补偿上限 +8pp：深色高饱和色不应被提亮超过上限", () => {
    const out0 = fadeHexColor("#ffb74d", 0);
    const out4 = fadeHexColor("#ffb74d", 4);
    const lOf = (s: string) => Number((s.match(/%\s*,\s*(\d+)%/) ?? [])[1]);
    const l0 = lOf(out0);
    const l4 = lOf(out4);
    expect(l4 - l0).toBeLessThanOrEqual(8);
    expect(l4).toBeGreaterThanOrEqual(l0);
  });

  it("waitsub teal 衰减链：S 从 ~60 单调降到地板，hue 174 恒定", () => {
    const hues: number[] = [];
    const sats: number[] = [];
    for (let step = 0; step <= 4; step++) {
      const out = fadeHexColor("#26a69a", step);
      hues.push(Number((out.match(/hsl\(\s*(\d+)/) ?? [])[1]));
      sats.push(Number((out.match(/,\s*(\d+)%/) ?? [])[1]));
    }
    for (const h of hues) expect(Math.abs(h - 174)).toBeLessThanOrEqual(2);
    for (let i = 1; i < sats.length; i++) expect(sats[i]).toBeLessThanOrEqual(sats[i - 1]);
    expect(sats[sats.length - 1]).toBe(S_FLOOR);
  });
});

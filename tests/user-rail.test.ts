/**
 * REQ-20261207-user-msg-minimap 用户消息定位 tick 纯函数测试（2026-12-07）
 *
 * 覆盖：摘要截取（excerptOf）、标定曲线插值（computeUserTickTop）——
 * 中点线性插值 / 端点钳制 / 空标定 / 单点标定 / 重合标定点。
 * DOM 依赖部分（buildCalibration/enhanceRail）走活体验证，不在单测范围。
 */
import { describe, it, expect } from "vitest";
import {
  excerptOf,
  computeUserTickTop,
  EXCERPT_LEN,
  type RailCalibrationPoint,
} from "../src/user-rail";

function pt(offset: number, top: number): RailCalibrationPoint {
  return { offset, top };
}

describe("excerptOf", () => {
  it("压缩空白并保留原文", () => {
    expect(excerptOf("  hello\n  world  ")).toBe("hello world");
  });

  it("超长截断加省略号", () => {
    const long = "a".repeat(EXCERPT_LEN + 50);
    const out = excerptOf(long);
    expect(out.length).toBe(EXCERPT_LEN + 1);
    expect(out.endsWith("…")).toBe(true);
  });

  it("恰好等于上限时不加省略号", () => {
    const exact = "b".repeat(EXCERPT_LEN);
    expect(excerptOf(exact)).toBe(exact);
  });
});

describe("computeUserTickTop", () => {
  it("空标定返回 null（无从锚定）", () => {
    expect(computeUserTickTop([], 100)).toBeNull();
  });

  it("两点之间线性插值", () => {
    const calib = [pt(100, 20), pt(300, 60)];
    expect(computeUserTickTop(calib, 200)).toBe(40);
  });

  it("插值比例非整数（0.25 分位）", () => {
    const calib = [pt(0, 10), pt(40, 50)];
    expect(computeUserTickTop(calib, 10)).toBe(20);
  });

  it("首消息之前钳制到首标定点", () => {
    const calib = [pt(100, 20), pt(300, 60)];
    expect(computeUserTickTop(calib, 0)).toBe(20);
  });

  it("末消息之后钳制到末标定点", () => {
    const calib = [pt(100, 20), pt(300, 60)];
    expect(computeUserTickTop(calib, 9999)).toBe(60);
  });

  it("恰好命中标定点返回该点槽位", () => {
    const calib = [pt(100, 20), pt(300, 60)];
    expect(computeUserTickTop(calib, 300)).toBe(60);
  });

  it("单点标定：任意偏移钳到该点", () => {
    const calib = [pt(50, 30)];
    expect(computeUserTickTop(calib, 10)).toBe(30);
    expect(computeUserTickTop(calib, 500)).toBe(30);
  });

  it("重合标定点（offset 相同）不除零，返回前点槽位", () => {
    const calib = [pt(100, 20), pt(100, 40), pt(300, 80)];
    expect(computeUserTickTop(calib, 100)).toBe(20);
    expect(computeUserTickTop(calib, 200)).toBe(60);
  });

  it("乱序标定由调用方排序后可用（按 offset 升序约定）", () => {
    const calib = [pt(300, 60), pt(100, 20)];
    /* 约定调用方保证升序；未排序时行为不保证——此处仅固化当前实现语义 */
    expect(computeUserTickTop(calib, 100)).toBe(60);
  });
});

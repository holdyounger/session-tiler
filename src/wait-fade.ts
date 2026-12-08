/**
 * @file 等待主题色饱和度衰减 V2（REQ-20261207-wait-fade）
 * @author 爪爪 [sess:6fda]
 * @date 2026-12-07
 * @brief 渐进式锚点 5/10/15/20/25/30 分钟（小M 12-08 终版拍板）；hue 保留、S 地板 12 只降不抬、L 补偿 ≤+8pp；含耗尽式年龄条纯函数（BAR_*）。
 * 纯函数模块：供 control-ui renderMask 接线与 vitest 准入测试使用，不依赖 DOM。
 */

/** 渐进式档位锚点（分钟，沿各态 durMin 时长轴；小M 12-08 终版：六档 5/10/15/20/25/30） */
export const FADE_ANCHORS = [5, 10, 15, 20, 25, 30] as const;
/** 各档饱和度系数（相对 S0，七级），末级为地板档 */
export const FADE_FACTORS = [1, 0.82, 0.66, 0.52, 0.38, 0.24, 0.12] as const;
/** 饱和度绝对地板（%）；S0 ≤ 地板的色恒定不抬升（地板只降不抬） */
export const S_FLOOR = 12;
/** 亮度补偿上限（pp）：衰减同时微提亮，保感知权重单调 */
export const L_LIFT_MAX = 8;

/**
 * @brief 按状态时长映射衰减档位
 * @param durMin 状态时长（分钟；work=运行时长 / err=出错距今 / 其余=等待时长）
 * @return 0-6 档：0=新鲜(<5min)、1-5=每 5min 一档、6=地板(≥30min)
 */
export function ageStepOf(durMin: number): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  if (!Number.isFinite(durMin) || durMin < FADE_ANCHORS[0]) return 0;
  for (let i = 1; i < FADE_ANCHORS.length; i++) {
    if (durMin < FADE_ANCHORS[i]) return i as 1 | 2 | 3 | 4 | 5;
  }
  return FADE_ANCHORS.length as 6;
}

/** hex → {h,s,l}（标准 sRGB HSL，取整到整数度/百分点） */
function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = hex.replace("#", "");
  const r = parseInt(m.slice(0, 2), 16) / 255;
  const g = parseInt(m.slice(2, 4), 16) / 255;
  const b = parseInt(m.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

/**
 * @brief 按衰减档位降饱和（hue 保留，只动 S/L）
 * @param hex 原色（#rrggbb）
 * @param step 衰减档位 0-6（ageStepOf 产出，越界取整钳制）
 * @return "hsl(h, s%, l%)" 串；S0 ≤ 地板的色原样返回（地板只降不抬，如 idle 灰）
 */
export function fadeHexColor(hex: string, step: number): string {
  const { h, s, l } = hexToHsl(hex);
  if (s <= S_FLOOR) return "hsl(" + h + ", " + s + "%, " + l + "%)";
  const clamped = Math.max(0, Math.min(FADE_FACTORS.length - 1, Math.round(step)));
  const sNext = Math.max(S_FLOOR, Math.round(s * FADE_FACTORS[clamped]));
  const lNext = Math.min(l + L_LIFT_MAX, l + 2 * clamped);
  return "hsl(" + h + ", " + sNext + "%, " + lNext + "%)";
}

/** bar-fill 统一年龄窗口（分钟，与曲线 D 锚点同源；取代逐态 DUR_CAPS 宽度语义） */
export const BAR_WINDOW_MIN = 30;
/** 紧急度三色（沿用真机 level 色：低绿/中琥珀/高红）；neutral 备用端态色 */
export const BAR_LEVEL_COLORS = { low: "#4caf50", mid: "#ffb74d", high: "#ef5350", neutral: "#566070" } as const;
export type BarLevel = keyof typeof BAR_LEVEL_COLORS;

/**
 * @brief 紧急度档位：ratio 阈值沿用真机 cap×0.4/0.75，窗口换为统一 30min
 * @param ratio 年龄进度 0-1（durMin / BAR_WINDOW_MIN）
 * @return low（注意力充足，绿）/ mid（琥珀）/ high（临近陈旧，红）
 */
export function barLevelOf(ratio: number): BarLevel {
  if (!Number.isFinite(ratio) || ratio <= 0) return "low";
  if (ratio < 0.4) return "low";
  if (ratio < 0.75) return "mid";
  return "high";
}

/**
 * @brief 耗尽式年龄条宽度百分比：满宽起步随年龄线性消耗到 0（@30min），永不卡死满宽
 * @param durMin 状态时长（分钟；负值/NaN 兜底满宽=新鲜）
 * @return 0-100 的宽度百分比（一位小数）
 */
export function barFillPct(durMin: number): number {
  const r = Number.isFinite(durMin) ? Math.max(0, Math.min(1, durMin / BAR_WINDOW_MIN)) : 0;
  return Math.round((1 - r) * 1000) / 10;
}

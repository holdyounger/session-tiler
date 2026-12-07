/**
 * @file 等待主题色饱和度衰减 V2（REQ-20261207-wait-fade）
 * @author 爪爪 [sess:6fda]
 * @date 2026-12-07
 * @brief 渐进式锚点 1/3/5/7 分钟（小M 19:03 拍板）；hue 保留、S 地板 12 只降不抬、L 补偿 ≤+8pp。
 * 纯函数模块：供 control-ui renderMask 接线与 vitest 准入测试使用，不依赖 DOM。
 */
/** 渐进式档位锚点（分钟，沿各态 durMin 时长轴） */
export const FADE_ANCHORS = [1, 3, 5, 7];
/** 各档饱和度系数（相对 S0），末档为地板档 */
export const FADE_FACTORS = [1, 0.72, 0.5, 0.32, 0.12];
/** 饱和度绝对地板（%）；S0 ≤ 地板的色恒定不抬升（地板只降不抬） */
export const S_FLOOR = 12;
/** 亮度补偿上限（pp）：衰减同时微提亮，保感知权重单调 */
export const L_LIFT_MAX = 8;
/**
 * @brief 按状态时长映射衰减档位
 * @param durMin 状态时长（分钟；work=运行时长 / err=出错距今 / 其余=等待时长）
 * @return 0-4 档：0=新鲜(<1min)、1=1-3min、2=3-5min、3=5-7min、4=地板(≥7min)
 */
export function ageStepOf(durMin) {
    if (!Number.isFinite(durMin) || durMin < FADE_ANCHORS[0])
        return 0;
    if (durMin < FADE_ANCHORS[1])
        return 1;
    if (durMin < FADE_ANCHORS[2])
        return 2;
    if (durMin < FADE_ANCHORS[3])
        return 3;
    return 4;
}
/** hex → {h,s,l}（标准 sRGB HSL，取整到整数度/百分点） */
function hexToHsl(hex) {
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
        if (max === r)
            h = 60 * (((g - b) / d) % 6);
        else if (max === g)
            h = 60 * ((b - r) / d + 2);
        else
            h = 60 * ((r - g) / d + 4);
    }
    if (h < 0)
        h += 360;
    return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}
/**
 * @brief 按衰减档位降饱和（hue 保留，只动 S/L）
 * @param hex 原色（#rrggbb）
 * @param step 衰减档位 0-4（ageStepOf 产出，越界取整钳制）
 * @return "hsl(h, s%, l%)" 串；S0 ≤ 地板的色原样返回（地板只降不抬，如 idle 灰）
 */
export function fadeHexColor(hex, step) {
    const { h, s, l } = hexToHsl(hex);
    if (s <= S_FLOOR)
        return "hsl(" + h + ", " + s + "%, " + l + "%)";
    const clamped = Math.max(0, Math.min(4, Math.round(step)));
    const sNext = Math.max(S_FLOOR, Math.round(s * FADE_FACTORS[clamped]));
    const lNext = Math.min(l + L_LIFT_MAX, l + 2 * clamped);
    return "hsl(" + h + ", " + sNext + "%, " + lNext + "%)";
}

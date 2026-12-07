/**
 * 窗格↔会话 匹配核心（2026-12-07 P1：快捷键/窗格切换后多窗格塌缩修复）
 *
 * 根因取证（小M 实机 1,2,3,4,5,6 → 1,1,1,1,1,6，仅末格保持）：
 * 原 matchSessionByTitle 对 pane title 做双向模糊 includes（`t.includes(title) || title.includes(t)`）
 * 且模糊取 first match。SolidJS 热键切换重渲染的中间态里，cell 的 agent-name 短暂显示
 * agent 名/空串（1-3 字）→ 大量 session title includes 该短串 → 多格同 tick 全部吸附到
 * 同一个 first session → 塌缩；且每 tick 重算无粘滞，中间态立即重绑无回退。
 *
 * 三层修复：
 *   1) 严格模糊（matchRowsByTitle）：pane title < 4 字只允许精确匹配；
 *      反向包含（pane title ⊃ session title）仅当 session title ≥ 6 字才可信；
 *   2) 粘滞绑定（assignByTitles）：精确命中立即绑定/换绑；模糊命中需连续 2 tick 一致才
 *      换绑/转正；中间态（无模糊候选）保持粘滞 → 显示不塌缩；
 *   3) 去 tick 去重：同 tick 已被精确匹配占用的 session，其余窗格的模糊匹配跳过。
 *
 * 本模块纯函数、不触 DOM（WeakMap 适配层在 control-ui.ts），可脱离浏览器独立单测。
 */
import type { ControlUiSession } from "openclaw/plugin-sdk/control-ui";

/** 会话展示 title（与 control-ui 原实现同源：displayName > label > derivedTitle > autoLabel > key） */
export function sessionTitle(s: ControlUiSession): string {
  return s.displayName || s.label || s.derivedTitle || s.autoLabel || s.key;
}

/** 短 title 门控阈值：agent 名/空串等中间态 title 长度，只允许精确匹配 */
export const SHORT_TITLE_MIN = 4;
/** 反向包含可信阈值：session title 至少 6 字才允许被 pane 长 title 反向包含 */
export const REVERSE_INCLUDE_MIN = 6;
/** 模糊换绑/转正所需连续一致 tick 数（防中间态闪烁的迟滞窗） */
export const FUZZY_CONFIRM_TICKS = 2;

/**
 * 严格行匹配（纯函数，无状态）：
 * - 精确相等（首个命中）立即返回——精确路径行为与原实现零差异；
 * - pane title < SHORT_TITLE_MIN 字：只允许精确（中间态 agent 名/空串禁止模糊吸附）；
 * - 模糊（title ≥ 4 字）：t.includes(title)（长 title 截断场景）；
 *   title.includes(t) 仅当 t ≥ REVERSE_INCLUDE_MIN 字（短 session 名不被 pane 长串误吸）；
 * - claimed（可选）：去 tick 去重——已被占用的 key 直接跳过（含精确相等分支）。
 */
export function matchRowsByTitle(
  rows: readonly ControlUiSession[],
  title: string,
  claimed?: ReadonlySet<string>,
): ControlUiSession | null {
  if (!title) return null;
  const allowFuzzy = title.length >= SHORT_TITLE_MIN;
  let best: ControlUiSession | null = null;
  for (const row of rows) {
    if (claimed?.has(row.key)) continue;
    const t = sessionTitle(row);
    if (!t) continue;
    if (t === title) return row;
    if (!allowFuzzy) continue;
    if (t.includes(title) || (t.length >= REVERSE_INCLUDE_MIN && title.includes(t))) best = best ?? row;
  }
  return best;
}

/** 窗格粘滞绑定状态（per-pane；存 key 不存行引用，跨 roster 每 tick 重建仍稳定） */
export type PaneBind = {
  /** 当前粘滞会话 key；null = 尚未转正 */
  boundKey: string | null;
  /** 模糊候选连续一致计数（≥ FUZZY_CONFIRM_TICKS 才换绑/转正） */
  streak: number;
  /** 当前计数中的模糊候选 key */
  pendingKey: string | null;
};

export type PaneAssignKind = "exact" | "sticky" | "fuzzy" | "none";
export type PaneAssign = { s: ControlUiSession | null; kind: PaneAssignKind };

export function emptyBind(): PaneBind {
  return { boundKey: null, streak: 0, pendingKey: null };
}

/**
 * 批量分配（纯函数核心；binds 就地更新，所有索引均写入条目）。
 *
 * Phase A 精确占位：pane title 与 session title 全等（首个）→ claimed；同名多行只让
 *   首个窗格精确占用（同名 fork 的后续窗格自然落入模糊分支去重）。
 * Phase B 逐格决策：
 *   - 精确命中（未被他格占用）→ 立即绑定/换绑（kind=exact，迟滞豁免）；
 *   - 模糊候选 == 粘滞对象 → 保持（kind=sticky，streak 清零）；
 *   - 模糊候选 ≠ 粘滞 → provisional：连续 FUZZY_CONFIRM_TICKS tick 一致才换绑/转正；
 *     等待期粘滞仍有效则保持粘滞显示，否则显示 null（不显示未转正候选）；
 *   - 无模糊候选（中间态风暴）→ 粘滞保持（塌缩修复核心），streak 清零；
 *   - 粘滞失效（会话关闭/被本 tick 他格精确占用）→ s=null，等待模糊转正。
 */
export function assignByTitles(
  rows: readonly ControlUiSession[],
  titles: string[],
  binds: Map<number, PaneBind>,
): PaneAssign[] {
  const byKey = new Map(rows.map((r) => [r.key, r] as const));
  /* Phase A：精确占位（rows.find 取首个全等行，与原精确路径语义一致） */
  const claimed = new Set<string>();
  const exactKey = new Map<number, string>();
  titles.forEach((title, i) => {
    if (!title) return;
    const row = rows.find((r) => sessionTitle(r) === title);
    if (row && !claimed.has(row.key)) {
      claimed.add(row.key);
      exactKey.set(i, row.key);
    }
  });
  /* Phase B：逐格决策 */
  return titles.map((title, i) => {
    const exKey = exactKey.get(i);
    if (exKey != null) {
      binds.set(i, { boundKey: exKey, streak: 0, pendingKey: null });
      return { s: byKey.get(exKey) ?? null, kind: "exact" as const };
    }
    const bind = binds.get(i) ?? emptyBind();
    const stickyRow = bind.boundKey != null ? byKey.get(bind.boundKey) : undefined;
    const stickyUsable = !!stickyRow && !(bind.boundKey != null && claimed.has(bind.boundKey));
    const fuzzy = matchRowsByTitle(rows, title, claimed);
    if (fuzzy && fuzzy.key === bind.boundKey) {
      binds.set(i, { ...bind, streak: 0, pendingKey: null });
      return { s: fuzzy, kind: "sticky" as const };
    }
    if (fuzzy) {
      const streak = bind.pendingKey === fuzzy.key ? bind.streak + 1 : 1;
      if (streak >= FUZZY_CONFIRM_TICKS) {
        binds.set(i, { boundKey: fuzzy.key, streak: 0, pendingKey: null });
        return { s: fuzzy, kind: "fuzzy" as const };
      }
      binds.set(i, { ...bind, streak, pendingKey: fuzzy.key });
      return stickyUsable ? { s: stickyRow ?? null, kind: "sticky" as const } : { s: null, kind: "none" as const };
    }
    binds.set(i, { ...bind, streak: 0, pendingKey: null });
    return stickyUsable ? { s: stickyRow ?? null, kind: "sticky" as const } : { s: null, kind: "none" as const };
  });
}

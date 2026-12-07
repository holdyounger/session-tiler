/**
 * @file 会话状态的子智能体关联判定（REQ-20261207-waitsub-mask-state）
 * @author 爪爪 [sess:0cfd]
 * @date 2026-12-07
 *
 * 纯函数模块：零 DOM / 零 SDK 依赖，供 control-ui.ts 与 vitest 共用。
 *
 * 语义：父会话自身 run 结束（yield / agents_wait 挂起）但名下仍有活跃子智能体时，
 * 属于「忙碌」（等待子智能体返回），蒙版不得判为空闲/等你输入。
 * 识别依据为名册**子行**（网关真实投影已实证下发 subagentRole + parentSessionKey），
 * 不依赖父行 childSessions / swarm 字段（真实投影未下发）。
 */

/** 判定所需的最小会话行结构（ControlUiSession 的结构子集，便于测试构造） */
export type SubBusyRow = {
  key: string;
  parentSessionKey?: string | null;
  subagentRole?: string | null;
  hasActiveRun?: boolean;
  status?: string | null;
};

/**
 * @brief 单行活跃判定（与 control-ui.ts isActive 同口径）
 * @param r 会话行
 * @return true = 该行自身有活跃 run / 排队中
 */
export function isRowActive(r: SubBusyRow): boolean {
  return r.hasActiveRun === true || r.status === "running" || r.status === "queued";
}

/**
 * @brief 统计每个父会话名下「活跃子智能体」数量
 * @param rows 名册全量行（主名册 + 观察行合并后传入）
 * @return Map<父会话key, 活跃子数>；仅当子行满足
 *         subagentRole 非空 && parentSessionKey 非空 && 自身活跃 时计入。
 *         fork 行（forkedFromParent，无 subagentRole）天然不计入。
 *         终态子行（done/failed/interrupted/killed/timeout）不计入。
 */
export function activeSubParents(rows: readonly SubBusyRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of rows ?? []) {
    if (!r || !r.key) continue;
    if (!r.subagentRole || !r.parentSessionKey) continue;
    if (r.parentSessionKey === r.key) continue; // 防御：自指行
    if (!isRowActive(r)) continue;
    map.set(r.parentSessionKey, (map.get(r.parentSessionKey) ?? 0) + 1);
  }
  return map;
}

/**
 * @brief 忙碌判定：自身活跃，或名下有活跃子智能体（等待子智能体返回）
 * @param s 目标会话行
 * @param subActive activeSubParents 的结果映射
 * @return true = 该会话按忙碌语义参与评分/调衡/蒙版
 */
export function isBusyRow(s: SubBusyRow, subActive: ReadonlyMap<string, number>): boolean {
  return isRowActive(s) || (subActive.get(s.key) ?? 0) > 0;
}

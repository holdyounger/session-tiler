/**
 * @file 会话状态的子任务关联判定（REQ-20261207-waitsub-mask-state · 第二轮）
 * @author 爪爪 [sess:0cfd]
 * @date 2026-12-07
 *
 * 纯函数模块：零 DOM / 零 SDK 依赖，供 control-ui.ts 与 vitest 共用。
 *
 * 第二轮（小M 复测反馈）：多级派生树（根 → dashboard 子会话 → 运行中子智能体）
 * 第一轮只认「直接子行 + subagentRole」，中间行无 subagentRole 断链 → 根窗格误显
 * 「等你输入」。改为 activeDescendants：活跃度沿 parentSessionKey 边向上传递
 * （parentSessionKey ∪ childSessions 双向互证，任一投影裁剪字段不断链），
 * fork 边（forkedFromParent）是副本不是委派，不向上传递；记忆化 DFS 防环。
 */

/** 判定所需的最小会话行结构（ControlUiSession 的结构子集，便于测试构造） */
export type SubBusyRow = {
  key: string;
  parentSessionKey?: string | null;
  childSessions?: readonly string[] | null;
  subagentRole?: string | null;
  forkedFromParent?: boolean | null;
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
 * @brief 计算每个会话「派生子树中的活跃行数」（不含自身，含全部后代层级）
 * @param rows 名册全量行（主名册 + 观察行合并后传入）
 * @return Map<会话key, 活跃后代数>
 *   - 边来源双向互证：子行 parentSessionKey ∪ 父行 childSessions（任一投影裁剪字段不断链）
 *   - fork 行（forkedFromParent=true）不向上传递（副本≠委派，fork 源不因 fork 内活动而变化）
 *   - 终态行（done/failed/interrupted/killed/timeout）不计数，但其子树继续向上传递
 *   - 记忆化 DFS，环引用安全
 */
export function activeDescendants(rows: readonly SubBusyRow[]): Map<string, number> {
  const byKey = new Map<string, SubBusyRow>();
  for (const r of rows ?? []) if (r && r.key && !byKey.has(r.key)) byKey.set(r.key, r);

  const childrenOf = new Map<string, SubBusyRow[]>();
  const addEdge = (parentKey: string, child: SubBusyRow): void => {
    if (!child || !child.key || child.key === parentKey) return;
    if (child.forkedFromParent) return;
    const list = childrenOf.get(parentKey) ?? [];
    if (!list.some((c) => c.key === child.key)) list.push(child);
    childrenOf.set(parentKey, list);
  };
  for (const r of rows ?? []) {
    if (!r || !r.key) continue;
    if (r.parentSessionKey) addEdge(r.parentSessionKey, r);
    for (const ck of r.childSessions ?? []) {
      const c = byKey.get(ck);
      if (c) addEdge(r.key, c);
    }
  }

  const memo = new Map<string, number>();
  const visiting = new Set<string>();
  const countOf = (key: string): number => {
    const hit = memo.get(key);
    if (hit != null) return hit;
    if (visiting.has(key)) return 0; // 防环
    visiting.add(key);
    let n = 0;
    for (const c of childrenOf.get(key) ?? []) {
      if (isRowActive(c)) n += 1;
      n += countOf(c.key);
    }
    visiting.delete(key);
    memo.set(key, n);
    return n;
  };
  for (const r of rows ?? []) if (r && r.key) countOf(r.key);
  return memo;
}

/**
 * @brief 忙碌判定：自身活跃，或派生子树中有活跃后代（等待子任务返回）
 * @param s 目标会话行
 * @param subActive activeDescendants 的结果映射
 * @return true = 该会话按忙碌语义参与评分/调衡/蒙版
 */
export function isBusyRow(s: SubBusyRow, subActive: ReadonlyMap<string, number>): boolean {
  return isRowActive(s) || (subActive.get(s.key) ?? 0) > 0;
}

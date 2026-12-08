/**
 * @file engine.ts
 * @author 爪爪 Zhuazhua (OpenClaw) [sess:9c21]
 * @date 2026-12-07
 * @brief session-tiler 纯引擎核心 —— 生产 control-ui 与 Docs demo 的单一事实源（SSOT）
 *
 * 收录原则：只放纯函数/纯数据——无 DOM、无宿主、无 localStorage。
 * 运行态（评分上下文/运行起点表/当前时刻）一律显式参数化注入，缺省值仅作兼容兜底。
 * 消费方：
 *  - 生产：control-ui.ts 薄包装（DOM 解析 + 上下文组装后调这里，行为不变）；
 *  - demo：`npm run build:demo` → Docs/_engine/engine.js（IIFE，暴露 window.STEngine）。
 *    demo 引擎逻辑自此与生产同源（小M 2026-12-07「同源创建基准」拍板）：
 *    引擎演进后重跑 build:demo，所有接入 demo 自动跟随最新版本，不再各养一份会漂移的内联复刻。
 */
import type { ControlUiSession } from "openclaw/plugin-sdk/control-ui";

/* ================= 评分（R1 语义，2026-12-07 自 control-ui 同源抽出） ================= */

/**
 * @brief recency 档位分：5/30/120 分钟三档衰减；非法/未来时间戳不得分（DEF-06）
 * @param s 会话行（取活跃时间戳链 lastActivityAt → updatedAt → lastAssistantMessage）
 * @param now 当前时刻（ms）
 * @return 0~20 的 recency 分
 */
export function recencyScore(s: ControlUiSession, now: number): number {
  const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0;
  if (!Number.isFinite(t) || t <= 0) return 0;
  const ageMin = (now - t) / 60_000;
  if (ageMin < 0) return 0;
  if (ageMin < 5) return 20;
  if (ageMin < 30) return 12;
  if (ageMin < 120) return 6;
  return 0;
}

/** @brief 会话评分上下文：control-ui 的模块态（忙碌/钉选/输入中）显式注入，引擎不读全局 */
export type ScoreCtx = {
  selectedKey: string;
  now: number;
  busy: boolean; // isBusyRow 语义：自身运行中或派生子树活跃（REQ-20261207-waitsub）
  pinned: boolean;
  typingKey: string | null;
  typingAt: number;
};

/**
 * @brief 会话平铺评分（与生产同式同序）：忙碌100 > 选中80 > 输入中40 > 钉选60 > 未读15 > recency
 * @param s 会话行
 * @param ctx 评分上下文（selectedKey/now/busy/pinned/typingKey/typingAt）
 * @return 分数越高越靠前
 */
export function scoreSession(s: ControlUiSession, ctx: ScoreCtx): number {
  let v = 0;
  if (ctx.busy) v += 100;
  if (s.key === ctx.selectedKey) v += 80;
  if (ctx.typingKey === s.key && ctx.now - ctx.typingAt < 120_000) v += 40;
  if (ctx.pinned) v += 60;
  if (s.unread) v += 15;
  v += recencyScore(s, ctx.now);
  return v;
}

/** @brief 窗格（cell）评分上下文：聚焦/忙碌判定由调用方 DOM 解析后注入 */
export type CellScoreCtx = {
  busy: boolean;
  selected: boolean; // 当前会话窗格显著加大（2026-12-05 优化：80→150）
  pinned: boolean;
  typingRecent: boolean;
  recency: number;
};

/**
 * @brief 格级调衡评分：基础 1 分；忙碌+100 / 聚焦+150 / 钉选+60 / 输入中+40 + recency
 * @param ctx 格级上下文
 * @return 评分（无会话时=1 保底）
 */
export function scoreCell(ctx: CellScoreCtx): number {
  let v = 1;
  if (ctx.busy) v += 100;
  if (ctx.selected) v += 150;
  if (ctx.pinned) v += 60;
  if (ctx.typingRecent) v += 40;
  v += ctx.recency;
  return v;
}

/* ================= 零和分配（REQ-20261207 v2 聚焦抢占） ================= */

/**
 * @brief 带逐项硬下限的零和分配（workspace-tiler 同源）：先按 minRatios 保底，剩余只分给
 *   important 格（score^0.6 幂分配）；保底总和超限时按比例收缩（窗格无限多的物理约束）。
 * @param values 各格评分
 * @param minRatios 各格最小占比（内部钳 0~0.9）
 * @param importances 重要窗格标记（非重要 weight=0 只保 min）；缺省视为全重要
 * @return 与 1 等和的占比数组
 */
export function allocateMin(values: number[], minRatios: number[], importances?: boolean[]): number[] {
  const n = values.length;
  const mins = minRatios.map((r) => Math.min(Math.max(r, 0), 0.9));
  const used = mins.reduce((a, b) => a + b, 0);
  if (used >= 0.98) return mins.map((m) => m / used);
  const pool = 1 - used;
  const ws = values.map((v, i) => (importances && !importances[i] ? 0 : Math.pow(Math.max(v, 1), 0.6)));
  const wsum = ws.reduce((a, b) => a + b, 0);
  if (wsum <= 0) {
    // 除零保护：当前无重要窗格 → 剩余按 min 占比回填（全闲置列均分，与已部署形态一致）；全零回退均分
    const base = mins.map((m) => Math.max(m, 0));
    const bsum = base.reduce((a, b) => a + b, 0);
    if (bsum <= 0) return mins.map(() => 1 / n);
    return base.map((m) => m + (pool * m) / bsum);
  }
  return mins.map((m, i) => m + (pool * ws[i]) / wsum);
}

/**
 * @brief 动态最小高度档（px）：聚焦 300 / 有状态数据(工作|等待子任务|未读) 132 / 纯闲置 96。
 *   2026-12-07 11:11 小M 反馈：88/52 档压缩太极限，蒙版数据显示不全 → 抬高。
 *   REQ-20261207-waitsub：等待子任务按「有状态数据」档 132 处理，不压成闲置条。
 * @param focused 是否聚焦格
 * @param hasStateData 是否有状态数据（工作/等待子任务/未读）
 * @return 最小高度 px
 */
export function minHeightOf(focused: boolean, hasStateData: boolean): number {
  if (focused) return 300;
  if (hasStateData) return 132;
  return 96;
}

/**
 * @brief 溢出保护：Σ最小档 > capRatio·列高时按比例收缩（下限 floorPx），避免列尾格被裁剪只剩单行
 *   （2026-12-07 11:11 小M 反馈）
 * @param minsPx 各格最小高度 px
 * @param vh 列高（视口高）
 * @param capRatio 最小档总和占列高上限（缺省 0.92）
 * @param floorPx 收缩下限 px（缺省 48）
 * @return 收缩后的最小高度数组（未超限原样返回）
 */
export function shrinkMins(minsPx: number[], vh: number, capRatio = 0.92, floorPx = 48): number[] {
  const cap = vh * capRatio;
  const sumMin = minsPx.reduce((a, b) => a + b, 0);
  if (sumMin <= cap) return minsPx;
  const k = cap / sumMin;
  return minsPx.map((p) => Math.max(floorPx, Math.round(p * k)));
}

/* ================= 相对时间 / 文本裁剪 / 时长格式化 ================= */

/**
 * @brief 相对时间文案；时间非法不显示，负差值钳 0（DEF-06）
 * @param s 会话行
 * @param now 当前时刻 ms（缺省 Date.now()；demo 可注入假时钟）
 * @return 「刚刚 / N 分钟前 / N 小时前 / N 天前」，非法时间返回空串
 */
export function relativeTime(s: ControlUiSession, now: number = Date.now()): string {
  const t = s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp;
  if (!t || !Number.isFinite(t)) return "";
  const diff = Math.max(0, now - t);
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

/**
 * @brief 文本截断（超出加省略号）
 * @param t 原文
 * @param n 最大长度
 * @return 截断后文本
 */
export function clipText(t: string, n: number): string {
  return t.length > n ? t.slice(0, n) + "…" : t;
}

/**
 * @brief 时长格式化（P1 通知卡语义展示）
 * @param m 时长（分钟）
 * @return 「刚刚 / N 分 / N 时 N 分 / N 天 N 时」
 */
export function fmtDur(m: number): string {
  if (m < 1) return "刚刚";
  if (m < 60) return Math.round(m) + " 分";
  if (m < 1440) return Math.floor(m / 60) + " 时 " + Math.round(m % 60) + " 分";
  return Math.floor(m / 1440) + " 天 " + Math.floor((m % 1440) / 60) + " 时";
}

/* ================= 蒙版状态机（2026-12-07 自 control-ui 同源抽出） ================= */

export type MaskView = {
  key: "work" | "waitsub" | "reply" | "err" | "askyou" | "waityou" | "fresh" | "idle";
  label: string;
  badgeCls: string;
  meta: string;
  lastUser: string;
  tier: 0 | 1 | 2;
  area: number;
  preview: string;
  unread: boolean;
  /* P1 通知卡（2026-12-06 拍板，见 Docs/同类设计调研.md §2.8）：状态时长 + 强度 + 标题/正文/动作 */
  durMin: number;
  durCapLabel: string;
  ratio: number;
  level: "low" | "mid" | "high" | "neutral";
  ntitle: string;
  body: string;
  actionHint: string;
  when: string;
  /* REQ-20261207 v2 蒙版空间自适应：高≥320 且宽≥316 → 富通知卡（指令区+输出区 flex 填满，idle 态居中排版） */
  rich: boolean;
  /* v2.1 窄竖条档（宽<220 且高≥320）：热键隐藏、纵向填满 */
  richV: boolean;
};

/** 运行起点本地记录：宿主不提供 run start 时刻，首次观测到 working 即近似起点（刷新后重算，已知限制） */
const runStartAt = new Map<string, number>();

/** 时长热度封顶比例（BUG1 语义：只封热度 ratio，meta 文本显示真实时长） */
export const DUR_CAPS = { WAIT: 30, RUN: 10, ERR: 60, IDLE: 480 } as const;

/* 文案池（小M 2026-12-07 13:08：不挂 Agent 名，直接短语化；同义多变但按会话 key 哈希取词，同会话稳定不闪变） */
export const TITLE_POOLS: Record<MaskView["key"], readonly string[]> = {
  reply: ["已回复你的问题", "有新回复等你查看", "给你回了消息"],
  waityou: ["等你下一步指示", "等你发话", "停在你这里", "轮到你输入了"],
  fresh: ["新会话", "待你启动", "还没开工"],
  err: ["任务执行失败"],
  askyou: ["等你选择", "挂着问题等你答", "需要你拍板"],
  work: ["正在执行任务"],
  waitsub: ["子任务执行中"],
  idle: ["空闲会话"],
};

/**
 * @brief 按会话 key 稳定哈希取词（同会话恒定，跨会话有多样性）
 * @param key 蒙版状态键
 * @param s 会话行（可空；空时取池首）
 * @return 稳定文案
 */
function pickTitle(key: MaskView["key"], s: ControlUiSession | null): string {
  const pool = TITLE_POOLS[key];
  if (pool.length === 1) return pool[0];
  let h = 0;
  for (const ch of s?.key ?? "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return pool[h % pool.length];
}

/**
 * @brief 蒙版状态机（导出供准入测试；paneHeight 供 rich 空间密度档 REQ-20261207 v2）
 * @param s 会话行（null = 空闲窗格）
 * @param paneWidth 窗格宽 px（密度档判定：窄而高的窗格也要用完整布局填满高度）
 * @param area 窗格面积（展示用）
 * @param subCount 派生子树活跃子任务数（waitsub 语义）
 * @param paneHeight 窗格高 px（rich/richV 空间档判定）
 * @param opts.now 假时钟注入（缺省 Date.now()；demo 可控时钟用）
 * @return MaskView 渲染状态
 */
export function maskStateOf(
  s: ControlUiSession | null,
  paneWidth: number,
  area: number,
  subCount = 0,
  paneHeight = 0,
  askPending = false,
  opts: { now?: number } = {},
): MaskView {
  // 密度档位按窗格「宽度」判定（窄而高的窗格也要用完整布局填满高度，2026-12-05 蒙版空白修复）
  const tier: 0 | 1 | 2 = paneWidth < 220 ? 0 : paneWidth < 316 ? 1 : 2;
  // 空间档位（REQ-20261207 v2）：高度参与内容密度——大格富通知卡填满，消除下部空白浪费
  const rich = paneHeight >= 320 && paneWidth >= 316;
  const richV = !rich && paneHeight >= 320 && paneWidth < 220;
  const now = opts.now ?? Date.now();
  const when = s ? relativeTime(s, now) : "";
  // 状态时长（P1 通知卡语义）：work=本地记录的运行起点；reply/waityou/err/idle=最后活跃距今
  const activityMs = s ? (s.lastActivityAt ?? s.updatedAt ?? s.lastAssistantMessage?.timestamp ?? 0) : 0;
  const waitMin = activityMs > 0 ? Math.max((now - activityMs) / 60000, 0) : 0;
  const base = { tier, area, when, rich, richV };
  if (!s) return { key: "idle", label: "空闲", badgeCls: "idle", meta: "空闲", lastUser: "", preview: "", unread: false, ntitle: pickTitle("idle", null), body: "", actionHint: "", durMin: 0, durCapLabel: "闲置", ratio: 0, level: "neutral", ...base };
  const working = s.hasActiveRun === true || s.status === "running" || s.status === "queued";
  const unread = s.unread === true;
  const lastUser = s.lastMessagePreview ? clipText(s.lastMessagePreview, rich ? 200 : tier === 0 ? 24 : tier === 1 ? 60 : 120) : "";
  const preview = s.lastAssistantMessage?.text ? clipText(s.lastAssistantMessage.text, rich ? 600 : tier === 0 ? 40 : tier === 1 ? 90 : 170) : "";
  // 状态互斥（REQ-20261208 修订）：err > askyou > work > waitsub > reply > waityou > idle；徽标克制：idle/waityou 不挂语义徽章
  if (s.status === "failed") {
    runStartAt.delete(s.key);
    /* BUG1（2026-12-07 小M 报障）：DUR_CAPS 只封热度比例，文本显示真实时长——
       40 小时前失败不再显示「已失败 60 分」 */
    const durMin = waitMin;
    return { key: "err", label: "出错 · 点击查看", badgeCls: "err", meta: "最近一次执行失败 " + when, lastUser, preview, unread,
      durMin, durCapLabel: "已失败", ratio: Math.min(durMin / DUR_CAPS.ERR, 1), level: durMin < DUR_CAPS.ERR * 0.4 ? "low" : durMin < DUR_CAPS.ERR * 0.75 ? "mid" : "high",
      ntitle: pickTitle("err", s), body: s.lastMessagePreview ? clipText(s.lastMessagePreview, tier === 0 ? 40 : tier === 1 ? 90 : 170) : "任务执行失败", actionHint: "点击查看出错现场 →", ...base };
  }
  /* askyou（REQ-20261208）：窗格内存在未决 ask_user 卡 / exec 审批卡——「需要你决策」。
     压过 work（ask_user 挂起时 roster 可能仍报 running 的「假工作中」），err 仍最高。
     不删 runStartAt：ask 期间 run 仍在底层，答完恢复运行时时长接续原起点 */
  if (askPending) {
    const durMin = waitMin;
    return { key: "askyou", label: "等你选择", badgeCls: "askyou", meta: "等了 " + when, lastUser, preview, unread,
      durMin, durCapLabel: "已等", ratio: Math.min(durMin / DUR_CAPS.WAIT, 1), level: durMin < DUR_CAPS.WAIT * 0.4 ? "low" : durMin < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
      ntitle: pickTitle("askyou", s), body: preview || "需要你选择", actionHint: "点击去选择 →", ...base };
  }
  if (working) {
    if (!runStartAt.has(s.key)) runStartAt.set(s.key, now);
    const durMin = Math.max((now - (runStartAt.get(s.key) ?? now)) / 60000, 0);
    const body = s.activitySummary?.text ? clipText(s.activitySummary.text, tier === 0 ? 40 : tier === 1 ? 90 : 170) : (preview || "正在执行…");
    return { key: "work", label: "工作中", badgeCls: "work", meta: "最近活跃 " + when, lastUser, preview, unread,
      durMin, durCapLabel: "已跑", ratio: Math.min(durMin / DUR_CAPS.RUN, 1), level: durMin < DUR_CAPS.RUN * 0.4 ? "low" : durMin < DUR_CAPS.RUN * 0.75 ? "mid" : "high",
      ntitle: pickTitle("work", s), body, actionHint: "点击插队查看 →", ...base };
  }
  runStartAt.delete(s.key);
  /* waitsub（REQ-20261207-waitsub 第三轮）：短语化无前缀；派生子树活跃=外勤中，优先于 reply/waityou/idle */
  if (subCount > 0) {
    const durMin = waitMin; /* BUG1：真实时长不封顶（下同） */
    return { key: "waitsub", label: "子任务执行中", badgeCls: "waitsub",
      meta: subCount + " 个子任务执行中 · " + when, lastUser, preview, unread,
      durMin, durCapLabel: "已等", ratio: Math.min(durMin / DUR_CAPS.WAIT, 1), level: durMin < DUR_CAPS.WAIT * 0.4 ? "low" : durMin < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
      ntitle: pickTitle("waitsub", s), body: subCount + " 个子任务执行中" + (preview ? " · " + clipText(preview, tier === 0 ? 40 : tier === 1 ? 90 : 170) : ""), actionHint: "点击查看进度 →", ...base };
  }
  if (unread) {
    const durMin = waitMin; /* BUG1：真实时长不封顶 */
    return { key: "reply", label: "有新回复", badgeCls: "reply", meta: when + " 到达，点击查看", lastUser, preview, unread,
      durMin, durCapLabel: "已等", ratio: Math.min(durMin / DUR_CAPS.WAIT, 1), level: durMin < DUR_CAPS.WAIT * 0.4 ? "low" : durMin < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
      ntitle: pickTitle("reply", s), body: preview || "（无摘要）", actionHint: "点击查看回复 →", ...base };
  }
  if (preview) {
    const durMin = waitMin; /* BUG1：真实时长不封顶 */
    return { key: "waityou", label: "等你输入", badgeCls: "waityou", meta: "等了 " + when, lastUser, preview, unread: false,
      durMin, durCapLabel: "已等", ratio: Math.min(durMin / DUR_CAPS.WAIT, 1), level: durMin < DUR_CAPS.WAIT * 0.4 ? "low" : durMin < DUR_CAPS.WAIT * 0.75 ? "mid" : "high",
      ntitle: pickTitle("waityou", s), body: preview, actionHint: "", ...base };
  }
  /* fresh（REQ-20261208 R3，小M 15:34）：/new 新建从未启动的会话不是「空闲」——
     无助手输出且无消息预览 → 「新会话 · 待开工」，复用 idle 灰板不新增色相、无动效，
     优先级仅高于 idle（其余态条件均不命中才会到这） */
  if (!s.lastAssistantMessage && !s.lastMessagePreview) {
    const durMin = waitMin;
    return { key: "fresh", label: "新会话", badgeCls: "idle", meta: "刚创建 · 待开工", lastUser: "", preview: "", unread: false,
      durMin, durCapLabel: "已创建", ratio: 0, level: "neutral",
      ntitle: pickTitle("fresh", s), body: "", actionHint: rich ? "发第一条消息启动 →" : "", ...base };
  }
  const durMin = waitMin; /* BUG1：真实时长不封顶 */
  return { key: "idle", label: "空闲", badgeCls: "idle", meta: "空闲 " + when, lastUser: "", preview: "", unread: false,
    durMin, durCapLabel: "闲置", ratio: Math.min(durMin / DUR_CAPS.IDLE, 1), level: "neutral",
    ntitle: pickTitle("idle", s), body: "", actionHint: "", ...base };
}

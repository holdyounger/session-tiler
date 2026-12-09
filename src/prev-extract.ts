/**
 * @file prev 增量要点 / steps 步骤行 提取纯函数（V7 γ 单面重构批 2，REQ richv-redesign）
 * @brief 从 agent 长文（lastAssistantMessage.text / activitySummary.text）提取：
 *   ① steps 步骤行（GitHub Actions 运行卡语义：mark+title+detail）
 *   ② prev 增量要点（V6 口径：只放 steps 未覆盖的 待拍板/量化收益/风险/你侧待办）
 * 纯函数模块：不依赖 DOM，供 renderMask 接线与 vitest 准入测试使用。
 * 提炼口径来源：richv-v4/redesign-v7-mainline.html γ 区（视觉/交互唯一基准）+
 * V6 提案（cf6d333）「steps 未覆盖才进 prev」+ v3 demo 四会话真实长文 fixture。
 */

/* ------------------------------------------------------------------ */
/* 类型                                                                 */
/* ------------------------------------------------------------------ */

export type PrevTone = "amber" | "green" | "blue" | "red" | "purple" | "teal" | "gray";

/** 增量要点（γ prev 行：tag 徽签 + tone 语义色 + txt 要点文本） */
export interface PrevPoint {
  readonly tag: string;
  readonly tone: PrevTone;
  readonly txt: string;
}

/** 步骤行（γ steps 区：mark 符号 + title 主行 + detail 副行，副行可空） */
export interface StepRow {
  readonly mark: string;
  readonly title: string;
  readonly detail: string;
}

/** γ 状态驱动要点视图（demo prevHTML gamma 分支同构）：off 隐藏 / expanded 全展开 / collapsed 折叠 1 行 */
export type PrevView =
  | { readonly mode: "off"; readonly rows: readonly PrevPoint[]; readonly hiddenCount: 0 }
  | { readonly mode: "expanded"; readonly rows: readonly PrevPoint[]; readonly hiddenCount: 0 }
  | { readonly mode: "collapsed"; readonly rows: readonly PrevPoint[]; readonly hiddenCount: number };

/* ------------------------------------------------------------------ */
/* 段落切分（lead-mark 段启发式）                                        */
/* ------------------------------------------------------------------ */

/** 段首标记基字符集（v3 四长文实测全集 + 常见进度符号；⚠/🗓 等 VS16 变体按基字符匹配） */
const LEAD_BASE = "✅✔☑▶⏳📌◆📎🔍⚠🔧🗓📅⏰📊🔒⏱📦🧪📈❓💬🧭🔗📋⚙🚨💡✨🎯⭐🧠🛡";
/** 段边界：句终符/空白 后跟 lead 标记（不含 ^ 分支——段首 0 位由 splitSegments unshift 兜底，
 *  否则首字符即 lead 的文本会产出零长匹配 → lastIndex 不前进死循环） */
const SEG_START_RE = new RegExp("(?:[。！？；;!?\\s])" + "(?=[" + LEAD_BASE + "])", "gu");

/** 文本 → lead-mark 段列表（句级；无标记纯段落整段保留，供句子回退切分） */
export function splitSegments(text: string): string[] {
  if (!text) return [];
  const blocks = text.split(/\r?\n/);
  const out: string[] = [];
  for (const block of blocks) {
    if (!block.trim()) continue;
    const starts: number[] = [];
    const re = new RegExp(SEG_START_RE.source, "gu");
    let m: RegExpExecArray | null;
    while ((m = re.exec(block)) !== null) {
      if (m[0].length === 0) break; // 防御：零长匹配不前进 lastIndex（见 SEG_START_RE 注释）
      starts.push(m.index + m[0].length);
    }
    if (starts.length === 0 || starts[0] !== 0) starts.unshift(0);
    for (let i = 0; i < starts.length; i++) {
      const seg = block.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : undefined).trim();
      if (seg) out.push(seg);
    }
  }
  return out;
}

/** 剥掉段首 lead 标记（含变体符），返回 {mark, rest}；无标记 mark="" */
function peelMark(seg: string): { mark: string; rest: string } {
  const cps = Array.from(seg);
  if (cps.length === 0) return { mark: "", rest: "" };
  let mark = "";
  let idx = 0;
  // 首码点须是 lead 基字符（VS16 跟随符一并吞掉）
  const base = LEAD_BASE.indexOf(cps[0]);
  if (base >= 0) {
    mark = cps[0];
    idx = 1;
    if (idx < cps.length && cps[idx] === "\uFE0F") {
      mark += cps[idx];
      idx++;
    }
  }
  return { mark, rest: cps.slice(idx).join("").trim() };
}

/** 句子回退切分（无 lead 标记的纯段落）：按句终符切，给默认 mark "·"（demo idle 案同款符号） */
function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[。！？])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/* ------------------------------------------------------------------ */
/* steps 步骤行提取                                                     */
/* ------------------------------------------------------------------ */

const STEP_TITLE_MAX = 48;

/** 段 → 步骤行：title=首个冒号前短语（无冒号取句首一段），detail=余部（去尾句号） */
/** REQ-20261209 小M：步骤行语义 icon（demo sv-steps 观感对齐）——真机自由文本无显式 lead 符号时按关键词推导 */
const SEMANTIC_MARKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(完成|通过|成功|全绿|已部署|已上线|已合入|done|pass)/i, "\u2705"],
  [/(失败|报错|错误|出错|fail|error|阻塞|挡住)/i, "\u274c"],
  [/(警告|风险|注意|告警|warn)/i, "\u26a0\ufe0f"],
  [/(修复|修理|排查|定位|fix|修复方案)/i, "\ud83d\udd27"],
  [/(推送|镜像|发布|发版|push|deploy)/i, "\ud83d\udcce"],
  [/(排期|计划|待办|待拍板|拍板|跟进|todo|下一步)/i, "\ud83d\udccb"],
  [/(正在|执行|运行|进行中|running|施工)/i, "\u25b6\ufe0f"],
];
function semanticMark(title: string, fallback: string): string {
  for (const [re, mark] of SEMANTIC_MARKS) if (re.test(title)) return mark;
  return fallback || "\u00b7";
}
function toStepRow(seg: string): StepRow {
  const { mark, rest } = peelMark(seg);
  const colonAt = rest.search(/[：:]/);
  let title: string;
  let detail: string;
  if (colonAt >= 0 && colonAt <= STEP_TITLE_MAX) {
    title = rest.slice(0, colonAt).trim();
    detail = rest.slice(colonAt + 1).replace(/[。]\s*$/, "").trim();
  } else {
    const dotAt = rest.search(/[。！？]/);
    title = (dotAt >= 0 ? rest.slice(0, dotAt) : rest).trim();
    detail = dotAt >= 0 ? rest.slice(dotAt + 1).replace(/[。]\s*$/, "").trim() : "";
  }
  return {
    mark: semanticMark(title || "", mark),
    title: clip(title || "（无标题）", STEP_TITLE_MAX),
    detail: clip(detail, 120),
  };
}

/** 长文 → 步骤行列表（上限 maxSteps；纯段落回退为「·」句子行，均 demo 词表内形态） */
export function extractSteps(text: string, maxSteps = 8): StepRow[] {
  if (!text || !text.trim()) return [];
  const segs = splitSegments(text);
  const rows: StepRow[] = [];
  let fallbackDone = false;
  for (const seg of segs) {
    const { mark } = peelMark(seg);
    if (mark) {
      rows.push(toStepRow(seg));
      if (rows.length >= maxSteps) return rows.slice(0, maxSteps);
    } else if (!fallbackDone) {
      // 纯段落块：整块一次回退成句子行（连续纯段落只回退一次，防止正文淹没步骤）
      for (const s of sentencesOf(seg)) {
        rows.push({ mark: semanticMark(s, ""), title: clip(s, STEP_TITLE_MAX), detail: "" });
        if (rows.length >= maxSteps) return rows.slice(0, maxSteps);
      }
      fallbackDone = true;
    }
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* prev 增量要点提取（V6 口径：steps 未覆盖才进）                        */
/* ------------------------------------------------------------------ */

/** 要点分类规则（rank 序：同段共存时取语义主任务；选拔阶段按 rank 降序拔尖，输出回文档序）
 *  正则来自 v3 四长文特征词实测归纳；告警/警告不入 risk——「已解决」语境（告警从 132→0）误标教训 */
type Category = "yourside" | "decision" | "todo" | "risk" | "benefit" | "baseline" | "deliverable" | "info";
const CATEGORY_RULES: ReadonlyArray<readonly [Category, RegExp]> = [
  ["yourside", /需要你侧|你侧待办|需要你动/],
  ["decision", /待你拍板|待拍板|待你确认|待确认|需要你(选择|决策|拍板)|等你(选择|拍板|确认|定)|请你确认|二选一|走新策略还是|定在(本周|周末)|窗口定/],
  ["todo", /勾(一)?下|填完|确认后我再|需要你确认/],
  ["baseline", /基线|观察指标|成功率|丢包/],
  ["risk", /风险|回滚|超限|隐患|失败根因|阻塞|待核|置信度|未判空/],
  ["deliverable", /交付形态|三档重排|升级工单|下一步|完成后我|归档 Docs\/|排期|时间线|验收清单|附件|材料清单|产物/],
  ["benefit", /量化收益|收益|提前暴露|避免了一次|下降约|节省|等待时间预计|排期直接可用|全绿/],
];
/** 分类 → tone/tag（demo γ 色板：amber 待拍板/待办 · purple 需要你决策 · red 风险 · green 收益 · teal 基线 · blue 交付 · gray 补充） */
const CATEGORY_STYLE: Record<Category, { tone: PrevTone; defaultEmoji: string; label: string }> = {
  yourside: { tone: "amber", defaultEmoji: "❓", label: "你侧待办" },
  decision: { tone: "amber", defaultEmoji: "⚠️", label: "待拍板" },
  todo: { tone: "amber", defaultEmoji: "❓", label: "你侧待办" },
  risk: { tone: "red", defaultEmoji: "🚨", label: "风险" },
  benefit: { tone: "green", defaultEmoji: "📈", label: "增量收益" },
  baseline: { tone: "teal", defaultEmoji: "📊", label: "灰度基线" },
  deliverable: { tone: "blue", defaultEmoji: "🧭", label: "交付形态" },
  info: { tone: "gray", defaultEmoji: "📎", label: "补充信息" },
};
/** decision/todo 细分：需要你决策/选择 → purple（demo askyou 语义色） */
const PURPLE_RE = /需要你(决策|选择)|等你(选择|决策)/;

const TXT_MAX = 110;
const INFO_MIN_LEN = 20;

function clip(t: string, n: number): string {
  return Array.from(t).length > n ? Array.from(t).slice(0, n).join("") + "…" : t;
}

/** 要点文本清洗：去段首标记/URL/多余空白，钳长（URL 终止于 CJK 标点——原 \\S+ 会吞掉尾随中文，LRN 教训） */
function toPointTxt(seg: string): string {
  const { rest } = peelMark(seg);
  const cleaned = rest
    .replace(/https?:\/\/[^\s，。；、！？：)）]+/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[，,。；;\s]+/, "")
    .trim();
  return clip(cleaned, TXT_MAX);
}

/** 词元化：CJK 二元组 + ASCII 词（覆盖过滤用） */
function tokensOf(s: string): Set<string> {
  const norm = s.replace(/[^\p{Script=Han}\p{L}\p{N}]+/gu, "");
  const out = new Set<string>();
  const cps = Array.from(norm);
  for (let i = 0; i < cps.length; i++) {
    if (/[\p{Script=Han}]/u.test(cps[i]) && i + 1 < cps.length) out.add(cps[i] + cps[i + 1]);
    else if (/[\p{L}\p{N}]/u.test(cps[i]) && !/[\p{Script=Han}]/u.test(cps[i])) {
      // 连续 ascii 词整体收
      let j = i;
      while (j < cps.length && /[\p{L}\p{N}]/u.test(cps[j]) && !/[\p{Script=Han}]/u.test(cps[j])) j++;
      out.add(cps.slice(i, j).join("").toLowerCase());
      i = j - 1;
    }
  }
  return out;
}

/** 覆盖判定：要点词元 ≥55% 出现在 steps 文本词元中 → 视为 steps 已覆盖，不进 prev */
function isCovered(ptxt: string, coveredTokens: Set<string>): boolean {
  if (!ptxt || coveredTokens.size === 0) return false;
  const toks = tokensOf(ptxt);
  if (toks.size === 0) return false;
  let hit = 0;
  for (const t of toks) if (coveredTokens.has(t)) hit++;
  return hit / toks.size >= 0.55;
}

/**
 * 长文 → 增量要点列表。
 * @param text agent 长文
 * @param opts.covered steps 区已呈现的文本（步骤 title+detail 拼接），覆盖命中的段不再进 prev
 * @param opts.max 最多要点数（默认 4，与 demo 各案要点规模一致）
 */
export function extractPrevPoints(
  text: string,
  opts: { covered?: string; max?: number } = {},
): PrevPoint[] {
  if (!text || !text.trim()) return [];
  const max = opts.max ?? 4;
  const coveredTokens = opts.covered ? tokensOf(opts.covered) : new Set<string>();
  const seenCats = new Set<Category>();
  const out: PrevPoint[] = [];
  /* 长段（>60 字）句级细分候选：v6 人工提炼粒度=句，段内多主题（如 🔧 技术细节+灰度基线）不漏检 */
  const candidates: string[] = [];
  for (const seg of splitSegments(text)) {
    const { rest } = peelMark(seg);
    if (Array.from(rest).length > 60) candidates.push(...sentencesOf(rest));
    else candidates.push(seg);
  }
  /* 全收集 → 按 rank 选拔（rank 同取文档序）→ 回文档序输出。
   * 教训：按文档序即满即停会把你侧待办/基线被前位低价值要点挤出 cap */
  interface Draft {
    idx: number;
    rank: number;
    cat: Category;
    txt: string;
    mark: string;
  }
  const drafts: Draft[] = [];
  for (let ci = 0; ci < candidates.length; ci++) {
    const cand = candidates[ci];
    const { mark, rest } = peelMark(cand);
    if (rest.length < 8) continue; // 过短无信息量
    let cat: Category | null = null;
    for (const [c, re] of CATEGORY_RULES) {
      if (re.test(cand)) {
        cat = c;
        break;
      }
    }
    if (!cat) {
      // 无类别：有 lead 标记且够长 → gray 补充信息；纯文本不造要点
      if (!mark || rest.length < INFO_MIN_LEN) continue;
      cat = "info";
    }
    // 同类只取首条（文档序=最优先）
    if (seenCats.has(cat)) continue;
    const txt = toPointTxt(cand);
    if (!txt || isCovered(txt, coveredTokens)) continue;
    seenCats.add(cat);
    const rank = CATEGORY_RULES.findIndex(([c]) => c === cat);
    drafts.push({ idx: drafts.length, rank: rank < 0 ? 99 : rank, cat, txt, mark });
  }
  const chosen = drafts
    .slice()
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .slice(0, max)
    .sort((a, b) => a.idx - b.idx);
  for (const d of chosen) {
    const style = CATEGORY_STYLE[d.cat];
    const emoji = d.mark || style.defaultEmoji;
    const label = d.cat === "decision" && PURPLE_RE.test(d.txt) ? "需要你决策" : style.label;
    const tone: PrevTone = d.cat === "decision" && PURPLE_RE.test(d.txt) ? "purple" : style.tone;
    out.push({ tag: emoji + " " + label, tone, txt: d.txt });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* γ 状态驱动视图（demo prevHTML gamma 分支同构）                        */
/* ------------------------------------------------------------------ */

/**
 * 状态 → prev 视图：waityou/askyou/err=展开（全部要点+语义左缘）；work/waitsub/reply=折叠 1 行+计数 chip；
 * idle/fresh=隐藏（新会话无增量、空闲无价值）；无要点一律 off。
 */
export function prevViewOf(state: string, points: readonly PrevPoint[]): PrevView {
  if (state === "idle" || state === "fresh" || points.length === 0) {
    return { mode: "off", rows: [], hiddenCount: 0 };
  }
  if (state === "waityou" || state === "askyou" || state === "err") {
    return { mode: "expanded", rows: points, hiddenCount: 0 };
  }
  return { mode: "collapsed", rows: points.slice(0, 1), hiddenCount: points.length - 1 };
}

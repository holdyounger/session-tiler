/**
 * @file askyou「需要你决策」DOM 检测（REQ-20261208-mask-askyou · 2026-12-10 失配修复）
 * @author 爪爪 [sess:zhuazhua-main]
 * @date 2026-12-08（2026-12-10 修订）
 *
 * 纯查询函数：只读窗格子树 DOM，零 SDK 依赖，供 control-ui.ts 与 vitest 共用。
 *
 * 2026-12-10 修订（小M 报障：需要用户选择但蒙版显示「正在执行任务」）：
 * 首版特征「running 行 textContent 含 ask_user」对真实宿主恒不命中——
 * 2026.12.x bundle 的卡标题是本地化 i18n 文案（zh-CN「正在向你提问」），
 * 原始工具名不上 DOM（chat-tool-card-row 组件零引用 ask_user 字面量），
 * .exec-approval-card 也仅用于模态对话框而非聊天内审批 → 两分支全失配，
 * askyou 永不触发，ask_user 挂起期间 roster 仍报 running → 误显 work。
 * 修订后主判据改用结构性信号（bundle 行级实证，与 locale 无关）：
 * - .chat-question-panel：未决提问交互面板（仅在存在未决 request 时挂载；
 *   答完面板卸载，transcript 由 .chat-question-summary 取代，不会误报已答完）；
 * - .chat-inline-approval：聊天内联 exec 审批（chat-pending-inputs 区）。
 * 首版特征保留为旧宿主回退；特征失配/异常一律降级 false（spec §4.1）。
 */
/** ask_user 工具名（旧宿主回退：卡头直接渲染原工具名的形态） */
const ASK_TOOL_RE = /ask_user/i;
/** 未决 ask_user 卡：宿主 running 态工具行类名（回退判据） */
const RUNNING_ROW_SEL = ".chat-tool-row--running";
/** 未决 exec 审批卡类名（模态形态，保留兼容） */
const APPROVAL_CARD_SEL = ".exec-approval-card";
/** 未决提问交互面板（2026.12.x 主判据：结构性信号，locale 无关） */
const QUESTION_PANEL_SEL = ".chat-question-panel";
/** 聊天内联 exec 审批（2026.12.x：chat-pending-inputs 区） */
const INLINE_APPROVAL_SEL = ".chat-inline-approval";
/**
 * @brief 检测窗格内是否存在「需要人工决策」的未决卡
 * @param root 窗格元素（只在其子树内查询，不越窗格——spec §4.3）
 * @return true = 存在未决提问面板 / 未决 exec 审批；异常/失配一律 false 降级
 */
export function detectAskSignal(root) {
    try {
        /* 主判据（2026.12.x 结构性信号，locale 无关） */
        if (root.querySelector(QUESTION_PANEL_SEL))
            return true;
        if (root.querySelector(INLINE_APPROVAL_SEL))
            return true;
        /* 模态审批卡（保留兼容） */
        if (root.querySelector(APPROVAL_CARD_SEL))
            return true;
        /* 旧宿主回退：running 行文本含原始工具名 */
        const rows = root.querySelectorAll(RUNNING_ROW_SEL);
        for (let i = 0; i < rows.length; i++) {
            if (ASK_TOOL_RE.test(rows[i].textContent ?? ""))
                return true;
        }
        return false;
    }
    catch {
        /* 降级：宿主升级 / 结构变化时回落现有判定链（不抛出、不常驻 askyou） */
        return false;
    }
}

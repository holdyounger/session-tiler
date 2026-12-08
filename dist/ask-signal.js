/**
 * @file askyou「需要你决策」DOM 检测（REQ-20261208-mask-askyou）
 * @author 爪爪 [sess:zhuazhua-main]
 * @date 2026-12-08
 *
 * 纯查询函数：只读窗格子树 DOM，零 SDK 依赖，供 control-ui.ts 与 vitest 共用。
 * 检测特征基于宿主 Control UI 2026.12.3 bundle（chat-tool-row--running / exec-approval-card）；
 * 特征失配 / 异常一律降级 false（回落现有判定链），不做硬依赖（spec §4.1）。
 */
/** ask_user 工具名（宿主卡片头部渲染原工具名，不受 i18n 文案影响） */
const ASK_TOOL_RE = /ask_user/i;
/** 未决 ask_user 卡：宿主 running 态工具行类名（2026.12.3 bundle） */
const RUNNING_ROW_SEL = ".chat-tool-row--running";
/** 未决 exec 审批卡类名（2026.12.3 bundle） */
const APPROVAL_CARD_SEL = ".exec-approval-card";
/**
 * @brief 检测窗格内是否存在「需要人工决策」的未决卡
 * @param root 窗格元素（只在其子树内查询，不越窗格——spec §4.3）
 * @return true = 存在未决 ask_user 卡或未决 exec 审批卡；异常/失配一律 false 降级
 */
export function detectAskSignal(root) {
    try {
        const rows = root.querySelectorAll(RUNNING_ROW_SEL);
        for (let i = 0; i < rows.length; i++) {
            if (ASK_TOOL_RE.test(rows[i].textContent ?? ""))
                return true;
        }
        return root.querySelectorAll(APPROVAL_CARD_SEL).length > 0;
    }
    catch {
        /* 降级：宿主升级 / 结构变化时回落现有判定链（不抛出、不常驻 askyou） */
        return false;
    }
}

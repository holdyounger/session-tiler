/**
 * @file 会话窗格快捷键快速切换（REQ-20261206-pane-hotkey）
 * @author holdyounger
 * @date 2026-12-06
 * @brief Ctrl+Alt+1..9 按优先级队列排名聚焦窗格。
 *
 * 生效范围（小M 2026-12-06 BUG1 拍板）：Ctrl+Alt+数字 是组合键，不产生文本输入，
 * 在任何上下文（含输入框打字中）均响应——无输入干扰排除逻辑。
 * 修改宿主布局；数字超出排名数、缺修饰键时 "ignored" 零副作用。
 */
/**
 * 处理一次 keydown：命中 Ctrl+Alt+<1..9> 时切换到排名对应会话的窗格。
 * @param ev keydown 事件（全上下文响应，含输入框打字中）
 * @param deps 宿主能力注入
 * @returns activated=聚焦窗格 / opened=回退打开 / ignored=不响应
 */
export function handleHotkey(ev, deps) {
    if (!ev.ctrlKey || !ev.altKey)
        return "ignored";
    if (!/^[1-9]$/.test(ev.key))
        return "ignored";
    const rank = parseInt(ev.key, 10); // 1..9
    const ranked = deps.getRanked();
    const target = ranked[rank - 1];
    if (!target)
        return "ignored"; // 超出当前排名数：静默无操作
    const pane = deps.getPaneBySession(target.key);
    if (pane) {
        deps.activatePane(pane);
        return "activated";
    }
    deps.openSession(target);
    return "opened";
}

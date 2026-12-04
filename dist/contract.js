import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";
/**
 * Session Tiler 是纯 Control UI 布局插件：后端不注册任何操作/工具，
 * 契约保持为空即可满足 defineFeaturePlugin 的类型要求。
 */
export const contract = defineFeatureContract({
    pluginId: "session-tiler",
    operations: {},
    events: {},
});

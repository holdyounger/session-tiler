import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { contract } from "./contract.js";
export default defineFeaturePlugin({
    contract,
    name: "Session Tiler",
    description: "Automated multi-session layout (tiling/focus) for the OpenClaw Control UI.",
    setup() {
        // 无后端操作；全部能力在浏览器端 control-ui.ts 中实现。
        return {};
    },
});

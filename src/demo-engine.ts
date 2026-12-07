/**
 * @file demo-engine.ts
 * @author 爪爪 Zhuazhua (OpenClaw) [sess:9c21]
 * @date 2026-12-07
 * @brief Docs demo 引擎入口 —— esbuild 打包为 IIFE，暴露 window.STEngine（demo 同源创建基准）
 *
 * 用法（仓库根目录）：`npm run build:demo`
 * demo 页面接法：
 *   <script src="./_engine/engine.js"></script>
 *   const { scoreSession, allocateMin, minHeightOf, shrinkMins, maskStateOf, spatialOrder } = window.STEngine;
 * 引擎演进后重跑 build:demo，所有接入 demo 自动跟随最新版本（单一事实源，禁止内联复刻引擎逻辑）。
 */
import * as engine from "./engine.js";
import { spatialOrder, COLUMN_TOLERANCE_PX } from "./hotkey.js";
import { sessionTitle } from "./pane-match.js";
import { activeDescendants, isBusyRow, isRowActive } from "./session-state.js";

/** demo 引擎门面：引擎核心 + 纯模块（hotkey/pane-match/session-state）汇总导出 */
export const STEngine = {
  ...engine,
  /** 空间排序（列优先，同列容差 32px） */
  spatialOrder,
  COLUMN_TOLERANCE_PX,
  /** 会话标题派生（窗格匹配同源口径） */
  sessionTitle,
  /** 忙碌语义：自身运行中或派生子树活跃 */
  isBusyRow,
  isRowActive,
  activeDescendants,
};

(globalThis as unknown as { STEngine: typeof STEngine }).STEngine = STEngine;

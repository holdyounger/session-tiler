/**
 * REQ-20261208-drag-resize 切换动画性能归因插桩（临时，测量完可整体移除）。
 *
 * 用法：
 * - 打点：profSpan("name", fn) 包住目标函数体，耗时写入 window.__ST_SPANS 环形缓冲。
 * - 分层开关：localStorage["session-tiler.prof.v1"] = JSON（页面加载前设置）：
 *   { disableMask, disableBalance, disableWidth, disableIcon, disableUserRail,
 *     disableListBadge, disableQuiet, disableAll }
 *   A/B 差分 = 全开基线 − 关层后的成本。
 * - 探针侧读取 window.__ST_SPANS（[{n, t0, t1}]，t 为 performance.now() 毫秒）。
 */

export type ProfCfg = {
  disableMask?: boolean;
  disableBalance?: boolean;
  disableWidth?: boolean;
  disableIcon?: boolean;
  disableUserRail?: boolean;
  disableListBadge?: boolean;
  disableQuiet?: boolean;
  disableAll?: boolean;
};

let CFG: ProfCfg = {};

export function loadProfCfg(): ProfCfg {
  try {
    const raw = localStorage.getItem("session-tiler.prof.v1");
    CFG = raw ? (JSON.parse(raw) as ProfCfg) : {};
  } catch {
    CFG = {};
  }
  return CFG;
}

export function profCfg(): ProfCfg {
  return CFG;
}

/** 某层是否被关掉（disableAll 连带除 disableQuiet 外全部层） */
export function layerOff(k: keyof Omit<ProfCfg, "disableQuiet">): boolean {
  return CFG[k] === true || CFG.disableAll === true;
}

type Span = { n: string; t0: number; t1: number };

const spans: Span[] = [];
declare global {
  interface Window {
    __ST_SPANS?: Span[];
  }
}

let seq = 0;

/** 包住同步函数体：记录耗时进环形缓冲（容量 6000，约覆盖多轮切换窗口） */
export function profSpan<T>(name: string, fn: () => T): T {
  const t0 = performance.now();
  try {
    return fn();
  } finally {
    const t1 = performance.now();
    seq++;
    spans.push({ n: name, t0, t1 });
    if (spans.length > 6000) spans.splice(0, spans.length - 6000);
    if (typeof window !== "undefined") window.__ST_SPANS = spans;
  }
}

/** 事件处理器等 void 场景的轻量包裹（带守卫，异常不外泄） */
export function profVoid(name: string, fn: () => void): void {
  profSpan(name, fn);
}

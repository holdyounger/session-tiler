/**
 * @file 插件 UI 侧 Window 全局扩展声明（版本标记/性能插桩）
 */
export {};

declare global {
  interface Window {
    /** 版本自提升机制注入的当前构建版本（scripts/bump-version.mjs 生成 src/version.ts） */
    __ST_VERSION?: string;
    /** 插件侧性能插桩环形缓冲（与宿主 __OC_SPANS 同构） */
    __ST_SPANS?: { n: string; t0: number; t1: number }[];
  }
}

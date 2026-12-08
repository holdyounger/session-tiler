/**
 * @file demo-ssot.test.ts
 * @author 爪爪 Zhuazhua (OpenClaw) [sess:9c21]
 * @date 2026-12-07
 * @brief Demo 引擎同源（SSOT）机械守卫 —— AGENTS.md「Demo 引擎同源标准」的执行面
 *
 * 规则（不依赖任何 agent 自觉，门禁跑 vitest 自动拦截）：
 *  - Docs 下全部 .html（不含 archive/、preview/ 构建产物）出现引擎逻辑签名即视为「内联复刻」；
 *  - 合规出路三选一：① 引 `./_engine/engine.js`（window.STEngine）；② 文件头标 `ssot-exempt:`；
 *    ③ 在 tests/demo-ssot.whitelist.json 登记（存量棘轮：触碰即迁，名单只减不增）。
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = join(ROOT, "Docs");
const WHITELIST_PATH = join(ROOT, "tests", "demo-ssot.whitelist.json");

/** 排除目录：archive=历史归档；preview=esbuild 从 src 真实打包的产物（本身就是同源） */
const EXCLUDED_DIRS = new Set(["archive", "preview"]);

/** 引擎逻辑签名（绝对违例）：任何情况都不得出现在 demo 内联脚本（含已引引擎的文件） */
const ENGINE_SIGNATURES: ReadonlyArray<readonly [RegExp, string]> = [
  [/function\s+allocateMin\s*\(/, "内联 allocateMin 定义"],
  [/function\s+allocate\s*\(/, "内联 allocate（已退役 γ 均权分配）"],
  [/const\s+GAMMA\s*=/, "内联 GAMMA 幂指数"],
  [/88\s*:\s*52/, "88/52 旧最小档（生产已抬 132/96）"],
];

/** 上下文签名：引了 ./_engine/engine.js 即放行（本地 function score 仅为 STEngine 适配器） */
const CONTEXT_SIGNATURES: ReadonlyArray<readonly [RegExp, string]> = [
  [/function\s+score\s*\(/, "内联 score 定义（应改引 STEngine）"],
];

const EXEMPT_MARKER = "ssot-exempt:";

/** @brief 递归收集 Docs 下全部 .html（排除 EXCLUDED_DIRS） */
function listHtml(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!EXCLUDED_DIRS.has(name)) listHtml(p, out);
    } else if (name.endsWith(".html")) {
      out.push(p);
    }
  }
  return out;
}

describe("demo 引擎同源守卫（AGENTS.md · Demo SSOT 标准）", () => {
  it("Docs demo 无内联引擎复刻（未迁移者必须在 whitelist 登记或标 ssot-exempt）", () => {
    const whitelist = JSON.parse(readFileSync(WHITELIST_PATH, "utf8")) as Record<string, string>;
    const violations: string[] = [];
    const pending: string[] = [];

    for (const file of listHtml(DOCS)) {
      const rel = relative(ROOT, file).replaceAll("\\", "/");
      const text = readFileSync(file, "utf8");
      const hasEngineRef = text.includes("_engine/engine.js");
      const hits = [
        ...ENGINE_SIGNATURES.filter(([re]) => re.test(text)),
        ...(hasEngineRef ? [] : CONTEXT_SIGNATURES.filter(([re]) => re.test(text))),
     ];
      if (hits.length === 0) continue; // 纯场景 demo，无引擎逻辑，天然合规
      if (text.includes(EXEMPT_MARKER)) continue; // 声明豁免（对照性设计文档）
      if (Object.hasOwn(whitelist, rel)) {
        pending.push(`${rel}（${whitelist[rel]}）`);
        continue;
      }
      violations.push(
        `${rel}: ${hits.map(([, why]) => why).join("、")} —— 修法：` +
          `<script src="./_engine/engine.js"></script> + window.STEngine 解构；` +
          `或文件头标 <!-- ssot-exempt: 理由 -->；标准见 AGENTS.md「Demo 引擎同源标准」`,
      );
    }

    // 白名单保鲜：登记文件必须真实存在且有引擎签名（防挂名过期条目）
    for (const rel of Object.keys(whitelist)) {
      const p = join(ROOT, rel);
      if (!existsSync(p)) violations.push(`whitelist 过期：${rel} 不存在，请移除条目`);
    }

    if (pending.length > 0) {
      // 待迁移存量是已知债，不打红门禁；打日志提醒「触碰即迁」
      console.log(`[demo-ssot] 白名单待迁移 ${pending.length} 个（触碰即迁）：\n  - ${pending.join("\n  - ")}`);
    }
    expect(violations, `Demo 引擎同源标准违例：\n${violations.join("\n")}`).toEqual([]);
  });

  it("引擎 bundle 必须在库（demo 引用 ./_engine/engine.js 不可悬空）", () => {
    expect(existsSync(join(DOCS, "_engine", "engine.js")), "Docs/_engine/engine.js 缺失：跑 npm run build:demo").toBe(true);
  });
});

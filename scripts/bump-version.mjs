#!/usr/bin/env node
/**
 * @file bump-version.mjs — 构建前版本自提升（patch 段 +1）
 * @author 爪爪 (sess:9443) REQ-20261208-drag-resize
 * @date 2026-12-10
 * @brief 每轮 `npm run build` 自动：读 package.json version → patch+1 →
 *        同步写 package.json / openclaw.plugin.json，并生成 src/version.ts
 *        供 control-ui.ts 注入 dashboard 可见版本标识（验收版本唯一化）。
 * @returns {void} 版本写入三处；无参数。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const pkgPath = join(root, "package.json");
const manifestPath = join(root, "openclaw.plugin.json");

const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
const [maj, min, pat] = pkg.version.split(".").map(Number);
const next = `${maj}.${min}.${pat + 1}`;
pkg.version = next;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.version = next;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

writeFileSync(
  join(root, "src", "version.ts"),
  `/**\n * @file 自动生成（scripts/bump-version.mjs）——勿手改\n */\nexport const VERSION = "${next}";\n`,
);

console.log(`[bump] version -> ${next}`);

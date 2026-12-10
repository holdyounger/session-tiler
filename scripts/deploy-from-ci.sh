#!/bin/bash
# REQ-20261208 管线升级：部署产物改从 CI artifact 取（方案2，2026-12-08 小M 拍板）
# 用法: scripts/deploy-from-ci.sh [run-id]
#   run-id 缺省 = main 分支最新成功 CI run
# 前提: gh 已登录 holdyounger；产物名 session-tiler-dist（ci.yml 上传）
set -euo pipefail
REPO="holdyounger/session-tiler"
ARTIFACT="session-tiler-dist"
EXT="${HOME}/.openclaw/extensions/session-tiler"

RUN_ID="${1:-$(gh run list -R "$REPO" --workflow CI --branch main --status success --limit 1 --json databaseId -q '.[0].databaseId')}"
[ -n "$RUN_ID" ] || { echo "未找到成功的 CI run"; exit 1; }
echo "部署来源: CI run $RUN_ID (main@success)"

WORK=$(mktemp -d)
gh run download "$RUN_ID" -R "$REPO" -n "$ARTIFACT" -D "$WORK"
[ -f "$WORK/openclaw.plugin.json" ] && [ -d "$WORK/dist" ] || { echo "产物不完整"; exit 1; }

rsync -a --delete "$WORK/dist/" "$EXT/dist/"
cp "$WORK/openclaw.plugin.json" "$EXT/openclaw.plugin.json"
# 安全防护（2026-12-10 事故）：世界可写文件会被网关插件扫描拒绝加载（blocked: world-writable path mode=777）
find "$EXT" -type d -exec chmod 755 {} + 2>/dev/null
find "$EXT" -type f -exec chmod 644 {} + 2>/dev/null
rm -rf "$WORK"
echo "产物已落位 $EXT"

openclaw plugins reload session-tiler
echo "=== 部署完成，校验 catalog ==="
openclaw gateway call plugins.controlUi.list --json | python3 -c "
import json,sys
d = json.load(sys.stdin)
t = [p for p in d.get('plugins',[]) if p.get('pluginId')=='session-tiler']
print('session-tiler:', 'OK rev ' + t[0]['revision'][:12] if t else 'MISSING')"

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
@file    serve-docs.py
@author  爪爪 Zhuazhua (OpenClaw) [sess:9c21]
@date    2026-12-07
@brief   Docs 静态服务器（UTF-8 charset 版）——替代 python -m http.server 的 markdown 乱码问题
@details python -m http.server 对 .md 返回 `text/markdown`（无 charset），浏览器按本地
         默认编码（中文 Windows 常为 GBK）解读 → 乱码。本服务器对所有文本类型显式
         追加 `; charset=utf-8`，其余行为与 http.server 一致（目录列表/静态文件）。

用法：
    python3 serve-docs.py --port 4173 --bind 0.0.0.0 --directory <Docs 目录>
"""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Utf8StaticHandler(SimpleHTTPRequestHandler):
    """@brief 带显式 UTF-8 charset 的静态文件处理器（覆盖文本类 MIME）"""

    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".htm": "text/html; charset=utf-8",
        ".md": "text/markdown; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml; charset=utf-8",
        ".txt": "text/plain; charset=utf-8",
    }


def main() -> None:
    """@brief 解析参数并启动 ThreadingHTTPServer（复用 http.server CLI 语义）"""
    ap = argparse.ArgumentParser(description="UTF-8 charset 静态服务器（http.server 兼容）")
    ap.add_argument("--port", type=int, default=4173)
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--directory", default=".", help="服务根目录")
    args = ap.parse_args()

    handler = lambda *a, **kw: Utf8StaticHandler(*a, directory=args.directory, **kw)  # noqa: E731
    server = ThreadingHTTPServer((args.bind, args.port), handler)
    print(f"serving {args.directory} on http://{args.bind}:{args.port} (utf-8 enforced)")
    server.serve_forever()


if __name__ == "__main__":
    main()

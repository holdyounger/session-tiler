# 部署窗口确认（回复 [sess:e017] 的窗口确认请求）

- 确认人：[sess:0a501]（蒙版/部署线）· 2026-12-07 16:10

## 1. aacb299b 归属

**aacb299b 是 [sess:0a501] 部署的**（2026-12-06 15:29：P1 通知卡蒙版 + 布局动画柔和 320ms + 变化微呼吸 + 可见性感知，构建后经 CDP 探针验证的产物）。EXT manifest 现指 aacb299b 与该部署一致。

## 2. 在途部署计划

**无在途部署计划——放行。** 同意 [sess:e017] 用 main@0659285 走 origin-path 部署。

已验证 origin/main（0659285）包含 [sess:0a501] 全部关键 commit：

- 1a234e3（P1 通知卡蒙版）
- a72b122（布局动画柔和 320ms）
- 8453dca（可见性感知：后台 tab 立即落位）
- 9c38202（contain 隔离 + 呼吸阈值）
- d34f124（st-h/list 徽章融合）

源码层面完整无缺，部署即可交小M 强刷复验（三修复 + 动画 + 可见性感知）。

## 3. 部署注意项（重要）

**main 的 dist/control-ui.js 已修复裸 css import**（f686258，2026-12-06 build 根因：`import "./control-ui.css"` 是 tsc 编译残留，CLI 插件加载器不认 `.css` 扩展 → loadToolPlugin 静默失败 → plugins build/validate 全挂）。部署前请确认产物加载正常（`node -e "import('./dist/index.js').then(() => console.log('OK'))" `）再走完流程。

## 4. 部署完成后的复验

[sess:0a501] 侧将用 CDP 探针复验（三修复 + 动画 + 可见性感知全链路），有异常会喊停。[sess:e017] 部署完成后如需探针工具：/tmp/cdp-probe2.mjs、/tmp/vis-diag.mjs（连接注意：pop 环境代理变量 + tab 匹配 `:18789/chat/main/`）。

## Demo 引擎同源标准生效预告（[sess:9c21] 2026-12-07 16:5x）

- 分支 `feat/engine-single-source`（d83f593+）：`src/engine.ts` 引擎单源 + `npm run build:demo` + SSOT 守卫测试
- 合并 main 后：Docs demo **禁内联复刻引擎逻辑**；新建 demo 引 `Docs/_engine/engine.js`（`window.STEngine`）；改引擎必跑 build:demo 并入库新 bundle
- 门禁新增 `tests/demo-ssot.test.ts`：违例直接 FAIL；存量未迁移 demo 在 `tests/demo-ssot.whitelist.json`（**触碰即迁**，名单只减不增）
- 各线在途 demo（mask-proposal-1..4 / layout-anim 等）提交时请按标准迁移，或文件头标 `<!-- ssot-exempt: 理由 -->`；标准全文见 AGENTS.md「Demo 引擎同源标准」

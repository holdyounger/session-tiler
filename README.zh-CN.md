<div align="right">

[English](README.md) | **简体中文**

</div>

# Session Tiler（平铺台）

OpenClaw Control UI 多会话自动布局插件：**总面积恒定**，各窗口份额随你的行为自动调整（零和平铺）。

## 功能

- **平铺台页面**（侧边栏入口）：全部会话按优先级评分自动伸展成马赛克网格
  —— 工作中（running/queued）会话占最大格，其次是聚焦、钉选、最近活跃的会话。
  卡片一键操作：主位 / 副屏（dock）/ 钉住。
- **平铺工作区**（workspace 替换，可随时在 Customize UI 切回 Built-in）：
  - 悬浮**优先级队列 HUD**——一键把任意会话提到跟前
  - 输入焦点观测——正在打字的会话自动保持主位
  - **自动布局**——运行中的会话自动进副屏
    （4s 节流 + 同目标 30s 冷却，防跳动）
- 三种密度：聚焦 / 均衡 / 监控
- 偏好存浏览器 localStorage

## 优先级评分

```
score = 工作中(running/queued) ×100
      + 当前主位 ×80
      + 钉选 ×60
      + 2 分钟内输入焦点 ×40
      + 未读 ×15
      + 近时热度（≤5min 20 / ≤30min 12 / ≤2h 6）
```

## 安装

```bash
git clone https://github.com/holdyounger/session-tiler.git
cd session-tiler
npm install
npm run build
openclaw plugins install .
```

或直接从仓库安装预构建版本：

```bash
openclaw plugins install git:github.com/holdyounger/session-tiler
```

装完后在 Control UI 打开 **Plugins → Advanced → Customize UI**，为 `workspace`
选择「**平铺工作区**」（不选也只有平铺台页面生效）。

## 兼容性与边界

- 需要 OpenClaw 插件 API >= 2026.11.10。插件 API 为 experimental，请锁定宿主版本测试。
- 宿主目前只暴露两个活动窗格（主位 + dock）：平铺台页面负责多会话总览，
  工作区替换负责把"对的会话"放进这两个窗格。多窗格 transcript 挂载点是 v0.2 目标
  （详见 [Docs/同类设计调研.md](Docs/同类设计调研.md)）。
- 后端不注册任何 agent 工具，工具目录零污染。

## 卸载

```bash
openclaw plugins uninstall session-tiler
```

## 演示

浏览器直接打开 [`Docs/workspace-tiler-demo.html`](Docs/workspace-tiler-demo.html)——
零依赖单文件，模拟 8 会话零和平铺引擎（聚焦跟随、自动调整），评分与布局逻辑与真插件同式。

## 许可证

MIT

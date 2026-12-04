<div align="right">

**English** | [简体中文](README.zh-CN.md)

</div>

# Session Tiler

An OpenClaw Control UI plugin that automatically arranges your multi-session workspace: the total area stays constant while each session's share follows your behavior.

## Features

- **Tiler page** (sidebar entry): all sessions laid out as a priority-weighted mosaic
  — working (running/queued) sessions get the biggest tiles, followed by focused,
  pinned, and recently active ones. One-click actions per card: focus (main pane),
  dock (side pane), pin.
- **Tiled workspace** (workspace replacement, switchable back to Built-in at any time):
  - Floating **priority queue HUD** — one click brings any session to the front
  - Composer focus tracking — the session you are typing into stays in the main pane
  - **Auto layout** — running sessions automatically claim the side dock
    (4 s throttle + 30 s per-target cooldown to avoid thrashing)
- Three density modes: Focus / Balance / Monitor
- Preferences persist in browser localStorage

## Priority score

```
score = running/queued ×100
      + currently selected (main) ×80
      + pinned ×60
      + composer focus within 2 min ×40
      + unread ×15
      + recency heat (≤5 min 20 / ≤30 min 12 / ≤2 h 6)
```

## Install

```bash
git clone https://github.com/holdyounger/session-tiler.git
cd session-tiler
npm install
npm run build
openclaw plugins install .
```

Or install the prebuilt checkout directly:

```bash
openclaw plugins install git:github.com/holdyounger/session-tiler
```

Then in the Control UI open **Plugins → Advanced → Customize UI** and select
**Tiled workspace** for the `workspace` surface (the Tiler page works either way).

## Compatibility & scope

- Requires OpenClaw plugin API >= 2026.11.10. Plugin APIs are experimental — pin and test your host version.
- The host currently exposes two live panes (main + dock). The mosaic page covers the
  multi-session overview; the workspace replacement automates which sessions occupy
  those two panes. A multi-pane transcript mount point is a v0.2 goal (see
  [Docs/同类设计调研.md](Docs/同类设计调研.md), in Chinese).
- Zero backend tools are registered — the agent tool catalog is untouched.

## Uninstall

```bash
openclaw plugins uninstall session-tiler
```

## Demo

Open [`Docs/workspace-tiler-demo.html`](Docs/workspace-tiler-demo.html) in a browser —
a standalone, zero-dependency simulation of the zero-sum tiling engine (8 sessions,
focus follow, auto resize) with the same scoring and layout logic as the plugin.

## License

MIT

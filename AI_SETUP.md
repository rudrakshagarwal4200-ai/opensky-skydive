# AI Setup & Fork Guide — `opensky-skydive`

> **For any AI agent (Claude Code, Codex, Antigravity, Gemini CLI, Cursor, etc.):** Read this file first before modifying, running, or debugging this repository. It documents every customization made on top of upstream [`saadkamal/opensky`](https://github.com/saadkamal/opensky) and exact verified setup steps for Windows.

---

## What This Fork Changes (Skydive Upgrades)

Compared to upstream `saadkamal/opensky` (`0.9.21`), this fork adds:

| Area | File(s) | Behavior |
| --- | --- | --- |
| **Dynamic Windows App Index (185+ apps)** | [`app/windows-app-index.js`](app/windows-app-index.js), [`app/main.js`](app/main.js) | Scans Start Menu `.lnk`, Desktop shortcuts, and UWP `Get-StartApps` asynchronously with alias + fuzzy matching (`chrome`, `opera`, `vscode`, `spotify`, `discord`, `antigravity`, `cursor`, etc.). Injects compact app catalog into Gemini 4 Live system prompt so it does not hunt icons on screen. |
| **Focus-First App Switching (No Duplicate Windows)** | [`app/windows-app-index.js`](app/windows-app-index.js), [`app/speculative.js`](app/speculative.js), [`app/main.js`](app/main.js), [`app/gemini-wire.js`](app/gemini-wire.js) | `focusRunningApp()` uses Win32 `ShowWindowAsync` + `SetForegroundWindow` to bring an already-open window to front instead of spawning a duplicate instance. A new instance launches only if none is running or the user explicitly says *"new window"*, *"new instance"*, *"another"*, *"second"*, or *"fresh"*. |
| **Speculative Streaming Actions (Acts While Speaking)** | [`app/speculative.js`](app/speculative.js), [`app/gemini.js`](app/gemini.js), [`app/main.js`](app/main.js) | Hooks into live `inputTranscription` fragments in Gemini 4 Live. Immediately executes **only high-confidence, reversible intents** (`open`/`launch`/`switch to`, `scroll up/down`, `show/hide numbers`, `next/prev tab`, `zoom in/out`). Blocks on negations (`don't`, `not`, `wait`, `cancel`, `no`, `scratch that`) and deduplicates per turn. **Never** speculatively deletes, sends, buys, closes, types text, or clicks arbitrary coordinates. Toggle off with `"speculativeActions": false` in `preferences.json`. |
| **Faster Gemini 4 Live Activity Detection** | [`app/gemini-wire.js`](app/gemini-wire.js) | `silenceDurationMs` reduced `260 → 130 ms` with `prefixPaddingMs: 60` and `endOfSpeechSensitivity: "END_SENSITIVITY_HIGH"`. Prompt instructs immediate action without narration. |
| **Warm UIA Control Helper (Sub-2 ms IPC)** | [`app/controls/platform.js`](app/controls/platform.js) | Extended Windows `names` helper idle timeout `30 s → 600 s` and pre-warmed it alongside `reader` in `Access.warm()`, eliminating the `~1.45 s` `.NET` cold-start penalty on local button lookups. |
| **Tighter Click Borrowing Latency** | [`app/pointer.js`](app/pointer.js), [`test/pointer.test.js`](test/pointer.test.js) | Reduced `borrow()` hover wait `15 ms → 6 ms` and post-click settle `30 ms → 12 ms` (`~27 ms` saved per click). |
| **Human-Like Curved Cursor (No Teleporting)** | [`app/overlay.js`](app/overlay.js), [`app/label.css`](app/label.css) | Preserves `lastPos` across overlay clears and moves along a curved quadratic Bézier arc with `easeInOutCubic` timing scaled by distance (`210–520 ms`), GPU `translate3d`, subtle velocity tilt (`±7°`), and tip-anchored expanding click ripple. Respects `prefers-reduced-motion: reduce`. |
| **Smooth rAF-Batched Streaming Text** | [`app/bar.js`](app/bar.js) | Coalesces `showReply()` DOM patches and `fit()` / `resize()` IPC calls through `requestAnimationFrame` (max 1 update/frame) to prevent Electron/DWM `setBounds()` stutter while text streams. |
| **Windows Launcher & Icon** | [`launch-opensky.ps1`](launch-opensky.ps1), [`assets/icon.ico`](assets/icon.ico) | Secret-free PowerShell launcher (reads live `$env:GEMINI_API_KEY`) and multi-size Windows icon. |
| **Fork Tests** | [`test/skydive-upgrades.test.js`](test/skydive-upgrades.test.js) | Tests for `scoreApp`, `wantsNewWindow`, `matchSpeculative` (including negation blocking & reversible-only checks), and `SpeculativeRunner` deduplication/disabled toggle. |

---

## Quick Setup (Windows)

### Prerequisites
- **Node.js** 22.13+ (24+ recommended) and **npm**
- **Git**
- A **Gemini API key** in the `GEMINI_API_KEY` environment variable (recommended for **Gemini 4 Live**), **or** `OPENROUTER_API_KEY` / `OPENAI_API_KEY` / ChatGPT sign-in / local AI (Ollama).

### Install
```powershell
git clone https://github.com/rudrakshagarwal4200-ai/opensky-skydive.git
cd opensky-skydive
node scripts/check-lockfile.js
npm ci --ignore-scripts
node node_modules/electron/install.js
node -e "require('./scripts/windows-helper').build(); console.log('windows-helper OK')"
```

> **Note:** `npm ci --ignore-scripts` skips Electron's `postinstall` script, so always run `node node_modules/electron/install.js` explicitly.

### Configure (`%APPDATA%\Opensky\preferences.json`)
> **Critical Windows Gotcha:** Write `preferences.json` as **UTF-8 WITHOUT BOM**. PowerShell 5.1's `Set-Content -Encoding UTF8` adds a BOM that breaks Node's `JSON.parse()` (causing Opensky to log `Could not read preferences. Using defaults.`). Use Node.js (`fs.writeFileSync`) or `[System.Text.UTF8Encoding]::new($false)`.

Example minimal config for **Gemini 4 Live** with **`Alt + V`** shortcut:
```json
{
  "provider": "gemini",
  "models": {
    "gemini": "gemini-4-live"
  },
  "shortcut": "Alt+V",
  "reviewMode": "matters",
  "autoListen": false,
  "speculativeActions": true,
  "language": "en",
  "onboarded": true
}
```
- **Never commit `preferences.json` or any API keys.** `GEMINI_API_KEY` is read automatically from the process environment at launch.
- Do **not** bind `shortcut` to `Control+V` (hijacks global Paste). Use `Alt+V`, `Alt+Space`, `Control+Space`, etc.

### Run
```powershell
.\launch-opensky.ps1
```
Or directly:
```powershell
.\node_modules\electron\dist\electron.exe .
```
- Press **`Alt + V`** (or your configured shortcut) to toggle the floating bar.
- Press **`Esc`** (or **Stop**) anytime to immediately cancel active work.
- Trigger wake-up of an already running instance: run `electron.exe .` (or `electron.exe . --settings` to open Settings directly).

### Desktop Shortcut Note (Emoji Paths)
If the repo folder path contains an emoji or non-ASCII characters (e.g. `E:\VIBECODING 🫡\opensky`), Windows `WScript.Shell` COM shortcuts reject it. Place an ASCII-safe `launch.vbs` + `launch.ps1` wrapper in `%LOCALAPPDATA%\Opensky\` and point `Desktop\Opensky.lnk` to `wscript.exe`.

---

## Verification & Tests

Run syntax checks + fork & affected upstream unit tests:
```powershell
node --check app/windows-app-index.js
node --check app/speculative.js
node --check app/gemini-wire.js
node --check app/gemini.js
node --check app/main.js
node --check app/bar.js
node --check app/overlay.js
node --check app/pointer.js
node --check app/controls/platform.js

node --test test/skydive-upgrades.test.js test/pointer.test.js test/windows-controls.test.js test/gemini.test.js
```

Benchmark the Windows UIA control helper (`opensky-controls.exe`):
```powershell
node -e "const { createKeys } = require('./app/controls/windows'); (async () => { const k = createKeys(); let t=performance.now(); await k.warm(); console.log('warm:', (performance.now()-t).toFixed(1),'ms'); t=performance.now(); await k.snapshot(); console.log('snapshot:', (performance.now()-t).toFixed(1),'ms'); k.dispose(); })()"
```

---

## Troubleshooting & Known Constraints

- **AgentRouter (`https://agentrouter.org/v1`):** Returns `HTTP 401 unauthorized client detected` to direct requests from non-allowlisted clients. Do **not** spoof client headers to bypass allowlists; use a natively supported provider (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, ChatGPT, or a local model).
- **Cloud latency floor:** Gemini 4 Live inference + network RTT is inherently ~`0.8–1.3 s`. Only local commands (UIA warm pipe `~1 ms` IPC, speculative app focus/launch, scrolling, zoom, tabs) run at near-instant local speed.
- **`shareControls` with Gemini Live:** Intentionally kept `false` on `gemini` (see [`app/providers.js`](app/providers.js) — sharing raw button names can worsen Gemini Live click targeting).
- **Always respect [`AGENTS.md`](AGENTS.md) and [`SECURITY.md`](SECURITY.md):** Never log/commit secrets, never bypass consent/approval gates for destructive actions, and never run unreviewed changes with shell injection.

---

## Keeping Synced With Upstream
```powershell
git fetch upstream
git log HEAD..upstream/main --oneline
```
Upstream remote is `https://github.com/saadkamal/opensky.git`.

// Dynamic Windows app indexer & fuzzy launcher.
// Scans Start Menu shortcuts, Desktop shortcuts, and Microsoft Store (UWP) apps
// so Opensky knows what apps exist on this PC without squinting at screenshots.
const { execFile, spawn } = require("node:child_process");
const { readdirSync, statSync } = require("node:fs");
const { win32: path } = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

const SKIP_SHORTCUT =
  /\b(uninstall|unins\d+|remove|readme|manual|help|license|release notes|documentation|website|repair|troubleshoot|command prompt\s*\(x86\)|developer command|python\s+\d+\.\d+\s+(manuals|module docs))\b/i;

const ALIASES = Object.freeze({
  chrome: ["google chrome"],
  browser: ["opera gx", "google chrome", "microsoft edge", "firefox", "brave"],
  opera: ["opera gx", "opera gx browser", "opera"],
  operagx: ["opera gx", "opera gx browser"],
  edge: ["microsoft edge"],
  vscode: ["visual studio code", "code"],
  "vs code": ["visual studio code", "code"],
  code: ["visual studio code"],
  files: ["file explorer", "explorer"],
  explorer: ["file explorer"],
  calc: ["calculator"],
  calculator: ["calculator"],
  term: ["windows terminal", "terminal", "powershell"],
  terminal: ["windows terminal", "terminal", "powershell"],
  wt: ["windows terminal"],
  cmd: ["command prompt"],
  settings: ["settings"],
  snip: ["snipping tool"],
  screenshot: ["snipping tool"],
  notepad: ["notepad"],
  paint: ["paint"],
  taskmgr: ["task manager"],
  "task manager": ["task manager"],
  word: ["word", "microsoft word"],
  excel: ["excel", "microsoft excel"],
  ppt: ["powerpoint", "microsoft powerpoint"],
  powerpoint: ["powerpoint", "microsoft powerpoint"],
  discord: ["discord"],
  spotify: ["spotify"],
  whatsapp: ["whatsapp"],
  telegram: ["telegram", "telegram desktop"],
  steam: ["steam"],
  slack: ["slack"],
  notion: ["notion"],
  cursor: ["cursor"],
  antigravity: ["antigravity", "antigravity ide"],
  blender: ["blender"],
  figma: ["figma"],
  obs: ["obs studio"],
  vlc: ["vlc media player", "vlc"],
  zoom: ["zoom", "zoom workplace"],
});

function normalize(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\.lnk$/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function walkShortcuts(dir, out, depth = 0) {
  if (!dir || depth > 4) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkShortcuts(full, out, depth + 1);
      continue;
    }
    if (!entry.isFile() || !/\.lnk$/i.test(entry.name)) continue;
    const rawName = entry.name.replace(/\.lnk$/i, "").trim();
    if (!rawName || SKIP_SHORTCUT.test(rawName)) continue;
    const norm = normalize(rawName);
    if (!norm) continue;
    out.push({
      name: rawName,
      norm,
      kind: "lnk",
      target: full,
    });
  }
}

async function scanStartApps() {
  if (process.platform !== "win32") return [];
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress",
      ],
      { timeout: 8000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
    );
    const trimmed = String(stdout || "").trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const items = [];
    for (const row of list) {
      const name = String(row?.Name || "").trim();
      const appId = String(row?.AppID || "").trim();
      if (!name || !appId || SKIP_SHORTCUT.test(name)) continue;
      const norm = normalize(name);
      if (!norm) continue;
      items.push({
        name,
        norm,
        kind: "appid",
        target: appId,
      });
    }
    return items;
  } catch {
    return [];
  }
}

function dedupeApps(items) {
  const byNorm = new Map();
  for (const item of items) {
    const prev = byNorm.get(item.norm);
    // Prefer direct .lnk shortcuts over generic AppIDs when both exist.
    if (!prev || (prev.kind === "appid" && item.kind === "lnk")) {
      byNorm.set(item.norm, item);
    }
  }
  return [...byNorm.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function scoreApp(queryNorm, app) {
  if (!queryNorm || !app?.norm) return 0;
  if (app.norm === queryNorm) return 100;
  const aliasTargets = ALIASES[queryNorm];
  if (aliasTargets) {
    const idx = aliasTargets.indexOf(app.norm);
    if (idx !== -1) return 96 - Math.min(idx, 5);
    if (aliasTargets.some((t) => app.norm.startsWith(t + " "))) return 90;
  }
  if (app.norm.startsWith(queryNorm + " ")) return 88;
  if (app.norm.startsWith(queryNorm)) return 82;
  const qTokens = queryNorm.split(" ").filter(Boolean);
  const aTokens = app.norm.split(" ").filter(Boolean);
  if (qTokens.length && qTokens.every((t) => aTokens.includes(t))) return 78;
  if (queryNorm.length >= 3 && app.norm.includes(queryNorm)) return 64;
  return 0;
}

class WindowsAppIndex {
  constructor({ env = process.env, ttlMs = 5 * 60_000 } = {}) {
    this.env = env;
    this.ttlMs = ttlMs;
    this.apps = [];
    this.updatedAt = 0;
    this.scanning = null;
  }
  scanSync() {
    if (process.platform !== "win32") return [];
    const items = [];
    const dirs = [
      this.env.APPDATA &&
        path.join(this.env.APPDATA, "Microsoft/Windows/Start Menu/Programs"),
      this.env.ProgramData &&
        path.join(this.env.ProgramData, "Microsoft/Windows/Start Menu/Programs"),
      this.env.USERPROFILE && path.join(this.env.USERPROFILE, "Desktop"),
      this.env.PUBLIC && path.join(this.env.PUBLIC, "Desktop"),
    ].filter(Boolean);
    for (const dir of dirs) walkShortcuts(dir, items);
    this.apps = dedupeApps(items);
    this.updatedAt = Date.now();
    return this.apps;
  }
  async refresh({ force = false } = {}) {
    if (process.platform !== "win32") return [];
    if (!force && this.apps.length && Date.now() - this.updatedAt < this.ttlMs)
      return this.apps;
    if (this.scanning) return this.scanning;
    this.scanning = (async () => {
      const shortcuts = [];
      const dirs = [
        this.env.APPDATA &&
          path.join(this.env.APPDATA, "Microsoft/Windows/Start Menu/Programs"),
        this.env.ProgramData &&
          path.join(
            this.env.ProgramData,
            "Microsoft/Windows/Start Menu/Programs",
          ),
        this.env.USERPROFILE && path.join(this.env.USERPROFILE, "Desktop"),
        this.env.PUBLIC && path.join(this.env.PUBLIC, "Desktop"),
      ].filter(Boolean);
      for (const dir of dirs) walkShortcuts(dir, shortcuts);
      const startApps = await scanStartApps();
      this.apps = dedupeApps([...shortcuts, ...startApps]);
      this.updatedAt = Date.now();
      return this.apps;
    })().finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }
  findApp(query, { minScore = 75 } = {}) {
    if (!this.apps.length && process.platform === "win32") this.scanSync();
    const q = normalize(query);
    if (!q || q.length < 2) return null;
    let best = null;
    let bestScore = 0;
    for (const app of this.apps) {
      const score = scoreApp(q, app);
      if (score > bestScore) {
        bestScore = score;
        best = app;
      }
    }
    return best && bestScore >= minScore ? { ...best, score: bestScore } : null;
  }
  catalogSummary(limit = 50) {
    if (!this.apps.length && process.platform === "win32") this.scanSync();
    if (!this.apps.length) return "";
    // Prioritize popular/common apps first, then alphabetical up to `limit`.
    const preferred = [
      "google chrome",
      "opera gx",
      "microsoft edge",
      "firefox",
      "visual studio code",
      "antigravity",
      "cursor",
      "discord",
      "spotify",
      "whatsapp",
      "telegram",
      "steam",
      "file explorer",
      "windows terminal",
      "powershell",
      "notepad",
      "calculator",
      "settings",
      "snipping tool",
      "task manager",
      "paint",
      "word",
      "excel",
      "powerpoint",
      "blender",
      "figma",
      "obs studio",
      "vlc media player",
    ];
    const picked = [];
    const seen = new Set();
    for (const pref of preferred) {
      const match = this.apps.find((a) => a.norm === pref || a.norm.startsWith(pref + " "));
      if (match && !seen.has(match.norm)) {
        seen.add(match.norm);
        picked.push(match.name);
      }
    }
    for (const app of this.apps) {
      if (picked.length >= limit) break;
      if (!seen.has(app.norm)) {
        seen.add(app.norm);
        picked.push(app.name);
      }
    }
    return picked.join(", ");
  }
}

async function launchIndexedApp(entry, { openPath, run = spawn, env = process.env } = {}) {
  if (!entry?.target) throw Error("No app target to launch.");
  if (entry.kind === "lnk") {
    try {
      if (!statSync(entry.target).isFile()) throw Error("Shortcut missing.");
    } catch {
      throw Error(`Could not find ${entry.name}.`);
    }
    if (openPath) {
      const err = await openPath(entry.target);
      if (err) throw Error(`Could not open ${entry.name}.`);
      return entry.name;
    }
  }
  const systemRoot = env.SystemRoot || "C:\\Windows";
  const explorer = path.join(systemRoot, "explorer.exe");
  const child =
    entry.kind === "appid"
      ? run(explorer, ["shell:AppsFolder\\" + entry.target], {
          detached: true,
          stdio: "ignore",
          shell: false,
        })
      : run(entry.target, [], {
          detached: true,
          stdio: "ignore",
          shell: false,
        });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref?.();
      resolve();
    });
  });
  return entry.name;
}

const NEW_WINDOW_WORDS = /\b(?:new\s+(?:\w+\s+)?(?:window|instance|tab)|another|second|fresh)\b/i;

function wantsNewWindow(text) {
  return NEW_WINDOW_WORDS.test(String(text || ""));
}

const PROCESS_HINTS = Object.freeze({
  "google chrome": ["chrome"],
  chrome: ["chrome"],
  "microsoft edge": ["msedge"],
  edge: ["msedge"],
  firefox: ["firefox"],
  "opera gx": ["opera"],
  "opera gx browser": ["opera"],
  opera: ["opera"],
  brave: ["brave"],
  "visual studio code": ["code"],
  vscode: ["code"],
  "vs code": ["code"],
  code: ["code"],
  antigravity: ["antigravity"],
  "antigravity ide": ["antigravity"],
  cursor: ["cursor"],
  discord: ["discord"],
  spotify: ["spotify"],
  whatsapp: ["whatsapp"],
  telegram: ["telegram"],
  "telegram desktop": ["telegram"],
  steam: ["steam"],
  slack: ["slack"],
  notion: ["notion"],
  "file explorer": ["explorer"],
  explorer: ["explorer"],
  "windows terminal": ["windowsterminal", "wt"],
  terminal: ["windowsterminal", "wt", "powershell"],
  notepad: ["notepad"],
  calculator: ["calculatorapp", "calc"],
  paint: ["mspaint"],
  "obs studio": ["obs64"],
  vlc: ["vlc"],
  "vlc media player": ["vlc"],
  zoom: ["zoom"],
});

// Finds an already-running visible window matching an app name/alias and brings
// it to the front instead of spawning a duplicate instance.
async function focusRunningApp(query) {
  if (process.platform !== "win32") return false;
  const q = normalize(query);
  if (!q) return false;
  const hints = [
    ...(PROCESS_HINTS[q] || []),
    ...(ALIASES[q] || []).flatMap((a) => PROCESS_HINTS[a] || []),
    q.replace(/\s+/g, ""),
  ];
  const uniqueHints = [...new Set(hints.filter(Boolean))];
  const safeHints = uniqueHints.map((h) => h.replace(/[^a-z0-9_-]/gi, "")).filter(Boolean);
  if (!safeHints.length) return false;
  const titleHint = q.replace(/[^a-z0-9 ]/gi, "").trim();
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinFocus {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
$names = @(${safeHints.map((h) => `'${h}'`).join(",")})
$title = '${titleHint}'
$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle }
$hit = $procs | Where-Object { $names -contains $_.ProcessName.ToLower() } | Select-Object -First 1
if (-not $hit -and $title.Length -ge 3) {
  $hit = $procs | Where-Object { $_.MainWindowTitle -like "*$title*" } | Select-Object -First 1
}
if ($hit) {
  $h = $hit.MainWindowHandle
  if ([WinFocus]::IsIconic($h)) { [WinFocus]::ShowWindowAsync($h, 9) | Out-Null }
  [WinFocus]::SetForegroundWindow($h) | Out-Null
  "FOCUSED:" + $hit.ProcessName
}
`;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { timeout: 2500, windowsHide: true },
    );
    return String(stdout || "").includes("FOCUSED:");
  } catch {
    return false;
  }
}

module.exports = {
  WindowsAppIndex,
  launchIndexedApp,
  focusRunningApp,
  wantsNewWindow,
  normalize,
  scoreApp,
  ALIASES,
};

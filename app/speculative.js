// Skydive-style speculative streaming action matcher.
// Fires ONLY high-confidence, reversible, non-destructive intents as soon as
// they appear in a live partial transcript — before the user finishes speaking.
// Never speculatively deletes, sends, buys, closes, types text, or clicks coordinates.

const { wantsNewWindow } = require("./windows-app-index");

const NEGATION = /\b(don'?t|do not|never|not|stop|cancel|wait|hold on|actually no|scratch that|undo)\b/i;

const OPEN_VERB = /\b(?:open|launch|start|switch to|bring up|pull up)\s+([a-z0-9][a-z0-9 .+-]{1,36}?)(?:\s+(?:and|then|please|for me|right now|now|to|on|in)\b|[,.!?]|$)/i;

const TRAILING_NOISE = /\b(?:the|my|app|application|program|window|browser|please)\b/gi;

const SIMPLE_INTENTS = [
  { key: "scroll:down", pattern: /\b(?:scroll|move)\s+(?:down|lower)\b/i, action: { type: "scroll", direction: "down" } },
  { key: "scroll:up", pattern: /\b(?:scroll|move)\s+(?:up|higher)\b/i, action: { type: "scroll", direction: "up" } },
  { key: "numbers:show", pattern: /\bshow\s+numbers\b/i, action: { type: "numbers", show: true } },
  { key: "numbers:hide", pattern: /\bhide\s+numbers\b/i, action: { type: "numbers", show: false } },
  { key: "tab:next", pattern: /\bnext\s+tab\b/i, action: { type: "tab", direction: "next" } },
  { key: "tab:prev", pattern: /\b(?:previous|prev|last)\s+tab\b/i, action: { type: "tab", direction: "prev" } },
  { key: "zoom:in", pattern: /\bzoom\s+in\b/i, action: { type: "zoom", direction: "in" } },
  { key: "zoom:out", pattern: /\bzoom\s+out\b/i, action: { type: "zoom", direction: "out" } },
];

function cleanAppQuery(raw) {
  return String(raw || "")
    .replace(TRAILING_NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Parse the newest high-confidence reversible intent from a partial transcript.
// Returns `{ key, action }` or `null`.
function matchSpeculative(transcript, findApp) {
  const text = String(transcript || "").trim();
  if (!text || text.length < 6) return null;
  if (NEGATION.test(text)) return null;

  // 1. Check simple reversible desktop/navigation intents first.
  for (const intent of SIMPLE_INTENTS) {
    if (intent.pattern.test(text)) {
      return { key: intent.key, action: intent.action };
    }
  }

  // 2. Check high-confidence `open <app>` against the local Windows app index.
  if (typeof findApp === "function") {
    const match = OPEN_VERB.exec(text);
    if (match) {
      const candidate = cleanAppQuery(match[1]);
      if (candidate.length >= 2) {
        const app = findApp(candidate, { minScore: 80 });
        if (app) {
          const newWindow = wantsNewWindow(text);
          return {
            key: `open:${app.norm}${newWindow ? ":new" : ""}`,
            action: { type: "open", query: candidate, app, newWindow },
          };
        }
      }
    }
  }

  return null;
}

class SpeculativeRunner {
  constructor({ findApp, execute, cooldownMs = 1500, enabled = true } = {}) {
    this.findApp = findApp;
    this.execute = execute;
    this.cooldownMs = cooldownMs;
    this.enabled = enabled;
    this.firedKeys = new Map();
    this.lastTurnId = null;
  }
  reset(turnId = null) {
    if (turnId !== this.lastTurnId) {
      this.firedKeys.clear();
      this.lastTurnId = turnId;
    }
  }
  consider(transcript, turnId = "default") {
    if (!this.enabled || typeof this.execute !== "function") return null;
    this.reset(turnId);
    const hit = matchSpeculative(transcript, this.findApp);
    if (!hit) return null;
    const now = Date.now();
    const prev = this.firedKeys.get(hit.key) || 0;
    if (now - prev < this.cooldownMs) return null;
    this.firedKeys.set(hit.key, now);
    // Fire without blocking the voice stream; caller handles UI feedback safely.
    Promise.resolve()
      .then(() => this.execute(hit))
      .catch(() => {});
    return hit;
  }
}

module.exports = {
  matchSpeculative,
  SpeculativeRunner,
  cleanAppQuery,
};

const test = require("node:test");
const assert = require("node:assert/strict");
const { scoreApp, normalize, wantsNewWindow } = require("../app/windows-app-index");
const { matchSpeculative, SpeculativeRunner } = require("../app/speculative");

test("scoreApp matches exact names, aliases, prefixes and tokens", () => {
  const code = { name: "Visual Studio Code", norm: normalize("Visual Studio Code") };
  const opera = { name: "Opera GX Browser", norm: normalize("Opera GX Browser") };
  const spotify = { name: "Spotify", norm: normalize("Spotify") };

  assert.equal(scoreApp("spotify", spotify), 100);
  assert.ok(scoreApp("vscode", code) >= 90);
  assert.ok(scoreApp("vs code", code) >= 90);
  assert.ok(scoreApp("opera", opera) >= 88);
  assert.equal(scoreApp("blender", spotify), 0);
});

test("matchSpeculative fires only high-confidence reversible intents", () => {
  const fakeFind = (q, { minScore = 75 } = {}) => {
    if (q === "chrome") return { name: "Google Chrome", norm: "google chrome", score: 96 };
    if (q === "spotify") return { name: "Spotify", norm: "spotify", score: 100 };
    return minScore <= 60 ? { name: "Weird App", norm: "weird app", score: 60 } : null;
  };

  assert.equal(matchSpeculative("open chrome and search", fakeFind)?.key, "open:google chrome");
  assert.equal(matchSpeculative("open chrome and search", fakeFind)?.action?.newWindow, false);
  assert.equal(wantsNewWindow("open chrome"), false);
  assert.equal(wantsNewWindow("open a new chrome window"), true);
  assert.equal(wantsNewWindow("open another chrome instance"), true);
  assert.equal(matchSpeculative("launch spotify", fakeFind)?.key, "open:spotify");
  assert.equal(matchSpeculative("scroll down a little", fakeFind)?.key, "scroll:down");
  assert.equal(matchSpeculative("show numbers", fakeFind)?.key, "numbers:show");
  assert.equal(matchSpeculative("next tab", fakeFind)?.key, "tab:next");

  // Negations and destructive intents must NEVER fire speculatively.
  assert.equal(matchSpeculative("don't open chrome", fakeFind), null);
  assert.equal(matchSpeculative("wait no cancel open spotify", fakeFind), null);
  assert.equal(matchSpeculative("delete all files", fakeFind), null);
  assert.equal(matchSpeculative("send email to bob", fakeFind), null);
});

test("SpeculativeRunner deduplicates within a turn and respects disabled flag", async () => {
  const calls = [];
  const runner = new SpeculativeRunner({
    findApp: (q) => (q === "spotify" ? { name: "Spotify", norm: "spotify", score: 100 } : null),
    execute: (hit) => calls.push(hit.key),
    cooldownMs: 2000,
  });

  runner.consider("open spot", "t1");
  runner.consider("open spotify", "t1");
  runner.consider("open spotify please", "t1");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls, ["open:spotify"]);

  const disabled = new SpeculativeRunner({
    enabled: false,
    findApp: () => ({ name: "Spotify", norm: "spotify", score: 100 }),
    execute: () => calls.push("should-not-run"),
  });
  assert.equal(disabled.consider("open spotify", "t2"), null);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls, ["open:spotify"]);
});

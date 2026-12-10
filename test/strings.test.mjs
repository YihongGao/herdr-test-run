import { test } from "node:test";
import assert from "node:assert/strict";
import { LANGS, keysOf, resolveLang, tr } from "../mods/checklist/strings.js";

test("every language has the same keys and placeholders", () => {
  const placeholders = (lang, key) => [...tr(lang, key).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const lang of LANGS) {
    assert.deepEqual(keysOf(lang).sort(), keysOf("en").sort(), lang);
    for (const key of keysOf("en")) assert.deepEqual(placeholders(lang, key), placeholders("en", key), `${lang}.${key}`);
  }
});

test("tr fills placeholders and falls back to English", () => {
  assert.equal(tr("zh-TW", "tested", { done: 3, total: 4 }), "已測 3/4");
  assert.equal(tr("en", "sent", { agent: "t3m" }), "Sent to t3m");
  assert.equal(tr("fr", "pass"), "Pass");
});

test("resolveLang takes the first supported choice", () => {
  assert.equal(resolveLang(undefined, "zh-TW"), "zh-TW");
  assert.equal(resolveLang("en", "zh-TW"), "en");
  assert.equal(resolveLang("fr", null), "en");
});

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

test("editing fields leaves preview and PUBG requests untouched until save", async () => {
  const elements = new Map();
  function element(name) {
    if (!elements.has(name)) elements.set(name, {
      value: "", textContent: "", hidden: false, disabled: false, src: "", firstChild: { textContent: "" },
      handlers: {}, addEventListener(type, handler) { this.handlers[type] = handler; },
      querySelector() { return { disabled: false }; },
    });
    return elements.get(name);
  }
  const form = element("form");
  form.elements = Object.fromEntries(["platform", "player", "statType", "perspective", "team", "period"].map(name => [name, element(name)]));
  Object.assign(form.elements.platform, { value: "steam" });
  Object.assign(form.elements.player, { value: "TestPlayer" });
  Object.assign(form.elements.statType, { value: "normal" });
  Object.assign(form.elements.perspective, { value: "fpp" });
  Object.assign(form.elements.team, { value: "squad" });
  Object.assign(form.elements.period, { value: "current" });
  let requests = 0;
  const context = {
    document: { getElementById: element },
    location: { hash: "", origin: "https://stats.example" },
    history: { replaceState() {} },
    URLSearchParams,
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async url => {
      requests++;
      assert.equal(url, "/api/widgets");
      return { ok: true, json: async () => ({ id: "a".repeat(32), editSecret: "b".repeat(64) }) };
    },
  };
  vm.runInNewContext(readFileSync(new URL("../site/app.js", import.meta.url), "utf8"), context);
  form.handlers.change();
  assert.equal(requests, 0);
  assert.equal(element("preview").src, "");
  await form.handlers.submit({ preventDefault() {} });
  assert.equal(requests, 1);
  assert.equal(element("preview").src, `/widget/${"a".repeat(32)}`);
  form.elements.player.value = "Different";
  form.handlers.change();
  assert.equal(requests, 1);
  assert.equal(element("preview").src, `/widget/${"a".repeat(32)}`);
});

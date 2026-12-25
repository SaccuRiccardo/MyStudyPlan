import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// Run the actual extension listeners with local browser API stand-ins.
function listener(script, globals) {
  let receive;
  const browser = { runtime: { onMessage: { addListener(fn) { receive = fn; } } }, ...globals.browser };
  const path = new URL(`../../../GeminiCompanion/${script}.js`, import.meta.url);
  runInNewContext(readFileSync(path, "utf8"), { URL, ...globals, browser });
  return receive;
}

test("only the top-level local reader can request a draft in the extension's own window", async () => {
  const tab = { id: 8, windowId: 2, url: "https://gemini.google.com/app" };
  const sent = [], opened = [];
  const receive = listener("background", { browser: {
    windows: {
      async create(options) { opened.push(options.url); return { tabs: [tab] }; },
      async update() {},
    },
    tabs: {
      async get(id) { assert.equal(id, tab.id); return tab; },
      async update() {},
      async sendMessage(id, message) {
        assert.equal(id, tab.id);
        if (message.type === "orbit-ready") return true;
        sent.push(message.text);
        return "filled";
      },
    },
  } });
  const sender = { url: "http://127.0.0.1:5173/", frameId: 0, tab: { id: 1 } };
  const draft = { type: "orbit-draft", provider: "Gemini", text: "Question", popup: true };
  for (const invalid of [{ frameId: 3 }, { url: "http://localhost:8766" }, { url: "https://gemini.google.com" }])
    assert.equal(receive(draft, { ...sender, ...invalid }), undefined);
  assert.equal(await receive(draft, sender), "filled");
  assert.equal(await receive({ ...draft, text: "Follow-up" }, sender), "filled");
  assert.deepEqual(opened, [tab.url]);
  assert.deepEqual(sent, ["Question", "Follow-up"]);
});

test("Gemini insertion preserves previous drafts and reports an unavailable or unresponsive editor", async () => {
  const field = { value: "my draft", getClientRects: () => [1], focus() {}, querySelector: () => null };
  let visible = true, acceptsText = false;
  const receive = listener("gemini", { location: { hostname: "gemini.google.com" }, document: {
    querySelectorAll: () => visible ? [field] : [],
    execCommand(command, _, text) {
      assert.equal(command, "insertText");
      if (acceptsText) field.value = text;
    },
  } });
  const message = { type: "orbit-fill", provider: "Gemini", text: "x < y\nExplain." };
  assert.equal(await receive(message), "occupied");
  assert.equal(field.value, "my draft");
  field.value = "";
  assert.equal(await receive(message), "check");
  acceptsText = true;
  assert.equal(await receive(message), "filled");
  assert.equal(field.value, message.text);
  visible = false;
  assert.equal(await receive(message), "unavailable");
});

test("ChatGPT targets its own composer and ignores Gemini requests", async () => {
  class Textarea {
    get value() { return this.text || ""; }
    set value(value) { this.text = value; }
    tagName = "TEXTAREA";
    getClientRects() { return [1]; }
    querySelector() { return null; }
    focus() {}
    dispatchEvent(event) { assert.equal(event.type, "input"); }
  }
  const field = new Textarea();
  const receive = listener("gemini", { location: { hostname: "chatgpt.com" }, Event, setTimeout,
    HTMLTextAreaElement: Textarea, document: {
      querySelectorAll(selector) { assert.match(selector, /textarea\[name="prompt-textarea"\]/); return [field]; },
    },
  });
  assert.equal(await receive({ type: "orbit-ready", provider: "Gemini" }), false);
  assert.equal(await receive({ type: "orbit-fill", provider: "ChatGPT", text: "My question" }), "filled");
  assert.equal(field.value, "My question");
});

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const source = manifest.config.jsPath.map(file => fs.readFileSync(path.join(root, file), "utf8")).join("\n\n");

class Element {
  constructor(tag, attrs = {}) {
    this.tag = tag;
    this.attrs = attrs;
    this.children = [];
    this.events = {};
    this.value = "";
    this.textContent = "";
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }
  remove() {
    if (this.parentElement) {
      const parent = this.parentElement;
      parent.children = parent.children.filter(node => node !== this);
      this.parentElement = undefined;
    }
  }
  replaceChildren(...nodes) { for (const child of [...this.children]) child.remove(); this.append(...nodes); }
  get options() { return this.children; }
  get isConnected() { return this.tag === "document" || !!this.parentElement?.isConnected; }
  addEventListener(name, handler) { this.events[name] = handler; }
  matches(selector) {
    if (selector.startsWith(".")) return this.className === selector.slice(1);
    if (!selector.startsWith("[")) return this.tag === selector;
    return [...selector.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)]
      .every(([, key, value]) => key in this.attrs && (value === undefined || this.attrs[key] === value));
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}
const document = new Element("document");
document.createElement = tag => new Element(tag);
const requests = [], retries = [];
const metadata = {
  autoTranslate: true, translationProvider: "ai", translationConnectionId: "base",
  mallangTranslationModelSwitchRules: [{ connectionId: "B", markers: ["old"] }],
};
let chatId = "chat-a", api;
const box = {
  document, URL, Request, Headers, Response,
  localStorage: { getItem() { return chatId; } },
  window: {
    location: { href: "http://localhost/" },
    async fetch(url, init = {}) {
      requests.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined });
      const value = url === "/api/connections"
        ? [{ id: "base", name: "Base" }, { id: "A", name: "A" }, { id: "B", name: "B" }]
        : { id: chatId, mode: chatId === "chat-b" ? "conversation" : "roleplay",
            characterIds: ["character"], metadata };
      return { ok: true, async json() { return value; } };
    },
  },
  marinara: {
    extension: { id: "test" }, estimateTextTokens: text => text.length,
    storage: {}, onCleanup() {}, setTimeout() {}, log: { warn(...args) { throw Error(args.join(" ")); } },
  },
  async mockRetry(...args) {
    retries.push(args);
    const [id, messageId, swipeIndex, text] = args;
    api.onPartialRows(id, [{
      id: messageId, role: "assistant", content: text, activeSwipeIndex: swipeIndex,
      extra: { translation: "저장된 번역", translationSource: text },
    }], "retry");
    return { complete: true };
  },
};
const marker = '  const style = document.createElement("style");';
const expose = [
  "globalThis.api = { loadSplitSettings, syncSplitSettings, collectSplitSettings, saveSplitSettings, renderSplitRuleRows,",
  "onSplitPreview, renderSplitPreview, onPartialRows, resetPartialChat, clearSplitPreview, clearPartialNodes,",
  "setChat(id) { activeChatId = id; resetPartialChat(id); },",
  "dispose() { splitPreviewDisposed = true; splitPreviews.clear(); partialRows.clear(); clearSplitPreview(); clearPartialNodes(); },",
  "}; return;",
].join("\n");
vm.runInNewContext(source.replace("automaticTranslation.retryPartial(", "mockRetry(").replace(marker, expose + "\n" + marker), box);
api = box.api;
const tick = () => new Promise(resolve => setImmediate(resolve));

function form() {
  const form = new Element("form");
  for (const name of ["settings", "options", "switch-options", "remainder", "rules", "add"])
    form.append(new Element(name === "add" ? "select" : "div", { ["data-tpg-split-" + name]: "" }));
  const fields = Object.fromEntries(["splitEnabled", "splitStart", "splitTarget", "splitModelSwitch"]
    .map(name => [name, new Element("input")]));
  form.elements = { namedItem: name => fields[name] };
  return { form, fields };
}
const { form: settings, fields } = form();
api.loadSplitSettings(settings);
await tick();
assert.equal(fields.splitEnabled.checked, false);
assert.equal(fields.splitStart.value, "1500");
assert.equal(fields.splitTarget.value, "1000");
assert.equal(settings.querySelector("[data-tpg-split-options]").hidden, true);
assert.equal(api.collectSplitSettings(settings), null);
assert.equal(requests.filter(r => r.url === "/api/connections").length, 0);
fields.splitEnabled.checked = true;
fields.splitModelSwitch.checked = true;
settings._splitState.dirty = true;
api.syncSplitSettings(settings);
await tick();
assert.equal(requests.filter(r => r.url === "/api/connections").length, 1);
assert.equal(settings.querySelector("[data-tpg-split-switch-options]").hidden, false);
assert(settings.querySelector("[data-tpg-split-remainder]").textContent.includes("500"));
fields.splitTarget.value = "1500";
assert.throws(() => api.collectSplitSettings(settings), /양의 정수/);
fields.splitTarget.value = "900";
const markers = settings.querySelector("[data-tpg-split-rules]").querySelector("textarea");
markers.value = "🌙\n🌙\nnew";
markers.events.input();
const change = api.collectSplitSettings(settings);
assert.deepEqual(JSON.parse(JSON.stringify(change.patch)), {
  mallangTranslationSplitEnabled: true,
  mallangTranslationSplitTarget: 900,
  mallangTranslationModelSwitchEnabled: true,
  mallangTranslationModelSwitchRules: [{ connectionId: "B", markers: ["🌙", "new"] }],
});
await api.saveSplitSettings(change);
assert.equal(requests.at(-1).url, "/api/chats/chat-a/metadata");
assert.deepEqual(requests.at(-1).body, JSON.parse(JSON.stringify(change.patch)));
assert.equal(api.collectSplitSettings(settings), null);
chatId = "chat-b"; api.setChat(chatId); api.loadSplitSettings(settings);
await tick();
assert.equal(settings.querySelector("[data-tpg-split-settings]").hidden, true);
assert.equal(api.collectSplitSettings(settings), null);
chatId = "chat-a"; api.setChat(chatId);

function assistant(id, busy) {
  const el = new Element("div", { "data-message-id": id, "data-message-role": "assistant", "aria-busy": String(busy) });
  document.append(el);
  return el;
}
const message = assistant("message", true);
const run = { lease: { chatId, enabled: true }, split: { preview: () => ({ completed: 1, text: "<tag>literal</tag>" }) } };
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").textContent, "<tag>literal</tag>");
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 1);
const another = assistant("another", true);
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
another.remove();
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 1);
run.splitPreviewHidden = true;
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);

message.setAttribute("aria-busy", "false");
const text = "First.\n\nSecond.";
const row = { id: "message", role: "assistant", content: text, activeSwipeIndex: 2,
  extra: { mallangPartialTranslation: { source: text, chunks: [{ source: "First.\n\n", translation: "첫째." }, { source: "Second." }] } } };
api.onPartialRows("chat-a", [row], "observed"); api.renderSplitPreview();
const button = message.querySelector(".tpg-split-retry").querySelector("button");
assert.equal(button.textContent, "실패 구간 재시도");
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 1);
await button.events.click(); api.renderSplitPreview();
assert.deepEqual(retries, [["chat-a", "message", 2, text]]);
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 0);
assert.equal(message.querySelector(".tpg-split-preview").textContent, "저장된 번역");
api.onPartialRows("chat-a", [{ ...row, extra: { translation: "저장된 번역", translationSource: text } }], "observed");
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
api.onPartialRows("chat-a", [{ ...row, content: "edited" }], "observed"); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 0);
api.onPartialRows("chat-a", [row], "observed"); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 1);
chatId = "chat-b"; api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 0);
api.dispose();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
console.log("Split settings, marker editor, scoped metadata writes, preview, retry and chat-switch cleanup passed.");

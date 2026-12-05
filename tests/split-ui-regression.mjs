import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const source = manifest.config.jsPath.map(file => fs.readFileSync(path.join(root, file), "utf8")).join("\n\n");


// Layout contract only: the mock DOM below does not perform browser layout.
// Prevent intrinsic widths from propagating through nested grid tracks.
const css = source.slice(source.indexOf("  style.textContent = ")).split("\n  "+String.fromCharCode(96)+";")[0];
function declarations(selector) {
  const result = {};
  for (const line of css.split("\n")) {
    const open = line.indexOf("{");
    const close = line.lastIndexOf("}");
    // The panel selector contains a JavaScript template interpolation.
    const adjusted = line.includes("PANEL_ATTRIBUTE") ? line.indexOf(" {") + 1 : open;
    if (adjusted < 0 || close <= adjusted) continue;
    if (!line.slice(0, adjusted).trim().split(",").map(s => s.trim()).includes(selector)) continue;
    for (const declaration of line.slice(adjusted + 1, close).split(";")) {
      const colon = declaration.indexOf(":");
      if (colon !== -1) result[declaration.slice(0, colon).trim()] = declaration.slice(colon + 1).trim();
    }
  }
  return result;
}
for (const selector of ["["+"$"+"{PANEL_ATTRIBUTE}]", ".tpg-form", ".tpg-split-rule-header", "[data-tpg-split-rules]", ".tpg-split-rule-header select", ".tpg-split-rule textarea", ".tpg-field input", ".tpg-standalone-select", ".tpg-actions"]) {
  const props = declarations(selector);
  assert.equal(props["min-width"], "0", selector);
  assert.equal(props["max-width"], "100%", selector);
}
for (const selector of [".tpg-form", ".tpg-split-settings", ".tpg-split-controls", ".tpg-split-options", ".tpg-split-switch-options", ".tpg-split-rule", ".tpg-field", ".tpg-preset-editor"]) {
  assert.equal(declarations(selector)["grid-template-columns"], "minmax(0, 1fr)", selector);
}
assert.equal(declarations(".tpg-split-sizes")["grid-template-columns"], "repeat(2, minmax(0, 1fr))");
assert.equal(declarations(".tpg-split-rule-header select").flex, "1 1 0%");
assert.equal(declarations(".tpg-split-rule button").flex, "0 0 auto");
assert.equal(declarations(".tpg-split-rule textarea")["box-sizing"], "border-box");
assert.equal(declarations(".tpg-split-rule textarea").resize, "vertical");
// Keep the existing one-line preset actions and their local scroll fallback.
assert.equal(declarations(".tpg-actions")["overflow-x"], "auto");
assert.equal(declarations(".tpg-actions")["flex-wrap"], "nowrap");
assert.equal(declarations(".tpg-save")["margin-left"], "auto");
for (const selector of [".tpg-split-preview", ".tpg-split-retry"]) {
  assert.equal(declarations(selector).width, "100%");
  assert.equal(declarations(selector)["min-width"], "0");
  assert.equal(declarations(selector)["max-width"], "100%");
  assert.equal(declarations(selector)["box-sizing"], "border-box");
}
assert.equal(declarations(".tpg-split-preview").display, "block");
assert.equal(declarations('.tpg-split-preview[data-tpg-inline-preview="true"] ~ .mari-message-content').display, "none !important");
assert.equal(declarations('.tpg-split-preview[data-tpg-inline-preview="true"]').padding, "0");
assert.equal(declarations('.tpg-split-preview[data-tpg-preview-label="true"]::before').content, '"번역 미리보기"');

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
  removeAttribute(key) { delete this.attrs[key]; }
  get nextElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  insertBefore(node, before) {
    node.remove();
    const index = this.children.indexOf(before);
    assert(index >= 0);
    this.children.splice(index, 0, node);
    node.parentElement = this;
  }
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
  get options() { return this.children.flatMap(node => node.tag === "optgroup" ? node.children : [node]); }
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
let chatId = "chat-a", api, displayOnly = false;
const box = {
  document, URL, Request, Headers, Response,
  localStorage: { getItem() { return chatId; } },
  window: {
    location: { href: "http://localhost/" },
    async fetch(url, init = {}) {
      requests.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : undefined });
      const value = url === "/api/connections"
        ? [
            { id: "base", name: "Base", model: "custom/model" },
            { id: "A", name: "A", model: "google/gemini-10" },
            { id: "B", name: "B", model: "anthropic/claude-sonnet-4" },
            { id: "g2b", name: "Z", model: "gateway/gemini-2" },
            { id: "g2a", name: "A", model: "google/gemini-2" },
            { id: "openai", name: "OpenAI", model: "ft:gpt-4o" },
            { id: "unknown", name: "Gemini alias" },
          ]
        : { id: chatId, mode: chatId === "chat-b" ? "conversation" : "roleplay",
            characterIds: ["character"], metadata };
      return { ok: true, async json() { return value; } };
    },
  },
  marinara: {
    extension: { id: "test" }, estimateTextTokens: text => text.length,
    storage: {}, onCleanup() {}, setTimeout() {}, log: { warn(...args) { throw Error(args.join(" ")); } },
  },
  mockTranslationDisplayOnly(id) { return id === "chat-a" && displayOnly; },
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
vm.runInNewContext(source.replace("automaticTranslation.retryPartial(", "mockRetry(").replaceAll("automaticTranslation.translationDisplayOnly(", "mockTranslationDisplayOnly(").replace(marker, expose + "\n" + marker), box);
api = box.api;
const tick = () => new Promise(resolve => setImmediate(resolve));

function form() {
  const form = new Element("form");
  for (const name of ["settings", "controls", "options", "switch-options", "remainder", "rules", "add"])
    form.append(new Element(name === "add" ? "select" : "div", { ["data-tpg-split-" + name]: "" }));
  form.append(new Element("p", { "data-tpg-switch-help": "" }));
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
assert.equal(fields.splitModelSwitch.disabled, false);
fields.splitModelSwitch.checked = true;
settings._splitState.dirty = true;
api.syncSplitSettings(settings);
await tick();
assert.equal(requests.filter(r => r.url === "/api/connections").length, 1);
// Group only the extension's model choices; preserve exact connection IDs, rule order and the missing-ID fallback.
const addSelect = settings.querySelector("[data-tpg-split-add]");
assert.deepEqual(addSelect.children.map(node => node.label ?? node.value), ["", "Google", "OpenAI", "기타"]);
assert.deepEqual(addSelect.children[1].children.map(node => node.value), ["g2a", "g2b", "A"]);
assert.equal(addSelect.value, "");
assert(!addSelect.options.some(option => option.value === "B"));
const editSelect = settings.querySelector("[data-tpg-split-rules]").querySelector("select");
assert.deepEqual(editSelect.children.map(node => node.label), ["Google", "Anthropic", "OpenAI", "기타"]);
assert.equal(editSelect.value, "B");
assert.equal(editSelect.options.filter(option => option.value === "B").length, 1);
const savedRules = settings._splitState.rules;
const savedConnections = settings._splitState.connections;
settings._splitState.rules = [{ connectionId: "B", markers: ["old"] }, { connectionId: "g2b", markers: ["second"] }, { connectionId: "missing-id", markers: ["third"] }];
const originalRules = JSON.stringify(settings._splitState.rules);
const originalConnections = JSON.stringify(savedConnections);
api.renderSplitRuleRows(settings);
const selects = settings.querySelector("[data-tpg-split-rules]").querySelectorAll("select");
assert.deepEqual(selects.map(select => select.value), ["B", "g2b", "missing-id"]);
assert.equal(selects[2].options.at(-1).textContent, "missing-id (연결 확인 필요)");
assert(!selects[0].options.some(option => option.value === "g2b"));
assert.equal(JSON.stringify(settings._splitState.rules), originalRules);
assert.equal(JSON.stringify(settings._splitState.connections), originalConnections);
settings._splitState.connections = [];
api.renderSplitRuleRows(settings);
assert.equal(addSelect.disabled, true);
assert.deepEqual(addSelect.options.map(option => option.value), [""]);
settings._splitState.connections = savedConnections;
settings._splitState.rules = savedRules;
api.renderSplitRuleRows(settings);
assert.equal(requests.filter(r => r.url === "/api/connections").length, 1);
assert.equal(settings.querySelector("[data-tpg-split-switch-options]").hidden, false);
assert.equal(settings.querySelector("[data-tpg-split-options]").hidden, true);
assert.equal(api.collectSplitSettings(settings).patch.mallangTranslationModelSwitchEnabled, true);
assert.equal(api.collectSplitSettings(settings).patch.mallangTranslationSplitEnabled, undefined);
fields.splitEnabled.checked = true;
api.syncSplitSettings(settings);
assert.equal(settings.querySelector("[data-tpg-split-options]").hidden, false);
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
fields.splitEnabled.checked = false;
settings._splitState.dirty = true;
api.syncSplitSettings(settings);
assert.equal(settings.querySelector("[data-tpg-split-switch-options]").hidden, false);
assert.equal(fields.splitModelSwitch.checked, true);
assert.deepEqual(JSON.parse(JSON.stringify(api.collectSplitSettings(settings).patch)), { mallangTranslationSplitEnabled: false });
await api.saveSplitSettings(api.collectSplitSettings(settings));
fields.splitModelSwitch.checked = false;
settings._splitState.dirty = true;
api.syncSplitSettings(settings);
assert.equal(settings.querySelector("[data-tpg-split-switch-options]").hidden, true);
assert.deepEqual(JSON.parse(JSON.stringify(api.collectSplitSettings(settings).patch)), { mallangTranslationModelSwitchEnabled: false });
await api.saveSplitSettings(api.collectSplitSettings(settings));
chatId = "chat-b"; api.setChat(chatId); api.loadSplitSettings(settings);
await tick();
assert.equal(settings.querySelector("[data-tpg-split-settings]").hidden, false);
assert.equal(settings.querySelector("[data-tpg-split-controls]").hidden, true);
assert.equal(fields.splitModelSwitch.disabled, false);
assert.equal(api.collectSplitSettings(settings), null);
fields.splitModelSwitch.checked = true;
settings._splitState.dirty = true;
api.syncSplitSettings(settings);
assert.equal(settings.querySelector("[data-tpg-split-switch-options]").hidden, false);
assert.deepEqual(JSON.parse(JSON.stringify(api.collectSplitSettings(settings).patch)), { mallangTranslationModelSwitchEnabled: true });
chatId = "chat-a"; api.setChat(chatId);

function div(className = "") {
  const el = new Element("div");
  el.className = className;
  return el;
}
function rpBubble(row, withRail = false) {
  const body = div("mari-roleplay-message-body");
  const bubble = div("mari-rp-bubble");
  const host = div("text-column");
  const source = div("mari-message-content");
  source.textContent = "Original response";
  host.append(source);
  if (withRail) {
    const railLayout = div("avatar-layout");
    railLayout.append(div("avatar-rail"), host);
    bubble.append(railLayout);
  } else bubble.append(host);
  body.append(bubble);
  row.append(body);
  return { body, bubble, host, source };
}
function assistant(id, busy, withRail = false) {
  const el = new Element("div", { "data-message-id": id, "data-message-role": "assistant", "aria-busy": String(busy) });
  el.append(div("avatar"));
  rpBubble(el, withRail);
  document.append(el);
  return el;
}
const message = assistant("message", true);
let preview = { completed: 1, text: "<tag>literal</tag>", canonical: false };
const run = { lease: { chatId, enabled: true }, split: { preview: () => preview } };
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").textContent, "<tag>literal</tag>");
assert.equal(message.querySelector(".tpg-split-preview").parentElement, message.querySelector(".text-column"));
assert.equal(message.children.length, 2, "Do not add a flex item beside the avatar/body");
assert.equal(message.querySelector(".mari-message-content").textContent, "Original response");
const originalBody = message.querySelector(".mari-message-content");
const initialPreview = message.querySelector(".tpg-split-preview");
assert.equal(initialPreview.getAttribute("data-tpg-inline-preview"), null);
displayOnly = true;
api.renderSplitPreview();
assert.equal(initialPreview.getAttribute("data-tpg-inline-preview"), "true");
assert.equal(initialPreview.getAttribute("data-tpg-preview-label"), "true");
assert.equal(initialPreview.nextElementSibling, originalBody);
assert.equal(originalBody.textContent, "Original response");
assert.equal(originalBody.getAttribute("hidden"), null);
displayOnly = false;
api.renderSplitPreview();
assert.equal(initialPreview.getAttribute("data-tpg-inline-preview"), null);
assert.equal(initialPreview.getAttribute("data-tpg-preview-label"), null);
assert.equal(originalBody.nextElementSibling, initialPreview);
displayOnly = true;
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 1);
const another = assistant("another", true);
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
another.remove();
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 1);
// A React remount or avatar style change must move the same preview
// into the new text column, not into the horizontal avatar rail.
const oldHost = message.querySelector(".text-column");
message.querySelector(".mari-roleplay-message-body").remove();
const rail = rpBubble(message, true);
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 1);
assert.equal(message.querySelector(".tpg-split-preview").parentElement, rail.host);
assert.equal(message.querySelector(".tpg-split-preview").nextElementSibling, rail.source);
assert.equal(oldHost.querySelector(".tpg-split-preview"), null);
assert.equal(message.querySelector(".avatar-rail").children.length, 0);
const ambiguous = div("other-text-column");
ambiguous.append(div("mari-message-content"));
rail.host.parentElement.append(ambiguous);
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
ambiguous.remove();
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").parentElement, rail.host);
rail.body.remove();
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
const current = rpBubble(message);
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").parentElement, current.host);
// Official RP uses __streaming__ even after the durable ID arrives.
message.setAttribute("data-message-id", "__streaming__");
run.splitMessageId = "message";
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").parentElement, current.host);
const durable = assistant("message", false);
api.renderSplitPreview();
assert.equal(durable.querySelector(".tpg-split-preview"), null);
assert.equal(message.querySelector(".tpg-split-preview").parentElement, current.host);
const duplicateBusy = assistant("other-busy", true);
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview"), null);
duplicateBusy.remove();
durable.remove();
run.splitExpected = { id: "message" };
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
delete run.splitExpected;
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").parentElement, current.host);
message.setAttribute("data-message-id", "message");
message.setAttribute("aria-busy", "false");
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").parentElement, current.host);
run.splitPreviewHidden = true;
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
preview = { completed: 1, text: "reconciled before final read", canonical: false, reconciled: true };
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").textContent, "reconciled before final read");
assert.equal(message.querySelector(".tpg-split-preview").nextElementSibling, current.source);
preview = { completed: 0, text: "canonical original", canonical: true };
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
preview = { completed: 1, text: "validated translation", canonical: true };
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").textContent, "validated translation");
assert.equal(message.querySelector(".tpg-split-preview").nextElementSibling, current.source);
run.split = undefined;
api.onSplitPreview(run); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
const text = "First.\n\nSecond.";
const row = { id: "message", role: "assistant", content: text, activeSwipeIndex: 2,
  extra: { mallangPartialTranslation: { source: text, chunks: [{ source: "First.\n\n", translation: "첫째." }, { source: "Second." }] } } };
api.onPartialRows("chat-a", [row], "observed"); api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-retry").parentElement, current.host);
assert.equal(message.querySelector(".tpg-split-preview").textContent, "첫째.\n\nSecond.");
assert.equal(message.querySelector(".tpg-split-preview").nextElementSibling, current.source);
assert.equal(message.querySelector(".tpg-split-preview").getAttribute("data-tpg-preview-label"), "true");
displayOnly = false;
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview"), null);
assert.equal(message.querySelectorAll(".tpg-split-retry").length, 1);
displayOnly = true;
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-preview").nextElementSibling, current.source);
current.body.remove();
const retryRail = rpBubble(message, true);
api.renderSplitPreview();
assert.equal(message.querySelector(".tpg-split-retry").parentElement, retryRail.host);
assert.equal(current.host.querySelector(".tpg-split-retry"), null);
const button = message.querySelector(".tpg-split-retry").querySelector("button");
assert.equal(button.textContent, "실패 구간 재시도");
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 1);
await button.events.click(); api.renderSplitPreview();
assert.deepEqual(retries, [["chat-a", "message", 2, text]]);
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 0);
assert.equal(message.querySelector(".tpg-split-preview").textContent, "저장된 번역");
assert.equal(message.querySelector(".tpg-split-preview").parentElement, retryRail.host);
assert.equal(message.querySelector(".tpg-split-preview").nextElementSibling, retryRail.source);
assert.equal(message.querySelector(".tpg-split-preview").getAttribute("data-tpg-preview-label"), null);
api.onPartialRows("chat-a", [{ ...row, extra: { translation: "저장된 번역", translationSource: text } }], "observed");
api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
api.onPartialRows("chat-a", [{ ...row, content: "edited" }], "observed"); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 0);
api.onPartialRows("chat-a", [row], "observed"); api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 1);
chatId = "chat-b"; api.renderSplitPreview();
assert.equal(document.querySelectorAll(".tpg-split-retry").length, 0);
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
api.dispose();
assert.equal(document.querySelectorAll(".tpg-split-preview").length, 0);
console.log("Split settings, marker editor, scoped metadata writes, preview, retry and chat-switch cleanup passed.");

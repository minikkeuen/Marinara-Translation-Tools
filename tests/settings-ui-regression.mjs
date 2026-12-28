import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const source = manifest.config.jsPath.map((file) => fs.readFileSync(path.join(root, file), "utf8")).join("\n\n");

// Small DOM fixture: no browser or running Marinara instance is used.
class Element {
  constructor(tag, attributes = {}) {
    this.tag = tag;
    this.attributes = attributes;
    this.children = [];
    this.events = [];
    this.value = "";
  }
  append(child) { child.parentElement = this; this.children.push(child); }
  setAttribute(key, value) { this.attributes[key] = value; }
  matches(selector) {
    if (selector.startsWith(".")) return this.attributes.class === selector.slice(1);
    if (selector === "textarea") return this.tag === selector;
    if (selector.startsWith("div") && this.tag !== "div") return false;
    return [...selector.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)].every(
      ([, key, value]) => key in this.attributes && (value === undefined || this.attributes[key] === value),
    );
  }
  querySelectorAll(selector) {
    if (selector.startsWith(":scope > ")) return this.children.filter((child) => child.matches(selector.slice(9)));
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector); }
  get nextElementSibling() {
    return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] ?? null;
  }
  dispatchEvent(event) { this.events.push(event.type); }
}

const document = new Element("document");
document.createElement = (tag) => new Element(tag);
const formMarkup = source.match(/form\.innerHTML = `([\s\S]*?)`;/)[1];
for (const name of ["outgoingPresetId", "incomingPresetId", "glossary", "translateAfterPostProcessing"]) {
  assert(formMarkup.includes(`name="${name}"`), `${name} control remains in the shared UI`);
}
let voiceSyncs = 0;
const saved = [];
const marker = '  const style = document.createElement("style");';
const box = {
  document, URL, Request, Headers, Event,
  HTMLTextAreaElement: Element,
  localStorage: { getItem() { return "chat-test"; } },
  window: { location: { href: "http://localhost/" }, fetch(...args) { return box.transport(...args); } },
  marinara: {
    extension: { id: "test" }, onCleanup() {},
    storage: { async patch(value) { saved.push(value); return value; } },
  },
  makeForm() { return new Element("form"); },
  voiceSync() { voiceSyncs++; },
};
vm.runInNewContext(source.replace(marker, `
  globalThis.api = { routedFetch, injectPanels, nativePromptTextareas, applyPreset,
    composeIncomingPrompt, normalizeStoredConfig, saveConfig, normalizeSharedGlossaries, importSharedGlossaries, collectCharacterGlossary, collectChatGlossary, initializeCreatedChatGlossary, showTranslationLimitError, keepBranchCopyNotice, saveSharedGlossary, setupSharedGlossaryImport, setupSharedGlossaryEditor, setChat(id) { if (activeChatId !== id) chatGeneration++; activeChatId = id; },
    set(value) { storedConfig = normalizeStoredConfig(value); },
    stubRendering() { createForm = makeForm; syncIncomingVoiceToNative = voiceSync; },
  }; return;
${marker}`), box);
const api = box.api;
api.stubRendering();

function section(version, { open = true, detached = false, label = "번역", id = "translation" } = {}) {
  const section = new Element("div", { "data-chat-settings-section": id });
  const body = new Element("div", version === "2.5" ? { class: "mari-drawer__body" } : {});
  if (!detached) {
    const toggle = new Element(version === "2.5" ? "button" : "div", {
      role: "button", "aria-expanded": String(open),
    });
    toggle.textContent = label;
    if (version === "2.5") {
      const header = new Element("div", { class: "mari-drawer__header" });
      header.append(toggle);
      header.append(new Element("button", { "data-drawer-control": "pop-out" }));
      section.append(header);
    } else section.append(toggle);
  }
  if (open || detached) section.append(body);
  document.append(section);
  return { section, body };
}

const legacy = section("2.4");
const docked = section("2.5", { label: "翻訳" });
const detached = section("2.5", { open: false, detached: true });
const closed = section("2.5", { open: false });
const unrelated = section("2.5", { id: "connection" });
const panelSelector = "[data-translation-presets-glossary]";
api.injectPanels();
assert.equal(document.querySelectorAll(panelSelector).length, 0, "Wait for stored config before rendering");
api.set({ chats: { "chat-test": { glossary: "마리나라 = Marinara" } } });
api.injectPanels();
for (const fixture of [legacy, docked, detached]) {
  assert.equal(fixture.body.querySelectorAll(panelSelector).length, 1);
  assert.equal(fixture.body.querySelector(panelSelector).children[0].tag, "form");
}
assert.equal(closed.section.querySelectorAll(panelSelector).length, 0);
assert.equal(unrelated.section.querySelectorAll(panelSelector).length, 0);
api.injectPanels();
assert.equal(document.querySelectorAll(panelSelector).length, 3, "Repeated mutations do not duplicate panels");
assert.equal(voiceSyncs, 3, "Each new form keeps its native prompt synchronization");

// Closing/reopening or docking recreates the native body; reinject into the new one.
closed.section.append(closed.body);
docked.section.children = docked.section.children.slice(0, 1);
const reopened = new Element("div", { class: "mari-drawer__body" });
docked.section.append(reopened);
api.injectPanels();
assert.equal(closed.body.querySelectorAll(panelSelector).length, 1);
assert.equal(reopened.querySelectorAll(panelSelector).length, 1);

// Preset application still finds only the two native fields in its own body.
for (const body of [legacy.body, reopened, detached.body]) {
  const outgoing = new Element("textarea"); outgoing.value = "original outgoing";
  const incoming = new Element("textarea"); incoming.value = "original incoming";
  body.append(outgoing); body.append(incoming);
  const panel = body.querySelector(panelSelector);
  const form = panel.children[0];
  const glossary = new Element("textarea"); glossary.value = "saved glossary";
  form.append(glossary);
  const fields = {
    outgoingPresetId: { value: "custom" }, incomingPresetId: { value: "custom" },
    incomingVoiceEnabled: { checked: true }, incomingVoicePrompt: { value: "voice instruction" },
  };
  form.elements = { namedItem(name) { return fields[name]; } };
  form._presets = [{ id: "custom", replace: true, prompt: "custom prompt" }];
  form._originalPrompts = {}; form._appliedPresetIds = {};
  assert.deepEqual(Array.from(api.nativePromptTextareas(form)), [outgoing, incoming]);
  assert.equal(api.applyPreset(form, "outgoing", false), true);
  assert.equal(api.applyPreset(form, "incoming", false), true);
  assert.equal(outgoing.value, "custom prompt");
  assert.equal(incoming.value, api.composeIncomingPrompt("custom prompt", true, "voice instruction"));
  assert.equal(glossary.value, "saved glossary");
  assert.deepEqual(outgoing.events, ["input", "change"]);
  assert.deepEqual(incoming.events, ["input", "change"]);
  fields.outgoingPresetId.value = "builtin-inherit";
  form._presets.push({ id: "builtin-inherit", replace: false });
  assert.equal(api.applyPreset(form, "outgoing", false), true);
  assert.equal(outgoing.value, "original outgoing", "Inherit restores the original native prompt");
  for (const name of ["문학·RP·3인칭 지문 인풋용", "문학·RP·3인칭 지문 인풋용 대사 병기"]) {
    const preset = api.normalizeStoredConfig(null).presets.find((item) => item.name === name);
    form._presets.push(preset);
    fields.outgoingPresetId.value = preset.id;
    assert.equal(api.applyPreset(form, "outgoing", false), true);
    assert.equal(outgoing.value, preset.prompt, `${name} is applied to the native outgoing field`);
  }
}
const config = api.normalizeStoredConfig({
  presets: [{ id: "custom", name: "사용자 프리셋", prompt: "custom prompt" }],
  defaults: { glossary: "default = 기본" },
  chats: {
    "chat-test": { glossary: "마리나라 = Marinara", outgoingPresetId: "custom", incomingVoiceEnabled: true, incomingVoicePrompt: "voice", translateAfterPostProcessing: true },
    "chat-other": { glossary: "other = 다른", contextEnabled: true },
  },
});
await api.saveConfig(config);
assert.deepEqual(JSON.parse(JSON.stringify(saved.at(-1))), { config: JSON.parse(JSON.stringify(config)) });
assert.equal(saved.at(-1).config.chats["chat-test"].glossary, "마리나라 = Marinara");
assert.equal(saved.at(-1).config.chats["chat-other"].glossary, "other = 다른");
assert.equal(saved.at(-1).config.chats["chat-test"].translateAfterPostProcessing, true);
assert.equal(saved.at(-1).config.chats["chat-other"].translateAfterPostProcessing, false);
console.log("2.4 and 2.5 docked/detached UI injection, reopen, deduplication, native preset/voice application and glossary isolation passed.");

// Shared glossary imports preserve the existing chat text and never mutate storage.
{
  const shared = api.normalizeSharedGlossaries({ global: "Patron = 후원자\nBond = 유대\nSuppressor = 억제제", characters: { a: "Patron = 후원인\nBond = 본딩", b: "Bond = 결속" } });
  const existing = "# keep formatting\nPatron=후견인";
  const single = api.importSharedGlossaries(existing, shared, ["a"]);
  assert.equal(single.text, existing + "\nBond = 본딩\nSuppressor = 억제제");
  assert.equal(single.count, 2);
  assert.equal(api.importSharedGlossaries(single.text, shared, ["a"]).count, 0);
  assert.equal(api.importSharedGlossaries("후원인 = Patron", shared, ["a"]).text, "후원인 = Patron\nBond = 본딩\nSuppressor = 억제제");
  const group = api.importSharedGlossaries(existing, shared, ["a", "b"]);
  assert.equal(group.text, existing + "\nSuppressor = 억제제");
  assert(group.conflictCount > 0);
  assert.equal(api.importSharedGlossaries(existing, shared, ["b", "a"]).text, group.text);
  assert.equal(api.importSharedGlossaries("", shared, []).count, 3);
  assert.equal(api.importSharedGlossaries("", shared, ["a", "a"]).count, 3);
  assert.equal(api.importSharedGlossaries("raw invalid line\n", api.normalizeSharedGlossaries(null), []).text, "raw invalid line\n");
  assert.equal(shared.characters.a, "Patron = 후원인\nBond = 본딩");
  const related = api.normalizeSharedGlossaries({global: "Other = 본딩", characters: {a: "Bond = 본딩", b: "Bond = 결속"}});
  assert.equal(api.importSharedGlossaries("", related, ["a", "b"]).text, "Other = 본딩");
  assert(formMarkup.includes("data-tpg-save-shared"));
  assert(!formMarkup.includes("data-tpg-load-characters"));
  assert(formMarkup.includes("data-tpg-import-shared"));
  assert(source.includes('panel.querySelector("[data-tpg-save-shared]")'));
}

// Exercise real async handlers with isolated storage and DOM controls.
{
  let store = { config: { untouched: true }, sharedGlossaries: { schemaVersion: 1, global: "old", characters: { a: "A = 가" } } };
  let fail = true;
  box.marinara.storage.get = async () => store;
  box.marinara.storage.patch = async patch => {
    if (fail) { fail = false; throw new Error("write failed"); }
    store = { ...store, ...patch }; return store;
  };
  await assert.rejects(api.saveSharedGlossary(null, "new"), /write failed/);
  assert.equal(store.sharedGlossaries.global, "old");
  await Promise.all([api.saveSharedGlossary(null, "G = 지"), api.saveSharedGlossary("b", "B = 나")]);
  assert.equal(store.sharedGlossaries.global, "G = 지");
  assert.equal(store.sharedGlossaries.characters.a, "A = 가");
  assert.equal(store.sharedGlossaries.characters.b, "B = 나");
  assert.equal(store.config.untouched, true);
  await assert.rejects(api.saveSharedGlossary(null, "stale", "old"), /변경되었습니다/);
  assert.equal(store.sharedGlossaries.global, "G = 지");
  const control = () => ({ value: "", disabled: false, textContent: "", dataset: {}, handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn; } });
  const button = control(), editor = control(), status = control();
  editor.value = "Keep = 유지";
  const form = { isConnected: true, querySelector(selector) { return ({ "[data-tpg-import-shared]": button, "[data-tpg-status]": status })[selector] ?? null; }, elements: { namedItem() { return editor; } } };
  api.setupSharedGlossaryImport(form);
  let resolveFetch, fetches = 0, signalFetch;
  const fetchStarted = new Promise(resolve => { signalFetch = resolve; });
  box.window.fetch = () => { fetches++; return new Promise(resolve => { resolveFetch = resolve; signalFetch(); }); };
  api.setChat("first");
  const pending = button.handlers.click();
  await fetchStarted;
  api.setChat("second");
  api.setChat("first");
  resolveFetch({ ok: true, json: async () => ({ characterIds: ["a"] }) });
  await pending;
  assert.equal(editor.value, "Keep = 유지");
  assert.equal(button.disabled, false);
  api.setChat(null);
  await button.handlers.click();
  assert.equal(fetches, 1);
  box.window.fetch = async () => ({ ok: true, json: async () => ({ characterIds: ["a"] }) });
  api.setChat("second");
  await button.handlers.click();
  assert.equal(editor.value, "Keep = 유지\nA = 가\nG = 지");
  assert.equal(button.disabled, false);
  // Verify the real import handler does not issue unnecessary requests.
  const globalChoice = { checked: true }, characterChoice = { checked: false };
  const selectiveButton = control();
  let reads = 0, writes = 0, chatReads = 0;
  box.marinara.storage.get = async () => { reads++; return store; };
  box.marinara.storage.patch = async patch => { writes++; store = { ...store, ...patch }; return store; };
  box.window.fetch = async () => { chatReads++; return { ok: true, json: async () => ({ characterIds: ["a"] }) }; };
  api.setupSharedGlossaryImport({ ...form, querySelector(selector) {
    return ({ "[data-tpg-import-shared]": selectiveButton, "[data-tpg-include-global]": globalChoice, "[data-tpg-include-character]": characterChoice, "[data-tpg-status]": status })[selector] ?? null;
  } });
  editor.value = "";
  await selectiveButton.handlers.click();
  assert.equal(editor.value, "G = 지");
  assert.equal(reads, 1);
  assert.equal(chatReads, 0);
  globalChoice.checked = false;
  await selectiveButton.handlers.click();
  assert.equal(reads, 1);
  assert.equal(chatReads, 0);
  characterChoice.checked = true;
  await selectiveButton.handlers.click();
  assert.equal(editor.value, "G = 지\nA = 가");
  assert.equal(reads, 2);
  assert.equal(chatReads, 1);
  await api.saveSharedGlossary(null, "G = 지", "G = 지");
  assert.equal(writes, 0);
  const sharedEditor = control(), save = control(), sharedStatus = control(), conflict = control();
  const panel = { querySelector(selector) { return ({ textarea: sharedEditor, "[data-tpg-save-shared]": save, "[role=status]": sharedStatus, "[data-tpg-shared-conflict]": conflict })[selector]; } };
  api.setupSharedGlossaryEditor({ querySelector() { return panel; } });
  sharedEditor.value = "Edited = 수정";
  await save.handlers.click();
  assert.equal(store.sharedGlossaries.global, "Edited = 수정");
  assert.equal(store.sharedGlossaries.characters.a, "A = 가");
  assert.equal(save.disabled, false);
  store = { ...store, sharedGlossaries: { ...store.sharedGlossaries, global: "External = 외부" } };
  sharedEditor.value = "Draft = 초안";
  await save.handlers.click();
  assert.equal(store.sharedGlossaries.global, "External = 외부");
  assert.equal(sharedEditor.value, "Draft = 초안");
  assert.equal(conflict.hidden, false);
  assert(conflict.textContent.includes("External = 외부"));
  sharedEditor.value += "\nExternal = 외부";
  await save.handlers.click();
  assert.equal(store.sharedGlossaries.global, "Draft = 초안\nExternal = 외부");
  assert.equal(conflict.hidden, true);
  assert.equal(api.collectCharacterGlossary("A = 가", "A = 가\n초안 = Draft\nNew = 신규", store.sharedGlossaries.global), "A = 가\nNew = 신규");
  const before = store.sharedGlossaries.characters.a;
  store = { ...store, shell: { autoImportSharedGlossaries: false } };
  assert.equal(await api.collectChatGlossary("second", "New = 신규", true), false);
  assert.equal(store.sharedGlossaries.characters.a, before);
  await api.collectChatGlossary("second", "New = 신규\nDraft = 초안", false);
  assert.equal(store.sharedGlossaries.characters.a, before + "\nNew = 신규");
  store = { ...store, shell: { autoImportSharedGlossaries: true } };
  await api.collectChatGlossary("second", "Next = 다음", true);
  assert.equal(store.sharedGlossaries.characters.a, before + "\nNew = 신규\nNext = 다음");
  box.window.fetch = async () => ({ ok: true, json: async () => ({ characterIds: ["a", "b"] }) });
  assert.equal(await api.collectChatGlossary("group", "Group = 그룹", true), false);
  const beforeGroup = writes;
  assert.equal(await api.collectChatGlossary("group", "Group = 그룹", false, async () => []), false);
  assert.equal(writes, beforeGroup);
  await assert.rejects(api.collectChatGlossary("group", "Group = 그룹", false, async () => ["outside"]), /채팅에 없는/);
  assert.equal(writes, beforeGroup);
  await api.collectChatGlossary("group", "Group = 그룹", false, async ids => { assert.equal(ids.join(","), "a,b"); return ["b"]; });
  assert(!store.sharedGlossaries.characters.a.includes("Group = 그룹"));
  assert.equal(store.sharedGlossaries.characters.b, "B = 나\nGroup = 그룹");
  await api.collectChatGlossary("group", "Group = 그룹\nDraft = 초안", false, async () => ["a", "b"]);
  assert(store.sharedGlossaries.characters.a.includes("Group = 그룹"));
  assert.equal(store.sharedGlossaries.characters.b, "B = 나\nGroup = 그룹");
  assert.equal(writes, beforeGroup + 2);
  await api.collectChatGlossary("group", "Group = 그룹", false, async () => ["a", "b"]);
  assert.equal(writes, beforeGroup + 2);
  store = { ...store, config: api.normalizeStoredConfig({ defaults: { glossary: "Default = 기본" }, chats: { existing: { glossary: "Keep = 유지", freeContext: "keep" } } }), shell: { autoImportSharedGlossaries: false } };
  assert.equal(await api.initializeCreatedChatGlossary({ id: "off", characterIds: ["a"] }), false);
  assert.equal(store.config.chats.off, undefined);
  store = { ...store, shell: { autoImportSharedGlossaries: true } };
  assert.equal(await api.initializeCreatedChatGlossary({ id: "existing", characterIds: ["a"] }), true);
  assert(store.config.chats.existing.glossary.includes("Keep = 유지"));
  assert(store.config.chats.existing.glossary.includes("A = 가"));
  assert.equal(store.config.chats.existing.freeContext, "keep");
  assert.equal(await api.initializeCreatedChatGlossary({ id: "existing", characterIds: ["a"] }), false);
  assert.equal(await api.initializeCreatedChatGlossary({ id: "new", characterIds: ["a"] }), true);
  assert(store.config.chats.new.glossary.includes("Default = 기본"));
  assert(store.config.chats.new.glossary.includes("A = 가"));
  assert(store.config.chats.new.glossary.includes("Draft = 초안"));
  assert.equal(await api.initializeCreatedChatGlossary({ id: "new", characterIds: ["a"] }), false);

}
console.log("Shared glossary storage recovery, import race and save handler checks passed.");

 // Native empty-chat setup uses real intercepted requests, not direct import calls.
{
  let store = { config: api.normalizeStoredConfig({}), shell: { autoImportSharedGlossaries: true },
    sharedGlossaries: { schemaVersion: 1, global: "G = 공용", characters: { a: "A = 가", b: "B = 나", c: "C = 다" } } };
  let reads = 0, writes = 0;
  box.marinara.storage.get = async () => { reads++; return store; };
  box.marinara.storage.patch = async patch => { writes++; store = { ...store, ...patch }; return store; };
  let payload;
  box.transport = async () => ({ ok: true, clone: () => ({ json: async () => payload }) });
  const send = async (path, method, body, result) => {
    payload = result;
    return api.routedFetch(path, { method, body: JSON.stringify(body) });
  };
  await send("/api/chats", "POST", {}, { id: "native", characterIds: [] });
  await send("/api/chats/native", "PATCH", { characterIds: ["a"] }, { characterIds: ["a"] });
  await send("/api/chats/native", "PATCH", { characterIds: ["b", "c"] }, { characterIds: ["b", "c"] });
  assert.equal(reads, 0);
  await send("/api/chats/native/messages", "POST", {}, {});
  assert.equal(store.config.chats.native.glossary, "B = 나\nC = 다\nG = 공용");
  assert.equal(writes, 1);
  await send("/api/chats/native", "PATCH", { characterIds: ["a"] }, { characterIds: ["a"] });
  await send("/api/generate", "POST", { chatId: "native" }, {});
  assert.equal(writes, 1);
  await send("/api/chats/old", "PATCH", { characterIds: ["a"] }, { characterIds: ["a"] });
  assert.equal(store.config.chats.old, undefined);
  store.shell.autoImportSharedGlossaries = false;
  await send("/api/chats", "POST", {}, { id: "off-native", characterIds: [] });
  await send("/api/chats/off-native", "PATCH", { characterIds: ["a"] }, { characterIds: ["a"] });
  await send("/api/generate", "POST", { chatId: "off-native" }, {});
  assert.equal(store.config.chats["off-native"], undefined);
  assert.equal(writes, 1);
  store.shell.autoImportSharedGlossaries = true;
  box.marinara.log = { warn() {} };
  await send("/api/chats", "POST", {}, { id: "conversation", characterIds: [] });
  await send("/api/chats/conversation", "PATCH", { characterIds: ["a"] }, { characterIds: ["a"] });
  await send("/api/chats/conversation/metadata", "PATCH", { conversationSetupComplete: true }, { characterIds: ["a"] });
  assert.equal(store.config.chats.conversation.glossary, "A = 가\nG = 공용");
  assert.equal(writes, 2);
  await send("/api/chats", "POST", {}, { id: "discarded", characterIds: [] });
  await send("/api/chats/discarded", "DELETE", {}, {});
  await send("/api/generate", "POST", { chatId: "discarded" }, {});
  assert.equal(store.config.chats.discarded, undefined);
  assert.equal(writes, 2);
  await send("/api/chats", "POST", {}, { id: "retry-native", characterIds: [] });
  await send("/api/chats/retry-native", "PATCH", { characterIds: ["b"] }, { characterIds: ["b"] });
  const patch = box.marinara.storage.patch;
  box.marinara.storage.patch = async () => { throw new Error("storage unavailable"); };
  await send("/api/generate", "POST", { chatId: "retry-native" }, {});
  assert.equal(store.config.chats["retry-native"], undefined);
  box.marinara.storage.patch = patch;
  await send("/api/generate", "POST", { chatId: "retry-native" }, {});
  assert.equal(store.config.chats["retry-native"].glossary, "B = 나\nG = 공용");
  assert.equal(writes, 3);

}
console.log("Native empty-chat glossary request lifecycle checks passed.");

// Branching copies the source chat's saved scope to the new chat ID.
{
  const clone = (value) => JSON.parse(JSON.stringify(value));
  let store, writes, requests = 0, ok = true, payload;
  // apply: what the server really stores. reply: what PATCH answers.
  let apply, reply;
  const reset = () => {
    store = { config: clone(api.normalizeStoredConfig({ chats: { source: { glossary: "A = 가", freeContext: "keep", freeContextEnabled: true }, taken: { glossary: "T = 티" } } })) };
    writes = 0;
    apply = (patch) => { store = { ...store, ...clone(patch) }; };
    reply = () => store;
    ok = true;
  };
  box.marinara.storage.get = async () => clone(store);
  box.marinara.storage.patch = async (patch) => { writes++; apply(patch); return reply(); };
  box.marinara.log = { warn() {} };
  box.transport = async () => { requests++; return { ok, clone: () => ({ json: async () => payload }) }; };

  const realCreate = document.createElement, realBody = document.body;
  const shown = [];
  const body = { append(node) { node.isConnected = true; shown.push(node); } };
  document.createElement = () => {
    const node = {
      children: [], attributes: {}, listeners: {}, isConnected: false,
      setAttribute(key, value) { this.attributes[key] = value; },
      append(...children) { this.children.push(...children); },
      addEventListener(type, listener) { this.listeners[type] = listener; },
      remove() { this.isConnected = false; },
    };
    return node;
  };
  document.body = body;
  const branchNotices = () => shown.filter((node) => node.className?.includes("tpg-branch-notice") && node.isConnected);
  const clearNotices = () => { for (const node of branchNotices()) node.children[1].listeners.click(); };
  const branch = async (from, to) => {
    payload = { id: to };
    const response = await api.routedFetch(`/api/chats/${from}/branch`, { method: "POST", body: "{}" });
    assert.equal(response.ok, ok, "a failed copy never turns a created branch into a failure");
  };

  reset();
  await branch("source", "copy");
  assert.deepEqual(store.config.chats.copy, store.config.chats.source);
  assert.equal(store.config.chats.taken.glossary, "T = 티");
  await branch("source", "copy");
  await branch("source", "taken");
  await branch("unset", "plain");
  ok = false;
  await branch("source", "failed");
  assert.equal(writes, 1);
  assert.equal(store.config.chats.plain, undefined);
  assert.equal(store.config.chats.failed, undefined);
  assert.equal(branchNotices().length, 0);

  // A partial or stale PATCH answer is ignored when the stored state is right.
  for (const answer of [() => ({}), () => ({ config: { chats: {} } })]) {
    reset();
    reply = answer;
    await branch("source", "copy");
    assert.equal(store.config.chats.copy.freeContext, "keep");
    assert.equal(branchNotices().length, 0);
  }

  // Stored state that does not match is reported, whatever PATCH answered.
  const broken = [
    (patch) => { const next = clone(patch); delete next.config.chats.copy.freeContext; store = { ...store, ...next }; },
    (patch) => { const next = clone(patch); next.config.chats.copy.glossary = ""; store = { ...store, ...next }; },
    (patch) => { const next = clone(patch); delete next.config.chats.taken; store = { ...store, ...next }; },
    () => {},
  ];
  for (const breakage of broken) {
    reset();
    apply = breakage;
    reply = () => ({ config: api.normalizeStoredConfig({ chats: { source: {}, copy: {}, taken: {} } }) });
    await branch("source", "copy");
    assert.equal(branchNotices().length, 1);
    clearNotices();
  }
  reset();
  apply = () => { throw new Error("storage unavailable"); };
  await branch("source", "copy");
  assert.equal(branchNotices().length, 1);

  // The notice outlives another translation error and a screen that drops it, until closed.
  const [notice] = branchNotices();
  api.showTranslationLimitError("다른 오류");
  assert.equal(notice.isConnected, true);
  notice.remove();
  api.keepBranchCopyNotice();
  assert.equal(notice.isConnected, true);
  notice.children[1].listeners.click();
  api.keepBranchCopyNotice();
  assert.equal(notice.isConnected, false);
  assert.match(source, /chatPoll = marinara\.setInterval\(\(\) => \{\s*keepBranchCopyNotice\(\);/);

  document.createElement = realCreate;
  document.body = realBody;
}
console.log("Branch chat scope copy checks passed.");

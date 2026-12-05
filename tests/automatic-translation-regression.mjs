import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const source = manifest.config.jsPath
  .map((file) => fs.readFileSync(path.join(root, file), "utf8"))
  .join("\n\n");
const clone = (value) => JSON.parse(JSON.stringify(value));
const original = "마리나라 original response";
const finalText = "마리나라 final response";
const row = (content = original, index = 0, extra = {}) => ({
  id: "message",
  chatId: "chat-a",
  role: "assistant",
  content,
  activeSwipeIndex: index,
  extra,
});
const event = (type, data) => ({ type, data });
const saved = (content = original, index = 0, extra = {}) =>
  event("message_saved", row(content, index, extra));
const done = () => event("done", "");
const frame = (value) => `data: ${JSON.stringify(value)}\r\n\r\n`;

async function fixture({
  after = true,
  enabled = true,
  mode = "roleplay",
  recovery = {},
  hidden = false,
  fullRuntime = false,
  split = false,
  splitMeta = {},
  characterIds = ["character-a"],
  keepTags = "",
  legacy = false,
} = {}) {
  const requests = [];
  const warnings = [];
  const partialEvents = [];
  let onPreview;
  const displayEvents = [];
  const writes = [];
  const cleanupCallbacks = [];
  let initialConfig;
  let current = row(original, 0, hidden ? { translationHidden: true } : {});
  const swipes = new Map([[0, clone(current)]]);
  const metadata = {
    autoTranslate: enabled,
    translationProvider: "ai",
    translationConnectionId: "test-connection",
    translationOutputTargetLang: "Japanese",
    translationOutputPrompt: "native base {{targetLanguage}}",
    ...(split ? { mallangTranslationSplitEnabled: true, mallangTranslationSplitStart: 15, mallangTranslationSplitTarget: 10, chatParameters: { customThinkingTags: [{ open: "[reason]", close: "[/reason]" }] } } : {}),
    ...splitMeta,
  };
  let failSuppression = false;
  let failTranslation = false;
  let failGeneration = false;
  let failRestore = false;
  let storageDisabled = false;
  const localValues = new Map([["marinara-active-chat-id", "chat-b"]]);
  let steps = [];
  let lastResponse;
  let onTranslate;
  const response = (value, status = 200) =>
    new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
  const update = (content, index = current.activeSwipeIndex) => {
    current = {
      ...current,
      content,
      activeSwipeIndex: index,
      extra: index === current.activeSwipeIndex ? current.extra : {},
    };
    swipes.set(index, clone(current));
  };
  const nativeFetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, "http://localhost/");
    const method = init.method || input.method || "GET";
    const raw =
      init.body ?? (input instanceof Request && method !== "GET" ? await input.clone().text() : undefined);
    const body = raw ? JSON.parse(raw) : undefined;
    requests.push({
      url: url.pathname,
      query: url.search,
      method,
      body,
      keepalive: init.keepalive,
      headers: [...new Headers(init.headers || input.headers)],
    });
    if (url.pathname === "/api/personal-extensions/test/storage") {
      await Promise.resolve();
      if (storageDisabled) return response({}, 404);
      if (method === "PATCH") writes.push(clone(body));
      return response({
        value: {
          config: initialConfig,
          automaticTranslationRecovery: method === "PATCH" ? body.automaticTranslationRecovery : recovery,
        },
      });
    }
    if (url.pathname === "/api/chats/chat-a/metadata") {
      if ((body.autoTranslate === false && failSuppression) || (body.autoTranslate === true && failRestore))
        return response({}, 503);
      Object.assign(metadata, body);
      return response({ id: "chat-a", mode, characterIds, metadata: JSON.stringify(metadata) });
    }
    if (url.pathname === "/api/personal-extensions/test" && method === "PATCH") {
      storageDisabled = body.enabled === false;
      return response({ enabled: !storageDisabled });
    }
    if (url.pathname === "/api/chats/chat-a")
      return response({ id: "chat-a", mode, characterIds, metadata: JSON.stringify(metadata) });
    if (url.pathname === "/api/chats")
      return response([{ id: "chat-a", metadata: JSON.stringify(metadata) }]);
    if (url.pathname === "/api/generate/status/chat-a")
      return response({ active: false, translating: false });
    if (url.pathname === "/api/chats/chat-a/messages")
      return response([
        { id: "previous-user", role: "user", content: "previous original" },
        {
          id: "previous-assistant",
          role: "assistant",
          content: "previous assistant",
          extra: { translation: "previous translation" },
        },
        current,
      ]);
    if (url.pathname.endsWith("/swipes"))
      return response(
        [...swipes.values()].map((item) => ({
          id: "swipe-" + item.activeSwipeIndex,
          index: item.activeSwipeIndex,
          content: item.content,
          extra: item.extra,
        })),
      );
    if (url.pathname.endsWith("/extra")) {
      const index = Number(url.searchParams.get("swipeIndex"));
      const swipe = swipes.get(index);
      assert(swipe, "Persistence must target a real swipe");
      swipe.extra = { ...swipe.extra, ...body };
      if (index === current.activeSwipeIndex) current.extra = clone(swipe.extra);
      return response(current);
    }
    if (url.pathname === "/api/translate") {
      if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      await onTranslate?.(body);
      return failTranslation ? response({}, 503) : response({ translatedText: "translated response" });
    }
    if (url.pathname === "/api/generate") {
      assert.equal(
        metadata.autoTranslate,
        false,
        "Server automatic translation must be disabled before generation starts",
      );
      if (failGeneration) return response({}, 500);
      let index = 0;
      const generationSteps = steps;
      const encoder = new TextEncoder();
      // Fragment every SSE frame, including inside Unicode and CRLF boundaries.
      let remainder;
      lastResponse = new Response(
        new ReadableStream({
          async pull(controller) {
            if (remainder) {
              controller.enqueue(remainder);
              remainder = null;
              return;
            }
            if (index >= generationSteps.length) {
              controller.close();
              return;
            }
            const step = generationSteps[index++];
            if (step.error) {
              controller.error(new Error("stream disconnected"));
              return;
            }
            if (step.action) await step.action();
            if (step.update) update(step.update.content, step.update.index);
            const bytes = encoder.encode(frame(step.event || step));
            const split = Math.min(17, bytes.length);
            controller.enqueue(bytes.slice(0, split));
            remainder = bytes.slice(split);
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
      return lastResponse;
    }
    throw new Error(`Unhandled fixture URL ${method} ${url}`);
  };
  const box = {
    marinara: {
      extension: { id: "test" },
      ...(!legacy ? { estimateTextTokens: text => text.length / 4 } : {}),
      onCleanup(callback) {
        cleanupCallbacks.push(callback);
      },
      storage: {
        async get() { return { shell: { keepTags } }; },
        async patch(value) {
          writes.push(clone(value));
          return value;
        },
      },
      log: {
        warn(...args) {
          warnings.push(args);
        },
      },
      setTimeout,
      clearTimeout,
    },
    window: { fetch: nativeFetch, location: { href: "http://localhost/" } },
    localStorage: {
      getItem(key) {
        return localValues.get(key) ?? null;
      },
      setItem(key, value) {
        localValues.set(key, value);
      },
    },
    URL,
    Request,
    Headers,
    Response,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortController,
    DOMException,
    crypto: webcrypto,
  };
  if (fullRuntime) {
    box.document = {
      createElement() {
        return { dataset: {}, remove() {} };
      },
      head: { append() {} },
      body: {},
      querySelectorAll() {
        return [];
      },
    };
    box.MutationObserver = class {
      observe() {}
      disconnect() {}
    };
    box.window.addEventListener = () => {};
    box.window.removeEventListener = () => {};
    box.marinara.setInterval = setInterval;
    box.marinara.clearInterval = clearInterval;
    // Match the real Full page API: storage itself calls global fetch.
    box.marinara.storage.get = async () =>
      (await (await box.window.fetch("/api/personal-extensions/test/storage")).json()).value;
    box.marinara.storage.patch = async (value) => {
      const response = await box.window.fetch("/api/personal-extensions/test/storage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-marinara-csrf": "1" },
        body: JSON.stringify(value),
      });
      if (!response.ok) throw new Error(`Storage update failed (${response.status})`);
      return (await response.json()).value;
    };
  }
  const marker = '  const style = document.createElement("style");';
  vm.runInNewContext(
    source.replace(
      marker,
      `globalThis.api = {
    create: createMarinaraAutomaticTranslation, translate: translateAutomaticRequest, createSplitPreparation,
    headersFor: requestHeaders, gameSource: MARINARA_GAME_TRANSLATION.buildGameTranslationSource,
    scopeFor: (id) => currentScope(storedConfig, id),
    runtime: () => automaticTranslation,
    set(config) { storedConfig = normalizeStoredConfig(config); },
  }; ${fullRuntime ? "" : "return;"}\n${marker}`,
    ),
    box,
  );
  initialConfig = {
    chats: {
      "chat-a": {
        translateAfterPostProcessing: after,
        incomingPresetId: "builtin-literary-roleplay-input",
        glossary: "마리나라 = Marinara",
        freeContextEnabled: true,
        freeContext: "FREE-A",
        incomingVoiceEnabled: true,
        incomingVoicePrompt: "VOICE-A",
        contextEnabled: true,
      },
      "chat-b": { glossary: "WRONG-CHAT", freeContextEnabled: true, freeContext: "WRONG-CHAT" },
    },
  };
  box.api.set(initialConfig);
  const automatic = fullRuntime
    ? box.api.runtime()
    : box.api.create({
        marinara: box.marinara,
        fetch: nativeFetch,
        headersFor: box.api.headersFor,
        scopeFor: box.api.scopeFor,
        translate: box.api.translate,
        createSplitPreparation: box.api.createSplitPreparation,
        onPartialRows: (chatId, rows, kind) => partialEvents.push({ chatId, rows: clone(rows), kind }),
        onSplitPreview: run => onPreview?.(run.split?.preview()),
        onTranslationDisplayChange: id => displayEvents.push(id),
        gameSource: box.api.gameSource,
      });
  await automatic.start({ automaticTranslationRecovery: recovery });
  const managedFetch = (input, init) =>
    fullRuntime ? box.window.fetch(input, init) : automatic.fetch(input, init, nativeFetch);
  const start = async (events, overrides = {}, requestObject = false) => {
    steps = events;
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-marinara-csrf": "1" },
      body: JSON.stringify({ chatId: "chat-a", ...overrides }),
    };
    return requestObject
      ? managedFetch(new Request("http://localhost/api/generate", init))
      : managedFetch("/api/generate", init);
  };
  const calls = () => requests.filter((request) => request.url === "/api/translate");
  return {
    start,
    managedFetch,
    automatic,
    calls,
    requests,
    warnings,
    partialEvents,
    displayEvents,
    writes,
    metadata,
    swipes,
    update,
    box,
    current: () => clone(current),
    flags(value) {
      ({
        failSuppression = failSuppression,
        failTranslation = failTranslation,
        failGeneration = failGeneration,
        failRestore = failRestore,
        storageDisabled = storageDisabled,
      } = value);
    },
    onTranslate(callback) {
      onTranslate = callback;
    },
    onPreview(callback) { onPreview = callback; },
    async runtimeCleanup() {
      await Promise.all(cleanupCallbacks.map((cleanup) => cleanup()));
    },
    nativeFetch,
  };
}

for (const after of [false, true]) {
  const f = await fixture({ after });
  const response = await f.start(
    [
      saved(),
      saved(),
      event("agent_start", { phase: "post_processing" }),
      { event: event("text_rewrite", { editedText: finalText }), update: { content: finalText } },
      event("assistant_message_ready", row(finalText)),
      done(),
      done(),
    ],
    {},
    after,
  );
  const visible = await (await f.managedFetch("/api/chats/chat-a")).json();
  assert.equal(
    JSON.parse(visible.metadata).autoTranslate,
    true,
    "Existing UI keeps ON while the server is OFF",
  );
  const visibleList = await (await f.managedFetch("/api/chats")).json();
  assert.equal(JSON.parse(visibleList[0].metadata).autoTranslate, true);
  const stream = await response.text();
  assert.equal(f.calls().length, 1, "Duplicate saved/done events do not duplicate translation");
  const call = f.calls()[0];
  assert(call.body.text.endsWith("[Text to Translate]\n" + (after ? finalText : original) + "\n[End Text]"));
  for (const value of [
    "VOICE-A",
    "FREE-A",
    "Previous Context is reference only.",
  ])
    assert(call.body.systemPrompt.includes(value), value);
  assert(call.body.text.includes("[Reference Glossary — Reference Only]"));
  assert(call.body.text.includes('"마리나라" → "Marinara"'));
  assert(!call.body.systemPrompt.includes('"마리나라" → "Marinara"'));
  assert.equal(call.body.systemPrompt.split("# Character Voice Instructions").length, 2);
  assert(call.body.text.includes("previous original"));
  assert(call.body.text.includes("previous translation"));
  assert(!JSON.stringify(call.body).includes("WRONG-CHAT"));
  assert.equal(
    call.body.targetLanguage,
    "Japanese",
    "Incoming context is included even when the target is not Korean",
  );
  assert.equal(f.metadata.autoTranslate, true, "Server state restored at done");
  assert.equal(f.current().extra.translationSource, after ? finalText : original);
  assert(
    stream.includes("translated response"),
    "Native UI receives persisted translation before completion",
  );
  assert.deepEqual(f.writes.at(-1).automaticTranslationRecovery, {});
  await f.automatic.cleanup();
}

// OFF stays OFF and a hidden/command-only response must not be auto-translated.
for (const options of [{ enabled: false }, { hidden: true }]) {
  const f = await fixture(options);
  await (
    await f.start([saved(original, 0, options.hidden ? { translationHidden: true } : {}), done()])
  ).text();
  assert.equal(f.calls().length, 0);
  assert.equal(f.metadata.autoTranslate, options.enabled !== false);
  await f.automatic.cleanup();
}

// Continue updates the same swipe; regenerate adds a different swipe.
{
  const f = await fixture();
  await (await f.start([saved(), done()])).text();
  f.update("continued response");
  await (
    await f.start([saved("continued response"), saved("continued response"), done()], {
      continueMessageId: "message",
    })
  ).text();
  f.update("regenerated response", 1);
  await (
    await f.start([saved("regenerated response", 1), done()], { regenerateMessageId: "message" })
  ).text();
  assert.equal(f.calls().length, 3);
  assert.equal(f.swipes.get(0).extra.translationSource, "continued response");
  assert.equal(f.swipes.get(1).extra.translationSource, "regenerated response");
  await f.automatic.cleanup();
}

// Failure cases restore the setting; failed suppression never starts generation.
for (const flags of [{ failSuppression: true }, { failGeneration: true }, { failTranslation: true }]) {
  const f = await fixture();
  f.flags(flags);
  if (flags.failSuppression) await assert.rejects(f.start([saved(), done()]));
  else await (await f.start([saved(), saved(), done()])).text();
  assert.equal(f.metadata.autoTranslate, true);
  assert.equal(f.calls().length, flags.failTranslation ? 1 : 0);
  if (flags.failSuppression) assert(!f.requests.some((request) => request.url === "/api/generate"));
  await f.automatic.cleanup();
}

// Turning OFF during generation must survive release and suppress queued work.
{
  const f = await fixture();
  const response = await f.start([saved(), done()]);
  const patch = await f.managedFetch("/api/chats/chat-a/metadata", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "x-marinara-csrf": "1" },
    body: JSON.stringify({ autoTranslate: false }),
  });
  assert.equal(JSON.parse((await patch.json()).metadata).autoTranslate, false);
  await response.text();
  assert.equal(f.calls().length, 0);
  assert.equal(f.metadata.autoTranslate, false);
  await f.automatic.cleanup();
}

// Stream failure, cancellation, page hide and disable restore the original state.
for (const action of ["error", "cancel", "disable", "pagehide"]) {
  const f = await fixture();
  const response = await f.start(action === "error" ? [{ error: true }] : [event("progress", "assembling")]);
  if (action === "error") await assert.rejects(response.text());
  if (action === "cancel") await response.body.cancel();
  if (action === "disable") {
    await f.automatic.cleanup();
    await response.text();
  }
  if (action === "pagehide") {
    f.automatic.pagehide();
    await new Promise((resolve) => setImmediate(resolve));
    await response.text();
  }
  assert.equal(f.metadata.autoTranslate, true, action);
  assert.equal(f.calls().length, 0, action);
  await f.automatic.cleanup();
}

// Interrupted-session recovery, plus bounded stability fallback without done.
{
  const f = await fixture({ enabled: false, recovery: { "chat-a": true } });
  assert.equal(f.metadata.autoTranslate, true);
  await (
    await f.start([
      saved(),
      { event: event("text_rewrite", { editedText: finalText }), update: { content: finalText } },
    ])
  ).text();
  assert.equal(f.calls().length, 1);
  assert(f.calls()[0].body.text.endsWith("[Text to Translate]\n" + finalText + "\n[End Text]"));
  assert(f.requests.filter((request) => request.url.endsWith("/status/chat-a")).length >= 2);
  await f.automatic.cleanup();
}

// The actual Game source formatter is bundled, rather than translating GM tags.
{
  const f = await fixture({ mode: "game" });
  const game =
    '마리나라 scene.\n[main: internal data]\n[Alex]: "Hello."\n[sheet: op="spend" resource="mana" amount="1"]';
  f.update(game);
  await (await f.start([saved(game), done()])).text();
  assert.equal(f.calls().length, 1);
  assert(!f.calls()[0].body.text.includes("[main:"));
  assert(!f.calls()[0].body.text.includes("[sheet:"));
  assert(f.calls()[0].body.text.includes("Hello."));
  await f.automatic.cleanup();
}
// A continuation can start while the old response's agents are still running.
{
  const f = await fixture();
  const old = await f.start([saved(), done()]);
  f.update("new continued response");
  const newer = await f.start([saved("new continued response"), done()], { continueMessageId: "message" });
  await old.text();
  await newer.text();
  assert.equal(f.calls().length, 1);
  assert(f.calls()[0].body.text.endsWith("[Text to Translate]\nnew continued response\n[End Text]"));
  assert.equal(f.metadata.autoTranslate, true);
  await f.automatic.cleanup();
}

// A native/manual request for the same incoming text shares the ongoing attempt.
{
  const f = await fixture();
  let native;
  f.onTranslate(() => {
    native = f.managedFetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: "chat-a", text: original, provider: "ai", targetLanguage: "Japanese" }),
    });
  });
  await (await f.start([saved(), done()])).text();
  assert.equal((await (await native).json()).translatedText, "translated response");
  assert.equal(f.calls().length, 1);
  await f.automatic.cleanup();
}

// Failed restoration keeps recovery data and succeeds when disable retries it.
{
  const f = await fixture();
  f.flags({ failRestore: true });
  await (await f.start([saved(), done()])).text();
  assert.equal(f.metadata.autoTranslate, false);
  assert.deepEqual(f.writes.at(-1).automaticTranslationRecovery, { "chat-a": true });
  f.flags({ failRestore: false });
  await f.automatic.cleanup();
  assert.equal(f.metadata.autoTranslate, true);
  assert.deepEqual(f.writes.at(-1).automaticTranslationRecovery, {});
}

// Inherit uses the current native prompt, not a stale extension-side original.
{
  const f = await fixture();
  f.box.api.set({
    chats: {
      "chat-a": {
        translateAfterPostProcessing: true,
        incomingPresetId: "builtin-inherit",
        incomingOriginalPrompt: "STALE",
        incomingVoiceEnabled: true,
        incomingVoicePrompt: "VOICE",
      },
    },
  });
  f.metadata.translationOutputPrompt = "CURRENT\n\n# Character Voice Instructions\nVOICE";
  await (await f.start([saved(), done()])).text();
  assert(f.calls()[0].body.systemPrompt.startsWith("CURRENT"));
  assert(!f.calls()[0].body.systemPrompt.includes("STALE"));
  assert.equal(f.calls()[0].body.systemPrompt.split("# Character Voice Instructions").length, 2);
  await f.automatic.cleanup();
}

// Placeholder SSE content must not be translated in immediate mode.
{
  const f = await fixture({ after: false });
  await (
    await f.start([
      saved("Processing…", 0, { postProcessingPending: { agentType: "prose-guardian" } }),
      event("agent_start", { phase: "post_processing" }),
      { event: event("text_rewrite", { editedText: finalText }), update: { content: finalText } },
      done(),
    ])
  ).text();
  assert.equal(f.calls().length, 1);
  assert(!f.calls()[0].body.text.includes("Processing…"));
  assert.equal(
    f.current().extra.automaticTranslationSource,
    finalText,
    "Native Game fallback cannot retranslate after a rewrite",
  );
  await f.automatic.cleanup();
}

// Exercise the actual entry point, fetch installation and cleanup callback.
{
  const f = await fixture({ fullRuntime: true });
  assert.notEqual(f.box.window.fetch, f.nativeFetch);
  const response = await f.start([event("progress", "assembling"), saved(), done()]);
  assert.equal(f.metadata.autoTranslate, false);
  await f.runtimeCleanup();
  assert.equal(f.box.window.fetch, f.nativeFetch);
  assert.equal(f.metadata.autoTranslate, true);
  await response.text();
  assert.equal(f.calls().length, 0, "A disabled runtime does not launch delayed translations");
}

// Completion reaches the client immediately even while translation is slow.
{
  const f = await fixture();
  let finishTranslation;
  const wait = new Promise((resolve) => {
    finishTranslation = resolve;
  });
  f.onTranslate(() => wait);
  const response = await f.start([saved(), done()]);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let streamed = "";
  while (!streamed.includes('"type":"done"')) streamed += decoder.decode((await reader.read()).value);
  assert(!streamed.includes("translated response"));
  const status = await (await f.managedFetch("/api/generate/status/chat-a")).json();
  assert.equal(status.translating, true, "Native Game fallback waits for the extension");
  finishTranslation();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    streamed += decoder.decode(chunk.value);
  }
  assert(streamed.includes("translated response"));
  assert.equal(f.calls().length, 1);
  assert.equal(f.metadata.autoTranslate, true);
  await f.automatic.cleanup();
}

// Restore and clear recovery before the host disables access to extension storage.
{
  const f = await fixture({ fullRuntime: true });
  const response = await f.start([event("progress", "assembling"), saved(), done()]);
  const disabled = await f.managedFetch("/api/personal-extensions/test", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: false }),
  });
  assert(disabled.ok);
  assert.equal(f.metadata.autoTranslate, true);
  assert.deepEqual(f.writes.at(-1).automaticTranslationRecovery, {});
  await f.runtimeCleanup();
  await response.text();
  assert.equal(f.calls().length, 0);
}

// If the host has already disabled storage, a confirmed local restoration
// prevents stale recovery data from undoing a later native OFF choice.
{
  const f = await fixture({ fullRuntime: true });
  const response = await f.start([event("progress", "assembling"), saved(), done()]);
  const backup = clone(f.writes.at(-1));
  f.flags({ storageDisabled: true });
  await f.runtimeCleanup();
  await response.text();
  assert.equal(f.metadata.autoTranslate, true);
  f.metadata.autoTranslate = false;
  f.flags({ storageDisabled: false });
  const reactivated = f.box.api.create({
    marinara: f.box.marinara,
    fetch: f.nativeFetch,
    headersFor: f.box.api.headersFor,
    scopeFor: f.box.api.scopeFor,
    translate: f.box.api.translate,
    gameSource: f.box.api.gameSource,
  });
  await reactivated.start(backup);
  assert.equal(f.metadata.autoTranslate, false);
  assert.deepEqual(f.writes.at(-1).automaticTranslationRecovery, {});
  await reactivated.cleanup();
}

console.log(
  "Automatic translation: server suppression/UI projection, all context delivery, post-processing timing, deduplication, continue/regenerate, persistence, recovery and cleanup passed.",
);

/* Streaming split integration: use the real manifest-loaded worker, real
 * extension preparation, mocked official chat/translate APIs and fragmented SSE. */
const splitFirst = "A".repeat(35) + "\n\n";
const splitTail = "B".repeat(18);
const splitSource = splitFirst + splitTail;
const splitSaved = (content, index = 0) => ({
  event: saved(content, index), update: { content, index },
});
const bounded = async (promise, message = "speculative translation never started") => {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 2000);
    })]);
  } finally { clearTimeout(timer); }
};

// A real speculative request must be made before message_saved/done.
{
  const f = await fixture({ split: true, splitMeta: {
    mallangTranslationModelSwitchEnabled: true,
    mallangTranslationModelSwitchRules: [{ connectionId: "marked", markers: ["AAA"] }],
  } });
  let started;
  const firstCall = new Promise(resolve => { started = resolve; });
  f.onTranslate(() => { if (f.calls().length === 1) started(); });
  const response = await f.start([
    event("token", "[rea"),
    event("token", "son]" + "SECRET".repeat(100) + "[/rea"),
    event("token", "son]" + splitFirst + splitTail),
    { event: event("progress", "still generating"), action: () => bounded(firstCall) },
    splitSaved(splitSource), done(),
  ]);
  await response.text();
  assert.equal(f.calls().length, 2);
  const calls = f.calls().map(c => c.body);
  assert.deepEqual(calls.map(c => c.connectionId), ["marked", "marked"]);
  assert.equal(calls[0].systemPrompt, calls[1].systemPrompt);
  assert(calls.every(c => c.text.includes('"마리나라" ↔ "Marinara"')));
  assert(calls.every(c => !c.text.includes("SECRET")));
  assert(calls[0].text.includes(splitFirst));
  assert(calls[1].text.includes(splitTail));
  assert.equal(f.current().extra.translationSource, splitSource);
  assert.equal(f.current().extra.translation, "translated response\n\ntranslated response");
  assert.equal(f.metadata.autoTranslate, true);
  await f.automatic.cleanup();
}

// The native RP cleanup happens before message_saved and done. A completed
// preview must remain translated even while the final API call is pending.
{
  const f = await fixture({ split: true });
  const streamed = "  " + splitFirst.trimEnd() + " \t\n\n" + splitTail + " ";
  let shown, replacementShown, savedShown, started, release;
  const firstShown = new Promise(resolve => { shown = resolve; });
  const replacementPreview = new Promise(resolve => { replacementShown = resolve; });
  const savedPreview = new Promise(resolve => { savedShown = resolve; });
  let reconciledCount = 0;
  const finalStarted = new Promise(resolve => { started = resolve; });
  const finalCall = new Promise(resolve => { release = resolve; });
  let preview;
  f.onPreview(value => {
    preview = value;
    if (value?.completed && !value.reconciled) shown();
    // Each upstream checkpoint blocks the next event until its preceding
    // event has actually reached the extension. Native streams may prefetch.
    if (value?.reconciled && !value.canonical) {
      if (++reconciledCount === 1) replacementShown();
      else if (reconciledCount === 2) savedShown();
    }
  });
  f.onTranslate(() => {
    if (f.calls().length === 2) { started(); return finalCall; }
  });
  const response = await f.start([
    event("token", streamed),
    { event: event("progress", "streaming"), action: () => bounded(firstShown) },
    event("content_replace", splitSource),
    { event: event("progress", "saving"), action: async () => {
      await bounded(replacementPreview, "replacement preview was not reconciled");
      assert.equal(preview.reconciled, true);
      assert.equal(preview.canonical, false);
      assert.equal(preview.text, "translated response\n\n" + splitTail);
    } },
    splitSaved(splitSource),
    { event: event("progress", "postprocessing"), action: async () => {
      await bounded(savedPreview, "saved preview was not reconciled");
      assert.equal(preview.text, "translated response\n\n" + splitTail);
      assert.equal(f.calls().length, 1);
    } },
    done(),
  ]);
  const completion = response.text();
  try {
    await bounded(finalStarted);
    assert.equal(preview.text, "translated response\n\n" + splitTail);
    assert.equal(preview.completed, 1);
    assert.equal(f.calls().length, 2);
  } finally { release(); }
  await completion;
  assert.equal(f.current().extra.translationSource, splitSource);
  assert.equal(f.current().extra.translation, "translated response\n\ntranslated response");
  assert.equal(f.calls().length, 2);
  await f.automatic.cleanup();
}

// Native translation-only mode is learned from existing metadata reads/writes,
// including a generation lease, without another HTTP or model request.
{
  const f = await fixture({ split: true, splitMeta: { translationDisplayOnly: true } });
  const before = f.requests.length;
  assert.equal(f.automatic.translationDisplayOnly("chat-a"), false);
  assert.equal(f.requests.length, before);
  const response = await f.start([splitSaved("Short."), done()]);
  assert.equal(f.automatic.translationDisplayOnly("chat-a"), true);
  assert.equal(f.automatic.translationDisplayOnly("chat-b"), false);
  const beforePatch = f.requests.length;
  const eventCount = f.displayEvents.length;
  await f.managedFetch("/api/chats/chat-a/metadata", {
    method: "PATCH", body: JSON.stringify({ translationDisplayOnly: false }),
  });
  assert.equal(f.automatic.translationDisplayOnly("chat-a"), false);
  assert.equal(f.requests.length, beforePatch + 1);
  assert.equal(f.displayEvents.length, eventCount + 1);
  await f.managedFetch("/api/chats/chat-a/metadata", {
    method: "PATCH", body: JSON.stringify({ translationDisplayOnly: true, autoTranslate: true }),
  });
  assert.equal(f.automatic.translationDisplayOnly("chat-a"), true);
  await response.text();
  assert.equal(f.calls().length, 1);
  assert.equal(f.current().extra.translationSource, "Short.");
  await f.automatic.cleanup();
  assert.equal(f.automatic.translationDisplayOnly("chat-a"), false);
}

// Model a slow final chunk after the upstream SSE has ended. The stock
// visible-tab reader disconnects after 20 seconds of silence. Drive only the
// extension's 10-second transport timer virtually, not the model or network.
for (const cancel of [false, true]) {
  const f = await fixture({ split: true });
  let firstStarted, lastStarted, releaseLast, armed;
  const firstCall = new Promise(resolve => { firstStarted = resolve; });
  const finalCallStarted = new Promise(resolve => { lastStarted = resolve; });
  const lastCall = new Promise(resolve => { releaseLast = resolve; });
  const timerArmed = new Promise(resolve => { armed = resolve; });
  let timerId = 0;
  const timers = new Map();
  const nativeSet = f.box.marinara.setTimeout;
  const nativeClear = f.box.marinara.clearTimeout;
  f.box.marinara.setTimeout = (callback, ms) => {
    if (ms !== 10_000) return nativeSet(callback, ms);
    const id = "tail-" + ++timerId;
    timers.set(id, callback);
    armed();
    return id;
  };
  f.box.marinara.clearTimeout = id => {
    if (!timers.delete(id) && !String(id).startsWith("tail-")) nativeClear(id);
  };
  f.onTranslate(() => {
    if (f.calls().length === 1) firstStarted();
    else { lastStarted(); return lastCall; }
  });
  const response = await f.start([
    event("token", splitSource),
    { event: event("progress", "still generating"), action: () => bounded(firstCall) },
    splitSaved(splitSource), done(),
  ]);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let stream = "";
  try {
    while (!stream.includes('"type":"done"')) {
      const part = await bounded(reader.read());
      assert.equal(part.done, false);
      stream += decoder.decode(part.value);
    }
    let waiting = reader.read();
    await bounded(timerArmed);
    await bounded(finalCallStarted);
    for (let tick = 0; tick < 3; tick++) {
      assert.equal(timers.size, 1);
      const [id, fire] = timers.entries().next().value;
      timers.delete(id);
      fire();
      const part = await bounded(waiting);
      assert.equal(part.done, false);
      assert.equal(decoder.decode(part.value), ": keepalive\n\n");
      assert.equal(f.current().extra.translation, undefined);
      waiting = reader.read();
    }
    assert.equal(f.calls().length, 2, "Keepalive must not issue model requests");
    if (cancel) {
      await reader.cancel();
      assert.equal(timers.size, 0, "Cancel must clear the tail timer");
      releaseLast();
      await waiting;
      await f.automatic.cleanup();
      assert.equal(f.current().extra.translation, undefined, "Explicit cancellation still prevents persistence");
    } else {
      releaseLast();
      for (let part = await bounded(waiting); !part.done; part = await bounded(reader.read()))
        stream += decoder.decode(part.value);
      assert.equal(f.current().extra.translationSource, splitSource);
      assert.equal(f.current().extra.translation, "translated response\n\ntranslated response");
      assert(stream.includes("translated response"), "Publish the saved translation before closing");
      assert.equal(timers.size, 0, "Successful completion must clear the tail timer");
      assert.equal(f.metadata.autoTranslate, true);
    }
  } finally {
    releaseLast();
    await f.automatic.cleanup();
  }
}
console.log("Slow final split: SSE keepalive, persistence, and explicit cancellation passed.");

// Canonical edits reuse only exact successful spans. Changed source is translated once.
{
  const f = await fixture({ split: true });
  let started;
  const firstCall = new Promise(resolve => { started = resolve; });
  f.onTranslate(() => { if (f.calls().length === 1) started(); });
  const changed = "changed paragraph\n\n" + splitTail;
  await (await f.start([
    event("token", splitSource),
    { event: event("progress", "still generating"), action: () => bounded(firstCall) },
    event("content_replace", changed), splitSaved(changed), done(),
  ])).text();
  assert.equal(f.calls().length, 2);
  assert(f.calls()[1].body.text.includes(changed));
  assert.equal(f.current().extra.translationSource, changed);
  await f.automatic.cleanup();
}

// Partial failure preserves successful chunks but never advertises a complete translation.
{
  const f = await fixture({ split: true });
  let started;
  const firstCall = new Promise(resolve => { started = resolve; });
  f.onTranslate(() => {
    if (f.calls().length === 1) started();
    else f.flags({ failTranslation: true });
  });
  await (await f.start([
    event("token", splitSource),
    { event: event("progress", "still generating"), action: () => bounded(firstCall) },
    splitSaved(splitSource), done(),
  ])).text();
  assert.equal(f.calls().length, 2);
  const extra = f.current().extra;
  assert.equal(extra.translation, undefined);
  assert.equal(extra.mallangPartialTranslation.source, splitSource);
  assert.equal(extra.mallangPartialTranslation.chunks.map(c => c.source).join(""), splitSource);
  assert.equal(extra.mallangPartialTranslation.chunks[0].translation, "translated response");
  assert.equal(extra.mallangPartialTranslation.chunks[1].translation, undefined);
  await f.automatic.cleanup();
}

// Short, unsupported and disabled split routes use exactly one final translation.
for (const options of [
  { split: false }, { split: true, legacy: true },
  { split: true, mode: "conversation" },
  { split: true, characterIds: ["a", "b"], splitMeta: { groupChatMode: "individual" } },
  { split: true },
]) {
  const f = await fixture(options);
  const body = options.split && !options.legacy && !options.mode && !options.characterIds ? "Short." : splitSource;
  await (await f.start([event("token", body), splitSaved(body), done()])).text();
  assert.equal(f.calls().length, 1, JSON.stringify(options));
  assert.equal(f.current().extra.translationSource, body);
  await f.automatic.cleanup();
}
console.log("Streaming split SSE integration, frozen prompt, model routing, thinking filter, canonical rewrite, partial failure and fallback cases passed.");

// A persisted partial can be explicitly retried even after automatic
// translation has finished. It never reissues a successful chunk.
async function failedSplitFixture(options = {}) {
  const f = await fixture({ split: true, ...options });
  let started;
  const firstCall = new Promise(resolve => { started = resolve; });
  f.onTranslate(() => {
    if (f.calls().length === 1) started();
    else f.flags({ failTranslation: true });
  });
  await (await f.start([
    event("token", splitSource),
    { event: event("progress", "still generating"), action: () => bounded(firstCall) },
    splitSaved(splitSource), done(),
  ])).text();
  assert.equal(f.calls().length, 2);
  assert.equal(f.current().extra.mallangPartialTranslation.source, splitSource);
  f.flags({ failTranslation: false });
  f.onTranslate(undefined);
  return f;
}
{
  const f = await failedSplitFixture();
  const result = await f.automatic.retryPartial("chat-a", "message", 0, splitSource);
  assert.equal(result.complete, true);
  assert.equal(f.calls().length, 3);
  assert(f.calls()[2].body.text.includes(splitTail));
  assert(!f.calls()[2].body.text.includes(splitFirst));
  assert.equal(f.current().extra.translationSource, splitSource);
  assert.equal(f.current().extra.translation, "translated response\n\ntranslated response");
  assert.equal(f.current().extra.mallangPartialTranslation, null);
  assert(f.partialEvents.some(event => event.kind === "retry"));
  await f.automatic.cleanup();
}
{
  const f = await failedSplitFixture();
  f.flags({ failTranslation: true });
  const result = await f.automatic.retryPartial("chat-a", "message", 0, splitSource);
  assert.equal(result.complete, false);
  assert.equal(f.calls().length, 3);
  assert.equal(f.current().extra.mallangPartialTranslation.chunks[0].translation, "translated response");
  assert.equal(f.current().extra.translation, undefined);
  await f.automatic.cleanup();
}
{
  const f = await failedSplitFixture();
  f.metadata.translationOutputTargetLang = "Korean";
  await assert.rejects(f.automatic.retryPartial("chat-a", "message", 0, splitSource));
  assert.equal(f.calls().length, 2);
  f.metadata.translationOutputTargetLang = "Japanese";
  await assert.rejects(f.automatic.retryPartial("chat-a", "message", 1, splitSource));
  assert.equal(f.calls().length, 2);
  f.onTranslate(() => f.update("edited after retry started"));
  await assert.rejects(f.automatic.retryPartial("chat-a", "message", 0, splitSource));
  assert.equal(f.current().extra.translation, undefined);
  assert.equal(f.calls().length, 3);
  await f.automatic.cleanup();
}
{
  const f = await failedSplitFixture();
  let started, release;
  const waiting = new Promise(resolve => { started = resolve; });
  const delay = new Promise(resolve => { release = resolve; });
  f.onTranslate(async () => { started(); await delay; });
  const retry = f.automatic.retryPartial("chat-a", "message", 0, splitSource);
  await bounded(waiting);
  await assert.rejects(f.automatic.retryPartial("chat-a", "message", 0, splitSource));
  f.automatic.pagehide();
  release();
  await assert.rejects(retry);
  assert.equal(f.calls().length, 3);
  assert.equal(f.current().extra.translation, undefined);
  await f.automatic.cleanup();
}

// The exact last connection is bound to the original message hash. A previous
// marker earlier in the old text must not take precedence on continuation.
{
  const f = await fixture({ split: true, splitMeta: {
    mallangTranslationModelSwitchEnabled: true,
    mallangTranslationModelSwitchRules: [
      { connectionId: "A", markers: ["AAA"] }, { connectionId: "B", markers: ["BBB"] },
    ],
  }, characterIds: ["a", "b"] });
  let started;
  const firstCall = new Promise(resolve => { started = resolve; });
  f.onTranslate(() => { if (f.calls().length === 1) started(); });
  await (await f.start([
    event("token", splitSource),
    { event: event("progress", "still generating"), action: () => bounded(firstCall) },
    splitSaved(splitSource), done(),
  ])).text();
  assert.deepEqual(f.calls().map(c => c.body.connectionId), ["A", "B"]);
  assert.equal(f.current().extra.mallangTranslationModelState.connectionId, "B");
  assert.match(f.current().extra.mallangTranslationModelState.sourceHash, /^[a-f0-9]{64}$/);
  const continued = splitSource + "\n\nNew paragraph.";
  await (await f.start([event("token", "New paragraph."), splitSaved(continued), done()],
    { continueMessageId: "message" })).text();
  assert.equal(f.calls().length, 3);
  assert.equal(f.calls()[2].body.connectionId, "B");
  assert(f.calls()[2].body.text.includes("New paragraph."));
  assert(!f.calls()[2].body.text.includes(splitFirst));
  assert.equal(f.current().extra.translationSource, continued);
  assert.equal(f.current().extra.mallangTranslationModelState.connectionId, "B");
  // A regenerate targets the new swipe and does not inherit the old reply.
  await (await f.start([event("token", "Fresh."), splitSaved("Fresh.", 1), done()],
    { regenerateMessageId: "message" })).text();
  assert.equal(f.calls().length, 4);
  assert.equal(f.calls()[3].body.connectionId, "test-connection");
  assert.equal(f.swipes.get(0).extra.translationSource, continued);
  assert.equal(f.swipes.get(1).extra.translationSource, "Fresh.");
  await f.automatic.cleanup();
}

// Discard/cancel never translates the tail or writes a complete result.
{
  const f = await fixture({ split: true });
  let started;
  const firstCall = new Promise(resolve => { started = resolve; });
  f.onTranslate(() => { if (f.calls().length === 1) started(); });
  await (await f.start([
    event("token", splitSource),
    { event: event("progress", "still generating"), action: () => bounded(firstCall) },
    event("error", "cancelled"),
  ])).text();
  assert.equal(f.calls().length, 1);
  assert.equal(f.current().extra.translation, undefined);
  assert.equal(f.metadata.autoTranslate, true);
  await f.automatic.cleanup();
}
console.log("Explicit partial retries, stale target and duplicate guards, model state inheritance, Merged RP and cancellation passed.");


// The model switch has its own opt-in, independent of split eligibility and
// timing. Whole-message routing must not start speculative calls.
const independentRules = {
  mallangTranslationModelSwitchEnabled: true,
  mallangTranslationModelSwitchRules: [
    { connectionId: "priority", markers: ["🌙"] },
    { connectionId: "secondary", markers: ["☀️"] },
  ],
  translationInputTargetLang: "English",
};
const markedSource = "☀️ then 🌙 response.";
for (const options of [
  { after: false },
  { after: true },
  { mode: "conversation" },
  { characterIds: ["a", "b"], splitMeta: { groupChatMode: "individual" } },
  { split: true, legacy: true },
]) {
  const { splitMeta, ...rest } = options;
  const f = await fixture({ ...rest, splitMeta: { ...independentRules, ...splitMeta } });
  await (await f.start([
    event("token", markedSource.repeat(200)),
    { event: event("progress", "still generating"), action: () => assert.equal(f.calls().length, 0) },
    { event: saved(markedSource), update: { content: markedSource, index: 0 } }, done(),
  ])).text();
  assert.equal(f.calls().length, 1);
  assert.equal(f.calls()[0].body.connectionId, options.legacy ? "test-connection" : "priority");
  assert.equal(f.current().extra.translationSource, markedSource);
  if (!options.legacy) assert.equal(f.current().extra.mallangTranslationModelState.connectionId, "priority");
  await f.automatic.cleanup();
}

// Model switch OFF and empty rules keep the base connection, independently
// of whether streaming split is enabled.
for (const flags of [
  { mallangTranslationModelSwitchEnabled: false },
  { mallangTranslationModelSwitchRules: [] },
  {},
]) {
  const f = await fixture({ split: false, splitMeta: { ...independentRules, ...flags } });
  const text = flags.mallangTranslationModelSwitchEnabled === false || flags.mallangTranslationModelSwitchRules ? markedSource : "No marker.";
  await (await f.start([{ event: saved(text), update: { content: text, index: 0 } }, done()])).text();
  assert.equal(f.calls().length, 1);
  assert.equal(f.calls()[0].body.connectionId, "test-connection");
  await f.automatic.cleanup();
}

// A native manual request contains no message id. Require a known assistant
// source and distinguish input/output signatures; no speculative second model call.
const manualBody = {
  chatId: "chat-a", provider: "ai", connectionId: "test-connection",
  targetLanguage: "Japanese", systemPrompt: "native base {{targetLanguage}}",
};
const manual = async (f, text, overrides = {}, requestObject = false) => {
  const init = { method: "POST", headers: { "Content-Type": "application/json", "x-marinara-csrf": "1" },
    body: JSON.stringify({ ...manualBody, text, ...overrides }) };
  const response = await (requestObject
    ? f.managedFetch(new Request("http://localhost/api/translate", init))
    : f.managedFetch("/api/translate", init));
  assert.equal(response.ok, true);
  await response.json();
  return f.calls().at(-1).body.connectionId;
};
{
  const f = await fixture({ enabled: false, splitMeta: independentRules });
  f.update(markedSource);
  // Existing native metadata read means no extra chat read on subsequent requests.
  await f.managedFetch("/api/chats/chat-a");
  const chatReads = () => f.requests.filter(r => r.url === "/api/chats/chat-a").length;
  const historyReads = () => f.requests.filter(r => r.url === "/api/chats/chat-a/messages").length;
  const before = chatReads();
  assert.equal(await manual(f, markedSource), "priority");
  assert.equal(await manual(f, markedSource, {}, true), "priority");
  assert.equal(chatReads(), before);
  const history = historyReads();
  assert.equal(await manual(f, markedSource, { targetLanguage: "English" }), "test-connection");
  assert.equal(await manual(f, "No marker."), "test-connection");
  assert.equal(historyReads(), history);
  assert.equal(await manual(f, "🌙 unsaved draft"), "test-connection");
  assert.equal(await manual(f, markedSource, { connectionId: "explicit-other" }), "explicit-other");
  f.update("previous original");
  await f.managedFetch("/api/chats/chat-a/metadata", {
    method: "PATCH", body: JSON.stringify({ mallangTranslationModelSwitchRules: [{ connectionId: "priority", markers: ["previous"] }] }),
  });
  assert.equal(await manual(f, "previous original"), "test-connection", "Ambiguous assistant/user source is not routed");
  f.update(markedSource);
  await f.managedFetch("/api/chats/chat-a/metadata", {
    method: "PATCH", body: JSON.stringify({ ...independentRules, mallangTranslationModelSwitchEnabled: false }),
  });
  const disabledReads = historyReads();
  assert.equal(await manual(f, markedSource), "test-connection");
  assert.equal(historyReads(), disabledReads);
  await f.automatic.cleanup();
}
{
  const f = await fixture({ enabled: false, splitMeta: independentRules });
  f.update(markedSource);
  const before = f.requests.filter(r => r.url === "/api/chats/chat-a").length;
  assert.equal(await manual(f, markedSource), "priority");
  assert.equal(f.requests.filter(r => r.url === "/api/chats/chat-a").length, before + 1);
  await f.managedFetch("/api/chats/chat-a/metadata", {
    method: "PATCH", body: JSON.stringify({ translationInputTargetLang: "Japanese", translationInputPrompt: manualBody.systemPrompt }),
  });
  assert.equal(await manual(f, markedSource), "test-connection", "Identical draft/response signature is ambiguous");
  await f.managedFetch("/api/chats/chat-a/metadata", {
    method: "PATCH", body: JSON.stringify({ translationInputPrompt: "input only" }),
  });
  assert.equal(await manual(f, markedSource, { systemPrompt: "input only" }), "test-connection");
  assert.equal(await manual(f, markedSource), "priority");
  await f.automatic.cleanup();
}
// Exercise the actual window.fetch -> controller -> routedFetch chain;
// source matching and contextual assembly share a single history read.
{
  const f = await fixture({ enabled: false, fullRuntime: true,
    splitMeta: { ...independentRules, translationOutputTargetLang: "Korean" } });
  f.update(markedSource);
  await f.managedFetch("/api/chats/chat-a");
  const before = f.requests.filter(r => r.url === "/api/chats/chat-a/messages").length;
  assert.equal(await manual(f, markedSource, { targetLanguage: "Korean" }, true), "priority");
  assert.equal(f.calls().length, 1);
  assert.equal(f.requests.filter(r => r.url === "/api/chats/chat-a/messages").length, before + 1);
  assert(f.calls()[0].body.text.includes("[Previous Context — Reference Only]"));
  assert(f.calls()[0].body.text.endsWith("[Text to Translate]\n" + markedSource + "\n[End Text]"));
  await f.runtimeCleanup();
}
console.log("Independent model switch: whole automatic, manual response, source/direction guards, cache and OFF behavior passed.");

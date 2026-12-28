((marinara) => {
  "use strict";

  if (!marinara?.extension?.id || !marinara?.storage || typeof marinara.onCleanup !== "function") {
    throw new Error("번역 프리셋·단어장은 Marinara Engine 2.4.x 확장 API가 필요합니다.");
  }

  const EXTENSION_LABEL = "번역 프리셋·단어장";
  const ACTIVE_CHAT_KEY = "marinara-active-chat-id";
  const PANEL_ATTRIBUTE = "data-translation-presets-glossary";
  const SYSTEM_PROMPT_MAX = 5000;
  const TRANSLATION_TEXT_MAX = 50000;
  const CONTEXT_MESSAGE_COUNT_DEFAULT = 3;
  const CONTEXT_MESSAGE_COUNT_MIN = 1;
  const CONTEXT_MESSAGE_COUNT_MAX = 10;
  const CONTEXT_SYSTEM_INSTRUCTIONS = MARINARA_TRANSLATION_REFERENCE_PROMPTS.previousContext;
  const { base: BASE_PROMPT, roleplay: ORIGINAL_ROLEPLAY_PROMPT, literaryRoleplay: LITERARY_ROLEPLAY_PROMPT } =
    MARINARA_TRANSLATION_GENERAL_PROMPTS;
  const BUILTIN_PRESETS = Object.freeze([
    Object.freeze({
      id: "builtin-inherit",
      name: "채팅 설정 유지",
      prompt: BASE_PROMPT,
      replace: false,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-roleplay",
      name: "자연스러운 RP",
      prompt: ORIGINAL_ROLEPLAY_PROMPT,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-literary-roleplay",
      name: "범용 문학·RP",
      prompt: LITERARY_ROLEPLAY_PROMPT,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-english-korean",
      name: "영어→한국어 문학·RP",
      prompt: MARINARA_TRANSLATION_LITERARY_PROMPTS.legacy.english,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-chinese-korean",
      name: "중국어→한국어 문학·RP",
      prompt: MARINARA_TRANSLATION_LITERARY_PROMPTS.legacy.chinese,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-japanese-korean",
      name: "일본어→한국어 문학·RP",
      prompt: MARINARA_TRANSLATION_LITERARY_PROMPTS.legacy.japanese,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-bilingual-dialogue-korean",
      name: "원문 대사 병기·한국어 RP",
      prompt: MARINARA_TRANSLATION_BILINGUAL_PROMPTS.legacy,
      replace: true,
      builtin: true,
    }),
  ]);
  const V2_PRESETS = [
    {
      id: "builtin-english-korean-v2",
      legacyId: "builtin-english-korean",
      sourceId: "custom-6d2179ba-aa61-443d-b4d0-2871f3b71dd4",
      name: "영어→한국어 문학·RP v2",
      prompt: MARINARA_TRANSLATION_LITERARY_PROMPTS.v2.english,
      replace: true,
      builtin: true,
    },
    {
      id: "builtin-japanese-korean-v2",
      legacyId: "builtin-japanese-korean",
      sourceId: "custom-50681179-369c-47e6-8aa0-c784d6b4f4c4",
      name: "일본어→한국어 문학·RP v2",
      prompt: MARINARA_TRANSLATION_LITERARY_PROMPTS.v2.japanese,
      replace: true,
      builtin: true,
    },
    {
      id: "builtin-chinese-korean-v2",
      legacyId: "builtin-chinese-korean",
      sourceId: "custom-bb53f4d1-e48e-4458-855b-36aeed276cf7",
      name: "중국어→한국어 문학·RP v2",
      prompt: MARINARA_TRANSLATION_LITERARY_PROMPTS.v2.chinese,
      replace: true,
      builtin: true,
    },
    {
      id: "builtin-bilingual-dialogue-korean-v2",
      legacyId: "builtin-bilingual-dialogue-korean",
      sourceId: "custom-05aa88b0-9167-4567-8eb0-bd55007c1669",
      name: "원문 대사 병기·한국어 RP v2",
      prompt: MARINARA_TRANSLATION_BILINGUAL_PROMPTS.v2,
      replace: true,
      builtin: true,
    },
  ];
  const ADDITIONAL_BUILTIN_PRESETS = Object.freeze([
    Object.freeze({
      id: "builtin-english-paraphrase-korean",
      name: "영어→한국어 의역·문학·RP",
      prompt: MARINARA_TRANSLATION_PARAPHRASE_PROMPTS.english,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-english-source-style-korean",
      name: "영어→영문학 번역체·RP",
      prompt: MARINARA_TRANSLATION_SOURCE_STYLE_PROMPTS.english,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-chinese-paraphrase-korean",
      name: "중국어→한국어 의역·문학·RP",
      prompt: MARINARA_TRANSLATION_PARAPHRASE_PROMPTS.chinese,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-literary-roleplay-input",
      name: "문학·RP·3인칭 지문 인풋용",
      prompt: MARINARA_TRANSLATION_INPUT_PROMPTS.literaryRoleplay,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-literary-roleplay-input-bilingual-dialogue",
      name: "문학·RP·3인칭 지문 인풋용 대사 병기",
      prompt: MARINARA_TRANSLATION_INPUT_PROMPTS.bilingualDialogue,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-english-paraphrase-korean-v2",
      name: "영어→한국어 의역·문학·RP v2",
      prompt: MARINARA_TRANSLATION_PARAPHRASE_V2_PROMPTS.english,
      replace: true,
      builtin: true,
    }),
    Object.freeze({
      id: "builtin-chinese-paraphrase-korean-v2",
      name: "중국어→한국어 의역·문학·RP v2",
      prompt: MARINARA_TRANSLATION_PARAPHRASE_V2_PROMPTS.chinese,
      replace: true,
      builtin: true,
    }),
  ]);
  const BUILTIN_PRESET_ORDER = new Map([
    "builtin-inherit",
    "builtin-roleplay",
    "builtin-literary-roleplay",
    "builtin-literary-roleplay-input",
    "builtin-literary-roleplay-input-bilingual-dialogue",
    "builtin-english-korean",
    "builtin-english-korean-v2",
    "builtin-english-paraphrase-korean",
    "builtin-english-paraphrase-korean-v2",
    "builtin-english-source-style-korean",
    "builtin-chinese-korean",
    "builtin-chinese-korean-v2",
    "builtin-chinese-paraphrase-korean",
    "builtin-chinese-paraphrase-korean-v2",
    "builtin-japanese-korean",
    "builtin-japanese-korean-v2",
    "builtin-bilingual-dialogue-korean",
    "builtin-bilingual-dialogue-korean-v2",
  ].map((id, index) => [id, index]));
  const LEGACY_VOICE_INSTRUCTION_START = "[Translation Tools: Character Voice Instructions]";
  const LEGACY_VOICE_INSTRUCTION_END = "[/Translation Tools: Character Voice Instructions]";
  const DEFAULT_SCOPE = Object.freeze({
    glossary: "",
    freeContextEnabled: false,
    freeContext: "",
    incomingVoiceEnabled: false,
    incomingVoicePrompt: "",
    contextEnabled: false,
    contextIncludeOriginal: true,
    contextIncludeTranslation: true,
    contextIncludeUserInput: false,
    contextMessageCount: CONTEXT_MESSAGE_COUNT_DEFAULT,
    translateAfterPostProcessing: false,
    outgoingPresetId: "builtin-inherit",
    incomingPresetId: "builtin-inherit",
    outgoingOriginalPrompt: "",
    incomingOriginalPrompt: "",
  });

  const originalFetch = window.fetch;
  const forms = new Set();
  let storedConfig = null;
  let sharedGlossaries = null;
  let autoImportSharedGlossaries = false;
  const pendingGlossaryCollections = new Set();
  let configWriteQueue = Promise.resolve();
  let presetDeletionPending = false;
  let activeChatId = readActiveChatId();
  let chatGeneration = 0;
  let injectQueued = false;
  let translationLimitNotice = null;
  let branchCopyNotice = null;

  class TranslationLimitError extends Error {
    constructor(field, length, limit) {
      const label = field === "systemPrompt" ? "시스템 프롬프트" : "번역 본문과 참고 블록";
      super(`${label} ${length.toLocaleString()}자가 ${limit.toLocaleString()}자 제한을 초과하여 번역을 중단했습니다. 지침이나 참고 정보의 길이를 줄여 주세요. 내용은 잘라내지 않았습니다.`);
      this.field = field;
      this.length = length;
      this.limit = limit;
    }
  }

  function showTranslationLimitError(message) {
    if (typeof document === "undefined" || !document.body) return;
    translationLimitNotice?.remove();
    const notice = document.createElement("div");
    notice.className = "tpg-limit-notice";
    notice.setAttribute("role", "alert");
    const text = document.createElement("span");
    text.textContent = message;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "닫기";
    close.addEventListener("click", () => notice.remove());
    notice.append(text, close);
    document.body.append(notice);
    translationLimitNotice = notice;
  }

  function readActiveChatId() {
    try {
      const value = localStorage.getItem(ACTIVE_CHAT_KEY);
      return typeof value === "string" && value.trim() ? value.trim() : null;
    } catch {
      return null;
    }
  }

  function newPresetId() {
    try {
      return `custom-${crypto.randomUUID()}`;
    } catch {
      return `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    }
  }

  function normalizePresets(value, state = storedConfig) {
    const upgraded = state?.presetV2Updated === true;
    const removeLegacy = upgraded && state?.keepLegacyPresets !== true;
    const legacyIds = new Set(V2_PRESETS.map((p) => p.legacyId));
    const presets = BUILTIN_PRESETS.filter((p) => !removeLegacy || !legacyIds.has(p.id)).map((p) => ({ ...p }));
    if (upgraded) presets.push(...V2_PRESETS.map((p) => ({ ...p })));
    presets.push(...ADDITIONAL_BUILTIN_PRESETS.map((p) => ({ ...p })));
    presets.sort((a, b) =>
      (BUILTIN_PRESET_ORDER.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
      (BUILTIN_PRESET_ORDER.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
    const reservedIds = new Set([...BUILTIN_PRESETS, ...V2_PRESETS, ...ADDITIONAL_BUILTIN_PRESETS].map((p) => p.id));
    const ids = new Set(presets.map((preset) => preset.id));
    if (!Array.isArray(value)) return presets;
    for (const item of value) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const prompt = typeof item.prompt === "string" ? item.prompt : "";
      if (!id || ids.has(id) || reservedIds.has(id) || !name || !prompt.trim()) continue;
      if (upgraded && V2_PRESETS.some((p) => p.sourceId === id && p.name === name && p.prompt === prompt)) continue;
      ids.add(id);
      presets.push({ id, name, prompt, replace: true, builtin: false });
    }
    return presets;
  }

  function normalizeScope(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const rawContextMessageCount = Number.parseInt(String(source.contextMessageCount ?? ""), 10);
    const contextMessageCount = Number.isFinite(rawContextMessageCount)
      ? Math.min(CONTEXT_MESSAGE_COUNT_MAX, Math.max(CONTEXT_MESSAGE_COUNT_MIN, rawContextMessageCount))
      : CONTEXT_MESSAGE_COUNT_DEFAULT;
    return {
      glossary: typeof source.glossary === "string" ? source.glossary : "",
      freeContextEnabled: source.freeContextEnabled === true,
      freeContext: typeof source.freeContext === "string" ? source.freeContext : "",
      incomingVoiceEnabled: source.incomingVoiceEnabled === true,
      incomingVoicePrompt: typeof source.incomingVoicePrompt === "string" ? source.incomingVoicePrompt : "",
      contextEnabled: source.contextEnabled === true,
      contextIncludeOriginal: source.contextIncludeOriginal !== false,
      contextIncludeTranslation: source.contextIncludeTranslation !== false,
      contextIncludeUserInput: source.contextIncludeUserInput === true,
      contextMessageCount,
      translateAfterPostProcessing: source.translateAfterPostProcessing === true,
      outgoingPresetId: typeof source.outgoingPresetId === "string" ? source.outgoingPresetId : "builtin-inherit",
      incomingPresetId: typeof source.incomingPresetId === "string" ? source.incomingPresetId : "builtin-inherit",
      outgoingOriginalPrompt:
        typeof source.outgoingOriginalPrompt === "string" ? source.outgoingOriginalPrompt : "",
      incomingOriginalPrompt:
        typeof source.incomingOriginalPrompt === "string" ? source.incomingOriginalPrompt : "",
    };
  }

  function normalizeStoredConfig(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const presets = normalizePresets(source.presets, source);
    const chats = {};
    if (source.chats && typeof source.chats === "object" && !Array.isArray(source.chats)) {
      for (const [chatId, scope] of Object.entries(source.chats)) {
        if (chatId) chats[chatId] = normalizeScope(scope);
      }
    }
    return {
      schemaVersion: 1,
      presetV2Updated: source.presetV2Updated === true,
      keepLegacyPresets: source.presetV2Updated === true && source.keepLegacyPresets === true,
      presets,
      defaults: normalizeScope(source.defaults),
      chats,
    };
  }

  function normalizeSharedGlossaries(value) {
    const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const characters = Object.create(null);
    if (source.characters && typeof source.characters === "object" && !Array.isArray(source.characters)) {
      for (const [id, glossary] of Object.entries(source.characters)) {
        if (id && typeof glossary === "string") characters[id] = glossary;
      }
    }
    return { schemaVersion: 1, global: typeof source.global === "string" ? source.global : "", characters };
  }

  function saveSharedGlossary(characterId, glossary, expected) {
    const operation = configWriteQueue.catch(() => undefined).then(async () => {
      const storage = await marinara.storage.get();
      const raw = storage?.sharedGlossaries;
      if (raw?.schemaVersion != null && raw.schemaVersion !== 1) throw new Error("Unsupported shared glossary version");
      const next = normalizeSharedGlossaries(raw);
      const current = characterId === null ? next.global : next.characters[characterId] ?? "";
      if (expected !== undefined && current !== expected && current !== glossary) {
        const error = new Error("다른 편집창에서 단어장이 변경되었습니다. 최신 내용을 확인하세요.");
        error.sharedGlossaryConflict = true;
        error.currentGlossary = current;
        throw error;
      }
      if (current === glossary) {
        sharedGlossaries = next;
        return sharedGlossaries;
      }
      if (characterId === null) next.global = glossary;
      else if (typeof characterId === "string" && characterId) {
        if (glossary) next.characters[characterId] = glossary;
        else delete next.characters[characterId];
      } else throw new Error("Invalid character ID");
      const saved = await marinara.storage.patch({ sharedGlossaries: next });
      sharedGlossaries = normalizeSharedGlossaries(saved?.sharedGlossaries ?? next);
      return sharedGlossaries;
    });
    configWriteQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  function currentScope(config = storedConfig, chatId = activeChatId) {
    if (!config) return { ...DEFAULT_SCOPE };
    return { ...(chatId && config.chats[chatId] ? config.chats[chatId] : config.defaults) };
  }

  function parseGlossary(raw) {
    const pairs = [];
    for (const line of raw.split(/\r?\n/u)) {
      const separator = line.indexOf("=");
      if (separator < 1) continue;
      const left = line.slice(0, separator).trim();
      const right = line.slice(separator + 1).trim();
      if (left && right) pairs.push({ left, right });
    }
    return pairs;
  }

  function glossarySection(raw, sourceText, targetLanguage) {
    const pairs = parseGlossary(raw);
    if (!pairs.length) return "";
    const exact = [];
    const bidirectional = [];
    for (const pair of pairs) {
      const hasLeft = sourceText.includes(pair.left);
      const hasRight = sourceText.includes(pair.right);
      if (hasLeft && !hasRight) exact.push(`"${pair.left}" → "${pair.right}"`);
      else if (hasRight && !hasLeft) exact.push(`"${pair.right}" → "${pair.left}"`);
      else bidirectional.push(`"${pair.left}" ↔ "${pair.right}"`);
    }
    return MARINARA_TRANSLATION_REFERENCE_RENDERERS.glossary(targetLanguage, exact, bidirectional);
  }

  function freeContextSection(raw) {
    const context = raw.trim();
    if (!context) return "";
    const escaped = escapeContextValue(context);
    return MARINARA_TRANSLATION_REFERENCE_RENDERERS.freeContext(escaped);
  }

  function buildSystemPrompt(body, hasContext = false, scope = currentScope(), hasGlossary = false) {
    const existing = typeof body.systemPrompt === "string" ? body.systemPrompt.trim() : "";
    let base = existing || BASE_PROMPT;
    let voice = "";
    if (scope.incomingVoiceEnabled && scope.incomingVoicePrompt.trim()) {
      const section = MARINARA_TRANSLATION_REFERENCE_RENDERERS.characterVoice(scope.incomingVoicePrompt.trim());
      if (base.endsWith(section)) {
        base = base.slice(0, -section.length).trimEnd();
        voice = section;
      }
    }
    const sections = [base];
    if (hasGlossary) sections.push(MARINARA_TRANSLATION_REFERENCE_PROMPTS.glossary);
    const freeContext = freeContextSection(scope.freeContextEnabled ? scope.freeContext : "");
    if (freeContext) sections.push(freeContext);
    if (voice) sections.push(voice);
    if (hasContext) sections.push(CONTEXT_SYSTEM_INSTRUCTIONS);
    const prompt = sections.filter(Boolean).join("\n\n");
    if (prompt.length > SYSTEM_PROMPT_MAX) {
      throw new TranslationLimitError("systemPrompt", prompt.length, SYSTEM_PROMPT_MAX);
    }
    return prompt;
  }

  function requestUrl(input) {
    if (typeof input === "string") return input;
    if (typeof URL !== "undefined" && input instanceof URL) return input.href;
    if (typeof Request !== "undefined" && input instanceof Request) return input.url;
    return "";
  }

  function requestMethod(input, init) {
    if (init?.method) return String(init.method).toUpperCase();
    if (typeof Request !== "undefined" && input instanceof Request) return input.method.toUpperCase();
    return "GET";
  }

  function requestPathname(input) {
    try {
      return new URL(requestUrl(input), window.location.href).pathname.replace(/\/+$/u, "");
    } catch {
      return "";
    }
  }

  function requestHeaders(input, init) {
    if (init?.headers) return new Headers(init.headers);
    if (typeof Request !== "undefined" && input instanceof Request) return new Headers(input.headers);
    return new Headers();
  }

  function parseMessageExtra(value) {
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
    if (typeof value !== "string" || !value.trim()) return {};
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function escapeContextValue(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  function formatContextMessage(message, scope) {
    const content = typeof message?.content === "string" ? message.content : "";
    const extra = parseMessageExtra(message?.extra);
    const storedTranslation = typeof extra.translation === "string" ? extra.translation : "";
    const translationSource = typeof extra.translationSource === "string" ? extra.translationSource : "";
    const translation = storedTranslation && (!translationSource || translationSource === content)
      ? storedTranslation
      : "";
    const parts = [];
    if (scope.contextIncludeOriginal && content) {
      parts.push(`<original>${escapeContextValue(content)}</original>`);
    }
    if (scope.contextIncludeTranslation && translation) {
      parts.push(`<translation>${escapeContextValue(translation)}</translation>`);
    }
    if (!parts.length) return "";
    return `<message role="${message.role}">\n${parts.join("\n")}\n</message>`;
  }

  function messagesUrl(input, chatId) {
    const url = new URL(requestUrl(input), window.location.href);
    url.pathname = url.pathname.replace(
      /\/api\/translate\/?$/u,
      `/api/chats/${encodeURIComponent(chatId)}/messages`,
    );
    url.search = "";
    url.hash = "";
    return url.href;
  }

  function configuredPrompt(scope, direction) {
    const presetId = direction === "incoming" ? scope.incomingPresetId : scope.outgoingPresetId;
    const preset = storedConfig?.presets.find((candidate) => candidate.id === presetId);
    const original = direction === "incoming" ? scope.incomingOriginalPrompt : scope.outgoingOriginalPrompt;
    const base = preset?.replace ? preset.prompt : original;
    return direction === "incoming"
      ? composeIncomingPrompt(base, scope.incomingVoiceEnabled, scope.incomingVoicePrompt).trim()
      : base.trim();
  }

  function isIncomingTranslation(body, scope) {
    const requestPrompt = typeof body.systemPrompt === "string" ? body.systemPrompt.trim() : "";
    const incomingPrompt = configuredPrompt(scope, "incoming");
    const outgoingPrompt = configuredPrompt(scope, "outgoing");
    if (requestPrompt && requestPrompt === incomingPrompt && requestPrompt !== outgoingPrompt) return true;
    if (requestPrompt && requestPrompt === outgoingPrompt && requestPrompt !== incomingPrompt) return false;
    const target = typeof body.targetLanguage === "string" ? body.targetLanguage.trim().toLowerCase() : "";
    return target === "korean" || target === "ko" || target === "ko-kr" || target === "한국어";
  }

  async function buildContextualText(input, init, body, scope, context = {}, glossary = "") {
    const chatId = context.chatId ?? activeChatId;
    const glossaryPrefix = glossary ? `${glossary}\n\n` : "";
    const referenceText = glossary ? `${glossaryPrefix}[Text to Translate]\n${body.text}\n[End Text]` : body.text;
    if (referenceText.length > TRANSLATION_TEXT_MAX) {
      throw new TranslationLimitError("text", referenceText.length, TRANSLATION_TEXT_MAX);
    }
    if (
      !scope.contextEnabled ||
      (!scope.contextIncludeOriginal && !scope.contextIncludeTranslation) ||
      !chatId
    ) {
      return { text: referenceText, hasContext: false };
    }
    if (!(context.incoming ?? isIncomingTranslation(body, scope)) && !scope.contextIncludeUserInput) {
      return { text: referenceText, hasContext: false };
    }
    try {
      let messages = context.historyRows;
      if (!Array.isArray(messages)) {
        const response = await originalFetch.call(window, messagesUrl(input, chatId), {
          method: "GET",
          headers: requestHeaders(input, init),
        });
        if (!response.ok) throw new Error(`상태 코드 ${response.status}`);
        const payload = await response.json();
        messages = Array.isArray(payload) ? payload : Array.isArray(payload?.messages) ? payload.messages : [];
      }
      const eligible = messages.filter(
        (message) =>
          (message?.role === "user" || message?.role === "assistant") &&
          typeof message.content === "string",
      );
      let targetIndex = -1;
      for (let index = eligible.length - 1; index >= 0; index -= 1) {
        if (context.messageId ? eligible[index].id === context.messageId : eligible[index].content === body.text) {
          targetIndex = index;
          break;
        }
      }
      const previous = (targetIndex >= 0 ? eligible.slice(0, targetIndex) : eligible)
        .slice(-scope.contextMessageCount);
      const prefix = `${glossaryPrefix}[Previous Context — Reference Only]\n\n`;
      const suffix = `\n\n[Text to Translate]\n${body.text}\n[End Text]`;
      let remaining = TRANSLATION_TEXT_MAX - prefix.length - suffix.length;
      const formatted = [];
      for (let index = previous.length - 1; index >= 0; index -= 1) {
        const block = formatContextMessage(previous[index], scope);
        if (!block) continue;
        const cost = block.length + (formatted.length ? 2 : 0);
        if (cost > remaining) continue;
        formatted.unshift(block);
        remaining -= cost;
      }
      if (!formatted.length) return { text: referenceText, hasContext: false };
      return { text: `${prefix}${formatted.join("\n\n")}${suffix}`, hasContext: true };
    } catch (error) {
      marinara.log.warn(`${EXTENSION_LABEL}: 이전 대화 Context를 불러오지 못해 기존 방식으로 번역합니다.`, error);
      return { text: referenceText, hasContext: false };
    }
  }

  function initializeCreatedChatGlossary(chat) {
    const operation = configWriteQueue.catch(() => undefined).then(async () => {
      const storage = await marinara.storage.get();
      if (storage?.shell?.autoImportSharedGlossaries !== true) return false;
      const current = normalizeStoredConfig(storage?.config ?? storedConfig);
      const raw = storage.sharedGlossaries;
      if (raw?.schemaVersion != null && raw.schemaVersion !== 1) throw new Error("지원하지 않는 공용 단어장 버전입니다.");
      const scope = currentScope(current, chat.id);
      const merged = importSharedGlossaries(scope.glossary, normalizeSharedGlossaries(raw), chat.characterIds);
      if (!merged.count) return false;
      const next = normalizeStoredConfig({ ...current, chats: { ...current.chats, [chat.id]: { ...scope, glossary: merged.text } } });
      const saved = await marinara.storage.patch({ config: next });
      storedConfig = normalizeStoredConfig(saved?.config ?? next);
      return true;
    });
    configWriteQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  function sameStoredValue(left, right) {
    if (left === right) return true;
    if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length &&
      keys.every((key) => Object.hasOwn(right, key) && sameStoredValue(left[key], right[key]));
  }

  // 분기는 새 채팅 ID를 받으므로, 채팅별 번역 설정이 있으면 새 ID에도 둔다.
  // 저장 큐는 이 탭의 쓰기만 줄 세운다. 다른 탭·클라이언트의 동시 저장은 막지 못한다.
  function copyBranchScope(fromId, toId) {
    const operation = configWriteQueue.catch(() => undefined).then(async () => {
      const storage = await marinara.storage.get();
      const current = normalizeStoredConfig(storage?.config ?? storedConfig);
      if (!Object.hasOwn(current.chats, fromId) || Object.hasOwn(current.chats, toId)) return false;
      const next = normalizeStoredConfig({ ...current, chats: { ...current.chats, [toId]: { ...current.chats[fromId] } } });
      await marinara.storage.patch({ config: next });
      storedConfig = next;
      // PATCH 응답이 아니라 다시 읽은 값으로, 새 분기 설정 전체와 기존 채팅 설정을 확인한다.
      const reread = (await marinara.storage.get())?.config;
      storedConfig = normalizeStoredConfig(reread ?? {});
      if (!Object.entries(next.chats).every(([chatId, scope]) => sameStoredValue(reread?.chats?.[chatId], scope)))
        throw new Error("저장한 분기 번역 설정이 다시 읽은 값과 다릅니다.");
      return true;
    });
    configWriteQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  // 분기 직후에는 화면이 바뀌고 다른 번역 오류가 뜰 수 있어, 닫기를 누를 때까지 따로 남긴다.
  function showBranchCopyFailure() {
    branchCopyNotice?.remove();
    const notice = document.createElement("div");
    notice.className = "tpg-limit-notice tpg-branch-notice";
    notice.setAttribute("role", "alert");
    const text = document.createElement("span");
    text.textContent = "분기는 만들었지만 번역 설정 복사를 확인하지 못했습니다. 새 분기의 채팅 설정을 확인해 주세요.";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "닫기";
    close.addEventListener("click", () => {
      notice.remove();
      if (branchCopyNotice === notice) branchCopyNotice = null;
    });
    notice.append(text, close);
    branchCopyNotice = notice;
    keepBranchCopyNotice();
  }

  function keepBranchCopyNotice() {
    if (branchCopyNotice && !branchCopyNotice.isConnected) document.body?.append(branchCopyNotice);
  }

  const pendingNewGlossaries = new Map();

  async function finishNewGlossary(id) {
    const pending = pendingNewGlossaries.get(id);
    if (!pending) return;
    if (!pending.operation) {
      pending.operation = initializeCreatedChatGlossary({ id, characterIds: pending.characterIds })
        .then(() => { if (pendingNewGlossaries.get(id) === pending) pendingNewGlossaries.delete(id); })
        .catch(error => {
          pending.operation = null;
          marinara.log.warn("신규 채팅 단어장 불러오기 실패", error);
          showTranslationLimitError("채팅 단어장을 불러오지 못했습니다. 채팅 설정에서 직접 불러와 주세요.");
        });
    }
    await pending.operation;
  }

  async function routedFetch(input, init, context) {
    const method = requestMethod(input, init);
    const pathname = requestPathname(input);
    const sameOrigin = new URL(requestUrl(input), window.location.href).origin === new URL(window.location.href).origin;
    if (sameOrigin && pathname === "/api/chats" && method === "POST") {
      const response = await originalFetch.call(window, input, init);
      if (response.ok) {
        try {
          const chat = await response.clone().json();
          if (typeof chat?.id === "string" && chat.id && Array.isArray(chat.characterIds) &&
              chat.characterIds.every(id => typeof id === "string" && id)) {
            if (chat.characterIds.length) await initializeCreatedChatGlossary(chat);
            else pendingNewGlossaries.set(chat.id, { characterIds: [], operation: null });
          }
        } catch (error) {
          marinara.log.warn("신규 채팅 단어장 불러오기 실패", error);
          showTranslationLimitError("채팅은 생성됐지만 단어장을 불러오지 못했습니다. 채팅 설정에서 직접 불러와 주세요.");
        }
      }
      return response;
    }
    const branchSource = sameOrigin && method === "POST" && pathname.match(/^\/api\/chats\/([^/]+)\/branch$/);
    if (branchSource) {
      const response = await originalFetch.call(window, input, init);
      if (response.ok) {
        try {
          const chat = await response.clone().json();
          if (typeof chat?.id === "string" && chat.id) await copyBranchScope(decodeURIComponent(branchSource[1]), chat.id);
        } catch (error) {
          marinara.log.warn("분기 번역 설정 복사 실패", error);
          try { showBranchCopyFailure(); } catch { /* 안내를 못 띄워도 분기는 성공이다. */ }
        }
      }
      return response;
    }
    if (sameOrigin && pendingNewGlossaries.size) {
      const match = pathname.match(/^\/api\/chats\/([^/]+)(?:\/(metadata|messages))?$/);
      const id = match && decodeURIComponent(match[1]);
      const pending = id && pendingNewGlossaries.get(id);
      if (pending && method === "POST" && match[2] === "messages") await finishNewGlossary(id);
      if (pending && ((method === "PATCH" && match[2] !== "messages") || (method === "DELETE" && !match[2]))) {
        const response = await originalFetch.call(window, input, init);
        if (response.ok) {
          if (method === "DELETE") pendingNewGlossaries.delete(id);
          else {
            try {
              const chat = await response.clone().json();
              if (Array.isArray(chat.characterIds) && chat.characterIds.every(value => typeof value === "string" && value)) {
                pending.characterIds = chat.characterIds;
              }
              const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : "");
              const body = typeof raw === "string" ? JSON.parse(raw || "{}") : {};
              if (match[2] === "metadata" && body.conversationSetupComplete === true) await finishNewGlossary(id);
            } catch (error) {
              marinara.log.warn("신규 채팅 설정 확인 실패", error);
            }
          }
        }
        return response;
      }
      if (method === "POST" && pathname === "/api/generate") {
        try {
          const raw = init?.body ?? (input instanceof Request ? await input.clone().text() : "");
          const body = typeof raw === "string" ? JSON.parse(raw || "{}") : {};
          if (typeof body.chatId === "string") await finishNewGlossary(body.chatId);
        } catch (error) {
          marinara.log.warn("신규 채팅 생성 확인 실패", error);
        }
      }
    }
    if (!pathname.endsWith("/api/translate") || method !== "POST") {
      return originalFetch.call(window, input, init);
    }
    try {
      const fromInit = init && Object.prototype.hasOwnProperty.call(init, "body");
      const rawBody = fromInit
        ? typeof init.body === "string"
          ? init.body
          : null
        : typeof Request !== "undefined" && input instanceof Request
          ? await input.clone().text()
          : null;
      if (!rawBody) return originalFetch.call(window, input, init);
      const body = JSON.parse(rawBody);
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        typeof body.text !== "string" ||
        typeof body.targetLanguage !== "string"
      ) {
        return originalFetch.call(window, input, init);
      }
      if (body.provider !== "ai") return originalFetch.call(window, input, init);
      const currentConnectionId = typeof body.connectionId === "string" ? body.connectionId.trim() : "";
      const scope = context?.chatId ? currentScope(storedConfig, context.chatId) : currentScope();
      const glossary = glossarySection(scope.glossary, body.text, body.targetLanguage);
      const contextual = await buildContextualText(input, init, body, scope, context, glossary);
      const rewrittenBody = JSON.stringify({
        ...body,
        text: contextual.text,
        systemPrompt: buildSystemPrompt(body, contextual.hasContext, scope, !!glossary),
      });
      if (fromInit) return originalFetch.call(window, input, { ...init, body: rewrittenBody });
      return originalFetch.call(window, new Request(input, { ...init, body: rewrittenBody }));
    } catch (error) {
      if (error instanceof TranslationLimitError) {
        marinara.log.warn(`${EXTENSION_LABEL}: ${error.message}`);
        showTranslationLimitError(error.message);
        if (!context?.chatId || context.chatId === activeChatId) {
          for (const form of forms) if (form.isConnected) setStatus(form, error.message, "error");
        }
        return new Response(JSON.stringify({ error: error.message, code: "TRANSLATION_TOOLS_LIMIT_EXCEEDED", field: error.field, length: error.length, limit: error.limit }), {
          status: 422, headers: { "Content-Type": "application/json" },
        });
      }
      marinara.log.warn(`${EXTENSION_LABEL}: 번역 요청을 수정하지 못해 원래 요청을 사용합니다.`, error);
      return originalFetch.call(window, input, init);
    }
  }

  function queueConfigWrite(buildNextConfig, refreshForms) {
    const operation = configWriteQueue.catch(() => undefined).then(async () => {
      const current = normalizeStoredConfig(storedConfig);
      const normalized = normalizeStoredConfig(buildNextConfig(current));
      const saved = await marinara.storage.patch({ config: normalized });
      storedConfig = normalizeStoredConfig(saved?.config ?? normalized);
      if (refreshForms) populateAllForms();
      return storedConfig;
    });
    configWriteQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  async function saveConfig(nextConfig) {
    await queueConfigWrite((current) => {
      let next = normalizeStoredConfig(nextConfig);
      if (current.presetV2Updated) next = upgradePresetConfig(next, current.keepLegacyPresets);
      return next;
    }, true);
  }

  function setStatus(form, message, kind = "info") {
    const status = form.querySelector("[data-tpg-status]");
    if (!status) return;
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function syncUpgradeControls(form) {
    const upgraded = storedConfig?.presetV2Updated === true;
    const choosing = form._choosingUpgrade === true;
    form.querySelector('[data-tpg-upgrade]').hidden = upgraded || choosing;
    form.querySelector('[data-tpg-remove-legacy]').hidden = !upgraded || !storedConfig.keepLegacyPresets;
    form.querySelector('[data-tpg-upgrade-choice]').hidden = !choosing;
    for (const selector of ['[data-tpg-upgrade]', '[data-tpg-remove-legacy]']) {
      form.querySelector(selector).disabled = !!form._upgrading || !!form._creatingPresetId || !!form._editingPresetId;
    }
  }

  function upgradePresetConfig(config, keepLegacy) {
    const next = normalizeStoredConfig(config);
    if (next.presetV2Updated && !next.keepLegacyPresets) keepLegacy = false;
    next.presetV2Updated = true;
    next.keepLegacyPresets = keepLegacy;
    const remap = new Map();
    for (const preset of V2_PRESETS) {
      const custom = next.presets.find((p) => p.id === preset.sourceId);
      if (custom?.name === preset.name && custom.prompt === preset.prompt) remap.set(custom.id, preset.id);
      if (!keepLegacy) remap.set(preset.legacyId, preset.id);
    }
    for (const scope of [next.defaults, ...Object.values(next.chats)]) {
      for (const key of ['outgoingPresetId', 'incomingPresetId']) scope[key] = remap.get(scope[key]) || scope[key];
    }
    return normalizeStoredConfig(next);
  }

  async function updatePresetCatalog(form, keepLegacy) {
    if (form._upgrading) return;
    form._upgrading = true;
    form._choosingUpgrade = false;
    syncUpgradeControls(form);
    try {
      await queueConfigWrite((current) => upgradePresetConfig(current, keepLegacy), false);
      for (const target of forms) {
        if (!target.isConnected) continue;
        target._choosingUpgrade = false;
        const selected = {};
        for (const key of ['outgoingPresetId', 'incomingPresetId']) {
          const id = target.elements.namedItem(key).value;
          const replacement = V2_PRESETS.find((p) => (!storedConfig.keepLegacyPresets && p.legacyId === id) ||
            (p.sourceId === id && !storedConfig.presets.some((item) => item.id === id)));
          selected[key] = replacement?.id || id;
        }
        target._presets = normalizePresets(target._presets);
        populatePresetSelects(target, target.elements.namedItem('managePresetId').value, selected);
        syncUpgradeControls(target);
      }
      setStatus(form, '프리셋 목록을 업데이트했습니다.', 'success');
    } catch (error) {
      setStatus(form, error instanceof Error ? error.message : '업데이트하지 못했습니다.', 'error');
    } finally {
      form._upgrading = false;
      syncUpgradeControls(form);
    }
  }

  function syncPresetEditor(form) {
    syncUpgradeControls(form);
    const presetSelect = form.elements.namedItem("managePresetId");
    const nameInput = form.elements.namedItem("presetName");
    const promptInput = form.elements.namedItem("presetPrompt");
    const deleteButton = form.querySelector("[data-tpg-delete]");
    const addButton = form.querySelector("[data-tpg-add]");
    const cancelButton = form.querySelector("[data-tpg-cancel]");
    const editor = form.querySelector("[data-tpg-preset-editor]");
    const preset = form._presets.find((candidate) => candidate.id === presetSelect.value) ?? form._presets[0];
    if (!preset) return;
    presetSelect.value = preset.id;
    const creating = form._creatingPresetId === preset.id;
    const editing = form._editingPresetId === preset.id;
    const editorOpen = creating || editing;
    editor.hidden = !editorOpen;
    presetSelect.disabled = editorOpen;
    addButton.disabled = editorOpen;
    deleteButton.disabled = preset.builtin || creating;
    cancelButton.hidden = !editorOpen;
    if (editorOpen) {
      nameInput.value = preset.name;
      promptInput.value = preset.prompt;
    } else {
      nameInput.value = "";
      promptInput.value = "";
    }
    cancelButton.textContent = creating ? "생성 취소" : "수정 취소";
  }

  function presetOptions(presets) {
    return presets.map((preset) => {
        const option = document.createElement("option");
        option.value = preset.id;
        option.textContent = preset.builtin ? preset.name : `사용자 정의 · ${preset.name}`;
        return option;
      });
  }

  function populatePresetSelects(form, managedId = "builtin-inherit", selectedIds = null) {
    for (const name of ["outgoingPresetId", "incomingPresetId"]) {
      const select = form.elements.namedItem(name);
      const previous = selectedIds?.[name] ?? select.value;
      select.replaceChildren(...presetOptions(form._presets));
      select.value = form._presets.some((preset) => preset.id === previous) ? previous : "builtin-inherit";
    }
    const select = form.elements.namedItem("managePresetId");
    select.replaceChildren(...presetOptions(form._presets));
    select.value = form._presets.some((preset) => preset.id === managedId) ? managedId : "builtin-inherit";
    syncPresetEditor(form);
  }

  function nativePromptTextareas(form) {
    const panel = form.closest(`[${PANEL_ATTRIBUTE}]`);
    const content = panel?.parentElement;
    if (!content) return [];
    return Array.from(content.querySelectorAll("textarea")).filter(
      (textarea) => !textarea.closest(`[${PANEL_ATTRIBUTE}]`),
    );
  }

  function setNativeTextareaValue(textarea, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    if (setter) setter.call(textarea, value);
    else textarea.value = value;
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    textarea.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function stripIncomingVoiceInstruction(prompt) {
    let result = typeof prompt === "string" ? prompt : "";
    while (true) {
      const start = result.indexOf(LEGACY_VOICE_INSTRUCTION_START);
      if (start < 0) break;
      const end = result.indexOf(
        LEGACY_VOICE_INSTRUCTION_END,
        start + LEGACY_VOICE_INSTRUCTION_START.length,
      );
      if (end < 0) {
        result = result.slice(0, start);
        break;
      }
      const before = result.slice(0, start).trimEnd();
      const after = result.slice(end + LEGACY_VOICE_INSTRUCTION_END.length).trimStart();
      result = before && after ? `${before}\n\n${after}` : before || after;
    }
    return result.trim();
  }

  function composeIncomingPrompt(basePrompt, enabled, voicePrompt) {
    const base = stripIncomingVoiceInstruction(basePrompt);
    const instruction = typeof voicePrompt === "string" ? voicePrompt.trim() : "";
    if (!enabled || !instruction) return base;
    const section = MARINARA_TRANSLATION_REFERENCE_RENDERERS.characterVoice(instruction);
    return base ? `${base}\n\n${section}` : section;
  }

  function syncIncomingVoiceVisibility(form) {
    const enabled = form.elements.namedItem("incomingVoiceEnabled").checked;
    form.querySelector("[data-tpg-incoming-voice]").hidden = !enabled;
  }

  function syncFreeContextVisibility(form) {
    const enabled = form.elements.namedItem("freeContextEnabled").checked;
    form.querySelector("[data-tpg-free-context]").hidden = !enabled;
  }

  function syncContextVisibility(form) {
    const enabled = form.elements.namedItem("contextEnabled").checked;
    form.querySelector("[data-tpg-context-options]").hidden = !enabled;
  }

  function syncIncomingVoiceToNative(form, showError = false) {
    const enabled = form.elements.namedItem("incomingVoiceEnabled").checked;
    const voicePrompt = form.elements.namedItem("incomingVoicePrompt").value;
    if (enabled && !voicePrompt.trim()) {
      if (showError) setStatus(form, "캐릭터 말투 지침을 입력하세요.", "error");
      return false;
    }
    const incoming = nativePromptTextareas(form)[1];
    if (!incoming) {
      if (showError) setStatus(form, "번역 공급자를 AI로 선택한 뒤 저장하세요.", "error");
      return false;
    }
    const selectedId = form.elements.namedItem("incomingPresetId").value;
    const selectedPreset = form._presets.find((preset) => preset.id === selectedId);
    if (!form._originalPrompts.incoming) {
      form._originalPrompts.incoming = stripIncomingVoiceInstruction(incoming.value);
    }
    const basePrompt = selectedPreset?.replace
      ? selectedPreset.prompt
      : form._originalPrompts.incoming || stripIncomingVoiceInstruction(incoming.value);
    const nextPrompt = composeIncomingPrompt(basePrompt, enabled, voicePrompt);
    if (nextPrompt.length > SYSTEM_PROMPT_MAX) {
      if (showError) {
        setStatus(form, `Incoming 프롬프트와 말투 지침의 합계는 ${SYSTEM_PROMPT_MAX}자 이하여야 합니다.`, "error");
      }
      return false;
    }
    if (incoming.value !== nextPrompt) setNativeTextareaValue(incoming, nextPrompt);
    return true;
  }

  function applyPreset(form, direction, showStatus = true) {
    const selectName = direction === "outgoing" ? "outgoingPresetId" : "incomingPresetId";
    const id = form.elements.namedItem(selectName).value;
    const preset = form._presets.find((candidate) => candidate.id === id);
    if (!preset) {
      setStatus(form, "적용할 프리셋을 찾지 못했습니다.", "error");
      return false;
    }
    const textareas = nativePromptTextareas(form);
    const target = direction === "outgoing" ? textareas[0] : textareas[1];
    if (!target) {
      setStatus(form, "번역 공급자를 AI로 선택한 뒤 다시 선택하세요.", "error");
      return false;
    }
    if (!form._originalPrompts[direction]) {
      form._originalPrompts[direction] =
        direction === "incoming" ? stripIncomingVoiceInstruction(target.value) : target.value;
    }
    const basePrompt = preset.replace ? preset.prompt : form._originalPrompts[direction];
    const nextPrompt = direction === "incoming"
      ? composeIncomingPrompt(
          basePrompt,
          form.elements.namedItem("incomingVoiceEnabled").checked,
          form.elements.namedItem("incomingVoicePrompt").value,
        )
      : basePrompt;
    if (nextPrompt.length > SYSTEM_PROMPT_MAX) {
      setStatus(form, `프롬프트 합계는 ${SYSTEM_PROMPT_MAX}자 이하여야 합니다.`, "error");
      return false;
    }
    setNativeTextareaValue(target, nextPrompt);
    form._appliedPresetIds[direction] = id;
    const label = direction === "outgoing" ? "Outgoing Message Prompt" : "Incoming Response Prompt";
    if (showStatus) setStatus(form, `${label}에 표시했습니다. 저장하면 적용됩니다.`, "success");
    return true;
  }

  // These keys are shared with the Shell and belong to chat metadata, not
  // extension config. Saving an unrelated preset never rewrites them.
  function splitSettingsFields(form) {
    return form.querySelector("[data-tpg-split-settings]");
  }

  // Model-ID classification follows Convenience Suite 1.6.3; only these extension-owned selects are grouped.
  function groupSplitModelConnections(connections) {
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const priority = ["Google", "Anthropic", "OpenAI", "DeepSeek", "GLM", "Kimi"];
    const modelKey = connection => {
      const raw = typeof connection.model === "string" ? connection.model.trim() : "";
      return (raw.split("/").pop() || raw).toLowerCase().replace(/\s+/g, "-")
        .replace(/^(?:(?:us|eu|apac|global)\.)?anthropic\./, "")
        .replace(/^ft:/, "").replace(/^openai\./, "").replace(/^meta-llama\./, "");
    };
    const companyOf = token => {
      if (/^(?:gpt|chatgpt|codex)(?:[-_.]|\d|$)|^o[134](?:[-_.:]|$)/.test(token)) return "OpenAI";
      if (/^claude(?:[-_.]|$)/.test(token)) return "Anthropic";
      if (/^deepseek(?:[-_.]|$)/.test(token)) return "DeepSeek";
      if (/^gemini(?:[-_.]|$)/.test(token)) return "Google";
      if (/^glm(?:[-_.]|\d|$)/.test(token)) return "GLM";
      if (/^(?:kimi|moonshot)(?:[-_.]|\d|$)/.test(token)) return "Kimi";
      if (/^(?:llama|muse)(?:[-_.]|\d|$)/.test(token)) return "Meta";
      if (/^qwen(?:[-_.]|\d|$)/.test(token)) return "Alibaba";
      if (/^(?:mistral|mixtral|ministral|codestral|magistral)(?:[-_.]|\d|$)/.test(token)) return "Mistral";
      if (/^grok(?:[-_.]|\d|$)/.test(token)) return "xAI";
      return "기타";
    };
    const rank = label => {
      const index = priority.indexOf(label);
      return index < 0 ? priority.length : index;
    };
    const groups = new Map();
    for (const connection of connections) {
      const model = modelKey(connection);
      const label = companyOf(model);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push({ connection, model });
    }
    return Array.from(groups, ([label, entries]) => ({
      label,
      connections: entries.sort((a, b) =>
        collator.compare(a.model, b.model) ||
        collator.compare(a.connection.name || "", b.connection.name || "")
      ).map(entry => entry.connection),
    })).sort((a, b) =>
      a.label === b.label ? 0 : a.label === "기타" ? 1 : b.label === "기타" ? -1 :
        rank(a.label) - rank(b.label) || collator.compare(a.label, b.label)
    );
  }

  function populateSplitModelSelect(select, groups, rules, selected, includeEmpty) {
    const appendOption = (parent, id, name) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = name;
      parent.append(option);
    };
    if (includeEmpty) appendOption(select, "", "+ 모델 추가");
    const used = new Set(rules.map(rule => rule.connectionId));
    for (const group of groups) {
      const connections = group.connections.filter(connection => connection.id === selected || !used.has(connection.id));
      if (!connections.length) continue;
      const parent = document.createElement("optgroup");
      parent.label = group.label;
      for (const connection of connections)
        appendOption(parent, connection.id, [connection.name, connection.model].filter(Boolean).join(" · ") || connection.id);
      select.append(parent);
    }
    if (selected && !Array.from(select.options).some(option => option.value === selected))
      appendOption(select, selected, selected + " (연결 확인 필요)");
    select.value = selected || "";
  }

  function renderSplitRuleRows(form) {
    const state = form._splitState;
    const rows = form.querySelector("[data-tpg-split-rules]");
    if (!state?.ready || !rows) return;
    rows.replaceChildren();
    const addSelect = form.querySelector("[data-tpg-split-add]");
    const groups = groupSplitModelConnections(state.connections || []);
    const populate = (select, selected, includeEmpty) =>
      populateSplitModelSelect(select, groups, state.rules, selected, includeEmpty);
    for (const [index, rule] of state.rules.entries()) {
      const row = document.createElement("div");
      row.className = "tpg-split-rule";
      const header = document.createElement("div");
      header.className = "tpg-split-rule-header";
      const select = document.createElement("select");
      select.setAttribute("aria-label", "전환 모델 " + (index + 1));
      populate(select, rule.connectionId, false);
      select.addEventListener("change", () => {
        if (!select.value || state.rules.some((item, i) => i !== index && item.connectionId === select.value)) return;
        rule.connectionId = select.value;
        state.dirty = true;
        renderSplitRuleRows(form);
      });
      header.append(select);
      for (const [label, text, action, disabled] of [
        ["위로", "↑", () => { [state.rules[index - 1], state.rules[index]] = [state.rules[index], state.rules[index - 1]]; }, index === 0],
        ["아래로", "↓", () => { [state.rules[index + 1], state.rules[index]] = [state.rules[index], state.rules[index + 1]]; }, index === state.rules.length - 1],
        ["삭제", "×", () => state.rules.splice(index, 1), false],
      ]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        button.setAttribute("aria-label", "전환 모델 " + (index + 1) + " " + label);
        button.disabled = disabled;
        button.addEventListener("click", () => {
          action();
          state.dirty = true;
          renderSplitRuleRows(form);
        });
        header.append(button);
      }
      const markers = document.createElement("textarea");
      markers.rows = 2;
      markers.placeholder = "한 줄에 하나의 전환 표식";
      markers.setAttribute("aria-label", "전환 모델 " + (index + 1) + " 표식");
      markers.value = rule.markers.join("\n");
      markers.addEventListener("input", () => {
        rule.markers = markers.value.split(/\r?\n/u);
        state.dirty = true;
      });
      row.append(header, markers);
      rows.append(row);
    }
    addSelect.replaceChildren();
    populate(addSelect, "", true);
    addSelect.disabled = !state.connections?.some(c => !state.rules.some(r => r.connectionId === c.id));
  }

  function syncSplitSettings(form) {
    const state = form._splitState;
    if (!state?.ready) return;
    const enabled = state.splitSupported && form.elements.namedItem("splitEnabled").checked;
    const switchEnabled = form.elements.namedItem("splitModelSwitch").checked;
    form.querySelector("[data-tpg-split-controls]").hidden = !state.splitSupported;
    form.querySelector("[data-tpg-split-options]").hidden = !enabled;
    form.elements.namedItem("splitEnabled").disabled = !state.splitSupported;
    for (const name of ["splitStart", "splitTarget"])
      form.elements.namedItem(name).disabled = !enabled;
    form.elements.namedItem("splitModelSwitch").disabled = false;
    form.querySelector("[data-tpg-split-switch-options]").hidden = !switchEnabled;
    const start = Number(form.elements.namedItem("splitStart").value);
    const target = Number(form.elements.namedItem("splitTarget").value);
    form.querySelector("[data-tpg-split-remainder]").textContent =
      MARINARA_SPLIT_TRANSLATION.validSplitSizes(start, target)
        ? "최소 잔여 약 " + MARINARA_SPLIT_TRANSLATION.minimumSplitRemainder(start, target) + "토큰"
        : "목표 크기는 시작 기준보다 작은 양의 정수여야 합니다.";
    if (!switchEnabled || state.connections || state.loadingConnections) return;
    state.loadingConnections = true;
    void originalFetch.call(window, "/api/connections", { headers: { "X-Marinara-CSRF": "1" } })
      .then(async response => {
        if (!response.ok) throw new Error("연결 목록 조회 실패");
        const payload = await response.json();
        const connections = Array.isArray(payload) ? payload : payload.connections;
        state.connections = Array.isArray(connections) ? connections.filter(c => typeof c?.id === "string") : [];
        if (form._splitState === state) renderSplitRuleRows(form);
      })
      .catch(error => {
        marinara.log.warn("전환 모델 목록을 불러오지 못했습니다.", error);
        if (form._splitState === state) form.querySelector("[data-tpg-switch-help]").textContent =
          "모델 목록을 불러오지 못했습니다. 기존 규칙은 유지됩니다.";
      })
      .finally(() => { state.loadingConnections = false; });
  }

  function loadSplitSettings(form) {
    const fields = splitSettingsFields(form);
    if (!fields || form._splitState?.chatId === activeChatId) return;
    const chatId = activeChatId;
    const state = { chatId, ready: false, dirty: false };
    form._splitState = state;
    fields.hidden = true;
    if (!chatId || typeof MARINARA_SPLIT_TRANSLATION === "undefined" ||
        typeof MARINARA_SPLIT_WORKER === "undefined" || typeof marinara.estimateTextTokens !== "function") return;
    void window.fetch("/api/chats/" + encodeURIComponent(chatId), { headers: { "X-Marinara-CSRF": "1" } })
      .then(async response => {
        if (!response.ok) throw new Error("채팅 설정 조회 실패");
        const chat = await response.json();
        if (form._splitState !== state || activeChatId !== chatId) return;
        const meta = parseMessageExtra(chat.metadata);
        const ids = Array.isArray(chat.characterIds) ? chat.characterIds : parseMessageExtra(chat.characterIds);
        state.splitSupported = chat.mode === "roleplay" && meta.chatMode !== "game" &&
          Array.isArray(ids) && ids.length > 0 && !(ids.length > 1 && meta.groupChatMode === "individual");
        const cfg = MARINARA_SPLIT_TRANSLATION.splitTranslationConfig(meta);
        state.rules = MARINARA_SPLIT_WORKER.modelSwitchRules(meta);
        state.initial = { mallangTranslationSplitEnabled: cfg.enabled, mallangTranslationSplitStart: cfg.start,
          mallangTranslationSplitTarget: cfg.target, mallangTranslationModelSwitchEnabled: meta.mallangTranslationModelSwitchEnabled === true,
          mallangTranslationModelSwitchRules: JSON.parse(JSON.stringify(state.rules)) };
        state.ready = true;
        fields.hidden = false;
        form.elements.namedItem("splitEnabled").checked = cfg.enabled;
        form.elements.namedItem("splitStart").value = String(cfg.start);
        form.elements.namedItem("splitTarget").value = String(cfg.target);
        form.elements.namedItem("splitModelSwitch").checked = state.initial.mallangTranslationModelSwitchEnabled;
        renderSplitRuleRows(form);
        syncSplitSettings(form);
      })
      .catch(error => marinara.log.warn("분할 번역 설정을 불러오지 못했습니다.", error));
  }

  function collectSplitSettings(form) {
    const state = form._splitState;
    if (!state?.ready || !state.dirty || state.chatId !== activeChatId) return null;
    const next = {
      mallangTranslationModelSwitchEnabled: form.elements.namedItem("splitModelSwitch").checked,
      mallangTranslationModelSwitchRules: MARINARA_SPLIT_WORKER.modelSwitchRules({ mallangTranslationModelSwitchRules: state.rules }),
    };
    if (state.splitSupported) {
      const enabled = form.elements.namedItem("splitEnabled").checked;
      const start = Number(form.elements.namedItem("splitStart").value);
      const target = Number(form.elements.namedItem("splitTarget").value);
      if (enabled && !MARINARA_SPLIT_TRANSLATION.validSplitSizes(start, target))
        throw new Error("분할 번역의 목표 크기는 시작 기준보다 작은 양의 정수여야 합니다.");
      next.mallangTranslationSplitEnabled = enabled;
      if (MARINARA_SPLIT_TRANSLATION.validSplitSizes(start, target)) {
        next.mallangTranslationSplitStart = start;
        next.mallangTranslationSplitTarget = target;
      }
    }
    const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) =>
      JSON.stringify(value) !== JSON.stringify(state.initial[key])));
    return Object.keys(patch).length ? { state, patch } : null;
  }

  async function saveSplitSettings(change) {
    if (!change) return;
    const { state, patch } = change;
    const response = await window.fetch("/api/chats/" + encodeURIComponent(state.chatId) + "/metadata", {
      method: "PATCH", headers: { "Content-Type": "application/json", "X-Marinara-CSRF": "1" },
      body: JSON.stringify(patch),
    });
    if (!response.ok) throw new Error("번역 설정 저장 실패 (" + response.status + ")");
    Object.assign(state.initial, patch);
    state.dirty = false;
  }

  function mergeSharedGlossaries(existing, sources) {
    const used = new Set(parseGlossary(existing).flatMap(pair => [pair.left, pair.right]));
    const added = [];
    for (const source of sources) {
      for (const pair of parseGlossary(source)) {
        if (used.has(pair.left) || used.has(pair.right)) continue;
        used.add(pair.left);
        used.add(pair.right);
        added.push(pair.left + " = " + pair.right);
      }
    }
    return { text: added.length ? existing + (existing && !existing.endsWith("\n") ? "\n" : "") + added.join("\n") : existing, count: added.length };
  }

  function importSharedGlossaries(existing, shared, ids) {
    const used = new Set(parseGlossary(existing).flatMap(pair => [pair.left, pair.right]));
    const sources = [...new Set(ids)].map(id => parseGlossary(shared.characters[id] ?? "").filter(pair => !used.has(pair.left) && !used.has(pair.right)).map(pair => pair.left + " = " + pair.right).join("\n"));
    // Do not resolve conflicting character mappings by arbitrary participant order.
    const partners = new Map();
    for (const source of sources) {
      for (const { left, right } of parseGlossary(source)) {
        for (const [a, b] of [[left, right], [right, left]]) {
          if (!partners.has(a)) partners.set(a, new Set());
          partners.get(a).add(b);
        }
      }
    }
    const conflicts = new Set([...partners].filter(([, values]) => values.size > 1).map(([key]) => key));
    const blocked = new Set(conflicts);
    for (const key of conflicts) for (const partner of partners.get(key)) blocked.add(partner);
    const safeSources = sources.map(source => parseGlossary(source)
      .filter(pair => !blocked.has(pair.left) && !blocked.has(pair.right))
      .map(pair => pair.left + " = " + pair.right).join("\n"));
    const safeGlobal = parseGlossary(shared.global).filter(pair => !conflicts.has(pair.left) && !conflicts.has(pair.right)).map(pair => pair.left + " = " + pair.right).join("\n");
    return { ...mergeSharedGlossaries(existing, [...safeSources, safeGlobal]), conflictCount: conflicts.size };
  }

  // Collect only non-global pairs, retaining terms from other chats.
  function collectCharacterGlossary(existing, glossary, global) {
    const excluded = new Set(parseGlossary(global).flatMap(pair => [pair.left, pair.right]));
    const pairs = parseGlossary(glossary).filter(pair => !excluded.has(pair.left) && !excluded.has(pair.right));
    return mergeSharedGlossaries(existing, [pairs.map(pair => pair.left + " = " + pair.right).join("\n")]).text;
  }

  function collectChatGlossary(chatId, glossary, automatic, chooseTargets) {
    if (!chatId) return Promise.resolve(false);
    const readIds = async () => {
      const response = await window.fetch("/api/chats/" + encodeURIComponent(chatId), { headers: { "X-Marinara-CSRF": "1" } });
      if (!response.ok) throw new Error("채팅 캐릭터 조회 실패");
      const chat = await response.json();
      const ids = chat.characterIds;
      if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id)) throw new Error("채팅 캐릭터 응답 오류");
      return [...new Set(ids)];
    };
    const enqueue = targets => {
      const operation = configWriteQueue.catch(() => undefined).then(async () => {
      const storage = await marinara.storage.get();
      if (automatic && storage?.shell?.autoImportSharedGlossaries !== true) return false;
      if (automatic) {
        targets = await readIds();
        if (targets.length !== 1) return false;
      }
      const raw = storage?.sharedGlossaries;
      if (raw?.schemaVersion != null && raw.schemaVersion !== 1) throw new Error("지원하지 않는 공용 단어장 버전입니다.");
      const shared = normalizeSharedGlossaries(raw);
      let changed = false;
      for (const id of new Set(targets)) {
        const existing = shared.characters[id] ?? "";
        const next = collectCharacterGlossary(existing, glossary, shared.global);
        if (next !== existing) { shared.characters[id] = next; changed = true; }
      }
      if (changed) {
        const saved = await marinara.storage.patch({ sharedGlossaries: shared });
        sharedGlossaries = normalizeSharedGlossaries(saved?.sharedGlossaries ?? shared);
      }
      return true;
    });
    configWriteQueue = operation.then(() => undefined, () => undefined);
    return operation;
    };
    if (automatic) return enqueue([]);
    return readIds().then(async ids => {
      if (!ids.length) throw new Error("저장할 캐릭터가 없습니다.");
      const targets = ids.length === 1 ? ids : await chooseTargets?.(ids);
      if (!targets?.length) return false;
      if (targets.some(id => !ids.includes(id))) throw new Error("채팅에 없는 캐릭터입니다.");
      return enqueue(targets);
    });
  }

  async function chooseGlossaryTargets(ids) {
    const response = await window.fetch("/api/characters/summaries", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Marinara-CSRF": "1" },
      body: JSON.stringify({ ids }),
    });
    if (!response.ok) throw new Error("캐릭터 이름 조회 실패");
    const characters = await response.json();
    if (!Array.isArray(characters)) throw new Error("캐릭터 응답 오류");
    const dialog = document.createElement("dialog");
    dialog.className = "tpg-shared-dialog";
    dialog.setAttribute("aria-label", "캐릭터 단어장에 저장");
    const heading = document.createElement("h5");
    heading.textContent = "캐릭터 단어장에 저장";
    dialog.append(heading);
    const controls = ids.map(id => {
      const label = document.createElement("label");
      label.className = "tpg-toggle-row";
      label.append(document.createTextNode(characters.find(c => c.id === id)?.name || id));
      const input = document.createElement("input");
      input.type = "checkbox";
      label.append(input);
      dialog.append(label);
      return input;
    });
    const actions = document.createElement("div");
    actions.className = "tpg-actions";
    const cancel = document.createElement("button"), save = document.createElement("button");
    cancel.type = save.type = "button";
    cancel.textContent = "취소";
    save.textContent = "저장";
    save.disabled = true;
    for (const input of controls) input.addEventListener("change", () => { save.disabled = !controls.some(c => c.checked); });
    actions.append(cancel, save);
    dialog.append(actions);
    document.body.append(dialog);
    return new Promise(resolve => {
      let selected = [];
      cancel.addEventListener("click", () => dialog.close());
      save.addEventListener("click", () => { selected = ids.filter((_, i) => controls[i].checked); dialog.close(); });
      dialog.addEventListener("close", () => { dialog.remove(); resolve(selected); }, { once: true });
      dialog.showModal();
    });
  }

  function setupSharedGlossaryImport(form) {
    const button = form.querySelector("[data-tpg-import-shared]");
    const dialog = form.querySelector("[data-tpg-shared-dialog]");
    const auto = form.querySelector("[data-tpg-auto-shared]");
    if (auto) {
      auto.checked = autoImportSharedGlossaries;
      auto.addEventListener("change", async () => {
        const enabled = auto.checked;
        auto.disabled = true;
        const operation = configWriteQueue.catch(() => undefined).then(async () => {
          const storage = await marinara.storage.get();
          await marinara.storage.patch({ shell: { ...storage?.shell, autoImportSharedGlossaries: enabled } });
          autoImportSharedGlossaries = enabled;
          for (const target of forms) {
            const control = target.querySelector("[data-tpg-auto-shared]");
            if (control) control.checked = enabled;
          }
        });
        configWriteQueue = operation.then(() => undefined, () => undefined);
        try { await operation; }
        catch (error) { auto.checked = autoImportSharedGlossaries; setStatus(form, error.message, "error"); }
        finally { auto.disabled = false; }
      });
    }
    const save = form.querySelector("[data-tpg-collect-shared]");
    save?.addEventListener("click", async () => {
      const chatId = activeChatId;
      if (!chatId) { setStatus(form, "채팅을 먼저 선택하세요.", "error"); return; }
      const generation = chatGeneration;
      save.disabled = true;
      try {
        const saved = await collectChatGlossary(chatId, form.elements.namedItem("glossary").value, false, async ids => {
          const selected = await chooseGlossaryTargets(ids);
          return activeChatId === chatId && chatGeneration === generation && form.isConnected ? selected : [];
        });
        if (saved && activeChatId === chatId && chatGeneration === generation) setStatus(form, "캐릭터 단어장을 저장했습니다.", "success");
      } catch (error) {
        if (activeChatId === chatId && chatGeneration === generation) setStatus(form, error.message, "error");
      } finally { save.disabled = false; }
    });
    const global = form.querySelector("[data-tpg-include-global]");
    const character = form.querySelector("[data-tpg-include-character]");
    form.querySelector("[data-tpg-open-shared]")?.addEventListener("click", () => dialog.showModal());
    form.querySelector("[data-tpg-close-shared]")?.addEventListener("click", () => dialog.close());
    button.addEventListener("click", async () => {
      const chatId = activeChatId;
      if (!chatId) { setStatus(form, "채팅을 먼저 선택하세요.", "error"); return; }
      const includeGlobal = global?.checked !== false;
      const includeCharacter = character?.checked !== false;
      if (!includeGlobal && !includeCharacter) {
        setStatus(form, "불러올 단어장을 선택하세요.", "info");
        return;
      }
      const generation = chatGeneration;
      button.disabled = true;
      try {
        const storage = await marinara.storage.get();
        if (storage?.sharedGlossaries?.schemaVersion != null && storage.sharedGlossaries.schemaVersion !== 1) throw new Error("지원하지 않는 공용 단어장 버전입니다.");
        const shared = normalizeSharedGlossaries(storage?.sharedGlossaries);
        let ids = [];
        if (includeCharacter) {
          const response = await window.fetch("/api/chats/" + encodeURIComponent(chatId), { headers: { "X-Marinara-CSRF": "1" } });
          if (!response.ok) throw new Error("채팅 캐릭터 조회 실패");
          const chat = await response.json();
          ids = chat.characterIds;
          if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id)) throw new Error("채팅 캐릭터 응답 오류");
        }
        if (activeChatId !== chatId || chatGeneration !== generation || !form.isConnected) return;
        const editor = form.elements.namedItem("glossary");
        const merged = importSharedGlossaries(editor.value, includeGlobal ? shared : { ...shared, global: "" }, ids);
        dialog?.close();
        editor.value = merged.text;
        setStatus(form, merged.count + "개 단어를 불러왔습니다. 저장하면 적용됩니다." + (merged.conflictCount ? " 충돌하는 캐릭터 단어는 제외했습니다." : ""), "info");
      } catch (error) {
        if (activeChatId === chatId && chatGeneration === generation && form.isConnected) setStatus(form, error instanceof Error ? error.message : "공용 단어장 불러오기 실패", "error");
      } finally { button.disabled = false; }
    });
  }

  function setupSharedGlossaryEditor(form) {
    const panel = form.querySelector("[data-tpg-shared]");
    const editor = panel.querySelector("textarea");
    const save = panel.querySelector("[data-tpg-save-shared]");
    const conflict = panel.querySelector("[data-tpg-shared-conflict]");
    const status = panel.querySelector("[role=status]");
    let baseline = sharedGlossaries?.global ?? "";
    let draftBase = baseline;
    editor.value = baseline;
    function show() {
      baseline = sharedGlossaries?.global ?? "";
      editor.value = baseline;
      draftBase = baseline;
      if (conflict) { conflict.hidden = true; conflict.textContent = ""; }
    }
    form._refreshSharedGlossary = () => {
      if (editor.value === baseline) show();
    };
    save.addEventListener("click", async () => {
      const value = editor.value;
      save.disabled = editor.disabled = true;
      try {
        await saveSharedGlossary(null, value, draftBase);
        show();
        for (const other of forms) {
          if (other !== form && other.isConnected) other._refreshSharedGlossary?.();
        }
        status.textContent = "공용 단어장을 저장했습니다.";
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : "공용 단어장 저장 실패";
        if (error?.sharedGlossaryConflict && conflict) {
          conflict.hidden = false;
          conflict.textContent = "현재 저장된 단어장:\n" + (error.currentGlossary || "(비어 있음)") + "\n위 편집 내용은 유지됩니다. 최신 내용과 비교하여 수정한 뒤 저장하세요.";
          draftBase = error.currentGlossary;
        }
      } finally { save.disabled = editor.disabled = false; }
    });
  }

  function populateForm(form) {
    if (!storedConfig) return;
    const scope = currentScope();
    form._creatingPresetId = null;
    form._editingPresetId = null;
    form._editSnapshot = null;
    form._presets = storedConfig.presets.map((preset) => ({ ...preset }));
    form.elements.namedItem("glossary").value = scope.glossary;
    form.elements.namedItem("freeContextEnabled").checked = scope.freeContextEnabled;
    form.elements.namedItem("freeContext").value = scope.freeContext;
    form.elements.namedItem("incomingVoiceEnabled").checked = scope.incomingVoiceEnabled;
    form.elements.namedItem("incomingVoicePrompt").value = scope.incomingVoicePrompt;
    form.elements.namedItem("contextEnabled").checked = scope.contextEnabled;
    form.elements.namedItem("contextIncludeOriginal").checked = scope.contextIncludeOriginal;
    form.elements.namedItem("contextIncludeTranslation").checked = scope.contextIncludeTranslation;
    form.elements.namedItem("contextIncludeUserInput").checked = scope.contextIncludeUserInput;
    form.elements.namedItem("contextMessageCount").value = String(scope.contextMessageCount);
    form.elements.namedItem("translateAfterPostProcessing").checked = scope.translateAfterPostProcessing;
    loadSplitSettings(form);
    form._originalPrompts = {
      outgoing: scope.outgoingOriginalPrompt,
      incoming: scope.incomingOriginalPrompt,
    };
    form._appliedPresetIds = {
      outgoing: scope.outgoingPresetId,
      incoming: scope.incomingPresetId,
    };
    syncIncomingVoiceVisibility(form);
    syncFreeContextVisibility(form);
    syncContextVisibility(form);
    populatePresetSelects(form, "builtin-inherit", {
      outgoingPresetId: scope.outgoingPresetId,
      incomingPresetId: scope.incomingPresetId,
    });
  }

  function populateAllForms() {
    for (const form of forms) {
      if (form.isConnected) {
        populateForm(form);
        if (form.elements.namedItem("outgoingPresetId").value !== "builtin-inherit") {
          applyPreset(form, "outgoing", false);
        }
        if (
          form.elements.namedItem("incomingPresetId").value !== "builtin-inherit" ||
          form.elements.namedItem("incomingVoiceEnabled").checked
        ) {
          syncIncomingVoiceToNative(form);
        }
      } else forms.delete(form);
    }
  }

  async function deleteUserPreset(form) {
    if (presetDeletionPending || form.querySelector(".tpg-save").disabled) return;
    const id = form.elements.namedItem("managePresetId").value;
    const preset = form._presets.find((candidate) => candidate.id === id);
    if (!preset || preset.builtin) return;
    if (!window.confirm(`"${preset.name}" 프리셋을 삭제하시겠습니까?`)) return;
    presetDeletionPending = true;
    form.querySelector("[data-tpg-delete]").disabled = true;
    setStatus(form, "프리셋을 삭제하고 있습니다.");
    try {
      await queueConfigWrite((current) => ({
        ...current,
        presets: current.presets.filter((candidate) => candidate.id !== id),
      }), false);
      for (const target of forms) {
        if (!target.isConnected) continue;
        target._presets = target._presets.filter((candidate) => candidate.id !== id);
        if (target._creatingPresetId === id) target._creatingPresetId = null;
        if (target._editingPresetId === id) {
          target._editingPresetId = null;
          target._editSnapshot = null;
        }
        populatePresetSelects(target, target.elements.namedItem("managePresetId").value);
      }
      setStatus(form, "삭제했습니다.", "success");
    } catch (error) {
      setStatus(form, error instanceof Error ? error.message : "프리셋을 삭제하지 못했습니다.", "error");
    } finally {
      presetDeletionPending = false;
      syncPresetEditor(form);
    }
  }

  function createForm() {
    const form = document.createElement("form");
    form.className = "tpg-form";
    form.innerHTML = `
      <label class="tpg-field">Outgoing Message Prompt
        <select name="outgoingPresetId" aria-label="Outgoing Message Prompt 프리셋"></select>
      </label>
      <label class="tpg-field">Incoming Response Prompt
        <select name="incomingPresetId" aria-label="Incoming Response Prompt 프리셋"></select>
      </label>
      <label class="tpg-toggle-row">
        <strong>대사 지침 추가</strong>
        <input type="checkbox" name="incomingVoiceEnabled" aria-label="Incoming 대사 지침 추가">
      </label>
      <div class="tpg-incoming-voice" data-tpg-incoming-voice hidden>
        <textarea class="tpg-standalone-textarea" name="incomingVoicePrompt" rows="3" maxlength="2500" spellcheck="false" aria-label="대사 지침" placeholder="예: 인물별 존비어, 호칭, 어미와 말버릇을 일관되게 유지한다."></textarea>
        <p class="tpg-help">Incoming Response Prompt에만 추가됩니다.</p>
      </div>
      <label class="tpg-toggle-row">
        <strong>기타 지침 추가</strong>
        <input type="checkbox" name="freeContextEnabled" aria-label="기타 지침 추가">
      </label>
      <div class="tpg-free-context" data-tpg-free-context hidden>
        <textarea class="tpg-standalone-textarea" name="freeContext" rows="2" maxlength="1000" spellcheck="false" aria-label="기타 번역 지침" placeholder="현대 한국 배경의 범죄 스릴러 / 중세 유럽풍 판타지 / 현대 일본 배경의 학원물"></textarea>
        <p class="tpg-help">장르·시대·지역·배경에 맞는 어휘와 용어를 선택하기 위한 참고 정보로만 전달합니다.</p>
      </div>
      <div class="tpg-glossary-heading"><h5 class="tpg-section-title">단어장</h5><div class="tpg-actions"><button type="button" data-tpg-open-shared>불러오기</button><button type="button" data-tpg-collect-shared title="현재 단어장을 캐릭터 단어장에 저장">캐릭터 단어장에 저장</button></div></div>
      <dialog data-tpg-shared-dialog class="tpg-shared-dialog" aria-label="단어장 불러오기">
        <h5 class="tpg-section-title">단어장 불러오기</h5>
        <label hidden class="tpg-toggle-row">새 채팅에 단어장 자동 불러오기<input type="checkbox" data-tpg-auto-shared></label>
        <label class="tpg-toggle-row">전체 공용<input type="checkbox" data-tpg-include-global checked></label>
        <label class="tpg-toggle-row">현재 캐릭터<input type="checkbox" data-tpg-include-character checked></label>
        <div data-tpg-shared class="tpg-shared-editor">
        <div class="tpg-shared-editor-heading"><div class="tpg-shared-editor-label"><h5 class="tpg-section-title">공용 단어장 관리</h5><span class="tpg-help">한 줄에 한 쌍씩 입력하세요.</span></div><div class="tpg-actions"><button type="button" data-tpg-save-shared>저장</button></div></div>
        <textarea class="tpg-standalone-textarea" rows="3" spellcheck="false" aria-label="공용 단어장" placeholder="원문 = 번역어"></textarea>
        <pre data-tpg-shared-conflict hidden style="white-space:pre-wrap;overflow-wrap:anywhere"></pre>
        <span class="tpg-status" role="status" aria-live="polite"></span>
        </div>
        <div class="tpg-actions"><button type="button" data-tpg-close-shared>취소</button><button type="button" data-tpg-import-shared>불러오기</button></div>
      </dialog>
      <textarea class="tpg-standalone-textarea" name="glossary" rows="3" spellcheck="false" aria-label="단어장" placeholder="마리나라 = Marinara&#10;로어북 = lorebook&#10;누들 = Noodle"></textarea>
      <p class="tpg-help">한 줄에 한 쌍을 입력하세요. 좌우 순서와 관계없이 양방향으로 적용됩니다.</p>
      <label class="tpg-toggle-row">
        <strong>이전 대화를 번역 Context로 포함</strong>
        <input type="checkbox" name="contextEnabled" aria-label="이전 대화를 번역 Context로 포함">
      </label>
      <div class="tpg-context-options" data-tpg-context-options hidden>
        <div class="tpg-context-toggles">
          <label class="tpg-toggle-row">
            <span>원문 포함</span>
            <input type="checkbox" name="contextIncludeOriginal">
          </label>
          <label class="tpg-toggle-row">
            <span>번역문 포함</span>
            <input type="checkbox" name="contextIncludeTranslation">
          </label>
          <label class="tpg-toggle-row">
            <span>유저 입력 번역에도 포함</span>
            <input type="checkbox" name="contextIncludeUserInput">
          </label>
        </div>
        <label class="tpg-field tpg-context-count">최근 메시지 수
          <input type="number" name="contextMessageCount" min="1" max="10" step="1" inputmode="numeric">
        </label>
        <p class="tpg-help">현재 번역 대상 이전의 user/assistant 메시지를 일관성 참고용으로만 전달합니다.</p>
      </div>
      <label class="tpg-toggle-row">
        <strong>후처리 후 번역</strong>
        <input type="checkbox" name="translateAfterPostProcessing" aria-label="후처리 후 번역">
      </label>
      <p class="tpg-help">자동번역 ON 시 확장이 번역합니다. 켜면 후처리 완료 후 최종 응답을, 끄면 응답 저장 직후의 내용을 번역합니다.</p>
      <div class="tpg-split-settings" data-tpg-split-settings hidden>
        <div class="tpg-split-controls" data-tpg-split-controls>
          <label class="tpg-toggle-row">
            <strong>스트리밍 분할 번역</strong>
            <input type="checkbox" name="splitEnabled" aria-label="스트리밍 분할 번역">
          </label>
          <p class="tpg-help">AI 자동 번역이 켜진 일반·Merged RP에서 원문 생성 중 문단 단위로 번역합니다. 분할 번역은 최종 원문을 확인한 뒤 저장합니다.</p>
          <div class="tpg-split-options" data-tpg-split-options hidden>
            <div class="tpg-split-sizes">
              <label class="tpg-field">시작 기준 (토큰)<input type="number" name="splitStart" step="1" min="2" disabled></label>
              <label class="tpg-field">목표 크기 (토큰)<input type="number" name="splitTarget" step="1" min="1" disabled></label>
            </div>
            <p class="tpg-help" data-tpg-split-remainder></p>
          </div>
        </div>
        <label class="tpg-toggle-row">
          <strong>자동 모델 전환</strong>
          <input type="checkbox" name="splitModelSwitch" aria-label="자동 모델 전환">
        </label>
        <div class="tpg-split-switch-options" data-tpg-split-switch-options hidden>
          <p class="tpg-help" data-tpg-switch-help>원문에 포함된 표식에 따라 번역 모델을 자동으로 선택합니다.</p>
          <div data-tpg-split-rules></div>
          <select class="tpg-standalone-select" data-tpg-split-add aria-label="전환 모델 추가"></select>
        </div>
      </div>
      <h5 class="tpg-section-title">공용 프리셋 관리</h5>
      <select class="tpg-standalone-select" name="managePresetId" aria-label="관리할 프리셋"></select>
      <div class="tpg-preset-editor" data-tpg-preset-editor hidden>
        <label class="tpg-field">프리셋 이름
          <input name="presetName" maxlength="80" autocomplete="off">
        </label>
        <label class="tpg-field">프롬프트 전문
          <textarea name="presetPrompt" rows="7" spellcheck="false" placeholder="{{targetLanguage}}를 사용해 대상 언어를 넣을 수 있습니다."></textarea>
        </label>
      </div>
      <div class="tpg-actions">
        <div class="tpg-actions-left">
          <button type="button" data-tpg-add>새 프리셋</button>
          <button type="button" data-tpg-delete>삭제</button>
          <button type="button" class="tpg-cancel" data-tpg-cancel hidden>편집 취소</button>
          <button type="button" data-tpg-upgrade>프리셋 업데이트</button>
          <button type="button" data-tpg-remove-legacy hidden>기존 버전 삭제</button>
          <span class="tpg-upgrade-choice" data-tpg-upgrade-choice hidden>
            <span class="tpg-help">기존 버전을 유지하시겠습니까?</span>
            <button type="button" data-tpg-keep>예</button>
            <button type="button" data-tpg-replace>아니요</button>
            <button type="button" data-tpg-dismiss>취소</button>
          </span>
        </div>
        <button type="submit" class="tpg-save">저장</button>
      </div>
      <span class="tpg-status" data-tpg-status role="status" aria-live="polite"></span>
      `;
    form._presets = normalizePresets(storedConfig?.presets);
    form._creatingPresetId = null;
    form._editingPresetId = null;
    form._editSnapshot = null;
    form._originalPrompts = { outgoing: "", incoming: "" };
    form._appliedPresetIds = { outgoing: "builtin-inherit", incoming: "builtin-inherit" };
    form._choosingUpgrade = false;
    forms.add(form);
    setupSharedGlossaryEditor(form);
    setupSharedGlossaryImport(form);
    form.querySelector('[data-tpg-upgrade]').addEventListener('click', () => {
      form._choosingUpgrade = true;
      syncUpgradeControls(form);
    });
    form.querySelector('[data-tpg-dismiss]').addEventListener('click', () => {
      form._choosingUpgrade = false;
      syncUpgradeControls(form);
    });
    form.querySelector('[data-tpg-keep]').addEventListener('click', () => void updatePresetCatalog(form, true));
    form.querySelector('[data-tpg-replace]').addEventListener('click', () => void updatePresetCatalog(form, false));
    form.querySelector('[data-tpg-remove-legacy]').addEventListener('click', () => {
      if (!window.confirm("기존 기본 프리셋 4개를 삭제하시겠습니까?")) return;
      void updatePresetCatalog(form, false);
    });

    for (const name of ["splitEnabled", "splitStart", "splitTarget", "splitModelSwitch"]) {
      form.elements.namedItem(name).addEventListener("input", () => {
        if (!form._splitState?.ready) return;
        form._splitState.dirty = true;
        syncSplitSettings(form);
      });
    }
    form.querySelector("[data-tpg-split-add]").addEventListener("change", event => {
      const state = form._splitState;
      const id = event.target.value;
      if (!state?.ready || !id || state.rules.some(rule => rule.connectionId === id)) return;
      state.rules.push({ connectionId: id, markers: [] });
      state.dirty = true;
      renderSplitRuleRows(form);
    });
    form.elements.namedItem("managePresetId").addEventListener("change", () => {
      const id = form.elements.namedItem("managePresetId").value;
      const preset = form._presets.find((candidate) => candidate.id === id);
      form._creatingPresetId = null;
      form._editingPresetId = preset && !preset.builtin ? preset.id : null;
      form._editSnapshot = preset && !preset.builtin ? { ...preset } : null;
      syncPresetEditor(form);
      if (form._editingPresetId) form.elements.namedItem("presetName").focus();
    });
    form.elements.namedItem("incomingVoiceEnabled").addEventListener("change", () => {
      syncIncomingVoiceVisibility(form);
      if (form.elements.namedItem("incomingVoiceEnabled").checked) {
        form.elements.namedItem("incomingVoicePrompt").focus();
      }
    });
    form.elements.namedItem("freeContextEnabled").addEventListener("change", () => {
      syncFreeContextVisibility(form);
      if (form.elements.namedItem("freeContextEnabled").checked) {
        form.elements.namedItem("freeContext").focus();
      }
    });
    form.elements.namedItem("contextEnabled").addEventListener("change", () => {
      syncContextVisibility(form);
    });
    for (const name of ["outgoingPresetId", "incomingPresetId"]) {
      form.elements.namedItem(name).addEventListener("change", () => {
        applyPreset(form, name === "outgoingPresetId" ? "outgoing" : "incoming");
      });
    }
    form.elements.namedItem("presetName").addEventListener("input", (event) => {
      const preset = form._presets.find(
        (candidate) => candidate.id === form.elements.namedItem("managePresetId").value,
      );
      if (preset && !preset.builtin) preset.name = event.currentTarget.value;
    });
    form.elements.namedItem("presetPrompt").addEventListener("input", (event) => {
      const preset = form._presets.find(
        (candidate) => candidate.id === form.elements.namedItem("managePresetId").value,
      );
      if (preset && !preset.builtin) preset.prompt = event.currentTarget.value;
    });
    form.querySelector("[data-tpg-add]").addEventListener("click", () => {
      const preset = {
        id: newPresetId(),
        name: `새 번역 프리셋 ${form._presets.filter((item) => !item.builtin).length + 1}`,
        prompt: LITERARY_ROLEPLAY_PROMPT,
        replace: true,
        builtin: false,
      };
      form._presets.push(preset);
      form._creatingPresetId = preset.id;
      form._editingPresetId = null;
      form._editSnapshot = null;
      populatePresetSelects(form, preset.id);
      form.elements.namedItem("presetName").focus();
      form.elements.namedItem("presetName").select();
    });
    form.querySelector("[data-tpg-cancel]").addEventListener("click", () => {
      const creatingId = form._creatingPresetId;
      const editingId = form._editingPresetId;
      if (creatingId) form._presets = form._presets.filter((candidate) => candidate.id !== creatingId);
      if (editingId && form._editSnapshot) {
        form._presets = form._presets.map((candidate) =>
          candidate.id === editingId ? { ...form._editSnapshot } : candidate,
        );
      }
      form._creatingPresetId = null;
      form._editingPresetId = null;
      form._editSnapshot = null;
      populatePresetSelects(form);
      setStatus(form, "");
    });
    form.querySelector("[data-tpg-delete]").addEventListener("click", () => {
      void deleteUserPreset(form);
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (presetDeletionPending) {
        setStatus(form, "프리셋 삭제가 완료된 뒤 저장하세요.");
        return;
      }
      const invalidPreset = form._presets.find(
        (preset) => !preset.builtin && (!preset.name.trim() || !preset.prompt.trim()),
      );
      if (invalidPreset) {
        setStatus(form, "모든 사용자 정의 프리셋의 이름과 프롬프트를 입력하세요.", "error");
        return;
      }
      let splitChange;
      try { splitChange = collectSplitSettings(form); }
      catch (error) { setStatus(form, error.message, "error"); return; }
      const voiceEnabled = form.elements.namedItem("incomingVoiceEnabled").checked;
      if (!syncIncomingVoiceToNative(form, voiceEnabled) && voiceEnabled) return;
      if (!applyPreset(form, "outgoing", false) || !applyPreset(form, "incoming", false)) return;
      const button = form.querySelector(".tpg-save");
      button.disabled = true;
      button.textContent = "저장 중";
      setStatus(form, "설정을 저장하고 있습니다.");
      const next = normalizeStoredConfig(storedConfig);
      next.presets = normalizePresets(form._presets);
      const scope = {
        glossary: form.elements.namedItem("glossary").value,
        freeContextEnabled: form.elements.namedItem("freeContextEnabled").checked,
        freeContext: form.elements.namedItem("freeContext").value,
        incomingVoiceEnabled: voiceEnabled,
        incomingVoicePrompt: form.elements.namedItem("incomingVoicePrompt").value,
        contextEnabled: form.elements.namedItem("contextEnabled").checked,
        contextIncludeOriginal: form.elements.namedItem("contextIncludeOriginal").checked,
        contextIncludeTranslation: form.elements.namedItem("contextIncludeTranslation").checked,
        contextIncludeUserInput: form.elements.namedItem("contextIncludeUserInput").checked,
        contextMessageCount: form.elements.namedItem("contextMessageCount").value,
        translateAfterPostProcessing: form.elements.namedItem("translateAfterPostProcessing").checked,
        outgoingPresetId: form.elements.namedItem("outgoingPresetId").value,
        incomingPresetId: form.elements.namedItem("incomingPresetId").value,
        outgoingOriginalPrompt: form._originalPrompts.outgoing,
        incomingOriginalPrompt: form._originalPrompts.incoming,
      };
      const savedChatId = activeChatId;
      const glossaryChanged = scope.glossary !== currentScope().glossary;
      if (activeChatId) next.chats = { ...next.chats, [activeChatId]: scope };
      else next.defaults = scope;
      for (const [chatId, chatScope] of Object.entries(next.chats)) {
        next.chats[chatId] = normalizeScope(chatScope);
      }
      try {
        await saveConfig(next);
        if (glossaryChanged && savedChatId) pendingGlossaryCollections.add(savedChatId);
        await saveSplitSettings(splitChange);
        if (savedChatId && pendingGlossaryCollections.has(savedChatId)) {
          await collectChatGlossary(savedChatId, scope.glossary, true);
          pendingGlossaryCollections.delete(savedChatId);
        }
        setStatus(form, "저장했습니다.", "success");
      } catch (error) {
        setStatus(form, error instanceof Error ? error.message : "설정을 저장하지 못했습니다.", "error");
      } finally {
        button.disabled = false;
        button.textContent = "저장";
      }
    });

    populateForm(form);
    return form;
  }

  function injectPanels() {
    injectQueued = false;
    if (!storedConfig) return;
    for (const section of document.querySelectorAll('[data-chat-settings-section="translation"]')) {
      // 2.5 drawers also render this body in detached windows, without a toggle.
      const content = Array.from(section.children).find((child) => child.matches(".mari-drawer__body"))
        ?? section.querySelector(':scope > div[role="button"][aria-expanded="true"]')?.nextElementSibling;
      if (!content) continue;
      if (content.querySelector(`[${PANEL_ATTRIBUTE}]`)) continue;
      const panel = document.createElement("section");
      panel.setAttribute(PANEL_ATTRIBUTE, "true");
      const form = createForm();
      panel.append(form);
      content.append(panel);
      syncIncomingVoiceToNative(form);
    }
  }

  // Freeze references and prompt per reply; reuse them for every split.
  function createSplitPreparation(run) {
    const { lease } = run;
    const scope = currentScope(storedConfig, lease.chatId);
    const config = parseMessageExtra(lease.chat.metadata);
    const preset = storedConfig?.presets.find(item => item.id === scope.incomingPresetId);
    const nativePrompt = config.translationOutputPrompt === undefined
      ? config.translationPrompt : config.translationOutputPrompt;
    const voice = MARINARA_TRANSLATION_REFERENCE_RENDERERS.characterVoice(scope.incomingVoicePrompt.trim());
    let base = preset?.replace ? preset.prompt : nativePrompt?.trim() || BASE_PROMPT;
    if (base.endsWith(voice)) base = base.slice(0, -voice.length).trimEnd();
    const targetLanguage = config.translationOutputTargetLang?.trim() || config.translationTargetLang?.trim() || "en";
    const pairs = parseGlossary(scope.glossary);
    const glossary = pairs.length ? MARINARA_TRANSLATION_REFERENCE_RENDERERS.glossary(
      targetLanguage, [], pairs.map(pair => '"' + pair.left + '" ↔ "' + pair.right + '"')
    ) : "";
    const body = { chatId: lease.chatId, provider: "ai", connectionId: config.translationConnectionId,
      targetLanguage, systemPrompt: composeIncomingPrompt(base, scope.incomingVoiceEnabled, scope.incomingVoicePrompt) };
    return async () => {
      const history = [...(run.splitHistory || [])];
      const keepTags = new Set();
      // Shell exclusion tags live outside config. Read without rewriting that key.
      if (typeof marinara.storage.get === "function") {
        const storage = await marinara.storage.get();
        for (const part of String(storage?.shell?.keepTags || "").split(/[\s,;]+/)) {
          const match = /^(?:<([a-z][\w:-]*)>|([a-z][\w:-]*))$/i.exec(part);
          if (match) keepTags.add((match[1] || match[2]).toLowerCase());
        }
      }
      let reference = "";
      if (scope.contextEnabled && (scope.contextIncludeOriginal || scope.contextIncludeTranslation)) {
        let remaining = Math.max(0, TRANSLATION_TEXT_MAX - 20000 - glossary.length - 100);
        const blocks = [];
        for (const message of history.slice(-scope.contextMessageCount).reverse()) {
          const block = formatContextMessage(message, scope);
          if (!block || block.length + 2 > remaining) continue;
          blocks.unshift(block);
          remaining -= block.length + 2;
        }
        if (blocks.length) reference = "[Previous Context — Reference Only]\n\n" + blocks.join("\n\n");
      }
      const prefix = [glossary, reference].filter(Boolean).join("\n\n");
      const systemPrompt = buildSystemPrompt(body, !!reference, scope, !!glossary) +
        (keepTags.size ? "\n\nPreserve all numbered placeholders such as ⟦1⟧ exactly once and in their original order. Do not translate them." : "");
      if (systemPrompt.length > SYSTEM_PROMPT_MAX)
        throw new TranslationLimitError("systemPrompt", systemPrompt.length, SYSTEM_PROMPT_MAX);
      return {
        keepTags,
        async translate(source, signal, connectionId) {
          signal.throwIfAborted();
          const kept = [];
          let text = "", plain = "", at = 0;
          for (const [start, end] of MARINARA_SPLIT_TRANSLATION.keptRanges(source, keepTags)) {
            kept.push(source.slice(start, end));
            plain += source.slice(at, start);
            text += source.slice(at, start) + "⟦" + kept.length + "⟧";
            at = end;
          }
          text += source.slice(at);
          plain += source.slice(at);
          if (kept.length && !plain.trim()) return source;
          const wrapped = prefix ? prefix + "\n\n[Text to Translate]\n" + text + "\n[End Text]" : text;
          if (wrapped.length > TRANSLATION_TEXT_MAX)
            throw new TranslationLimitError("text", wrapped.length, TRANSLATION_TEXT_MAX);
          const response = await originalFetch.call(window, "/api/translate", {
            method: "POST", headers: lease.headers, signal,
            body: JSON.stringify({ ...body, text: wrapped, systemPrompt, connectionId: connectionId || body.connectionId }),
          });
          if (!response.ok) {
            const failure = await response.json().catch(() => null);
            throw new Error(failure?.error || "분할 번역 요청 실패 (" + response.status + ")");
          }
          signal.throwIfAborted();
          const result = await response.json();
          if (typeof result.translatedText !== "string" || !result.translatedText.trim())
            throw new Error("분할 번역 결과가 비어 있습니다.");
          const used = new Set();
          let translated = result.translatedText.replace(/⟦(\d+)⟧/g, (match, n) => {
            if (!kept.length) return match;
            const index = Number(n) - 1;
            if (!kept[index] || used.has(index)) return "";
            used.add(index);
            return kept[index];
          });
          const missing = kept.map((_, i) => i).filter(i => !used.has(i));
          if (missing.length) {
            const leading = missing.filter(i => source.trimStart().startsWith(kept[i]));
            translated = [...leading.map(i => kept[i]), translated.trim(),
              ...missing.filter(i => !leading.includes(i)).map(i => kept[i])].filter(Boolean).join("\n\n");
          }
          return translated;
        },
      };
    };
  }

  async function translateAutomaticRequest(body, headers, signal, messageId) {
    const scope = currentScope(storedConfig, body.chatId);
    if (body.provider === "ai") {
      const preset = storedConfig?.presets.find((item) => item.id === scope.incomingPresetId);
      let base = preset?.replace ? preset.prompt : body.systemPrompt?.trim() || BASE_PROMPT;
      const voice = MARINARA_TRANSLATION_REFERENCE_RENDERERS.characterVoice(scope.incomingVoicePrompt.trim());
      if (base.endsWith(voice)) base = base.slice(0, -voice.length).trimEnd();
      body = { ...body, systemPrompt: composeIncomingPrompt(base, scope.incomingVoiceEnabled, scope.incomingVoicePrompt) };
    }
    const response = await routedFetch("/api/translate", {
      method: "POST", headers, signal, body: JSON.stringify(body),
    }, { chatId: body.chatId, incoming: true, messageId });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      throw new Error(failure?.error || `자동 번역 요청 실패 (${response.status})`);
    }
    return response.json();
  }

  // Temporary, plain-text preview. The Engine's canonical message and React
  // translation store are never overwritten by streamed fragments.
  const splitPreviews = new Map();
  let splitPreviewNode;
  let splitPreviewQueued = false;
  let splitPreviewDisposed = false;
  function clearSplitPreview() {
    splitPreviewNode?.remove();
    splitPreviewNode = undefined;
  }
  // Official 2.5.3 RP rows are horizontal (avatar + message body). The
  // translation belongs to the text column inside the bubble, not the row.
  // Support both the standard bubble and the optional inner avatar rail.
  // Fail closed for unknown/ambiguous layouts instead of squeezing the row.
  function splitDisplayHost(row) {
    const bodies = Array.from(row.children).filter(child => child.matches(".mari-roleplay-message-body"));
    if (bodies.length !== 1) return null;
    const bubbles = Array.from(bodies[0].children).filter(child => child.matches(".mari-rp-bubble"));
    if (bubbles.length !== 1) return null;
    const candidates = Array.from(bubbles[0].children).flatMap(child => [child, ...Array.from(child.children)]);
    const hosts = candidates.filter(candidate =>
      Array.from(candidate.children).filter(child => child.matches(".mari-message-content")).length === 1);
    return hosts.length === 1 ? hosts[0] : null;
  }
  // Insert a sibling ahead of the native body. CSS hides only that body
  // while the inline preview is present; removing the preview restores it
  // without touching React-owned content, styles or persisted messages.
  function mountSplitPreview(node, target, inline, text, label = true) {
    const wasInline = node.getAttribute("data-tpg-inline-preview") === "true";
    if (inline) {
      const source = Array.from(target.children).find(child => child.matches(".mari-message-content"));
      if (!source) return;
      node.setAttribute("data-tpg-inline-preview", "true");
      if (label) node.setAttribute("data-tpg-preview-label", "true");
      else node.removeAttribute("data-tpg-preview-label");
      if (node.parentElement !== target || node.nextElementSibling !== source)
        target.insertBefore(node, source);
    } else {
      node.removeAttribute("data-tpg-inline-preview");
      node.removeAttribute("data-tpg-preview-label");
      if (node.parentElement !== target || wasInline) target.append(node);
    }
    if (node.textContent !== text) node.textContent = text;
  }
  function renderSplitPreview() {
    splitPreviewQueued = false;
    if (splitPreviewDisposed) return;
    renderPartialRows();
    const visibleChatId = readActiveChatId();
    const run = visibleChatId === activeChatId ? splitPreviews.get(visibleChatId) : undefined;
    const preview = run?.split?.preview();
    if (!preview?.completed || (run.splitPreviewHidden && !preview.canonical && !preview.reconciled) ||
        run.cancelled || run.splitSuperseded || !run.lease.enabled) {
      clearSplitPreview();
      return;
    }
    const rows = Array.from(document.querySelectorAll('[data-message-id][data-message-role="assistant"]'));
    const busy = rows.filter(node => node.getAttribute("aria-busy") === "true");
    const saved = run.splitMessageId ? rows.filter(node => node.getAttribute("data-message-id") === run.splitMessageId) : [];
    // A new RP reply retains the __streaming__ row even after message_saved.
    // Prefer its single live row during the handoff; never guess from an
    // unrelated busy row, or from duplicated saved IDs.
    const live = busy.length === 1 && busy[0].getAttribute("data-message-id") === "__streaming__" &&
      (!run.splitExpected && !run.input?.regenerateMessageId && !run.input?.continueMessageId) ? busy[0] : null;
    const matches = run.splitMessageId
      ? saved.length > 1 ? [] : live ? [live] : saved
      : busy;
    if (matches.length !== 1) { clearSplitPreview(); return; }
    const target = splitDisplayHost(matches[0]);
    if (!target) { clearSplitPreview(); return; }
    if (!splitPreviewNode) {
      splitPreviewNode = document.createElement("div");
      splitPreviewNode.className = "tpg-split-preview";
      splitPreviewNode.setAttribute("aria-label", "분할 번역 미리보기");
      splitPreviewNode.setAttribute("data-no-message-quick-edit", "");
    }
    mountSplitPreview(splitPreviewNode, target,
      automaticTranslation.translationDisplayOnly(visibleChatId), preview.text);
  }
  function queueSplitPreview() {
    if (splitPreviewDisposed || splitPreviewQueued) return;
    splitPreviewQueued = true;
    marinara.setTimeout(renderSplitPreview, 0);
  }
  function onSplitPreview(run) {
    const id = run.lease.chatId;
    // A rewrite hides speculative text until the worker has reconciled
    // against the persisted source. Retain the run for that canonical preview.
    if (run.split && !run.splitSuperseded) splitPreviews.set(id, run);
    else if (splitPreviews.get(id) === run) splitPreviews.delete(id);
    if (activeChatId === id) queueSplitPreview();
  }

  // Only failed messages get a retry control. Observe native transcript reads;
  // don't introduce a task list, polling, or a second persistent translation store.
  let partialChatId;
  const partialRows = new Map();
  const partialNodes = new Map();
  function clearPartialNodes() {
    for (const entry of partialNodes.values()) { entry.node.remove(); entry.previewNode?.remove(); }
    partialNodes.clear();
  }
  function resetPartialChat(chatId) {
    if (partialChatId === chatId) return;
    clearPartialNodes();
    partialRows.clear();
    partialChatId = chatId;
  }
  function onPartialRows(chatId, rows, kind) {
    if (splitPreviewDisposed || readActiveChatId() !== chatId) return;
    resetPartialChat(chatId);
    if (kind === "invalidate") {
      if (!rows.length) partialRows.clear();
      else for (const row of rows) partialRows.delete(row.id);
    } else {
      for (const row of rows) {
        if (typeof row?.id !== "string") continue;
        const extra = parseMessageExtra(row.extra);
        const partial = MARINARA_SPLIT_WORKER.readPartialTranslation(row, extra);
        if (partial) {
          const old = partialRows.get(row.id);
          if (old?.row.content === row.content && old.row.activeSwipeIndex === row.activeSwipeIndex &&
              JSON.stringify(old.partial) === JSON.stringify(partial)) continue;
          partialRows.set(row.id, { row, partial });
        } else if (kind === "retry" && extra.translationSource === row.content &&
            typeof extra.translation === "string" && extra.translation.trim() && extra.translationHidden !== true) {
          // The stock host does not expose a query-cache invalidation API to
          // extensions. Show the saved result until its next native read.
          partialRows.set(row.id, { row, savedText: extra.translation });
        } else partialRows.delete(row.id);
      }
    }
    queueSplitPreview();
  }
  function renderPartialRows() {
    const visibleChatId = readActiveChatId();
    if (visibleChatId !== partialChatId || visibleChatId !== activeChatId) {
      clearPartialNodes();
      return;
    }
    const inline = automaticTranslation.translationDisplayOnly(visibleChatId);
    const activeRun = splitPreviews.get(visibleChatId);
    const activeId = activeRun?.split ? activeRun.splitMessageId : undefined;
    for (const [id, entry] of partialNodes) {
      if (id === activeId || entry.inline !== inline || partialRows.get(id) !== entry.state || !entry.node.isConnected ||
          !entry.row.isConnected || entry.row.getAttribute("data-message-id") !== id ||
          entry.row.getAttribute("aria-busy") === "true" ||
          entry.node.parentElement !== splitDisplayHost(entry.row) ||
          (entry.previewNode && entry.previewNode.parentElement !== entry.node.parentElement)) {
        entry.node.remove();
        entry.previewNode?.remove();
        partialNodes.delete(id);
      }
    }
    if (!partialRows.size) return;
    const messages = Array.from(document.querySelectorAll('[data-message-id][data-message-role="assistant"]'));
    for (const [id, state] of partialRows) {
      if (id === activeId || partialNodes.has(id)) continue;
      const matches = messages.filter(node => node.getAttribute("data-message-id") === id &&
        node.getAttribute("aria-busy") !== "true");
      if (matches.length !== 1) continue;
      const target = splitDisplayHost(matches[0]);
      if (!target) continue;
      const node = document.createElement("div");
      node.className = "tpg-split-retry";
      node.setAttribute("data-no-message-quick-edit", "");
      let previewNode;
      if (state.savedText) {
        node.className = "tpg-split-preview";
        node.setAttribute("aria-label", "저장된 분할 번역");
        mountSplitPreview(node, target, inline, state.savedText, false);
      } else {
        if (inline && state.partial.chunks.some(chunk => chunk.translation !== undefined && chunk.source.trim())) {
          previewNode = document.createElement("div");
          previewNode.className = "tpg-split-preview";
          previewNode.setAttribute("aria-label", "분할 번역 미리보기");
          previewNode.setAttribute("data-no-message-quick-edit", "");
          mountSplitPreview(previewNode, target, true, state.partial.chunks.map(MARINARA_SPLIT_WORKER.joinChunk).join(""));
        }
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "실패 구간 재시도";
        const notice = document.createElement("span");
        notice.setAttribute("role", "status");
        button.addEventListener("click", async () => {
          if (state.busy || partialRows.get(id) !== state || readActiveChatId() !== visibleChatId) return;
          state.busy = true;
          button.disabled = true;
          notice.textContent = "";
          try {
            const result = await automaticTranslation.retryPartial(visibleChatId, id, state.row.activeSwipeIndex ?? 0, state.row.content);
            if (!result.complete) {
              const next = partialRows.get(id);
              if (next) next.error = result.error || "일부 구간 번역에 실패했습니다.";
              notice.textContent = next?.error || "";
            }
          } catch (error) {
            state.error = error instanceof Error ? error.message : String(error);
            notice.textContent = state.error;
          } finally {
            state.busy = false;
            button.disabled = false;
            queueSplitPreview();
          }
        });
        button.disabled = !!state.busy;
        notice.textContent = state.error || "";
        node.append(button, notice);
      }
      if (!state.savedText) target.append(node);
      partialNodes.set(id, { node, previewNode, state, row: matches[0], inline });
    }
  }

  const style = document.createElement("style");
  style.dataset.translationPresetsGlossary = marinara.extension.id;
  style.textContent = `
    [${PANEL_ATTRIBUTE}] { width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; margin-top: 14px; border-top: 1px solid var(--border); padding-top: 14px; }
    .tpg-form { display: grid; grid-template-columns: minmax(0, 1fr); width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; gap: 10px; color: var(--foreground); font-family: inherit; }
    .tpg-limit-notice { position: fixed; right: 16px; bottom: 16px; z-index: 10000; display: flex; align-items: start; gap: 12px; max-width: min(440px, calc(100vw - 32px)); border: 1px solid var(--destructive); border-radius: 9px; background: var(--background); padding: 12px; color: var(--foreground); font: inherit; font-size: .75rem; line-height: 1.5; box-shadow: 0 4px 16px #0003; }
    .tpg-branch-notice { top: 16px; bottom: auto; }
    .tpg-limit-notice button { flex: none; border: 1px solid var(--border); border-radius: 6px; background: var(--secondary); padding: 4px 8px; color: var(--foreground); font: inherit; cursor: pointer; }
    .tpg-section-title { margin: 6px 0 -2px; color: var(--foreground); font-size: .75rem; font-weight: 700; line-height: 1.35; }
    .tpg-preset-editor { display: grid; gap: 10px; border: 1px solid var(--border); border-radius: 9px; background: color-mix(in oklch, var(--secondary) 62%, transparent); padding: 10px; }
    .tpg-form > *, .tpg-split-sizes > *, .tpg-split-rule-header, [data-tpg-split-rules] { min-width: 0; max-width: 100%; box-sizing: border-box; }
    .tpg-preset-editor, .tpg-incoming-voice, .tpg-free-context, .tpg-context-options, .tpg-split-settings, .tpg-split-controls, .tpg-split-options, .tpg-split-switch-options, .tpg-split-rule, .tpg-field { grid-template-columns: minmax(0, 1fr); min-width: 0; }
    .tpg-preset-editor[hidden] { display: none; }
    .tpg-toggle-row { display: inline-flex; align-items: center; justify-self: start; gap: 7px; padding-block: 1px; cursor: pointer; }
    .tpg-toggle-row strong { color: var(--foreground); font-size: .6875rem; font-weight: 650; }
    .tpg-toggle-row input { width: 15px; height: 15px; flex: none; margin: 0; accent-color: var(--primary); }
    .tpg-toggle-row:focus-within { outline: 2px solid var(--primary); outline-offset: 2px; }
    .tpg-incoming-voice { display: grid; gap: 5px; }
    .tpg-incoming-voice[hidden] { display: none; }
    .tpg-free-context { display: grid; gap: 5px; }
    .tpg-free-context[hidden] { display: none; }
    .tpg-context-options { display: grid; gap: 7px; margin-top: -4px; padding-left: 22px; }
    .tpg-context-options[hidden] { display: none; }
    .tpg-context-toggles { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; }
    .tpg-context-toggles .tpg-toggle-row { font-size: .6875rem; color: var(--muted-foreground); }
    .tpg-split-retry { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 8px; font-size: .75rem; }
    .tpg-split-retry button { border: 1px solid var(--border); border-radius: 6px; background: var(--secondary); color: var(--foreground); padding: 4px 8px; cursor: pointer; font: inherit; }
    .tpg-split-retry button:disabled { opacity: .5; cursor: default; }
    .tpg-split-retry span { color: var(--destructive); }
    .tpg-split-preview, .tpg-split-retry { width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; align-self: stretch; }
    .tpg-split-preview[data-tpg-inline-preview="true"] ~ .mari-message-content { display: none !important; }
    .tpg-split-preview[data-tpg-inline-preview="true"] { margin: 0; padding: 0; border: 0; }
    .tpg-split-preview[data-tpg-preview-label="true"]::before { content: "번역 미리보기"; display: block; margin-bottom: 6px; font-size: .6875rem; font-weight: 500; color: var(--muted-foreground); }
    .tpg-split-preview { display: block; white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 10px; padding: 8px 10px; border-top: 1px solid var(--border); color: var(--foreground); font: inherit; }
    .tpg-context-count { max-width: 130px; }
    .tpg-split-settings, .tpg-split-controls, .tpg-split-options, .tpg-split-switch-options { display: grid; gap: 7px; }
    .tpg-split-settings[hidden], .tpg-split-controls[hidden], .tpg-split-options[hidden], .tpg-split-switch-options[hidden] { display: none; }
    .tpg-split-options, .tpg-split-switch-options { padding-left: 22px; }
    .tpg-split-sizes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .tpg-split-rule { display: grid; gap: 5px; margin-bottom: 6px; }
    .tpg-split-rule-header { display: flex; gap: 4px; align-items: center; }
    .tpg-split-rule-header select { flex: 1 1 0%; width: 0; min-width: 0; max-width: 100%; box-sizing: border-box; }
    .tpg-split-rule textarea { width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; resize: vertical; }
    .tpg-split-rule textarea, .tpg-split-rule select { background: var(--secondary); color: var(--foreground); border: 1px solid var(--border); border-radius: 6px; font: inherit; padding: 6px; font-size: .75rem; }
    .tpg-split-rule button { flex: 0 0 auto; background: var(--secondary); color: var(--foreground); border: 1px solid var(--border); border-radius: 6px; padding: 3px 6px; cursor: pointer; }
    .tpg-split-rule button:disabled { opacity: .4; cursor: default; }
    .tpg-field { display: grid; gap: 4px; color: var(--muted-foreground); font-size: .6875rem; font-weight: 600; }
    .tpg-field input, .tpg-field select, .tpg-field textarea, .tpg-standalone-textarea, .tpg-standalone-select { width: 100%; min-width: 0; max-width: 100%; box-sizing: border-box; border: 1px solid transparent; border-radius: 8px; outline: none; background: var(--secondary); padding: 8px 10px; color: var(--foreground); font: inherit; font-size: .75rem; font-weight: 400; line-height: 1.45; }
    .tpg-field textarea::placeholder, .tpg-standalone-textarea::placeholder { color: var(--muted-foreground); opacity: .65; }
    .tpg-field textarea { min-height: 76px; resize: vertical; }
    .tpg-standalone-textarea { min-height: 60px; resize: vertical; }
    .tpg-field input:focus, .tpg-field select:focus, .tpg-field textarea:focus, .tpg-standalone-textarea:focus, .tpg-standalone-select:focus { border-color: color-mix(in oklch, var(--primary) 50%, transparent); box-shadow: 0 0 0 2px color-mix(in oklch, var(--primary) 18%, transparent); }
    .tpg-field input[readonly], .tpg-field textarea[readonly] { opacity: .72; cursor: default; }
    .tpg-actions, .tpg-actions-left, .tpg-upgrade-choice { display: flex; align-items: center; gap: 7px; }
    .tpg-actions { min-width: 0; max-width: 100%; justify-content: space-between; flex-wrap: nowrap; overflow-x: auto; padding-bottom: 2px; }
    .tpg-actions [hidden] { display: none; }
    .tpg-actions-left { min-width: max-content; flex: 1 0 auto; flex-wrap: nowrap; }
    .tpg-upgrade-choice { flex: none; white-space: nowrap; }
    .tpg-upgrade-choice .tpg-help { margin: 0; }
    dialog.tpg-shared-dialog { position: fixed; inset: 0; margin: auto; box-sizing: border-box; width: min(420px, calc(100vw - 32px)); max-width: none; height: fit-content; max-height: 85dvh; overflow: auto; border: 1px solid var(--border); border-radius: 12px; padding: 20px; background: var(--background); color: var(--foreground); box-shadow: 0 12px 40px rgba(0,0,0,.18); }
    dialog.tpg-shared-dialog[open] { display: flex; flex-direction: column; gap: 12px; }
    dialog.tpg-shared-dialog:not([open]) { display: none; }
    .tpg-shared-dialog > .tpg-section-title { margin: 0 0 4px; font-size: 1rem; line-height: 1.4; }
    .tpg-shared-dialog > .tpg-toggle-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0; min-height: 28px; font-size: .875rem; }
    .tpg-shared-dialog > .tpg-toggle-row input { flex: none; margin: 0; }
    .tpg-glossary-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .tpg-glossary-heading > .tpg-section-title { margin: 0; }
    .tpg-glossary-heading > .tpg-actions { display: flex; justify-content: flex-end; gap: 6px; margin: 0 0 0 auto; }
    .tpg-shared-dialog > .tpg-toggle-row:focus-within { outline: none; box-shadow: none; }
    .tpg-shared-dialog > .tpg-shared-editor { border-top: 1px solid var(--border); padding-top: 12px; }
    .tpg-shared-dialog > .tpg-shared-editor { display: grid; gap: 8px; }
    .tpg-shared-dialog .tpg-shared-editor-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .tpg-shared-dialog .tpg-shared-editor-label { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; min-width: 0; }
    .tpg-shared-dialog .tpg-shared-editor-label > h5 { margin: 0; font-size: .875rem; }
    .tpg-shared-dialog .tpg-shared-editor-label > .tpg-help { margin: 0; }
    .tpg-shared-dialog > .tpg-shared-editor > textarea { box-sizing: border-box; width: 100%; }
    .tpg-shared-dialog > .tpg-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
    .tpg-shared-dialog > .tpg-actions > button { min-height: 36px; padding-inline: 14px; font-size: .8125rem; }
    .tpg-shared-dialog [data-tpg-import-shared] { background: var(--primary); color: var(--primary-foreground); border-color: transparent; }
    .tpg-shared-dialog::backdrop { background: rgba(0,0,0,.45); }
    .tpg-shared-dialog [hidden] { display: none !important; }
    .tpg-actions button, .tpg-cancel, .tpg-save { min-height: 32px; border: 1px solid var(--border); border-radius: 7px; background: var(--secondary); padding: 6px 9px; color: var(--foreground); font: inherit; font-size: .6875rem; font-weight: 650; cursor: pointer; }
    .tpg-actions button { flex: none; white-space: nowrap; }
    .tpg-cancel { justify-self: start; }
    .tpg-cancel[hidden] { display: none; }
    .tpg-actions button:hover:not(:disabled), .tpg-cancel:hover { border-color: color-mix(in oklch, var(--primary) 35%, var(--border)); }
    .tpg-actions button:focus-visible, .tpg-cancel:focus-visible, .tpg-save:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
    .tpg-actions button:disabled, .tpg-save:disabled { cursor: not-allowed; opacity: .45; }
    .tpg-help { margin: -3px 0 0; color: var(--muted-foreground); font-size: .6875rem; line-height: 1.5; }
    .tpg-status { min-height: 1em; color: var(--muted-foreground); font-size: .6875rem; }
    [data-tpg-status][data-kind="error"] { color: var(--destructive); }
    [data-tpg-status][data-kind="success"] { color: var(--primary); }
    .tpg-save { flex: none; margin-left: auto; border-color: transparent; background: var(--primary); color: var(--primary-foreground); padding-inline: 14px; }
    @media (max-width: 640px) {
      .tpg-actions { align-items: center; }
      .tpg-actions-left button { min-height: 38px; }
      .tpg-save { min-height: 38px; }
    }
  `;
  document.head.append(style);

  const automaticTranslation = createMarinaraAutomaticTranslation({
    marinara,
    fetch: (input, init) => originalFetch.call(window, input, init),
    headersFor: requestHeaders,
    scopeFor: (chatId) => currentScope(storedConfig, chatId),
    gameSource: (message) => MARINARA_GAME_TRANSLATION.buildGameTranslationSource(message),
    translate: translateAutomaticRequest,
    createSplitPreparation,
    onSplitPreview,
    onPartialRows,
    onTranslationDisplayChange: chatId => {
      if (chatId === activeChatId && (splitPreviews.has(chatId) || partialRows.size || partialNodes.size)) queueSplitPreview();
    },
  });
  let runtimeActive = true;
  const managedFetch = (input, init) => runtimeActive
    ? automaticTranslation.fetch(input, init, routedFetch)
    : originalFetch.call(window, input, init);
  const restoreAutomaticTranslation = () => automaticTranslation.pagehide();
  window.addEventListener("pagehide", restoreAutomaticTranslation);
  window.fetch = managedFetch;
  const observer = new MutationObserver(() => {
    if (splitPreviews.has(activeChatId) || partialRows.size || partialNodes.size) queueSplitPreview();
    if (injectQueued) return;
    injectQueued = true;
    marinara.setTimeout(injectPanels, 0);
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-expanded", "aria-busy", "data-message-id"] });

  const chatPoll = marinara.setInterval(() => {
    keepBranchCopyNotice();
    const nextChatId = readActiveChatId();
    if (nextChatId === activeChatId) return;
    activeChatId = nextChatId;
    chatGeneration++;
    clearSplitPreview();
    resetPartialChat(nextChatId);
    if (splitPreviews.has(activeChatId) || partialRows.size) queueSplitPreview();
    populateAllForms();
  }, 250);

  marinara.onCleanup(() => {
    runtimeActive = false;
    if (window.fetch === managedFetch) window.fetch = originalFetch;
    window.removeEventListener("pagehide", restoreAutomaticTranslation);
    const restoration = automaticTranslation.cleanup();
    observer.disconnect();
    splitPreviewDisposed = true;
    splitPreviews.clear();
    clearSplitPreview();
    clearPartialNodes();
    partialRows.clear();
    marinara.clearInterval(chatPoll);
    style.remove();
    document.querySelectorAll(`[${PANEL_ATTRIBUTE}]`).forEach((panel) => panel.remove());
    forms.clear();
    translationLimitNotice?.remove();
    branchCopyNotice?.remove();
    branchCopyNotice = null;
    return restoration;
  });

  void marinara.storage
    .get()
    .then((value) => {
      storedConfig = normalizeStoredConfig(value?.config);
      sharedGlossaries = normalizeSharedGlossaries(value?.sharedGlossaries);
      autoImportSharedGlossaries = value?.shell?.autoImportSharedGlossaries === true;
      void automaticTranslation.start(value).catch((error) => marinara.log.warn("자동 번역 초기화 실패", error));
      injectPanels();
    })
    .catch((error) => {
      storedConfig = normalizeStoredConfig(null);
      sharedGlossaries = normalizeSharedGlossaries(null);
      void automaticTranslation.start(null).catch((failure) => marinara.log.warn("자동 번역 초기화 실패", failure));
      marinara.log.warn(`${EXTENSION_LABEL}: 저장된 설정을 불러오지 못해 기본값을 사용합니다.`, error);
      injectPanels();
    });
})(marinara);

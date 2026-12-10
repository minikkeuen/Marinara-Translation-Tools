import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const files = manifest.config.jsPath;
assert(Array.isArray(files));
assert.equal(files.at(-1), "extension.js");
assert.equal(files.filter((file) => file.startsWith("prompts/")).length, 7);
const source = files.map((file) => {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  new vm.Script(text, { filename: file });
  return text;
}).join("\n\n");
new vm.Script(source);
const entry = fs.readFileSync(path.join(root, "extension.js"), "utf8");
assert(!entry.includes("You are an expert literary and roleplay translator."));
for (const removed of ["defaultConnectionId", "createChatWithTranslationDefaults", "applyTranslationDefaults"]) {
  assert(!entry.includes(removed), `${removed} must not remain in the extension`);
}

function load(text) {
  const requests = [];
  const messages = [
    { role: "user", content: "earlier input" },
    { role: "assistant", content: "earlier output", extra: { translation: "이전 출력" } },
    { role: "assistant", content: "source text" },
  ];
  const box = {
    marinara: {
      extension: { id: "test" }, storage: {}, onCleanup() {},
      log: { warn() {} },
    },
    window: {
      location: { href: "http://localhost/" },
      async fetch(input, init) {
        if (init?.method === "GET") return { ok: true, async json() { return messages; } };
        const raw = typeof init?.body === "string" ? init.body : await input.clone().text();
        requests.push(JSON.parse(raw));
        return { ok: true };
      },
    },
    localStorage: { getItem() { return "chat-test"; } },
    URL, Request, Headers,
  };
  const marker = '  const style = document.createElement("style");';
  assert(text.includes(marker));
  const expose = `globalThis.api = {
    BUILTIN_PRESETS, V2_PRESETS, ADDITIONAL_BUILTIN_PRESETS,
    normalizePresets, normalizeStoredConfig, upgradePresetConfig,
    glossarySection, freeContextSection, composeIncomingPrompt,
    buildSystemPrompt, buildContextualText, routedFetch,
    set(value) { storedConfig = normalizeStoredConfig(value); },
    scope() { return currentScope(); },
  }; return;\n`;
  vm.runInNewContext(text.replace(marker, expose + marker), box);
  return { ...box.api, requests };
}

const current = load(source);
const fingerprints = JSON.parse(fs.readFileSync(path.join(root, "tests/prompt-fingerprints.json"), "utf8"));
for (const [name, expected] of Object.entries(fingerprints)) {
  const actual = createHash("sha256").update(JSON.stringify(name === "ADDITIONAL_BUILTIN_PRESETS" ? current[name].slice(0, 5) : current[name])).digest("hex");
  assert.equal(actual, expected, `${name}: prompt text or preset metadata changed`);
}
const json = (value) => JSON.parse(JSON.stringify(value));
const states = [
  {},
  { presetV2Updated: true, keepLegacyPresets: true },
  { presetV2Updated: true, keepLegacyPresets: false },
];
const custom = [{ id: "custom-test", name: "사용자 정의", prompt: "custom prompt" }];
const paraphraseRule = "- Omit routine dialogue tags. Preserve meaningful actions, vocal qualities, and emotions.";
const rhythmRule = "- Preserve hesitations, interruptions, self-corrections, and unspoken words through natural dialogue rhythm.";
const koreanTagRule = "- 단순 발화 표지(말했다, 답했다, 대답했다, 물었다, 동의했다, 말하며, 말하면서 등)는 번역하지 않고 생략한다.";
const koreanActionRule = "- 동반 행동·표정·목소리·감정은 불필요한 발화 동사 없이 자연스러운 서술로 옮긴다.";
const koreanRhythmRule = "- 머뭇거림, 말 끊김, 정정, 삼킨 말 등은 한국어 대사의 자연스러운 호흡으로 살린다.";
const paraphraseV2Ids = ["builtin-english-paraphrase-korean-v2", "builtin-chinese-paraphrase-korean-v2"];
assert.equal(current.ADDITIONAL_BUILTIN_PRESETS.length, 7);
const inputPresetNames = ["문학·RP·3인칭 지문 인풋용", "문학·RP·3인칭 지문 인풋용 대사 병기"];
assert.equal(
  createHash("sha256").update(JSON.stringify(current.ADDITIONAL_BUILTIN_PRESETS.slice(0, 3))).digest("hex"),
  "19eefd20c4bb992d4c058298062ebecbab74685ee63c7470ff3b93b4d93ff774",
  "Additional output preset text and metadata must match the approved revision",
);
for (const state of states) {
  const result = current.normalizePresets(custom, state);
  assert.equal(new Set(result.map((preset) => preset.id)).size, result.length);
  assert.equal(result.at(-1).prompt, "custom prompt");
  for (const id of paraphraseV2Ids) {
    const legacyId = id.slice(0, -3);
    const legacy = result.find((item) => item.id === legacyId);
    const v2 = result.find((item) => item.id === id);
    assert(legacy?.builtin && v2?.builtin && v2.replace);
    assert.equal(v2.name, legacy.name + " v2");
    assert(!legacy.prompt.includes(paraphraseRule));
    const koreanActionExamples = id === "builtin-english-paraphrase-korean-v2"
      ? "  - 예) He said, handing her the glass. → 그는 그녀에게 잔을 건넸다.\n  - 예) He replied, his voice dropping. → 그의 목소리가 가라앉았다."
      : "  - 예) 他说着，把酒杯递给她。 → 그는 그녀에게 잔을 건넸다.\n  - 예) 他回答道，声音低了下来。 → 그의 목소리가 가라앉았다.";
    assert.equal(v2.prompt, legacy.prompt
      .replace(/^> \*\*Core Principle\*\*:.*$/m, "> **Core Principle**: Write as a native literary author in {{targetLanguage}}, not as a translator. Preserve the source's meaning, characterization, atmosphere, and emotional effect without carrying over its linguistic structures, phrasing, or narrative conventions.")
      .replace("- 문맥상 명확한 경우 주어를 생략한다.", "- 원문의 어순, 문장 구조, 품사, 연결 방식에 얽매이지 않고 한국어 창작 소설의 자연스러운 문체로 재구성한다.\n- 의미 전달에 불필요한 주어, 대명사, 소유격, 발화 표지, 반복 표현은 생략한다.")
      .replace("- 원문의 조사·소유격·수식 구조를 직역하지 않고, 한국어에 맞게 생략·변환하거나 재구성한다.", "- 조사와 수식 구조는 한국어 문맥에 맞게 변환한다.")
      .replace("- 중국어의 소유·수식·명사화 구조를 일대일 대응하지 않고, 한국어에 맞게 생략·변환하거나 동사·절 등의 자연스러운 구조로 재구성한다.", "- 중국어의 명사화·수식 구조는 한국어의 자연스러운 동사·절 등으로 변환한다.")
      .replace("- 욕설·비속어·애칭·관용구·숙어·비유는 원문의 의미와 효과를 살리는 자연스러운 한국어 표현으로 현지화한다.", "- 욕설·비속어·애칭은 원문의 의미와 효과를 살리는 자연스러운 한국어 표현으로 현지화한다.")
      .replace("- 관용구·숙어·비유는 원문의 의미와 효과를 살리는 자연스러운 한국어 표현으로 현지화한다.\n", "")
      .replace("## 어휘·표현\n\n", "## 어휘·표현\n\n- 원문의 비유와 관용적 표현은 표면적인 표현보다 의미와 정서적 효과를 중심으로 옮긴다.\n")
      .replace("- Output ONLY the translated text.", "- Preserve factual details, actions, their agents, quantities, and sequence of events.\n- Output ONLY the translated text.")
      .replace("## Rules\n\n", "## Rules\n\n" + paraphraseRule + "\n" + rhythmRule + "\n")
      .replace("## 대사\n\n", "## 대사\n\n" + koreanTagRule + "\n" + koreanActionRule + "\n" + koreanActionExamples + "\n")
      .replace(koreanRhythmRule + "\n", ""));
    assert(!legacy.prompt.includes(koreanTagRule));
    assert(!legacy.prompt.includes(koreanActionRule));
    assert(v2.prompt.includes(koreanTagRule));
    assert(v2.prompt.includes(koreanActionRule));
    assert(legacy.prompt.includes(koreanRhythmRule));
    assert(!v2.prompt.includes(koreanRhythmRule));
    assert(v2.prompt.includes(paraphraseRule));
    assert(v2.prompt.length <= 5000);
    assert.equal(result.indexOf(v2), result.indexOf(legacy) + 1);
    const config = current.normalizeStoredConfig({ ...state, chats: { "chat-test": { incomingPresetId: legacyId } } });
    assert.equal(config.chats["chat-test"].incomingPresetId, legacyId);
  }
  for (const name of inputPresetNames) {
    const preset = result.find((item) => item.name === name);
    assert(preset?.builtin && preset.replace, `${name} is available regardless of catalog upgrade state`);
    assert(preset.prompt.length <= 5000, `${name} fits the native prompt limit`);
  }
}

for (const name of inputPresetNames) {
  const preset = current.normalizePresets([]).find((item) => item.name === name);
  current.set({ chats: { "chat-test": { outgoingPresetId: preset.id } } });
  const body = { text: '그는 웃었다. "안녕."', targetLanguage: "English", provider: "ai", connectionId: "test", systemPrompt: preset.prompt };
  await current.routedFetch("http://localhost/api/translate", { method: "POST", body: JSON.stringify(body) });
  assert.deepEqual(json(current.requests.at(-1)), body, `${name} reaches AI translation unchanged`);
}

current.set({ chats: { "chat-test": { glossary: "A = B" } } });
const googleBody = { text: "A", targetLanguage: "ko", provider: "google" };
await current.routedFetch("http://localhost/api/translate", {
  method: "POST",
  body: JSON.stringify(googleBody),
});
assert.deepEqual(json(current.requests.at(-1)), googleBody, "Non-AI translation requests must remain unchanged");

// Optional pre-refactor source comparison, using a read-only baseline copy.
if (process.argv[2]) {
  const oldSource = fs.readFileSync(process.argv[2], "utf8");
  const previous = load(oldSource);
  const ui = (text) => text.match(/form\.innerHTML = `([\s\S]*?)`;\n/)[1];
  assert.equal(ui(entry), ui(oldSource), "UI markup changed");
  assert.equal(entry.slice(entry.indexOf("  const style =")), oldSource.slice(oldSource.indexOf("  const style =")), "UI styles or startup changed");
  for (const state of states) {
    const withoutV2 = (presets) => presets.filter((preset) => !paraphraseV2Ids.includes(preset.id));
    assert.deepEqual(json(withoutV2(current.normalizePresets(custom, state))), json(withoutV2(previous.normalizePresets(custom, state))));
    const config = { ...state, presets: custom, defaults: { outgoingPresetId: "custom-test" } };
    const withoutV2Config = (value) => ({ ...value, presets: withoutV2(value.presets) });
    assert.deepEqual(json(withoutV2Config(current.normalizeStoredConfig(config))), json(withoutV2Config(previous.normalizeStoredConfig(config))));
    for (const keep of [false, true]) {
      assert.deepEqual(json(withoutV2Config(current.upgradePresetConfig(config, keep))), json(withoutV2Config(previous.upgradePresetConfig(config, keep))));
    }
  }
  for (const raw of ["", "A = B", "A = B\nC = D", "invalid", "A = B\nA = B"]) {
    for (const text of ["A", "B", "A B", "none", "C"]) {
      assert.equal(current.glossarySection(raw, text, "Korean"), previous.glossarySection(raw, text, "Korean"));
    }
  }
  for (const text of ["", "  ", "중세 유럽풍 판타지", "<context>&</context>", "&".repeat(2000)]) {
    assert.equal(current.freeContextSection(text), previous.freeContextSection(text));
  }
  for (const enabled of [false, true]) {
    for (const text of ["", "  지침  ", "first\nsecond"]) {
      assert.equal(current.composeIncomingPrompt("base", enabled, text), previous.composeIncomingPrompt("base", enabled, text));
    }
  }
  for (const freeContextEnabled of [false, true]) {
    for (const contextEnabled of [false, true]) {
      for (const contextIncludeUserInput of [false, true]) {
        for (const targetLanguage of ["Korean", "Chinese", "Japanese", "English"]) {
          const config = {
            presetV2Updated: true, keepLegacyPresets: false,
            chats: { "chat-test": {
              glossary: "A = B", freeContextEnabled, freeContext: "중세 판타지",
              contextEnabled, contextIncludeUserInput,
              contextIncludeOriginal: true, contextIncludeTranslation: true,
            } },
          };
          current.set(config); previous.set(config);
          const body = { text: "source text", targetLanguage, systemPrompt: "base", connectionId: "test-connection", provider: "ai" };
          for (const hasContext of [false, true]) {
            assert.equal(current.buildSystemPrompt(body, hasContext), previous.buildSystemPrompt(body, hasContext));
            assert.equal(current.buildSystemPrompt({ ...body, systemPrompt: "x".repeat(6000) }, hasContext), previous.buildSystemPrompt({ ...body, systemPrompt: "x".repeat(6000) }, hasContext));
          }
          const init = { method: "POST", body: JSON.stringify(body) };
          await current.routedFetch("http://localhost/api/translate", init);
          await previous.routedFetch("http://localhost/api/translate", init);
          assert.deepEqual(current.requests.at(-1), previous.requests.at(-1), "Translation request changed");
        }
      }
    }
  }
  console.log("Pre-refactor comparison: UI, catalog variants, configuration, migrations, references, and 32 routed requests are identical.");
}
console.log("Manifest file order, independent/combined syntax, and exact preset fingerprints passed.");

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
  const presets = name === "ADDITIONAL_BUILTIN_PRESETS" ? current[name].slice(0, 5)
    : name === "PARAPHRASE_V2_PRESETS" ? current.ADDITIONAL_BUILTIN_PRESETS.slice(5)
    : current[name];
  const actual = createHash("sha256").update(JSON.stringify(presets)).digest("hex");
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
const koreanTagRule = "- 단순 발화 표지(말했다, 답했다, 대답했다, 물었다, 동의했다, 말하며, 말하면서 등)는 번역하지 않고 생략한다.";
const koreanActionRule = "- 동반 행동·표정·목소리·감정은 불필요한 발화 동사 없이 자연스러운 서술로 옮긴다.";
const koreanRhythmRule = "- 머뭇거림, 말 끊김, 정정, 삼킨 말 등은 한국어 대사의 자연스러운 호흡으로 살린다.";
function orderParaphraseV2(prompt) {
  const markdownRule = prompt.match(/^(- Preserve markdown(?: formatting)? and special characters such as \*asterisks\*\.)$/m)[0];
  const prefix = prompt.slice(0, prompt.indexOf("## 대사\n\n"))
    .replace(markdownRule + "\n", "")
    .replace("- Output ONLY the translated text.", markdownRule + "\n- Output ONLY the translated text.");
  const headings = ["## 대사", "## 서술", "## 문장·문법", "## 어휘·표현"];
  const sections = headings.map((heading, i) => prompt.slice(
    prompt.indexOf(heading + "\n\n"),
    i + 1 < headings.length ? prompt.indexOf(headings[i + 1] + "\n\n") : prompt.length,
  ).trimEnd());
  return prefix + [sections[2], sections[3], sections[1], sections[0]].join("\n\n");
}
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
    const expected = legacy.prompt
      .replace(/^> \*\*Core Principle\*\*:.*$/m, "> **Core Principle**: The translation should read as if originally written in {{targetLanguage}}, free of translationese. Preserve what the source means and how it feels, including its literary effect, rather than its surface wording, grammatical structures, or part-of-speech choices.")
      .replace("- 문맥상 명확한 경우 주어를 생략한다.", "- 원문의 어순·품사·문장 구조·연결 방식에 얽매이지 않고 자연스러운 한국어 문장으로 재구성한다.\n- 문맥상 명확한 주어·대명사·소유격과 불필요한 반복 표현은 생략한다.")
      .replace("- 욕설·비속어·애칭·관용구·숙어·비유는 원문의 의미와 효과를 살리는 자연스러운 한국어 표현으로 현지화한다.", "- 욕설·비속어·애칭은 원문의 의미와 효과를 살리는 자연스러운 한국어 표현으로 현지화한다.")
      .replace("- 관용구·숙어·비유는 원문의 의미와 효과를 살리는 자연스러운 한국어 표현으로 현지화한다.\n", "")
      .replace("## 어휘·표현\n\n", "## 어휘·표현\n\n- 원문의 단어·구절을 일대일로 대응하지 않고, 특히 동사와 형용사의 사전적 직역을 피하여 대상과 상황에 맞는 자연스러운 한국어 어휘와 서술어를 사용한다.\n- 관용구·숙어·비유는 표면적 표현을 직역하지 않고, 원문의 의미와 정서적 효과를 살리는 자연스러운 한국어 표현으로 현지화한다.\n- 수치는 문맥상 한글 표기가 더 자연스러운 경우를 제외하고 아라비아 숫자로 표기한다.\n")
      .replace("- Output ONLY the translated text.", "- Preserve factual details, actions, their agents, quantities, and sequence of events.\n- Output ONLY the translated text.")
      .replace("## 대사\n\n", "## 대사\n\n" + koreanTagRule + "\n" + koreanActionRule + "\n" + koreanActionExamples + "\n")
      .replace("- 대사는 원문의 말투와 뉘앙스를 살리되, 인물 관계와 맥락에 따라 적절한 존비어, 높임 수준, 호칭, 어미로 재현하여 관계성과 말투가 한국어에서 자연스럽게 느껴지도록 현지화한다.", "- 원문의 말투와 뉘앙스를 살리면서 인물 관계와 맥락에 맞는 자연스러운 한국어 존비어·높임 수준·호칭·어미를 사용한다.");
    assert.equal(v2.prompt, orderParaphraseV2(expected));
    assert(!legacy.prompt.includes(koreanTagRule));
    assert(!legacy.prompt.includes(koreanActionRule));
    assert(v2.prompt.includes(koreanTagRule));
    assert(v2.prompt.includes(koreanActionRule));
    assert(legacy.prompt.includes(koreanRhythmRule));
    assert(v2.prompt.includes(koreanRhythmRule));
    assert(!v2.prompt.includes(paraphraseRule));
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

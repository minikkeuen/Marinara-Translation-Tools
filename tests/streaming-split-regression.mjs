import { test } from "node:test";
import { webcrypto, createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const scripts = ["split-translation.js", "split-translation-worker.js"]
  .map(name => readFileSync(new URL("../" + name, import.meta.url), "utf8")).join("\n");
const { core, worker } = runInNewContext(scripts + "\n({ core: MARINARA_SPLIT_TRANSLATION, worker: MARINARA_SPLIT_WORKER })", {
  AbortController, Set, RangeError, Error, Intl, crypto: webcrypto, TextEncoder,
});
// Compare cross-realm arrays and objects as ordinary JSON values.
const same = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);
const { chooseTranslationSplit, minimumSplitRemainder, splitTranslationConfig, StreamingSplitIndex } = core;
const { createSplitTranslation, reconcileSplitChunks, readPartialTranslation, retryPartialTranslation, translationModelStatePatch, inheritedTranslationConnection } = worker;

const p = (n) => "가".repeat(Math.ceil(n / .9));

test("split settings and remainder formula", () => {
  same(splitTranslationConfig({}), { enabled: false, start: 1500, target: 1000 });
  assert.equal(minimumSplitRemainder(1500, 1000), 500);
  assert.equal(minimumSplitRemainder(2500, 1500), 750);
  assert.throws(() => minimumSplitRemainder(1000, 1000), RangeError);
});

test("split keeps a substantial tail and selects the nearest eligible paragraph", () => {
  const first = p(950) + "\n\n";
  const source = first + p(200) + "\n\n" + p(400);
  assert.equal(chooseTranslationSplit(source, 1500, 1000), first.length);
  assert.equal(chooseTranslationSplit(p(1000) + "\n\n" + p(400), 1500, 1000), null);
  assert.equal(chooseTranslationSplit(p(2001), 1500, 1000), null);
});

test("split preserves original offsets and avoids fenced code and tags", () => {
  const block = "<tracker>" + p(1000) + "\n\n" + p(1000) + "</tracker>\n\n";
  const a = p(1000) + "\n\n";
  assert.equal(chooseTranslationSplit(block + a + p(600), 1500, 1000, new Set(["tracker"])), (block + a).length);
  const fence = "~~~\n" + p(1000) + "\n\n" + p(1000) + "\n~~~\n\n";
  const cut = chooseTranslationSplit(fence + p(600), 1500, 1000);
  assert.equal(cut, fence.length);
  assert.equal(chooseTranslationSplit("<tracker>" + p(3000) + "\n\n" + p(500), 1500, 1000), null);
});

test("streaming index matches the original calculation at every incremental boundary", () => {
  const examples = [
    "가나다\n\nmore text\n\ntail 🐈 end",
    "가나다\n\n<tracker a=\"x\">hidden\n\n<tracker>nested</tracker>more</tracker>\n\nnext text",
    "first\n\n```js\na\n\nb\n```\n\nend and more",
    "before\n\n<unfinished attr='long\n\ntext'>inside\n\nend</unfinished>\n\nafter",
    "one\r\n\r\ntwo\n\n<!-- hidden\n\ncomment -->\n\nthree",
  ];
  for (const keep of [new Set(), new Set(["tracker", "unfinished"])]) {
    for (const text of examples) {
      const index = new StreamingSplitIndex(keep);
      for (let i = 1; i <= text.length; i++) {
        const source = text.slice(0, i);
        index.update(source);
        for (const [start, target] of [[3, 2], [8, 4], [15, 9]])
          assert.equal(index.choose(start, target), chooseTranslationSplit(source, start, target, keep), `${JSON.stringify(source)} ${start}/${target}`);
      }
    }
  }
});

test("streaming index matches reference over varied tag and whitespace fragments", () => {
  let seed = 17;
  const random = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const parts = ["a", "가", " ", "\n", "\r\n", "<tracker>", "</tracker>", "<x>", "</x>", "`", "~~~", "😀"];
  const keep = new Set(["tracker"]);
  for (let run = 0; run < 80; run++) {
    let source = "";
    const index = new StreamingSplitIndex(keep);
    for (let i = 0; i < 80; i++) {
      source += parts[random(parts.length)];
      index.update(source);
      assert.equal(index.choose(8, 4), chooseTranslationSplit(source, 8, 4, keep), JSON.stringify(source));
    }
  }
});


const cfg = { enabled: true, start: 1500, target: 1000 };
const first = "가".repeat(1112) + "\n\n";
const tail = "나".repeat(667);
const tick = () => new Promise(resolve => setImmediate(resolve));

test("split worker begins before completion, retains whole source in preview, translates tail once", async () => {
  const calls = [];
  let release, releaseTail;
  const work = createSplitTranslation(cfg, async () => ({
    keepTags: new Set(),
    translate: async source => {
      calls.push(source);
      if (calls.length === 1) return new Promise(resolve => { release = resolve; });
      return new Promise(resolve => { releaseTail = resolve; });
    },
  }));
  work.append(first + tail);
  await tick();
  same(calls, [first]);
  assert.equal(work.preview().source, first + tail);
  assert.equal(work.preview().canonical, false);
  release("FIRST");
  await tick();
  assert.equal(work.preview().text, "FIRST\n\n" + tail);
  const finishing = work.finish(first + tail);
  await tick();
  assert.equal(work.preview().canonical, true);
  assert.equal(work.preview().completed, 1);
  assert.equal(work.preview().text, "FIRST\n\n" + tail);
  same(calls, [first, tail]);
  releaseTail("TAIL");
  const result = await finishing;
  assert.equal(result?.translation, "FIRST\n\nTAIL");
  assert.equal(work.preview().canonical, true);
  same(calls, [first, tail]);
});

test("RP cleanup preserves completed preview before final reads and during the remaining translation", async () => {
  const calls = [];
  let releaseTail;
  const streamedFirst = "  " + "가".repeat(1112) + " \t\n\n";
  const canonical = first + tail;
  const work = createSplitTranslation(cfg, async () => ({
    keepTags: new Set(),
    translate: async source => {
      calls.push(source);
      return calls.length === 1 ? "FIRST" : new Promise(resolve => { releaseTail = resolve; });
    },
  }));
  work.append(streamedFirst + tail + " ");
  await tick();
  same(calls, [streamedFirst]);
  assert.equal(work.preview().completed, 1);
  work.seal();
  work.updatePreviewSource(canonical);
  assert.equal(work.preview().reconciled, true);
  assert.equal(work.preview().canonical, false);
  assert.equal(work.preview().text, "FIRST\n\n" + tail);
  same(calls, [streamedFirst]);
  const finishing = work.finish(canonical);
  await tick();
  assert.equal(work.preview().text, "FIRST\n\n" + tail);
  assert.equal(work.preview().completed, 1);
  same(calls, [streamedFirst, tail]);
  releaseTail("TAIL");
  const result = await finishing;
  assert.equal(result.translation, "FIRST\n\nTAIL");
  assert.equal(result.chunks.map(c => c.source).join(""), canonical);
});

test("preview revalidation never retains changed prose, ambiguous spans or changed protected text", async () => {
  const chunk = { source: "  first \t\n\n", translation: "ONE" };
  same(reconcileSplitChunks("first\n\nend", [chunk]), [{ source: "first\n\n", translation: "ONE" }, { source: "end" }]);
  for (const changed of ["changed\n\nend", "first\n\nfirst\n\nend", "<tracker>first\n\nend</tracker>"]) {
    same(reconcileSplitChunks(changed, [chunk]), [{ source: changed }]);
  }
  const protectedSource = "<tracker>first \n</tracker>\n\n";
  const protectedFinal = "<tracker>first\n</tracker>\n\nend";
  same(reconcileSplitChunks(protectedFinal, [{ source: protectedSource, translation: protectedSource }]), [{ source: protectedFinal }]);
  const work = createSplitTranslation(cfg, async () => ({ keepTags: new Set(), translate: async () => "FIRST" }));
  work.append(first + tail);
  await tick();
  work.seal();
  work.updatePreviewSource("changed\n\n" + tail);
  assert.equal(work.preview().completed, 0);
  assert.equal(work.preview().text, "changed\n\n" + tail);
});

test("short reply does not call a model or change existing single-call path", async () => {
  const work = createSplitTranslation(cfg, async () => { throw new Error("must not prepare"); });
  work.append("Short.");
  assert.equal(await work.finish("Short."), null);
});

test("failed chunk is not automatically retried", async () => {
  let calls = 0;
  const work = createSplitTranslation(cfg, async () => ({
    keepTags: new Set(),
    translate: async () => { calls++; throw new Error("failed"); },
  }));
  work.append(first + tail);
  await tick();
  const result = await work.finish(first + tail);
  assert.equal(result?.translation, undefined);
  assert.equal(result?.source, first + tail);
  assert.equal(calls, 1);
});

test("reconciliation reuses unique matching spans and leaves changed source untranslated", () => {
  same(reconcileSplitChunks("changed\n\nsecond\n\nend", [
    { source: "first\n\n", translation: "ONE" }, { source: "second\n\n", translation: "TWO" },
  ]), [
    { source: "changed\n\n" }, { source: "second\n\n", translation: "TWO" }, { source: "end" },
  ]);
  same(reconcileSplitChunks("x x", [{ source: "x", translation: "X" }]), [{ source: "x x" }]);
});

test("cancellation aborts a running request and never launches the tail", async () => {
  let calls = 0;
  let signal;
  const work = createSplitTranslation(cfg, async () => ({
    keepTags: new Set(),
    translate: async (_source, s) => {
      calls++;
      signal = s;
      return new Promise((_resolve, reject) => s.addEventListener("abort", () => reject(s.reason), { once: true }));
    },
  }));
  work.append(first + tail);
  await tick();
  work.cancel();
  assert.equal(signal?.aborted, true);
  assert.equal(await work.finish(first + tail), null);
  assert.equal(calls, 1);
});


test("reconciliation rejects a match inside a protected tag or an ambiguous repeated paragraph", () => {
  const chunk = { source: "same\n\n", translation: "SAME" };
  same(reconcileSplitChunks("<tracker>\nsame\n\n</tracker>\n\nend", [chunk]), [{ source: "<tracker>\nsame\n\n</tracker>\n\nend" }]);
  same(reconcileSplitChunks("same\n\nsame\n\nend", [chunk]), [{ source: "same\n\nsame\n\nend" }]);
});

test("continuation with existing translation preserves the old prefix and translates only short appended text", async () => {
  const calls = [];
  const old = "Previous paragraph.";
  const work = createSplitTranslation(cfg, async () => ({
    keepTags: new Set(),
    translate: async source => { calls.push(source); return "NEW"; },
  }), { source: old, translation: "OLD", addNewline: true });
  work.append(" \nNew paragraph.");
  same(calls, []);
  assert.equal(work.preview().source, old + "\n\nNew paragraph.");
  assert.equal(work.preview().text, "OLD\n\nNew paragraph.");
  const result = await work.finish(old + "\n\nNew paragraph.");
  same(calls, ["New paragraph."]);
  assert.equal(result?.translation, "OLD\n\nNEW");
});

test("continuation with no prior translation counts existing source and appended source together", async () => {
  const calls = [];
  const work = createSplitTranslation(cfg, async () => ({
    keepTags: new Set(),
    translate: async source => { calls.push(source); return calls.length === 1 ? "OLD" : "NEW"; },
  }), { source: first.trimEnd(), addNewline: true });
  work.append(tail);
  await tick();
  same(calls, [first]);
  assert.equal((await work.finish(first + tail))?.translation, "OLD\n\nNEW");
});

test("continuation without a paragraph separator does not reuse a possibly incomplete old sentence", async () => {
  const work = createSplitTranslation(cfg, async () => { assert.fail("short unsafe join must use normal final translation"); },
    { source: "One", translation: "OLD", addNewline: false });
  work.append(" more.");
  assert.equal(await work.finish("One more."), null);
});

test("rewritten continuation prefix is not reused when it no longer matches", async () => {
  const work = createSplitTranslation(cfg, async () => { assert.fail("short changed prefix must use normal final translation"); },
    { source: "Before", translation: "OLD", addNewline: true });
  work.append("After");
  assert.equal(await work.finish("Changed\n\nAfter"), null);
});

test("split model routing follows priority within a chunk and carries to the next chunk without changing cuts", async () => {
  const calls = [];
  const routing = { defaultConnectionId: "base", rules: [{ connectionId: "A", markers: ["🌙"] }, { connectionId: "B", markers: ["⚔️"] }] };
  const a = "⚔ " + first;
  const b = "⚔ 🌙 " + first;
  const work = createSplitTranslation(cfg, async () => ({ keepTags: new Set(), translate: async (source, _signal, connectionId) => {
    calls.push({ source, connectionId }); return "OK";
  } }), undefined, routing);
  work.append(a + b.slice(0, 3));
  work.append(b.slice(3) + tail);
  await tick();
  const result = await work.finish(a + b + tail);
  same(calls.map(c => c.connectionId), ["B", "A", "A"]);
  same(calls.map(c => c.source), [a, b, tail]);
  assert.equal(result?.lastConnectionId, "A");
});
test("changed earlier marker updates pending model without repeating exact successful spans", async () => {
  const calls = [];
  const routing = { defaultConnectionId: "base", rules: [{ connectionId: "A", markers: ["[A]"] }, { connectionId: "B", markers: ["[B]"] }] };
  const a = "[A]" + first;
  const b = "다".repeat(1112) + "\n\n";
  const work = createSplitTranslation(cfg, async () => ({ keepTags: new Set(), translate: async (source, _signal, connectionId) => {
    calls.push({ source, connectionId }); return "OK";
  } }), undefined, routing);
  work.append(a + b + tail);
  await tick();
  const final = "[B]" + first + b + tail;
  const result = await work.finish(final);
  assert.equal(result?.lastConnectionId, "B");
  assert.equal(calls.filter(c => c.source === b).length, 1);
  assert.equal(calls.at(-1)?.connectionId, "B");
});
test("continuation reuses prior routing and only translates appended text", async () => {
  const routing = { defaultConnectionId: "base", rules: [{ connectionId: "A", markers: ["[A]"] }, { connectionId: "B", markers: ["[B]"] }] };
  const calls = [];
  const old = "[A] [B] old";
  const work = createSplitTranslation(cfg, async () => ({ keepTags: new Set(), translate: async (_source, _signal, connectionId) => {
    calls.push(connectionId); return "NEW";
  } }), { source: old, translation: "OLD", addNewline: true, connectionId: "B" }, routing);
  work.append("new");
  assert.equal((await work.finish(old + "\n\nnew"))?.lastConnectionId, "B");
  same(calls, ["B"]);
});

test("failed routed chunk keeps its boundary for retry; no second automatic attempt", async () => {
  const calls = [];
  const routing = { defaultConnectionId: "base", rules: [{ connectionId: "A", markers: ["[A]"] }, { connectionId: "B", markers: ["[B]"] }] };
  const a = "[A]" + first;
  const b = "[B]" + tail;
  const work = createSplitTranslation(cfg, async () => ({ keepTags: new Set(), translate: async (_source, _signal, connectionId) => {
    calls.push(connectionId); throw new Error("unavailable");
  } }), undefined, routing);
  work.append(a + b);
  await tick();
  const result = await work.finish(a + b);
  same(calls, ["A"]);
  same(result?.chunks.map(c => c.source), [a, b]);
  assert.equal(result?.translation, undefined);
});

test("source-bound partial is contiguous, safe, incomplete and target-language compatible", () => {
  const source = "One.\n\nTwo.";
  const chunks = [{ source: "One.\n\n", translation: "ONE" }, { source: "Two." }];
  const message = { role: "assistant", content: source };
  const extra = { mallangPartialTranslation: { source, chunks, targetLanguage: "Korean" } };
  same(readPartialTranslation(message, extra, "Korean"), { source, chunks });
  assert.equal(readPartialTranslation(message, extra, "Japanese"), null);
  assert.equal(readPartialTranslation({ ...message, content: source + "!" }, extra), null);
  assert.equal(readPartialTranslation(message, { ...extra, translationHidden: true }), null);
  assert.equal(readPartialTranslation(message, { ...extra, translation: "FULL", translationSource: source }), null);
  assert.equal(readPartialTranslation(message, { mallangPartialTranslation: { source, chunks: [{ source: "One.", translation: "ONE" }, { source: "\n\nTwo." }] } }), null);
  assert.equal(readPartialTranslation(message, { mallangPartialTranslation: { source, chunks: [...chunks].reverse() } }), null);
});
test("retry retains exact successful chunks and routes only pending chunks", async () => {
  const source = "[A] one.\n\n[B] two.\n\nthree.";
  const partial = { source, chunks: [
    { source: "[A] one.\n\n", translation: "ONE" }, { source: "[B] two.\n\n" }, { source: "three." },
  ] };
  const plan = { defaultConnectionId: "base", rules: [{ connectionId: "A", markers: ["[A]"] }, { connectionId: "B", markers: ["[B]"] }] };
  const calls = [];
  const signal = new AbortController().signal;
  const result = await retryPartialTranslation(partial, { translate: async (text, _signal, id) => {
    calls.push([text, id]); return text.startsWith("[B]") ? "TWO" : "THREE";
  } }, signal, plan);
  same(calls, [["[B] two.\n\n", "B"], ["three.", "B"]]);
  assert.equal(result.translation, "ONE\n\nTWO\n\nTHREE");
  assert.equal(result.lastConnectionId, "B");
  assert.equal(partial.chunks[1].translation, undefined, "Do not mutate the persisted input snapshot");
});
test("retry failure retains newly successful chunks; cancellation prevents further work", async () => {
  const partial = { source: "a\n\nb\n\nc", chunks: [{ source: "a\n\n" }, { source: "b\n\n" }, { source: "c" }] };
  let calls = 0;
  const controller = new AbortController();
  const result = await retryPartialTranslation(partial, { translate: async () => {
    if (++calls === 2) throw Error("offline"); return "A";
  } }, controller.signal);
  assert.equal(calls, 2);
  assert.equal(result.translation, undefined);
  assert.equal(result.chunks[0].translation, "A");
  assert.equal(result.chunks[1].translation, undefined);
  const cancelled = await retryPartialTranslation(partial, { translate: async () => {
    controller.abort(); return "A";
  } }, controller.signal);
  assert.equal(cancelled, null);
});
test("routing state uses actual SHA-256 and rejects stale or removed connection", async () => {
  const message = { content: "[A] first.\n\n[B] last." };
  const plan = { defaultConnectionId: "base", rules: [{ connectionId: "A", markers: ["[A]"] }, { connectionId: "B", markers: ["[B]"] }] };
  const state = await translationModelStatePatch(message, {}, "B");
  assert.equal(state.mallangTranslationModelState.sourceHash, createHash("sha256").update(message.content).digest("hex"));
  const extra = { translationSource: message.content, ...state };
  assert.equal(await inheritedTranslationConnection(message, extra, plan), "B");
  assert.equal(await inheritedTranslationConnection({ content: message.content + "!" }, extra, plan), "A");
  assert.equal(await inheritedTranslationConnection(message, extra, { ...plan, rules: plan.rules.slice(0, 1) }), "A");
  same(await translationModelStatePatch(message, extra), { mallangTranslationModelState: null });
});

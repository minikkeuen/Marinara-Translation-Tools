// Browser port of Shell's sequential split worker and marker routing.
// Does not call the network itself; the extension supplies a prepared translation session.
const MARINARA_SPLIT_WORKER = (() => {
const { StreamingSplitIndex, safeParagraphEnds } = MARINARA_SPLIT_TRANSLATION;
const MODEL_SWITCH_ENABLED = "mallangTranslationModelSwitchEnabled";
const MODEL_SWITCH_RULES = "mallangTranslationModelSwitchRules";
const MODEL_STATE = "mallangTranslationModelState";


const normalize = (text) => text.normalize("NFC").replace(/[\uFE0E\uFE0F]/gu, "");
function parseModelMarkers(text) {
  const seen = new Set();
  return text.split(/\r?\n/u).map(s => s.trim()).filter(s => {
    const key = normalize(s);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Keep registration order, including incomplete rows, for the settings editor. */
function modelSwitchRules(meta) {
  const raw = meta[MODEL_SWITCH_RULES];
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const rules = [];
  for (const item of raw) {
    if (!item || typeof item.connectionId !== "string" || !item.connectionId.trim() || seen.has(item.connectionId)) continue;
    seen.add(item.connectionId);
    const markers = Array.isArray(item.markers)
      ? parseModelMarkers(item.markers.filter((m) => typeof m === "string").join("\n")) : [];
    rules.push({ connectionId: item.connectionId, markers });
  }
  return rules;
}

/** A fresh per-message snapshot. Disabled or incomplete settings never change ownership. */
function modelSwitchPlan(meta, cfg) {
  if (meta[MODEL_SWITCH_ENABLED] !== true || cfg.provider !== "ai" || !cfg.connectionId) return;
  const rules = modelSwitchRules(meta).filter(r => r.markers.length);
  return rules.length ? { defaultConnectionId: cfg.connectionId, rules } : undefined;
}

let segmenter;
/** Literal matches, insensitive only to canonical composition and emoji presentation
 * selectors. Do not match a component inside a skin-tone/ZWJ/flag grapheme. */
function selectTranslationConnection(plan, source, current = plan?.defaultConnectionId) {
  if (!plan) return current;
  const text = normalize(source);
  let segments;
  const contains = (marker) => {
    const needle = normalize(marker);
    if (!needle) return false;
    let at = text.indexOf(needle);
    if (at < 0) return false;
    // Ordinary literal markers need no grapheme scan.
    if (!/\p{Emoji}/u.test(needle)) return true;
    segments ??= (segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" })).segment(text);
    while (at >= 0) {
      const end = at + needle.length;
      if (segments.containing(at)?.index === at && (end === text.length || segments.containing(end)?.index === end)) return true;
      at = text.indexOf(needle, at + 1);
    }
    return false;
  };
  return plan.rules.find(rule => rule.markers.some(contains))?.connectionId ?? current;
}

function allowedModelConnection(plan, id) {
  return !!plan && typeof id === "string" && (id === plan.defaultConnectionId || plan.rules.some(r => r.connectionId === id));
}

/** Historical continuation prefix is a single reused chunk, not a new translation.
 * Only a still-configured historical selection can be inherited. */
function connectionForTranslationChunk(plan, chunk, current = plan?.defaultConnectionId) {
  return allowedModelConnection(plan, chunk.inheritedConnectionId)
    ? chunk.inheritedConnectionId : selectTranslationConnection(plan, chunk.source, current);
}


function joinContinuationSource(existing, continuation, addNewline = true) {
  if (!existing) return continuation;
  if (!continuation) return existing;
  return addNewline ? existing.trimEnd() + "\n\n" + continuation.trimStart()
    : existing + continuation.replace(/^(?:\r?\n)+/, "");
}

function joinChunk(chunk) {
  if (chunk.translation === undefined || !chunk.source.trim()) return chunk.source;
  const leading = chunk.source.match(/^\s*/)?.[0] ?? "";
  const trailing = chunk.source.match(/\s*$/)?.[0] ?? "";
  return leading + chunk.translation.trim() + trailing;
}

/** Reuse only exact, uniquely located, ordered source spans in the final body.
 * Ambiguous or changed spans become untranslated gaps, never a stale translation.
 */
function reconcileSplitChunks(source, chunks, preserveUntranslated = false) {
  const result = [];
  let cursor = 0;
  const boundaries = new Set([0, ...safeParagraphEnds(source), source.length]);
  for (const chunk of chunks) {
    if ((!preserveUntranslated && chunk.translation === undefined) || !chunk.source.trim()) continue;
    const at = source.indexOf(chunk.source);
    if (at < cursor || source.indexOf(chunk.source, at + 1) >= 0 || !boundaries.has(at) || !boundaries.has(at + chunk.source.length)) continue;
    if (at > cursor) result.push({ source: source.slice(cursor, at) });
    result.push({ ...chunk });
    cursor = at + chunk.source.length;
  }
  if (cursor < source.length) result.push({ source: source.slice(cursor) });
  return result;
}

/** No model calls until a safe split is available. At most one in-flight
 * translation per session; final persistence remains the caller's responsibility.
 */
function createSplitTranslation(
  cfg,
  prepare,
  continuation,
  modelSwitch,
  onChange,
) {
  const controller = new AbortController();
  const chunks = [];
  let source = continuation?.source ?? "";
  let appended = "";
  let seeded = false;
  let seedChecked = false;
  let cursor = 0;
  let sealed = false;
  let preparation;
  let task;
  let failed = false;
  let attempted = false;
  let running = false;
  let finalChunks;
  let canonicalSource;
  let finishTask;
  let index = new StreamingSplitIndex();
  let indexedKeep;
  let currentConnection = modelSwitch?.defaultConnectionId;
  const notify = () => { try { onChange?.(); } catch { /* Presentation must not affect model work. */ } };
  const seedChunk = (prefix, text) => ({ source: prefix, translation: text,
    ...(modelSwitch && continuation?.connectionId ? { inheritedConnectionId: continuation.connectionId } : {}) });

  async function translateChunk(session, chunk, connectionId) {
    controller.signal.throwIfAborted();
    if (!chunk.source.trim()) { chunk.translation = ""; return; }
    attempted = true;
    running = true;
    try {
      const text = await session.translate(chunk.source, controller.signal, connectionId);
      controller.signal.throwIfAborted();
      if (!text.trim()) throw new Error("Empty translation");
      chunk.translation = text;
      notify();
    } finally { running = false; }
  }

  function pump() {
    if (sealed || failed || controller.signal.aborted || !cfg.enabled) return;
    index.update(source.slice(cursor));
    if (task || index.tokens() < cfg.start) return;
    if (indexedKeep && index.choose(cfg.start, cfg.target) === null) return;
    task = (async () => {
      preparation ??= prepare(source);
      const session = await preparation;
      if (!session) { failed = true; return; }
      if (indexedKeep !== session.keepTags) {
        indexedKeep = session.keepTags;
        index = new StreamingSplitIndex(session.keepTags);
      }
      while (!sealed && !failed && !controller.signal.aborted) {
        const pending = source.slice(cursor);
        index.update(pending);
        const end = index.choose(cfg.start, cfg.target);
        if (end === null) break;
        const chunk = { source: pending.slice(0, end) };
        cursor += end;
        index = new StreamingSplitIndex(session.keepTags);
        chunks.push(chunk);
        currentConnection = connectionForTranslationChunk(modelSwitch, chunk, currentConnection);
        await translateChunk(session, chunk, currentConnection);
      }
    })().catch(() => { failed = true; }).finally(() => { task = undefined; });
  }

  return {
    append(text) {
      if (sealed || controller.signal.aborted) return;
      if (continuation) {
        appended += text;
        if (!appended.trim()) return;
        source = joinContinuationSource(continuation.source, appended, continuation.addNewline);
        if (!seedChecked && cursor === 0 && continuation.translation && continuation.addNewline) {
          seedChecked = true;
          const prefix = continuation.source.trimEnd() + "\n\n";
          // Only reuse an old translation when the join is a safe paragraph boundary.
          if (safeParagraphEnds(source).includes(prefix.length)) {
            const old = seedChunk(prefix, continuation.translation);
            chunks.push(old);
            currentConnection = connectionForTranslationChunk(modelSwitch, old, currentConnection);
            cursor = prefix.length;
            index = new StreamingSplitIndex(indexedKeep);
            seeded = true;
          }
        }
      } else source += text;
      pump();
      if (chunks.some(chunk => chunk.translation !== undefined)) notify();
    },
    seal() { sealed = true; },
    cancel() { sealed = true; controller.abort(); },
    cancelled() { return controller.signal.aborted; },
    preview() {
      const current = finalChunks ?? chunks;
      return { source: canonicalSource ?? source, text: current.map(joinChunk).join("") + (finalChunks ? "" : source.slice(cursor)), completed: current.filter(c => c.translation !== undefined).length, attempted, running };
    },
    finish(finalSource) {
      if (finishTask) return finishTask;
      sealed = true;
      finishTask = (async () => {
        await task;
        if (controller.signal.aborted) return null;
        // Short replies and streams without any safe cut use the original single-call path.
        if (!attempted && !seeded && !(continuation?.translation && continuation.addNewline)) return null;
        // Held/rewrite-only continuations may have emitted no tokens. Reuse the old
        // translation only if the canonical join is still an exact safe prefix.
        if (!seeded && continuation?.translation && continuation.addNewline) {
          const prefix = continuation.source.trimEnd() + "\n\n";
          if (finalSource.startsWith(prefix) && safeParagraphEnds(finalSource).includes(prefix.length)) {
            chunks.unshift(seedChunk(prefix, continuation.translation));
            seeded = true;
          }
        }
        if (!attempted && !seeded) return null;
        const old = seeded ? chunks[0] : undefined;
        // The pre-generation message identifies the old prefix even if the same text
        // appears again later. Other chunks still require unambiguous matching.
        const anchored = old?.translation !== undefined && finalSource.startsWith(old.source) && safeParagraphEnds(finalSource).includes(old.source.length);
        const reconciled = anchored && old
          ? [old, ...reconcileSplitChunks(finalSource.slice(old.source.length), chunks.slice(1), !!modelSwitch)]
          : reconcileSplitChunks(finalSource, seeded ? chunks.slice(1) : chunks, !!modelSwitch);
        canonicalSource = finalSource;
        finalChunks = reconciled;
        notify();
        // Replay canonical spans in order; never repeat an exact-source successful call
        // solely because an earlier rewritten marker changed the route.
        let selected = modelSwitch?.defaultConnectionId;
        const connections = reconciled.map(chunk => selected = connectionForTranslationChunk(modelSwitch, chunk, selected));
        const result = { source: finalSource, chunks: reconciled,
          ...(selected ? { lastConnectionId: selected } : {}) };
        // A failed speculative model call is not automatically retried.
        if (failed && attempted) return result;
        if (!attempted && !reconciled.some(c => c.translation !== undefined)) return null;
        if (reconciled.every(c => c.translation !== undefined)) {
          result.translation = reconciled.map(joinChunk).join("");
          return result;
        }
        try { preparation ??= prepare(reconciled.find(c => c.translation === undefined)?.source ?? finalSource); }
        catch { return result; }
        const session = await preparation.catch(() => null);
        if (!session) return attempted ? result : null;
        for (const [i, chunk] of reconciled.entries()) {
          if (chunk.translation !== undefined) continue;
          try { await translateChunk(session, chunk, connections[i]); }
          catch { return result; }
        }
        if (!controller.signal.aborted && reconciled.every(c => c.translation !== undefined))
          result.translation = reconciled.map(joinChunk).join("");
        return result;
      })();
      return finishTask;
    },
  };
}

return Object.freeze({ createSplitTranslation, reconcileSplitChunks, joinContinuationSource, modelSwitchPlan, modelSwitchRules, selectTranslationConnection });
})();

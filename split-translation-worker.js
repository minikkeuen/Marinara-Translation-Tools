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

/** Reuse uniquely located, ordered source spans on safe paragraph boundaries.
 * Official 2.5.3 cleanGeneratedReply removes spaces before line breaks and
 * trims the whole RP reply. Preserve a completed prose chunk across only
 * those known formatting changes; never normalize protected markup/code.
 * Ambiguous or substantively changed spans remain untranslated.
 */
function reconcileSplitChunks(source, chunks, preserveUntranslated = false) {
  const result = [];
  let cursor = 0;
  const boundaries = new Set([0, ...safeParagraphEnds(source), source.length]);
  for (const chunk of chunks) {
    if ((!preserveUntranslated && chunk.translation === undefined) || !chunk.source.trim()) continue;
    const exact = chunk.source;
    const locate = (text, atStart = false, atEnd = false) => {
      if (!text.trim()) return null;
      const at = source.indexOf(text);
      const end = at + text.length;
      return at >= cursor && source.indexOf(text, at + 1) < 0 && boundaries.has(at) &&
        boundaries.has(end) && (!atStart || at === 0) && (!atEnd || end === source.length)
        ? { at, end, text } : null;
    };
    let match = locate(exact);
    if (!match && chunk.translation !== undefined && !/[<\x60]|~{3,}/.test(exact)) {
      const cleaned = exact.replace(/[ \t]+(\r?\n)/g, "$1");
      const variants = [
        [cleaned, false, false],
        [cleaned.trimStart(), true, false],
        [cleaned.trimEnd(), false, true],
        [cleaned.trim(), true, true],
      ];
      // A whitespace-cleaned candidate still must identify exactly one
      // safe, ordered span. Do not search for a fuzzy or partial match.
      const matches = new Map();
      for (const [text, atStart, atEnd] of variants) {
        if (text === exact) continue;
        const candidate = locate(text, atStart, atEnd);
        if (candidate) matches.set(candidate.at + ":" + candidate.end, candidate);
      }
      if (matches.size === 1) match = matches.values().next().value;
    }
    if (!match) continue;
    if (match.at > cursor) result.push({ source: source.slice(cursor, match.at) });
    result.push({ ...chunk, source: match.text });
    cursor = match.end;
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
  let previewSource;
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

  const reconcile = (text, preserveUntranslated = false) => {
    const old = seeded ? chunks[0] : undefined;
    const anchored = old?.translation !== undefined && text.startsWith(old.source) && safeParagraphEnds(text).includes(old.source.length);
    return anchored && old
      ? [old, ...reconcileSplitChunks(text.slice(old.source.length), chunks.slice(1), preserveUntranslated)]
      : reconcileSplitChunks(text, seeded ? chunks.slice(1) : chunks, preserveUntranslated);
  };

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
    updatePreviewSource(text) {
      // Reconcile presentation immediately on a trusted generation event,
      // without starting a model request or changing final persistence.
      previewSource = typeof text === "string" ? text : undefined;
      notify();
    },
    preview() {
      const reconciled = previewSource !== undefined;
      const current = finalChunks ?? (reconciled ? reconcile(previewSource) : chunks);
      return { source: canonicalSource ?? previewSource ?? source, text: current.map(joinChunk).join("") + (finalChunks || reconciled ? "" : source.slice(cursor)), completed: current.filter(c => c.translation !== undefined && c.source.trim()).length, attempted, running,
        canonical: finalChunks !== undefined, reconciled };
    },
    finish(finalSource) {
      if (finishTask) return finishTask;
      sealed = true;
      previewSource = finalSource;
      notify();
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
        // The pre-generation message identifies the old prefix even if the same text
        // appears again later. Other chunks still require unambiguous matching.
        const reconciled = reconcile(finalSource, !!modelSwitch);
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


// Keep the same source-bound model-state and partial-result contracts as the Shell.
async function sourceHash(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function translationModelStatePatch(message, extra, connectionId) {
  if (connectionId) {
    try { return { [MODEL_STATE]: { sourceHash: await sourceHash(message.content), connectionId } }; }
    catch { /* Insecure browser contexts may not expose SubtleCrypto. */ }
  }
  return extra[MODEL_STATE] !== undefined ? { [MODEL_STATE]: null } : {};
}
async function inheritedTranslationConnection(message, extra, plan) {
  if (!plan) return;
  const state = extra[MODEL_STATE];
  if (extra.translationSource === message.content && allowedModelConnection(plan, state?.connectionId)) {
    try { if (state.sourceHash === await sourceHash(message.content)) return state.connectionId; }
    catch { /* Fall back to literal marker selection. */ }
  }
  return selectTranslationConnection(plan, message.content);
}

function readPartialTranslation(message, extra, targetLanguage) {
  const p = extra.mallangPartialTranslation;
  if (message.role !== "assistant" || typeof message.content !== "string" || !message.content.trim() ||
      extra.translationHidden === true || extra.hiddenFromUser === true || extra.commandOnly === true || extra.postProcessingPending ||
      (extra.translationSource === message.content && typeof extra.translation === "string" && extra.translation.trim()) ||
      !p || p.source !== message.content || !Array.isArray(p.chunks) || !p.chunks.length ||
      (targetLanguage !== undefined && typeof p.targetLanguage === "string" && p.targetLanguage !== targetLanguage)) return null;
  const boundaries = new Set([0, ...safeParagraphEnds(p.source), p.source.length]);
  let cursor = 0;
  let pending = false;
  const chunks = [];
  for (const chunk of p.chunks) {
    if (!chunk || typeof chunk.source !== "string" || !chunk.source.length ||
        (chunk.translation !== undefined && (typeof chunk.translation !== "string" || (chunk.source.trim() && !chunk.translation.trim()))) ||
        (chunk.inheritedConnectionId !== undefined && typeof chunk.inheritedConnectionId !== "string") ||
        !p.source.startsWith(chunk.source, cursor)) return null;
    cursor += chunk.source.length;
    if (!boundaries.has(cursor)) return null;
    pending ||= chunk.translation === undefined;
    chunks.push({ source: chunk.source, ...(chunk.translation !== undefined ? { translation: chunk.translation } : {}),
      ...(chunk.inheritedConnectionId !== undefined ? { inheritedConnectionId: chunk.inheritedConnectionId } : {}) });
  }
  return pending && cursor === p.source.length ? { source: p.source, chunks } : null;
}

// Explicit retry only: keep completed chunks, replay routing in canonical order,
// and stop after the first failure. Do not silently restart the whole message.
async function retryPartialTranslation(partial, session, signal, plan, isCurrent = () => true) {
  const chunks = partial.chunks.map(chunk => ({ ...chunk }));
  const result = { source: partial.source, chunks };
  let selected = plan?.defaultConnectionId;
  const connections = chunks.map(chunk => selected = connectionForTranslationChunk(plan, chunk, selected));
  if (selected) result.lastConnectionId = selected;
  for (const [index, chunk] of chunks.entries()) {
    if (signal.aborted || !isCurrent()) return null;
    if (chunk.translation !== undefined) continue;
    if (!chunk.source.trim()) { chunk.translation = ""; continue; }
    try {
      const text = await session.translate(chunk.source, signal, connections[index]);
      if (signal.aborted || !isCurrent()) return null;
      if (typeof text !== "string" || !text.trim()) throw new Error("Empty translation");
      chunk.translation = text;
    } catch (error) {
      if (signal.aborted || !isCurrent()) return null;
      result.error = error instanceof Error ? error.message : String(error);
      return result;
    }
  }
  if (signal.aborted || !isCurrent()) return null;
  result.translation = chunks.map(joinChunk).join("");
  return result;
}

return Object.freeze({ createSplitTranslation, joinChunk, reconcileSplitChunks, joinContinuationSource, modelSwitchPlan, modelSwitchRules, selectTranslationConnection, translationModelStatePatch, inheritedTranslationConnection, readPartialTranslation, retryPartialTranslation });
})();

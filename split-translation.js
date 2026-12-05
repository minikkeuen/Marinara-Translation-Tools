// Browser-compatible port of mallangnara-shell translationSplit.ts, tokens.ts and keptRanges.
// Pure helpers; no network or storage side effects. Loaded before automatic-translation.js.
const MARINARA_SPLIT_TRANSLATION = (() => {
function keptRanges(text, names) {
  const ranges = [];
  if (!names.size) return ranges;
  const stack = [];
  let start = -1;
  for (const m of text.matchAll(/<\s*(\/?)\s*([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/gi)) {
    const name = m[2].toLowerCase();
    if (!names.has(name)) continue;
    if (!m[1]) {
      if (!stack.length) start = m.index;
      if (!/\/\s*>$/.test(m[0])) stack.push(name);
    } else {
      const at = stack.lastIndexOf(name);
      if (at < 0) continue;
      stack.length = at;
    }
    if (!stack.length && start >= 0) {
      ranges.push([start, m.index + m[0].length]);
      start = -1;
    }
  }
  if (start >= 0) ranges.push([start, text.length]);
  return ranges;
}

function estimateTokens(text) {
  if (!text) return 0;
  let hangul = 0;
  let other = 0;
  for (const ch of text) {
    if (/[가-힣ㄱ-ㆎ]/.test(ch)) hangul++;
    else if (!/\s/.test(ch)) other++;
  }
  return Math.round(hangul * 0.9 + other / 3.5);
}

const DEFAULT_SPLIT_START = 1500;
const DEFAULT_SPLIT_TARGET = 1000;

function validSplitSizes(start, target) {
  return Number.isSafeInteger(start) && Number.isSafeInteger(target) && target > 0 && target < start;
}

function splitTranslationConfig(meta) {
  const start = meta.mallangTranslationSplitStart;
  const target = meta.mallangTranslationSplitTarget;
  const valid = typeof start === "number" && typeof target === "number" && validSplitSizes(start, target);
  return {
    enabled: meta.mallangTranslationSplitEnabled === true,
    start: valid ? start : DEFAULT_SPLIT_START,
    target: valid ? target : DEFAULT_SPLIT_TARGET,
  };
}

function minimumSplitRemainder(start, target) {
  if (!validSplitSizes(start, target)) throw new RangeError("Invalid translation split sizes");
  return Math.floor(Math.min(start - target, target / 2));
}

function withoutKept(source, keep) {
  let out = "", pos = 0;
  for (const [a, b] of keptRanges(source, new Set(keep))) {
    out += source.slice(pos, a);
    pos = b;
  }
  return out + source.slice(pos);
}

/** A conservative scan: no paragraph break inside a fenced block, inline code,
 * comment or paired tag. An unmatched opening construct stays unsafe to the end.
 */
function safeParagraphEnds(source) {
  const ends = [];
  const tags = [];
  const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  let fence;
  let inline = 0;
  let pos = 0;
  while (pos < source.length) {
    const tail = source.slice(pos);
    const lineStart = pos === 0 || source[pos - 1] === "\n";
    const fm = lineStart ? /^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)(?:\r?\n|$)/.exec(tail) : null;
    if (fm && !inline) {
      const char = fm[1][0];
      if (!fence) fence = { char, size: fm[1].length };
      else if (fence.char === char && fm[1].length >= fence.size && !fm[2].trim()) {
        fence = undefined;
        // Leave the closing line break for paragraph-boundary detection.
        pos += fm[0].replace(/\r?\n$/, "").length;
        continue;
      }
      pos += fm[0].length;
      continue;
    }
    if (fence) { pos++; continue; }
    if (tail[0] === "\x60") {
      const run = /^\x60+/.exec(tail)[0].length;
      if (!inline) inline = run;
      else if (inline === run) inline = 0;
      pos += run;
      continue;
    }
    if (!inline && tail.startsWith("<!--")) {
      const end = source.indexOf("-->", pos + 4);
      if (end < 0) break;
      pos = end + 3;
      continue;
    }
    if (!inline && /^<\s*\/?\s*[a-z]/i.test(tail)) {
      const m = /^<\s*(\/?)\s*([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/i.exec(tail);
      if (!m) break;
      const name = m[2].toLowerCase();
      if (m[1]) {
        const i = tags.lastIndexOf(name);
        if (i >= 0) tags.splice(i, 1);
      } else if (!voidTags.has(name) && !/\/\s*>$/.test(m[0])) tags.push(name);
      pos += m[0].length;
      continue;
    }
    if (!inline && !tags.length && tail[0] === "\n") {
      const gap = /^\n(?:[ \t]*\r?\n)+/.exec(tail);
      if (gap) {
        pos += gap[0].length;
        if (pos < source.length) ends.push(pos);
        continue;
      }
    }
    pos++;
  }
  return ends;
}

/** Return an original-source offset; never force a cut at the target or at 2,000 tokens.
 * The unprocessed buffer must reach start and retain the computed remainder.
 */
function chooseTranslationSplit(source, start, target, keep = new Set()) {
  const remainder = minimumSplitRemainder(start, target);
  if (estimateTokens(withoutKept(source, keep)) < start) return null;
  let best = null;
  let distance = Infinity;
  for (const end of safeParagraphEnds(source)) {
    const prefix = estimateTokens(withoutKept(source.slice(0, end), keep));
    if (!prefix || estimateTokens(withoutKept(source.slice(end), keep)) < remainder || !source.slice(end).trim()) continue;
    const delta = Math.abs(prefix - target);
    if (delta < distance) { best = end; distance = delta; }
  }
  return best;
}

function tokenCounts(text) {
  let hangul = 0, other = 0;
  for (const ch of text) {
    if (/[가-힣ㄱ-ㆎ]/.test(ch)) hangul++;
    else if (!/\s/.test(ch)) other++;
  }
  return { hangul, other };
}
const tokenCount = (a, b = { hangul: 0, other: 0 }) =>
  Math.round((a.hangul + b.hangul) * .9 + (a.other + b.other) / 3.5);

/** Cache paragraph candidates until syntax can change. Plain streamed text only
 * adds counts; structural input is rescanned with the same conservative parser. */
class StreamingSplitIndex {
  source = "";
  total = { hangul: 0, other: 0 };
  added = { hangul: 0, other: 0 };
  addedNonspace = false;
  insideKept = false;
  candidates = [];
  keep;

  constructor(keep = new Set()) { this.keep = keep; }

  update(source) {
    // The worker resets the index whenever its consumed prefix changes.
    const suffix = source.length >= this.source.length ? source.slice(this.source.length) : null;
    if (suffix === "") return;
    if (suffix !== null && !/[<>`~\r\n\ud800-\udfff]/.test(suffix) &&
        !/[\r\n\ud800-\udfff]$/.test(this.source)) {
      const counts = this.insideKept ? { hangul: 0, other: 0 } : tokenCounts(suffix);
      this.added.hangul += counts.hangul;
      this.added.other += counts.other;
      this.addedNonspace ||= !!suffix.trim();
      this.source = source;
      return;
    }
    this.source = source;
    this.added = { hangul: 0, other: 0 };
    this.addedNonspace = false;
    this.total = tokenCounts(withoutKept(source, this.keep));
    this.candidates = safeParagraphEnds(source).map(end => ({
      end,
      prefix: tokenCounts(withoutKept(source.slice(0, end), this.keep)),
      tail: tokenCounts(withoutKept(source.slice(end), this.keep)),
      nonspace: !!source.slice(end).trim(),
    }));
    const stack = [];
    for (const match of source.matchAll(/<\s*(\/?)\s*([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*?>/gi)) {
      const name = match[2].toLowerCase();
      if (!this.keep.has(name)) continue;
      if (!match[1]) { if (!/\/\s*>$/.test(match[0])) stack.push(name); }
      else { const at = stack.lastIndexOf(name); if (at >= 0) stack.length = at; }
    }
    this.insideKept = stack.length > 0;
  }

  tokens() { return tokenCount(this.total, this.added); }

  choose(start, target) {
    const remainder = minimumSplitRemainder(start, target);
    if (this.tokens() < start) return null;
    let best = null, distance = Infinity;
    for (const candidate of this.candidates) {
      const prefix = tokenCount(candidate.prefix);
      if (!prefix || tokenCount(candidate.tail, this.added) < remainder || !(candidate.nonspace || this.addedNonspace)) continue;
      const delta = Math.abs(prefix - target);
      if (delta < distance) { best = candidate.end; distance = delta; }
    }
    return best;
  }
}



return Object.freeze({ DEFAULT_SPLIT_START, DEFAULT_SPLIT_TARGET, validSplitSizes, splitTranslationConfig, minimumSplitRemainder, safeParagraphEnds, chooseTranslationSplit, StreamingSplitIndex, keptRanges, estimateTokens });
})();

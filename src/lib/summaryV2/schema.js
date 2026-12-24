// ymd_summary_v2 — the unified "decisions, not inventory" summary envelope (AUDIT_BLUEPRINT §2.3).
// Pure module: no React, no storage, no network. Everything here is local and free.

export const SUMMARY_V2_SCHEMA = 'ymd_summary_v2';

export const SUMMARY_DOMAINS = Object.freeze(['markets_technical', 'macro', 'ai_dev', 'general']);

export const SUMMARY_DOMAIN_LABELS = Object.freeze({
  markets_technical: 'שוק הון וגרפים',
  macro: 'מאקרו',
  ai_dev: 'AI ופיתוח',
  general: 'למידה כללית',
});

export const SUMMARY_VERDICTS = Object.freeze(['act', 'watch', 'learn', 'skip']);

export const SUMMARY_VERDICT_LABELS = Object.freeze({
  act: 'לפעול',
  watch: 'לעקוב',
  learn: 'ללמוד',
  skip: 'לדלג',
});

export const RULE_CANDIDATE_KINDS = Object.freeze(['rule', 'checklist', 'mistake', 'pattern']);

export const BOTTOM_LINE_MAX_CHARS = 140;
export const TOP3_MAX_ITEMS = 3;
export const STRATEGY_MAX_MINUTES = 5;
const EXAMPLE_VIDEO_ID = 'abc123XYZ00';

// ─── Placeholder filter ──────────────────────────────────────────────────────
// A model that has nothing to say must omit the field. When it writes a filler instead,
// the filler is dropped here so it can never render as if it were content.

const PLACEHOLDER_EXACT = new Set([
  'לא צוין', 'לא צוין בתמלול', 'לא הוזכר', 'לא הוזכר בתמלול', 'לא נאמר', 'לא נאמר בתמלול',
  'לא מופיע בתמלול', 'לא זמין', 'אין מידע', 'אין נתונים', 'לא ידוע', 'לא רלוונטי', 'לא נמצא',
  'לא מפורט', 'לא קיים', 'אין', 'ללא',
  'n/a', 'na', 'none', 'null', 'undefined', 'unknown', 'tbd', 'not mentioned', 'not specified',
  'not available', 'no data', 'not applicable',
]);

// Transcript-specific fillers also count when wrapped in a few extra words ("המידע לא צוין בתמלול").
const PLACEHOLDER_CONTAINED = [
  'לא צוין בתמלול', 'לא הוזכר בתמלול', 'לא נאמר בתמלול', 'לא מופיע בתמלול', 'לא צוינו בתמלול',
  'not mentioned in the transcript', 'not specified in the transcript',
];
const PLACEHOLDER_CONTAINED_MAX_WORDS = 8;

export function isPlaceholderText(value) {
  if (value === null || value === undefined) return true;
  const text = String(value).replace(/[‎‏]/g, '').replace(/\s+/g, ' ').trim();
  if (!text) return true;
  const core = text
    .toLowerCase()
    .replace(/^[\s"'“”״׳([\-–—•*]+/, '')
    .replace(/[\s"'“”״׳)\].,:;!?\-–—…]+$/, '');
  if (!core) return true; // punctuation only ("—", "...")
  if (PLACEHOLDER_EXACT.has(core)) return true;
  if (core.split(' ').length > PLACEHOLDER_CONTAINED_MAX_WORDS) return false;
  return PLACEHOLDER_CONTAINED.some((phrase) => core.includes(phrase));
}

/** Trimmed text, or '' when the value is empty or a placeholder. */
export function cleanText(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const text = String(value).replace(/\s+/g, ' ').trim();
  return isPlaceholderText(text) ? '' : text;
}

// ─── Time + evidence ─────────────────────────────────────────────────────────

/** Accepts seconds (754), "754", "754s", "12:34", "1:02:34", "[12:34]". Returns whole seconds or null. */
export function parseTimeToSeconds(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/^\[/, '').replace(/\]$/, '').replace(/s$/i, '').trim();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Math.floor(Number(text));
  const parts = text.split(':');
  if (parts.length < 2 || parts.length > 3 || !parts.every((part) => /^\d+$/.test(part))) return null;
  const numbers = parts.map(Number);
  if (numbers.slice(1).some((n) => n >= 60)) return null;
  return numbers.reduce((total, n) => total * 60 + n, 0);
}

/** Whole seconds → "mm:ss" (or "h:mm:ss"), the same shape the prompt asks the model for. */
function formatClockText(totalSeconds) {
  const hours = Math.floor(totalSeconds / 3600);
  const mm = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function normalizeForMatch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '') // Hebrew cantillation + niqqud
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const EVIDENCE_WINDOW_SECONDS = 60;
const EVIDENCE_TOKEN_RATIO = 0.7;

/**
 * Evidence gate: a time is "verified" only when its quote is found in the real transcript
 * segments around that time. No segments, no quote, or no match => not verified (rendered with ≈).
 */
export function verifyTimedEvidence({ t, quote }, segments) {
  if (!Number.isFinite(t) || !Array.isArray(segments) || segments.length === 0) return false;
  const needle = normalizeForMatch(quote);
  if (!needle) return false;
  const haystack = normalizeForMatch(
    segments
      .filter((segment) => {
        const start = Number(segment?.startSeconds ?? segment?.start);
        return Number.isFinite(start) && start >= t - EVIDENCE_WINDOW_SECONDS && start <= t + EVIDENCE_WINDOW_SECONDS;
      })
      .map((segment) => segment?.text || '')
      .join(' '),
  );
  if (!haystack) return false;
  if (haystack.includes(needle)) return true;
  const tokens = needle.split(' ').filter((token) => token.length > 1);
  if (tokens.length < 2) return false;
  const words = new Set(haystack.split(' '));
  const hits = tokens.filter((token) => words.has(token)).length;
  return hits / tokens.length >= EVIDENCE_TOKEN_RATIO;
}

// ─── Parsing ─────────────────────────────────────────────────────────────────

/** Parse pasted model output: tolerates ```json fences and prose around the object. */
export function parseSummaryV2Json(raw) {
  if (raw && typeof raw === 'object') return { ok: true, value: raw };
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: 'לא הודבק JSON' };
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return { ok: false, error: 'לא נמצא אובייקט JSON בטקסט שהודבק' };
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'ה-JSON חייב להיות אובייקט' };
    }
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: `JSON לא תקין — ${error?.message || 'שגיאת ניתוח'}` };
  }
}

/** True when the pasted text looks like a ymd_summary_v2 object (cheap check before full validation). */
export function looksLikeSummaryV2(raw) {
  const parsed = parseSummaryV2Json(raw);
  return parsed.ok && parsed.value.schema === SUMMARY_V2_SCHEMA;
}

// ─── Normalization ───────────────────────────────────────────────────────────

function createContext({ segments, durationSeconds }) {
  return {
    segments: Array.isArray(segments) ? segments : [],
    durationSeconds: Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : null,
    droppedTimes: 0,
  };
}

// A time past the end of the video cannot be right: drop it rather than link to nowhere.
function normalizeTime(rawT, quote, ctx) {
  const t = parseTimeToSeconds(rawT);
  if (t === null) return { t: null, tVerified: false };
  if (ctx.durationSeconds !== null && t > ctx.durationSeconds + 5) {
    ctx.droppedTimes += 1;
    return { t: null, tVerified: false };
  }
  return { t, tVerified: verifyTimedEvidence({ t, quote }, ctx.segments) };
}

function withTime(target, source, quote, ctx) {
  if (!('t' in source)) return target;
  const { t, tVerified } = normalizeTime(source.t, quote, ctx);
  if (t === null) return target;
  return { ...target, t, tVerified };
}

function cleanDeep(value, ctx) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return cleanText(value) || undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    const items = value.map((item) => cleanDeep(item, ctx)).filter((item) => item !== undefined);
    return items.length > 0 ? items : undefined;
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, raw] of Object.entries(value)) {
      if (key === 't' || key === 'tVerified') continue;
      // Code keeps its line breaks and indentation; only a placeholder is dropped.
      const cleaned = key === 'code' && typeof raw === 'string'
        ? (isPlaceholderText(raw) ? undefined : raw.replace(/\s+$/, ''))
        : cleanDeep(raw, ctx);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    // An object that holds nothing but a time has no content to anchor.
    if (Object.keys(out).length === 0) return undefined;
    const quote = out.quote || out.text || out.evidence || '';
    return withTime(out, value, typeof quote === 'string' ? quote : '', ctx);
  }
  return undefined;
}

function timedTextItem(raw, ctx) {
  const source = typeof raw === 'string' ? { text: raw } : raw;
  if (!source || typeof source !== 'object') return null;
  const text = cleanText(source.text ?? source.title ?? source.action);
  if (!text) return null;
  const quote = cleanText(source.quote);
  const item = quote ? { text, quote } : { text };
  return withTime(item, source, quote, ctx);
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function isoOrNull(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Validate + normalize a pasted ymd_summary_v2 object.
 * Errors block saving; warnings are shown but do not block.
 *
 * @param {object|string} input
 * @param {{ videoId?: string, segments?: object[], durationSeconds?: number, fallbackDomain?: string }} [options]
 * @returns {{ ok: boolean, errors: string[], warnings: string[], value: object|null }}
 */
export function normalizeSummaryV2(input, options = {}) {
  const errors = [];
  const warnings = [];
  const parsed = parseSummaryV2Json(input);
  if (!parsed.ok) return { ok: false, errors: [parsed.error], warnings, value: null };

  const raw = parsed.value;
  const ctx = createContext(options);

  if (raw.schema !== SUMMARY_V2_SCHEMA) {
    errors.push(`השדה schema חייב להיות "${SUMMARY_V2_SCHEMA}"`);
  }

  let domain = SUMMARY_DOMAINS.includes(raw.domain) ? raw.domain : null;
  if (!domain) {
    if (SUMMARY_DOMAINS.includes(options.fallbackDomain)) {
      domain = options.fallbackDomain;
      warnings.push(`התחום ב-JSON חסר או לא מוכר — נעשה שימוש ב"${SUMMARY_DOMAIN_LABELS[domain]}"`);
    } else {
      errors.push(`השדה domain חייב להיות אחד מ: ${SUMMARY_DOMAINS.join(', ')}`);
    }
  }

  const expectedVideoId = typeof options.videoId === 'string' ? options.videoId : '';
  const pastedVideoId = typeof raw.videoId === 'string' ? raw.videoId.trim() : '';
  if (
    expectedVideoId && pastedVideoId && pastedVideoId !== expectedVideoId
    && pastedVideoId !== EXAMPLE_VIDEO_ID && /^[A-Za-z0-9_-]{11}$/.test(pastedVideoId)
  ) {
    errors.push(`ה-JSON שייך לסרטון אחר (${pastedVideoId}) — לא נשמר`);
  }

  const scanRaw = raw.scan && typeof raw.scan === 'object' && !Array.isArray(raw.scan) ? raw.scan : {};
  const bottomLine = cleanText(scanRaw.bottomLine);
  if (!bottomLine) errors.push('חסרה שורה תחתונה (scan.bottomLine)');
  else if (bottomLine.length > BOTTOM_LINE_MAX_CHARS) {
    warnings.push(`השורה התחתונה ארוכה מ-${BOTTOM_LINE_MAX_CHARS} תווים (${bottomLine.length})`);
  }

  const verdict = SUMMARY_VERDICTS.includes(scanRaw.verdict) ? scanRaw.verdict : null;
  if (!verdict) warnings.push('פסק הדין חסר או לא מוכר (act / watch / learn / skip)');

  const confidenceNumber = Number(scanRaw.confidence);
  const confidence = Number.isInteger(confidenceNumber) && confidenceNumber >= 1 && confidenceNumber <= 5
    ? confidenceNumber
    : null;

  const allTop = list(scanRaw.top3).map((item) => timedTextItem(item, ctx)).filter(Boolean);
  if (allTop.length > TOP3_MAX_ITEMS) warnings.push(`התקבלו ${allTop.length} פעולות — מוצגות ${TOP3_MAX_ITEMS} הראשונות`);
  const top3 = allTop.slice(0, TOP3_MAX_ITEMS);
  if (top3.length === 0) warnings.push('לא התקבלו פעולות קונקרטיות (scan.top3)');

  const timeKind = scanRaw.timeSensitivity?.kind === 'dated' || scanRaw.timeSensitivity?.kind === 'evergreen'
    ? scanRaw.timeSensitivity.kind
    : null;
  const validUntilUtc = isoOrNull(scanRaw.timeSensitivity?.validUntilUtc);

  const scan = { bottomLine, top3 };
  if (verdict) scan.verdict = verdict;
  const verdictReason = cleanText(scanRaw.verdictReason);
  if (verdictReason) scan.verdictReason = verdictReason;
  if (confidence) scan.confidence = confidence;
  const whoFor = cleanText(scanRaw.whoFor);
  if (whoFor) scan.whoFor = whoFor;
  if (timeKind || validUntilUtc) {
    scan.timeSensitivity = { kind: timeKind || (validUntilUtc ? 'dated' : 'evergreen'), validUntilUtc };
  }

  const value = {
    schema: SUMMARY_V2_SCHEMA,
    domain,
    videoId: expectedVideoId || pastedVideoId || null,
    lang: cleanText(raw.lang) || 'he',
    scan,
  };

  // Optional depth layer: the video retold in order as short paragraphs (an array, or one string
  // split on blank lines). Old summaries simply lack it; the scan fields above are not affected.
  const overviewSource = typeof raw.overview === 'string' ? raw.overview.split(/\n\s*\n/) : list(raw.overview);
  const overview = overviewSource.map(cleanText).filter(Boolean);
  if (overview.length > 0) value.overview = overview;

  const domainBlock = cleanDeep(raw.domainBlock, ctx);
  if (domainBlock && !Array.isArray(domainBlock) && typeof domainBlock === 'object') value.domainBlock = domainBlock;

  const chapters = list(raw.chapters)
    .map((chapter) => {
      const title = cleanText(chapter?.title);
      if (!title) return null;
      const gist = cleanText(chapter?.gist);
      const item = gist ? { title, gist } : { title };
      // Optional depth layer: what was actually said in this chapter, as short bullet points.
      const points = list(chapter?.points).map(cleanText).filter(Boolean);
      if (points.length > 0) item.points = points;
      return withTime(item, chapter, gist || title, ctx);
    })
    .filter(Boolean);
  if (chapters.length > 0) value.chapters = chapters;

  const ruleCandidates = list(raw.ruleCandidates)
    .map((rule) => {
      const condition = cleanText(rule?.if);
      const action = cleanText(rule?.then);
      if (!condition && !action) return null;
      const quote = cleanText(rule?.quote);
      const item = { kind: RULE_CANDIDATE_KINDS.includes(rule?.kind) ? rule.kind : 'rule' };
      if (condition) item.if = condition;
      if (action) item.then = action;
      if (quote) item.quote = quote;
      return withTime(item, rule, quote, ctx);
    })
    .filter(Boolean);
  if (ruleCandidates.length > 0) value.ruleCandidates = ruleCandidates;

  const quotes = list(raw.quotes)
    .map((quote) => {
      const text = cleanText(typeof quote === 'string' ? quote : quote?.text);
      if (!text) return null;
      return typeof quote === 'string' ? { text } : withTime({ text }, quote, text, ctx);
    })
    .filter(Boolean);
  if (quotes.length > 0) value.quotes = quotes;

  const notCovered = list(raw.notCovered).map(cleanText).filter(Boolean);
  if (notCovered.length > 0) value.notCovered = notCovered;

  // Optional lightweight flag: "this video presents a trading strategy worth exporting to XMI".
  // Old summaries simply lack it; a malformed one (no boolean hasStrategy) is ignored, never an error.
  const strategyRaw = raw.strategyDetected;
  if (strategyRaw && typeof strategyRaw === 'object' && !Array.isArray(strategyRaw) && typeof strategyRaw.hasStrategy === 'boolean') {
    const strategyDetected = { hasStrategy: strategyRaw.hasStrategy };
    if (strategyRaw.hasStrategy) {
      const seconds = list(strategyRaw.minutes)
        .map(parseTimeToSeconds)
        .filter((t) => {
          if (t === null) return false;
          if (ctx.durationSeconds !== null && t > ctx.durationSeconds + 5) { ctx.droppedTimes += 1; return false; }
          return true;
        });
      const minutes = [...new Set(seconds)].sort((a, b) => a - b).slice(0, STRATEGY_MAX_MINUTES).map(formatClockText);
      if (minutes.length > 0) strategyDetected.minutes = minutes;
      const note = cleanText(strategyRaw.note);
      if (note) strategyDetected.note = note;
    }
    value.strategyDetected = strategyDetected;
  }

  if (ctx.droppedTimes > 0) {
    warnings.push(`${ctx.droppedTimes} זמנים חרגו מאורך הסרטון והוסרו`);
  }

  return { ok: errors.length === 0, errors, warnings, value: errors.length === 0 ? value : null };
}

/** True when a stored value is a usable v2 summary (used to decide v2 vs legacy rendering). */
export function isSummaryV2(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && value.schema === SUMMARY_V2_SCHEMA
    && SUMMARY_DOMAINS.includes(value.domain)
    && typeof value.scan?.bottomLine === 'string'
    && value.scan.bottomLine.trim(),
  );
}

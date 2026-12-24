// `ymd_mentor_strategy_v1` — a mentor's trading strategies, as a Gemini Gem extracts them from one
// video: a small document with a list of flat Hebrew strategy objects.
// This module is the schema + its strict validator. It is pure: no network, no storage, and the
// input is never changed.
//
// The document exists to be converted into XMI's trading-brain rules (see xmiTradingBrainRules.js).
// XMI clips long text and drops unknown values without a word, so everything XMI would clip or
// drop is an ERROR here — nothing is ever truncated silently.
import { normalizeRuleText } from '../brain/ruleModel.js';
import { sha256Hex } from '../brain/sha256.js';
import {
  normalizeXmiSymbol, XMI_BRAIN_DIRECTIONS, XMI_BRAIN_LIMITS, XMI_BRAIN_MATCHES, XMI_BRAIN_OPS, XMI_MARKET_SYMBOLS, XMI_SIGNALS,
} from './xmiSignalCatalog.js';

export const MENTOR_STRATEGY_SCHEMA = 'ymd_mentor_strategy_v1';
export const MENTOR_STRATEGY_RULE_ID_PREFIX = 'tbr_ymd-';

const DOCUMENT_KEYS = Object.freeze(['schema', 'videoId', 'mentor', 'strategies']);
// Free-text fields of a strategy. `title` and `plain` are required, the rest are optional.
const TEXT_FIELDS = Object.freeze(['title', 'timeframe', 'plain', 'entry', 'stop', 'target', 'macro', 'quote']);
export const MENTOR_STRATEGY_FIELDS = Object.freeze([...TEXT_FIELDS, 'direction', 'indicators', 'symbols', 'sectors', 'conditions', 'match', 't']);
const CONDITION_KEYS = Object.freeze(['signal', 'op', 'value', 'value2', 'symbol', 'perTicker']);

const VIDEO_ID_RE = /^[A-Za-z0-9_-]+$/;
// Filler a Gem writes instead of omitting a field: "לא צוין (בתמלול)", "לא נאמר (בסרטון)".
const FILLER_RE = /^לא (?:צוין|נאמר)(?: (?:בתמלול|בסרטון))?[.!]?$/;
// stg.rvol is a percent of the 20-day average volume (150 = 1.5x). A value under 10 is a
// multiplier typed by mistake (1.5 instead of 150) — a rule that would never fire in XMI — so it
// is an error.
const RVOL_MULTIPLIER_BELOW = 10;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
// Same whitespace handling as XMI's own `clean`: one space between words, no edges.
const collapse = (value) => String(value).replace(/\s+/g, ' ').trim();

// ─── Derived values (shared with the adapter) ────────────────────────────────

// Entry and stop keep their punctuation (135.5 is not 1355); only case, niqqud and spacing go.
const idText = (value) => collapse(String(value ?? '').toLowerCase().replace(/[\u0591-\u05C7]/g, ''));

/**
 * Deterministic XMI rule id: `tbr_ymd-` + the first 32 hex characters of
 * sha256(videoId | normalized title | entry | stop). The same strategy of the same video always
 * lands on the same XMI rule, so importing it twice never duplicates it.
 */
export function mentorStrategyRuleId(videoId, strategy) {
  const seed = [videoId, normalizeRuleText(strategy?.title), idText(strategy?.entry), idText(strategy?.stop)].join('|');
  return `${MENTOR_STRATEGY_RULE_ID_PREFIX}${sha256Hex(seed).slice(0, 32)}`;
}

/** Link to the video, at the second the strategy is explained when `t` is known. */
export function mentorStrategyVideoUrl(videoId, t) {
  return `https://www.youtube.com/watch?v=${videoId}${isNumber(t) ? `&t=${Math.floor(t)}s` : ''}`;
}

/** The single Hebrew note XMI shows for the rule (its `playbookNote`), built from the flat fields. */
export function composePlaybookNote(strategy) {
  const labelled = (label, text) => (text ? `${label}: ${text}` : '');
  return [
    strategy.plain,
    labelled('כניסה', strategy.entry),
    labelled('סטופ', strategy.stop),
    labelled('יעד', strategy.target),
    labelled('טווח זמן', strategy.timeframe),
    labelled('אינדיקטורים', (strategy.indicators || []).join(', ')),
    labelled('מאקרו', strategy.macro),
  ].filter(Boolean).join(' · ');
}

// ─── Field readers ───────────────────────────────────────────────────────────

/** Text field: a string or a number is accepted; a missing value or Gem filler becomes ''. */
function readText(value) {
  if (value === undefined || value === null) return { text: '' };
  if (isNumber(value)) return { text: String(value) };
  if (typeof value !== 'string') return { text: '', invalid: true };
  const text = collapse(value);
  return FILLER_RE.test(text) ? { text: '', filler: true } : { text };
}

/** Symbol list (stocks or sector ETFs): every item must be a valid symbol; more than `max` is an error. */
function readSymbols(value, field, max, at, errors) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) { errors.push(`${at}: ${field} חייב להיות רשימה`); return []; }
  const symbols = [];
  for (const item of value) {
    const symbol = typeof item === 'string' ? normalizeXmiSymbol(item) : null;
    if (!symbol) errors.push(`${at}: ${field} — "${String(item)}" אינו סימול תקין (אותיות לטיניות, עד 12 תווים)`);
    else if (!symbols.includes(symbol)) symbols.push(symbol);
  }
  if (symbols.length > max) errors.push(`${at}: ${field} — ${symbols.length} סימולים, המגבלה של XMI היא ${max}`);
  return symbols;
}

/**
 * One measurable condition, checked against XMI's closed signal catalog.
 * Returns the normalized condition, or null after pushing the reason into `errors`.
 */
function readCondition(raw, at, errors, warnings) {
  if (!isObject(raw)) { errors.push(`${at}: התנאי חייב להיות אובייקט`); return null; }
  const def = XMI_SIGNALS[raw.signal];
  if (!def) { errors.push(`${at}: האות "${String(raw.signal)}" אינו בקטלוג האותות הסגור של XMI`); return null; }
  for (const key of Object.keys(raw)) if (!CONDITION_KEYS.includes(key)) warnings.push(`${at}: שדה לא מוכר "${key}" — לא ייוצא`);

  const errorsBefore = errors.length;
  const takesTicker = def.need === 'ticker' || def.need === 'ticker?';
  const perTicker = raw.perTicker === true;
  if (raw.perTicker !== undefined && typeof raw.perTicker !== 'boolean') errors.push(`${at}: perTicker חייב להיות true או false`);
  if (perTicker && !takesTicker) errors.push(`${at}: האות ${raw.signal} אינו אות של מניה, ולכן perTicker אסור בו`);

  // `symbol` means something else per signal family — see `need` in xmiSignalCatalog.js.
  if (raw.symbol !== undefined && raw.symbol !== null && typeof raw.symbol !== 'string') errors.push(`${at}: symbol חייב להיות טקסט`);
  const given = typeof raw.symbol === 'string' ? collapse(raw.symbol) : '';
  let symbol = '';
  if (perTicker && given) errors.push(`${at}: יש גם perTicker וגם symbol — בחר אחד מהם`);
  else if (def.need === 'market') {
    symbol = given.toUpperCase();
    if (!XMI_MARKET_SYMBOLS.includes(symbol)) errors.push(`${at}: האות ${raw.signal} דורש symbol מרשימת סימולי השוק של XMI (קיבלתי "${given}")`);
  } else if (takesTicker) {
    symbol = given ? normalizeXmiSymbol(given) || '' : '';
    if (given && !symbol) errors.push(`${at}: symbol "${given}" אינו סימול מניה תקין`);
  } else if (def.need === 'text') {
    symbol = given;
    if (!symbol) errors.push(`${at}: האות ${raw.signal} דורש symbol (שם קצר)`);
    else if (symbol.length > XMI_BRAIN_LIMITS.conditionText) errors.push(`${at}: symbol ארוך מ-${XMI_BRAIN_LIMITS.conditionText} תווים (${symbol.length})`);
  } else if (given) errors.push(`${at}: האות ${raw.signal} אינו מקבל symbol`);

  const op = typeof raw.op === 'string' ? raw.op : '';
  const condition = { signal: raw.signal, symbol, op, value: raw.value };
  if (def.type === 'number') {
    if (!XMI_BRAIN_OPS.includes(op)) errors.push(`${at}: אופרטור לא תקין "${op}" (מותר: ${XMI_BRAIN_OPS.join(' ')})`);
    if (!isNumber(raw.value)) errors.push(`${at}: value חייב להיות מספר, לא טקסט`);
    if (op === 'between') {
      if (!isNumber(raw.value2)) errors.push(`${at}: האופרטור between דורש גם value2 מספרי`);
      else if (isNumber(raw.value)) { condition.value = Math.min(raw.value, raw.value2); condition.value2 = Math.max(raw.value, raw.value2); }
    } else if (raw.value2 !== undefined) errors.push(`${at}: value2 מותר רק עם האופרטור between`);
    const highest = Math.max(...[raw.value, raw.value2].filter(isNumber));
    if (raw.signal === 'stg.rvol' && highest > 0 && highest < RVOL_MULTIPLIER_BELOW) {
      errors.push(`${at}: stg.rvol נמדד באחוזים (150 = פי 1.5). הערך ${highest} הוא מכפיל — כתוב ${Math.round(highest * 100)}`);
    }
  } else {
    if (raw.value2 !== undefined) errors.push(`${at}: value2 מותר רק באות מספרי`);
    if (def.type === 'enum') {
      if (op !== '==' && op !== '!=') errors.push(`${at}: לאות ${raw.signal} מותר רק == או !=`);
      if (!def.values.includes(raw.value)) errors.push(`${at}: value חייב להיות אחד מ: ${def.values.join(' / ')}`);
    } else {
      if (op !== '==') errors.push(`${at}: לאות ${raw.signal} מותר רק ==`);
      if (typeof raw.value !== 'boolean') errors.push(`${at}: value חייב להיות true או false`);
    }
  }
  if (errors.length > errorsBefore) return null;
  if (perTicker) condition.perTicker = true;
  return condition;
}

/** One strategy → its normalized form, with the XMI values derived from it (id, note, link). */
function readStrategy(raw, index, videoId, errors, warnings) {
  const at = `אסטרטגיה #${index + 1}`;
  if (!isObject(raw)) { errors.push(`${at}: חייבת להיות אובייקט`); return null; }
  for (const key of Object.keys(raw)) if (!MENTOR_STRATEGY_FIELDS.includes(key)) warnings.push(`${at}: שדה לא מוכר "${key}" — לא ייוצא`);

  const strategy = {};
  for (const field of TEXT_FIELDS) {
    const read = readText(raw[field]);
    if (read.invalid) errors.push(`${at}: ${field} חייב להיות טקסט`);
    if (read.filler) warnings.push(`${at}: ${field} מכיל "לא צוין" / "לא נאמר" — השדה הושמט`);
    strategy[field] = read.text;
  }
  if (!strategy.title) errors.push(`${at}: חסר title`);
  else if (strategy.title.length > XMI_BRAIN_LIMITS.title) errors.push(`${at}: title ארוך מ-${XMI_BRAIN_LIMITS.title} תווים (${strategy.title.length})`);
  if (!strategy.plain) errors.push(`${at}: חסר plain (האסטרטגיה בשפה פשוטה)`);
  if (strategy.quote.length > XMI_BRAIN_LIMITS.originQuote) errors.push(`${at}: quote ארוך מ-${XMI_BRAIN_LIMITS.originQuote} תווים (${strategy.quote.length})`);

  strategy.direction = raw.direction;
  if (!XMI_BRAIN_DIRECTIONS.includes(raw.direction)) errors.push(`${at}: direction חייב להיות ${XMI_BRAIN_DIRECTIONS.join(' / ')}`);

  strategy.indicators = [];
  if (Array.isArray(raw.indicators)) {
    for (const item of raw.indicators) {
      const read = readText(item);
      if (read.invalid) errors.push(`${at}: indicators חייב להכיל טקסט בלבד`);
      else if (read.text) strategy.indicators.push(read.text);
    }
  } else if (raw.indicators !== undefined && raw.indicators !== null) errors.push(`${at}: indicators חייב להיות רשימה`);

  strategy.symbols = readSymbols(raw.symbols, 'symbols', XMI_BRAIN_LIMITS.linkedSymbols, at, errors);
  strategy.sectors = readSymbols(raw.sectors, 'sectors', XMI_BRAIN_LIMITS.linkedSectors, at, errors);

  strategy.conditions = [];
  if (Array.isArray(raw.conditions)) {
    if (raw.conditions.length > XMI_BRAIN_LIMITS.conditions) errors.push(`${at}: ${raw.conditions.length} תנאים, המגבלה של XMI היא ${XMI_BRAIN_LIMITS.conditions}`);
    raw.conditions.forEach((item, conditionIndex) => {
      const condition = readCondition(item, `${at}, תנאי #${conditionIndex + 1}`, errors, warnings);
      if (condition) strategy.conditions.push(condition);
    });
  } else if (raw.conditions !== undefined && raw.conditions !== null) errors.push(`${at}: conditions חייב להיות רשימה`);

  strategy.match = raw.match === undefined || raw.match === null ? 'all' : raw.match;
  if (!XMI_BRAIN_MATCHES.includes(strategy.match)) errors.push(`${at}: match חייב להיות ${XMI_BRAIN_MATCHES.join(' / ')}`);

  if (raw.t !== undefined && raw.t !== null) {
    if (isNumber(raw.t) && raw.t >= 0) strategy.t = Math.floor(raw.t);
    else errors.push(`${at}: t חייב להיות מספר שניות חיובי`);
  }

  // Values XMI stores for this strategy — each has its own XMI limit.
  strategy.playbookNote = composePlaybookNote(strategy);
  if (strategy.playbookNote.length > XMI_BRAIN_LIMITS.playbookNote) {
    errors.push(`${at}: הטקסטים (plain, entry, stop, target, timeframe, indicators, macro) יוצרים יחד הערה של ${strategy.playbookNote.length} תווים — המגבלה של XMI היא ${XMI_BRAIN_LIMITS.playbookNote}. קצר אותם.`);
  }
  strategy.url = mentorStrategyVideoUrl(videoId, strategy.t);
  if (strategy.url.length > XMI_BRAIN_LIMITS.originUrl) errors.push(`${at}: הקישור לסרטון ארוך מ-${XMI_BRAIN_LIMITS.originUrl} תווים (${strategy.url.length})`);
  strategy.id = mentorStrategyRuleId(videoId, strategy);
  return strategy;
}

// ─── Public API ──────────────────────────────────────────────────────────────

/** JSON text as a Gem returns it (optionally inside a ```json fence) → the parsed value. */
export function parseMentorStrategyText(text) {
  let source = String(text ?? '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(source);
  if (fence) source = fence[1].trim();
  if (!source) return { ok: false, error: 'הדבק כאן את ה-JSON שה-Gem החזיר' };
  try {
    return { ok: true, value: JSON.parse(source) };
  } catch {
    return { ok: false, error: 'ה-JSON אינו תקין — העתק שוב את התשובה המלאה של ה-Gem' };
  }
}

/**
 * Strict validation of a `ymd_mentor_strategy_v1` document.
 * `context` comes from the app, not from the Gem: the video the user selected (`videoId`,
 * `mentor`) wins over what the Gem wrote, and `publishedAt` is the video's publish time.
 * @param {unknown} input parsed JSON
 * @param {{ videoId?: string, mentor?: string, publishedAt?: string }} [context]
 * @returns {{ ok: boolean, errors: string[], warnings: string[], value: object|null }}
 */
export function validateMentorStrategyV1(input, context = {}) {
  const errors = [];
  const warnings = [];
  const result = (value) => ({ ok: errors.length === 0, errors, warnings, value: errors.length === 0 ? value : null });
  if (!isObject(input)) { errors.push('המסמך חייב להיות אובייקט JSON'); return result(null); }

  if (input.schema !== MENTOR_STRATEGY_SCHEMA) errors.push(`schema חייב להיות "${MENTOR_STRATEGY_SCHEMA}"`);
  for (const key of Object.keys(input)) if (!DOCUMENT_KEYS.includes(key)) warnings.push(`שדה לא מוכר ברמה העליונה "${key}" — לא ייוצא`);

  const pick = (name) => {
    const value = context?.[name] || input[name];
    if (value !== undefined && value !== null && typeof value !== 'string') { errors.push(`${name} חייב להיות טקסט`); return ''; }
    return collapse(value ?? '');
  };
  const videoId = pick('videoId');
  if (!videoId) errors.push('חסר videoId — בחר את סרטון המקור');
  else if (!VIDEO_ID_RE.test(videoId)) errors.push(`videoId לא תקין ("${videoId}")`);

  // The mentor's name is both the rule's `source` and its `origin.mentor` in XMI.
  const mentor = pick('mentor');
  if (!mentor) errors.push('חסר mentor — שם המנטור');
  if (mentor.length > XMI_BRAIN_LIMITS.source) errors.push(`mentor ארוך מ-${XMI_BRAIN_LIMITS.source} תווים, המגבלה של source ב-XMI (${mentor.length})`);
  if (mentor.length > XMI_BRAIN_LIMITS.originMentor) errors.push(`mentor ארוך מ-${XMI_BRAIN_LIMITS.originMentor} תווים, המגבלה של origin.mentor ב-XMI (${mentor.length})`);

  // An empty list is a valid answer: the mentor presented no defined trading method in this video.
  if (!Array.isArray(input.strategies)) { errors.push('strategies חייב להיות רשימה'); return result(null); }

  const strategies = [];
  const firstIndexById = new Map();
  input.strategies.forEach((raw, index) => {
    const strategy = readStrategy(raw, index, videoId, errors, warnings);
    if (!strategy) return;
    // Two strategies with the same id would be one rule in XMI — the second would be rejected there.
    if (firstIndexById.has(strategy.id)) errors.push(`אסטרטגיה #${index + 1}: כפולה של אסטרטגיה #${firstIndexById.get(strategy.id) + 1} (אותם title, entry ו-stop)`);
    else firstIndexById.set(strategy.id, index);
    strategies.push(strategy);
  });

  const value = { schema: MENTOR_STRATEGY_SCHEMA, videoId, mentor, strategies };
  const publishedMs = Date.parse(context?.publishedAt || '');
  if (Number.isFinite(publishedMs)) value.publishedAt = new Date(publishedMs).toISOString();
  return result(value);
}

// Daily journal — pure model (AUDIT_BLUEPRINT §5.4).
// The journal is a block on the existing workspace-day record. Day schemaVersion 2 is additive:
// a v1 record gains `dateKeyIL` (Israel calendar date) and `journal`; no v1 field is changed.
// No React, no storage, no network.
import { sha256Hex } from '../brain/sha256.js';

export const JOURNAL_DAY_SCHEMA_VERSION = 2;
export const JOURNAL_REGIMES = Object.freeze(['Risk-On', 'Risk-Off', 'Mixed']);
export const JOURNAL_SETUP_STATUSES = Object.freeze(['open', 'triggered', 'invalidated']);
export const JOURNAL_STATUS_LABELS = Object.freeze({
  open: 'פתוח', triggered: 'הופעל', invalidated: 'בוטל', expired: 'פג תוקף',
});
export const JOURNAL_LIMITS = Object.freeze({ bottomLine: 400, regimeWhy: 600, planItems: 15, planItem: 600 });
const OBSERVATION_DIRECTIONS = Object.freeze(['bullish', 'bearish', 'neutral']);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Israel calendar date (Asia/Jerusalem) of an instant — independent of the device time zone. */
export function resolveDateKeyIL(dateInput = new Date()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) throw new TypeError('resolveDateKeyIL: invalid date input');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function createEmptyJournal() {
  return {
    regime: null,
    regimeWhy: '',
    bottomLine: '',
    setups: [],
    levelsToWatch: [],
    tomorrowPlan: [],
    rulesInFocus: [],
    notes: '',
    reviewedAtUtc: null,
  };
}

function normalizeJournal(journal) {
  const base = createEmptyJournal();
  if (!journal || typeof journal !== 'object' || Array.isArray(journal)) return base;
  const merged = { ...base, ...journal };
  for (const key of ['setups', 'levelsToWatch', 'tomorrowPlan', 'rulesInFocus']) {
    if (!Array.isArray(merged[key])) merged[key] = [];
  }
  return merged;
}

/**
 * Additive, idempotent upgrade of a workspace-day record to schemaVersion 2.
 * `dateKeyIL` comes from the instant the day was created; the local `dateKey` is kept as it was.
 */
export function migrateWorkspaceDayToV2(day) {
  if (!day || typeof day !== 'object') return day;
  let dateKeyIL = DATE_KEY_RE.test(day.dateKeyIL || '') ? day.dateKeyIL : null;
  if (!dateKeyIL && day.createdAt) {
    try { dateKeyIL = resolveDateKeyIL(day.createdAt); } catch { /* falls back to the local key below */ }
  }
  if (!dateKeyIL) dateKeyIL = DATE_KEY_RE.test(day.dateKey || '') ? day.dateKey : null;
  return { ...day, schemaVersion: JOURNAL_DAY_SCHEMA_VERSION, dateKeyIL, journal: normalizeJournal(day.journal) };
}

// ─── Observations (a setup or a key level taken from a summary row) ──────────

const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** "כניסה 133 · סטופ 128 · יעד 145" — only the numbers the source actually gave. */
export function formatSetupNumbers(observation) {
  return [['כניסה', observation?.entry], ['סטופ', observation?.stop], ['יעד', observation?.target]]
    .filter(([, value]) => finite(value) !== null)
    .map(([label, value]) => `${label} ${value}`)
    .join(' · ');
}

/**
 * obs:sha256(videoId|symbol|type|price) — the same row always yields the same id.
 * `occurrence` (1-based, default 1) separates rows that share all four fields (e.g. two setups on
 * one symbol/video without an entry price); occurrence 1 keeps the original seed, so existing ids
 * never change.
 */
export function observationIdFor({ videoId, symbol, type, price, occurrence = 1 }) {
  const seed = [videoId || '', String(symbol || '').trim().toUpperCase(), type || '', finite(price) ?? ''];
  if (occurrence > 1) seed.push(`#${occurrence}`);
  return `obs:${sha256Hex(seed.join('|'))}`;
}

function prune(record) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null && value !== undefined && value !== ''));
}

/**
 * @param {'setup'|'level'} kind
 * @param {object} row a `setups[]` / `levels[]` row of a markets_technical summary
 * @param {{ videoId?: string, mentor?: string, videoTitle?: string, validUntilUtc?: string|null, tickers?: object[], occurrence?: number }} context
 * `occurrence` is the 1-based index of this row among rows that would otherwise share an id.
 * @returns {object|null} null when the row has no symbol (or a level has no numeric price)
 */
export function buildObservation(kind, row, { videoId = null, mentor = '', videoTitle = '', validUntilUtc = null, tickers = [], occurrence = 1 } = {}) {
  if (!row || typeof row !== 'object') return null;
  const symbol = text(row.symbol).toUpperCase();
  if (!symbol) return null;
  const t = finite(row.t);
  const source = prune({
    videoId,
    t,
    url: videoId ? `https://www.youtube.com/watch?v=${videoId}${t !== null ? `&t=${t}s` : ''}` : null,
    mentor: text(mentor),
    videoTitle: text(videoTitle),
  });
  const bias = (Array.isArray(tickers) ? tickers : []).find((item) => text(item?.symbol).toUpperCase() === symbol)?.bias;
  const biasDirection = OBSERVATION_DIRECTIONS.includes(bias) ? bias : null;
  const until = Date.parse(validUntilUtc || '');
  const validUntil = Number.isFinite(until) ? new Date(until).toISOString() : null;

  if (kind === 'setup') {
    const entry = finite(row.entry);
    const target = finite(row.target);
    const direction = entry !== null && target !== null && target !== entry
      ? (target > entry ? 'bullish' : 'bearish')
      : biasDirection;
    return prune({
      id: observationIdFor({ videoId, symbol, type: 'setup', price: entry, occurrence }),
      kind: 'setup',
      symbol,
      direction,
      price: entry,
      pattern: text(row.pattern),
      entry,
      stop: finite(row.stop),
      target,
      rr: finite(row.rr),
      invalidation: text(row.invalidation),
      validUntilUtc: validUntil,
      source,
    });
  }
  if (kind === 'level') {
    const price = finite(row.price);
    if (price === null) return null;
    const levelType = text(row.type) || 'level';
    return prune({
      id: observationIdFor({ videoId, symbol, type: levelType, price, occurrence }),
      kind: 'level',
      symbol,
      direction: biasDirection,
      levelType,
      price,
      condition: text(row.condition),
      validUntilUtc: validUntil,
      source,
    });
  }
  return null;
}

// ─── Journal mutations (pure) ────────────────────────────────────────────────

const listKeyFor = (observation) => (observation?.kind === 'setup' ? 'setups' : 'levelsToWatch');

export function journalObservationIds(journal) {
  const normalized = normalizeJournal(journal);
  return new Set([...normalized.setups, ...normalized.levelsToWatch].map((entry) => entry?.obsId).filter(Boolean));
}

/** Idempotent: an observation already in the journal is not added again. */
export function addObservationToJournal(journal, observation, nowIso = new Date().toISOString()) {
  const base = normalizeJournal(journal);
  if (!observation?.id || journalObservationIds(base).has(observation.id)) return { journal: base, added: false };
  const entry = observation.kind === 'setup'
    ? { obsId: observation.id, status: 'open', note: '', addedAtUtc: nowIso, obs: observation }
    : { obsId: observation.id, addedAtUtc: nowIso, obs: observation };
  const key = listKeyFor(observation);
  return { journal: { ...base, [key]: [...base[key], entry] }, added: true };
}

export function removeObservationFromJournal(journal, obsId) {
  const base = normalizeJournal(journal);
  return {
    ...base,
    setups: base.setups.filter((entry) => entry?.obsId !== obsId),
    levelsToWatch: base.levelsToWatch.filter((entry) => entry?.obsId !== obsId),
  };
}

export function setSetupStatus(journal, obsId, status) {
  const base = normalizeJournal(journal);
  if (!JOURNAL_SETUP_STATUSES.includes(status)) return base;
  return { ...base, setups: base.setups.map((entry) => (entry?.obsId === obsId ? { ...entry, status } : entry)) };
}

export function isObservationExpired(observation, now = Date.now()) {
  const until = Date.parse(observation?.validUntilUtc || '');
  return Number.isFinite(until) && until < now;
}

/** Local expiry: an open setup past its `validUntilUtc` reads as "expired". Nothing is written. */
export function resolveSetupStatus(entry, now = Date.now()) {
  const stored = JOURNAL_SETUP_STATUSES.includes(entry?.status) ? entry.status : 'open';
  return stored === 'open' && isObservationExpired(entry?.obs, now) ? 'expired' : stored;
}

/**
 * Validates the editable header fields of a journal. Over-long text is rejected, never clipped silently.
 * @returns {{ ok: boolean, errors: string[], journal: object|null }}
 */
export function applyJournalPatch(journal, patch = {}) {
  const base = normalizeJournal(journal);
  const errors = [];
  const next = { ...base };
  if ('regime' in patch) {
    if (patch.regime === null || patch.regime === '') next.regime = null;
    else if (JOURNAL_REGIMES.includes(patch.regime)) next.regime = patch.regime;
    else errors.push(`משטר השוק חייב להיות אחד מ: ${JOURNAL_REGIMES.join(' / ')}`);
  }
  if ('regimeWhy' in patch) {
    next.regimeWhy = text(patch.regimeWhy);
    if (next.regimeWhy.length > JOURNAL_LIMITS.regimeWhy) errors.push(`נימוק המשטר ארוך מ-${JOURNAL_LIMITS.regimeWhy} תווים`);
  }
  if ('bottomLine' in patch) {
    next.bottomLine = text(patch.bottomLine);
    if (next.bottomLine.length > JOURNAL_LIMITS.bottomLine) errors.push(`השורה התחתונה ארוכה מ-${JOURNAL_LIMITS.bottomLine} תווים (${next.bottomLine.length})`);
  }
  if ('tomorrowPlan' in patch) {
    next.tomorrowPlan = (Array.isArray(patch.tomorrowPlan) ? patch.tomorrowPlan : []).map(text).filter(Boolean);
    if (next.tomorrowPlan.length > JOURNAL_LIMITS.planItems) errors.push(`התוכנית למחר מוגבלת ל-${JOURNAL_LIMITS.planItems} פריטים`);
    if (next.tomorrowPlan.some((item) => item.length > JOURNAL_LIMITS.planItem)) errors.push(`פריט בתוכנית למחר ארוך מ-${JOURNAL_LIMITS.planItem} תווים`);
  }
  if ('notes' in patch) next.notes = typeof patch.notes === 'string' ? patch.notes.trim() : '';
  return { ok: errors.length === 0, errors, journal: errors.length === 0 ? next : null };
}

/** True when the journal holds anything worth showing or exporting. */
export function hasJournalContent(journal) {
  const normalized = normalizeJournal(journal);
  return Boolean(
    normalized.regime || normalized.bottomLine || normalized.notes
    || normalized.setups.length || normalized.levelsToWatch.length || normalized.tomorrowPlan.length,
  );
}

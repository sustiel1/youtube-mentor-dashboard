// Exporter for the x-market-intelligence daily brief (`xmi_daily_brief_v1`) — AUDIT_BLUEPRINT §5.3.
// File / clipboard only: this module is pure. It opens no network connection and never talks to
// the XMI server; the user pastes or imports the JSON into XMI's notebook by hand.
// The contract below is a COPY of XMI's own validator (src/lib/notebook/dailyBrief.js in that
// repo) — copied, not imported, so the two repos stay independent.
import { ENUM_LABELS } from '../summaryV2/templates.js';
import { isSummaryV2 } from '../summaryV2/schema.js';
import { formatSetupNumbers, isObservationExpired, resolveDateKeyIL, resolveSetupStatus } from '../journal/journalModel.js';

export const XMI_BRIEF_SCHEMA = 'xmi_daily_brief_v1';
export const XMI_REGIMES = Object.freeze(['Risk-On', 'Risk-Off', 'Mixed']);
export const XMI_TONES = Object.freeze(['bullish', 'bearish', 'caution']);
export const XMI_DIRECTIONS = Object.freeze(['bullish', 'bearish', 'neutral']);
export const XMI_LIMITS = Object.freeze({ bottomLine: 400, text: 600, short: 120, rows: 30, plan: 15, focus: 5 });
// XMI keeps one brief per date AND session. A brief without `session` is read as "premarket" and
// replaces that day's morning brief, so every export from this app states its session explicitly:
// the journal is the end-of-day review (it carries tomorrow's plan), hence "eod".
export const XMI_SESSIONS = Object.freeze(['premarket', 'intraday', 'eod']);
export const XMI_EXPORT_SESSION = 'eod';
export const XMI_TICKER_RE = /^[A-Z0-9.\-_^=]{1,12}$/;

const REGIME_TONE = Object.freeze({ 'Risk-On': 'bullish', 'Risk-Off': 'bearish', Mixed: 'caution' });
const TOP_LEVEL_KEYS = Object.freeze(['schema', 'date', 'session', 'regime', 'bottomLine', 'macro', 'catalysts', 'technicals', 'smartMoney', 'tomorrowPlan']);

// Per row kind: [field, required, type]. type: short / text (length limit), tone / dir (enum), ticker.
const ROW_SPECS = Object.freeze({
  macro: [['metric', true, 'short'], ['value', false, 'short'], ['implication', true, 'text'], ['tone', true, 'tone']],
  catalysts: [['ticker', false, 'ticker'], ['name', false, 'short'], ['price', false, 'short'], ['change', false, 'short'], ['event', true, 'text'], ['impact', false, 'short'], ['implication', true, 'text'], ['tone', true, 'tone']],
  technicals: [['ticker', true, 'ticker'], ['name', false, 'short'], ['price', false, 'short'], ['change', false, 'short'], ['direction', true, 'dir'], ['fact', false, 'short'], ['levels', false, 'text'], ['scenario', true, 'text']],
  smartMoney: [['ticker', false, 'ticker'], ['name', false, 'short'], ['price', false, 'short'], ['change', false, 'short'], ['text', true, 'text'], ['tone', true, 'tone']],
});

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function isValidDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return date.getUTCFullYear() === +match[1] && date.getUTCMonth() === +match[2] - 1 && date.getUTCDate() === +match[3];
}

/**
 * Strict producer-side validation: anything XMI would reject, skip, clip or drop is an error here,
 * so an exported brief imports into XMI with zero warnings.
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateXmiDailyBrief(brief) {
  const errors = [];
  if (!isObject(brief)) return { ok: false, errors: ['הסיכום חייב להיות אובייקט JSON'] };
  for (const key of Object.keys(brief)) {
    if (!TOP_LEVEL_KEYS.includes(key)) errors.push(`שדה לא מוכר ברמה העליונה: ${key}`);
  }
  if (brief.schema !== XMI_BRIEF_SCHEMA) errors.push(`schema חייב להיות "${XMI_BRIEF_SCHEMA}"`);
  if (!isValidDate(brief.date)) errors.push('date חייב להיות תאריך תקין בפורמט YYYY-MM-DD');
  // Required here (XMI itself defaults a missing one to "premarket", which would replace the morning brief).
  if (!XMI_SESSIONS.includes(brief.session)) errors.push(`session חייב להיות ${XMI_SESSIONS.join(' / ')}`);
  if (!XMI_REGIMES.includes(brief.regime)) errors.push(`regime חייב להיות ${XMI_REGIMES.join(' / ')}`);
  if (typeof brief.bottomLine !== 'string' || !brief.bottomLine.trim()) errors.push('חסרה שורה תחתונה (bottomLine)');
  else if (brief.bottomLine.trim().length > XMI_LIMITS.bottomLine) errors.push(`bottomLine ארוך מ-${XMI_LIMITS.bottomLine} תווים`);

  for (const [kind, spec] of Object.entries(ROW_SPECS)) {
    const rows = brief[kind];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) { errors.push(`${kind} חייב להיות מערך`); continue; }
    if (rows.length > XMI_LIMITS.rows) errors.push(`${kind}: יותר מ-${XMI_LIMITS.rows} שורות`);
    rows.forEach((row, index) => {
      const at = `${kind} #${index + 1}`;
      if (!isObject(row)) { errors.push(`${at}: השורה חייבת להיות אובייקט`); return; }
      const allowed = new Set([...spec.map(([name]) => name), 'raw']);
      for (const key of Object.keys(row)) if (!allowed.has(key)) errors.push(`${at}: שדה לא מוכר ${key}`);
      if ('raw' in row && row.raw !== true) errors.push(`${at}: raw חייב להיות true או להיעדר`);
      for (const [name, required, type] of spec) {
        const value = row[name];
        if (value === undefined || value === null) {
          if (required) errors.push(`${at}: חסר השדה ${name}`);
          continue;
        }
        if (typeof value !== 'string' || !value.trim()) { errors.push(`${at}: ${name} חייב להיות טקסט לא ריק`); continue; }
        if (type === 'tone' && !XMI_TONES.includes(value)) errors.push(`${at}: tone חייב להיות ${XMI_TONES.join(' / ')}`);
        else if (type === 'dir' && !XMI_DIRECTIONS.includes(value)) errors.push(`${at}: direction חייב להיות ${XMI_DIRECTIONS.join(' / ')}`);
        else if (type === 'ticker' && !XMI_TICKER_RE.test(value)) errors.push(`${at}: סימול לא תקין (${value})`);
        else if ((type === 'short' || type === 'text') && value.trim().length > XMI_LIMITS[type]) errors.push(`${at}: ${name} ארוך מ-${XMI_LIMITS[type]} תווים`);
      }
    });
  }

  if (brief.tomorrowPlan !== undefined) {
    if (!Array.isArray(brief.tomorrowPlan)) errors.push('tomorrowPlan חייב להיות מערך');
    else {
      if (brief.tomorrowPlan.length > XMI_LIMITS.plan) errors.push(`tomorrowPlan: יותר מ-${XMI_LIMITS.plan} פריטים`);
      brief.tomorrowPlan.forEach((item, index) => {
        if (typeof item !== 'string' || !item.trim()) errors.push(`tomorrowPlan #${index + 1}: חייב להיות טקסט לא ריק`);
        else if (item.trim().length > XMI_LIMITS.text) errors.push(`tomorrowPlan #${index + 1}: ארוך מ-${XMI_LIMITS.text} תווים`);
      });
    }
  }
  return { ok: errors.length === 0, errors };
}

// ─── Building a brief from the journal ───────────────────────────────────────

/** Caps a row list at XMI's limit and records the omitted rows in `skipped` — never a silent cut. */
function capRows(rows, kind, skipped) {
  if (rows.length > XMI_LIMITS.rows) skipped.push(`${kind}: ${rows.length - XMI_LIMITS.rows} שורות מעבר למגבלת ${XMI_LIMITS.rows} — לא יוצאו`);
  return rows.slice(0, XMI_LIMITS.rows);
}

const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
function formatIsraelDate(isoUtc) {
  const ms = Date.parse(isoUtc || '');
  if (!Number.isFinite(ms)) return '';
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(ms);
}

function describeLevel(observation) {
  const label = ENUM_LABELS.levelType[observation.levelType] || 'רמה';
  return `${label} ${observation.price}${observation.condition ? ` (${observation.condition})` : ''}`;
}

function describeSetup(observation) {
  const hasRr = typeof observation.rr === 'number' && Number.isFinite(observation.rr);
  const numbers = [formatSetupNumbers(observation), hasRr ? `R:R ${observation.rr}` : ''].filter(Boolean).join(' · ');
  const invalidation = observation.invalidation ? `מתבטל: ${observation.invalidation}` : '';
  return [numbers, invalidation].filter(Boolean).join(' — ');
}

/** One technicals row per ticker, from the setups and key levels the user added to the journal. */
function buildTechnicals(journal, now, skipped) {
  const bySymbol = new Map();
  const bucket = (symbol) => {
    if (!bySymbol.has(symbol)) bySymbol.set(symbol, { setups: [], levels: [] });
    return bySymbol.get(symbol);
  };
  for (const entry of Array.isArray(journal?.setups) ? journal.setups : []) {
    const status = resolveSetupStatus(entry, now);
    if (!entry?.obs?.symbol) continue;
    if (status === 'expired' || status === 'invalidated') { skipped.push(`${entry.obs.symbol}: סטאפ ${status === 'expired' ? 'שפג תוקפו' : 'שבוטל'} — לא יוצא`); continue; }
    bucket(entry.obs.symbol).setups.push(entry.obs);
  }
  for (const entry of Array.isArray(journal?.levelsToWatch) ? journal.levelsToWatch : []) {
    if (!entry?.obs?.symbol) continue;
    if (isObservationExpired(entry.obs, now)) { skipped.push(`${entry.obs.symbol}: רמה שפג תוקפה — לא יוצאה`); continue; }
    bucket(entry.obs.symbol).levels.push(entry.obs);
  }

  const rows = [];
  for (const [symbol, { setups, levels }] of bySymbol) {
    if (!XMI_TICKER_RE.test(symbol)) { skipped.push(`${symbol}: הסימול אינו טיקר תקין ל-XMI — לא יוצא`); continue; }
    const direction = [...setups, ...levels].map((item) => item.direction).find((value) => XMI_DIRECTIONS.includes(value)) || 'neutral';
    const levelsText = levels.map(describeLevel).join(' · ');
    const scenario = setups.map(describeSetup).filter(Boolean).join(' | ')
      || setups.map((item) => item.pattern).filter(Boolean).join(' | ')
      || (levelsText ? `מעקב אחרי ${levelsText}` : '');
    if (!scenario) { skipped.push(`${symbol}: אין מספיק פרטים לתרחיש — לא יוצא`); continue; }
    const row = { ticker: symbol, direction, scenario: clip(scenario, XMI_LIMITS.text) };
    const fact = setups.map((item) => item.pattern).filter(Boolean).join(' · ');
    if (fact) row.fact = clip(fact, XMI_LIMITS.short);
    if (levelsText) row.levels = clip(levelsText, XMI_LIMITS.text);
    rows.push(row);
  }
  return capRows(rows, 'technicals', skipped);
}

/** Macro summaries the user saved on that Israel date (their source of macro rows and catalysts). */
export function selectMacroSummariesForDate(videos, dateKeyIL) {
  return (Array.isArray(videos) ? videos : [])
    .map((video) => video?.summaryV2)
    .filter((summary) => {
      if (!isSummaryV2(summary) || summary.domain !== 'macro' || !summary.savedAtUtc) return false;
      try { return resolveDateKeyIL(summary.savedAtUtc) === dateKeyIL; } catch { return false; }
    });
}

// Rows taken from a mentor's video carry `raw: true` ("unverified" tag in XMI). Their tone is not
// stated per row in the source, so it follows the regime that summary declared (else "caution").
function buildMacroRows(summaries, skipped) {
  const rows = [];
  for (const summary of summaries) {
    const tone = REGIME_TONE[summary.domainBlock?.regime?.value] || 'caution';
    for (const indicator of Array.isArray(summary.domainBlock?.indicators) ? summary.domainBlock.indicators : []) {
      if (!indicator?.metric || !indicator?.implication) continue;
      const row = { metric: clip(indicator.metric, XMI_LIMITS.short), implication: clip(indicator.implication, XMI_LIMITS.text), tone, raw: true };
      if (indicator.value !== undefined && indicator.value !== null && String(indicator.value).trim()) row.value = clip(indicator.value, XMI_LIMITS.short);
      rows.push(row);
    }
  }
  return capRows(rows, 'macro', skipped);
}

function buildCatalystRows(summaries, skipped) {
  const rows = [];
  for (const summary of summaries) {
    for (const item of Array.isArray(summary.domainBlock?.calendar) ? summary.domainBlock.calendar : []) {
      if (!item?.event || !item?.whyItMatters) continue;
      const when = formatIsraelDate(item.eventUtc);
      rows.push({
        event: clip(when ? `${item.event} (${when}, שעון ישראל)` : item.event, XMI_LIMITS.text),
        implication: clip(item.whyItMatters, XMI_LIMITS.text),
        tone: 'caution',
        raw: true,
      });
    }
  }
  return capRows(rows, 'catalysts', skipped);
}

/**
 * @param {{ dateKeyIL: string, journal: object, macroSummaries?: object[], now?: number }} input
 * @returns {{ ok: boolean, errors: string[], skipped: string[], brief: object|null }}
 */
export function buildXmiDailyBrief({ dateKeyIL, journal, macroSummaries = [], now = Date.now() }) {
  const errors = [];
  const skipped = [];
  if (!isValidDate(dateKeyIL)) errors.push('ליום אין תאריך תקין (dateKeyIL).');
  if (!XMI_REGIMES.includes(journal?.regime)) errors.push('בחר משטר שוק ביומן (Risk-On / Risk-Off / Mixed) לפני הייצוא.');
  const bottomLine = String(journal?.bottomLine || '').trim();
  if (!bottomLine) errors.push('כתוב שורה תחתונה ביומן לפני הייצוא.');
  if (errors.length > 0) return { ok: false, errors, skipped, brief: null };

  const brief = {
    schema: XMI_BRIEF_SCHEMA,
    date: dateKeyIL,
    session: XMI_EXPORT_SESSION,
    regime: journal.regime,
    bottomLine,
    macro: buildMacroRows(macroSummaries, skipped),
    catalysts: buildCatalystRows(macroSummaries, skipped),
    technicals: buildTechnicals(journal, now, skipped),
    smartMoney: [],
    tomorrowPlan: (Array.isArray(journal.tomorrowPlan) ? journal.tomorrowPlan : [])
      .map((item) => String(item ?? '').trim())
      .filter(Boolean),
  };
  const checked = validateXmiDailyBrief(brief);
  return { ok: checked.ok, errors: checked.errors, skipped, brief: checked.ok ? brief : null };
}

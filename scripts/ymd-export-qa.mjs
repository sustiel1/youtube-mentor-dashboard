// QA: validated exports — `ymd.export.v1` (builder + pure schema validator) and the
// `xmi_daily_brief_v1` exporter (exact XMI daily-brief schema). File / clipboard only:
// the export modules contain no network code.
// Run: node scripts/ymd-export-qa.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { buildRuleCard, extractRuleCandidates } from '../src/lib/brain/ruleModel.js';
import { buildYmdExport, validateYmdExport, YMD_EXPORT_ITEM_TYPES, YMD_EXPORT_SCHEMA_VERSION } from '../src/lib/export/ymdExport.js';
import {
  buildXmiDailyBrief, selectMacroSummariesForDate, validateXmiDailyBrief, XMI_BRIEF_SCHEMA, XMI_EXPORT_SESSION, XMI_LIMITS, XMI_SESSIONS,
} from '../src/lib/export/xmiDailyBrief.js';
import {
  addObservationToJournal, applyJournalPatch, buildObservation, migrateWorkspaceDayToV2, setSetupStatus,
} from '../src/lib/journal/journalModel.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const check = async (name, fn) => { await fn(); pass += 1; console.log(`ok  ${name}`); };
const clone = (value) => JSON.parse(JSON.stringify(value));

const NOW_ISO = '2026-11-28T16:00:00.000Z';
const NOW = Date.parse(NOW_ISO);

const TECH_VIDEO = {
  id: 'ext_vidAAAAAAA1', youtubeId: 'vidAAAAAAA1', title: 'ניתוח טכני NVDA', channelTitle: 'מנטור א',
  summaryV2: {
    schema: 'ymd_summary_v2', domain: 'markets_technical', videoId: 'vidAAAAAAA1', lang: 'he', savedAtUtc: '2026-11-28T09:00:00.000Z',
    scan: { bottomLine: 'NVDA מתחת להתנגדות 135 — כניסה רק אחרי סגירה מעליה.', verdict: 'act', top3: [{ text: 'הגדר התראה על 135', t: 754 }] },
    domainBlock: {
      regime: { value: 'Risk-On', why: 'המדדים במגמה עולה' },
      tickers: [{ symbol: 'NVDA', bias: 'bullish', timeframe: 'swing' }],
      levels: [{ symbol: 'NVDA', type: 'resistance', price: 135, condition: 'סגירה מעל', t: 754 }, { symbol: 'NVDA', type: 'support', price: 128 }],
      setups: [{ symbol: 'NVDA', pattern: 'פריצת התנגדות', entry: 133, stop: 128, target: 145, rr: 2.4, invalidation: 'סגירה מתחת ל-128', t: 800 }],
      validUntilUtc: '2026-12-05T21:00:00Z',
    },
    ruleCandidates: [{ kind: 'rule', if: 'המחיר נסגר מעל ההתנגדות', then: 'נכנסים לפוזיציה', t: 754 }],
  },
};
const MACRO_VIDEO = {
  id: 'ext_vidMMMMMMM2', youtubeId: 'vidMMMMMMM2', title: 'מאקרו שבועי', channelTitle: 'מנטור ב',
  summaryV2: {
    schema: 'ymd_summary_v2', domain: 'macro', videoId: 'vidMMMMMMM2', lang: 'he', savedAtUtc: '2026-11-28T12:00:00.000Z',
    scan: { bottomLine: 'הריבית תישאר גבוהה עד שהאינפלציה תרד מתחת ל-3%.', verdict: 'watch', top3: [] },
    domainBlock: {
      thesis: 'הפד לא ממהר להוריד ריבית',
      regime: { value: 'Risk-Off', why: 'תשואות עולות' },
      indicators: [{ metric: 'CPI', value: '3.1%', expectation: '3.0%', implication: 'לחץ על מניות צמיחה', t: 360 }, { metric: 'בלי השלכה', value: '1' }],
      calendar: [{ eventUtc: '2026-12-10T19:00:00Z', event: 'החלטת ריבית', whyItMatters: 'קובעת את כיוון התשואות' }],
    },
  },
};
const OLD_MACRO_VIDEO = { ...MACRO_VIDEO, id: 'ext_old', summaryV2: { ...MACRO_VIDEO.summaryV2, videoId: 'vidOOOOOOO3', savedAtUtc: '2026-11-20T12:00:00.000Z' } };
const LEGACY_VIDEO = { id: 'ext_legacy', youtubeId: 'vidLLLLLLL4', title: 'בלי סיכום v2', shortSummary: 'ישן' };
const VIDEOS = [TECH_VIDEO, MACRO_VIDEO, OLD_MACRO_VIDEO, LEGACY_VIDEO];

const RULE_CARDS = extractRuleCandidates(TECH_VIDEO, { nowIso: NOW_ISO }).map((candidate) => buildRuleCard(candidate, NOW_ISO));

const TECH_CONTEXT = { videoId: 'vidAAAAAAA1', mentor: 'מנטור א', validUntilUtc: '2026-12-05T21:00:00Z', tickers: TECH_VIDEO.summaryV2.domainBlock.tickers };
const SETUP = buildObservation('setup', TECH_VIDEO.summaryV2.domainBlock.setups[0], TECH_CONTEXT);
const LEVEL = buildObservation('level', TECH_VIDEO.summaryV2.domainBlock.levels[0], TECH_CONTEXT);

function journalWith(...observations) {
  let journal = applyJournalPatch(null, { regime: 'Risk-On', regimeWhy: 'מגמה עולה', bottomLine: 'יום חיובי: NVDA לפני פריצה, מחכים לסגירה מעל 135.', tomorrowPlan: ['לבדוק סגירה מעל 135', 'לעדכן סטופ'] }).journal;
  for (const observation of observations) journal = addObservationToJournal(journal, observation, NOW_ISO).journal;
  return journal;
}
const JOURNAL = journalWith(SETUP, LEVEL);
const DAY = { ...migrateWorkspaceDayToV2({ id: 'wd-2026-11-28-abc', schemaVersion: 1, dateKey: '2026-11-28', status: 'open', createdAt: '2026-11-28T06:00:00.000Z', members: [] }), journal: JOURNAL };

// ───────────────────────── ymd.export.v1 ─────────────────────────
await check('ymd.export.v1: the envelope is built with deterministic ids and passes the validator', () => {
  const exported = buildYmdExport({ videos: VIDEOS, ruleCards: RULE_CARDS, journalDays: [DAY], origin: 'http://localhost:5184', nowIso: NOW_ISO });
  assert.deepEqual([exported.schema, exported.schemaVersion, exported.exportedAtUtc], ['ymd.export', YMD_EXPORT_SCHEMA_VERSION, NOW_ISO]);
  assert.equal(YMD_EXPORT_SCHEMA_VERSION, '1.0.0');
  assert.deepEqual(exported.producer, { app: 'youtube-mentor-dashboard', origin: 'http://localhost:5184' });
  const checked = validateYmdExport(exported);
  assert.deepEqual(checked, { ok: true, errors: [], warnings: [] });

  const count = (type) => exported.items.filter((item) => item.type === type).length;
  assert.deepEqual(YMD_EXPORT_ITEM_TYPES.map(count), [3, 1, 3, 3, 1], 'video_summary, rule_card, market_observation, regime_call, journal_day');
  const ids = exported.items.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('yt:vidAAAAAAA1'));
  assert.ok(ids.includes(SETUP.id), 'an exported observation has the same id as the journal entry made from the same row');
  assert.ok(ids.includes('regime:2026-11-28:yt:vidAAAAAAA1'));
  assert.ok(ids.includes('journal:2026-11-28'));
  assert.ok(!ids.some((id) => id.includes('vidLLLLLLL4')), 'a video without a v2 summary is not exported');
  assert.deepEqual(buildYmdExport({ videos: VIDEOS, ruleCards: RULE_CARDS, journalDays: [DAY], origin: 'http://localhost:5184', nowIso: NOW_ISO }), exported, 'same input => same export');
});

await check('ymd.export.v1: an empty library still gives a valid envelope', () => {
  const exported = buildYmdExport({ nowIso: NOW_ISO });
  assert.deepEqual(exported.items, []);
  assert.equal(validateYmdExport(exported).ok, true);
});

await check('ymd.export.v1 validator rejects a broken envelope and broken items', () => {
  const good = buildYmdExport({ videos: VIDEOS, ruleCards: RULE_CARDS, journalDays: [DAY], nowIso: NOW_ISO });
  const broken = (mutate) => { const copy = clone(good); mutate(copy); return validateYmdExport(copy); };
  const itemOf = (copy, type) => copy.items.find((item) => item.type === type);

  assert.equal(validateYmdExport(null).ok, false);
  assert.equal(validateYmdExport([]).ok, false);
  assert.equal(broken((copy) => { copy.schema = 'ymd.exports'; }).ok, false);
  assert.equal(broken((copy) => { copy.schemaVersion = '2.0.0'; }).ok, false, 'another major is not accepted');
  assert.equal(broken((copy) => { copy.schemaVersion = '1.3.0'; }).ok, true, 'a later minor of the same major is accepted');
  assert.equal(broken((copy) => { copy.exportedAtUtc = 'yesterday'; }).ok, false);
  assert.equal(broken((copy) => { delete copy.producer; }).ok, false);
  assert.equal(broken((copy) => { copy.items = {}; }).ok, false);
  assert.equal(broken((copy) => { copy.items.push(clone(copy.items[0])); }).ok, false, 'duplicate id');
  assert.equal(broken((copy) => { delete itemOf(copy, 'video_summary').data.scan; }).ok, false);
  assert.equal(broken((copy) => { itemOf(copy, 'rule_card').data.confidence = 9; }).ok, false);
  assert.equal(broken((copy) => { itemOf(copy, 'rule_card').id = 'rule:not-a-hash'; }).ok, false);
  assert.equal(broken((copy) => { itemOf(copy, 'market_observation').data.symbol = ''; }).ok, false);
  assert.equal(broken((copy) => { itemOf(copy, 'market_observation').data.validUntilUtc = 'soon'; }).ok, false);
  assert.equal(broken((copy) => { itemOf(copy, 'regime_call').data.regime = 'Bullish'; }).ok, false);
  assert.equal(broken((copy) => { itemOf(copy, 'journal_day').data.dateKeyIL = '28/11/2026'; }).ok, false);

  const unknown = broken((copy) => { copy.items.push({ type: 'future_type', id: 'future:1', data: { any: true } }); });
  assert.equal(unknown.ok, true, 'an unknown item type does not invalidate the export');
  assert.equal(unknown.warnings.length, 1);
  assert.equal(broken((copy) => { copy.futureField = 1; itemOf(copy, 'rule_card').data.futureField = 1; }).ok, true, 'unknown fields are ignored');
});

// ───────────────────────── xmi_daily_brief_v1 ─────────────────────────
const buildBrief = (journal = JOURNAL, extra = {}) => buildXmiDailyBrief({
  dateKeyIL: '2026-11-28', journal, macroSummaries: selectMacroSummariesForDate(VIDEOS, '2026-11-28'), now: NOW, ...extra,
});

await check('xmi_daily_brief_v1: the brief built from the journal has the exact XMI shape', () => {
  const result = buildBrief();
  assert.deepEqual([result.ok, result.errors, result.skipped], [true, [], []]);
  assert.deepEqual(result.brief, {
    schema: XMI_BRIEF_SCHEMA,
    date: '2026-11-28',
    session: 'eod',
    regime: 'Risk-On',
    bottomLine: 'יום חיובי: NVDA לפני פריצה, מחכים לסגירה מעל 135.',
    macro: [{ metric: 'CPI', implication: 'לחץ על מניות צמיחה', tone: 'bearish', raw: true, value: '3.1%' }],
    catalysts: [{ event: `החלטת ריבית (${new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(Date.parse('2026-12-10T19:00:00Z'))}, שעון ישראל)`, implication: 'קובעת את כיוון התשואות', tone: 'caution', raw: true }],
    technicals: [{
      ticker: 'NVDA',
      direction: 'bullish',
      scenario: 'כניסה 133 · סטופ 128 · יעד 145 · R:R 2.4 — מתבטל: סגירה מתחת ל-128',
      fact: 'פריצת התנגדות',
      levels: 'התנגדות 135 (סגירה מעל)',
    }],
    smartMoney: [],
    tomorrowPlan: ['לבדוק סגירה מעל 135', 'לעדכן סטופ'],
  });
  assert.equal(result.brief.schema, 'xmi_daily_brief_v1');
  assert.deepEqual(validateXmiDailyBrief(result.brief), { ok: true, errors: [] });
});

await check('xmi_daily_brief_v1: only macro summaries saved on that Israel date feed the brief', () => {
  assert.deepEqual(selectMacroSummariesForDate(VIDEOS, '2026-11-28').map((summary) => summary.videoId), ['vidMMMMMMM2']);
  assert.deepEqual(selectMacroSummariesForDate(VIDEOS, '2026-11-20').map((summary) => summary.videoId), ['vidOOOOOOO3']);
  assert.deepEqual(selectMacroSummariesForDate(VIDEOS, '2026-01-01'), []);
});

await check('xmi_daily_brief_v1: no regime or no bottom line blocks the export — nothing is invented', () => {
  const noRegime = buildBrief({ ...JOURNAL, regime: null });
  assert.equal(noRegime.ok, false);
  assert.equal(noRegime.brief, null);
  assert.match(noRegime.errors.join(' '), /משטר שוק/);
  const noLine = buildBrief({ ...JOURNAL, bottomLine: '  ' });
  assert.equal(noLine.ok, false);
  assert.match(noLine.errors.join(' '), /שורה תחתונה/);
  assert.equal(buildBrief(JOURNAL, { dateKeyIL: '2026-13-40' }).ok, false);
});

await check('xmi_daily_brief_v1: expired and invalidated setups and non-ticker symbols are left out, with a note', () => {
  const afterExpiry = buildBrief(JOURNAL, { now: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(afterExpiry.ok, true);
  assert.deepEqual(afterExpiry.brief.technicals, []);
  assert.equal(afterExpiry.skipped.length, 2);

  const invalidated = buildBrief(setSetupStatus(journalWith(SETUP), SETUP.id, 'invalidated'));
  assert.deepEqual(invalidated.brief.technicals, []);
  assert.match(invalidated.skipped[0], /בוטל/);

  const hebrewSymbol = buildObservation('level', { symbol: 'נאסד״ק', type: 'support', price: 100 }, TECH_CONTEXT);
  const mixed = buildBrief(journalWith(LEVEL, hebrewSymbol));
  assert.deepEqual(mixed.brief.technicals, [{ ticker: 'NVDA', direction: 'bullish', scenario: 'מעקב אחרי התנגדות 135 (סגירה מעל)', levels: 'התנגדות 135 (סגירה מעל)' }]);
  assert.match(mixed.skipped[0], /טיקר/);
});

await check('xmi_daily_brief_v1 validator is strict: anything XMI would skip, clip or drop is an error', () => {
  const good = buildBrief().brief;
  const broken = (mutate) => { const copy = clone(good); mutate(copy); return validateXmiDailyBrief(copy).ok; };
  assert.equal(broken((copy) => { copy.schema = 'xmi_daily_brief_v2'; }), false);
  assert.equal(broken((copy) => { copy.date = '28.11.2026'; }), false);
  assert.equal(broken((copy) => { copy.date = '2026-02-30'; }), false);
  assert.equal(broken((copy) => { copy.regime = 'risk-on'; }), false);
  // An export without a session would be read by XMI as "premarket" and replace the morning brief.
  assert.equal(broken((copy) => { delete copy.session; }), false, 'missing session');
  assert.equal(broken((copy) => { copy.session = 'EOD'; }), false, 'session is case-sensitive, like XMI');
  assert.equal(broken((copy) => { copy.session = 'afternoon'; }), false, 'unknown session');
  for (const session of ['premarket', 'intraday', 'eod']) assert.equal(broken((copy) => { copy.session = session; }), true, `session ${session}`);
  assert.equal(broken((copy) => { copy.bottomLine = 'x'.repeat(XMI_LIMITS.bottomLine + 1); }), false);
  assert.equal(broken((copy) => { copy.source = 'youtube'; }), false, 'unknown top-level field');
  assert.equal(broken((copy) => { copy.technicals[0].ticker = 'nvda'; }), false, 'lowercase ticker');
  assert.equal(broken((copy) => { copy.technicals[0].direction = 'up'; }), false);
  assert.equal(broken((copy) => { delete copy.technicals[0].scenario; }), false);
  assert.equal(broken((copy) => { copy.technicals[0].price = 133; }), false, 'a number where XMI stores text');
  assert.equal(broken((copy) => { copy.technicals[0].videoId = 'x'; }), false, 'unknown row field');
  assert.equal(broken((copy) => { copy.macro[0].tone = 'neutral'; }), false);
  assert.equal(broken((copy) => { copy.macro[0].metric = 'x'.repeat(XMI_LIMITS.short + 1); }), false);
  assert.equal(broken((copy) => { copy.macro[0].raw = 'yes'; }), false);
  assert.equal(broken((copy) => { copy.catalysts[0].implication = ''; }), false);
  assert.equal(broken((copy) => { copy.tomorrowPlan = Array.from({ length: XMI_LIMITS.plan + 1 }, () => 'פריט'); }), false);
  assert.equal(broken((copy) => { copy.tomorrowPlan = ['']; }), false);
  assert.equal(broken((copy) => { copy.macro = Array.from({ length: XMI_LIMITS.rows + 1 }, () => clone(good.macro[0])); }), false);
  assert.equal(broken(() => {}), true);
});

// The acceptance criterion of the blueprint: the file passes XMI's own validator unchanged.
// The sibling repo is read only when it is present next to this one; it is never modified.
await check('xmi_daily_brief_v1: the exported brief passes the real XMI validator with zero warnings (when the repo is present)', async () => {
  const xmiValidator = path.resolve(here, '../../x-market-intelligence/src/lib/notebook/dailyBrief.js');
  if (!existsSync(xmiValidator)) { console.log('    (skipped: x-market-intelligence is not checked out next to this repo)'); return; }
  const xmi = await import(pathToFileURL(xmiValidator).href);
  assert.equal(xmi.BRIEF_SCHEMA, XMI_BRIEF_SCHEMA);
  assert.deepEqual([...xmi.SESSIONS], [...XMI_SESSIONS], 'the copied session list is still the one of XMI');
  assert.equal(xmi.SESSIONS.includes(XMI_EXPORT_SESSION), true);
  assert.deepEqual(xmi.LIMITS, { ...XMI_LIMITS }, 'the copied limits are still the limits of XMI');
  for (const journal of [JOURNAL, journalWith(LEVEL), journalWith()]) {
    const { brief } = buildBrief(journal);
    const result = xmi.validateBrief(clone(brief));
    assert.equal(result.ok, true, result.errors.join(' | '));
    assert.deepEqual(result.warnings, [], 'XMI accepts the brief without skipping or clipping anything');
    for (const kind of ['macro', 'catalysts', 'technicals', 'smartMoney']) assert.equal(result.brief[kind].length, brief[kind].length, `${kind}: no row was dropped`);
    assert.deepEqual(result.brief.tomorrowPlan, brief.tomorrowPlan);
    // XMI stores the brief under the session we wrote — never the "premarket" default.
    assert.equal(result.brief.session, 'eod');
    assert.notEqual(result.brief.session, xmi.DEFAULT_SESSION, 'the export must not land on the morning brief');
  }
  console.log('    (ran against the real XMI validator)');
});

// ───────────────────────── file / clipboard only ─────────────────────────
await check('the export modules contain no network code and no reference to port 5193', () => {
  const dir = path.resolve(here, '../src/lib/export');
  const files = readdirSync(dir).filter((name) => name.endsWith('.js'));
  assert.ok(files.includes('ymdExport.js') && files.includes('xmiDailyBrief.js'));
  const forbidden = /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|\bimport\s*\(|5193|https?:\/\/(?!www\.youtube\.com\/watch)/;
  for (const name of files) {
    const code = readFileSync(path.join(dir, name), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const hit = forbidden.exec(code);
    assert.equal(hit, null, `${name} contains "${hit?.[0]}"`);
  }
});

console.log(`\nymd-export-qa: ${pass} checks passed`);

// QA: the mentor-strategy bridge — `ymd_mentor_strategy_v1` (schema + strict validator), the
// adapter to XMI's `xmi_trading_brain_rules_v1`, and the generated Gemini Gem prompt.
// The last section reads the REAL constants and importer of x-market-intelligence (read-only,
// only when that repo is checked out next to this one) and proves 100% parity.
// Run:               node scripts/ymd-strategy-bridge-qa.mjs
// Print the prompt:  node scripts/ymd-strategy-bridge-qa.mjs --print-prompt
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import {
  composePlaybookNote, MENTOR_STRATEGY_SCHEMA, mentorStrategyRuleId, parseMentorStrategyText, validateMentorStrategyV1,
} from '../src/lib/export/mentorStrategy.js';
import { buildMentorStrategyGemPrompt, mentorStrategyPromptSkeleton } from '../src/lib/export/mentorStrategyGemPrompt.js';
import {
  normalizeXmiSymbol, XMI_BRAIN_DIRECTIONS, XMI_BRAIN_KINDS, XMI_BRAIN_LIMITS, XMI_BRAIN_MATCHES, XMI_BRAIN_OPS,
  XMI_BRAIN_SCHEMA, XMI_MARKET_SYMBOLS, XMI_RULE_ID_RE, XMI_SIGNAL_KEYS, XMI_SIGNALS,
} from '../src/lib/export/xmiSignalCatalog.js';
import { toXmiTradingBrainRulesV1 } from '../src/lib/export/xmiTradingBrainRules.js';
import { buildMentorStrategyGemPayload } from '../src/lib/export/mentorStrategyGemPrompt.js';
import { mentorOf, videoIdOf } from '../src/lib/export/mentorStrategyVideo.js';
import { buildSummaryV2Prompt } from '../src/lib/summaryV2/prompt.js';
import { normalizeSummaryV2 } from '../src/lib/summaryV2/schema.js';

if (process.argv.includes('--print-prompt')) {
  console.log(buildMentorStrategyGemPrompt());
  process.exit(0);
}

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const check = async (name, fn) => { await fn(); pass += 1; console.log(`ok  ${name}`); };
const clone = (value) => JSON.parse(JSON.stringify(value));

const NOW_ISO = '2026-12-24T12:00:00.000Z';
const LATER_ISO = '2026-12-25T12:00:00.000Z';
const CONTEXT = { videoId: 'vidMICHA001', mentor: 'Micha.Stocks', publishedAt: '2026-12-20T18:30:00+02:00' };
const QUOTE = 'אני נכנס רק כשהנפח לפחות פי אחד וחצי מהממוצע';

// A strategy with measurable conditions → an XMI "quant" rule.
const QUANT = {
  title: 'פריצה בנפח גבוה מעל ממוצע 150',
  direction: 'bullish',
  timeframe: 'סווינג של 2–6 שבועות',
  plain: 'קונים מניה מובילה שפורצת בסיס בנפח גבוה, כשהשוק בפחד.',
  entry: 'סגירה יומית מעל שיא הבסיס',
  stop: 'מתחת לשפל של נר הפריצה',
  target: 'פי 3 מהסיכון',
  indicators: ['ממוצע 150', 'נפח יחסי'],
  macro: 'רק כשמדד הפחד מתחת ל-40',
  symbols: ['nvda', '$AVGO', 'BRK-B', 'NVDA'],
  sectors: ['SMH'],
  conditions: [
    { signal: 'stg.rvol', op: '>=', value: 150 },
    { signal: 'stg.stage', symbol: 'nvda', op: '==', value: 2 },
    { signal: 'fg.score', op: 'between', value: 40, value2: 10 },
    { signal: 'mkt.rsi', symbol: 'smh', op: '<', value: 70 },
    { signal: 'brief.regime', op: '!=', value: 'Risk-Off' },
    { signal: 'tech.breakout', op: '>', value: 0 },
  ],
  match: 'all',
  t: 754.9,
  quote: QUOTE,
};
// A strategy with no measurable condition → an XMI "playbook" rule.
const PLAYBOOK = { title: 'לא מגדילים פוזיציה מפסידה', direction: 'caution', plain: 'אין הוספה לפוזיציה שנמצאת מתחת למחיר הכניסה.' };
const DOC = { schema: MENTOR_STRATEGY_SCHEMA, strategies: [QUANT, PLAYBOOK] };

const QUANT_NOTE = 'קונים מניה מובילה שפורצת בסיס בנפח גבוה, כשהשוק בפחד. · כניסה: סגירה יומית מעל שיא הבסיס · סטופ: מתחת לשפל של נר הפריצה · יעד: פי 3 מהסיכון · טווח זמן: סווינג של 2–6 שבועות · אינדיקטורים: ממוצע 150, נפח יחסי · מאקרו: רק כשמדד הפחד מתחת ל-40';
const idOf = (seed) => `tbr_ymd-${createHash('sha256').update(seed, 'utf8').digest('hex').slice(0, 32)}`;
const QUANT_ID = idOf('vidMICHA001|פריצה בנפח גבוה מעל ממוצע 150|סגירה יומית מעל שיא הבסיס|מתחת לשפל של נר הפריצה');
const PLAYBOOK_ID = idOf('vidMICHA001|לא מגדילים פוזיציה מפסידה||');

const validate = (mutate = () => {}, context = CONTEXT) => { const copy = clone(DOC); mutate(copy); return validateMentorStrategyV1(copy, context); };
const errorsOf = (mutate, context) => { const result = validate(mutate, context); assert.equal(result.ok, false, 'expected the document to be rejected'); assert.equal(result.value, null); return result.errors.join(' | '); };
const convert = (doc = DOC, context = CONTEXT) => toXmiTradingBrainRulesV1(clone(doc), context);

// ───────────────────────── ymd_mentor_strategy_v1: validator ─────────────────────────
await check('validator: a quant + playbook document passes with no errors and no warnings', () => {
  const result = validate();
  assert.deepEqual([result.ok, result.errors, result.warnings], [true, [], []]);
  assert.deepEqual([result.value.schema, result.value.videoId, result.value.mentor, result.value.publishedAt], ['ymd_mentor_strategy_v1', 'vidMICHA001', 'Micha.Stocks', '2026-12-20T16:30:00.000Z']);
  assert.deepEqual(result.value.strategies.map((item) => item.id), [QUANT_ID, PLAYBOOK_ID]);
  assert.deepEqual(result.value.strategies[0].symbols, ['NVDA', 'AVGO', 'BRK.B'], 'symbols are normalized like XMI does, repeats collapse');
  assert.equal(result.value.strategies[0].playbookNote, QUANT_NOTE);
  assert.equal(composePlaybookNote(result.value.strategies[1]), PLAYBOOK.plain);
});

await check('validator: the input is never changed, and the selected video wins over what the Gem wrote', () => {
  const input = clone({ ...DOC, videoId: 'gemGuessedId', mentor: 'שם שה-Gem ניחש' });
  const before = clone(input);
  const result = validateMentorStrategyV1(input, CONTEXT);
  assert.deepEqual(input, before);
  assert.deepEqual([result.value.videoId, result.value.mentor], ['vidMICHA001', 'Micha.Stocks']);
  const fromGem = validateMentorStrategyV1(input, {});
  assert.deepEqual([fromGem.ok, fromGem.value.videoId, fromGem.value.mentor], [true, 'gemGuessedId', 'שם שה-Gem ניחש']);
  assert.equal('publishedAt' in fromGem.value, false, 'an unknown publish time is left out, not invented');
});

await check('validator: schema version, required fields and direction', () => {
  assert.equal(validateMentorStrategyV1(null).ok, false);
  assert.equal(validateMentorStrategyV1([]).ok, false);
  assert.match(errorsOf((doc) => { doc.schema = 'ymd_mentor_strategy_v2'; }), /schema/);
  assert.match(errorsOf((doc) => { delete doc.schema; }), /schema/);
  assert.match(errorsOf(() => {}, { mentor: 'Micha.Stocks' }), /videoId/);
  assert.match(errorsOf(() => {}, { videoId: 'bad id!', mentor: 'Micha.Stocks' }), /videoId/);
  assert.match(errorsOf(() => {}, { videoId: 'vidMICHA001' }), /mentor/);
  assert.match(errorsOf((doc) => { doc.strategies = {}; }), /strategies/);
  // No defined method in the video is a valid answer: an empty list passes, with nothing to convert.
  const empty = validate((doc) => { doc.strategies = []; });
  assert.deepEqual([empty.ok, empty.errors, empty.warnings, empty.value.strategies], [true, [], [], []]);
  assert.match(errorsOf((doc) => { doc.strategies[0] = 'טקסט'; }), /#1/);
  assert.match(errorsOf((doc) => { delete doc.strategies[0].title; }), /#1: חסר title/);
  assert.match(errorsOf((doc) => { doc.strategies[1].plain = '   '; }), /#2: חסר plain/);
  assert.match(errorsOf((doc) => { delete doc.strategies[0].direction; }), /direction/);
  for (const direction of ['neutral', 'up', 'Bullish', '']) assert.match(errorsOf((doc) => { doc.strategies[0].direction = direction; }), /direction/);
  for (const direction of XMI_BRAIN_DIRECTIONS) assert.equal(validate((doc) => { doc.strategies[0].direction = direction; }).ok, true);
  assert.deepEqual([...XMI_BRAIN_DIRECTIONS], ['bullish', 'bearish', 'caution']);
  assert.match(errorsOf((doc) => { doc.strategies[0].entry = { price: 135 }; }), /entry חייב להיות טקסט/);
  assert.match(errorsOf((doc) => { doc.strategies[0].match = 'some'; }), /match/);
  assert.match(errorsOf((doc) => { doc.strategies[0].t = -5; }), /t חייב/);
  assert.match(errorsOf((doc) => { doc.strategies[0].indicators = 'RSI'; }), /indicators/);
  assert.match(errorsOf((doc) => { doc.strategies.push(clone(doc.strategies[1])); }), /#3: כפולה של אסטרטגיה #2/);
});

await check('validator: overflow is an explicit error at limit + 1 and passes at the limit — nothing is truncated', () => {
  const L = XMI_BRAIN_LIMITS;
  assert.deepEqual({ ...L }, { title: 120, playbookNote: 500, conditions: 6, linkedSectors: 8, linkedSymbols: 12, source: 40, originMentor: 40, originUrl: 300, originQuote: 300, conditionText: 40 });
  const stocks = ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'AMD', 'NFLX', 'COST', 'CRM', 'ORCL'];
  const etfs = ['XLK', 'XLF', 'XLV', 'XLE', 'XLI', 'XLY', 'XLP', 'XLC', 'XLB'];
  const condition = { signal: 'fg.score', op: '<', value: 30 };
  const playbook = (doc) => doc.strategies[1];

  assert.equal(validate((doc) => { playbook(doc).title = 'ת'.repeat(L.title); }).value.strategies[1].title.length, 120);
  assert.match(errorsOf((doc) => { playbook(doc).title = 'ת'.repeat(L.title + 1); }), /title ארוך מ-120 תווים \(121\)/);

  assert.equal(validate((doc) => { playbook(doc).plain = 'א'.repeat(L.playbookNote); }).value.strategies[1].playbookNote.length, 500);
  assert.match(errorsOf((doc) => { playbook(doc).plain = 'א'.repeat(L.playbookNote + 1); }), /הערה של 501 תווים/);
  assert.match(errorsOf((doc) => { playbook(doc).plain = 'א'.repeat(300); playbook(doc).entry = 'ב'.repeat(300); }), /המגבלה של XMI היא 500/, 'fields that fit alone but not together are rejected');

  assert.equal(validate((doc) => { playbook(doc).symbols = stocks.slice(0, L.linkedSymbols); }).value.strategies[1].symbols.length, 12);
  assert.match(errorsOf((doc) => { playbook(doc).symbols = stocks; }), /symbols — 13 סימולים, המגבלה של XMI היא 12/);
  assert.equal(validate((doc) => { playbook(doc).sectors = etfs.slice(0, L.linkedSectors); }).value.strategies[1].sectors.length, 8);
  assert.match(errorsOf((doc) => { playbook(doc).sectors = etfs; }), /sectors — 9 סימולים, המגבלה של XMI היא 8/);
  assert.match(errorsOf((doc) => { playbook(doc).sectors = ['שבבים']; }), /אינו סימול תקין/, 'a sector must be an ETF symbol, as XMI stores it');

  assert.equal(validate(() => {}, { ...CONTEXT, mentor: 'מ'.repeat(L.source) }).value.mentor.length, 40);
  const longMentor = errorsOf(() => {}, { ...CONTEXT, mentor: 'מ'.repeat(L.source + 1) });
  assert.match(longMentor, /source ב-XMI \(41\)/);
  assert.match(longMentor, /origin\.mentor ב-XMI \(41\)/);

  assert.equal(validate((doc) => { playbook(doc).quote = 'צ'.repeat(L.originQuote); }).value.strategies[1].quote.length, 300);
  assert.match(errorsOf((doc) => { playbook(doc).quote = 'צ'.repeat(L.originQuote + 1); }), /quote ארוך מ-300 תווים \(301\)/);

  // The link has no `&t=` here (a strategy without `t`), so its length is the base + the video id.
  const base = 'https://www.youtube.com/watch?v='.length;
  const onlyPlaybook = { ...DOC, strategies: [PLAYBOOK] };
  assert.equal(validateMentorStrategyV1(onlyPlaybook, { ...CONTEXT, videoId: 'v'.repeat(L.originUrl - base) }).value.strategies[0].url.length, 300);
  const longLink = validateMentorStrategyV1(onlyPlaybook, { ...CONTEXT, videoId: 'v'.repeat(L.originUrl - base + 1) });
  assert.deepEqual([longLink.ok, longLink.value], [false, null]);
  assert.match(longLink.errors.join(' | '), /הקישור לסרטון ארוך מ-300 תווים \(301\)/);

  assert.equal(validate((doc) => { playbook(doc).conditions = Array.from({ length: L.conditions }, () => clone(condition)); }).value.strategies[1].conditions.length, 6);
  assert.match(errorsOf((doc) => { playbook(doc).conditions = Array.from({ length: L.conditions + 1 }, () => clone(condition)); }), /7 תנאים, המגבלה של XMI היא 6/);
});

await check('validator: a signal outside the closed XMI catalog, or a condition XMI would reject, is an error', () => {
  const withCondition = (condition) => (doc) => { doc.strategies[1].conditions = [condition]; };
  for (const signal of ['rsi', 'stg.volume', 'mkt.RSI', 'fg.Score', '', undefined, 42]) {
    assert.match(errorsOf(withCondition({ signal, op: '>', value: 1 })), /אינו בקטלוג האותות הסגור של XMI/, `signal ${String(signal)}`);
  }
  assert.equal(XMI_SIGNAL_KEYS.length, 44);
  assert.match(errorsOf(withCondition('fg.score < 30')), /התנאי חייב להיות אובייקט/);
  assert.match(errorsOf(withCondition({ signal: 'fg.score', op: '=>', value: 30 })), /אופרטור לא תקין/);
  assert.match(errorsOf(withCondition({ signal: 'fg.score', op: '<', value: '30' })), /value חייב להיות מספר/);
  assert.match(errorsOf(withCondition({ signal: 'fg.score', op: 'between', value: 10 })), /value2/);
  assert.match(errorsOf(withCondition({ signal: 'fg.score', op: '<', value: 30, value2: 40 })), /value2 מותר רק עם האופרטור between/);
  assert.match(errorsOf(withCondition({ signal: 'fg.score', op: '<', value: 30, symbol: 'SPY' })), /אינו מקבל symbol/);
  assert.match(errorsOf(withCondition({ signal: 'fg.score', op: '<', value: 30, perTicker: true })), /perTicker אסור/);
  assert.match(errorsOf(withCondition({ signal: 'fg.rating', op: '>', value: 'fear' })), /רק == או !=/);
  assert.match(errorsOf(withCondition({ signal: 'fg.rating', op: '==', value: 'panic' })), /value חייב להיות אחד מ/);
  assert.match(errorsOf(withCondition({ signal: 'mkt.rsi', op: '<', value: 30 })), /סימולי השוק של XMI/);
  assert.match(errorsOf(withCondition({ signal: 'mkt.rsi', symbol: 'NVDA', op: '<', value: 30 })), /סימולי השוק של XMI/);
  assert.match(errorsOf(withCondition({ signal: 'stg.rs', symbol: 'נאסד״ק', op: '>', value: 80 })), /אינו סימול מניה תקין/);
  assert.match(errorsOf(withCondition({ signal: 'stg.rs', symbol: 'NVDA', perTicker: true, op: '>', value: 80 })), /גם perTicker וגם symbol/);
  assert.match(errorsOf(withCondition({ signal: 'brief.sector', op: '==', value: 'bullish' })), /דורש symbol/);
  assert.match(errorsOf(withCondition({ signal: 'brief.sector', symbol: 'ס'.repeat(41), op: '==', value: 'bullish' })), /symbol ארוך מ-40 תווים \(41\)/);
  assert.match(errorsOf(withCondition({ signal: 'brief.focus', symbol: 'NVDA', op: '==', value: 'true' })), /true או false/);
  assert.match(errorsOf(withCondition({ signal: 'brief.focus', symbol: 'NVDA', op: '!=', value: true })), /רק ==/);
  // stg.rvol is a percent (150 = 1.5x): a multiplier is rejected, with the value to write instead.
  assert.match(errorsOf(withCondition({ signal: 'stg.rvol', op: '>=', value: 1.5 })), /stg\.rvol נמדד באחוזים \(150 = פי 1\.5\).*כתוב 150/);
  assert.match(errorsOf(withCondition({ signal: 'stg.rvol', op: 'between', value: 1.5, value2: 3 })), /כתוב 300/);
  for (const value of [10, 150]) assert.equal(validate(withCondition({ signal: 'stg.rvol', op: '>=', value })).ok, true, `stg.rvol ${value}`);
});

await check('validator: warnings — unknown fields and Gem filler ("לא צוין" / "לא נאמר")', () => {
  const result = validate((doc) => {
    doc.extra = 1;
    doc.strategies[1].confidence = 5;
    doc.strategies[1].target = 'לא צוין בתמלול';
    doc.strategies[1].conditions = [{ signal: 'stg.rvol', op: '>=', value: 150, note: 'x' }];
  });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.length, 4);
  assert.match(result.warnings.join(' | '), /"extra".*"confidence".*target מכיל "לא צוין".*"note"/);
  assert.equal(result.value.strategies[1].target, '');
  assert.equal(result.value.strategies[1].playbookNote.includes('לא צוין'), false);
  for (const filler of ['לא צוין', 'לא צוין בתמלול.', 'לא נאמר', 'לא נאמר בסרטון', ' לא נאמר בסרטון. ']) {
    const filled = validate((doc) => { doc.strategies[1].stop = filler; });
    assert.deepEqual([filled.ok, filled.value.strategies[1].stop, filled.warnings.length], [true, '', 1], `filler "${filler}"`);
  }
  // Real text that only starts like filler is kept.
  assert.equal(validate((doc) => { doc.strategies[1].stop = 'לא נאמר בסרטון היכן הסטופ, רק שהוא צמוד'; }).value.strategies[1].stop.length > 0, true);
  assert.deepEqual(validate((doc) => { doc.strategies[1].conditions = [{ signal: 'stg.rvol', op: '>=', value: 150 }]; }).warnings, []);
});

await check('parseMentorStrategyText: plain JSON, a ```json fence, and broken text', () => {
  const text = JSON.stringify(DOC);
  assert.deepEqual(parseMentorStrategyText(text), { ok: true, value: DOC });
  assert.deepEqual(parseMentorStrategyText(`הנה התשובה:\n\`\`\`json\n${text}\n\`\`\`\nבהצלחה`), { ok: true, value: DOC });
  assert.equal(parseMentorStrategyText('   ').ok, false);
  assert.equal(parseMentorStrategyText('{"schema": ').ok, false);
});

// ───────────────────────── adapter → xmi_trading_brain_rules_v1 ─────────────────────────
await check('adapter: a quant and a playbook strategy become the exact XMI rule shape', () => {
  const result = convert();
  assert.deepEqual([result.ok, result.errors, result.warnings], [true, [], []]);
  assert.deepEqual(result.document, {
    schema: 'xmi_trading_brain_rules_v1',
    version: 1,
    rules: [
      {
        id: QUANT_ID,
        kind: 'quant',
        title: 'פריצה בנפח גבוה מעל ממוצע 150',
        enabled: false,
        match: 'all',
        conditions: [
          { signal: 'stg.rvol', symbol: '', op: '>=', value: 150, perTicker: true },
          { signal: 'stg.stage', symbol: 'NVDA', op: '==', value: 2 },
          { signal: 'fg.score', symbol: '', op: 'between', value: 10, value2: 40 },
          { signal: 'mkt.rsi', symbol: 'SMH', op: '<', value: 70 },
          { signal: 'brief.regime', symbol: '', op: '!=', value: 'Risk-Off' },
          { signal: 'tech.breakout', symbol: '', op: '>', value: 0 },
        ],
        signalDirection: 'bullish',
        linkedSectors: ['SMH'],
        linkedSymbols: ['NVDA', 'AVGO', 'BRK.B'],
        playbookNote: QUANT_NOTE,
        source: 'Micha.Stocks',
        origin: { mentor: 'Micha.Stocks', url: 'https://www.youtube.com/watch?v=vidMICHA001&t=754s', timestamp: '2026-12-20T16:30:00.000Z', quote: QUOTE },
      },
      {
        id: PLAYBOOK_ID,
        kind: 'playbook',
        title: 'לא מגדילים פוזיציה מפסידה',
        enabled: false,
        match: 'all',
        conditions: [],
        signalDirection: 'caution',
        linkedSectors: [],
        linkedSymbols: [],
        playbookNote: 'אין הוספה לפוזיציה שנמצאת מתחת למחיר הכניסה.',
        source: 'Micha.Stocks',
        origin: { mentor: 'Micha.Stocks', url: 'https://www.youtube.com/watch?v=vidMICHA001', timestamp: '2026-12-20T16:30:00.000Z' },
      },
    ],
  });
  assert.deepEqual(XMI_BRAIN_KINDS.slice(), ['quant', 'playbook']);
});

await check('adapter: perTicker is set only for a stock-scoped signal without a fixed symbol', () => {
  const rule = convert({ ...DOC, strategies: [{ ...PLAYBOOK, conditions: [
    { signal: 'stg.rs', op: '>=', value: 80 },
    { signal: 'board.rank', op: '<=', value: 10 },
    { signal: 'brief.focus', op: '==', value: true },
    { signal: 'stg.rs', symbol: 'NVDA', op: '>=', value: 80 },
    { signal: 'sm.buys', op: '>', value: 2 },
    { signal: 'sm.buys', perTicker: true, op: '>', value: 2 },
  ] }] }).document.rules[0];
  assert.equal(rule.kind, 'quant');
  assert.deepEqual(rule.conditions.map((item) => [item.signal, item.symbol, item.perTicker === true]), [
    ['stg.rs', '', true], ['board.rank', '', true], ['brief.focus', '', true], ['stg.rs', 'NVDA', false], ['sm.buys', '', false], ['sm.buys', '', true],
  ]);
});

await check('adapter: the rule id is deterministic — sha256(videoId | normalized title | entry | stop)', () => {
  const ids = (doc, context) => convert(doc, context).document.rules.map((rule) => rule.id);
  const [quantId, playbookId] = ids();
  assert.match(quantId, /^tbr_ymd-[0-9a-f]{32}$/);
  assert.equal(quantId.length, 40);
  assert.match(quantId, XMI_RULE_ID_RE);
  assert.deepEqual([quantId, playbookId], [QUANT_ID, PLAYBOOK_ID], 'matches node:crypto on the documented seed');
  assert.deepEqual(ids(), ids(), 'same input => same ids');
  assert.equal(mentorStrategyRuleId('vidMICHA001', QUANT), QUANT_ID);

  const withQuant = (patch) => ({ ...DOC, strategies: [{ ...QUANT, ...patch }, PLAYBOOK] });
  // Wording noise in the title and spacing in entry / stop do not change the id.
  assert.equal(ids(withQuant({ title: '  פריצה, בנפח גבוה — מעל ממוצע 150! ', entry: ' סגירה  יומית מעל שיא הבסיס ', stop: 'מתחת לשפל של נר הפריצה' }))[0], QUANT_ID);
  // Fields outside the seed do not change the id either: the rule is updated in place in XMI.
  assert.equal(ids(withQuant({ plain: 'ניסוח אחר', target: 'יעד אחר', quote: '', conditions: [], symbols: [], t: 10 }))[0], QUANT_ID);
  // Each part of the seed changes the id.
  assert.notEqual(ids(withQuant({ title: 'פריצה בנפח גבוה מעל ממוצע 200' }))[0], QUANT_ID);
  assert.notEqual(ids(withQuant({ entry: 'סגירה שבועית מעל שיא הבסיס' }))[0], QUANT_ID);
  assert.notEqual(ids(withQuant({ stop: 'מתחת לממוצע 150' }))[0], QUANT_ID);
  assert.notEqual(ids(DOC, { ...CONTEXT, videoId: 'vidOTHER0002' })[0], QUANT_ID);
  // A decimal point in a price is part of the seed: 135.5 is not 1355.
  assert.notEqual(ids(withQuant({ entry: '135.5' }))[0], ids(withQuant({ entry: '1355' }))[0]);
});

await check('adapter: an invalid document is never converted', () => {
  const overflow = convert({ ...DOC, strategies: [{ ...PLAYBOOK, title: 'ת'.repeat(121) }] });
  assert.deepEqual([overflow.ok, overflow.document], [false, null]);
  assert.match(overflow.errors.join(' '), /title ארוך מ-120/);
  const badSignal = convert({ ...DOC, strategies: [{ ...PLAYBOOK, conditions: [{ signal: 'stg.volume', op: '>', value: 1 }] }] });
  assert.deepEqual([badSignal.ok, badSignal.document], [false, null]);
  assert.match(badSignal.errors.join(' '), /stg\.volume/);
  assert.equal(convert({ ...DOC, schema: 'other' }).ok, false);
});

await check('adapter: an empty strategy list converts to a document with no rules — nothing to export', () => {
  const empty = convert({ ...DOC, strategies: [] });
  assert.deepEqual([empty.ok, empty.errors, empty.warnings, empty.document.rules], [true, [], [], []]);
});

// ───────────────────────── Gem prompt + document ─────────────────────────
const blocks = (markdown, language) => [...markdown.matchAll(new RegExp('^```' + language + '\\r?\\n([\\s\\S]*?)\\r?\\n```\\s*$', 'gm'))].map((match) => match[1].replace(/\r\n/g, '\n'));
const gemDoc = readFileSync(path.resolve(here, '../docs/gems/mentor_strategy.md'), 'utf8');
const DOC_EXAMPLE = JSON.parse(blocks(gemDoc, 'json')[0]);

await check('Gem prompt: generated from the real constants — schema, limits, every signal, market symbols and the RVOL rule', () => {
  const prompt = buildMentorStrategyGemPrompt();
  assert.ok(/[א-ת]/.test(prompt) && !prompt.includes('```'));
  assert.ok(prompt.includes('"ymd_mentor_strategy_v1"'));
  for (const key of XMI_SIGNAL_KEYS) assert.ok(prompt.includes(`- ${key} — `), `the prompt does not list the signal ${key}`);
  assert.equal(prompt.split('\n').filter((line) => /^- [a-z]+\.[A-Za-z0-9_.]+ — /.test(line)).length, XMI_SIGNAL_KEYS.length, 'only catalog signals are listed');
  assert.ok(prompt.includes(XMI_MARKET_SYMBOLS.join(', ')));
  assert.match(prompt, /stg\.rvol נמדד באחוזים מממוצע הנפח של 20 יום: 150 פירושו פי 1\.5/);
  for (const text of ['עד 120 תווים', 'מוגבלת ל-500 תווים', 'עד 12 סימולי מניות', 'עד 8 סימולי ETF', 'עד 6 תנאים', 'עד 300 תווים', '"mentor" — עד 40 תווים', 'bullish', 'bearish', 'caution', 'לא צוין בתמלול']) {
    assert.ok(prompt.includes(text), `the prompt does not state: ${text}`);
  }
  for (const field of ['title', 'direction', 'timeframe', 'plain', 'entry', 'stop', 'target', 'indicators', 'macro', 'symbols', 'sectors', 'conditions', 't', 'quote']) {
    assert.ok(prompt.includes(`"${field}"`), `the prompt does not explain "${field}"`);
  }
  const forVideo = buildMentorStrategyGemPrompt({ videoId: 'vidMICHA001', mentor: 'Micha.Stocks' });
  assert.ok(forVideo.includes('"videoId": "vidMICHA001"') && forVideo.includes('"mentor": "Micha.Stocks"'));
  const skeleton = validateMentorStrategyV1(mentorStrategyPromptSkeleton());
  assert.deepEqual([skeleton.ok, skeleton.errors, skeleton.warnings], [true, [], []], 'the skeleton shown to the Gem is itself a valid document');
  // The skeleton carries placeholders only: no real ticker and no timestamp a Gem could copy.
  const skeletonText = JSON.stringify(mentorStrategyPromptSkeleton());
  for (const real of ['NVDA', 'SMH', '754', '"t"']) assert.equal(skeletonText.includes(real), false, `the skeleton still shows ${real}`);
  for (const rule of [
    'החזר "strategies": []',
    'כתוב "t" רק כשבתמלול מופיע סימון זמן [mm:ss]',
    'אסור לנחש או להעריך זמן',
    'אסור לכתוב "לא צוין בתמלול" או "לא נאמר בסרטון"',
    'ערך קטן מ-10 נדחה',
    'brief.sector: ה-"symbol" הוא שם הסקטור בעברית',
    'לא סימול ETF כמו SMH',
    'אותות tech.*, sm.* ו-board.* נמדדים מהפיד ומלוח הדירוג של XMI',
    'אינה tech.breakout',
    'אל תעתיק אף ערך מהמבנה לפלט',
  ]) assert.ok(prompt.includes(rule), `the prompt does not state: ${rule}`);
});

await check('docs/gems/mentor_strategy.md: the copy-ready prompt is the generated one, and the example converts cleanly', () => {
  assert.equal((gemDoc.match(/^```/gm) || []).length, 4, 'exactly two fenced blocks (4 fence lines)');
  const [promptInDoc] = blocks(gemDoc, 'text');
  assert.equal(promptInDoc, buildMentorStrategyGemPrompt(), 'the prompt in the document is stale — replace it with the output of: node scripts/ymd-strategy-bridge-qa.mjs --print-prompt');
  const checked = validateMentorStrategyV1(DOC_EXAMPLE);
  assert.deepEqual([checked.ok, checked.errors, checked.warnings], [true, [], []]);
  const converted = toXmiTradingBrainRulesV1(DOC_EXAMPLE);
  assert.equal(converted.ok, true);
  assert.deepEqual([...new Set(converted.document.rules.map((rule) => rule.kind))].sort(), ['playbook', 'quant'], 'the example shows both rule kinds');
  for (const name of ['ymd_mentor_strategy_v1', 'xmi_trading_brain_rules_v1', 'tbr_ymd-', 'perTicker']) assert.ok(gemDoc.includes(name), `the document does not mention ${name}`);
});

// ───────────────────────── parity with the real XMI ─────────────────────────
// The sibling repo is read only when it is present next to this one; it is never modified.
const xmiTrading = path.resolve(here, '../../x-market-intelligence/src/lib/trading');
const xmiPresent = existsSync(path.join(xmiTrading, 'tradingBrainModel.js'));
const loadXmi = async (file) => import(pathToFileURL(path.join(xmiTrading, file)).href);
const skipNote = '    (skipped: x-market-intelligence is not checked out next to this repo)';

await check('XMI parity: the copied constants, limits and signal catalog are still those of XMI (when the repo is present)', async () => {
  if (!xmiPresent) { console.log(skipNote); return; }
  const xmi = await loadXmi('tradingBrainModel.js');
  assert.equal(xmi.BRAIN_SCHEMA, XMI_BRAIN_SCHEMA);
  // Limits that XMI names as constants.
  assert.deepEqual(
    [xmi.MAX_TITLE, xmi.MAX_NOTE, xmi.MAX_CONDITIONS, xmi.MAX_LINKED_SECTORS, xmi.MAX_LINKED_SYMBOLS, xmi.MAX_ORIGIN_MENTOR, xmi.MAX_ORIGIN_URL, xmi.MAX_ORIGIN_QUOTE],
    [XMI_BRAIN_LIMITS.title, XMI_BRAIN_LIMITS.playbookNote, XMI_BRAIN_LIMITS.conditions, XMI_BRAIN_LIMITS.linkedSectors, XMI_BRAIN_LIMITS.linkedSymbols, XMI_BRAIN_LIMITS.originMentor, XMI_BRAIN_LIMITS.originUrl, XMI_BRAIN_LIMITS.originQuote],
  );
  // Limits that XMI applies inline (`source`, the free-text symbol): measured on its real behaviour.
  const clippedSource = xmi.normalizeRule({ id: 'tbr_parity-probe', kind: 'playbook', title: 'בדיקה', signalDirection: 'caution', source: 'מ'.repeat(200) }, NOW_ISO).rule.source;
  assert.equal(clippedSource.length, XMI_BRAIN_LIMITS.source);
  const clippedText = xmi.normalizeCondition({ signal: 'brief.sector', symbol: 'ס'.repeat(200), op: '==', value: 'bullish' }).condition.symbol;
  assert.equal(clippedText.length, XMI_BRAIN_LIMITS.conditionText);

  assert.deepEqual([...xmi.KINDS], [...XMI_BRAIN_KINDS]);
  assert.deepEqual([...xmi.DIRECTIONS], [...XMI_BRAIN_DIRECTIONS]);
  assert.deepEqual([...xmi.MATCHES], [...XMI_BRAIN_MATCHES]);
  assert.deepEqual([...xmi.OPS], [...XMI_BRAIN_OPS]);
  assert.deepEqual([...xmi.MARKET_SYMBOLS], [...XMI_MARKET_SYMBOLS]);
  assert.deepEqual([...xmi.SIGNAL_KEYS], [...XMI_SIGNAL_KEYS], 'the signal catalog has the same keys in the same order');
  const shape = (def) => ({ type: def.type, need: def.need || '', unit: def.unit || '', values: def.values ? [...def.values] : null });
  for (const key of XMI_SIGNAL_KEYS) assert.deepEqual(shape(XMI_SIGNALS[key]), shape(xmi.SIGNALS[key]), `signal ${key}`);
  console.log(`    (ran against the real XMI catalog: ${xmi.SIGNAL_KEYS.length} signals, ${xmi.MARKET_SYMBOLS.length} market symbols)`);
});

await check('XMI parity: symbols are normalized exactly like XMI normalizes them (when the repo is present)', async () => {
  if (!xmiPresent) { console.log(skipNote); return; }
  const { normalizeSymbol } = await loadXmi('tvEmbed.js');
  const samples = ['nvda', '$AVGO', '$$tsla', 'BRK-B', 'BRK.B', 'BF-B', '^VIX', 'GC=F', 'BTC-USD', '  spy ', 'ES_F', 'X', '1A', '123', '', ' ', 'TOOLONGSYMBOL1', 'ABCDEFGHIJKL', 'נאסד״ק', 'a b', 'NVDA,AMD', null, undefined, 42];
  for (const sample of samples) assert.equal(normalizeXmiSymbol(sample), normalizeSymbol(sample), `symbol ${JSON.stringify(sample)}`);
});

await check('XMI parity: the real XMI importer accepts every exported rule unchanged — nothing rejected, clipped or dropped (when the repo is present)', async () => {
  if (!xmiPresent) { console.log(skipNote); return; }
  const xmi = await loadXmi('tradingBrainModel.js');
  const L = XMI_BRAIN_LIMITS;
  // Every limit at its maximum at once: the largest document the validator lets through.
  const atTheLimits = {
    schema: MENTOR_STRATEGY_SCHEMA,
    strategies: [{
      title: 'ת'.repeat(L.title),
      direction: 'bearish',
      plain: 'א'.repeat(L.playbookNote),
      symbols: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'AMD', 'NFLX', 'COST', 'CRM'],
      sectors: ['XLK', 'XLF', 'XLV', 'XLE', 'XLI', 'XLY', 'XLP', 'XLC'],
      conditions: [
        { signal: 'stg.rvol', op: '>=', value: 150 },
        { signal: 'stg.vsLine', symbol: 'BRK-B', op: 'between', value: 5, value2: -5 },
        { signal: 'mkt.cd', symbol: 'vix', op: '>', value: 10 },
        { signal: 'cal.tone', symbol: 'ס'.repeat(L.conditionText), op: '==', value: 'miss' },
        { signal: 'brief.focus', symbol: 'NVDA', op: '==', value: false },
        { signal: 'fg.rating', op: '==', value: 'extreme-fear' },
      ],
      match: 'any',
      t: 3600,
      quote: 'צ'.repeat(L.originQuote),
    }],
  };
  const cases = [
    ['quant + playbook', DOC, CONTEXT],
    ['every limit at its maximum', atTheLimits, { ...CONTEXT, mentor: 'מ'.repeat(L.source) }],
    ['the example of docs/gems/mentor_strategy.md', DOC_EXAMPLE, {}],
    ['the skeleton of the Gem prompt', mentorStrategyPromptSkeleton(), {}],
  ];
  let ruleCount = 0;
  for (const [name, doc, context] of cases) {
    const exported = convert(doc, context);
    assert.equal(exported.ok, true, `${name}: ${exported.errors.join(' | ')}`);
    const text = JSON.stringify(exported.document);
    const preview = xmi.previewImport(null, text, NOW_ISO);
    assert.equal(preview.error, undefined, `${name}: XMI refused the import (${preview.error})`);
    assert.deepEqual(preview.rejected, [], `${name}: XMI rejected a rule`);
    assert.deepEqual(preview.stats, { added: exported.document.rules.length, updated: 0, unchanged: 0 });
    exported.document.rules.forEach((rule, index) => {
      const stored = preview.rules[index];
      // Every field this app exports is stored by XMI exactly as exported.
      for (const key of Object.keys(rule)) assert.deepEqual(stored[key], rule[key], `${name}: XMI changed "${key}" of rule ${rule.id}`);
      assert.equal(stored.scope, rule.kind === 'playbook' ? 'both' : xmi.deriveScope(rule));
      assert.equal(stored.pushNtfy, false);
      ruleCount += 1;
    });
    // Importing the same file again changes nothing: the deterministic ids make it idempotent.
    const first = xmi.withImported(null, text, NOW_ISO);
    assert.equal(first.changed, true);
    assert.deepEqual(xmi.previewImport(first.doc, text, LATER_ISO).stats, { added: 0, updated: 0, unchanged: exported.document.rules.length }, `${name}: a second import is not a no-op`);
  }
  console.log(`    (ran against the real XMI importer: ${ruleCount} rules in ${cases.length} documents)`);
});

// ── Gem picker modal payload + the shared video record readers ───────────────────────────────
await check('Gem modal payload: strategy prompt, "---", "תמלול הסרטון:", transcript', () => {
  const payload = buildMentorStrategyGemPayload({ videoId: 'vidMICHA001', mentor: 'Micha.Stocks', transcript: 'שורה 1\nשורה 2' });
  assert.equal(payload, `${buildMentorStrategyGemPrompt({ videoId: 'vidMICHA001', mentor: 'Micha.Stocks' })}\n\n---\nתמלול הסרטון:\nשורה 1\nשורה 2`);
  assert.ok(payload.includes('"videoId": "vidMICHA001"') && payload.includes('"mentor": "Micha.Stocks"'));
  assert.ok(buildMentorStrategyGemPayload().endsWith('\n\n---\nתמלול הסרטון:\n'), 'no input still gives a well-formed payload');
});

await check('video record readers: id from explicit fields / url / thumbnail / bare id; mentor like the dashboard cards', () => {
  assert.equal(videoIdOf({ youtubeId: 'aaaaaaaaaaa', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb' }), 'aaaaaaaaaaa');
  assert.equal(videoIdOf({ url: 'https://www.youtube.com/watch?v=aBcDeFgHiJk' }), 'aBcDeFgHiJk');
  assert.equal(videoIdOf({ url: 'https://youtu.be/aBcDeFgHiJk' }), 'aBcDeFgHiJk');
  assert.equal(videoIdOf({ url: 'https://www.youtube.com/@micha.stocks', thumbnail: 'https://img.youtube.com/vi/aBcDeFgHiJk/hqdefault.jpg' }), 'aBcDeFgHiJk');
  assert.equal(videoIdOf({ id: 'dQw4w9WgXcQ' }), 'dQw4w9WgXcQ');
  assert.equal(videoIdOf({ id: 'v_m1_1', url: 'https://www.youtube.com/@micha.stocks', thumbnail: 'https://placehold.co/x.png' }), '');
  assert.equal(videoIdOf(null), '');
  const byId = new Map([['m1', { id: 'm1', name: 'Micha.Stocks' }]]);
  assert.equal(mentorOf({ mentorId: 'm1', channelTitle: 'Other' }, byId), 'Micha.Stocks', 'the mentor record wins');
  assert.equal(mentorOf({ mentorId: 'x', channelTitle: '  Other  ' }, byId), 'Other');
  assert.equal(mentorOf({ handle: 'MichaStocks' }, byId), '@MichaStocks');
  assert.equal(mentorOf({}, byId), '');
});

// ── ymd_summary_v2: the optional strategyDetected flag ─────────────────────────────────────────
const summaryFixture = (name) => JSON.parse(readFileSync(path.join(here, 'fixtures', 'ymd-summary-v2', name), 'utf8'));

await check('summary v2 strategyDetected: optional — every existing fixture still validates and gains no field', () => {
  for (const name of ['markets_technical.json', 'macro.json', 'ai_dev.json', 'general.json']) {
    const raw = summaryFixture(name);
    assert.equal('strategyDetected' in raw, false, `${name} must stay a pre-flag summary`);
    const result = normalizeSummaryV2(raw);
    assert.equal(result.ok, true, `${name}: ${result.errors.join(' | ')}`);
    assert.equal('strategyDetected' in result.value, false);
  }
});

await check('summary v2 strategyDetected: minutes normalized (mm:ss, sorted, deduped, max 5, past-the-end dropped), note kept', () => {
  const raw = summaryFixture('markets_technical.json');
  raw.strategyDetected = { hasStrategy: true, minutes: ['20:10', '[12:34]', 754, '12:34', 'soon', '1:02:03', '00:05', '30:00', '31:00'], note: ' פריצה בנפח ' };
  const result = normalizeSummaryV2(raw);
  assert.equal(result.ok, true, result.errors.join(' | '));
  assert.deepEqual(result.value.strategyDetected, { hasStrategy: true, minutes: ['00:05', '12:34', '20:10', '30:00', '31:00'], note: 'פריצה בנפח' });
  const bounded = normalizeSummaryV2(raw, { durationSeconds: 1300 });
  assert.deepEqual(bounded.value.strategyDetected.minutes, ['00:05', '12:34', '20:10'], 'a minute past the video length is dropped');
  assert.ok(bounded.warnings.some((warning) => warning.includes('חרגו מאורך הסרטון')));
});

await check('summary v2 strategyDetected: false / filler / malformed never error', () => {
  const base = summaryFixture('markets_technical.json');
  const run = (strategyDetected) => normalizeSummaryV2({ ...base, strategyDetected });
  assert.deepEqual(run({ hasStrategy: false, minutes: ['12:34'], note: 'x' }).value.strategyDetected, { hasStrategy: false });
  assert.deepEqual(run({ hasStrategy: true, note: 'לא צוין בתמלול' }).value.strategyDetected, { hasStrategy: true });
  for (const bad of ['yes', 5, [], { hasStrategy: 'true' }, { minutes: ['12:34'] }, null]) {
    const result = run(bad);
    assert.equal(result.ok, true, `${JSON.stringify(bad)} must not block the summary`);
    assert.equal('strategyDetected' in result.value, false, `${JSON.stringify(bad)} is ignored`);
  }
});

await check('summary v2 prompt: asks for the optional strategyDetected flag, with and without time markers', () => {
  const withMarkers = buildSummaryV2Prompt({ videoId: 'mkt00000001', domain: 'markets_technical', segments: [{ startSeconds: 750, text: 'רק סגירה יומית' }] });
  assert.ok(withMarkers.prompt.includes('"strategyDetected"') && withMarkers.prompt.includes('"hasStrategy"') && withMarkers.prompt.includes('"minutes"'));
  assert.ok(withMarkers.prompt.includes('השמט את strategyDetected לגמרי') && withMarkers.prompt.includes('מסימוני ה-[mm:ss]'));
  const plain = buildSummaryV2Prompt({ videoId: 'gen00000001', domain: 'general', transcriptText: 'תמלול בלי זמנים' });
  assert.ok(plain.prompt.includes('אל תכלול minutes') && plain.prompt.includes('"strategyDetected"'));
});

console.log(`\nymd-strategy-bridge-qa: ${pass} checks passed`);

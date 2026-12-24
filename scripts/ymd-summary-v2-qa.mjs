// QA: ymd_summary_v2 — validation + normalization on 4 domain fixtures, placeholder filter,
// evidence gate, domain classifier (20 titles), free prompt builder, legacy scan adapter.
// Run: node --import ./scripts/register-src-aliases.mjs scripts/ymd-summary-v2-qa.mjs
// (the "ymd-" prefix is deliberate: .gitignore ignores every file named "summary-*")
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  isPlaceholderText, isSummaryV2, looksLikeSummaryV2, normalizeSummaryV2, parseTimeToSeconds,
  SUMMARY_DOMAINS, SUMMARY_DOMAIN_LABELS, SUMMARY_VERDICT_LABELS, verifyTimedEvidence,
} from '../src/lib/summaryV2/schema.js';
import { DOMAIN_TEMPLATES, getRenderableSections } from '../src/lib/summaryV2/templates.js';
import { buildSummaryV2Prompt, buildTimestampedTranscript, SUMMARY_V2_SKILL_PREFIX, withSummaryV2SkillPrefix } from '../src/lib/summaryV2/prompt.js';
import { resolveSummaryDomain } from '../src/lib/summaryV2/domain.js';
import { buildLegacyScan } from '../src/lib/summaryV2/legacyScan.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = (name) => path.join(here, 'fixtures', 'ymd-summary-v2', name);
const load = (name) => JSON.parse(readFileSync(fixturePath(name), 'utf8'));

let pass = 0;
const check = (name, fn) => {
  fn();
  pass += 1;
  console.log(`ok  ${name}`);
};

const PLACEHOLDER_IN_OUTPUT = /לא צוין|לא זמין|N\/A|"—"/;
const assertNoPlaceholders = (value) => assert.equal(PLACEHOLDER_IN_OUTPUT.test(JSON.stringify(value)), false, 'placeholder text leaked into the normalized summary');

// ---- placeholder filter ----
check('placeholder filter: fillers are recognized', () => {
  for (const text of ['לא צוין בתמלול', 'לא צוין בתמלול.', '"לא צוין בתמלול"', 'המידע לא צוין בתמלול', 'לא זמין', 'N/A', 'n/a', 'None', 'null', '—', '...', '', '   ', null, undefined, 'Not mentioned in the transcript']) {
    assert.equal(isPlaceholderText(text), true, `expected placeholder: ${JSON.stringify(text)}`);
  }
});

check('placeholder filter: real content is kept', () => {
  for (const text of ['לא ידוע מתי הפד יוריד את הריבית, ולכן כדאי להמתין', 'NVDA', '0', 'אין סיבה למכור לפני הדוחות', 'הדובר מציין שהנתון לא צוין בתמלול הרשמי של הפד אלא במסיבת העיתונאים בלבד']) {
    assert.equal(isPlaceholderText(text), false, `expected real content: ${text}`);
  }
});

// ---- time parsing + evidence gate ----
check('time parsing: seconds, "mm:ss", "h:mm:ss", "[mm:ss]", "754s"', () => {
  assert.equal(parseTimeToSeconds(754), 754);
  assert.equal(parseTimeToSeconds('12:34'), 754);
  assert.equal(parseTimeToSeconds('[12:34]'), 754);
  assert.equal(parseTimeToSeconds('1:02:34'), 3754);
  assert.equal(parseTimeToSeconds('754s'), 754);
  assert.equal(parseTimeToSeconds('12:75'), null);
  assert.equal(parseTimeToSeconds(-5), null);
  assert.equal(parseTimeToSeconds('soon'), null);
});

const segments = [
  { startSeconds: 0, text: 'שלום לכולם היום נדבר על השוק' },
  { startSeconds: 750, text: 'רק סגירה יומית מעל 135 מאשרת את הפריצה' },
  { startSeconds: 798, text: 'הסטופ שלי יושב ב-128 ולא זז' },
];

check('evidence gate: a time is verified only when its quote appears near it in real segments', () => {
  assert.equal(verifyTimedEvidence({ t: 754, quote: 'רק סגירה יומית מעל 135 מאשרת את הפריצה' }, segments), true);
  assert.equal(verifyTimedEvidence({ t: 754, quote: 'סגירה יומית מעל 135 מאשרת' }, segments), true);
  assert.equal(verifyTimedEvidence({ t: 300, quote: 'רק סגירה יומית מעל 135 מאשרת את הפריצה' }, segments), false, 'right quote, wrong time');
  assert.equal(verifyTimedEvidence({ t: 754, quote: 'משפט שלא נאמר בסרטון בכלל' }, segments), false);
  assert.equal(verifyTimedEvidence({ t: 754, quote: '' }, segments), false, 'no quote, no verification');
  assert.equal(verifyTimedEvidence({ t: 754, quote: 'רק סגירה יומית מעל 135 מאשרת את הפריצה' }, []), false, 'no segments, no verification');
});

// ---- fixture 1: markets_technical ----
check('fixture markets_technical: normalizes, caps top3 at 3, filters placeholders, gates times', () => {
  const result = normalizeSummaryV2(load('markets_technical.json'), { videoId: 'mkt00000001', segments, durationSeconds: 3600 });
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  const { value } = result;
  assert.equal(isSummaryV2(value), true);
  assertNoPlaceholders(value);
  assert.equal(value.scan.top3.length, 3);
  assert.ok(result.warnings.some((w) => w.includes('4 פעולות')));
  assert.deepEqual(value.scan.top3[0], { text: 'הגדר התראת מחיר ב-NVDA על 135', quote: 'רק סגירה יומית מעל 135 מאשרת את הפריצה', t: 754, tVerified: true });
  assert.equal(value.scan.top3[1].tVerified, true);
  assert.equal('t' in value.scan.top3[2], false, 'a time past the end of the video is dropped');
  assert.ok(result.warnings.some((w) => w.includes('חרגו מאורך הסרטון')));
  assert.equal(value.scan.verdict, 'act');
  assert.equal(value.scan.confidence, 4);
  assert.equal(value.scan.timeSensitivity.validUntilUtc, '2026-12-05T21:00:00.000Z');
  assert.equal(value.domainBlock.tickers.length, 1, 'a row made only of placeholders is dropped');
  assert.equal(value.domainBlock.tickers[0].tVerified, false, 'a time without a quote stays unverified');
  assert.equal('condition' in value.domainBlock.levels[1], false);
  assert.equal(value.domainBlock.levels[0].price, 135, 'numeric prices stay numbers');
  assert.equal('bearCase' in value.domainBlock, false);
  assert.equal('riskNotes' in value.domainBlock, false);
  assert.equal(value.chapters.length, 1);
  assert.equal(value.ruleCandidates.length, 1);
  assert.equal(value.ruleCandidates[0].tVerified, true);
  assert.deepEqual(value.notCovered, ['מה קורה אם הדוחות מאכזבים']);
});

// ---- fixture 2: macro ----
check('fixture macro: normalizes and keeps the macro block', () => {
  const result = normalizeSummaryV2(load('macro.json'), { videoId: 'mac00000001' });
  assert.equal(result.ok, true);
  assertNoPlaceholders(result.value);
  assert.equal(result.value.scan.verdict, 'watch');
  assert.equal(result.value.scan.top3.length, 2);
  assert.equal(result.value.scan.top3[0].tVerified, false, 'without transcript segments nothing is verified');
  assert.deepEqual(result.value.domainBlock.indicators[1], { metric: 'אבטלה' });
  assert.equal(result.value.domainBlock.calendar[0].eventUtc, '2026-12-10T19:00:00Z');
  assert.equal('notCovered' in result.value, false);
});

// ---- fixture 3: ai_dev ----
check('fixture ai_dev: code is preserved verbatim, placeholders inside rows are dropped', () => {
  const raw = load('ai_dev.json');
  const result = normalizeSummaryV2(raw, { videoId: 'aid00000001' });
  assert.equal(result.ok, true);
  assertNoPlaceholders(result.value);
  const block = result.value.domainBlock;
  assert.equal(block.codeSnippets[0].code, raw.domainBlock.codeSnippets[0].code);
  assert.deepEqual(block.stack[1], { tool: 'MCP', role: 'פרוטוקול החיבור לכלים' });
  assert.equal('command' in block.steps[1], false);
  assert.deepEqual(block.applyToMyApps[0], { idea: 'חיבור מאגר הידע לסוכן' });
  assert.equal(block.freshness.maybeOutdated, true);
  assert.equal(result.value.scan.top3.length, 3);
});

check('multi-line code keeps its line breaks', () => {
  const raw = load('ai_dev.json');
  raw.domainBlock.codeSnippets[0].code = 'function a() {\n  return 1;\n}\n';
  const result = normalizeSummaryV2(raw, { videoId: 'aid00000001' });
  assert.equal(result.value.domainBlock.codeSnippets[0].code, 'function a() {\n  return 1;\n}');
});

// ---- fixture 4: general ----
check('fixture general: bad confidence / placeholder verdictReason / placeholder action are dropped', () => {
  const result = normalizeSummaryV2(load('general.json'), { videoId: 'gen00000001' });
  assert.equal(result.ok, true);
  assertNoPlaceholders(result.value);
  const { scan, domainBlock, quotes } = result.value;
  assert.equal('confidence' in scan, false);
  assert.equal('verdictReason' in scan, false);
  assert.equal('whoFor' in scan, false);
  assert.equal(scan.top3.length, 2);
  assert.equal(scan.top3[1].text, 'כתוב את ההרגל כפעולה של שתי דקות');
  assert.deepEqual(domainBlock.frameworks[0].components, ['רמז', 'פעולה', 'תגמול']);
  assert.deepEqual(quotes, [{ text: 'מה שקל לעשות — נעשה' }]);
});

// ---- validation errors ----
check('validation: wrong schema, missing bottom line, unknown domain and wrong video are rejected', () => {
  const base = load('general.json');
  assert.equal(normalizeSummaryV2({ ...base, schema: 'other' }).ok, false);
  assert.equal(normalizeSummaryV2({ ...base, scan: { ...base.scan, bottomLine: 'לא צוין בתמלול' } }).ok, false);
  assert.equal(normalizeSummaryV2({ ...base, domain: 'sports' }).ok, false);
  const withFallback = normalizeSummaryV2({ ...base, domain: 'sports' }, { fallbackDomain: 'general' });
  assert.equal(withFallback.ok, true);
  assert.equal(withFallback.value.domain, 'general');
  const otherVideo = normalizeSummaryV2(base, { videoId: 'zzz99999999' });
  assert.equal(otherVideo.ok, false);
  assert.equal(otherVideo.value, null, 'a summary of another video is never saved');
  assert.equal(normalizeSummaryV2({ ...base, videoId: 'abc123XYZ00' }, { videoId: 'gen00000001' }).ok, true, 'the example id from the prompt is tolerated');
  assert.equal(normalizeSummaryV2('not json at all').ok, false);
  assert.equal(normalizeSummaryV2('').ok, false);
});

check('pasted model output wrapped in ```json fences and prose still parses', () => {
  const text = `הנה הסיכום:\n\`\`\`json\n${JSON.stringify(load('macro.json'))}\n\`\`\`\nבהצלחה`;
  assert.equal(looksLikeSummaryV2(text), true);
  assert.equal(normalizeSummaryV2(text, { videoId: 'mac00000001' }).ok, true);
  assert.equal(looksLikeSummaryV2('{"contentType":"technical"}'), false);
});

// ---- templates ----
check('4 domain templates: Hebrew label, skeleton, rules and sections for each', () => {
  assert.deepEqual([...SUMMARY_DOMAINS], ['markets_technical', 'macro', 'ai_dev', 'general']);
  assert.deepEqual(SUMMARY_DOMAINS.map((d) => SUMMARY_DOMAIN_LABELS[d]), ['שוק הון וגרפים', 'מאקרו', 'AI ופיתוח', 'למידה כללית']);
  assert.deepEqual(Object.values(SUMMARY_VERDICT_LABELS), ['לפעול', 'לעקוב', 'ללמוד', 'לדלג']);
  for (const domain of SUMMARY_DOMAINS) {
    const template = DOMAIN_TEMPLATES[domain];
    assert.ok(template.rules.length > 0 && template.sections.length > 0, domain);
    // Every field the model is asked for has a section that renders it (nothing requested is thrown away).
    const rendered = new Set(template.sections.flatMap((s) => (s.type === 'pair' ? [s.left.key, s.right.key] : [s.key])));
    for (const key of Object.keys(template.skeleton)) {
      if (key === 'validUntilUtc') continue; // rendered as the validity badge on the scan card
      assert.ok(rendered.has(key), `${domain}.${key} is requested from the model but has no section`);
    }
  }
});

check('empty sections are never rendered', () => {
  const { value } = normalizeSummaryV2(load('markets_technical.json'), { videoId: 'mkt00000001' });
  const keys = getRenderableSections('markets_technical', value.domainBlock).map((s) => s.key || 'pair');
  assert.deepEqual(keys, ['regime', 'tickers', 'levels', 'setups', 'indicators', 'pair']);
  assert.deepEqual(getRenderableSections('macro', {}), []);
  assert.deepEqual(getRenderableSections('macro', undefined), []);
});

// ---- domain classifier ----
check('domain classifier: 20 sample titles, at least 90% correct', () => {
  const titles = load('domain-titles.json');
  assert.equal(titles.length, 20);
  const misses = titles.filter(({ title, domain }) => resolveSummaryDomain({ title }).domain !== domain);
  for (const miss of misses) console.log(`    miss: "${miss.title}" -> ${resolveSummaryDomain({ title: miss.title }).domain} (expected ${miss.domain})`);
  const accuracy = (titles.length - misses.length) / titles.length;
  console.log(`    accuracy ${(accuracy * 100).toFixed(0)}% (${titles.length - misses.length}/${titles.length})`);
  assert.ok(accuracy >= 0.9, `accuracy ${accuracy} is below 0.9`);
});

check('domain classifier: manual override wins; a saved summary keeps its domain; no signal -> general', () => {
  const video = { title: 'ניתוח טכני: רמת תמיכה ב-NVDA' };
  assert.equal(resolveSummaryDomain(video, { override: 'macro' }).source, 'override');
  assert.equal(resolveSummaryDomain({ ...video, summaryDomainOverride: 'ai_dev' }).domain, 'ai_dev');
  assert.equal(resolveSummaryDomain({ ...video, summaryV2: { domain: 'macro' } }).domain, 'macro');
  assert.deepEqual(resolveSummaryDomain({ title: 'שלום' }).source, 'default');
  assert.equal(resolveSummaryDomain({ title: 'שלום' }).domain, 'general');
  assert.equal(resolveSummaryDomain(video, { override: 'not-a-domain' }).domain, 'markets_technical');
});

// ---- prompt ----
check('prompt: transcript gets a [mm:ss] marker about every 30 seconds', () => {
  const timed = buildTimestampedTranscript([
    { startSeconds: 0, text: 'א' }, { startSeconds: 10, text: 'ב' }, { startSeconds: 31, text: 'ג' },
    { startSeconds: 62, text: 'ד' }, { startSeconds: 3725, text: 'ה' },
  ]);
  assert.equal(timed.text, '[00:00] א ב\n[00:31] ג\n[01:02] ד\n[1:02:05] ה');
  assert.equal(buildTimestampedTranscript([]).hasMarkers, false);
});

check('prompt: carries the domain template, the exact videoId and the no-placeholder rule', () => {
  for (const domain of SUMMARY_DOMAINS) {
    const { prompt, hasTimestamps } = buildSummaryV2Prompt({ video: { title: 'כותרת' }, videoId: 'mkt00000001', domain, segments });
    assert.equal(hasTimestamps, true);
    assert.ok(prompt.includes('"schema": "ymd_summary_v2"'));
    assert.ok(prompt.includes(`"domain": "${domain}"`));
    assert.ok(prompt.includes('videoId חייב להיות בדיוק "mkt00000001"'));
    assert.ok(prompt.includes('השמט אותו לגמרי'));
    assert.ok(prompt.includes('[12:30] רק סגירה יומית מעל 135'));
    for (const rule of DOMAIN_TEMPLATES[domain].rules) assert.ok(prompt.includes(rule), `${domain} rule missing`);
    for (const key of Object.keys(DOMAIN_TEMPLATES[domain].skeleton)) assert.ok(prompt.includes(`"${key}"`), `${domain}.${key} missing from the prompt`);
  }
});

check('prompt: without timed segments the model is told not to invent times', () => {
  const { prompt, hasTimestamps } = buildSummaryV2Prompt({ videoId: 'gen00000001', domain: 'general', transcriptText: 'טקסט תמלול בלי זמנים' });
  assert.equal(hasTimestamps, false);
  assert.ok(prompt.includes('אל תכלול את השדה t'));
  assert.ok(prompt.includes('טקסט תמלול בלי זמנים'));
});

check('prompt: skill prefix goes on top once, never twice', () => {
  const once = withSummaryV2SkillPrefix('גוף');
  assert.equal(once, `${SUMMARY_V2_SKILL_PREFIX}\n\nגוף`);
  assert.equal(withSummaryV2SkillPrefix(once), once);
});

// ---- legacy summaries ----
check('legacy scan: uses stored fields only, never a placeholder, never a guessed verdict', () => {
  const scan = buildLegacyScan({
    mainLesson: 'לא צוין בתמלול',
    shortSummary: 'המניה פרצה התנגדות. יש עוד פרטים בהמשך.',
    actionItems: [],
    keyPoints: ['לא צוין בתמלול', { text: 'לחכות לסגירה יומית', timestampSeconds: 120 }, 'לבדוק נפח', 'רביעי', 'חמישי'],
  });
  assert.equal(scan.bottomLine, 'המניה פרצה התנגדות.');
  assert.equal(scan.top3.length, 3);
  assert.deepEqual(scan.top3[0], { text: 'לחכות לסגירה יומית', t: 120, tVerified: true });
  assert.equal('t' in scan.top3[1], false);
  assert.equal('verdict' in scan, false);
  assert.equal(buildLegacyScan({ mainLesson: 'לא צוין בתמלול', strategyOrMethod: 'לא צוין בתמלול' }), null);
  assert.equal(buildLegacyScan(null), null);
});

// ---- iron rule ----
check('iron rule: the summary libraries make no network call at all', () => {
  for (const file of ['schema.js', 'templates.js', 'prompt.js', 'domain.js', 'legacyScan.js']) {
    const source = readFileSync(path.join(here, '..', 'src', 'lib', 'summaryV2', file), 'utf8');
    assert.equal(/\bfetch\s*\(|XMLHttpRequest|\/api\//.test(source), false, `${file} must stay local`);
  }
});

console.log(`\nsummary-v2-qa: ${pass} checks passed`);

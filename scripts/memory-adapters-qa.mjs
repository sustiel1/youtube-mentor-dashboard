// QA: pure mapping for the /workspace-memory screen (src/lib/memory/hubAdapters.js) and the route helper.
// Run: node scripts/memory-adapters-qa.mjs
import assert from 'node:assert/strict';
import {
  AREA_OPTIONS, TYPE_OPTIONS, SOURCE_OPTIONS, STATUS_OPTIONS, DEFAULT_FILTERS,
  areaLabel, typeLabel, layerLabel, tagLabel,
  filtersFromQueryString, filtersToQueryString, buildSearchParams, sameFilters,
  formatDateDMY, rowDate, formatTimestamp, resultLink, sourceBadge, resultCountLabel,
} from '../src/lib/memory/hubAdapters.js';
import { isMemoryWorkspacePath, getMemoryWorkspaceUrl } from '../src/lib/memoryWorkspaceRoute.js';

let pass = 0;
const check = (name, fn) => { fn(); pass += 1; console.log(`ok  ${name}`); };

// ---- labels ----
check('type labels', () => {
  assert.deepEqual(
    ['insight', 'technical', 'catalyst', 'sentiment', 'fundamental', 'rule', 'lesson', 'checklist', null].map(typeLabel),
    ['תובנה', 'טכני', 'קטליזטור', 'סנטימנט', 'פונדמנטלי', 'כלל', 'לקח', "צ'קליסט", 'לא מסווג'],
  );
  assert.equal(typeLabel('unknown-type'), 'לא מסווג');
});
check('area labels', () => {
  assert.deepEqual(['stock', 'macro', 'sector', 'learning', null].map(areaLabel), ['מניות', 'מאקרו', 'סקטורים', 'ספריית לימוד', 'לא מסווג']);
});
check('layer and tag labels', () => {
  assert.equal(['news', 'technical'].map(layerLabel).join(' · '), 'חדשות · טכני');
  assert.equal(tagLabel('technical'), 'טכני');
  assert.equal(tagLabel('watchlist'), 'watchlist');
});
check('filter options', () => {
  assert.deepEqual(AREA_OPTIONS.map((o) => o.label), ['הכול', 'מניות', 'מאקרו', 'סקטורים', 'ספריית לימוד', 'לא מסווג']);
  assert.deepEqual(TYPE_OPTIONS.map((o) => o.label), ['הכול', 'תובנה', 'טכני', 'קטליזטור', 'סנטימנט', 'פונדמנטלי', 'כלל', 'לקח', "צ'קליסט", 'לא מסווג']);
  assert.deepEqual(SOURCE_OPTIONS.map((o) => o.label), ['הכול', 'X', 'YouTube']);
  assert.deepEqual(STATUS_OPTIONS.map((o) => o.label), ['פעיל', 'בארכיון', 'הכול']);
});

// ---- timestamps ----
check('mm:ss / h:mm:ss formatting', () => {
  assert.equal(formatTimestamp(0), '00:00');
  assert.equal(formatTimestamp(754), '12:34');
  assert.equal(formatTimestamp(3599), '59:59');
  assert.equal(formatTimestamp(3600), '1:00:00');
  assert.equal(formatTimestamp(3725), '1:02:05');
  assert.equal(formatTimestamp(null), null);
  assert.equal(formatTimestamp(-1), null);
  assert.equal(formatTimestamp(1.5), null);
});
check('links', () => {
  const yt = resultLink({ sourceKind: 'youtube', originUrl: 'https://www.youtube.com/watch?v=VIDEOID0001&t=754s', originTimestampS: 754 });
  assert.deepEqual(yt, { href: 'https://www.youtube.com/watch?v=VIDEOID0001&t=754s', label: 'פתח בסרטון 12:34', timestamp: '12:34' });
  assert.equal(resultLink({ sourceKind: 'youtube', originUrl: 'https://www.youtube.com/watch?v=VIDEOID0001', originTimestampS: null }).label, 'פתח סרטון');
  assert.equal(resultLink({ sourceKind: 'x', originUrl: 'https://x.com/a/status/1' }).label, 'פתח פוסט');
  assert.equal(resultLink({ sourceKind: 'x', originUrl: 'javascript:alert(1)' }), null);
  assert.equal(resultLink({ sourceKind: 'x', originUrl: null }), null);
  assert.equal(sourceBadge('x'), 'X');
  assert.equal(sourceBadge('youtube'), 'YouTube');
});

// ---- dates ----
check('dates dd.mm.yyyy (Israel time) and sent fallback', () => {
  assert.equal(formatDateDMY('2026-09-20T12:00:00.000Z'), '20.09.2026');
  assert.equal(formatDateDMY('2026-09-20T22:30:00.000Z'), '21.09.2026'); // after midnight in Israel
  assert.equal(formatDateDMY('garbage'), null);
  assert.deepEqual(rowDate({ publishedAtUtc: '2026-09-20T12:00:00.000Z', state: { sentAtUtc: '2026-09-27T08:00:00.000Z' } }), { text: '20.09.2026', sent: false });
  assert.deepEqual(rowDate({ publishedAtUtc: null, state: { sentAtUtc: '2026-09-27T08:00:00.000Z' } }), { text: '27.09.2026', sent: true });
  assert.equal(rowDate({ publishedAtUtc: null, state: {} }), null);
});

// ---- count label ----
check('result count singular/plural', () => {
  assert.equal(resultCountLabel(1), 'תוצאה אחת');
  assert.equal(resultCountLabel(0), '0 תוצאות');
  assert.equal(resultCountLabel(27), '27 תוצאות');
});

// ---- query string ----
check('default status = all (empty query string)', () => {
  assert.equal(DEFAULT_FILTERS.status, 'all');
  assert.equal(filtersFromQueryString('').status, 'all');
  assert.equal(filtersToQueryString(DEFAULT_FILTERS), '');
  assert.equal(buildSearchParams(DEFAULT_FILTERS).toString(), 'status=all');
});
check('query-string round trip', () => {
  const f = { ticker: 'NVDA', q: 'מזנקת אחרי דוחות', area: 'stock', type: 'technical', source: 'youtube', from: '2026-09-01', to: '2026-09-27', status: 'archived' };
  const qs = filtersToQueryString(f);
  assert.deepEqual(filtersFromQueryString(qs), f);
  assert.deepEqual(filtersFromQueryString(`?${qs}`), f);
  assert.ok(sameFilters(filtersFromQueryString(qs), f));
  const hub = buildSearchParams(f, 'CURSOR1');
  assert.equal(hub.get('ticker'), 'NVDA');
  assert.equal(hub.get('q'), 'מזנקת אחרי דוחות');
  assert.equal(hub.get('status'), 'archived');
  assert.equal(hub.get('cursor'), 'CURSOR1');
});
check('invalid query values fall back to defaults', () => {
  const f = filtersFromQueryString('?area=planet&type=x&source=tv&from=27-09-2026&status=deleted&junk=1&ticker=AMD');
  assert.deepEqual(f, { ...DEFAULT_FILTERS, ticker: 'AMD' });
});

// ---- route ----
check('route helper', () => {
  assert.equal(isMemoryWorkspacePath('/workspace-memory'), true);
  assert.equal(isMemoryWorkspacePath('/workspace-memory/'), true);
  assert.equal(isMemoryWorkspacePath('/workspace-library'), false);
  assert.equal(getMemoryWorkspaceUrl(''), '/workspace-memory');
  assert.equal(getMemoryWorkspaceUrl('?ticker=NVDA'), '/workspace-memory?ticker=NVDA');
});

console.log(`\nmemory-adapters-qa: ${pass} passed`);

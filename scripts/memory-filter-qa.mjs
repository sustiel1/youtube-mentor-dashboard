// QA: display-only filtering of rows already sent to the Ticker Memory Hub (plan §3.7, §6.1, §6.4),
// the YMD member builder, and the named parity check `ymd-brief-memory-count-parity`.
// Run: node scripts/memory-filter-qa.mjs
import assert from 'node:assert/strict';

// Resolve the app's '@/...' imports (same loader the other src QA scripts use).
await import('./register-src-aliases.mjs');

const { buildSentMap, addMembersToSentMap, isSentExact, idKnown, filterSentRows } = await import('../src/lib/memory/filterSent.js');
const { buildYmdStockMember, buildYmdStockMemberDraft, mapSentiment, STOCKS_MENTIONED_SECTION_KEY, MACRO_GEM_STOCKS_SECTION_KEY } = await import('../src/lib/memory/ymdItemBuilder.js');
const { fnv1a64hex, normalizeHe, memberHash } = await import('../src/lib/memory/ids.js');
const { summarizeSendResult, failedSendMessage } = await import('../src/lib/memory/memoryHubClient.js');
const { extractUnifiedStocks } = await import('../src/lib/morningBriefDisplay.js');
const { formatMorningBriefStockText } = await import('../src/lib/morningBriefBulkSections.js');

let pass = 0;
const check = async (name, fn) => {
  await fn();
  pass += 1;
  console.log(`ok  ${name}`);
};

const VIDEO = { videoId: 'VIDEOID0001', channelName: '  Example Channel ', publishedAt: '2026-09-20T12:00:00Z' };

// Mirrors StocksMentionedSection's stockMemoryInput (MorningBriefPanels.jsx).
const stockInput = (stock) => ({
  ...VIDEO,
  sectionKey: STOCKS_MENTIONED_SECTION_KEY,
  ticker: stock.ticker,
  text: formatMorningBriefStockText(stock),
  sentiment: stock.sentiment,
  stockCategory: stock.category,
  timestampItems: stock.rowTimestampSourceItems,
});

// ---------------- builder ----------------
await check('builder: ticker id, memberKey, originRecordKey, source', async () => {
  const m = await buildYmdStockMember({ ...VIDEO, sectionKey: STOCKS_MENTIONED_SECTION_KEY, ticker: 'nvda', text: 'NVDA · אנבידיה · חיובי', sentiment: 'חיובי', stockCategory: 'watchlist', timestampItems: [] });
  assert.equal(m.id, 'yt:VIDEOID0001:NVDA:mention');
  assert.equal(m.memberKey, `stocks-mentioned:${fnv1a64hex(normalizeHe('NVDA · אנבידיה · חיובי'))}`);
  assert.equal(m.originRecordKey, 'VIDEOID0001');
  assert.deepEqual(m.source, { id: 'yt:name:example channel', displayName: 'Example Channel' });
  assert.deepEqual(m.tickers, ['NVDA']);
  assert.deepEqual(m.topics, []);
  assert.deepEqual(m.mappingInputs, { ticker: 'NVDA', sectionKey: 'stocks-mentioned', sentiment: 'positive' });
  assert.deepEqual(m.sourceFields, { itemType: 'mention', stockCategory: 'watchlist' });
  assert.equal(m.sourceKind, 'youtube');
  assert.equal(m.publishedAtUtc, '2026-09-20T12:00:00.000Z');
  assert.equal(m.memberHash, await memberHash(m));
});

await check('builder: no timestamp => no &t= and originTimestampS null (never 0)', () => {
  const d = buildYmdStockMemberDraft({ ...VIDEO, sectionKey: 'stocks-mentioned', ticker: 'AMD', text: 'AMD', timestampItems: [{ text: 'x' }] });
  assert.equal(d.originUrl, 'https://www.youtube.com/watch?v=VIDEOID0001');
  assert.equal(d.originTimestampS, null);
});

await check('builder: one agreed timestamp => &t=<s>s', () => {
  const d = buildYmdStockMemberDraft({ ...VIDEO, sectionKey: 'stocks-mentioned', ticker: 'AMD', text: 'AMD', timestampItems: [{ exactStartSeconds: 754.6 }, { timestampSeconds: 754 }] });
  assert.equal(d.originUrl, 'https://www.youtube.com/watch?v=VIDEOID0001&t=754s');
  assert.equal(d.originTimestampS, 754);
});

await check('builder: conflicting timestamps => null (no guess)', () => {
  const d = buildYmdStockMemberDraft({ ...VIDEO, sectionKey: 'stocks-mentioned', ticker: 'AMD', text: 'AMD', timestampItems: [{ exactStartSeconds: 10 }, { exactStartSeconds: 20 }] });
  assert.equal(d.originTimestampS, null);
  assert.ok(!d.originUrl.includes('&t='));
});

await check('builder: timestamp 0 is kept as 0 only when the data says 0', () => {
  const d = buildYmdStockMemberDraft({ ...VIDEO, sectionKey: 'stocks-mentioned', ticker: 'AMD', text: 'AMD', timestampItems: [{ exactStartSeconds: 0 }] });
  assert.equal(d.originTimestampS, 0);
});

await check('builder: invalid publishedAt => null; unknown channel => source null', () => {
  const d = buildYmdStockMemberDraft({ videoId: 'VIDEOID0001', channelName: '', publishedAt: 'not a date', sectionKey: 'stocks-mentioned', ticker: 'AMD', text: 'AMD' });
  assert.equal(d.publishedAtUtc, null);
  assert.equal(d.source, null);
  assert.equal(d.sourceFields.stockCategory, null);
  assert.equal(d.mappingInputs.sentiment, null);
});

await check('builder: sentiment exact-match only', () => {
  assert.equal(mapSentiment('שלילי'), 'negative');
  assert.equal(mapSentiment('Bullish'), 'positive');
  assert.equal(mapSentiment('ניטרלי'), 'neutral');
  assert.equal(mapSentiment('חיובי מאוד'), null);
  assert.equal(mapSentiment(''), null);
});

await check('builder: macro section key; stop-list ticker falls back to section id', () => {
  const macro = buildYmdStockMemberDraft({ ...VIDEO, sectionKey: MACRO_GEM_STOCKS_SECTION_KEY, ticker: 'AVGO', text: 'AVGO · Broadcom' });
  assert.equal(macro.id, 'yt:VIDEOID0001:AVGO:mention');
  assert.ok(macro.memberKey.startsWith('macro-gem-stocks:'));
  const cpi = buildYmdStockMemberDraft({ ...VIDEO, sectionKey: 'stocks-mentioned', ticker: 'CPI', text: 'CPI היום' });
  assert.equal(cpi.id, `yt:VIDEOID0001:stocks-mentioned:${fnv1a64hex(normalizeHe('CPI היום'))}`);
});

await check('builder: no video id or empty text => null (row cannot be sent, never hidden)', () => {
  assert.equal(buildYmdStockMemberDraft({ videoId: 'short', sectionKey: 'stocks-mentioned', ticker: 'AMD', text: 'AMD' }), null);
  assert.equal(buildYmdStockMemberDraft({ ...VIDEO, sectionKey: 'stocks-mentioned', ticker: 'AMD', text: '   ' }), null);
});

// ---------------- filterSent ----------------
const A = { id: 'yt:VIDEOID0001:NVDA:mention', memberKey: 'stocks-mentioned:aaaa', memberHash: 'h1' };
const B = { id: 'yt:VIDEOID0001:AMD:mention', memberKey: 'stocks-mentioned:bbbb', memberHash: 'h2' };

await check('filter: exact match hides; hash change stays visible as update', () => {
  const sent = buildSentMap([{ id: A.id, contentHash: 'x', members: [{ memberKey: A.memberKey, memberHash: 'h1' }] }]);
  assert.equal(isSentExact(A, sent), true);
  assert.equal(isSentExact({ ...A, memberHash: 'h1-new' }, sent), false);
  assert.equal(idKnown({ ...A, memberHash: 'h1-new' }, sent), true);
  assert.equal(isSentExact({ ...A, memberKey: 'stocks-mentioned:other' }, sent), false);
  const rows = ['a', 'a2', 'b', 'x'];
  const members = { a: A, a2: { ...A, memberKey: 'stocks-mentioned:new' }, b: B, x: null };
  const res = filterSentRows(rows, (r) => members[r], sent);
  assert.deepEqual(res.visible, ['a2', 'b', 'x']);
  assert.equal(res.hiddenCount, 1);
  assert.deepEqual([...res.updatedIds], [A.id]);
});

await check('filter: empty sentMap hides nothing and keeps order', () => {
  const res = filterSentRows([1, 2, 3], () => A, new Map());
  assert.deepEqual(res.visible, [1, 2, 3]);
  assert.equal(res.hiddenCount, 0);
});

await check('filter: addMembersToSentMap does not mutate its input', () => {
  const base = buildSentMap([]);
  const next = addMembersToSentMap(base, [B]);
  assert.equal(base.size, 0);
  assert.equal(isSentExact(B, next), true);
});

// ---------------- send result summary (§6.1 messages) ----------------
await check('summary: full / partial / unknown; rejected and unknown never accepted', () => {
  const full = summarizeSendResult([A], { results: [{ ...A, status: 'inserted' }] });
  assert.equal(full.accepted.length, 1);
  assert.equal(full.messageHe, 'נשלח פריט אחד לזיכרון');
  const two = summarizeSendResult([A, B], { results: [{ ...A, status: 'unchanged' }, { ...B, status: 'updated' }] });
  assert.equal(two.messageHe, 'נשלחו 2 פריטים לזיכרון');
  const partial = summarizeSendResult([A, B], { results: [{ ...A, status: 'inserted' }, { ...B, status: 'rejected', reason: 'text_empty' }] });
  assert.deepEqual(partial.accepted, [A]);
  assert.equal(partial.rejected[0].reasonHe, 'אין טקסט לשמירה');
  assert.equal(partial.messageHe, 'נשלחו 1 מתוך 2. 1 נכשלו — הפריטים שנכשלו נשארו במסך.');
  const unk = summarizeSendResult([A], { results: [{ ...A, status: 'unknown', reason: 'verify_failed' }] });
  assert.equal(unk.accepted.length, 0);
  assert.equal(unk.unknown.length, 1);
  assert.match(unk.messageHe, /^לא הצלחנו לאמת את השמירה של פריט אחד — הוא נשאר במסך/);
  const unk2 = summarizeSendResult([A, B], { results: [{ ...A, status: 'unknown' }, { ...B, status: 'unknown' }] });
  assert.match(unk2.messageHe, /^לא הצלחנו לאמת את השמירה של 2 פריטים — הם נשארים במסך/);
  assert.equal(failedSendMessage('אימות הכתיבה נכשל; דבר לא נשמר.'), 'השליחה נכשלה: אימות הכתיבה נכשל; דבר לא נשמר. שום פריט לא הוסתר.');
});

// ---------------- ymd-brief-memory-count-parity ----------------
await check('ymd-brief-memory-count-parity', async () => {
  const marketBriefData = {
    stocksMentioned: [
      { ticker: 'NVDA', company: 'Nvidia', context: 'מזנקת אחרי הדוחות', sentiment: 'חיובי' },
      { ticker: 'AMD', company: 'AMD', context: 'בלחץ', sentiment: 'שלילי' },
      { ticker: 'TSLA', company: 'Tesla', context: 'רמת תמיכה', sentiment: 'ניטרלי' },
    ],
  };
  const video = null;
  const stockTickers = () => new Set(extractUnifiedStocks(marketBriefData, video).map((s) => s.ticker));
  const tickersBefore = stockTickers();

  const rows = extractUnifiedStocks(marketBriefData, video);
  const rowsSnapshot = JSON.stringify(rows);
  const members = await Promise.all(rows.map((s) => buildYmdStockMember(stockInput(s))));
  const memberByRow = new Map(rows.map((r, i) => [r, members[i]]));
  const memberOf = (r) => memberByRow.get(r) || null;

  // Before hiding: displayed count === all rows.
  const before = filterSentRows(rows, memberOf, new Map());
  assert.equal(before.visible.length, rows.length);

  // Hide NVDA (exact member sent).
  const nvda = members[rows.findIndex((s) => s.ticker === 'NVDA')];
  const sent = addMembersToSentMap(new Map(), [nvda]);
  const after = filterSentRows(rows, memberOf, sent);
  const displayedCount = after.visible.length; // what the section passes to its count badge
  assert.equal(displayedCount, rows.length - 1);
  assert.equal(displayedCount + after.hiddenCount, rows.length);
  assert.ok(!after.visible.some((s) => s.ticker === 'NVDA'));

  // stockTickers (MorningBriefPanels :2304 / bulk :53) is computed from the UNFILTERED list => unchanged.
  assert.deepEqual([...stockTickers()].sort(), [...tickersBefore].sort());
  // The source rows were not mutated by filtering.
  assert.equal(JSON.stringify(rows), rowsSnapshot);

  // A new NVDA row text under the same id => visible with the update tag.
  const changed = rows.map((s) => (s.ticker === 'NVDA' ? { ...s, context: 'ניסוח חדש' } : s));
  const changedMembers = await Promise.all(changed.map((s) => buildYmdStockMember(stockInput(s))));
  const byRow2 = new Map(changed.map((r, i) => [r, changedMembers[i]]));
  const again = filterSentRows(changed, (r) => byRow2.get(r) || null, sent);
  assert.equal(again.visible.length, changed.length);
  assert.ok(again.updatedIds.has('yt:VIDEOID0001:NVDA:mention'));
});

console.log(`\nmemory-filter-qa: ${pass} passed`);

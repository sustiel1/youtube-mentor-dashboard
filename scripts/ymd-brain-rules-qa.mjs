// QA: Brain rules — deterministic ids, local extraction from saved ymd_summary_v2 summaries,
// idempotent inbox, the four human actions (approve / merge / edit / reject), accumulating evidence,
// local similarity, instant search, and storage failures that are never reported as success.
// Run: node scripts/ymd-brain-rules-qa.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256Hex } from '../src/lib/brain/sha256.js';
import {
  candidateIdFor, composeRuleText, computeConfidence, extractRuleCandidates, findSimilarCards, ruleIdFor,
  ruleSimilarity, searchRuleCards, segmentForDomain, SIMILARITY_SUGGEST_THRESHOLD,
} from '../src/lib/brain/ruleModel.js';
import { createRuleStore, RULE_CARDS_KEY, RULE_INBOX_KEY, RuleStoreError } from '../src/lib/brain/ruleStore.js';

let pass = 0;
const check = (name, fn) => { fn(); pass += 1; console.log(`ok  ${name}`); };

function memoryStorage() {
  const map = new Map();
  const storage = {
    failWritesWith: null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      if (storage.failWritesWith) throw storage.failWritesWith;
      map.set(key, String(value));
    },
    removeItem: (key) => { map.delete(key); },
    raw: map,
  };
  return storage;
}
const makeStore = (storage = memoryStorage()) => ({ storage, store: createRuleStore({ storage, now: () => Date.parse('2026-11-28T10:00:00Z') }) });

const RULE_A = { kind: 'rule', if: 'המחיר נסגר מעל ההתנגדות בנפח גבוה', then: 'נכנסים לפוזיציה', t: 754, quote: 'רק סגירה מעל ההתנגדות' };
const RULE_B = { kind: 'mistake', if: 'ה-RSI מעל 70', then: 'לא מוסיפים לפוזיציה', t: 900 };
const RULE_DEV = { kind: 'pattern', if: 'הקומפוננטה עוברת 300 שורות', then: 'מפצלים אותה ל-hooks' };

const video = (videoId, channelTitle, ruleCandidates, domain = 'markets_technical') => ({
  id: `ext_${videoId}`,
  youtubeId: videoId,
  title: `סרטון ${videoId}`,
  channelTitle,
  summaryV2: { schema: 'ymd_summary_v2', domain, videoId, scan: { bottomLine: 'שורה תחתונה', top3: [] }, ruleCandidates },
});
const VIDEO_1 = video('vidAAAAAAA1', 'מנטור א', [RULE_A, RULE_B]);
// The same rule A, said by another mentor, with different punctuation / case / a leading "אם".
const VIDEO_2 = video('vidBBBBBBB2', 'מנטור ב', [{ kind: 'rule', if: 'אם המחיר נסגר מעל ההתנגדות, בנפח גבוה!', then: 'אז נכנסים לפוזיציה.', t: 120 }]);
const VIDEO_DEV = video('vidCCCCCCC3', 'ערוץ פיתוח', [RULE_DEV], 'ai_dev');

// ---- sha256 ----
check('sha256Hex matches node:crypto (empty, ASCII, Hebrew, multi-block)', () => {
  for (const input of ['', 'abc', 'אם המחיר נסגר מעל ההתנגדות', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'שלום '.repeat(400)]) {
    assert.equal(sha256Hex(input), createHash('sha256').update(input, 'utf8').digest('hex'), `mismatch for input of length ${input.length}`);
  }
});

// ---- deterministic ids ----
check('rule id is deterministic and ignores case, punctuation, niqqud and a leading "אם" / "אז"', () => {
  const id = ruleIdFor(RULE_A);
  assert.match(id, /^rule:[0-9a-f]{64}$/);
  assert.equal(ruleIdFor(RULE_A), id);
  assert.equal(ruleIdFor(VIDEO_2.summaryV2.ruleCandidates[0]), id);
  assert.notEqual(ruleIdFor(RULE_B), id);
  assert.equal(composeRuleText(RULE_A), 'אם המחיר נסגר מעל ההתנגדות בנפח גבוה — אז נכנסים לפוזיציה');
});

check('candidate id is one per (rule, video, time)', () => {
  const ruleId = ruleIdFor(RULE_A);
  assert.equal(candidateIdFor({ ruleId, videoId: 'v1', t: 10 }), candidateIdFor({ ruleId, videoId: 'v1', t: 10 }));
  assert.notEqual(candidateIdFor({ ruleId, videoId: 'v1', t: 10 }), candidateIdFor({ ruleId, videoId: 'v2', t: 10 }));
  assert.notEqual(candidateIdFor({ ruleId, videoId: 'v1', t: 10 }), candidateIdFor({ ruleId, videoId: 'v1', t: 11 }));
});

// ---- extraction ----
check('extraction reads ruleCandidates of a saved ymd_summary_v2 and carries video id + timestamp as evidence', () => {
  const candidates = extractRuleCandidates(VIDEO_1, { nowIso: '2026-11-28T10:00:00.000Z' });
  assert.equal(candidates.length, 2);
  assert.deepEqual(candidates[0].evidence, [{
    videoId: 'vidAAAAAAA1', t: 754, tVerified: false, quote: 'רק סגירה מעל ההתנגדות', mentor: 'מנטור א', videoTitle: 'סרטון vidAAAAAAA1',
  }]);
  assert.equal(candidates[0].status, 'pending');
  assert.equal(candidates[0].domain, 'markets_technical');
  assert.equal(candidates[1].kind, 'mistake');
  assert.deepEqual(extractRuleCandidates(VIDEO_1).map((item) => item.id), candidates.map((item) => item.id), 'ids are stable across runs');
});

check('a video without a v2 summary, or with empty rules, yields no candidates', () => {
  assert.deepEqual(extractRuleCandidates({ id: 'x', title: 'legacy', rules: ['כלל ישן'] }), []);
  assert.deepEqual(extractRuleCandidates(video('vidDDDDDDD4', 'x', [{ kind: 'rule' }, { if: 'לא צוין בתמלול' }])), []);
  assert.deepEqual(extractRuleCandidates(null), []);
});

// ---- inbox ----
check('the inbox is idempotent: scanning the same summaries twice adds nothing', () => {
  const { store } = makeStore();
  assert.deepEqual(store.ingestCandidates(extractRuleCandidates(VIDEO_1)), { added: 2, skipped: 0 });
  assert.deepEqual(store.ingestCandidates(extractRuleCandidates(VIDEO_1)), { added: 0, skipped: 2 });
  assert.equal(store.listInbox().length, 2);
  assert.equal(store.listCards().length, 0, 'nothing becomes a card without a human action');
});

// ---- human actions ----
check('approve creates one card; a second approve of the same item changes nothing', () => {
  const { store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  const [first] = store.listPending();
  const result = store.approve(first.id);
  assert.equal(result.ok, true);
  assert.equal(result.created, true);
  assert.equal(result.card.id, ruleIdFor(RULE_A));
  assert.equal(result.card.status, 'active');
  assert.deepEqual(store.approve(first.id), { ok: false, reason: 'not-pending' });
  assert.equal(store.listCards().length, 1);
  assert.equal(store.listInbox().find((item) => item.id === first.id).status, 'approved');
  assert.equal(store.listPending().length, 1);
});

check('the same rule from a second video lands on the same card with 2 evidence items and higher confidence', () => {
  const { store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  store.approve(store.listPending()[0].id);
  const before = store.listCards()[0];
  assert.equal(before.evidence.length, 1);
  assert.equal(before.confidence, 2);

  store.ingestCandidates(extractRuleCandidates(VIDEO_2));
  const pending = store.listPending().find((item) => item.evidence[0].videoId === 'vidBBBBBBB2');
  assert.equal(pending.exactCardId, before.id, 'the inbox recognises the existing card');
  const result = store.approve(pending.id);
  assert.equal(result.created, false);
  const cards = store.listCards();
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0].evidence.map((item) => [item.videoId, item.t]), [['vidAAAAAAA1', 754], ['vidBBBBBBB2', 120]]);
  assert.equal(cards[0].confidence, 3);
  assert.equal(cards[0].text, before.text, 'the card keeps its wording');
});

check('merge adds the evidence to the chosen card and keeps the card wording', () => {
  const { store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  const [a, b] = store.listPending();
  const card = store.approve(a.id).card;
  assert.deepEqual(store.merge(b.id, 'rule:missing'), { ok: false, reason: 'card-not-found' });
  assert.equal(store.listPending().length, 1, 'a failed merge leaves the item pending');
  const merged = store.merge(b.id, card.id);
  assert.equal(merged.ok, true);
  assert.equal(merged.card.text, card.text);
  assert.equal(merged.card.evidence.length, 2);
  assert.equal(store.listCards().length, 1);
  assert.equal(store.listInbox().find((item) => item.id === b.id).status, 'merged');
});

check('edit changes the wording, kind and domain of a pending item and recomputes its rule id', () => {
  const { store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  const [item] = store.listPending();
  const edited = store.edit(item.id, { then: 'נכנסים בחצי פוזיציה', kind: 'checklist', domain: 'macro' });
  assert.equal(edited.ok, true);
  assert.equal(edited.item.id, item.id, 'the inbox id is kept, so a rescan does not duplicate the item');
  assert.equal(edited.item.then, 'נכנסים בחצי פוזיציה');
  assert.equal(edited.item.kind, 'checklist');
  assert.equal(edited.item.domain, 'macro');
  assert.notEqual(edited.item.ruleId, item.ruleId);
  assert.equal(edited.item.ruleId, ruleIdFor(edited.item));
  assert.deepEqual(store.edit(item.id, { if: ' ', then: '' }), { ok: false, reason: 'empty' });
  assert.equal(store.approve(item.id).card.text, 'אם המחיר נסגר מעל ההתנגדות בנפח גבוה — אז נכנסים בחצי פוזיציה');
  assert.deepEqual(store.ingestCandidates(extractRuleCandidates(VIDEO_1)), { added: 0, skipped: 2 });
});

check('reject creates no card and the next scan does not bring the item back', () => {
  const { store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  const [item] = store.listPending();
  assert.deepEqual(store.reject(item.id), { ok: true });
  assert.equal(store.listCards().length, 0);
  assert.deepEqual(store.ingestCandidates(extractRuleCandidates(VIDEO_1)), { added: 0, skipped: 2 });
  assert.equal(store.listPending().length, 1);
  assert.deepEqual(store.reject(item.id), { ok: false, reason: 'not-pending' });
  assert.deepEqual(store.approve('cand:unknown'), { ok: false, reason: 'not-found' });
});

// ---- similarity ----
check('local similarity: a near-duplicate wording scores above the suggestion threshold, an unrelated rule below', () => {
  const base = composeRuleText(RULE_A);
  const near = 'אם המחיר נסגר מעל ההתנגדות בנפח גבוה אז אפשר להיכנס לפוזיציה';
  const other = composeRuleText(RULE_B);
  assert.equal(ruleSimilarity(base, base), 1);
  assert.ok(ruleSimilarity(base, near) >= SIMILARITY_SUGGEST_THRESHOLD, `near-duplicate scored ${ruleSimilarity(base, near).toFixed(2)}`);
  assert.ok(ruleSimilarity(base, other) < SIMILARITY_SUGGEST_THRESHOLD, `unrelated rule scored ${ruleSimilarity(base, other).toFixed(2)}`);
  assert.equal(ruleSimilarity(base, ''), 0);

  const { store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  store.approve(store.listPending()[0].id);
  const matches = findSimilarCards(near, store.listCards());
  assert.equal(matches.length, 1);
  assert.equal(matches[0].card.id, ruleIdFor(RULE_A));
  store.updateCard(ruleIdFor(RULE_A), { status: 'retired' });
  assert.deepEqual(findSimilarCards(near, store.listCards()), [], 'a retired card is not offered as a merge target');
});

// ---- segments + search ----
check('cards are segmented into trading / building and found by instant local search', () => {
  assert.equal(segmentForDomain('markets_technical'), 'trading');
  assert.equal(segmentForDomain('macro'), 'trading');
  assert.equal(segmentForDomain('ai_dev'), 'building');
  assert.equal(segmentForDomain('general'), 'general');

  const { store } = makeStore();
  store.ingestCandidates([...extractRuleCandidates(VIDEO_1), ...extractRuleCandidates(VIDEO_DEV)]);
  for (const item of store.listPending()) store.approve(item.id);
  const cards = store.listCards();
  assert.equal(cards.length, 3);
  assert.equal(searchRuleCards(cards, { segment: 'trading' }).length, 2);
  assert.deepEqual(searchRuleCards(cards, { segment: 'building' }).map((card) => card.id), [ruleIdFor(RULE_DEV)]);
  assert.deepEqual(searchRuleCards(cards, { query: 'rsi' }).map((card) => card.id), [ruleIdFor(RULE_B)]);
  assert.deepEqual(searchRuleCards(cards, { query: 'התנגדות נפח' }).map((card) => card.id), [ruleIdFor(RULE_A)]);
  assert.deepEqual(searchRuleCards(cards, { query: 'מנטור א', segment: 'building' }), []);
  assert.equal(searchRuleCards(cards, { query: 'אין-כזה' }).length, 0);

  store.updateCard(ruleIdFor(RULE_B), { pinned: true });
  assert.equal(searchRuleCards(store.listCards(), { segment: 'trading' })[0].id, ruleIdFor(RULE_B), 'pinned first');
  store.updateCard(ruleIdFor(RULE_B), { status: 'retired' });
  assert.equal(searchRuleCards(store.listCards(), {}).length, 2, 'retired cards are hidden');
});

check('search stays instant on 1,000 cards', () => {
  const cards = Array.from({ length: 1000 }, (_, index) => ({
    id: `rule:${index}`, status: 'active', domain: index % 2 ? 'ai_dev' : 'macro', kind: 'rule', confidence: 2,
    title: `כלל מספר ${index}`, text: `אם תנאי ${index} מתקיים — אז מבצעים פעולה ${index}`, evidence: [{ mentor: `מנטור ${index % 7}` }],
  }));
  const started = performance.now();
  const hits = searchRuleCards(cards, { query: 'תנאי 777', segment: 'building' });
  const elapsed = performance.now() - started;
  assert.deepEqual(hits.map((card) => card.id), ['rule:777']);
  assert.ok(elapsed < 100, `search took ${elapsed.toFixed(1)}ms`);
});

check('confidence is computed locally from distinct videos (1..5)', () => {
  assert.equal(computeConfidence([]), 1);
  assert.equal(computeConfidence([{ videoId: 'a' }, { videoId: 'a', t: 5 }]), 2);
  assert.equal(computeConfidence(['a', 'b', 'c', 'd', 'e', 'f'].map((videoId) => ({ videoId }))), 5);
});

// ---- storage failures ----
check('a full storage throws a Hebrew error and nothing is reported as saved', () => {
  const { storage, store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  const [item] = store.listPending();
  storage.failWritesWith = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
  assert.throws(() => store.approve(item.id), (error) => error instanceof RuleStoreError && error.quotaExceeded && /מלא/.test(error.message));
  storage.failWritesWith = null;
  assert.equal(store.listCards().length, 0);
  assert.equal(store.listPending().length, 2, 'the item is still pending, so the action can be repeated');
  assert.equal(store.approve(item.id).ok, true);
});

check('when the card is saved but closing the inbox item fails, repeating the approve does not duplicate anything', () => {
  const { storage, store } = makeStore();
  store.ingestCandidates(extractRuleCandidates(VIDEO_1));
  const [item] = store.listPending();
  const realSetItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (key === RULE_INBOX_KEY) throw new Error('write failed');
    realSetItem(key, value);
  };
  assert.throws(() => store.approve(item.id), RuleStoreError);
  storage.setItem = realSetItem;
  assert.equal(store.listCards().length, 1);
  assert.equal(store.approve(item.id).created, false);
  assert.equal(store.listCards().length, 1);
  assert.equal(store.listCards()[0].evidence.length, 1);
});

check('an unreadable store is surfaced and never overwritten', () => {
  const { storage, store } = makeStore();
  storage.raw.set(RULE_CARDS_KEY, '{broken');
  storage.raw.set(RULE_INBOX_KEY, JSON.stringify(extractRuleCandidates(VIDEO_1)));
  assert.throws(() => store.listCards(), RuleStoreError);
  assert.throws(() => store.approve(store.listInbox()[0].id), RuleStoreError);
  assert.equal(storage.raw.get(RULE_CARDS_KEY), '{broken');
});

console.log(`\nymd-brain-rules-qa: ${pass} checks passed`);

// QA: bulk ingest — link extraction from pasted Gmail text, idempotent queue, run lock,
// per-item error isolation, concurrency cap, and "no summarization without an explicit click".
// Run: node --import ./scripts/register-src-aliases.mjs scripts/ingest-queue-qa.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { extractYouTubeVideoIds } from '../src/lib/ingest/extractYouTubeLinks.js';
import {
  createIngestQueueStore, INGEST_QUEUE_KEY, INGEST_STATES, IngestQueueStorageError, RUN_LOCK_STALE_MS,
} from '../src/lib/ingest/ingestQueueStore.js';
import { INGEST_CONCURRENCY, runIngestQueue } from '../src/lib/ingest/ingestRunner.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const check = async (name, fn) => {
  await fn();
  pass += 1;
  console.log(`ok  ${name}`);
};

function memoryStorage({ failWritesWith = null } = {}) {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      if (failWritesWith) throw failWritesWith;
      map.set(key, String(value));
    },
    removeItem: (key) => { map.delete(key); },
    raw: map,
  };
}
const makeStore = (options = {}) => createIngestQueueStore({ storage: memoryStorage(), notify: () => {}, ...options });

// ---- link extraction ----
const GMAIL_TEXT = `
---------- Forwarded message ---------
From: Mentor Updates <updates@example.com>
Subject: הסרטונים של השבוע

שלום,
1. ניתוח שבועי: https://www.youtube.com/watch?v=AAAAAAAAAA1&t=120s
2. מבזק: https://youtu.be/BBBBBBBBBB2?si=abcdef
3. קצר: https://www.youtube.com/shorts/CCCCCCCCCC3
4. לייב: https://www.youtube.com/live/DDDDDDDDDD4?feature=share
5. דרך הפניה של Google: https://www.google.com/url?q=https://www.youtube.com/watch%3Fv%3DEEEEEEEEEE5&sa=D&source=gmail
6. קישור HTML: <a href="https://www.youtube.com/watch?list=PL123&amp;v=FFFFFFFFFF6">צפה</a>
שוב הראשון (כפול): https://youtu.be/AAAAAAAAAA1
ועוד פעם: https://m.youtube.com/watch?v=BBBBBBBBBB2&feature=youtu.be.
לא סרטון: https://www.youtube.com/@somechannel  https://example.com/watch?v=ZZZZZZZZZZ9
ערוץ: https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv
Unsubscribe: https://example.com/unsubscribe?x=100%
`;

await check('pasted Gmail text with 6 videos in 6 URL shapes -> 6 items, 0 duplicates kept', () => {
  const result = extractYouTubeVideoIds(GMAIL_TEXT);
  assert.deepEqual(result.videoIds, [
    'AAAAAAAAAA1', 'BBBBBBBBBB2', 'CCCCCCCCCC3', 'DDDDDDDDDD4', 'EEEEEEEEEE5', 'FFFFFFFFFF6',
  ]);
  assert.equal(result.totalMatches, 8);
  assert.equal(result.duplicates, 2);
});

await check('plain multi-URL list, empty text and text without links', () => {
  assert.deepEqual(extractYouTubeVideoIds('https://youtu.be/AAAAAAAAAA1\nhttps://youtu.be/BBBBBBBBBB2\n').videoIds, ['AAAAAAAAAA1', 'BBBBBBBBBB2']);
  assert.deepEqual(extractYouTubeVideoIds('').videoIds, []);
  assert.deepEqual(extractYouTubeVideoIds(null).videoIds, []);
  assert.deepEqual(extractYouTubeVideoIds('שלום, אין כאן קישורים. information').videoIds, []);
});

// ---- queue store ----
await check('queue is idempotent by video id: adding the same video twice keeps one item', () => {
  const store = makeStore();
  const first = store.addVideoIds(['AAAAAAAAAA1', 'BBBBBBBBBB2']);
  const second = store.addVideoIds(['BBBBBBBBBB2', 'CCCCCCCCCC3', 'CCCCCCCCCC3']);
  assert.equal(first.added.length, 2);
  assert.deepEqual(second.added.map((item) => item.videoId), ['CCCCCCCCCC3']);
  assert.deepEqual(second.skipped, ['BBBBBBBBBB2', 'CCCCCCCCCC3']);
  assert.deepEqual(store.list().map((item) => item.id), ['yt:AAAAAAAAAA1', 'yt:BBBBBBBBBB2', 'yt:CCCCCCCCCC3']);
  assert.ok(store.list().every((item) => item.state === INGEST_STATES.QUEUED));
});

await check('an unreadable stored queue is reported, never overwritten with an empty one', () => {
  const storage = memoryStorage();
  storage.setItem(INGEST_QUEUE_KEY, '{broken json');
  const store = createIngestQueueStore({ storage, notify: () => {} });
  assert.throws(() => store.list(), IngestQueueStorageError);
  assert.throws(() => store.addVideoIds(['AAAAAAAAAA1']), IngestQueueStorageError);
  assert.equal(storage.getItem(INGEST_QUEUE_KEY), '{broken json');
});

await check('a full localStorage (quota) surfaces as an explicit error, not a silent success', () => {
  const quota = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
  const store = createIngestQueueStore({ storage: memoryStorage({ failWritesWith: quota }), notify: () => {} });
  assert.throws(() => store.addVideoIds(['AAAAAAAAAA1']), (error) => error instanceof IngestQueueStorageError && error.quotaExceeded === true);
});

await check('run lock: a second run cannot start while one is live; a stale lock is taken over', () => {
  let clock = 1_000_000;
  const store = makeStore({ now: () => clock });
  assert.equal(store.acquireRunLock('run-a'), true);
  assert.equal(store.isRunLocked(), true);
  assert.equal(store.acquireRunLock('run-b'), false, 'no overlapping runs');
  assert.equal(store.acquireRunLock('run-a'), true, 're-entrant for the owner');
  clock += RUN_LOCK_STALE_MS - 1;
  assert.equal(store.acquireRunLock('run-b'), false);
  assert.equal(store.heartbeat('run-a'), true);
  clock += RUN_LOCK_STALE_MS + 1;
  assert.equal(store.isRunLocked(), false, 'a run that stopped sending heartbeats is considered dead');
  assert.equal(store.acquireRunLock('run-b'), true);
  store.releaseRunLock('run-a');
  assert.equal(store.isRunLocked(), true, "releasing someone else's lock does nothing");
  store.releaseRunLock('run-b');
  assert.equal(store.isRunLocked(), false);
});

await check('refresh mid-run: items stuck in "fetching" return to "queued" — only when no run is live', () => {
  const store = makeStore();
  store.addVideoIds(['AAAAAAAAAA1', 'BBBBBBBBBB2']);
  store.update('yt:AAAAAAAAAA1', { state: INGEST_STATES.FETCHING, stage: 'yt-dlp' });
  store.acquireRunLock('live');
  assert.equal(store.recoverInterrupted(), 0);
  store.releaseRunLock('live');
  assert.equal(store.recoverInterrupted(), 1);
  assert.equal(store.list()[0].state, INGEST_STATES.QUEUED);
  assert.equal(store.list().length, 2, 'recovery never duplicates items');
});

// ---- runner ----
const okTranscript = async () => ({ ok: true, source: 'youtube-transcript', quality: 'high', payload: { lang: 'iw', isGenerated: true, segments: [{}, {}] } });
const ensureOk = async (item) => ({ videoRecordId: `ext_${item.videoId}`, title: `כותרת ${item.videoId}`, channelTitle: 'ערוץ' });

await check('stage A fetches free transcripts for every queued item and records live status', async () => {
  const store = makeStore();
  store.addVideoIds(['AAAAAAAAAA1', 'BBBBBBBBBB2', 'CCCCCCCCCC3']);
  const stagesSeen = [];
  const summary = await runIngestQueue({
    store,
    ensureVideo: ensureOk,
    fetchTranscript: async (item, { onStage }) => {
      onStage({ stage: 'youtube-transcript', status: 'running' });
      stagesSeen.push(store.list().find((entry) => entry.id === item.id).stage);
      return okTranscript();
    },
  });
  assert.deepEqual(summary, { started: true, processed: 3, ok: 3, failed: 0, aborted: false });
  assert.deepEqual(stagesSeen, ['youtube-transcript', 'youtube-transcript', 'youtube-transcript']);
  const items = store.list();
  assert.ok(items.every((item) => item.state === INGEST_STATES.TRANSCRIPT_OK));
  assert.deepEqual(items[0].transcript, { status: 'ok', source: 'youtube-transcript', lang: 'iw', isGenerated: true, quality: 'high', segments: 2 });
  assert.equal(items[0].videoRecordId, 'ext_AAAAAAAAAA1');
  assert.equal(items[0].title, 'כותרת AAAAAAAAAA1');
  assert.equal(store.isRunLocked(), false, 'the lock is released at the end');
});

await check('one broken item does not stop the queue (per-item isolation)', async () => {
  const store = makeStore();
  store.addVideoIds(['AAAAAAAAAA1', 'BBBBBBBBBB2', 'CCCCCCCCCC3', 'DDDDDDDDDD4']);
  const summary = await runIngestQueue({
    store,
    ensureVideo: async (item) => {
      if (item.videoId === 'BBBBBBBBBB2') throw new Error('metadata exploded');
      return ensureOk(item);
    },
    fetchTranscript: async (item) => (item.videoId === 'CCCCCCCCCC3'
      ? { ok: false, needsManual: true, code: 'NO_CAPTIONS', message: 'אין כתוביות לסרטון' }
      : okTranscript()),
  });
  assert.deepEqual(summary, { started: true, processed: 4, ok: 2, failed: 2, aborted: false });
  const byId = Object.fromEntries(store.list().map((item) => [item.videoId, item]));
  assert.equal(byId.AAAAAAAAAA1.state, INGEST_STATES.TRANSCRIPT_OK);
  assert.equal(byId.BBBBBBBBBB2.state, INGEST_STATES.FAILED);
  assert.equal(byId.BBBBBBBBBB2.error, 'metadata exploded');
  assert.equal(byId.CCCCCCCCCC3.state, INGEST_STATES.TRANSCRIPT_FAILED);
  assert.equal(byId.CCCCCCCCCC3.transcript.status, 'NO_CAPTIONS');
  assert.equal(byId.DDDDDDDDDD4.state, INGEST_STATES.TRANSCRIPT_OK);
});

await check(`concurrency never exceeds ${INGEST_CONCURRENCY}`, async () => {
  const store = makeStore();
  store.addVideoIds(['AAAAAAAAAA1', 'BBBBBBBBBB2', 'CCCCCCCCCC3', 'DDDDDDDDDD4', 'EEEEEEEEEE5']);
  let active = 0;
  let peak = 0;
  await runIngestQueue({
    store,
    ensureVideo: ensureOk,
    fetchTranscript: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return okTranscript();
    },
  });
  assert.equal(INGEST_CONCURRENCY, 2);
  assert.equal(peak, 2);
});

await check('a second run while one is live does not start (double click / second tab)', async () => {
  const store = makeStore();
  store.addVideoIds(['AAAAAAAAAA1']);
  let calls = 0;
  let release;
  const first = runIngestQueue({
    store,
    ensureVideo: ensureOk,
    fetchTranscript: () => new Promise((resolve) => { calls += 1; release = () => resolve({ ok: true, payload: {} }); }),
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await runIngestQueue({ store, ensureVideo: ensureOk, fetchTranscript: async () => { calls += 1; return okTranscript(); } });
  assert.deepEqual(second, { started: false, processed: 0, ok: 0, failed: 0, aborted: false, reason: 'RUNNING' });
  release();
  await first;
  assert.equal(calls, 1, 'the video was fetched exactly once');
});

await check('re-running a finished queue fetches nothing again (idempotent)', async () => {
  const store = makeStore();
  store.addVideoIds(['AAAAAAAAAA1', 'BBBBBBBBBB2']);
  let calls = 0;
  const deps = { store, ensureVideo: ensureOk, fetchTranscript: async () => { calls += 1; return okTranscript(); } };
  await runIngestQueue(deps);
  const again = await runIngestQueue(deps);
  assert.equal(calls, 2);
  assert.equal(again.processed, 0);
});

await check('cancel: the in-flight item returns to "queued", the rest are untouched, the lock is released', async () => {
  const store = makeStore();
  store.addVideoIds(['AAAAAAAAAA1', 'BBBBBBBBBB2', 'CCCCCCCCCC3']);
  const controller = new AbortController();
  const summary = await runIngestQueue({
    store,
    signal: controller.signal,
    concurrency: 1,
    ensureVideo: ensureOk,
    fetchTranscript: async (item) => {
      if (item.videoId === 'BBBBBBBBBB2') { controller.abort(); return { ok: false, aborted: true }; }
      return okTranscript();
    },
  });
  assert.equal(summary.aborted, true);
  assert.deepEqual(store.list().map((item) => item.state), [INGEST_STATES.TRANSCRIPT_OK, INGEST_STATES.QUEUED, INGEST_STATES.QUEUED]);
  assert.equal(store.isRunLocked(), false);
});

await check('iron rule: the ingest pipeline has no summarization step and reaches no AI endpoint', () => {
  for (const file of ['ingestRunner.js', 'ingestQueueStore.js', 'extractYouTubeLinks.js']) {
    const source = readFileSync(path.join(here, '..', 'src', 'lib', 'ingest', file), 'utf8');
    assert.equal(/\/api\/(gemini|claude|analyze)|anthropic|generativelanguage|\bfetch\s*\(/i.test(source), false, `${file} must not call a model`);
  }
  assert.equal(Object.values(INGEST_STATES).includes('summarizing'), false, 'no automatic summarizing state exists');
});

console.log(`\ningest-queue-qa: ${pass} checks passed`);

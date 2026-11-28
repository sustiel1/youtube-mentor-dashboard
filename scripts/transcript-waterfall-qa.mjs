// QA: free transcript waterfall — client orchestration (src/lib/transcript/transcriptWaterfall.js)
// and the server ladder (server/transcriptLadder.js). No network: every dependency is faked.
// Run: node scripts/transcript-waterfall-qa.mjs
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  YoutubeTranscriptNotAvailableLanguageError,
  YoutubeTranscriptDisabledError,
} from 'youtube-transcript';
import {
  classifyTranscriptHttpFailure, createInFlightRegistry, runTranscriptWaterfall, runWithTimeout,
  TRANSCRIPT_STAGE_ORDER,
} from '../src/lib/transcript/transcriptWaterfall.js';
import { createAbortableLock, describeAbort } from '../src/lib/abortableLock.js';
import {
  autoSubLangsFor, classifyYtDlpStderr, createTranscriptRequestHandler, fetchViaYoutubeTranscript, parseJson3Segments,
  pickCaptionTrack, pickSubtitleFile, runServerTranscriptLadder, ytDlpSubtitleArgs,
} from '../server/transcriptLadder.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const check = async (name, fn) => {
  await fn();
  pass += 1;
  console.log(`ok  ${name}`);
};

const okStage = (id, calls) => ({ id, run: async () => { calls.push(id); return { status: 'ok', payload: { from: id } }; } });
const missStage = (id, calls, code = 'NO_CAPTIONS') => ({ id, run: async () => { calls.push(id); return { status: 'miss', code }; } });
const never = (signal) => new Promise((_, reject) => {
  signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
});

// ---- client waterfall ----
await check('stage order is fixed: cache -> youtube-transcript -> yt-dlp -> extension -> manual', () => {
  assert.deepEqual([...TRANSCRIPT_STAGE_ORDER], ['cache', 'youtube-transcript', 'yt-dlp', 'extension', 'manual']);
});

await check('stages run in the fixed order even when passed shuffled', async () => {
  const calls = [];
  const result = await runTranscriptWaterfall({
    videoId: 'abc123XYZ00',
    stages: [missStage('extension', calls), missStage('yt-dlp', calls), missStage('cache', calls), missStage('youtube-transcript', calls)],
  });
  assert.deepEqual(calls, ['cache', 'youtube-transcript', 'yt-dlp', 'extension']);
  assert.equal(result.ok, false);
  assert.equal(result.needsManual, true);
});

await check('a cache hit stops the waterfall: no network stage is called', async () => {
  const calls = [];
  const result = await runTranscriptWaterfall({
    videoId: 'abc123XYZ00',
    stages: [okStage('cache', calls), okStage('youtube-transcript', calls), okStage('yt-dlp', calls)],
  });
  assert.deepEqual(calls, ['cache']);
  assert.equal(result.source, 'cache');
});

await check('first successful stage wins; later stages do not run', async () => {
  const calls = [];
  const result = await runTranscriptWaterfall({
    videoId: 'abc123XYZ00',
    stages: [missStage('cache', calls), missStage('youtube-transcript', calls), okStage('yt-dlp', calls), okStage('extension', calls)],
  });
  assert.deepEqual(calls, ['cache', 'youtube-transcript', 'yt-dlp']);
  assert.equal(result.ok, true);
  assert.equal(result.source, 'yt-dlp');
  assert.deepEqual(result.attempts.map((a) => a.status), ['miss', 'miss', 'ok']);
});

await check('a hanging stage hits its hard timeout, its request is aborted, and the next stage runs', async () => {
  const calls = [];
  let stageSignal = null;
  const result = await runTranscriptWaterfall({
    videoId: 'abc123XYZ00',
    stages: [
      { id: 'youtube-transcript', timeoutMs: 30, run: ({ signal }) => { stageSignal = signal; return never(signal); } },
      okStage('yt-dlp', calls),
    ],
  });
  assert.equal(stageSignal.aborted, true, 'the hanging request must be cancelled, not left running');
  assert.equal(result.attempts[0].code, 'TIMEOUT');
  assert.equal(result.source, 'yt-dlp');
});

await check('caller abort stops the waterfall immediately; later stages never start', async () => {
  const calls = [];
  const controller = new AbortController();
  const promise = runTranscriptWaterfall({
    videoId: 'abc123XYZ00',
    signal: controller.signal,
    stages: [{ id: 'youtube-transcript', run: ({ signal }) => never(signal) }, okStage('yt-dlp', calls)],
  });
  controller.abort();
  const result = await promise;
  assert.equal(result.aborted, true);
  assert.equal(result.needsManual, false);
  assert.deepEqual(calls, []);
});

await check('a throwing stage is isolated and the waterfall continues', async () => {
  const calls = [];
  const result = await runTranscriptWaterfall({
    videoId: 'abc123XYZ00',
    stages: [{ id: 'youtube-transcript', run: async () => { throw new Error('boom'); } }, okStage('yt-dlp', calls)],
  });
  assert.equal(result.attempts[0].status, 'error');
  assert.equal(result.ok, true);
});

await check('all free stages exhausted -> manual paste is the only next step (never an AI fallback)', async () => {
  const calls = [];
  const events = [];
  const result = await runTranscriptWaterfall({
    videoId: 'abc123XYZ00',
    onStage: (event) => events.push(`${event.stage}:${event.status}`),
    stages: [
      missStage('cache', calls), missStage('youtube-transcript', calls, 'RATE_LIMITED'),
      missStage('yt-dlp', calls, 'NO_CAPTIONS'),
      { id: 'extension', run: async () => ({ status: 'skipped', code: 'NOT_INSTALLED' }) },
      { id: 'manual', run: async () => { calls.push('manual'); return { status: 'ok', payload: {} }; } },
    ],
  });
  assert.equal(result.needsManual, true);
  assert.equal(result.code, 'RATE_LIMITED', 'a rate limit is reported as a rate limit, not as "no captions"');
  assert.equal(calls.includes('manual'), false, 'the manual stage is a terminal state and is never executed');
  assert.equal(events.at(-1), 'manual:required');
});

await check('runWithTimeout passes results through and clears on success', async () => {
  assert.equal(await runWithTimeout(async () => 7, { timeoutMs: 1000 }), 7);
});

await check('in-flight lock: a double call for the same video shares one request', async () => {
  const registry = createInFlightRegistry();
  let runs = 0;
  let release;
  const task = () => new Promise((resolve) => { runs += 1; release = () => resolve('done'); });
  const first = registry.run('vid', task);
  const second = registry.run('vid', task);
  assert.equal(first, second, 'the second call must return the same promise');
  await Promise.resolve();
  assert.equal(runs, 1);
  release();
  assert.equal(await second, 'done');
  assert.equal(registry.has('vid'), false, 'the lock is released when the request settles');
  const third = registry.run('vid', async () => { runs += 1; return 'again'; });
  assert.equal(await third, 'again');
  assert.equal(runs, 2);
});

await check('in-flight lock is released after a failure too', async () => {
  const registry = createInFlightRegistry();
  await assert.rejects(registry.run('vid', async () => { throw new Error('x'); }));
  assert.equal(registry.has('vid'), false);
});

await check('button lock: a second trigger while one is running is refused; cancel and timeout abort the signal', async () => {
  const lock = createAbortableLock();
  const first = lock.begin();
  assert.ok(first);
  assert.equal(lock.begin(), null, 'a double click must not start a second request');
  assert.equal(describeAbort(first), null);
  lock.cancel();
  assert.equal(first.signal.aborted, true);
  assert.equal(describeAbort(first), 'הפעולה בוטלה');
  lock.end(first);
  assert.equal(lock.isLocked(), false);

  const timed = lock.begin({ timeoutMs: 20 });
  await new Promise((resolve) => timed.signal.addEventListener('abort', resolve));
  assert.equal(timed.timedOut, true);
  assert.equal(describeAbort(timed), 'הפעולה חרגה ממגבלת הזמן ובוטלה');
  lock.end(timed);
  const next = lock.begin();
  assert.ok(next, 'the lock is free again after end()');
  lock.end(next);
});

await check('HTTP 429 is classified RATE_LIMITED (not "no transcript")', () => {
  assert.equal(classifyTranscriptHttpFailure(429, {}).code, 'RATE_LIMITED');
  assert.equal(classifyTranscriptHttpFailure(404, { error: 'NO_TRANSCRIPT' }).code, 'NO_CAPTIONS');
  assert.equal(classifyTranscriptHttpFailure(404, { error: 'DISABLED' }).code, 'DISABLED');
  assert.equal(classifyTranscriptHttpFailure(504, {}).code, 'TIMEOUT');
  assert.equal(classifyTranscriptHttpFailure(500, {}).code, 'NETWORK');
});

// ---- server ladder ----
await check('language ladder: he manual > he auto > en manual > en auto > any', () => {
  const track = (languageCode, kind) => ({ languageCode, kind });
  assert.deepEqual(pickCaptionTrack([track('en'), track('iw', 'asr'), track('he')]), { languageCode: 'he', isGenerated: false });
  assert.deepEqual(pickCaptionTrack([track('en'), track('iw', 'asr')]), { languageCode: 'iw', isGenerated: true });
  assert.deepEqual(pickCaptionTrack([track('en', 'asr'), track('en-US')]), { languageCode: 'en-US', isGenerated: false });
  assert.deepEqual(pickCaptionTrack([track('fr'), track('en', 'asr')]), { languageCode: 'en', isGenerated: true });
  assert.deepEqual(pickCaptionTrack([track('fr', 'asr')]), { languageCode: 'fr', isGenerated: true });
  assert.equal(pickCaptionTrack([]), null);
});

const segmentsRaw = [{ text: 'שלום', offset: 1500, duration: 2000 }, { text: 'עולם', offset: 4000, duration: 1000 }];
const noSleep = async () => {};
const okResponse = (status = 200) => ({ status, clone: () => ({ json: async () => ({}) }) });

await check('stage 1: preferred Hebrew track succeeds in one call; ms are converted to seconds', async () => {
  const langs = [];
  const library = { fetchTranscript: async (_id, { lang }) => { langs.push(lang); return segmentsRaw; } };
  const result = await fetchViaYoutubeTranscript('abc123XYZ00', { library, fetchImpl: async () => okResponse(), sleep: noSleep });
  assert.equal(result.ok, true);
  assert.deepEqual(langs, ['iw']);
  assert.equal(result.segments[0].startSeconds, 1.5);
  assert.equal(result.tries, 1);
});

await check('stage 1: language not available -> the ladder picks the next language (2 calls at most)', async () => {
  const langs = [];
  const library = {
    fetchTranscript: async (id, { lang }) => {
      langs.push(lang);
      if (lang === 'iw') throw new YoutubeTranscriptNotAvailableLanguageError('iw', ['fr', 'en'], id);
      return segmentsRaw;
    },
  };
  const result = await fetchViaYoutubeTranscript('abc123XYZ00', { library, fetchImpl: async () => okResponse(), sleep: noSleep });
  assert.equal(result.ok, true);
  assert.deepEqual(langs, ['iw', 'en']);
  assert.equal(result.lang, 'en');
});

await check('stage 1: HTTP 429 -> RATE_LIMITED, retried at most twice with backoff 2s then 6s', async () => {
  const waits = [];
  const library = { fetchTranscript: async (_id, { fetch }) => { await fetch('https://www.youtube.com/watch'); throw new Error('blocked'); } };
  const result = await fetchViaYoutubeTranscript('abc123XYZ00', {
    library, fetchImpl: async () => okResponse(429), sleep: async (ms) => { waits.push(ms); },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'RATE_LIMITED');
  assert.equal(result.tries, 3, 'first attempt + 2 bounded retries');
  assert.deepEqual(waits, [2000, 6000]);
});

await check('stage 1: "captions disabled" is final — no retry', async () => {
  let calls = 0;
  const library = { fetchTranscript: async (id) => { calls += 1; throw new YoutubeTranscriptDisabledError(id); } };
  const result = await fetchViaYoutubeTranscript('abc123XYZ00', { library, fetchImpl: async () => okResponse(), sleep: noSleep });
  assert.equal(result.code, 'DISABLED');
  assert.equal(result.tries, 1);
  assert.equal(calls, 1);
});

await check('stage 1: a hanging request is cut by the hard timeout and its fetch is aborted', async () => {
  let fetchSignal = null;
  const library = { fetchTranscript: async (_id, { fetch }) => fetch('https://www.youtube.com/watch') };
  const fetchImpl = (_input, init) => { fetchSignal = init.signal; return never(init.signal); };
  const result = await fetchViaYoutubeTranscript('abc123XYZ00', { library, fetchImpl, timeoutMs: 40, sleep: noSleep });
  assert.equal(result.code, 'TIMEOUT');
  assert.equal(fetchSignal.aborted, true);
  assert.equal(result.tries, 1, 'a timeout is not retried — the next stage takes over');
});

await check('stage 1: client disconnect aborts the request (ABORTED, no retry)', async () => {
  const controller = new AbortController();
  const library = { fetchTranscript: async (_id, { fetch }) => fetch('https://www.youtube.com/watch') };
  const promise = fetchViaYoutubeTranscript('abc123XYZ00', {
    library, fetchImpl: (_input, init) => never(init.signal), signal: controller.signal, sleep: noSleep,
  });
  controller.abort();
  const result = await promise;
  assert.equal(result.code, 'ABORTED');
});

await check('stage 2: json3 parsing, file choice by the ladder, stderr classification', () => {
  const json3 = JSON.stringify({ events: [
    { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'hello ' }, { utf8: 'world' }] },
    { tStartMs: 4000, segs: [{ utf8: '\n' }] },
  ] });
  assert.deepEqual(parseJson3Segments(json3), [{ text: 'hello world', start: 1, duration: 2, startSeconds: 1, durationSeconds: 2 }]);
  assert.deepEqual(parseJson3Segments('not json'), []);
  assert.deepEqual(pickSubtitleFile(['v.en.json3', 'v.iw.json3'], ['en']), { fileName: 'v.iw.json3', lang: 'iw', isGenerated: true });
  assert.deepEqual(pickSubtitleFile(['v.en.json3', 'v.he.json3'], ['he']), { fileName: 'v.he.json3', lang: 'he', isGenerated: false });
  assert.equal(pickSubtitleFile(['v.info.json'], []), null);
  assert.equal(classifyYtDlpStderr('ERROR: HTTP Error 429: Too Many Requests'), 'RATE_LIMITED');
  assert.equal(classifyYtDlpStderr('ERROR: Video unavailable'), 'VIDEO_UNAVAILABLE');
  assert.equal(classifyYtDlpStderr(''), 'NO_CAPTIONS');
});

await check('stage 2: yt-dlp downloads subtitles only (never media), manual and auto in separate runs', () => {
  const manual = ytDlpSubtitleArgs('abc123XYZ00');
  assert.ok(manual.includes('--skip-download'));
  assert.ok(manual.includes('--write-subs'));
  assert.equal(manual.includes('--write-auto-subs'), false);
  assert.equal(manual.at(-1), 'https://www.youtube.com/watch?v=abc123XYZ00');
  assert.equal(manual.at(-2), '--', 'the URL is passed after "--" so it can never be read as an option');
  const auto = ytDlpSubtitleArgs('abc123XYZ00', { auto: true, langs: autoSubLangsFor('en') });
  assert.ok(auto.includes('--skip-download'));
  assert.ok(auto.includes('--write-auto-subs'));
  assert.equal(auto[auto.indexOf('--sub-langs') + 1], 'en-orig,en');
});

await check('stage 2: no wildcard languages — machine-translated tracks ("iw-en") answer 429 and abort yt-dlp', () => {
  for (const args of [ytDlpSubtitleArgs('abc123XYZ00'), ytDlpSubtitleArgs('abc123XYZ00', { auto: true })]) {
    assert.equal(args[args.indexOf('--sub-langs') + 1].includes('*'), false);
  }
  assert.equal(autoSubLangsFor('iw'), 'iw-orig,iw');
  assert.equal(autoSubLangsFor(null), 'he-orig,iw-orig,en-orig');
  assert.equal(autoSubLangsFor('NA; rm'), 'he-orig,iw-orig,en-orig', 'an unexpected value never reaches the command line');
});

await check('server ladder: youtube-transcript first, yt-dlp second; a rate limit on stage 1 is kept as the reason', async () => {
  const order = [];
  const stages = {
    'youtube-transcript': async () => { order.push('yt'); return { ok: false, code: 'RATE_LIMITED', message: 'm' }; },
    'yt-dlp': async () => { order.push('dlp'); return { ok: false, code: 'NO_CAPTIONS', message: 'm' }; },
  };
  const result = await runServerTranscriptLadder('abc123XYZ00', { stages });
  assert.deepEqual(order, ['yt', 'dlp']);
  assert.equal(result.code, 'RATE_LIMITED');
  const single = await runServerTranscriptLadder('abc123XYZ00', { stages, stage: 'yt-dlp' });
  assert.equal(single.attempts.length, 1);
});

function fakeResponse() {
  const res = new EventEmitter();
  res.writableEnded = false;
  res.writeHead = (status) => { res.statusCode = status; };
  res.end = (body) => { res.body = JSON.parse(body); res.writableEnded = true; };
  return res;
}

await check('endpoint: missing v -> 400 MISSING_V; bad stage -> 400; rate limit -> 429 with the real code', async () => {
  const silent = () => {};
  const handler = createTranscriptRequestHandler({ log: silent, ladder: async () => ({ ok: false, code: 'RATE_LIMITED', message: 'm', attempts: [] }) });
  let res = fakeResponse();
  await handler({ url: '/' }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'MISSING_V');
  res = fakeResponse();
  await handler({ url: '/?v=abc123XYZ00&stage=gemini' }, res);
  assert.equal(res.statusCode, 400);
  res = fakeResponse();
  await handler({ url: '/?v=abc123XYZ00' }, res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.error, 'RATE_LIMITED');
});

await check('endpoint: success keeps the response shape the client reads', async () => {
  const handler = createTranscriptRequestHandler({
    log: () => {},
    ladder: async () => ({ ok: true, source: 'yt-dlp', lang: 'iw', isGenerated: true, attempts: [], segments: [{ text: 'א', startSeconds: 0, durationSeconds: 1 }, { text: 'ב', startSeconds: 1, durationSeconds: 1 }] }),
  });
  const res = fakeResponse();
  await handler({ url: '/?v=abc123XYZ00' }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.body, 'א ב');
  assert.equal(res.body.lang, 'iw');
  assert.equal(res.body.source, 'yt-dlp');
  assert.equal(res.body.segments.length, 2);
});

await check('endpoint: client disconnect aborts the server-side work', async () => {
  let ladderSignal = null;
  const handler = createTranscriptRequestHandler({
    log: () => {},
    ladder: (_id, { signal }) => { ladderSignal = signal; return never(signal).catch(() => ({ ok: false, code: 'ABORTED', message: 'm', attempts: [] })); },
  });
  const res = fakeResponse();
  const pending = handler({ url: '/?v=abc123XYZ00' }, res);
  res.emit('close');
  await pending;
  assert.equal(ladderSignal.aborted, true);
  assert.equal(res.writableEnded, false, 'nothing is written to a closed connection');
});

await check('iron rule: the transcript path references no paid AI provider', () => {
  const files = [
    '../src/lib/transcript/transcriptWaterfall.js', '../src/lib/transcript/extensionBridge.js', '../server/transcriptLadder.js',
  ];
  for (const file of files) {
    const source = readFileSync(path.join(here, file), 'utf8');
    assert.equal(/\/api\/(gemini|claude|analyze)|anthropic\.com|generativelanguage|@google\/generative-ai/i.test(source), false, `${file} must not reach a paid AI endpoint`);
  }
});

console.log(`\ntranscript-waterfall-qa: ${pass} checks passed`);

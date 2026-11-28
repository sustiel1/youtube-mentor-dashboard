// Server side of the free transcript waterfall (AUDIT_BLUEPRINT §3.2) — runs inside the Vite dev server.
// Stage 1: `youtube-transcript` with an injected fetch (hard timeout + cancellation).
// Stage 2: local `yt-dlp` child process (subtitles only, no media download).
// Nothing here calls an AI provider. Both stages are free.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  YoutubeTranscript,
  YoutubeTranscriptDisabledError,
  YoutubeTranscriptNotAvailableError,
  YoutubeTranscriptNotAvailableLanguageError,
  YoutubeTranscriptTooManyRequestError,
  YoutubeTranscriptVideoUnavailableError,
} from 'youtube-transcript';

export const STAGE1_ATTEMPT_TIMEOUT_MS = 20_000;
export const STAGE1_BACKOFF_MS = Object.freeze([2_000, 6_000]); // at most 2 retries
export const STAGE1_BUDGET_MS = 45_000;
export const YTDLP_TIMEOUT_MS = 60_000;
export const MAX_CONCURRENT_YTDLP = 2;

// Hebrew manual -> Hebrew auto -> English manual -> English auto -> any language
// (same priority as transcript_api.py). YouTube reports Hebrew as "iw" or "he".
const HEBREW_CODES = ['he', 'iw'];
const ENGLISH_CODES = ['en'];

const RETRYABLE = new Set(['RATE_LIMITED', 'NETWORK']);

export const TRANSCRIPT_HTTP_STATUS = Object.freeze({
  NO_CAPTIONS: 404,
  DISABLED: 404,
  VIDEO_UNAVAILABLE: 404,
  RATE_LIMITED: 429,
  TIMEOUT: 504,
  NETWORK: 502,
  TOOL_MISSING: 501,
  ABORTED: 499,
  UNKNOWN: 502,
});

const MESSAGES = Object.freeze({
  NO_CAPTIONS: 'אין כתוביות לסרטון',
  DISABLED: 'הכתוביות כבויות בסרטון',
  VIDEO_UNAVAILABLE: 'הסרטון אינו זמין',
  RATE_LIMITED: 'YouTube הגביל את קצב הבקשות — נסה שוב מאוחר יותר',
  TIMEOUT: 'הבקשה חרגה ממגבלת הזמן',
  NETWORK: 'שגיאת רשת בפנייה ל-YouTube',
  TOOL_MISSING: 'yt-dlp אינו מותקן במחשב',
  ABORTED: 'הבקשה בוטלה',
  UNKNOWN: 'שגיאה לא מזוהה במשיכת התמלול',
});

export function transcriptFailure(code, extra = {}) {
  const safeCode = MESSAGES[code] ? code : 'UNKNOWN';
  return { ok: false, code: safeCode, message: MESSAGES[safeCode], ...extra };
}

const baseLang = (code) => String(code || '').toLowerCase().split('-')[0];

/**
 * Pick the best caption track by the language ladder.
 * @param {{ languageCode: string, kind?: string }[]} tracks
 * @returns {{ languageCode: string, isGenerated: boolean } | null}
 */
export function pickCaptionTrack(tracks) {
  const list = (Array.isArray(tracks) ? tracks : [])
    .filter((track) => track && typeof track.languageCode === 'string' && track.languageCode)
    .map((track) => ({ languageCode: track.languageCode, isGenerated: track.kind === 'asr' }));
  if (list.length === 0) return null;
  const find = (codes, generated) => list.find(
    (track) => codes.includes(baseLang(track.languageCode)) && track.isGenerated === generated,
  );
  return find(HEBREW_CODES, false)
    || find(HEBREW_CODES, true)
    || find(ENGLISH_CODES, false)
    || find(ENGLISH_CODES, true)
    || list[0];
}

export function classifyTranscriptError(error, { saw429 = false, timedOut = false, aborted = false } = {}) {
  if (aborted) return 'ABORTED';
  if (timedOut) return 'TIMEOUT';
  if (saw429 || error instanceof YoutubeTranscriptTooManyRequestError) return 'RATE_LIMITED';
  if (error instanceof YoutubeTranscriptVideoUnavailableError) return 'VIDEO_UNAVAILABLE';
  if (error instanceof YoutubeTranscriptDisabledError) return 'DISABLED';
  if (error instanceof YoutubeTranscriptNotAvailableError) return 'NO_CAPTIONS';
  if (error instanceof YoutubeTranscriptNotAvailableLanguageError) return 'NO_CAPTIONS';
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'TIMEOUT';
  if (error?.name === 'TypeError' || /fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket|network/i.test(String(error?.message || ''))) {
    return 'NETWORK';
  }
  return 'UNKNOWN';
}

function languagesFromError(error) {
  const match = String(error?.message || '').match(/Available languages:\s*(.+)$/);
  if (!match) return [];
  return match[1].split(',').map((code) => code.trim()).filter(Boolean).map((languageCode) => ({ languageCode }));
}

function toSegments(raw) {
  return (Array.isArray(raw) ? raw : [])
    .map((segment) => {
      // youtube-transcript reports offset/duration in milliseconds
      const start = Number(segment.offset ?? segment.start ?? 0) / 1000;
      const duration = Number(segment.duration ?? 0) / 1000;
      return {
        text: String(segment.text || '').trim(),
        start,
        duration,
        startSeconds: start,
        durationSeconds: duration,
      };
    })
    .filter((segment) => segment.text);
}

const sleepFor = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

// One attempt = at most two library calls (preferred language, then the ladder's pick),
// all under a single hard timeout.
async function attemptYoutubeTranscript(videoId, { signal, library, fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);

  let saw429 = false;
  let capturedTracks = null;
  const timedFetch = async (input, init = {}) => {
    const response = await fetchImpl(input, { ...init, signal: controller.signal });
    if (response?.status === 429) saw429 = true;
    // The InnerTube player response lists every caption track with its kind ("asr" = auto-generated).
    if (!capturedTracks && String(input).includes('/youtubei/')) {
      try {
        const data = await response.clone().json();
        const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        if (Array.isArray(tracks) && tracks.length > 0) capturedTracks = tracks;
      } catch { /* not JSON — the library handles it */ }
    }
    return response;
  };

  const fetchLang = async (lang) => toSegments(await library.fetchTranscript(videoId, { lang, fetch: timedFetch }));

  try {
    const preferred = 'iw';
    try {
      const segments = await fetchLang(preferred);
      if (segments.length > 0) {
        const track = (capturedTracks || []).find((t) => t.languageCode === preferred);
        return { ok: true, segments, lang: preferred, isGenerated: track ? track.kind === 'asr' : null, tracksCount: capturedTracks?.length ?? null };
      }
      return transcriptFailure(saw429 ? 'RATE_LIMITED' : 'NO_CAPTIONS');
    } catch (firstError) {
      if (controller.signal.aborted) throw firstError;
      const tracks = capturedTracks || languagesFromError(firstError);
      const pick = pickCaptionTrack(tracks.filter((t) => t.languageCode !== preferred));
      if (!pick) {
        return transcriptFailure(classifyTranscriptError(firstError, { saw429 }), { tracksCount: tracks.length });
      }
      const segments = await fetchLang(pick.languageCode);
      if (segments.length === 0) return transcriptFailure(saw429 ? 'RATE_LIMITED' : 'NO_CAPTIONS', { tracksCount: tracks.length });
      return {
        ok: true,
        segments,
        lang: pick.languageCode,
        isGenerated: capturedTracks ? pick.isGenerated : null,
        tracksCount: tracks.length,
      };
    }
  } catch (error) {
    return transcriptFailure(classifyTranscriptError(error, {
      saw429,
      timedOut,
      aborted: Boolean(signal?.aborted),
    }));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Stage 1. Retries only RATE_LIMITED / NETWORK, at most twice (2s, 6s), inside a total time budget.
 */
export async function fetchViaYoutubeTranscript(videoId, {
  signal,
  library = YoutubeTranscript,
  fetchImpl = globalThis.fetch,
  timeoutMs = STAGE1_ATTEMPT_TIMEOUT_MS,
  backoffMs = STAGE1_BACKOFF_MS,
  budgetMs = STAGE1_BUDGET_MS,
  sleep = sleepFor,
} = {}) {
  const startedAt = Date.now();
  let result = null;
  let tries = 0;
  for (let attempt = 0; attempt <= backoffMs.length; attempt += 1) {
    if (signal?.aborted) return transcriptFailure('ABORTED', { tries });
    tries += 1;
    result = await attemptYoutubeTranscript(videoId, { signal, library, fetchImpl, timeoutMs });
    if (result.ok || !RETRYABLE.has(result.code)) break;
    const wait = backoffMs[attempt];
    if (wait === undefined || Date.now() - startedAt + wait + timeoutMs > budgetMs) break;
    await sleep(wait, signal);
  }
  return { ...result, tries, source: 'youtube-transcript' };
}

// ─── Stage 2: yt-dlp ─────────────────────────────────────────────────────────

const exeName = (name) => (process.platform === 'win32' ? `${name}.exe` : name);
const isFile = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };

function findBelow(dir, file, depth) {
  if (isFile(path.join(dir, file))) return path.join(dir, file);
  if (depth <= 0) return null;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findBelow(path.join(dir, entry.name), file, depth - 1);
    if (found) return found;
  }
  return null;
}

// Order: env override -> PATH -> the user's winget packages (a dev server started before the
// install does not see the new PATH).
export function findExecutable(name, wingetPrefix, envVar) {
  const fromEnv = envVar && process.env[envVar];
  if (fromEnv && isFile(fromEnv)) return fromEnv;
  const file = exeName(name);
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (dir && isFile(path.join(dir, file))) return path.join(dir, file);
  }
  const packages = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  let entries = [];
  try { entries = fs.readdirSync(packages); } catch { return null; }
  for (const entry of entries.filter((item) => item.startsWith(wingetPrefix))) {
    const found = findBelow(path.join(packages, entry), file, 3);
    if (found) return found;
  }
  return null;
}

export function parseJson3Segments(jsonText) {
  let data;
  try { data = JSON.parse(jsonText); } catch { return []; }
  const events = Array.isArray(data?.events) ? data.events : [];
  return events.flatMap((event) => {
    const startMs = Number(event?.tStartMs);
    const durationMs = Number(event?.dDurationMs ?? 0);
    const text = (Array.isArray(event?.segs) ? event.segs : [])
      .map((seg) => seg?.utf8 || '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!Number.isFinite(startMs) || !text) return [];
    const start = startMs / 1000;
    const duration = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs / 1000 : 0;
    return [{ text, start, duration, startSeconds: start, durationSeconds: duration }];
  });
}

/**
 * Choose which downloaded subtitle file to use.
 * @param {string[]} fileNames e.g. ["abc.iw.json3", "abc.en.json3"]
 * @param {string[]} manualLangs languages that have a manually created track
 */
export function pickSubtitleFile(fileNames, manualLangs = []) {
  const tracks = (fileNames || [])
    .map((fileName) => {
      const match = fileName.match(/\.([A-Za-z0-9-]+)\.json3$/);
      return match ? { fileName, languageCode: match[1] } : null;
    })
    .filter(Boolean)
    .map((track) => ({ ...track, kind: manualLangs.includes(track.languageCode) ? undefined : 'asr' }));
  const pick = pickCaptionTrack(tracks);
  if (!pick) return null;
  const chosen = tracks.find((track) => track.languageCode === pick.languageCode);
  return { fileName: chosen.fileName, lang: pick.languageCode, isGenerated: pick.isGenerated };
}

export function classifyYtDlpStderr(stderr) {
  const text = String(stderr || '');
  if (/HTTP Error 429|Too Many Requests|rate.?limit/i.test(text)) return 'RATE_LIMITED';
  if (/Video unavailable|Private video|has been removed|This video is not available/i.test(text)) return 'VIDEO_UNAVAILABLE';
  if (/Sign in to confirm|not a bot/i.test(text)) return 'RATE_LIMITED';
  if (/getaddrinfo|Unable to download webpage|timed out|Connection (reset|refused)|urlopen error/i.test(text)) return 'NETWORK';
  return 'NO_CAPTIONS';
}

let activeYtDlp = 0;
const ytDlpWaiters = [];
function acquireYtDlpSlot() {
  if (activeYtDlp < MAX_CONCURRENT_YTDLP) { activeYtDlp += 1; return Promise.resolve(); }
  return new Promise((resolve) => ytDlpWaiters.push(resolve));
}
function releaseYtDlpSlot() {
  const next = ytDlpWaiters.shift();
  if (next) next(); // the slot passes straight to the next waiter
  else activeYtDlp -= 1;
}

function runProcess(file, args, { cwd, env, signal, timeoutMs }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(file, args, { cwd, env, windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout, stderr: String(error?.message || error), timedOut, aborted: false });
      return;
    }
    child.stdout.on('data', (chunk) => { if (stdout.length < 2_000_000) stdout += chunk; });
    child.stderr.on('data', (chunk) => { if (stderr.length < 200_000) stderr += chunk; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });
    const finish = (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve({ code, stdout, stderr, timedOut, aborted: Boolean(signal?.aborted) });
    };
    child.on('error', (error) => { stderr += String(error?.message || error); finish(-1); });
    child.on('close', finish);
  });
}

const MANUAL_SUB_LANGS = 'he,iw,en';
const AUTO_SUB_LANGS_FALLBACK = 'he-orig,iw-orig,en-orig';

/**
 * yt-dlp arguments for one subtitles-only run.
 * Manual and auto captions are requested in separate runs on purpose: a wildcard such as "iw.*"
 * also matches YouTube's machine-translated tracks ("iw-en"), which answer HTTP 429 and make
 * yt-dlp abort before writing any file (measured 2026-11-28).
 * @param {string} videoId
 * @param {{ auto?: boolean, langs?: string }} [options]
 */
export function ytDlpSubtitleArgs(videoId, { auto = false, langs = auto ? AUTO_SUB_LANGS_FALLBACK : MANUAL_SUB_LANGS } = {}) {
  return [
    '--skip-download', '--no-simulate', '--no-playlist', '--no-progress', '--no-warnings',
    auto ? '--write-auto-subs' : '--write-subs',
    '--sub-langs', langs,
    '--sub-format', 'json3',
    ...(auto ? [] : ['--print', '%(language)s']),
    '-o', '%(id)s',
    '--', `https://www.youtube.com/watch?v=${videoId}`,
  ];
}

// The original (not machine-translated) auto track is "<lang>-orig"; "<lang>" is the same track.
export function autoSubLangsFor(originalLanguage) {
  const lang = String(originalLanguage || '').trim();
  return /^[a-z]{2,3}(-[A-Za-z]+)?$/.test(lang) ? `${lang}-orig,${lang}` : AUTO_SUB_LANGS_FALLBACK;
}

function originalLanguageFromStdout(stdout) {
  const line = String(stdout || '').split(/\r?\n/).map((item) => item.trim()).find(Boolean);
  return line && line !== 'NA' ? line : null;
}

/** Stage 2. Subtitles only; a hard 60s limit; at most two yt-dlp processes at a time. */
export async function fetchViaYtDlp(videoId, { signal, timeoutMs = YTDLP_TIMEOUT_MS } = {}) {
  const ytdlp = findExecutable('yt-dlp', 'yt-dlp.yt-dlp_', 'YTDLP_PATH');
  if (!ytdlp) return { ...transcriptFailure('TOOL_MISSING'), source: 'yt-dlp' };

  // yt-dlp solves YouTube's player challenge with a JS runtime when one is on PATH.
  const deno = findExecutable('deno', 'DenoLand.Deno_', 'DENO_PATH');
  const env = deno
    ? { ...process.env, PATH: [path.dirname(deno), process.env.PATH || ''].join(path.delimiter) }
    : process.env;

  await acquireYtDlpSlot();
  let workDir = null;
  try {
    if (signal?.aborted) return { ...transcriptFailure('ABORTED'), source: 'yt-dlp' };
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ymd-subs-'));
    const deadline = Date.now() + timeoutMs; // one hard limit shared by both runs
    const listFiles = () => fs.readdirSync(workDir).filter((name) => name.endsWith('.json3'));

    // Run 1: manually created captions (he / iw / en). Also reports the video's original language.
    let run = await runProcess(ytdlp, ytDlpSubtitleArgs(videoId), { cwd: workDir, env, signal, timeoutMs });
    if (run.aborted) return { ...transcriptFailure('ABORTED'), source: 'yt-dlp' };
    if (run.timedOut) return { ...transcriptFailure('TIMEOUT'), source: 'yt-dlp' };
    let files = listFiles();
    const isGenerated = files.length === 0;

    // Run 2: the original auto-generated track, only when there is no manual one.
    if (isGenerated) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 1_000) return { ...transcriptFailure('TIMEOUT'), source: 'yt-dlp' };
      const firstStderr = run.stderr;
      run = await runProcess(
        ytdlp,
        ytDlpSubtitleArgs(videoId, { auto: true, langs: autoSubLangsFor(originalLanguageFromStdout(run.stdout)) }),
        { cwd: workDir, env, signal, timeoutMs: remainingMs },
      );
      if (run.aborted) return { ...transcriptFailure('ABORTED'), source: 'yt-dlp' };
      if (run.timedOut) return { ...transcriptFailure('TIMEOUT'), source: 'yt-dlp' };
      run.stderr = `${firstStderr}\n${run.stderr}`;
      files = listFiles();
    }

    // "<lang>-orig" and "<lang>" are the same auto track; either file is fine.
    const pick = pickSubtitleFile(files.map((name) => name.replace(/-orig(?=\.json3$)/, '')), isGenerated ? [] : ['he', 'iw', 'en']);
    if (!pick) {
      return { ...transcriptFailure(classifyYtDlpStderr(run.stderr)), source: 'yt-dlp' };
    }
    const fileName = files.find((name) => name.replace(/-orig(?=\.json3$)/, '') === pick.fileName);
    const segments = parseJson3Segments(fs.readFileSync(path.join(workDir, fileName), 'utf8'));
    if (segments.length === 0) return { ...transcriptFailure('NO_CAPTIONS'), source: 'yt-dlp' };
    return {
      ok: true,
      segments,
      lang: pick.lang,
      isGenerated,
      tracksCount: files.length,
      source: 'yt-dlp',
    };
  } catch (error) {
    return { ...transcriptFailure('UNKNOWN'), detail: String(error?.message || error).slice(0, 200), source: 'yt-dlp' };
  } finally {
    releaseYtDlpSlot();
    if (workDir) {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* temp dir cleanup is best effort */ }
    }
  }
}

const SERVER_STAGES = Object.freeze({
  'youtube-transcript': fetchViaYoutubeTranscript,
  'yt-dlp': fetchViaYtDlp,
});

/**
 * Run the server stages in order (or a single one when `stage` is given).
 * @returns {Promise<{ ok: boolean, attempts: object[], [key: string]: any }>}
 */
export async function runServerTranscriptLadder(videoId, { signal, stage = null, stages = SERVER_STAGES } = {}) {
  const ids = stage ? [stage] : Object.keys(stages);
  const attempts = [];
  let last = transcriptFailure('NO_CAPTIONS');
  for (const id of ids) {
    const run = stages[id];
    if (!run) return { ...transcriptFailure('UNKNOWN'), attempts };
    if (signal?.aborted) return { ...transcriptFailure('ABORTED'), attempts };
    const startedAt = Date.now();
    const result = await run(videoId, { signal });
    attempts.push({
      stage: id,
      status: result.ok ? 'ok' : 'error',
      ...(result.ok ? {} : { code: result.code }),
      ...(result.tries ? { tries: result.tries } : {}),
      ms: Date.now() - startedAt,
    });
    if (result.ok) return { ...result, attempts };
    if (result.code === 'ABORTED') return { ...result, attempts };
    // A rate limit on stage 1 is the reason the user most needs to see; keep it over a later generic miss.
    if (last.code !== 'RATE_LIMITED' || result.code === 'RATE_LIMITED') last = result;
  }
  return { ...last, attempts };
}

/** Connect-style handler for GET /api/youtube-transcript?v=ID[&stage=youtube-transcript|yt-dlp][&diagnostics=1] */
export function createTranscriptRequestHandler({ ladder = runServerTranscriptLadder, log = console.log } = {}) {
  return async function handleTranscriptRequest(req, res) {
    const sendJson = (status, body) => {
      if (res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(body));
    };

    const urlObj = new URL(req.url, 'http://localhost');
    const videoId = urlObj.searchParams.get('v');
    const stage = urlObj.searchParams.get('stage');
    if (!videoId) {
      sendJson(400, { error: 'MISSING_V', message: 'v query param required' });
      return;
    }
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      sendJson(400, { error: 'INVALID_V', message: 'v must be an 11-character YouTube video id' });
      return;
    }
    if (stage && !SERVER_STAGES[stage]) {
      sendJson(400, { error: 'INVALID_STAGE', message: 'stage must be youtube-transcript or yt-dlp' });
      return;
    }

    // Client gone (navigation, cancel button, timeout) -> stop the work instead of finishing it for nobody.
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });

    log(`[transcript-proxy] videoId=${videoId} stage=${stage || 'all'}`);
    const result = await ladder(videoId, { signal: controller.signal, stage });
    if (controller.signal.aborted) return;

    if (!result.ok) {
      log(`[transcript-proxy] FAILED videoId=${videoId} code=${result.code}`);
      sendJson(TRANSCRIPT_HTTP_STATUS[result.code] || 502, {
        ok: false,
        error: result.code,
        message: result.message,
        reason: result.message,
        attempts: result.attempts,
        diagnostics: { tracksCount: result.tracksCount ?? 0 },
      });
      return;
    }

    const body = result.segments.map((segment) => segment.text).join(' ');
    log(`[transcript-proxy] SUCCESS videoId=${videoId} source=${result.source} lang=${result.lang} segments=${result.segments.length}`);
    sendJson(200, {
      ok: true,
      body,
      segments: result.segments,
      lang: result.lang,
      language: result.lang,
      isGenerated: result.isGenerated ?? null,
      source: result.source,
      fetchedAt: new Date().toISOString(),
      attempts: result.attempts,
      diagnostics: { tracksCount: result.tracksCount ?? null },
    });
  };
}

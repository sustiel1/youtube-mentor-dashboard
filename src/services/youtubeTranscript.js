// YouTube captions / transcript (on-demand only)
// Dev: Vite proxies `/api/youtube-transcript` (no browser CORS). Prod: use stored
// `video.transcript` or cache from a prior dev fetch — otherwise returns null.

import { saveSegments, hasSegments } from '@/lib/localSegmentStore';
import {
  deleteTranscriptLocalCache,
  getTranscriptPersistenceDecision,
  readTranscriptLocalCache,
  TranscriptLocalStoragePersistenceError,
  writeTranscriptLocalCache,
} from '@/lib/persistence/transcriptLocalStorageStore';
import {
  APPLICATION_STORAGE_MODES,
  getApplicationStorageMode,
} from '@/lib/persistence/storageMode';
import {
  classifyTranscriptHttpFailure,
  createInFlightRegistry,
  runTranscriptWaterfall,
  runWithTimeout,
  TRANSCRIPT_ERROR_CODES,
  TRANSCRIPT_ERROR_LABELS,
} from '@/lib/transcript/transcriptWaterfall';
import { requestTranscriptFromExtension } from '@/lib/transcript/extensionBridge';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function getTranscriptStorageDiagnostics({
  env = import.meta.env,
  location = globalThis.location,
} = {}) {
  return getTranscriptPersistenceDecision({
    requestedBackend: getApplicationStorageMode({ env }),
    location,
  });
}

function assertLocalStorageTranscriptBackend() {
  const diagnostics = getTranscriptStorageDiagnostics();
  if (diagnostics.backend !== APPLICATION_STORAGE_MODES.LOCAL_STORAGE) {
    throw new TranscriptLocalStoragePersistenceError(
      `Backend התמלול שנבחר עבור ${diagnostics.origin || 'origin לא ידוע'} הוא ${diagnostics.backend}; לא בוצעה כתיבה ל-localStorage או ל-IndexedDB.`,
      { code: 'transcript-backend-not-localstorage', operation: 'select-backend' },
    );
  }
  return diagnostics;
}

function buildTranscriptFailure(reason, diagnostics = null, transcriptStatus = "unavailable", meta = null) {
  return {
    ok: false,
    reason,
    diagnostics,
    transcriptStatus,
    body: null,
    source: meta?.source || null,
    language: meta?.language || null,
    segments: [],
  };
}

export function validateTranscriptUsable(payload) {
  const segments = Array.isArray(payload?.segments) ? payload.segments.map(normalizeSegment).filter(Boolean) : [];
  const totalChars = segments.reduce((sum, segment) => sum + String(segment.text || '').length, 0);
  const timestampedCount = segments.filter((segment) => Number.isFinite(segment.startSeconds)).length;

  if (!Array.isArray(payload?.segments)) {
    return { ok: false, reason: "Transcript לא חזר כמערך segments", segments, totalChars, timestampedCount };
  }
  if (timestampedCount === 0) {
    return { ok: false, reason: "Transcript נמצא אבל חסרים timestamps", segments, totalChars, timestampedCount };
  }
  if (segments.length === 0) {
    return { ok: false, reason: "Transcript לא מכיל segments שמישים", segments, totalChars, timestampedCount };
  }

  // Partial is allowed: >= 3 timestamped+text segments
  const usablePartial = segments.length >= 3;
  const transcriptStatus = usablePartial ? (segments.length >= 10 && totalChars >= 800 ? "full" : "partial") : "partial";
  const transcriptQuality =
    segments.length >= 25 && totalChars >= 2500 ? "high"
    : segments.length >= 10 && totalChars >= 800 ? "medium"
    : "low";

  return { ok: true, reason: null, segments, totalChars, timestampedCount, transcriptStatus, transcriptQuality, usablePartial };
}

function normalizeSegment(segment) {
  const startSeconds = Number(segment?.startSeconds ?? segment?.start ?? 0);
  const durationSeconds = Number(segment?.durationSeconds ?? segment?.duration ?? segment?.dur ?? 0);
  const text = String(segment?.text || '').trim();
  if (!Number.isFinite(startSeconds) || !text) return null;
  return {
    text,
    startSeconds,
    durationSeconds: Number.isFinite(durationSeconds) && durationSeconds >= 0 ? durationSeconds : 0,
    start: startSeconds,
  };
}

/**
 * Whether we already have a cached transcript body for this video (24h).
 * @param {string} videoId
 */
export function hasTranscript(videoId) {
  if (!videoId) return false;
  return Boolean(readTranscriptLocalCache(videoId, { maxAgeMs: CACHE_TTL_MS }));
}

/**
 * Parse YouTube srv3 XML or WEBVTT into timed segments.
 * @param {string|{body?: string, segments?: Array, lang?: string}|null} rawTranscript
 * @returns {{ lines: { text: string, startSeconds: number, durationSeconds: number, start: number }[], segments: { text: string, startSeconds: number, durationSeconds: number, start: number }[], lang: string|null }}
 */
export function parseTranscript(rawTranscript) {
  if (!rawTranscript) return { lines: [], segments: [], lang: null };

  if (typeof rawTranscript === 'object') {
    const segments = Array.isArray(rawTranscript.segments)
      ? rawTranscript.segments.map(normalizeSegment).filter(Boolean)
      : [];
    if (segments.length > 0) {
      return {
        lines: segments,
        segments,
        lang: rawTranscript.lang || null,
      };
    }
    if (typeof rawTranscript.body === 'string') {
      return parseTranscript(rawTranscript.body);
    }
    return { lines: [], segments: [], lang: rawTranscript.lang || null };
  }

  if (typeof rawTranscript !== 'string') return { lines: [], segments: [], lang: null };
  const trimmed = rawTranscript.trim();
  if (trimmed.startsWith('{') && trimmed.includes('"events"')) return parseJson3(trimmed);
  if (trimmed.startsWith('WEBVTT')) return parseWebVtt(trimmed);
  return parseSrv3Xml(trimmed);
}

function parseJson3(jsonText) {
  try {
    const data = JSON.parse(jsonText);
    const lines = Array.isArray(data?.events)
      ? data.events.flatMap((event) => {
          const startMs = Number(event?.tStartMs);
          const durationMs = Number(event?.dDurationMs ?? 0);
          const segments = Array.isArray(event?.segs) ? event.segs : [];
          const text = segments.map((segment) => segment?.utf8 || '').join('').replace(/\s+/g, ' ').trim();
          if (!Number.isFinite(startMs) || !text) return [];
          return [{
            text,
            startSeconds: startMs / 1000,
            durationSeconds: Number.isFinite(durationMs) && durationMs >= 0 ? durationMs / 1000 : 0,
            start: startMs / 1000,
          }];
        })
      : [];
    return { lines, segments: lines, lang: null };
  } catch {
    return { lines: [], segments: [], lang: null };
  }
}

function parseSrv3Xml(xml) {
  const lines = [];
  const seen = new Set();
  const re = /<text\s+start="([\d.]+)"(?:\s+dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const startSeconds = parseFloat(m[1]);
    const durationSeconds = parseFloat(m[2] || '0');
    const text = (m[3] || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
    if (!Number.isFinite(startSeconds) || !text) continue;
    const key = `${startSeconds}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push({
      text,
      startSeconds,
      durationSeconds: Number.isFinite(durationSeconds) && durationSeconds >= 0 ? durationSeconds : 0,
      start: startSeconds,
    });
  }

  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  while ((m = pRe.exec(xml)) !== null) {
    const attrs = m[1] || '';
    const body = m[2] || '';
    const startMatch = attrs.match(/\b(?:t|start)="([\d.]+)"/i);
    const durMatch = attrs.match(/\b(?:d|dur)="([\d.]+)"/i);
    const rawStart = startMatch?.[1];
    const rawDuration = durMatch?.[1];
    const startSeconds = Number(rawStart) / (String(rawStart).includes('.') ? 1 : 1000);
    const durationSeconds = Number(rawDuration) / (String(rawDuration).includes('.') ? 1 : 1000);
    const text = (body || '')
      .replace(/<s\b[^>]*>/gi, '')
      .replace(/<\/s>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
    if (!Number.isFinite(startSeconds) || !text) continue;
    const key = `${startSeconds}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push({
      text,
      startSeconds,
      durationSeconds: Number.isFinite(durationSeconds) && durationSeconds >= 0 ? durationSeconds : 0,
      start: startSeconds,
    });
  }

  lines.sort((a, b) => a.startSeconds - b.startSeconds);
  return { lines, segments: lines, lang: null };
}

function parseWebVtt(vtt) {
  const lines = [];
  const blocks = vtt.split(/\n\n+/);
  const tsRe = /^(\d{1,2}:\d{2}:\d{2}\.\d{3})\s+-->\s+(\d{1,2}:\d{2}:\d{2}\.\d{3})/;
  for (const block of blocks) {
    const rows = block.split('\n').filter(Boolean);
    if (!rows.length) continue;
    let i = 0;
    if (/^\d+$/.test(rows[0])) i = 1;
    if (i >= rows.length) continue;
    const tm = rows[i].match(tsRe);
    if (!tm) continue;
    const start = parseVttTime(tm[1]);
    const end = parseVttTime(tm[2]);
    const text = rows.slice(i + 1).join(' ').replace(/\s+/g, ' ').trim();
    if (Number.isFinite(start) && text) {
      lines.push({
        text,
        startSeconds: start,
        durationSeconds: Number.isFinite(end) && end >= start ? end - start : 0,
        start,
      });
    }
  }
  return { lines, segments: lines, lang: null };
}

function parseVttTime(s) {
  const p = s.split(':');
  if (p.length !== 3) return NaN;
  const h = parseInt(p[0], 10);
  const m = parseInt(p[1], 10);
  const sec = parseFloat(p[2]);
  if ([h, m, sec].some((x) => Number.isNaN(x))) return NaN;
  return h * 3600 + m * 60 + sec;
}

export function clearTranscriptCache(videoId) {
  try {
    return deleteTranscriptLocalCache(videoId);
  } catch {
    return false;
  }
}

// ─── Free transcript waterfall ───────────────────────────────────────────────
// Order: local cache -> youtube-transcript -> yt-dlp -> browser extension -> manual paste.
// Every stage is free. When all of them miss, the caller shows the manual-paste state;
// nothing here ever falls back to a paid AI provider.
const STAGE_TIMEOUTS_MS = Object.freeze({
  'youtube-transcript': 50_000, // server budget is 45s (20s per attempt, at most 2 retries)
  'yt-dlp': 70_000, // server kills the child process at 60s
  extension: 15_000,
});
const DIAGNOSTICS_TIMEOUT_MS = 115_000; // both server stages in one request

const transcriptInFlight = createInFlightRegistry();

const NO_TRANSCRIPT_CODES = new Set([
  TRANSCRIPT_ERROR_CODES.NO_CAPTIONS,
  TRANSCRIPT_ERROR_CODES.DISABLED,
  TRANSCRIPT_ERROR_CODES.VIDEO_UNAVAILABLE,
  TRANSCRIPT_ERROR_CODES.TOOL_MISSING,
]);

async function fetchServerTranscriptStage(videoId, stage, signal) {
  let res;
  try {
    res = await fetch(`/api/youtube-transcript?v=${encodeURIComponent(videoId)}&stage=${stage}`, { signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return { status: 'error', code: TRANSCRIPT_ERROR_CODES.NETWORK, message: TRANSCRIPT_ERROR_LABELS.NETWORK };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const failure = classifyTranscriptHttpFailure(res.status, data);
    return { status: NO_TRANSCRIPT_CODES.has(failure.code) ? 'miss' : 'error', ...failure };
  }
  const parsed = parseTranscript(data);
  const body = typeof data.body === 'string' ? data.body : '';
  if (parsed.lines.length === 0 && body.length <= 20) {
    return { status: 'miss', code: TRANSCRIPT_ERROR_CODES.NO_CAPTIONS, message: TRANSCRIPT_ERROR_LABELS.NO_CAPTIONS };
  }
  return {
    status: 'ok',
    payload: {
      body,
      lang: data.lang || null,
      isGenerated: typeof data.isGenerated === 'boolean' ? data.isGenerated : null,
      segments: parsed.lines,
    },
  };
}

function buildTranscriptStages() {
  return [
    {
      id: 'cache',
      run: async ({ videoId }) => {
        const cached = readTranscriptLocalCache(videoId, { maxAgeMs: CACHE_TTL_MS });
        if (!cached) return { status: 'miss' };
        return {
          status: 'ok',
          payload: {
            body: cached.body,
            lang: cached.lang || null,
            isGenerated: null,
            segments: parseTranscript(cached).lines,
            fetchedAt: cached.fetchedAt,
          },
        };
      },
    },
    {
      id: 'youtube-transcript',
      timeoutMs: STAGE_TIMEOUTS_MS['youtube-transcript'],
      run: ({ videoId, signal }) => fetchServerTranscriptStage(videoId, 'youtube-transcript', signal),
    },
    {
      id: 'yt-dlp',
      timeoutMs: STAGE_TIMEOUTS_MS['yt-dlp'],
      run: ({ videoId, signal }) => fetchServerTranscriptStage(videoId, 'yt-dlp', signal),
    },
    {
      id: 'extension',
      timeoutMs: STAGE_TIMEOUTS_MS.extension,
      run: async ({ videoId, signal }) => {
        const outcome = await requestTranscriptFromExtension(videoId, { signal });
        if (outcome.status !== 'ok') return outcome;
        const segments = outcome.payload.segments.map(normalizeSegment).filter(Boolean);
        if (segments.length === 0) return { status: 'miss', code: TRANSCRIPT_ERROR_CODES.NO_CAPTIONS };
        return {
          status: 'ok',
          payload: { ...outcome.payload, segments, body: segments.map((segment) => segment.text).join(' ') },
        };
      },
    },
  ];
}

/**
 * Run the free waterfall for one video.
 * A second call for the same video while one is in flight returns the SAME promise (no duplicate request).
 *
 * @param {string} videoId
 * @param {{ signal?: AbortSignal, onStage?: (event: { stage: string, status: string, code?: string }) => void }} [options]
 * @returns {Promise<{ ok: true, source: string, payload: object, attempts: object[] } |
 *   { ok: false, needsManual: boolean, aborted?: boolean, code: string, message: string, attempts: object[] }>}
 */
export async function fetchTranscriptWaterfall(videoId, { signal, onStage } = {}) {
  if (!videoId) {
    return { ok: false, needsManual: false, code: TRANSCRIPT_ERROR_CODES.UNKNOWN, message: 'חסר מזהה סרטון', attempts: [] };
  }
  const storageDiagnostics = assertLocalStorageTranscriptBackend();
  if (import.meta.env.DEV) {
    console.info('[transcript-storage] selected', storageDiagnostics);
  }

  return transcriptInFlight.run(videoId, async () => {
    const result = await runTranscriptWaterfall({ videoId, stages: buildTranscriptStages(), signal, onStage });
    if (import.meta.env.DEV) {
      console.info(`[transcript] waterfall videoId=${videoId} ok=${result.ok} source=${result.source || 'none'} code=${result.code || 'none'}`);
    }
    if (!result.ok) return result;

    const { body, lang, isGenerated, segments } = result.payload;
    if (result.source === 'cache') {
      if (!hasSegments(videoId) && segments.length > 0) saveSegments(videoId, segments);
      return {
        ...result,
        payload: {
          body,
          lang,
          isGenerated,
          segments,
          fetchedAt: result.payload.fetchedAt,
          source: 'cache',
          persistence: { ok: true, storage: 'localStorage', status: 'existing-verified' },
        },
      };
    }

    const fetchedAt = new Date().toISOString();
    // A persistence failure is thrown on purpose: a transcript that was not saved is not reported as success.
    const persistence = writeTranscriptLocalCache(videoId, { body, lang, segments, fetchedAt, source: result.source });
    if (segments.length > 0) saveSegments(videoId, segments);
    return {
      ...result,
      payload: { body, lang, isGenerated, segments, fetchedAt, source: result.source, persistence },
    };
  });
}

/**
 * Transcript payload via the free waterfall, or null when no free source has one.
 * @param {string} videoId
 * @param {{ signal?: AbortSignal, onStage?: Function }} [options]
 */
export async function fetchTranscriptPayload(videoId, options = {}) {
  if (!videoId) return null;
  const result = await fetchTranscriptWaterfall(videoId, options);
  return result.ok ? result.payload : null;
}

/**
 * Fetch raw timedtext (srv3 XML) via dev proxy, or from local cache.
 * Does not run automatically.
 *
 * @param {string} videoId
 * @returns {Promise<string|null>}
 */
export async function fetchTranscript(videoId) {
  const payload = await fetchTranscriptPayload(videoId);
  return payload?.body || null;
}

export async function fetchTranscriptDiagnostics(videoId, { signal } = {}) {
  if (!videoId) return buildTranscriptFailure("Missing videoId");
  console.log("[transcript] videoId", videoId);

  try {
    // Hard timeout + cancellation: a hanging proxy request can no longer block the analysis flow.
    const { res, data } = await runWithTimeout(async (requestSignal) => {
      const response = await fetch(`/api/youtube-transcript?v=${encodeURIComponent(videoId)}&diagnostics=1`, { signal: requestSignal });
      return { res: response, data: await response.json().catch(() => ({})) };
    }, { timeoutMs: DIAGNOSTICS_TIMEOUT_MS, signal });
    const diagnostics = data?.diagnostics || null;

    if (import.meta.env.DEV) {
      console.log("[transcript] caption tracks found", diagnostics?.tracksCount ?? 0);
    }

    if (!res.ok || !data?.ok) {
      const reason = data?.reason || data?.message || data?.error || `HTTP ${res.status}`;
      console.error("[transcript] failed reason", reason);
      return buildTranscriptFailure(reason, diagnostics, "none", {
        source: data?.source || "youtube",
        language: data?.language || data?.lang || null,
      });
    }

    const segments = Array.isArray(data?.segments) ? data.segments.map(normalizeSegment).filter(Boolean) : [];
    console.log("[transcript] result segments", segments.length);
    console.log("[transcript] usable transcript length", segments.reduce((sum, segment) => sum + String(segment?.text || '').length, 0));
    return {
      ok: true,
      source: data.source || null,
      language: data.language || data.lang || null,
      body: typeof data.body === "string" ? data.body : null,
      segments,
      diagnostics,
      transcriptStatus: null,
      transcriptQuality: null,
    };
  } catch (error) {
    const reason = error?.code === TRANSCRIPT_ERROR_CODES.TIMEOUT
      ? "בדיקת התמלול חרגה ממגבלת הזמן"
      : error?.code === TRANSCRIPT_ERROR_CODES.ABORTED
        ? "בדיקת התמלול בוטלה"
        : "שגיאת רשת או proxy בבדיקת transcript";
    console.error("[transcript] failed reason", reason);
    return buildTranscriptFailure(reason, null, "none");
  }
}

export async function getBestTranscript(videoId, options = {}) {
  const result = await fetchTranscriptDiagnostics(videoId, options);
  if (!result.ok) return result;

  const validation = validateTranscriptUsable(result);
  if (!validation.ok) {
    console.error("[transcript] failed reason", validation.reason);
    return buildTranscriptFailure(validation.reason, result.diagnostics, "none", {
      source: result?.source || "youtube",
      language: result?.language || null,
    });
  }

  console.log("[transcript] status", validation.transcriptStatus);
  return {
    ...result,
    ok: true,
    segments: validation.segments,
    transcriptStatus: validation.transcriptStatus,
    transcriptQuality: validation.transcriptQuality,
  };
}

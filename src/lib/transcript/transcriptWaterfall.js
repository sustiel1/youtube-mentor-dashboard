// Free-only transcript waterfall (AUDIT_BLUEPRINT §3.2).
// Pure orchestration: no React, no storage, no fetch of its own — every stage is injected.
// Fixed order: cache -> youtube-transcript -> yt-dlp -> extension -> manual.
// No stage may call a paid AI provider; "manual" is the terminal state, never an AI fallback.

export const TRANSCRIPT_STAGE_ORDER = Object.freeze([
  'cache',
  'youtube-transcript',
  'yt-dlp',
  'extension',
  'manual',
]);

export const TRANSCRIPT_STAGE_LABELS = Object.freeze({
  cache: 'מטמון מקומי',
  'youtube-transcript': 'כתוביות YouTube',
  'yt-dlp': 'yt-dlp',
  extension: 'תוסף דפדפן',
  manual: 'הדבקה ידנית',
});

export const TRANSCRIPT_ERROR_CODES = Object.freeze({
  NO_CAPTIONS: 'NO_CAPTIONS',
  DISABLED: 'DISABLED',
  RATE_LIMITED: 'RATE_LIMITED',
  NETWORK: 'NETWORK',
  TIMEOUT: 'TIMEOUT',
  VIDEO_UNAVAILABLE: 'VIDEO_UNAVAILABLE',
  TOOL_MISSING: 'TOOL_MISSING',
  NOT_INSTALLED: 'NOT_INSTALLED',
  ABORTED: 'ABORTED',
  UNKNOWN: 'UNKNOWN',
});

export const TRANSCRIPT_ERROR_LABELS = Object.freeze({
  NO_CAPTIONS: 'אין כתוביות לסרטון',
  DISABLED: 'הכתוביות כבויות בסרטון',
  RATE_LIMITED: 'YouTube הגביל את קצב הבקשות',
  NETWORK: 'שגיאת רשת',
  TIMEOUT: 'הבקשה חרגה ממגבלת הזמן',
  VIDEO_UNAVAILABLE: 'הסרטון אינו זמין',
  TOOL_MISSING: 'הכלי אינו מותקן',
  NOT_INSTALLED: 'התוסף אינו מותקן',
  ABORTED: 'הפעולה בוטלה',
  UNKNOWN: 'שגיאה לא מזוהה',
});

export class TranscriptAbortError extends Error {
  constructor(message = 'הפעולה בוטלה') {
    super(message);
    this.name = 'AbortError';
    this.code = TRANSCRIPT_ERROR_CODES.ABORTED;
  }
}

function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === TRANSCRIPT_ERROR_CODES.ABORTED;
}

/**
 * Run `task(signal)` with a hard timeout. The task receives a signal that aborts on
 * timeout OR when the caller's signal aborts, so the underlying request is cancelled
 * rather than left running.
 */
export async function runWithTimeout(task, { timeoutMs, signal } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  if (signal?.aborted) throw new TranscriptAbortError();
  signal?.addEventListener('abort', onOuterAbort, { once: true });
  const timer = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs)
    : null;
  try {
    return await task(controller.signal);
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error('הבקשה חרגה ממגבלת הזמן');
      timeoutError.code = TRANSCRIPT_ERROR_CODES.TIMEOUT;
      throw timeoutError;
    }
    if (signal?.aborted || isAbortError(error)) throw new TranscriptAbortError();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

/**
 * @typedef {{ id: string, timeoutMs?: number,
 *   run: (ctx: { videoId: string, signal: AbortSignal }) => Promise<
 *     { status: 'ok', payload: object } |
 *     { status: 'miss' | 'skipped' | 'error', code?: string, message?: string }> }} TranscriptStage
 */

/**
 * Walk the stages in order and stop at the first one that returns a transcript.
 * A stage that throws is isolated: it is recorded as an error and the next stage runs.
 * An abort stops the whole waterfall immediately.
 *
 * @param {{ videoId: string, stages: TranscriptStage[], signal?: AbortSignal,
 *   onStage?: (event: { stage: string, status: string, code?: string, message?: string }) => void }} options
 */
export async function runTranscriptWaterfall({ videoId, stages, signal, onStage } = {}) {
  const attempts = [];
  const emit = (event) => { try { onStage?.(event); } catch { /* listener errors never break the run */ } };

  if (!videoId) {
    return { ok: false, needsManual: false, code: TRANSCRIPT_ERROR_CODES.UNKNOWN, message: 'חסר מזהה סרטון', attempts };
  }

  const ordered = [...(stages || [])].sort(
    (a, b) => TRANSCRIPT_STAGE_ORDER.indexOf(a.id) - TRANSCRIPT_STAGE_ORDER.indexOf(b.id),
  );

  for (const stage of ordered) {
    if (stage.id === 'manual') continue; // terminal state, never "run"
    if (signal?.aborted) {
      return { ok: false, aborted: true, needsManual: false, code: TRANSCRIPT_ERROR_CODES.ABORTED, message: TRANSCRIPT_ERROR_LABELS.ABORTED, attempts };
    }
    emit({ stage: stage.id, status: 'running' });
    const startedAt = Date.now();
    let outcome;
    try {
      outcome = await runWithTimeout(
        (stageSignal) => stage.run({ videoId, signal: stageSignal }),
        { timeoutMs: stage.timeoutMs, signal },
      );
    } catch (error) {
      if (isAbortError(error)) {
        attempts.push({ stage: stage.id, status: 'aborted', code: TRANSCRIPT_ERROR_CODES.ABORTED, ms: Date.now() - startedAt });
        emit({ stage: stage.id, status: 'aborted', code: TRANSCRIPT_ERROR_CODES.ABORTED });
        return { ok: false, aborted: true, needsManual: false, code: TRANSCRIPT_ERROR_CODES.ABORTED, message: TRANSCRIPT_ERROR_LABELS.ABORTED, attempts };
      }
      outcome = {
        status: 'error',
        code: error?.code || TRANSCRIPT_ERROR_CODES.UNKNOWN,
        message: error?.message || TRANSCRIPT_ERROR_LABELS.UNKNOWN,
      };
    }

    const status = outcome?.status || 'error';
    const attempt = { stage: stage.id, status, ms: Date.now() - startedAt };
    if (outcome?.code) attempt.code = outcome.code;
    if (outcome?.message) attempt.message = outcome.message;
    attempts.push(attempt);
    emit({ stage: stage.id, status, code: outcome?.code, message: outcome?.message });

    if (status === 'ok' && outcome.payload) {
      return { ok: true, source: stage.id, payload: outcome.payload, attempts };
    }
  }

  // Every free stage is exhausted. The only next step is a manual paste by the user.
  const code = pickFinalCode(attempts);
  emit({ stage: 'manual', status: 'required', code });
  return {
    ok: false,
    needsManual: true,
    code,
    message: TRANSCRIPT_ERROR_LABELS[code],
    attempts,
  };
}

// The most informative reason wins: a rate limit or a network failure means "try again later",
// which matters more to the user than a later stage simply being unavailable.
const FINAL_CODE_PRIORITY = [
  TRANSCRIPT_ERROR_CODES.RATE_LIMITED,
  TRANSCRIPT_ERROR_CODES.VIDEO_UNAVAILABLE,
  TRANSCRIPT_ERROR_CODES.DISABLED,
  TRANSCRIPT_ERROR_CODES.NO_CAPTIONS,
  TRANSCRIPT_ERROR_CODES.TIMEOUT,
  TRANSCRIPT_ERROR_CODES.NETWORK,
];

function pickFinalCode(attempts) {
  const codes = new Set(attempts.map((a) => a.code).filter(Boolean));
  return FINAL_CODE_PRIORITY.find((code) => codes.has(code)) || TRANSCRIPT_ERROR_CODES.NO_CAPTIONS;
}

/**
 * In-flight lock keyed by an id: a second call for the same key while the first is still
 * running returns the SAME promise instead of starting a duplicate request.
 */
export function createInFlightRegistry() {
  const inFlight = new Map();
  return {
    has: (key) => inFlight.has(key),
    size: () => inFlight.size,
    run(key, task) {
      const existing = inFlight.get(key);
      if (existing) return existing;
      const promise = Promise.resolve()
        .then(task)
        .finally(() => { inFlight.delete(key); });
      inFlight.set(key, promise);
      return promise;
    },
  };
}

/** Map an HTTP response from the local transcript endpoint to a stage outcome. */
export function classifyTranscriptHttpFailure(status, data = {}) {
  const declared = typeof data?.error === 'string' ? data.error : '';
  if (TRANSCRIPT_ERROR_CODES[declared]) {
    return { code: declared, message: data?.message || TRANSCRIPT_ERROR_LABELS[declared] };
  }
  if (declared === 'NO_TRANSCRIPT') {
    return { code: TRANSCRIPT_ERROR_CODES.NO_CAPTIONS, message: TRANSCRIPT_ERROR_LABELS.NO_CAPTIONS };
  }
  if (status === 429) return { code: TRANSCRIPT_ERROR_CODES.RATE_LIMITED, message: TRANSCRIPT_ERROR_LABELS.RATE_LIMITED };
  if (status === 404) return { code: TRANSCRIPT_ERROR_CODES.NO_CAPTIONS, message: TRANSCRIPT_ERROR_LABELS.NO_CAPTIONS };
  if (status === 504) return { code: TRANSCRIPT_ERROR_CODES.TIMEOUT, message: TRANSCRIPT_ERROR_LABELS.TIMEOUT };
  return { code: TRANSCRIPT_ERROR_CODES.NETWORK, message: data?.message || `HTTP ${status}` };
}

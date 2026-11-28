// Stage 3 of the free transcript waterfall: an optional browser extension that reads the caption
// track inside the user's own YouTube session. The extension itself is not part of this repo yet
// (AUDIT_BLUEPRINT task 3.7); this is the page-side contract it must implement.
//
// Contract:
//   presence  — the content script sets  <html data-ymd-transcript-extension="1">
//   request   — window.postMessage({ source: 'ymd-app', type: 'YMD_TRANSCRIPT_REQUEST', requestId, videoId })
//   response  — window.postMessage({ source: 'ymd-extension', type: 'YMD_TRANSCRIPT_RESPONSE', requestId,
//                 ok: boolean, segments?: [{ text, startSeconds, durationSeconds }], lang?, isGenerated?, error? })
// When no extension is present the stage is skipped immediately — it never waits and never falls back to AI.

export const EXTENSION_PRESENCE_ATTRIBUTE = 'data-ymd-transcript-extension';
export const EXTENSION_REQUEST_TYPE = 'YMD_TRANSCRIPT_REQUEST';
export const EXTENSION_RESPONSE_TYPE = 'YMD_TRANSCRIPT_RESPONSE';

export function isTranscriptExtensionInstalled(doc = globalThis.document) {
  return Boolean(doc?.documentElement?.hasAttribute?.(EXTENSION_PRESENCE_ATTRIBUTE));
}

let requestCounter = 0;

/**
 * @returns {Promise<{ status: 'ok', payload: object } | { status: 'skipped' | 'miss', code: string, message?: string }>}
 */
export function requestTranscriptFromExtension(videoId, { signal, win = globalThis.window } = {}) {
  if (!win || !isTranscriptExtensionInstalled(win.document)) {
    return Promise.resolve({ status: 'skipped', code: 'NOT_INSTALLED' });
  }

  requestCounter += 1;
  const requestId = `ymd-tx-${Date.now()}-${requestCounter}`;

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      win.removeEventListener('message', onMessage);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    };
    const onMessage = (event) => {
      if (event.source !== win || event.origin !== win.location.origin) return;
      const data = event.data;
      if (data?.source !== 'ymd-extension' || data?.type !== EXTENSION_RESPONSE_TYPE || data?.requestId !== requestId) return;
      cleanup();
      const segments = Array.isArray(data.segments) ? data.segments : [];
      if (!data.ok || segments.length === 0) {
        resolve({ status: 'miss', code: 'NO_CAPTIONS', message: typeof data.error === 'string' ? data.error : undefined });
        return;
      }
      resolve({
        status: 'ok',
        payload: {
          segments,
          lang: typeof data.lang === 'string' ? data.lang : null,
          isGenerated: typeof data.isGenerated === 'boolean' ? data.isGenerated : null,
        },
      });
    };
    win.addEventListener('message', onMessage);
    signal?.addEventListener('abort', onAbort, { once: true });
    win.postMessage({ source: 'ymd-app', type: EXTENSION_REQUEST_TYPE, requestId, videoId }, win.location.origin);
  });
}

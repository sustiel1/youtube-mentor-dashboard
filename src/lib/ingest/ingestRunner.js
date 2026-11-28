// Stage A of the bulk pipeline (AUDIT_BLUEPRINT §3.3): for every queued video, fetch metadata and a
// FREE transcript. Concurrency 2, one try/catch per item, one run at a time.
// There is deliberately no summarization step here: AI summaries start only from an explicit button.
import { INGEST_STATES } from './ingestQueueStore.js';

export const INGEST_CONCURRENCY = 2;

let ownerCounter = 0;
export function createRunOwnerId() {
  ownerCounter += 1;
  return `run-${Date.now()}-${ownerCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * @param {{
 *   store: ReturnType<import('./ingestQueueStore.js').createIngestQueueStore>,
 *   ensureVideo: (item: object, ctx: { signal?: AbortSignal }) => Promise<{ videoRecordId: string, title?: string, channelTitle?: string }>,
 *   fetchTranscript: (item: object, ctx: { signal?: AbortSignal, onStage: Function }) => Promise<object>,
 *   signal?: AbortSignal,
 *   concurrency?: number,
 *   owner?: string,
 * }} options
 * @returns {Promise<{ started: boolean, reason?: string, processed: number, ok: number, failed: number, aborted: boolean }>}
 */
export async function runIngestQueue({
  store,
  ensureVideo,
  fetchTranscript,
  signal,
  concurrency = INGEST_CONCURRENCY,
  owner = createRunOwnerId(),
}) {
  const summary = { started: false, processed: 0, ok: 0, failed: 0, aborted: false };
  if (!store.acquireRunLock(owner)) return { ...summary, reason: 'RUNNING' };
  summary.started = true;

  try {
    store.recoverInterrupted();
    const pending = store.list().filter((item) => item.state === INGEST_STATES.QUEUED);
    let cursor = 0;

    const processItem = async (item) => {
      store.heartbeat(owner);
      store.update(item.id, {
        state: INGEST_STATES.FETCHING,
        stage: 'metadata',
        error: null,
        attempts: (item.attempts || 0) + 1,
      });
      const video = await ensureVideo(item, { signal });
      store.update(item.id, {
        videoRecordId: video.videoRecordId,
        title: video.title || '',
        channelTitle: video.channelTitle || '',
      });

      const result = await fetchTranscript({ ...item, videoRecordId: video.videoRecordId }, {
        signal,
        onStage: (event) => {
          store.heartbeat(owner);
          if (event?.status === 'running') store.update(item.id, { stage: event.stage });
        },
      });

      if (result?.aborted) {
        store.update(item.id, { state: INGEST_STATES.QUEUED, stage: null });
        return 'aborted';
      }
      if (result?.ok) {
        store.update(item.id, {
          state: INGEST_STATES.TRANSCRIPT_OK,
          stage: null,
          transcript: {
            status: 'ok',
            source: result.source || null,
            lang: result.payload?.lang || null,
            isGenerated: result.payload?.isGenerated ?? null,
            quality: result.quality || null,
            segments: Array.isArray(result.payload?.segments) ? result.payload.segments.length : 0,
          },
        });
        return 'ok';
      }
      store.update(item.id, {
        state: INGEST_STATES.TRANSCRIPT_FAILED,
        stage: null,
        transcript: { status: result?.code || 'UNKNOWN' },
        error: result?.message || 'לא נמצא תמלול חינמי',
      });
      return 'failed';
    };

    const worker = async () => {
      while (cursor < pending.length) {
        if (signal?.aborted) { summary.aborted = true; return; }
        const item = pending[cursor];
        cursor += 1;
        let outcome;
        try {
          outcome = await processItem(item);
        } catch (error) {
          // Per-item isolation: one broken video is recorded and skipped; the queue keeps going.
          if (signal?.aborted || error?.name === 'AbortError') {
            try { store.update(item.id, { state: INGEST_STATES.QUEUED, stage: null }); } catch { /* reported by the next read */ }
            outcome = 'aborted';
          } else {
            try {
              store.update(item.id, {
                state: INGEST_STATES.FAILED,
                stage: null,
                error: error?.message || 'שגיאה לא מזוהה',
              });
            } catch { /* storage itself failed — the run summary still counts the item as failed */ }
            outcome = 'failed';
          }
        }
        if (outcome === 'aborted') { summary.aborted = true; return; }
        summary.processed += 1;
        if (outcome === 'ok') summary.ok += 1;
        else summary.failed += 1;
      }
    };

    const workers = Math.max(1, Math.min(concurrency, pending.length));
    await Promise.all(Array.from({ length: workers }, worker));
    return summary;
  } finally {
    store.releaseRunLock(owner);
  }
}

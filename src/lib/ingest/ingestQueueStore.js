// Bulk ingest queue (AUDIT_BLUEPRINT §3.3) — interim localStorage store `ymd_ingest_queue_v1`.
// Idempotency key = the YouTube video id: adding the same video twice keeps one item.
// A run lock (RUNNING + heartbeat) stops two runs — two tabs, a double click, a refresh mid-run —
// from processing the same queue at the same time.

export const INGEST_QUEUE_KEY = 'ymd_ingest_queue_v1';
export const INGEST_RUN_LOCK_KEY = 'ymd_ingest_run_lock_v1';
export const INGEST_QUEUE_EVENT = 'ymd-ingest-queue-updated';

export const INGEST_STATES = Object.freeze({
  QUEUED: 'queued',
  FETCHING: 'fetching',
  TRANSCRIPT_OK: 'transcript_ok',
  TRANSCRIPT_FAILED: 'transcript_failed',
  SUMMARIZED: 'summarized',
  FAILED: 'failed',
});

// A lock with no heartbeat for this long belongs to a run that died (closed tab, crash).
// One item can legitimately take ~135s (50s + 70s + 15s stage timeouts), and every stage
// transition refreshes the heartbeat.
export const RUN_LOCK_STALE_MS = 180_000;

export const itemIdForVideo = (videoId) => `yt:${videoId}`;

export class IngestQueueStorageError extends Error {
  constructor(message, { quotaExceeded = false, cause } = {}) {
    super(message);
    this.name = 'IngestQueueStorageError';
    this.quotaExceeded = quotaExceeded;
    this.cause = cause;
  }
}

function isQuotaExceeded(error) {
  return error?.name === 'QuotaExceededError' || error?.code === 22 || error?.code === 1014;
}

export function createIngestQueueStore({
  storage = globalThis.localStorage,
  now = () => Date.now(),
  notify = () => {
    try { globalThis.window?.dispatchEvent(new CustomEvent(INGEST_QUEUE_EVENT)); } catch { /* non-browser env */ }
  },
} = {}) {
  function read() {
    let raw;
    try { raw = storage.getItem(INGEST_QUEUE_KEY); } catch { return []; }
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new TypeError('queue root must be an array');
      return parsed.filter((item) => item && typeof item.id === 'string' && typeof item.videoId === 'string');
    } catch (error) {
      // Never overwrite an unreadable queue with an empty one: surface it instead.
      throw new IngestQueueStorageError('תור הקליטה השמור אינו קריא — לא בוצעה דריסה שלו.', { cause: error });
    }
  }

  function write(items) {
    try {
      storage.setItem(INGEST_QUEUE_KEY, JSON.stringify(items));
    } catch (error) {
      const quotaExceeded = isQuotaExceeded(error);
      throw new IngestQueueStorageError(
        quotaExceeded
          ? 'שטח האחסון המקומי מלא — תור הקליטה לא נשמר.'
          : 'שמירת תור הקליטה נכשלה.',
        { quotaExceeded, cause: error },
      );
    }
    notify();
  }

  function readLock() {
    try {
      const lock = JSON.parse(storage.getItem(INGEST_RUN_LOCK_KEY) || 'null');
      if (!lock || typeof lock.owner !== 'string' || !Number.isFinite(lock.heartbeatAt)) return null;
      return now() - lock.heartbeatAt < RUN_LOCK_STALE_MS ? lock : null;
    } catch {
      return null;
    }
  }

  function writeLock(owner) {
    try {
      storage.setItem(INGEST_RUN_LOCK_KEY, JSON.stringify({ owner, heartbeatAt: now() }));
      return true;
    } catch {
      return false;
    }
  }

  return {
    list: read,

    /**
     * Add videos to the queue. Already-queued videos are skipped (idempotent).
     * @returns {{ added: object[], skipped: string[] }}
     */
    addVideoIds(videoIds, { sourceChannel = 'paste' } = {}) {
      const items = read();
      const known = new Set(items.map((item) => item.id));
      const added = [];
      const skipped = [];
      for (const videoId of videoIds || []) {
        const id = itemIdForVideo(videoId);
        if (known.has(id)) { skipped.push(videoId); continue; }
        known.add(id);
        added.push({
          id,
          videoId,
          sourceChannel,
          addedAtUtc: new Date(now()).toISOString(),
          state: INGEST_STATES.QUEUED,
          stage: null,
          transcript: null,
          title: '',
          channelTitle: '',
          videoRecordId: null,
          error: null,
          attempts: 0,
        });
      }
      if (added.length > 0) write([...items, ...added]);
      return { added, skipped };
    },

    update(id, patch) {
      const items = read();
      const index = items.findIndex((item) => item.id === id);
      if (index === -1) return null;
      items[index] = { ...items[index], ...patch };
      write(items);
      return items[index];
    },

    remove(id) {
      const items = read();
      const next = items.filter((item) => item.id !== id);
      if (next.length === items.length) return false;
      write(next);
      return true;
    },

    /** Items left in "fetching" by a run that died go back to "queued" — only when no run is active. */
    recoverInterrupted() {
      if (readLock()) return 0;
      const items = read();
      let recovered = 0;
      const next = items.map((item) => {
        if (item.state !== INGEST_STATES.FETCHING) return item;
        recovered += 1;
        return { ...item, state: INGEST_STATES.QUEUED, stage: null };
      });
      if (recovered > 0) write(next);
      return recovered;
    },

    isRunLocked: () => Boolean(readLock()),

    /** @returns {boolean} false when another live run already holds the lock */
    acquireRunLock(owner) {
      const current = readLock();
      if (current && current.owner !== owner) return false;
      // Read back: when two tabs race, only the one whose write survived proceeds.
      return writeLock(owner) && readLock()?.owner === owner;
    },

    heartbeat: (owner) => readLock()?.owner === owner && writeLock(owner),

    releaseRunLock(owner) {
      try {
        const lock = JSON.parse(storage.getItem(INGEST_RUN_LOCK_KEY) || 'null');
        if (lock?.owner === owner) storage.removeItem(INGEST_RUN_LOCK_KEY);
      } catch { /* an unreadable lock expires on its own */ }
      notify();
    },
  };
}

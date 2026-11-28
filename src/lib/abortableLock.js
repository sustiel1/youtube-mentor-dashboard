// In-flight lock + cancellation for a single user-triggered action (a paid AI call, a transcript fetch).
// begin() returns null while a previous run is still active, so a double click or an impatient
// re-click can never fire a second request. The returned signal aborts on cancel() or on the hard timeout.

/**
 * @returns {{
 *   isLocked: () => boolean,
 *   begin: (options?: { timeoutMs?: number }) => ({ signal: AbortSignal, timedOut: boolean, cancelled: boolean } | null),
 *   end: (handle: object | null) => void,
 *   cancel: () => void,
 * }}
 */
export function createAbortableLock() {
  let active = null;
  return {
    isLocked: () => active !== null,

    begin({ timeoutMs } = {}) {
      if (active) return null;
      const controller = new AbortController();
      const handle = { signal: controller.signal, timedOut: false, cancelled: false, controller, timer: null };
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        handle.timer = setTimeout(() => { handle.timedOut = true; controller.abort(); }, timeoutMs);
      }
      active = handle;
      return handle;
    },

    end(handle) {
      if (!handle) return;
      if (handle.timer) clearTimeout(handle.timer);
      if (active === handle) active = null;
    },

    cancel() {
      if (!active) return;
      active.cancelled = true;
      active.controller.abort();
    },
  };
}

/** Hebrew message for an action that stopped because of its lock handle, or null when it did not. */
export function describeAbort(handle, { timedOut = 'הפעולה חרגה ממגבלת הזמן ובוטלה', cancelled = 'הפעולה בוטלה' } = {}) {
  if (!handle?.signal?.aborted) return null;
  return handle.timedOut ? timedOut : cancelled;
}

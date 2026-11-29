// Memory hub status line (plan §6.1, §6.5): offline / maintenance banner, or the online "hidden" chip.
// Renders nothing when disabled or still checking.
export function hiddenChipText(count) {
  if (count === 1) return 'הוסתר פריט אחד שנשלח לזיכרון';
  return `הוסתרו ${count} פריטים שנשלחו לזיכרון`;
}

export function MemoryBanner({ status, hiddenCount = 0, onRetry }) {
  // Offline: everything is shown, nothing hidden, one explicit retry button.
  if (status === 'offline') {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
        data-memory-banner="offline"
      >
        <span>זיכרון המניות אינו זמין — מוצגים כל הפריטים, שום דבר לא הוסתר.</span>
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-amber-400 dark:border-amber-700 px-2 py-0.5 font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
        >
          נסה שוב
        </button>
      </div>
    );
  }

  // Maintenance (restore in progress): everything is shown, send buttons disabled.
  if (status === 'maintenance') {
    return (
      <div
        role="status"
        className="rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-3 py-2 text-xs text-sky-800 dark:text-sky-300"
        data-memory-banner="maintenance"
      >
        הזיכרון בשחזור מגיבוי…
      </div>
    );
  }

  // Online: a transparency chip only when something is actually hidden.
  if (status === 'online' && hiddenCount > 0) {
    return (
      <span
        role="status"
        className="inline-flex items-center rounded-full border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800/60 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-300"
        data-memory-hidden-chip
      >
        {hiddenChipText(hiddenCount)}
      </span>
    );
  }

  return null;
}

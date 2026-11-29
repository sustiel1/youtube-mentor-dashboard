// Mounted once around a single video's specialized content, so every memory-aware section
// (StocksMentionedSection, MacroStocksSection) shares one probe, one sentMap and one reviewed-selection.
// Flag unset => the provider value is 'disabled' and the toolbar renders nothing (same markup as before).
import { MemoryHubContext, useMemoryHub, useMemoryHubController } from '@/hooks/useMemoryHub';
import { MemoryBanner } from './MemoryBanner';

export function MemoryHubProvider({ videoId, channelName, publishedAt, children }) {
  const value = useMemoryHubController({ videoId, channelName, publishedAt });
  return <MemoryHubContext.Provider value={value}>{children}</MemoryHubContext.Provider>;
}

// Toolbar at the top of the specialized content: status banner / hidden chip, send-all-reviewed,
// clear marks, and the result message. Shown only when a memory-aware section is mounted.
export function MemoryToolbar() {
  const ctx = useMemoryHub();
  if (!ctx || ctx.status === 'disabled' || ctx.status === 'checking') return null;
  const sectionKeys = Object.keys(ctx.sections);
  if (!sectionKeys.length) return null;

  const hiddenCount = sectionKeys.reduce((sum, k) => sum + (ctx.sections[k] || 0), 0);
  const reviewedCount = ctx.reviewed.size;
  const online = ctx.status === 'online';
  const noticeCls = ctx.notice?.tone === 'error'
    ? 'text-red-700 dark:text-red-400'
    : ctx.notice?.tone === 'warning'
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-emerald-700 dark:text-emerald-400';

  return (
    <div className="mb-2 flex flex-col gap-1.5" dir="rtl" data-memory-toolbar>
      <div className="flex flex-wrap items-center gap-2">
        <MemoryBanner status={ctx.status} hiddenCount={hiddenCount} onRetry={ctx.retry} />
        <button
          type="button"
          onClick={ctx.sendReviewed}
          disabled={!online || reviewedCount === 0 || ctx.sending}
          aria-busy={ctx.sending || undefined}
          title={!online ? 'זיכרון המניות אינו זמין' : undefined}
          className="inline-flex items-center rounded-md border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/30 px-2.5 py-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          data-memory-send-reviewed
        >
          {ctx.sending ? 'שולח…' : `שלח את כל הנסקרים (${reviewedCount})`}
        </button>
        <button
          type="button"
          onClick={ctx.clearReviewed}
          disabled={reviewedCount === 0 || ctx.sending}
          className="text-xs text-slate-500 dark:text-zinc-400 underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
        >
          נקה סימונים
        </button>
      </div>
      {/* Result of the last send (full / partial / failed / unknown), announced politely. */}
      <p role="status" aria-live="polite" className={`text-xs ${noticeCls}`} data-memory-notice>
        {ctx.notice?.text || ''}
      </p>
    </div>
  );
}

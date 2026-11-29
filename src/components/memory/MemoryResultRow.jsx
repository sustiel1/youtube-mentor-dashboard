// One search result of the /workspace-memory screen (plan §7.3). Read-only: no archive / feed / brain
// actions in S5. Handles, tickers, dates and URLs are bidi-isolated.
import { areaLabel, layerLabel, resultLink, rowDate, sourceBadge, tagLabel, typeLabel } from '@/lib/memory/hubAdapters';

const SEP = <span aria-hidden className="text-slate-300 dark:text-zinc-600">·</span>;

export function MemoryResultRow({ item }) {
  const date = rowDate(item);
  const badge = sourceBadge(item.sourceKind);
  const link = resultLink(item);
  const archived = item.state?.status === 'archived';
  const tickers = Array.isArray(item.tickers) ? item.tickers : [];
  // The hub's tags start with the group's types; the row's own type is already shown, so skip it.
  const tags = (Array.isArray(item.tags) ? item.tags : []).filter((t) => t !== item.type).map(tagLabel).filter(Boolean);
  const layers = item.sourceKind === 'x' && Array.isArray(item.layers) && item.layers.length > 1
    ? item.layers.map(layerLabel).join(' · ')
    : null;

  return (
    <li
      className={`rounded-xl border border-slate-200 dark:border-zinc-800 px-3 py-2.5 ${archived ? 'bg-slate-50 dark:bg-zinc-900/40 opacity-80' : 'bg-white dark:bg-zinc-900'}`}
      data-memory-result
    >
      {/* Meta line: date · source · tickers · type · area · tags */}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-600 dark:text-zinc-400">
        {date ? (
          <span>
            <bdi dir="ltr">{date.text}</bdi>
            {date.sent ? <span className="ms-1 text-slate-400 dark:text-zinc-500">(נשלח)</span> : null}
          </span>
        ) : null}
        {badge ? (
          <>
            {date ? SEP : null}
            <span className="rounded border border-slate-300 dark:border-zinc-600 px-1.5 text-[10px] font-bold">
              <bdi dir="ltr">{badge}</bdi>
            </span>
            {item.sourceDisplayName ? <bdi className="font-medium">{item.sourceDisplayName}</bdi> : null}
          </>
        ) : null}
        {tickers.length ? (
          <>
            {SEP}
            <bdi dir="ltr" className="font-mono font-bold text-slate-800 dark:text-zinc-100">{tickers.join(', ')}</bdi>
          </>
        ) : null}
        {SEP}
        <span>{typeLabel(item.type)}</span>
        {SEP}
        <span>{areaLabel(item.area)}</span>
        {tags.length ? (
          <>
            {SEP}
            {tags.map((t) => (
              <span key={t} className="rounded-full bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 text-[10px]"><bdi>{t}</bdi></span>
            ))}
          </>
        ) : null}
        {archived ? (
          <span className="rounded-full bg-amber-100 dark:bg-amber-900/40 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
            בארכיון
          </span>
        ) : null}
      </div>

      {layers ? <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">שכבות: {layers}</p> : null}

      {/* Summary = the stored item text */}
      <p className="mt-1 whitespace-pre-line break-words text-sm text-slate-800 dark:text-zinc-100" dir="auto">{item.text}</p>

      {link ? (
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
        >
          {link.timestamp ? <>פתח בסרטון <bdi dir="ltr">{link.timestamp}</bdi></> : link.label}
          <span aria-hidden>↗</span>
        </a>
      ) : null}
    </li>
  );
}

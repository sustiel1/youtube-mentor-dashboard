// /workspace-memory screen (plan §7.1–7.3, S5; H-15, H-23): read-only search over the Ticker Memory Hub.
// Flag VITE_MEMORY_HUB_URL unset => a Hebrew notice and zero requests.
// On mount: GET /v1/health, then GET /v1/search with the query-string filters (A3). After that a search
// is sent only on "חפש" / Enter, and "טען עוד" uses nextCursor. Stale responses are dropped by a counter.
import { useCallback, useEffect, useRef, useState } from 'react';
import { MEMORY_HUB_URL } from '@/hooks/useMemoryHub';
import { health, search } from '@/lib/memory/memoryHubClient';
import {
  DEFAULT_FILTERS, buildSearchParams, filtersFromQueryString, filtersToQueryString, resultCountLabel, sameFilters,
} from '@/lib/memory/hubAdapters';
import { getMemoryWorkspaceUrl } from '@/lib/memoryWorkspaceRoute';
import { MemoryFilterBar } from './MemoryFilterBar';
import { MemoryResultRow } from './MemoryResultRow';

const OFFLINE_TEXT = 'זיכרון המניות אינו זמין. הפעל את השירות (npm start בתיקיית ticker-memory-hub) ולחץ נסה שוב.';
const MAINTENANCE_TEXT = 'הזיכרון בשחזור מגיבוי. נסה שוב בעוד דקה.';

export function MemoryWorkspace() {
  if (!MEMORY_HUB_URL) {
    return (
      <section dir="rtl" aria-labelledby="memory-title">
        <h1 id="memory-title" className="mb-2 text-xl font-bold text-slate-900 dark:text-zinc-100">זיכרון</h1>
        <p role="status" className="text-sm text-slate-600 dark:text-zinc-400">זיכרון המניות כבוי בסביבה הזו</p>
      </section>
    );
  }
  return <MemoryWorkspaceEnabled />;
}

function MemoryWorkspaceEnabled() {
  // Filters: `applied` = what the results reflect (and the URL); `draft` = what the form shows.
  const [applied, setApplied] = useState(() => filtersFromQueryString(window.location.search));
  const [draft, setDraft] = useState(applied);
  const [view, setView] = useState({ status: 'loading', items: [], total: 0, nextCursor: null, errorHe: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const requestSeq = useRef(0);

  // Runs one search; with `withHealth` it first checks /v1/health (mount and "נסה שוב").
  const runSearch = useCallback(async (filters, { withHealth = false } = {}) => {
    const seq = ++requestSeq.current;
    setLoadingMore(false);
    setView((v) => ({ ...v, status: 'loading', errorHe: null }));
    if (withHealth) {
      const h = await health(MEMORY_HUB_URL);
      if (seq !== requestSeq.current) return;
      if (h.state !== 'online') {
        setView({ status: h.state, items: [], total: 0, nextCursor: null, errorHe: null });
        return;
      }
    }
    const res = await search(MEMORY_HUB_URL, buildSearchParams(filters));
    if (seq !== requestSeq.current) return; // a newer request superseded this one
    if (res.kind === 'ok') {
      setView({ status: 'ready', items: res.body.items, total: res.body.total ?? res.body.items.length, nextCursor: res.body.nextCursor ?? null, errorHe: null });
    } else if (res.kind === 'network') {
      setView({ status: 'offline', items: [], total: 0, nextCursor: null, errorHe: null });
    } else if (res.kind === 'maintenance') {
      setView({ status: 'maintenance', items: [], total: 0, nextCursor: null, errorHe: null });
    } else {
      setView({ status: 'error', items: [], total: 0, nextCursor: null, errorHe: res.messageHe });
    }
  }, []);

  // Automatic read on mount (A3): health + search with the URL filters.
  useEffect(() => {
    runSearch(applied, { withHealth: true });
    return () => { requestSeq.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "חפש" / Enter: apply the draft, write it to the query string (replace, no new history entry), search.
  const submit = () => {
    const next = { ...draft };
    setApplied(next);
    window.history.replaceState(window.history.state, '', getMemoryWorkspaceUrl(filtersToQueryString(next)));
    runSearch(next);
  };

  // "נקה": reset the form only; results update on the next "חפש" (H-23).
  const clear = () => setDraft({ ...DEFAULT_FILTERS });

  // "טען עוד": next page with the same applied filters; appended unless a newer request started.
  const loadMore = async () => {
    if (!view.nextCursor || loadingMore) return;
    const seq = ++requestSeq.current;
    setLoadingMore(true);
    const res = await search(MEMORY_HUB_URL, buildSearchParams(applied, view.nextCursor));
    if (seq !== requestSeq.current) return;
    setLoadingMore(false);
    if (res.kind === 'ok') {
      setView((v) => ({ ...v, items: [...v.items, ...res.body.items], nextCursor: res.body.nextCursor ?? null }));
    } else if (res.kind === 'network') {
      setView({ status: 'offline', items: [], total: 0, nextCursor: null, errorHe: null });
    } else if (res.kind === 'maintenance') {
      setView({ status: 'maintenance', items: [], total: 0, nextCursor: null, errorHe: null });
    } else {
      setView((v) => ({ ...v, status: 'error', errorHe: res.messageHe }));
    }
  };

  const dirty = !sameFilters(draft, applied);
  const onChange = (key, value) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <section dir="rtl" aria-labelledby="memory-title" className="flex flex-col gap-3">
      <h1 id="memory-title" className="text-xl font-bold text-slate-900 dark:text-zinc-100">זיכרון</h1>

      <MemoryFilterBar draft={draft} onChange={onChange} onSubmit={submit} onClear={clear} dirty={dirty} busy={view.status === 'loading'} />

      {view.status === 'loading' ? (
        <p role="status" className="text-sm text-slate-500 dark:text-zinc-400">טוען את הזיכרון…</p>
      ) : null}

      {view.status === 'offline' ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          <span>{OFFLINE_TEXT}</span>
          <button type="button" onClick={() => runSearch(applied, { withHealth: true })}
            className="rounded-md border border-amber-400 dark:border-amber-700 px-2 py-0.5 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">
            נסה שוב
          </button>
        </div>
      ) : null}

      {view.status === 'maintenance' ? (
        <p role="status" className="rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 px-3 py-2 text-sm text-sky-800 dark:text-sky-300">{MAINTENANCE_TEXT}</p>
      ) : null}

      {view.status === 'error' ? (
        <p role="alert" className="rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-sm text-red-800 dark:text-red-300">{view.errorHe}</p>
      ) : null}

      {view.status === 'ready' ? (
        <>
          <h2 className="text-sm font-semibold text-slate-700 dark:text-zinc-300" aria-live="polite">{resultCountLabel(view.total)}</h2>
          {view.items.length === 0 ? (
            <p role="status" className="text-sm text-slate-500 dark:text-zinc-400">אין פריטים שתואמים לסינון</p>
          ) : (
            <ul className="flex flex-col gap-2" aria-label="תוצאות הזיכרון">
              {view.items.map((item) => <MemoryResultRow key={item.id} item={item} />)}
            </ul>
          )}
          {view.nextCursor ? (
            <div>
              <button type="button" onClick={loadMore} disabled={loadingMore} aria-busy={loadingMore || undefined}
                className="rounded-lg border border-slate-200 dark:border-zinc-700 px-4 py-1.5 text-sm text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
                {loadingMore ? 'טוען…' : 'טען עוד'}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

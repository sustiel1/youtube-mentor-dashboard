// Filter bar of the /workspace-memory screen (plan §7.2, H-23).
// Editing a field never sends a request: only Enter inside a field or the "חפש" button does.
import { useId } from 'react';
import { AREA_OPTIONS, SOURCE_OPTIONS, STATUS_OPTIONS, TYPE_OPTIONS } from '@/lib/memory/hubAdapters';

const FIELD_CLS = 'w-full rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-sm text-slate-800 dark:text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';
const LABEL_CLS = 'mb-1 block text-xs font-semibold text-slate-600 dark:text-zinc-400';

function SelectField({ id, label, value, options, onChange }) {
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLS}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={FIELD_CLS}>
        {options.map((o) => <option key={o.value || 'all'} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

export function MemoryFilterBar({ draft, onChange, onSubmit, onClear, dirty, busy = false }) {
  const uid = useId();
  const id = (k) => `${uid}-${k}`;

  return (
    <form
      role="search"
      aria-label="סינון הזיכרון"
      dir="rtl"
      className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3"
      onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
      onKeyDown={(e) => {
        // Enter on a <select> does not submit a form natively — treat it like the text fields.
        if (e.key === 'Enter' && e.target.tagName === 'SELECT') { e.preventDefault(); onSubmit(); }
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor={id('ticker')} className={LABEL_CLS}>טיקר</label>
          <input id={id('ticker')} type="text" dir="ltr" autoComplete="off" value={draft.ticker}
            onChange={(e) => onChange('ticker', e.target.value)} className={`${FIELD_CLS} text-end`} placeholder="NVDA" />
        </div>
        <div className="sm:col-span-1 lg:col-span-3">
          <label htmlFor={id('q')} className={LABEL_CLS}>חיפוש חופשי</label>
          <input id={id('q')} type="text" dir="auto" autoComplete="off" value={draft.q}
            onChange={(e) => onChange('q', e.target.value)} className={FIELD_CLS} />
        </div>
        <SelectField id={id('area')} label="אזור" value={draft.area} options={AREA_OPTIONS} onChange={(v) => onChange('area', v)} />
        <SelectField id={id('type')} label="סוג" value={draft.type} options={TYPE_OPTIONS} onChange={(v) => onChange('type', v)} />
        <SelectField id={id('source')} label="מקור" value={draft.source} options={SOURCE_OPTIONS} onChange={(v) => onChange('source', v)} />
        <SelectField id={id('status')} label="סטטוס" value={draft.status} options={STATUS_OPTIONS} onChange={(v) => onChange('status', v)} />
        <div>
          <label htmlFor={id('from')} className={LABEL_CLS}>מתאריך</label>
          <input id={id('from')} type="date" dir="ltr" value={draft.from}
            onChange={(e) => onChange('from', e.target.value)} className={FIELD_CLS} />
        </div>
        <div>
          <label htmlFor={id('to')} className={LABEL_CLS}>עד תאריך</label>
          <input id={id('to')} type="date" dir="ltr" value={draft.to}
            onChange={(e) => onChange('to', e.target.value)} className={FIELD_CLS} />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-wait disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2">
          חפש
        </button>
        <button type="button" onClick={onClear}
          className="rounded-lg border border-slate-200 dark:border-zinc-700 px-4 py-1.5 text-sm text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
          נקה
        </button>
        {/* Pending-change hint: fields changed but no search was sent yet */}
        {dirty ? (
          <span role="status" className="text-xs text-amber-700 dark:text-amber-400" data-memory-dirty-hint>
            לחץ חפש לעדכון התוצאות
          </span>
        ) : null}
      </div>
    </form>
  );
}

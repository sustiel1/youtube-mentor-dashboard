// Per-row memory controls: "סמן כנסקר" checkbox, "שלח לזיכרון" button, the
// "עדכון לפריט שנשלח" tag and a Hebrew rejection line (plan §3.7, §6.1). Renders nothing when inactive.
import { SendToMemoryButton } from './SendToMemoryButton';

export function MemoryRowControls({ state, label }) {
  if (!state) return null;
  const { member, online, isUpdate, rejectionHe, reviewed, sending, busy } = state;
  const name = String(label || '').trim();
  const noIdTitle = 'לשורה אין מזהה יציב — לא ניתן לשלוח לזיכרון';

  return (
    <div className="mt-1 flex flex-col gap-0.5" data-memory-row-controls>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-zinc-400 cursor-pointer">
          <input
            type="checkbox"
            checked={reviewed}
            disabled={!member}
            onChange={(event) => state.onToggleReviewed(event.target.checked)}
            onClick={(event) => event.stopPropagation()}
            aria-label={name ? `סמן כנסקר: ${name}` : 'סמן כנסקר'}
            className="h-3.5 w-3.5 accent-indigo-600"
          />
          <span aria-hidden>סמן כנסקר</span>
        </label>
        <SendToMemoryButton
          onClick={state.onSend}
          sending={sending}
          disabled={!member || !online || busy}
          disabledTitle={!member ? noIdTitle : !online ? 'זיכרון המניות אינו זמין' : undefined}
          ariaLabel={name ? `שלח לזיכרון: ${name}` : 'שלח לזיכרון'}
        />
        {isUpdate ? (
          <span className="rounded-full bg-violet-50 dark:bg-violet-950/40 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300" data-memory-update-tag>
            עדכון לפריט שנשלח
          </span>
        ) : null}
      </div>
      {rejectionHe ? (
        <p className="text-[11px] text-red-700 dark:text-red-400" data-memory-rejection>
          לא נשלח: {rejectionHe}
        </p>
      ) : null}
    </div>
  );
}

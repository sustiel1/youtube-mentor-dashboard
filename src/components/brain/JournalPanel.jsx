// Daily journal + exports, inside the "חוקי הברזל" drawer.
// The journal is the `journal` block of the workspace day (day schemaVersion 2, Israel date key).
// An export is a downloaded file or the clipboard — never a network request; nothing is sent to XMI.
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { TimestampLink } from "@/components/summaryV2/SummaryScanCard";
import { copyJsonToClipboard, downloadJsonFile } from "@/lib/export/deliver";
import { buildXmiDailyBrief, selectMacroSummariesForDate } from "@/lib/export/xmiDailyBrief";
import { buildYmdExport, validateYmdExport } from "@/lib/export/ymdExport";
import {
  ensureOpenJournalDay, JOURNAL_EVENT, listJournalDays, removeJournalObservation, saveJournalFields, setJournalSetupStatus,
} from "@/lib/journal/dayJournal";
import {
  formatSetupNumbers, isObservationExpired, JOURNAL_LIMITS, JOURNAL_REGIMES, JOURNAL_SETUP_STATUSES, JOURNAL_STATUS_LABELS, resolveSetupStatus,
} from "@/lib/journal/journalModel";
import { getLocalVideos } from "@/lib/localVideoStore";
import { ENUM_LABELS } from "@/lib/summaryV2/templates";
import { BUTTON, BUTTON_SECONDARY, FIELD, FIELD_INLINE } from "./styles";
import { formatDateIL } from "@/lib/formatIL";

const BUTTON_PRIMARY = `${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700`;
const LINK_BUTTON = "text-xs font-semibold text-red-700 hover:underline dark:text-red-300";
const LABEL = "block text-xs font-semibold text-slate-600 dark:text-zinc-300";
const SECTION = "space-y-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950";
const SECTION_TITLE = "text-xs font-bold text-slate-600 dark:text-zinc-300";
const EXPIRED_BADGE = "inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300";

const formFromJournal = (journal) => ({
  regime: journal?.regime || "",
  regimeWhy: journal?.regimeWhy || "",
  bottomLine: journal?.bottomLine || "",
  planText: (journal?.tomorrowPlan || []).join("\n"),
  notes: journal?.notes || "",
});

const formatDateKey = (key) => (/^\d{4}-\d{2}-\d{2}$/.test(key || "") ? key.split("-").reverse().join(".") : "—");

function ValidUntil({ observation }) {
  if (!observation.validUntilUtc) return null;
  return (
    <span className="text-xs text-slate-500 dark:text-zinc-400">
      בתוקף עד <span dir="ltr" className="tabular-nums">{formatDateIL(observation.validUntilUtc)}</span>
    </span>
  );
}

/**
 * @param {{ ruleCards: object[] }} props approved rule cards, for the full `ymd.export.v1` export
 */
export function JournalPanel({ ruleCards }) {
  const [days, setDays] = useState(() => listJournalDays());
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState(() => formFromJournal(null));
  const [exportNote, setExportNote] = useState({ errors: [], skipped: [] });

  const refresh = useCallback(() => setDays(listJournalDays()), []);
  useEffect(() => {
    window.addEventListener(JOURNAL_EVENT, refresh);
    return () => window.removeEventListener(JOURNAL_EVENT, refresh);
  }, [refresh]);

  const day = useMemo(() => days.find((item) => item.id === selectedId) || days[0] || null, [days, selectedId]);
  const dayId = day?.id || null;
  // Load the saved header fields when another day is selected — not on every journal write,
  // so adding or removing a setup does not discard text that is still being typed.
  useEffect(() => {
    setForm(formFromJournal(day?.journal));
    setExportNote({ errors: [], skipped: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayId]);

  const isDirty = JSON.stringify(form) !== JSON.stringify(formFromJournal(day?.journal));
  const hasOpenDay = days.some((item) => item.status === "open");
  const now = Date.now();

  // A successful write fires JOURNAL_EVENT, which reloads the days through the listener above.
  const report = (result, successMessage) => {
    if (!result.ok) { toast.error(result.message); return false; }
    if (successMessage) toast.success(successMessage);
    return true;
  };

  const handleOpenDay = () => {
    const result = ensureOpenJournalDay();
    if (report(result, result.created ? "נפתח יום עבודה חדש" : null)) setSelectedId(result.day.id);
  };

  const handleSave = () => {
    const result = saveJournalFields(day.id, {
      regime: form.regime || null,
      regimeWhy: form.regimeWhy,
      bottomLine: form.bottomLine,
      tomorrowPlan: form.planText.split("\n"),
      notes: form.notes,
    });
    if (report(result, "היומן נשמר ✓")) setForm(formFromJournal(result.day.journal));
  };

  const deliver = async (mode, filename, value, label) => {
    try {
      if (mode === "copy") {
        await copyJsonToClipboard(value);
        toast.success(`${label} הועתק ללוח`);
      } else {
        downloadJsonFile(filename, value);
        toast.success(`${label} הורד כקובץ`);
      }
    } catch {
      toast.error("ההעתקה ללוח נכשלה — השתמש בהורדת הקובץ");
    }
  };

  const handleExportXmi = (mode) => {
    const result = buildXmiDailyBrief({
      dateKeyIL: day.dateKeyIL,
      journal: day.journal,
      macroSummaries: selectMacroSummariesForDate(getLocalVideos(), day.dateKeyIL),
    });
    setExportNote({ errors: result.errors, skipped: result.skipped });
    if (result.ok) deliver(mode, `xmi_daily_brief_${day.dateKeyIL}.json`, result.brief, "סיכום היום ל-XMI");
  };

  const handleExportAll = (mode) => {
    const exported = buildYmdExport({ videos: getLocalVideos(), ruleCards, journalDays: days, origin: window.location.origin });
    const checked = validateYmdExport(exported);
    setExportNote({ errors: checked.errors, skipped: [] });
    if (checked.ok) deliver(mode, `ymd-export-${exported.exportedAtUtc.slice(0, 10)}.json`, exported, "ייצוא ymd.export.v1");
  };

  if (!day) {
    return (
      <div data-testid="journal-panel" className="space-y-3">
        <p data-testid="journal-empty" className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
          אין עדיין יום עבודה. פתח יום, או לחץ ״הוסף ליומן״ על סטאפ או רמה בסיכום של סרטון.
        </p>
        <button type="button" data-testid="journal-open-day" onClick={handleOpenDay} className={BUTTON_PRIMARY}>פתח יום עבודה</button>
      </div>
    );
  }

  const setups = day.journal.setups.filter((entry) => entry?.obs);
  const levels = day.journal.levelsToWatch.filter((entry) => entry?.obs);

  return (
    <div data-testid="journal-panel" data-date-key-il={day.dateKeyIL} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${LABEL} flex items-center gap-2`}>
          <span className="whitespace-nowrap">יום (שעון ישראל)</span>
          <select data-testid="journal-day-select" value={day.id} onChange={(event) => setSelectedId(event.target.value)} className={FIELD_INLINE}>
            {days.map((item) => (
              <option key={item.id} value={item.id}>{formatDateKey(item.dateKeyIL)} · {item.status === "open" ? "פתוח" : "סגור"}</option>
            ))}
          </select>
        </label>
        {!hasOpenDay && <button type="button" data-testid="journal-open-day" onClick={handleOpenDay} className={BUTTON_SECONDARY}>פתח יום עבודה חדש</button>}
      </div>

      <div className={SECTION}>
        <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
          <label className={LABEL}>
            משטר שוק
            <select data-testid="journal-regime" dir="ltr" value={form.regime} onChange={(event) => setForm({ ...form, regime: event.target.value })} className={`${FIELD} mt-0.5`}>
              <option value="">—</option>
              {JOURNAL_REGIMES.map((regime) => <option key={regime} value={regime}>{regime}</option>)}
            </select>
          </label>
          <label className={LABEL}>
            למה
            <input type="text" value={form.regimeWhy} maxLength={JOURNAL_LIMITS.regimeWhy} onChange={(event) => setForm({ ...form, regimeWhy: event.target.value })} className={`${FIELD} mt-0.5`} />
          </label>
        </div>
        <label className={LABEL}>
          שורה תחתונה (<span className="tabular-nums">{form.bottomLine.length}/{JOURNAL_LIMITS.bottomLine}</span>)
          <textarea data-testid="journal-bottom-line" rows={2} maxLength={JOURNAL_LIMITS.bottomLine} value={form.bottomLine} onChange={(event) => setForm({ ...form, bottomLine: event.target.value })} className={`${FIELD} mt-0.5`} />
        </label>
        <label className={LABEL}>
          תוכנית למחר — פריט בכל שורה (עד <span className="tabular-nums">{JOURNAL_LIMITS.planItems}</span>)
          <textarea data-testid="journal-plan" rows={3} value={form.planText} onChange={(event) => setForm({ ...form, planText: event.target.value })} className={`${FIELD} mt-0.5`} />
        </label>
        <label className={LABEL}>
          הערות
          <textarea rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className={`${FIELD} mt-0.5`} />
        </label>
        <button type="button" data-testid="journal-save" disabled={!isDirty} onClick={handleSave} className={BUTTON_PRIMARY}>שמור יומן</button>
      </div>

      <div className={SECTION}>
        <h4 className={SECTION_TITLE}>סטאפים (<span className="tabular-nums">{setups.length}</span>)</h4>
        {setups.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-zinc-400">אין סטאפים ביומן. הוסף מטבלת הסטאפים בסיכום של סרטון.</p>
        ) : (
          <ul className="space-y-2">
            {setups.map((entry) => {
              const observation = entry.obs;
              const status = resolveSetupStatus(entry, now);
              const numbers = formatSetupNumbers(observation);
              return (
                <li key={entry.obsId} data-testid="journal-setup" data-status={status} className="space-y-1 border-b border-slate-100 pb-2 last:border-b-0 last:pb-0 dark:border-zinc-900">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-slate-800 dark:text-zinc-200">
                    <span dir="ltr" className="font-mono font-semibold">{observation.symbol}</span>
                    {observation.pattern && <span>{observation.pattern}</span>}
                    {numbers && <span className="tabular-nums">{numbers}</span>}
                    <TimestampLink videoId={observation.source?.videoId} t={observation.source?.t} verified={false} />
                  </div>
                  {observation.invalidation && <p className="text-xs text-slate-600 dark:text-zinc-400">מתבטל: {observation.invalidation}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`סטטוס הסטאפ ${observation.symbol}`}
                      data-testid="journal-setup-status"
                      value={JOURNAL_SETUP_STATUSES.includes(entry.status) ? entry.status : "open"}
                      onChange={(event) => report(setJournalSetupStatus(day.id, entry.obsId, event.target.value))}
                      className={FIELD_INLINE}
                    >
                      {JOURNAL_SETUP_STATUSES.map((value) => <option key={value} value={value}>{JOURNAL_STATUS_LABELS[value]}</option>)}
                    </select>
                    {status === "expired" && <span data-testid="journal-expired" className={EXPIRED_BADGE}>{JOURNAL_STATUS_LABELS.expired}</span>}
                    <ValidUntil observation={observation} />
                    <button type="button" onClick={() => report(removeJournalObservation(day.id, entry.obsId))} className={LINK_BUTTON}>הסר</button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className={SECTION}>
        <h4 className={SECTION_TITLE}>רמות למעקב (<span className="tabular-nums">{levels.length}</span>)</h4>
        {levels.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-zinc-400">אין רמות ביומן. הוסף מטבלת רמות המחיר בסיכום של סרטון.</p>
        ) : (
          <ul className="space-y-1.5">
            {levels.map((entry) => {
              const observation = entry.obs;
              return (
                <li key={entry.obsId} data-testid="journal-level" className="flex flex-wrap items-center gap-2 text-sm text-slate-800 dark:text-zinc-200">
                  <span dir="ltr" className="font-mono font-semibold">{observation.symbol}</span>
                  <span>{ENUM_LABELS.levelType[observation.levelType] || "רמה"}</span>
                  <span dir="ltr" className="tabular-nums">{observation.price}</span>
                  {observation.condition && <span className="text-slate-600 dark:text-zinc-400">{observation.condition}</span>}
                  <TimestampLink videoId={observation.source?.videoId} t={observation.source?.t} verified={false} />
                  {isObservationExpired(observation, now) && <span data-testid="journal-expired" className={EXPIRED_BADGE}>{JOURNAL_STATUS_LABELS.expired}</span>}
                  <ValidUntil observation={observation} />
                  <button type="button" onClick={() => report(removeJournalObservation(day.id, entry.obsId))} className={LINK_BUTTON}>הסר</button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className={SECTION}>
        <h4 className={SECTION_TITLE}>ייצוא — קובץ או לוח בלבד</h4>
        <p className="text-xs text-slate-500 dark:text-zinc-400">
          האפליקציה אינה שולחת דבר ל-XMI: מעתיקים או מורידים את ה-JSON ומדביקים אותו שם ידנית.
        </p>
        <div role="note" data-testid="export-xmi-overwrite-warning" className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 dark:border-amber-500/60 dark:bg-amber-500/10 dark:text-amber-200">
          ℹ️ הסיכום מיוצא ל-XMI כסיכום סוף יום (<bdi dir="ltr">session: eod</bdi>), ולכן סיכום הבוקר (premarket) של אותו תאריך נשאר כמות שהוא. ייבוא חוזר של סיכום סוף יום באותו תאריך מחליף את הקודם.
        </div>
        {isDirty && <p role="status" className="text-xs font-semibold text-amber-700 dark:text-amber-400">יש שינויים שלא נשמרו — שמור את היומן לפני הייצוא.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200">סיכום יום ל-XMI <span dir="ltr" className="font-mono">xmi_daily_brief_v1</span></span>
          <button type="button" data-testid="export-xmi-copy" disabled={isDirty} onClick={() => handleExportXmi("copy")} className={BUTTON_SECONDARY}>העתק JSON</button>
          <button type="button" data-testid="export-xmi-download" disabled={isDirty} onClick={() => handleExportXmi("download")} className={BUTTON_SECONDARY}>הורד JSON</button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200">ייצוא מלא <span dir="ltr" className="font-mono">ymd.export.v1</span></span>
          <button type="button" data-testid="export-ymd-copy" disabled={isDirty} onClick={() => handleExportAll("copy")} className={BUTTON_SECONDARY}>העתק JSON</button>
          <button type="button" data-testid="export-ymd-download" disabled={isDirty} onClick={() => handleExportAll("download")} className={BUTTON_SECONDARY}>הורד JSON</button>
        </div>
        {exportNote.errors.length > 0 && (
          <ul role="alert" data-testid="export-errors" className="list-disc space-y-0.5 ps-4 text-xs font-semibold text-red-700 dark:text-red-400">
            {exportNote.errors.map((message, index) => <li key={index}>{message}</li>)}
          </ul>
        )}
        {exportNote.skipped.length > 0 && (
          <ul data-testid="export-skipped" className="list-disc space-y-0.5 ps-4 text-xs text-amber-700 dark:text-amber-400">
            {exportNote.skipped.map((message, index) => <li key={index}>{message}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}

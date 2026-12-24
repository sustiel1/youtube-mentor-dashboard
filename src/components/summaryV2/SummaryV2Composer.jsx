// Free summary flow for one video: pick the domain -> copy the prompt + timestamped transcript ->
// paste the model's JSON back -> validate -> save.
// Nothing here sends a request to an AI provider: the user runs the prompt in their own Gemini GEM.
import { useRef, useState } from "react";
import { toast } from "sonner";
import { buildSummaryV2Prompt, withSummaryV2SkillPrefix } from "@/lib/summaryV2/prompt";
import { normalizeSummaryV2, SUMMARY_DOMAIN_LABELS, SUMMARY_DOMAINS } from "@/lib/summaryV2/schema";

const BUTTON_BASE = "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const SECONDARY_BUTTON = `${BUTTON_BASE} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800`;
const PRIMARY_BUTTON = `${BUTTON_BASE} bg-indigo-600 text-white hover:bg-indigo-700`;

/**
 * @param {{
 *   video: object, videoId: string, segments?: object[], transcriptText?: string, durationSeconds?: number,
 *   domain: string, domainIsAuto?: boolean, onDomainChange: (domain: string | null) => void,
 *   onSave: (summary: object) => boolean | Promise<boolean>, saveLabel?: string, defaultPasteOpen?: boolean,
 * }} props
 */
export function SummaryV2Composer({
  video,
  videoId,
  segments = [],
  transcriptText = "",
  durationSeconds = null,
  domain,
  domainIsAuto = false,
  onDomainChange,
  onSave,
  saveLabel = "שמור סיכום",
  defaultPasteOpen = false,
}) {
  const [isPasteOpen, setIsPasteOpen] = useState(defaultPasteOpen);
  const [pasteText, setPasteText] = useState("");
  const [errors, setErrors] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const saveInFlightRef = useRef(false);

  const hasTranscript = segments.length > 0 || transcriptText.trim().length >= 40;

  const handleCopyPrompt = async () => {
    const { prompt, hasTimestamps } = buildSummaryV2Prompt({ video, videoId, domain, segments, transcriptText });
    try {
      await navigator.clipboard.writeText(withSummaryV2SkillPrefix(prompt));
      toast.success(hasTimestamps
        ? "הפרומפט והתמלול (עם סימוני זמן) הועתקו — הדבק ב-Gemini"
        : "הפרומפט והתמלול הועתקו — בלי סימוני זמן, ולכן בלי קישורים לרגעים בסרטון");
      setIsPasteOpen(true);
    } catch {
      toast.error("ההעתקה ללוח נכשלה — אפשר הרשאת לוח לדפדפן ונסה שוב");
    }
  };

  const handleSave = async () => {
    // In-flight lock: a double click saves once.
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    setIsSaving(true);
    try {
      const result = normalizeSummaryV2(pasteText, { videoId, segments, durationSeconds, fallbackDomain: domain });
      setWarnings(result.warnings);
      if (!result.ok) {
        setErrors(result.errors);
        return;
      }
      const saved = await onSave(result.value);
      if (!saved) {
        setErrors(["השמירה נכשלה — הסיכום לא נשמר. בדוק את שטח האחסון ונסה שוב."]);
        return;
      }
      setErrors([]);
      setPasteText("");
      setIsPasteOpen(false);
      toast.success(result.warnings.length > 0 ? `הסיכום נשמר ✓ (${result.warnings.length} הערות)` : "הסיכום נשמר ✓");
    } finally {
      saveInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div dir="rtl" data-testid="summary-v2-composer" className="space-y-2 px-1 text-right">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-zinc-300">
          תבנית סיכום
          <select
            data-testid="summary-domain-select"
            value={domainIsAuto ? "" : domain}
            onChange={(event) => onDomainChange(event.target.value || null)}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          >
            <option value="">אוטומטי — {SUMMARY_DOMAIN_LABELS[domain]}</option>
            {SUMMARY_DOMAINS.map((key) => (
              <option key={key} value={key}>{SUMMARY_DOMAIN_LABELS[key]}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-testid="summary-copy-prompt"
          onClick={handleCopyPrompt}
          disabled={!hasTranscript}
          title={hasTranscript ? "מעתיק ללוח פרומפט + תמלול. ללא עלות — מריצים ב-Gemini שלך" : "אין תמלול — משוך או הדבק תמלול קודם"}
          className={SECONDARY_BUTTON}
        >
          📋 העתק פרומפט + תמלול (חינם)
        </button>
        <button
          type="button"
          data-testid="summary-paste-toggle"
          onClick={() => setIsPasteOpen((open) => !open)}
          aria-expanded={isPasteOpen}
          className={SECONDARY_BUTTON}
        >
          {isPasteOpen ? "סגור הדבקה" : "הדבק JSON מה-GEM"}
        </button>
      </div>

      {!hasTranscript && (
        <p className="text-xs text-slate-500 dark:text-zinc-400">אין תמלול לסרטון — משוך תמלול או הדבק ידנית כדי להעתיק פרומפט.</p>
      )}

      {isPasteOpen && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2 dark:border-zinc-800 dark:bg-zinc-900">
          <label className="block text-xs font-semibold text-slate-600 dark:text-zinc-300" htmlFor={`summary-v2-paste-${videoId}`}>
            הדבק כאן את ה-JSON שהתקבל (ymd_summary_v2)
          </label>
          <textarea
            id={`summary-v2-paste-${videoId}`}
            data-testid="summary-paste-input"
            dir="ltr"
            value={pasteText}
            onChange={(event) => { setPasteText(event.target.value); setErrors([]); }}
            rows={6}
            spellCheck={false}
            placeholder='{ "schema": "ymd_summary_v2", ... }'
            className="w-full rounded-lg border border-slate-200 bg-white p-2 font-mono text-xs text-slate-800 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
          />
          {errors.length > 0 && (
            <ul role="alert" data-testid="summary-paste-errors" className="list-disc space-y-0.5 pe-0 ps-4 text-xs font-semibold text-red-700 dark:text-red-400">
              {errors.map((error) => <li key={error}>{error}</li>)}
            </ul>
          )}
          {warnings.length > 0 && (
            <ul data-testid="summary-paste-warnings" className="list-disc space-y-0.5 ps-4 text-xs text-amber-700 dark:text-amber-400">
              {warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              data-testid="summary-save"
              onClick={handleSave}
              disabled={isSaving || pasteText.trim().length === 0}
              className={PRIMARY_BUTTON}
            >
              {isSaving ? "שומר…" : saveLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Scan card — the unified 3-second header at the top of every summary (AUDIT_BLUEPRINT §2.5):
// bottom line, verdict, and up to 3 concrete actions, each linking to its moment in the video.
// Display only: no state, no network.
import { buildStaticYouTubeTimestampLink } from "@/lib/staticVideoTimestamp";
import { parseTimeToSeconds, SUMMARY_DOMAIN_LABELS, SUMMARY_VERDICT_LABELS } from "@/lib/summaryV2/schema";
import { formatIL } from "@/lib/formatIL";

const VERDICT_STYLES = {
  act: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300",
  watch: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300",
  learn: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-300",
  skip: "border-slate-300 bg-slate-100 text-slate-700 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
};

const CHIP_CLASS = "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold";
const NEUTRAL_CHIP = `${CHIP_CLASS} border-slate-200 bg-white text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300`;

/** ▶ mm:ss link to the moment in the video; "≈" marks a time the evidence gate could not verify. */
export function TimestampLink({ videoId, t, verified, className = "" }) {
  if (typeof t !== "number") return null;
  const link = buildStaticYouTubeTimestampLink(videoId, {
    timestampSeconds: t,
    timestampKind: verified ? undefined : "estimated",
  });
  if (!link) return null;
  return (
    <a
      href={link.href}
      target={link.target}
      rel={link.rel}
      aria-label={link.ariaLabel}
      title={verified ? "הזמן אומת מול התמלול" : "זמן משוער — לא אומת מול התמלול"}
      data-testid="summary-timestamp-link"
      dir="ltr"
      className={`inline-flex shrink-0 items-center rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-500/10 dark:text-indigo-300 ${className}`}
    >
      {link.visibleLabel}
    </a>
  );
}

function ConfidenceDots({ value }) {
  if (!value) return null;
  return (
    <span className={NEUTRAL_CHIP} aria-label={`רמת ביטחון ${value} מתוך 5`} title={`רמת ביטחון ${value} מתוך 5`}>
      <span>ביטחון</span>
      {/* No dir override: in RTL the filled dots start next to the label and read right-to-left. */}
      <span aria-hidden="true" className="tracking-tight">{"●".repeat(value)}{"○".repeat(5 - value)}</span>
    </span>
  );
}

function ValidityChip({ validUntilUtc }) {
  const ms = Date.parse(validUntilUtc || "");
  if (!Number.isFinite(ms)) return null;
  const expired = ms < Date.now();
  const label = formatIL(ms, { day: "2-digit", month: "2-digit" });
  return (
    <span
      className={expired
        ? `${CHIP_CLASS} border-red-300 bg-red-50 text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300`
        : NEUTRAL_CHIP}
      title="לפי שעון ישראל"
    >
      {expired ? "פג תוקף" : "תוקף עד"} <span className="tabular-nums" dir="ltr">{label}</span>
    </span>
  );
}

// "🎯 זוהתה אסטרטגיה · 12:34": the Gem flagged a trading strategy worth the "אסטרטגיה ל-XMI" tab.
// The minutes come from the model with no quote, so their links stay "≈" (not verified).
function StrategyPill({ strategyDetected, videoId }) {
  if (strategyDetected?.hasStrategy !== true) return null;
  const minutes = Array.isArray(strategyDetected.minutes) ? strategyDetected.minutes : [];
  return (
    <span
      data-testid="scan-strategy-pill"
      title={`${strategyDetected.note ? `${strategyDetected.note} — ` : ""}אפשר לייצא ל-XMI בלשונית "אסטרטגיה ל-XMI" במגירת חוקי הברזל`}
      className={`${CHIP_CLASS} border-fuchsia-300 bg-fuchsia-50 text-fuchsia-800 dark:border-fuchsia-500/40 dark:bg-fuchsia-500/10 dark:text-fuchsia-300`}
    >
      <span>🎯 זוהתה אסטרטגיה</span>
      {minutes.map((minute) => (
        <TimestampLink key={minute} videoId={videoId} t={parseTimeToSeconds(minute)} verified={false} />
      ))}
    </span>
  );
}

/**
 * @param {{ scan: object, domain?: string, videoId: string, isLegacy?: boolean, validUntilUtc?: string, notCovered?: string[], strategyDetected?: { hasStrategy: boolean, minutes?: string[], note?: string } }} props
 */
export function SummaryScanCard({ scan, domain, videoId, isLegacy = false, validUntilUtc, notCovered = [], strategyDetected }) {
  if (!scan) return null;
  const actions = Array.isArray(scan.top3) ? scan.top3 : [];
  const validity = validUntilUtc || scan.timeSensitivity?.validUntilUtc;

  return (
    <section
      dir="rtl"
      data-testid="summary-scan-card"
      data-summary-kind={isLegacy ? "legacy" : "v2"}
      aria-label="כרטיס סריקה"
      className="rounded-xl border border-indigo-200 bg-white px-4 py-3 text-right shadow-sm dark:border-indigo-500/30 dark:bg-zinc-950"
    >
      <div className="flex flex-wrap items-center gap-2">
        {scan.verdict ? (
          <span data-testid="scan-verdict" className={`${CHIP_CLASS} ${VERDICT_STYLES[scan.verdict]}`}>
            פסק דין: {SUMMARY_VERDICT_LABELS[scan.verdict]}
          </span>
        ) : (
          <span data-testid="scan-verdict" className={NEUTRAL_CHIP}>פסק דין: לא נקבע</span>
        )}
        <ConfidenceDots value={scan.confidence} />
        {domain && SUMMARY_DOMAIN_LABELS[domain] && <span className={NEUTRAL_CHIP}>{SUMMARY_DOMAIN_LABELS[domain]}</span>}
        <ValidityChip validUntilUtc={validity} />
        <StrategyPill strategyDetected={strategyDetected} videoId={videoId} />
        {isLegacy && <span className={NEUTRAL_CHIP} title="סיכום בפורמט הישן — בלי פסק דין ובלי זמנים מאומתים">סיכום ישן</span>}
      </div>

      {scan.verdictReason && (
        <p className="mt-1.5 text-xs text-slate-500 dark:text-zinc-400">{scan.verdictReason}</p>
      )}

      {scan.bottomLine && (
        <div className="mt-3">
          <h3 className="text-xs font-bold text-indigo-700 dark:text-indigo-300">שורה תחתונה</h3>
          <p data-testid="scan-bottom-line" className="mt-0.5 text-[15px] font-semibold leading-relaxed text-slate-900 dark:text-zinc-50">
            {scan.bottomLine}
          </p>
        </div>
      )}

      {actions.length > 0 && (
        <div className="mt-3">
          <h3 className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
            {actions.length === 1 ? "פעולה קונקרטית" : `${actions.length} פעולות קונקרטיות`}
          </h3>
          <ol className="mt-1 space-y-1.5">
            {actions.map((action, index) => (
              <li key={`${index}-${action.text}`} data-testid="scan-action" className="flex items-start gap-2 text-sm leading-relaxed text-slate-800 dark:text-zinc-200">
                <span className="mt-0.5 w-4 shrink-0 text-xs font-bold tabular-nums text-slate-400 dark:text-zinc-500">{index + 1}.</span>
                <span className="min-w-0 flex-1">{action.text}</span>
                <TimestampLink videoId={videoId} t={action.t} verified={action.tVerified} />
              </li>
            ))}
          </ol>
        </div>
      )}

      {(scan.whoFor || notCovered.length > 0) && (
        <dl className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-600 dark:border-zinc-800 dark:text-zinc-400">
          {scan.whoFor && (
            <div className="flex gap-1.5"><dt className="shrink-0 font-semibold">למי:</dt><dd>{scan.whoFor}</dd></div>
          )}
          {notCovered.length > 0 && (
            <div className="flex gap-1.5"><dt className="shrink-0 font-semibold">לא מכוסה בסרטון:</dt><dd>{notCovered.join(" · ")}</dd></div>
          )}
        </dl>
      )}
    </section>
  );
}

// Top of the "סיכום" tab: the scan card for every summary (v2, or built from a legacy summary),
// the domain card for v2 summaries, and the free copy-prompt / paste-JSON flow.
// Lives inside the existing summary tab — the 7 fixed tabs are unchanged.
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { addObservationToOpenDay, JOURNAL_EVENT, listJournalDays } from "@/lib/journal/dayJournal";
import { buildObservation, journalObservationIds } from "@/lib/journal/journalModel";
import { getSegments } from "@/lib/localSegmentStore";
import { buildLegacyScan } from "@/lib/summaryV2/legacyScan";
import { resolveSummaryDomain } from "@/lib/summaryV2/domain";
import { isSummaryV2 } from "@/lib/summaryV2/schema";
import { SummaryDomainBlock } from "./SummaryDomainBlock";
import { SummaryScanCard, TimestampLink } from "./SummaryScanCard";
import { SummaryV2Composer } from "./SummaryV2Composer";

const DETAILS_CLASS = "rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-950";
const SUMMARY_CLASS = "cursor-pointer select-none text-xs font-bold text-slate-700 dark:text-zinc-200";

const RULE_KIND_LABELS = { rule: "כלל", checklist: "צ׳קליסט", mistake: "טעות", pattern: "תבנית" };

// Rows of these markets_technical tables can be added to the daily journal.
const JOURNAL_ROW_KINDS = { setups: "setup", levels: "level" };
const JOURNAL_BUTTON = "rounded-lg border border-indigo-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 disabled:cursor-default disabled:border-emerald-200 disabled:text-emerald-700 dark:border-indigo-500/30 dark:bg-zinc-900 dark:text-indigo-300 dark:disabled:border-emerald-500/30 dark:disabled:text-emerald-300";

/** Observation ids already in the open day's journal (empty when no day is open). */
function readOpenJournalIds() {
  try {
    return journalObservationIds(listJournalDays().find((day) => day.status === "open")?.journal);
  } catch {
    return new Set();
  }
}

/**
 * @param {{
 *   video: object, videoId: string, transcriptText?: string, durationSeconds?: number,
 *   onSaveSummary: (summary: object) => boolean | Promise<boolean>,
 *   onDomainOverride: (domain: string | null) => void,
 * }} props
 */
export function SummaryV2Section({
  video,
  videoId,
  transcriptText = "",
  durationSeconds = null,
  onSaveSummary,
  onDomainOverride,
}) {
  // Only real caption timings feed the prompt markers and the evidence gate. A manually pasted
  // transcript without timestamps yields no segments, so no time link is ever invented for it.
  const segments = useMemo(() => {
    if (Array.isArray(video?.transcriptSegments) && video.transcriptSegments.length > 0) return video.transcriptSegments;
    return getSegments(videoId);
  }, [video?.transcriptSegments, video?.transcriptImportedAt, videoId]);
  const summary = isSummaryV2(video?.summaryV2) ? video.summaryV2 : null;
  const legacyScan = useMemo(() => (summary ? null : buildLegacyScan(video)), [summary, video]);
  // Scan actions that carry a transcript quote: the quote is shown in its own block under the cards.
  const actionQuotes = (summary?.scan?.top3 || []).filter((action) => action.quote);
  // The template for the NEXT summary: manual choice, else local keyword classification of the title.
  const resolved = useMemo(
    () => resolveSummaryDomain({ ...video, summaryV2: null }, { transcriptText }),
    [video, transcriptText],
  );

  // "הוסף ליומן" on setup / key-level rows: an explicit click writes the row to the open day's journal.
  const [journalIds, setJournalIds] = useState(readOpenJournalIds);
  useEffect(() => {
    const refresh = () => setJournalIds(readOpenJournalIds());
    window.addEventListener(JOURNAL_EVENT, refresh);
    return () => window.removeEventListener(JOURNAL_EVENT, refresh);
  }, []);

  const handleAddToJournal = (observation) => {
    const result = addObservationToOpenDay(observation);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    // The write fires JOURNAL_EVENT, and the listener above refreshes the "ביומן ✓" state.
    toast.success(result.createdDay ? "נפתח יום עבודה חדש והשורה נוספה ליומן" : result.added ? "נוסף ליומן" : "השורה כבר ביומן");
  };

  const renderJournalAction = (sectionKey, row) => {
    const kind = JOURNAL_ROW_KINDS[sectionKey];
    if (!kind) return null;
    const observation = buildObservation(kind, row, {
      videoId,
      mentor: video?.channelTitle || video?.channelName || "",
      videoTitle: video?.title || "",
      validUntilUtc: summary?.domainBlock?.validUntilUtc || summary?.scan?.timeSensitivity?.validUntilUtc || null,
      tickers: summary?.domainBlock?.tickers,
    });
    if (!observation) return null;
    const inJournal = journalIds.has(observation.id);
    return (
      <button
        type="button"
        data-testid="add-to-journal"
        data-obs-kind={kind}
        disabled={inJournal}
        onClick={() => handleAddToJournal(observation)}
        className={JOURNAL_BUTTON}
      >
        {inJournal ? "ביומן ✓" : "הוסף ליומן"}
      </button>
    );
  };

  return (
    <div dir="rtl" data-testid="summary-v2-section" className="space-y-2 text-right">
      {summary && (
        <SummaryScanCard
          scan={summary.scan}
          domain={summary.domain}
          videoId={videoId}
          validUntilUtc={summary.domainBlock?.validUntilUtc}
          notCovered={summary.notCovered}
          strategyDetected={summary.strategyDetected}
        />
      )}
      {!summary && legacyScan && <SummaryScanCard scan={legacyScan} videoId={videoId} isLegacy />}
      {!summary && !legacyScan && (
        <div data-testid="summary-v2-empty" className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-3 text-sm text-slate-600 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-300">
          אין עדיין סיכום לסרטון. העתק את הפרומפט ל-Gemini שלך והדבק כאן את התשובה — ללא עלות.
        </div>
      )}

      <SummaryV2Composer
        video={video}
        videoId={videoId}
        segments={segments}
        transcriptText={transcriptText}
        durationSeconds={durationSeconds}
        domain={resolved.domain}
        domainIsAuto={resolved.source !== "override"}
        onDomainChange={onDomainOverride}
        onSave={onSaveSummary}
      />

      {summary && (
        <>
          {/* Depth layer: the video retold in order. Rendered only when the summary carries it. */}
          {summary.overview?.length > 0 && (
            <details open data-testid="summary-v2-overview" className={DETAILS_CLASS}>
              <summary className={SUMMARY_CLASS}>סקירה — מה נאמר בסרטון</summary>
              <div className="mt-2 space-y-2">
                {summary.overview.map((paragraph, index) => (
                  <p key={index} className="text-sm leading-relaxed text-slate-800 dark:text-zinc-200">{paragraph}</p>
                ))}
              </div>
            </details>
          )}
          {summary.domainBlock && (
            <details open className={DETAILS_CLASS}>
              <summary className={SUMMARY_CLASS}>כרטיס תחום</summary>
              <div className="mt-2">
                <SummaryDomainBlock
                  domain={summary.domain}
                  domainBlock={summary.domainBlock}
                  videoId={videoId}
                  renderRowAction={summary.domain === "markets_technical" ? renderJournalAction : undefined}
                />
              </div>
            </details>
          )}
          {summary.chapters?.length > 0 && (
            <details className={DETAILS_CLASS}>
              <summary className={SUMMARY_CLASS}>פרקים ({summary.chapters.length})</summary>
              <ul className="mt-2 space-y-1.5">
                {summary.chapters.map((chapter, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm text-slate-800 dark:text-zinc-200">
                    <TimestampLink videoId={videoId} t={chapter.t} verified={chapter.tVerified} />
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold">{chapter.title}</span>
                      {chapter.gist && <span className="text-slate-600 dark:text-zinc-400"> — {chapter.gist}</span>}
                      {chapter.points?.length > 0 && (
                        <ul data-testid="summary-v2-chapter-points" className="mt-1 list-disc space-y-0.5 ps-4 text-[13px] text-slate-700 dark:text-zinc-300">
                          {chapter.points.map((point, pointIndex) => <li key={pointIndex}>{point}</li>)}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {actionQuotes.length > 0 && (
            <details data-testid="summary-v2-action-quotes" className={DETAILS_CLASS}>
              <summary className={SUMMARY_CLASS}>ציטוטים מאחורי הפעולות ({actionQuotes.length})</summary>
              <ul className="mt-2 space-y-1.5">
                {actionQuotes.map((action, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm text-slate-800 dark:text-zinc-200">
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{action.text}</span>
                      <span className="block text-xs text-slate-600 dark:text-zinc-400">״{action.quote}״</span>
                    </span>
                    <TimestampLink videoId={videoId} t={action.t} verified={action.tVerified} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          {summary.quotes?.length > 0 && (
            <details className={DETAILS_CLASS}>
              <summary className={SUMMARY_CLASS}>ציטוטים ({summary.quotes.length})</summary>
              <ul className="mt-2 space-y-1.5">
                {summary.quotes.map((quote, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm text-slate-800 dark:text-zinc-200">
                    <span className="min-w-0 flex-1">״{quote.text}״</span>
                    <TimestampLink videoId={videoId} t={quote.t} verified={quote.tVerified} />
                  </li>
                ))}
              </ul>
            </details>
          )}
          {summary.ruleCandidates?.length > 0 && (
            <details className={DETAILS_CLASS}>
              <summary className={SUMMARY_CLASS}>מועמדים לכללים ({summary.ruleCandidates.length})</summary>
              <ul className="mt-2 space-y-1.5">
                {summary.ruleCandidates.map((rule, index) => (
                  <li key={index} className="flex items-start gap-2 text-sm text-slate-800 dark:text-zinc-200">
                    <span className="shrink-0 rounded-full border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:border-zinc-700 dark:text-zinc-300">
                      {RULE_KIND_LABELS[rule.kind] || RULE_KIND_LABELS.rule}
                    </span>
                    <span className="min-w-0 flex-1">
                      {rule.if && <><span className="font-semibold">אם</span> {rule.if} </>}
                      {rule.then && <><span className="font-semibold">אז</span> {rule.then}</>}
                      {rule.quote && <span className="block text-xs text-slate-600 dark:text-zinc-400">״{rule.quote}״</span>}
                    </span>
                    <TimestampLink videoId={videoId} t={rule.t} verified={rule.tVerified} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}

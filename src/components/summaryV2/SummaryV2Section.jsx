// Top of the "סיכום" tab: the scan card for every summary (v2, or built from a legacy summary),
// the domain card for v2 summaries, and the free copy-prompt / paste-JSON flow.
// Lives inside the existing summary tab — the 7 fixed tabs are unchanged.
import { useMemo } from "react";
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
  // The template for the NEXT summary: manual choice, else local keyword classification of the title.
  const resolved = useMemo(
    () => resolveSummaryDomain({ ...video, summaryV2: null }, { transcriptText }),
    [video, transcriptText],
  );

  return (
    <div dir="rtl" data-testid="summary-v2-section" className="space-y-2 text-right">
      {summary && (
        <SummaryScanCard
          scan={summary.scan}
          domain={summary.domain}
          videoId={videoId}
          validUntilUtc={summary.domainBlock?.validUntilUtc}
          notCovered={summary.notCovered}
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
          {summary.domainBlock && (
            <details open className={DETAILS_CLASS}>
              <summary className={SUMMARY_CLASS}>כרטיס תחום</summary>
              <div className="mt-2">
                <SummaryDomainBlock domain={summary.domain} domainBlock={summary.domainBlock} videoId={videoId} />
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
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{chapter.title}</span>
                      {chapter.gist && <span className="text-slate-600 dark:text-zinc-400"> — {chapter.gist}</span>}
                    </span>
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

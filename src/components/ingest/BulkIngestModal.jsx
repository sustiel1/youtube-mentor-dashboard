// Bulk ingest queue ("תור קליטה"): paste a Gmail body or a list of links -> every YouTube video
// becomes one queue item -> FREE transcripts are fetched automatically with a live status per item.
// AI summarization never starts by itself: it begins only from the explicit button that shows the
// exact number of videos, and even then it is the free copy-to-GEM / paste-back flow — this
// component sends no request to any AI provider.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SummaryV2Composer } from "@/components/summaryV2/SummaryV2Composer";
import { extractYouTubeVideoIds } from "@/lib/ingest/extractYouTubeLinks";
import { createIngestQueueStore, INGEST_QUEUE_EVENT, INGEST_STATES } from "@/lib/ingest/ingestQueueStore";
import { runIngestQueue } from "@/lib/ingest/ingestRunner";
import { getSegments } from "@/lib/localSegmentStore";
import { getLocalVideos, saveLocalVideo, updateLocalVideo } from "@/lib/localVideoStore";
import { resolveSummaryDomain } from "@/lib/summaryV2/domain";
import { buildSummaryV2Patch } from "@/lib/summaryV2/persist";
import { TRANSCRIPT_ERROR_LABELS, TRANSCRIPT_STAGE_LABELS } from "@/lib/transcript/transcriptWaterfall";
import { parseYouTubeVideoId } from "@/lib/youtubeUrlParser";
import { isYoutubeIdDeleted } from "@/services/videoStorage";
import { buildExternalVideoObject } from "@/services/youtubeOEmbed";
import { fetchTranscriptWaterfall, validateTranscriptUsable } from "@/services/youtubeTranscript";

export const BULK_SUMMARY_BATCH_LIMIT = 10;

const BADGE_BASE = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap";
const BADGE_TONES = {
  neutral: "border-slate-200 bg-slate-50 text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  busy: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-300",
  ok: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-300",
  warn: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-300",
  error: "border-red-300 bg-red-50 text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300",
};
const BUTTON = "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
const BUTTON_SECONDARY = `${BUTTON} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200`;
const BUTTON_PRIMARY = `${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700`;
const LINK_BUTTON = "text-xs font-semibold text-indigo-700 hover:underline disabled:opacity-50 dark:text-indigo-300";

function describeStatus(item) {
  switch (item.state) {
    case INGEST_STATES.QUEUED:
      return { tone: "neutral", text: "ממתין" };
    case INGEST_STATES.FETCHING:
      return {
        tone: "busy",
        text: item.stage === "metadata" || !item.stage ? "מושך פרטי סרטון…" : `מושך תמלול: ${TRANSCRIPT_STAGE_LABELS[item.stage] || item.stage}…`,
      };
    case INGEST_STATES.TRANSCRIPT_OK: {
      const parts = ["תמלול ✓", TRANSCRIPT_STAGE_LABELS[item.transcript?.source], item.transcript?.lang];
      if (item.transcript?.isGenerated === true) parts.push("אוטומטי");
      if (item.transcript?.isGenerated === false) parts.push("ידני");
      return { tone: "ok", text: parts.filter(Boolean).join(" · ") };
    }
    case INGEST_STATES.TRANSCRIPT_FAILED:
      return { tone: "warn", text: `${TRANSCRIPT_ERROR_LABELS[item.transcript?.status] || "אין תמלול חינמי"} — נדרשת הדבקה ידנית` };
    case INGEST_STATES.SUMMARIZED:
      return { tone: "ok", text: "סוכם ✓" };
    case INGEST_STATES.FAILED:
      return { tone: "error", text: `שגיאה: ${item.error || "לא מזוהה"}` };
    default:
      return { tone: "neutral", text: item.state };
  }
}

function findLocalVideoByYoutubeId(videoId) {
  return getLocalVideos().find((video) => (
    video?.youtubeId === videoId || video?.videoId === videoId || parseYouTubeVideoId(video?.url) === videoId
  )) || null;
}

async function ensureVideoRecord(item) {
  const existing = findLocalVideoByYoutubeId(item.videoId);
  if (existing) return { videoRecordId: existing.id, title: existing.title, channelTitle: existing.channelTitle || existing.channelName };
  if (isYoutubeIdDeleted(item.videoId)) {
    throw new Error("הסרטון נמחק בעבר — הוסף אותו דרך \"הוסף סרטון\" כדי לשחזר");
  }
  const fresh = await buildExternalVideoObject(item.videoId, { source: "manual" });
  const added = saveLocalVideo(fresh);
  if (!added) {
    // Another flow may have added it in the meantime; otherwise the save itself failed.
    const raced = findLocalVideoByYoutubeId(item.videoId);
    if (!raced) throw new Error("שמירת הסרטון נכשלה — בדוק את שטח האחסון המקומי");
    return { videoRecordId: raced.id, title: raced.title, channelTitle: raced.channelTitle || raced.channelName };
  }
  return { videoRecordId: added.id, title: added.title, channelTitle: added.channelTitle || added.channelName };
}

async function fetchFreeTranscript(item, { signal, onStage }) {
  const result = await fetchTranscriptWaterfall(item.videoId, { signal, onStage });
  if (!result.ok) return result;

  const { segments, body, lang } = result.payload;
  const quality = validateTranscriptUsable({ segments }).transcriptQuality || "low";
  const current = findLocalVideoByYoutubeId(item.videoId);
  const alreadyHasTranscript = Boolean(current?.transcript || current?.manualTranscript);
  // A transcript the user already saved (for example a manual paste) is never overwritten by the queue.
  if (!alreadyHasTranscript) {
    const saved = updateLocalVideo(item.videoRecordId, {
      transcript: body,
      transcriptSegments: segments,
      transcriptSource: "youtube-timedtext",
      transcriptLanguage: lang || null,
      transcriptStatus: "youtube",
      transcriptQuality: quality,
      transcriptError: null,
      transcriptImportedAt: new Date().toISOString(),
    });
    if (!saved) throw new Error("התמלול נמשך, אך שמירתו ברשומת הסרטון נכשלה — לא דווחה הצלחה");
  }
  return { ...result, quality };
}

function SummarizeStep({ item, position, total, onSaved, onSkip, onExit }) {
  const video = useMemo(() => findLocalVideoByYoutubeId(item.videoId), [item.videoId]);
  const [domainOverride, setDomainOverride] = useState(null);
  const segments = useMemo(() => {
    const stored = getSegments(item.videoId);
    return Array.isArray(stored) && stored.length > 0 ? stored : (Array.isArray(video?.transcriptSegments) ? video.transcriptSegments : []);
  }, [item.videoId, video]);
  const transcriptText = video?.transcript || video?.manualTranscript || "";
  const resolved = useMemo(
    () => resolveSummaryDomain({ ...video, summaryV2: null }, { override: domainOverride, transcriptText }),
    [video, domainOverride, transcriptText],
  );

  const handleSave = (summary) => {
    if (!video) return false;
    const saved = updateLocalVideo(video.id, buildSummaryV2Patch(video, summary));
    if (!saved) return false;
    onSaved(item);
    return true;
  };

  return (
    <div data-testid="bulk-summarize-step" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
          סרטון <span className="tabular-nums">{position}</span> מתוך <span className="tabular-nums">{total}</span>: {item.title || item.videoId}
        </p>
        <button type="button" onClick={onExit} className={BUTTON_SECONDARY}>חזרה לתור</button>
      </div>
      <p className="text-xs text-slate-500 dark:text-zinc-400">
        הסיכום נעשה ב-Gemini שלך (מנוי, לא API): העתק את הפרומפט, הרץ אותו ב-GEM, והדבק כאן את ה-JSON. האפליקציה אינה שולחת שום בקשת AI.
      </p>
      {video ? (
        <SummaryV2Composer
          key={item.id}
          video={video}
          videoId={item.videoId}
          segments={segments}
          transcriptText={transcriptText}
          durationSeconds={typeof video.durationSeconds === "number" ? video.durationSeconds : null}
          domain={resolved.domain}
          domainIsAuto={resolved.source !== "override"}
          onDomainChange={setDomainOverride}
          onSave={handleSave}
          saveLabel={position < total ? "שמור והמשך לסרטון הבא" : "שמור וסיים"}
          defaultPasteOpen
        />
      ) : (
        <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-400">הסרטון כבר לא קיים בספרייה — דלג עליו.</p>
      )}
      <div className="flex justify-start">
        <button type="button" data-testid="bulk-summarize-skip" onClick={() => onSkip(item)} className={LINK_BUTTON}>דלג על הסרטון הזה</button>
      </div>
    </div>
  );
}

/**
 * @param {{ open: boolean, onClose: () => void, onOpenVideo?: (video: object) => void }} props
 */
export function BulkIngestModal({ open, onClose, onOpenVideo }) {
  const queryClient = useQueryClient();
  const store = useMemo(() => createIngestQueueStore(), []);
  const [items, setItems] = useState([]);
  const [pasteText, setPasteText] = useState("");
  const [storageError, setStorageError] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [summarizeIds, setSummarizeIds] = useState(null); // null = queue view; array = summarize flow
  const [skippedInFlow, setSkippedInFlow] = useState(() => new Set());
  const runInFlightRef = useRef(false);
  const abortRef = useRef(null);

  const refresh = useCallback(() => {
    try {
      setItems(store.list());
      setStorageError("");
    } catch (error) {
      setStorageError(error?.message || "קריאת תור הקליטה נכשלה");
    }
  }, [store]);

  useEffect(() => {
    if (!open) return undefined;
    try { store.recoverInterrupted(); } catch { /* refresh() reports the storage error */ }
    refresh();
    const onStorage = (event) => { if (!event.key || event.key.startsWith("ymd_ingest_")) refresh(); };
    window.addEventListener(INGEST_QUEUE_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(INGEST_QUEUE_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [open, refresh, store]);

  // Stop in-flight transcript requests when the dialog unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Stage A: metadata + free transcripts only.
  const startRun = useCallback(async () => {
    if (runInFlightRef.current) return; // in-flight lock: a double click starts one run
    runInFlightRef.current = true;
    setIsRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const summary = await runIngestQueue({
        store,
        signal: controller.signal,
        ensureVideo: ensureVideoRecord,
        fetchTranscript: fetchFreeTranscript,
      });
      if (!summary.started) {
        toast.info("משיכת תמלולים כבר רצה בלשונית אחרת");
      } else if (summary.aborted) {
        toast.info("המשיכה נעצרה");
      } else if (summary.processed > 0) {
        toast.success(`הסתיים: ${summary.ok} עם תמלול, ${summary.failed} בלי`);
      }
    } catch (error) {
      setStorageError(error?.message || "משיכת התמלולים נכשלה");
    } finally {
      runInFlightRef.current = false;
      abortRef.current = null;
      setIsRunning(false);
      queryClient.invalidateQueries({ queryKey: ["videos"] });
      refresh();
    }
  }, [queryClient, refresh, store]);

  const handleAdd = () => {
    const { videoIds, duplicates } = extractYouTubeVideoIds(pasteText);
    if (videoIds.length === 0) {
      toast.error("לא נמצאו קישורי YouTube בטקסט שהודבק");
      return;
    }
    try {
      const { added, skipped } = store.addVideoIds(videoIds, { sourceChannel: "paste" });
      setPasteText("");
      const skippedTotal = skipped.length + duplicates;
      toast.success(`נוספו ${added.length} סרטונים לתור${skippedTotal > 0 ? ` · ${skippedTotal} כפולים דולגו` : ""}`);
      refresh();
      if (added.length > 0) startRun();
    } catch (error) {
      setStorageError(error?.message || "הוספה לתור נכשלה");
    }
  };

  const mutate = (action) => {
    try { action(); refresh(); } catch (error) { setStorageError(error?.message || "עדכון התור נכשל"); }
  };

  const summarizable = items.filter((item) => item.state === INGEST_STATES.TRANSCRIPT_OK);
  const selected = summarizable.filter((item) => selectedIds.has(item.id));
  const queuedCount = items.filter((item) => item.state === INGEST_STATES.QUEUED).length;

  const toggleSelected = (id) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < BULK_SUMMARY_BATCH_LIMIT) next.add(id);
      else toast.info(`עד ${BULK_SUMMARY_BATCH_LIMIT} סרטונים במנה אחת`);
      return next;
    });
  };

  const selectAll = () => setSelectedIds(new Set(summarizable.slice(0, BULK_SUMMARY_BATCH_LIMIT).map((item) => item.id)));

  const summarizeItems = summarizeIds ? summarizeIds.map((id) => items.find((item) => item.id === id)).filter(Boolean) : [];
  const remaining = summarizeItems.filter((item) => item.state !== INGEST_STATES.SUMMARIZED && !skippedInFlow.has(item.id));
  const activeStep = summarizeIds ? remaining[0] || null : null;

  const exitSummarize = () => {
    setSummarizeIds(null);
    setSkippedInFlow(new Set());
    setSelectedIds(new Set());
    queryClient.invalidateQueries({ queryKey: ["videos"] });
  };

  const handleClose = () => {
    abortRef.current?.abort();
    onClose?.();
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) handleClose(); }}>
      <DialogContent dir="rtl" data-testid="bulk-ingest-modal" className="max-h-[90vh] max-w-3xl overflow-y-auto text-right">
        <DialogHeader>
          <DialogTitle className="text-right">תור קליטה — הוספת סרטונים בבאלק</DialogTitle>
          <DialogDescription className="text-right">
            הדבק גוף מייל מ-Gmail או רשימת קישורים. תמלולים חינמיים נמשכים אוטומטית; סיכום AI מתחיל רק בלחיצה שלך.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-6 pb-6 pt-4">
        {storageError && (
          <div role="alert" data-testid="bulk-storage-error" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-300">
            {storageError}
          </div>
        )}

        {summarizeIds ? (
          activeStep ? (
            <SummarizeStep
              key={activeStep.id}
              item={activeStep}
              position={summarizeItems.length - remaining.length + 1}
              total={summarizeItems.length}
              onSaved={(item) => mutate(() => store.update(item.id, { state: INGEST_STATES.SUMMARIZED }))}
              onSkip={(item) => setSkippedInFlow((current) => new Set(current).add(item.id))}
              onExit={exitSummarize}
            />
          ) : (
            <div data-testid="bulk-summarize-done" className="space-y-3 text-sm text-slate-800 dark:text-zinc-200">
              <p>
                הסתיים: {summarizeItems.filter((item) => item.state === INGEST_STATES.SUMMARIZED).length} סוכמו
                {skippedInFlow.size > 0 ? `, ${skippedInFlow.size} דולגו` : ""}.
              </p>
              <button type="button" onClick={exitSummarize} className={BUTTON_PRIMARY}>חזרה לתור</button>
            </div>
          )
        ) : (
          <>
            <div className="space-y-2">
              <label htmlFor="bulk-paste-input" className="block text-xs font-semibold text-slate-600 dark:text-zinc-300">
                טקסט עם קישורי YouTube
              </label>
              <textarea
                id="bulk-paste-input"
                data-testid="bulk-paste-input"
                dir="ltr"
                rows={4}
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
                placeholder="הדבק כאן מייל שלם או רשימת קישורים — כל הקישורים יחולצו, כפולים יוסרו"
                className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-800 placeholder:text-right dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" data-testid="bulk-add-button" onClick={handleAdd} disabled={pasteText.trim().length === 0} className={BUTTON_PRIMARY}>
                  חלץ קישורים והוסף לתור
                </button>
                {isRunning ? (
                  <button type="button" data-testid="bulk-stop-button" onClick={() => abortRef.current?.abort()} className={BUTTON_SECONDARY}>עצור משיכה</button>
                ) : (
                  <button type="button" data-testid="bulk-run-button" onClick={startRun} disabled={queuedCount === 0} className={BUTTON_SECONDARY}>
                    משוך תמלולים חינמיים ({queuedCount})
                  </button>
                )}
              </div>
            </div>

            {items.length === 0 ? (
              <p data-testid="bulk-empty" className="rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500 dark:border-zinc-700 dark:text-zinc-400">
                התור ריק.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-zinc-800">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                      <th scope="col" className="w-8 px-2 py-1.5"><span className="sr-only">בחירה לסיכום</span></th>
                      <th scope="col" className="px-2 py-1.5 text-start font-semibold">סרטון</th>
                      <th scope="col" className="px-2 py-1.5 text-start font-semibold">סטטוס</th>
                      <th scope="col" className="px-2 py-1.5 text-start font-semibold">פעולות</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => {
                      const status = describeStatus(item);
                      const canSelect = item.state === INGEST_STATES.TRANSCRIPT_OK;
                      const canRetry = item.state === INGEST_STATES.FAILED || item.state === INGEST_STATES.TRANSCRIPT_FAILED;
                      return (
                        <tr key={item.id} data-testid="bulk-item" data-video-id={item.videoId} data-state={item.state} className="border-b border-slate-100 last:border-b-0 dark:border-zinc-900">
                          <td className="px-2 py-1.5 align-top">
                            <input
                              type="checkbox"
                              aria-label={`בחר לסיכום: ${item.title || item.videoId}`}
                              checked={selectedIds.has(item.id)}
                              disabled={!canSelect}
                              onChange={() => toggleSelected(item.id)}
                              className="h-3.5 w-3.5 accent-indigo-600"
                            />
                          </td>
                          <td className="px-2 py-1.5 align-top text-start">
                            <div className="font-medium text-slate-900 dark:text-zinc-100">{item.title || "(ממתין לפרטי הסרטון)"}</div>
                            <div className="text-xs text-slate-500 dark:text-zinc-400">
                              {item.channelTitle && <span>{item.channelTitle} · </span>}
                              <span dir="ltr" className="font-mono">{item.videoId}</span>
                            </div>
                          </td>
                          <td className="px-2 py-1.5 align-top text-start">
                            <span data-testid="bulk-item-status" className={`${BADGE_BASE} ${BADGE_TONES[status.tone]}`}>{status.text}</span>
                          </td>
                          <td className="px-2 py-1.5 align-top text-start">
                            <div className="flex flex-wrap gap-x-3 gap-y-1">
                              {item.videoRecordId && onOpenVideo && (
                                <button
                                  type="button"
                                  className={LINK_BUTTON}
                                  onClick={() => {
                                    const video = findLocalVideoByYoutubeId(item.videoId);
                                    if (video) { handleClose(); onOpenVideo(video); }
                                  }}
                                >
                                  פתח
                                </button>
                              )}
                              {canRetry && (
                                <button
                                  type="button"
                                  className={LINK_BUTTON}
                                  disabled={isRunning}
                                  onClick={() => mutate(() => store.update(item.id, { state: INGEST_STATES.QUEUED, stage: null, error: null }))}
                                >
                                  נסה שוב
                                </button>
                              )}
                              <button
                                type="button"
                                className={LINK_BUTTON}
                                disabled={item.state === INGEST_STATES.FETCHING}
                                onClick={() => mutate(() => store.remove(item.id))}
                              >
                                הסר מהתור
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 dark:border-zinc-800">
              <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-zinc-400">
                <button type="button" onClick={selectAll} disabled={summarizable.length === 0} className={LINK_BUTTON}>
                  בחר את כל הסרטונים עם תמלול
                </button>
                <span>עד {BULK_SUMMARY_BATCH_LIMIT} במנה · הסרטונים בתור נשמרים בספרייה מיד</span>
              </div>
              <button
                type="button"
                data-testid="bulk-summarize-button"
                data-count={selected.length}
                disabled={selected.length === 0 || isRunning}
                onClick={() => { setSkippedInFlow(new Set()); setSummarizeIds(selected.map((item) => item.id)); }}
                title="פותח סיכום ידני: העתקת פרומפט ל-Gemini שלך והדבקת התשובה. ללא קריאת API וללא עלות."
                className={BUTTON_PRIMARY}
              >
                סכם {selected.length} {selected.length === 1 ? "סרטון" : "סרטונים"} — ידני, ללא עלות
              </button>
            </div>
          </>
        )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

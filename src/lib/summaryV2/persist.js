// Record patch for saving a validated ymd_summary_v2 summary on a video.
// Additive only: legacy summary fields are left untouched (no destructive conversion).

/**
 * @param {object} video the stored video record
 * @param {object} summary a normalized summary (`normalizeSummaryV2(...).value`)
 * @param {string} [nowIso]
 */
export function buildSummaryV2Patch(video, summary, nowIso = new Date().toISOString()) {
  return {
    // `firstSavedAtUtc` survives re-saves: exports derive stable ids from it (savedAtUtc moves on every save).
    summaryV2: { ...summary, savedAtUtc: nowIso, firstSavedAtUtc: video?.summaryV2?.firstSavedAtUtc || video?.summaryV2?.savedAtUtc || nowIso },
    // A summarized video counts as analyzed, which also protects it from the 30-day cleanup.
    analyzedAt: video?.analyzedAt || nowIso,
    analysisStatus: 'analyzed',
  };
}

// /verify E2E — the core flows listed in VERIFY_CONTRACT.md §5.
// Hermetic: a synthetic video is seeded into a temporary browser profile, and every request that
// would reach YouTube is answered locally. No AI endpoint is called; the test asserts that.
// Waits only on selectors / assertions — no fixed sleeps.
import { test, expect } from '@playwright/test';

const VIDEO_ID = 'ymdVerify01';
const RECORD_ID = `ext_${VIDEO_ID}`;
const TITLE = 'סרטון בדיקת חוזה — ניתוח טכני של NVDA';
const VIDEOS_KEY = 'yt_mentor_videos_v2';
const BULK_OK_ID = 'ymdBulkOk01';
const BULK_MISS_ID = 'ymdBulkNo02';

const SEED_VIDEO = {
  id: RECORD_ID,
  videoId: VIDEO_ID,
  youtubeId: VIDEO_ID,
  url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
  title: TITLE,
  thumbnail: '',
  channelTitle: 'ערוץ בדיקה',
  source: 'manual',
  addedManually: true,
  status: 'new',
  analysisStatus: 'not_analyzed',
  learningStatus: 'not_started',
  isSaved: false,
  isPermanent: true,
  topicIds: [],
  tags: [],
  aiChapters: [],
  chapters: [],
};

const MANUAL_TRANSCRIPT = 'זהו תמלול ידני לבדיקת החוזה. הדובר מסביר שרק סגירה יומית מעל 135 מאשרת את הפריצה במניית NVDA, ושהסטופ יושב ב-128.';

const SUMMARY_V2 = {
  schema: 'ymd_summary_v2',
  domain: 'markets_technical',
  videoId: VIDEO_ID,
  lang: 'he',
  scan: {
    bottomLine: 'NVDA מתחת להתנגדות 135 — כניסה רק אחרי סגירה יומית מעליה.',
    verdict: 'act',
    verdictReason: 'לא צוין בתמלול',
    confidence: 4,
    top3: [
      { text: 'הגדר התראת מחיר על 135', t: '12:34', quote: 'רק סגירה יומית מעל 135' },
      { text: 'קבע סטופ ב-128', t: 800 },
      { text: 'בדוק נפח מסחר ביום הפריצה', t: 900 },
    ],
    whoFor: 'סוחרי סווינג',
  },
  domainBlock: {
    regime: { value: 'Risk-On', why: 'המדדים במגמה עולה' },
    levels: [{ symbol: 'NVDA', type: 'resistance', price: 135, condition: 'לא צוין בתמלול', t: 754 }],
    bearCase: [{ text: 'לא צוין בתמלול' }],
  },
  notCovered: ['לא צוין בתמלול'],
};

// POST requests to these endpoints are paid model calls. (GET /api/claude-video-analyze/status only
// reports whether a key is configured and calls no model.)
const PAID_AI = [
  /\/api\/gemini-/, /\/api\/claude-/, /\/api\/analyze-video/, /\/api\/political-summary/,
  /\/api\/generate-row-timestamps/, /api\.anthropic\.com/, /generativelanguage\.googleapis\.com/,
];

const readVideo = (page, recordId = RECORD_ID) => page.evaluate(({ key, id }) => {
  const list = JSON.parse(localStorage.getItem(key) || '[]');
  return list.find((video) => video.id === id) || null;
}, { key: VIDEOS_KEY, id: recordId });

async function openSeededVideo(page) {
  await page.goto('/');
  await expect(page.getByTestId('page-dashboard')).toBeVisible();
  // Click the thumbnail area: the title itself is a link that opens YouTube.
  await page.locator(`[data-testid="video-card"][data-video-id="${RECORD_ID}"] .aspect-video`).first().click();
  await expect(page.getByTestId('summary-v2-section')).toBeVisible();
}

test('verify contract: open video, save manual transcript, paste GEM summary, bulk queue — with zero paid AI calls', async ({ page }) => {
  test.setTimeout(180_000);
  const paidRequests = [];
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    if (request.method() === 'POST' && PAID_AI.some((pattern) => pattern.test(request.url()))) {
      paidRequests.push(`${request.method()} ${request.url()}`);
    }
  });

  // Seed once per profile: a reload must read what the app itself saved, not a fresh seed.
  await page.addInitScript(({ key, video }) => {
    if (!localStorage.getItem(key)) {
      const now = new Date().toISOString();
      localStorage.setItem(key, JSON.stringify([{ ...video, addedAt: now, fetchedAt: now, publishedAt: now }]));
    }
  }, { key: VIDEOS_KEY, video: SEED_VIDEO });

  // Nothing in this test may reach YouTube (a fresh profile would otherwise auto-scan the channel feeds).
  await page.route('**/api/rss**', (route) => route.abort());
  await page.route('**/www.youtube.com/oembed**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ title: 'סרטון מהתור', author_name: 'ערוץ בדיקה' }),
  }));
  await page.route('**/api/youtube-video-metadata**', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({}),
  }));
  await page.route('**/api/youtube-transcript**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('v') !== BULK_OK_ID) {
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'NO_CAPTIONS', message: 'אין כתוביות לסרטון' }) });
    }
    const segments = Array.from({ length: 30 }, (_, index) => ({ text: `משפט מספר ${index + 1} מתוך התמלול`, startSeconds: index * 5, durationSeconds: 5 }));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, body: segments.map((s) => s.text).join(' '), segments, lang: 'iw', isGenerated: true, source: 'youtube-transcript' }),
    });
  });

  await test.step('5.1 dashboard loads in RTL', async () => {
    await page.goto('/');
    await expect(page.getByTestId('page-dashboard')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dir)).toBe('rtl');
  });

  await test.step('5.2 open the seeded video', async () => {
    await openSeededVideo(page);
    await expect(page.getByText(TITLE).first()).toBeVisible();
  });

  await test.step('5.3 manual transcript is saved and survives reload', async () => {
    await page.getByRole('button', { name: /הדבק תמלול ידני/ }).first().click();
    await page.getByTestId('manual-transcript-input').fill(MANUAL_TRANSCRIPT);
    await page.getByTestId('manual-transcript-save').click();
    await expect.poll(async () => (await readVideo(page))?.manualTranscript).toBe(MANUAL_TRANSCRIPT);
    expect((await readVideo(page)).transcriptStatus).toBe('manual');
    expect(paidRequests, 'saving a transcript must not start an AI analysis').toEqual([]);

    await page.reload();
    await expect(page.getByTestId('page-dashboard')).toBeVisible();
    expect((await readVideo(page)).manualTranscript).toBe(MANUAL_TRANSCRIPT);
  });

  await test.step('5.4 pasted ymd_summary_v2 renders the scan card and survives reload', async () => {
    await openSeededVideo(page);
    const section = page.getByTestId('summary-v2-section');
    await section.getByTestId('summary-paste-toggle').click();

    // A summary that belongs to another video is rejected and nothing is saved.
    await section.getByTestId('summary-paste-input').fill(JSON.stringify({ ...SUMMARY_V2, videoId: 'zzOtherVid9' }));
    await section.getByTestId('summary-save').click();
    await expect(section.getByTestId('summary-paste-errors')).toContainText('שייך לסרטון אחר');
    expect((await readVideo(page)).summaryV2).toBeUndefined();

    await section.getByTestId('summary-paste-input').fill(JSON.stringify(SUMMARY_V2));
    await section.getByTestId('summary-save').click();

    const card = section.locator('[data-testid="summary-scan-card"][data-summary-kind="v2"]');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('scan-bottom-line')).toHaveText(SUMMARY_V2.scan.bottomLine);
    await expect(card.getByTestId('scan-verdict')).toHaveText('פסק דין: לפעול');
    await expect(card.getByTestId('scan-action')).toHaveCount(3);
    const links = card.getByTestId('summary-timestamp-link');
    await expect(links).toHaveCount(3);
    await expect(links.nth(0)).toHaveAttribute('href', `https://www.youtube.com/watch?v=${VIDEO_ID}&t=754s`);
    await expect(links.nth(1)).toHaveAttribute('href', `https://www.youtube.com/watch?v=${VIDEO_ID}&t=800s`);
    await expect(section.getByTestId('summary-domain-block')).toHaveAttribute('data-domain', 'markets_technical');
    await expect(section.getByText('לא צוין בתמלול')).toHaveCount(0);

    const stored = await readVideo(page);
    expect(stored.summaryV2.scan.top3).toHaveLength(3);
    expect(JSON.stringify(stored.summaryV2)).not.toContain('לא צוין');

    await page.reload();
    await openSeededVideo(page);
    await expect(page.locator('[data-testid="summary-scan-card"][data-summary-kind="v2"]').getByTestId('scan-bottom-line'))
      .toHaveText(SUMMARY_V2.scan.bottomLine);
  });

  await test.step('5.5 bulk queue: duplicates collapse, free transcripts run, summary count is exact', async () => {
    await page.goto('/');
    await page.getByTestId('dashboard-bulk-ingest').click();
    const modal = page.getByTestId('bulk-ingest-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('bulk-summarize-button')).toBeDisabled();

    await modal.getByTestId('bulk-paste-input').fill([
      'From: updates@example.com',
      `https://www.youtube.com/watch?v=${BULK_OK_ID}&t=10s`,
      `https://youtu.be/${BULK_OK_ID}`,
      `https://www.google.com/url?q=https://www.youtube.com/watch%3Fv%3D${BULK_MISS_ID}&sa=D`,
    ].join('\n'));
    await modal.getByTestId('bulk-add-button').click();

    await expect(modal.getByTestId('bulk-item')).toHaveCount(2);
    const okRow = modal.locator(`[data-testid="bulk-item"][data-video-id="${BULK_OK_ID}"]`);
    const missRow = modal.locator(`[data-testid="bulk-item"][data-video-id="${BULK_MISS_ID}"]`);
    await expect(okRow).toHaveAttribute('data-state', 'transcript_ok');
    await expect(okRow.getByTestId('bulk-item-status')).toContainText('תמלול ✓');
    await expect(missRow).toHaveAttribute('data-state', 'transcript_failed');
    await expect(missRow.getByTestId('bulk-item-status')).toContainText('נדרשת הדבקה ידנית');

    // Transcripts were fetched automatically; summarization was not started by anything.
    const summarize = modal.getByTestId('bulk-summarize-button');
    await expect(summarize).toBeDisabled();
    await expect(summarize).toHaveAttribute('data-count', '0');
    await okRow.getByRole('checkbox').check();
    await expect(summarize).toBeEnabled();
    await expect(summarize).toHaveText('סכם 1 סרטון — ידני, ללא עלות');
    await expect(missRow.getByRole('checkbox')).toBeDisabled();

    await summarize.click();
    await expect(modal.getByTestId('bulk-summarize-step')).toBeVisible();
    expect((await readVideo(page, `ext_${BULK_OK_ID}`)).transcriptStatus).toBe('youtube');
  });

  expect(paidRequests, '5.6 iron rule: no paid AI request in any flow').toEqual([]);
  expect(pageErrors, '5.7 no uncaught page errors').toEqual([]);
});

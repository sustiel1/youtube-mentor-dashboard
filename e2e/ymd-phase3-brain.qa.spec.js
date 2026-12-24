// Phase 3 E2E — Brain rules, daily journal, validated exports and ymd_summary_v2 in the GEM paste window.
// Hermetic: synthetic videos are seeded into a temporary browser profile; nothing reaches YouTube.
// The test asserts that no paid AI request and no request to the XMI port (5193) is ever sent.
// Waits only on selectors / assertions — no fixed sleeps.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const VIDEOS_KEY = 'yt_mentor_videos_v2';
const DAYS_KEY = 'workspace_days_v1';
const TECH_ID = 'ymdP3Tech01';
const MACRO_ID = 'ymdP3Macr02';
const DEV_ID = 'ymdP3Devl03';

const baseVideo = (videoId, title, channelTitle) => ({
  id: `ext_${videoId}`,
  videoId,
  youtubeId: videoId,
  url: `https://www.youtube.com/watch?v=${videoId}`,
  title,
  thumbnail: '',
  channelTitle,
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
});

const RULE_A = { kind: 'rule', if: 'המחיר נסגר מעל ההתנגדות בנפח גבוה', then: 'נכנסים לפוזיציה', t: 754, quote: 'רק סגירה מעל ההתנגדות' };
const RULE_B = { kind: 'mistake', if: 'ה-RSI מעל 70', then: 'לא מוסיפים לפוזיציה' };

// Pasted by the test into the classic GEM window of the technical video.
const TECH_SUMMARY = {
  schema: 'ymd_summary_v2',
  domain: 'markets_technical',
  videoId: TECH_ID,
  lang: 'he',
  scan: {
    bottomLine: 'NVDA מתחת להתנגדות 135 — כניסה רק אחרי סגירה יומית מעליה.',
    verdict: 'act',
    confidence: 4,
    top3: [{ text: 'הגדר התראת מחיר על 135', t: 754 }],
  },
  domainBlock: {
    regime: { value: 'Risk-On', why: 'המדדים במגמה עולה' },
    tickers: [{ symbol: 'NVDA', bias: 'bullish', timeframe: 'swing' }],
    levels: [{ symbol: 'NVDA', type: 'resistance', price: 135, condition: 'סגירה מעל', t: 754 }],
    setups: [{ symbol: 'NVDA', pattern: 'פריצת התנגדות', entry: 133, stop: 128, target: 145, rr: 2.4, invalidation: 'סגירה מתחת ל-128', t: 800 }],
    validUntilUtc: '2099-12-31T21:00:00Z',
  },
  ruleCandidates: [RULE_A, RULE_B],
};

const savedSummary = (videoId, domain, extra) => ({
  schema: 'ymd_summary_v2', domain, videoId, lang: 'he',
  scan: { bottomLine: `שורה תחתונה של ${videoId}`, verdict: 'learn', top3: [] },
  ...extra,
});

const PAID_AI = [
  /\/api\/gemini-/, /\/api\/claude-/, /\/api\/analyze-video/, /\/api\/political-summary/,
  /\/api\/generate-row-timestamps/, /api\.anthropic\.com/, /generativelanguage\.googleapis\.com/,
];

const readStore = (page, key) => page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) || '[]'), key);
const todayIL = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());

async function openVideo(page, videoId) {
  await page.goto('/');
  await expect(page.getByTestId('page-dashboard')).toBeVisible();
  await page.locator(`[data-testid="video-card"][data-video-id="ext_${videoId}"] .aspect-video`).first().click();
  await expect(page.getByTestId('summary-v2-section')).toBeVisible();
}

async function openDrawer(page) {
  await page.goto('/');
  await expect(page.getByTestId('page-dashboard')).toBeVisible();
  await page.getByTestId('dashboard-iron-rules').click();
  const drawer = page.getByTestId('iron-rules-drawer');
  await expect(drawer).toBeVisible();
  return drawer;
}

async function downloadJson(page, trigger) {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
  return { name: download.suggestedFilename(), json: JSON.parse(await readFile(await download.path(), 'utf8')) };
}

test('phase 3: GEM paste of ymd_summary_v2, add to journal, Brain inbox actions, Iron Rules drawer, validated exports', async ({ page, context }) => {
  test.setTimeout(180_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const paidRequests = [];
  const xmiRequests = [];
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('request', (request) => {
    const url = request.url();
    if (request.method() === 'POST' && PAID_AI.some((pattern) => pattern.test(url))) paidRequests.push(`POST ${url}`);
    if (/:5193\b/.test(url)) xmiRequests.push(url);
  });

  // Seed once per profile: a reload must read what the app itself saved, not a fresh seed.
  await page.addInitScript(({ key, videos }) => {
    if (localStorage.getItem(key)) return;
    const now = new Date().toISOString();
    localStorage.setItem(key, JSON.stringify(videos.map((video) => ({
      ...video,
      addedAt: now,
      fetchedAt: now,
      publishedAt: now,
      ...(video.summaryV2 ? { summaryV2: { ...video.summaryV2, savedAtUtc: now }, analysisStatus: 'analyzed', analyzedAt: now } : {}),
    }))));
  }, {
    key: VIDEOS_KEY,
    videos: [
      baseVideo(TECH_ID, 'שלב 3 — ניתוח טכני של NVDA', 'מנטור טכני'),
      {
        ...baseVideo(MACRO_ID, 'שלב 3 — מאקרו שבועי', 'מנטור מאקרו'),
        summaryV2: savedSummary(MACRO_ID, 'macro', {
          domainBlock: {
            regime: { value: 'Risk-Off', why: 'תשואות עולות' },
            indicators: [{ metric: 'CPI', value: '3.1%', implication: 'לחץ על מניות צמיחה' }],
          },
          // Almost the same wording as RULE_A: the inbox should offer a merge.
          ruleCandidates: [{ kind: 'rule', if: 'המחיר נסגר מעל ההתנגדות בנפח גבוה', then: 'אפשר להיכנס לפוזיציה', t: 300 }],
        }),
      },
      {
        ...baseVideo(DEV_ID, 'שלב 3 — בדיקות E2E עם Playwright', 'ערוץ פיתוח'),
        summaryV2: savedSummary(DEV_ID, 'ai_dev', {
          ruleCandidates: [{ kind: 'pattern', if: 'שינית קומפוננטה', then: 'טען את הדף בדפדפן ובדוק שאין שגיאות' }],
        }),
      },
    ],
  });

  await page.route('**/api/rss**', (route) => route.abort());
  await page.route('**/api/youtube-video-metadata**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) }));
  await page.route('**/api/youtube-transcript**', (route) => route.fulfill({
    status: 404, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'NO_CAPTIONS', message: 'אין כתוביות לסרטון' }),
  }));

  await test.step('GEM paste window: a ymd_summary_v2 payload is validated and saved to the video summaryV2 record', async () => {
    await openVideo(page, TECH_ID);
    await page.getByRole('button', { name: /GEMS JSON/ }).first().click();
    const input = page.getByTestId('gems-paste-input');
    const apply = page.getByTestId('gems-apply');
    await expect(input).toBeVisible();

    // A summary of another video is rejected by the v2 validator: nothing can be saved.
    await input.fill(JSON.stringify({ ...TECH_SUMMARY, videoId: 'zzOtherVid9' }));
    await expect(apply).toBeDisabled();
    await expect(page.getByText(/שייך לסרטון אחר/).first()).toBeVisible();

    await input.fill(JSON.stringify(TECH_SUMMARY));
    await expect(apply).toBeEnabled();
    await expect(apply).toHaveText('שמור סיכום v2');
    await apply.click();
    await expect(input).toBeHidden();

    const card = page.locator('[data-testid="summary-scan-card"][data-summary-kind="v2"]');
    await expect(card.getByTestId('scan-bottom-line')).toHaveText(TECH_SUMMARY.scan.bottomLine);
    const stored = (await readStore(page, VIDEOS_KEY)).find((video) => video.id === `ext_${TECH_ID}`);
    expect(stored.summaryV2.schema).toBe('ymd_summary_v2');
    expect(stored.summaryV2.videoId).toBe(TECH_ID);
    expect(stored.summaryV2.domainBlock.setups).toHaveLength(1);
    expect(stored.summaryV2.savedAtUtc).toBeTruthy();
    expect(stored.analysisStatus).toBe('analyzed');
  });

  await test.step('"הוסף ליומן" on a setup row and on a key-level row writes to the day journal (schemaVersion 2, Israel date)', async () => {
    const block = page.getByTestId('summary-domain-block');
    const setupButton = block.locator('[data-testid="add-to-journal"][data-obs-kind="setup"]');
    const levelButton = block.locator('[data-testid="add-to-journal"][data-obs-kind="level"]');
    await expect(setupButton).toHaveCount(1);
    await expect(levelButton).toHaveCount(1);
    await expect(setupButton).toHaveText('הוסף ליומן');

    await setupButton.click();
    await expect(setupButton).toHaveText('ביומן ✓');
    await expect(setupButton).toBeDisabled();
    await levelButton.click();
    await expect(levelButton).toBeDisabled();

    const days = await readStore(page, DAYS_KEY);
    expect(days).toHaveLength(1);
    expect(days[0].schemaVersion).toBe(2);
    expect(days[0].status).toBe('open');
    expect(days[0].dateKeyIL).toBe(todayIL());
    expect(days[0].journal.setups).toHaveLength(1);
    expect(days[0].journal.setups[0].obs.symbol).toBe('NVDA');
    expect(days[0].journal.setups[0].obsId).toMatch(/^obs:[0-9a-f]{64}$/);
    expect(days[0].journal.levelsToWatch).toHaveLength(1);

    // After a reload the rows are still marked as being in the journal.
    await openVideo(page, TECH_ID);
    await expect(page.locator('[data-testid="add-to-journal"][data-obs-kind="setup"]')).toHaveText('ביומן ✓');
  });

  await test.step('Brain inbox: candidates are extracted locally; approve, merge, edit and reject are explicit', async () => {
    const drawer = await openDrawer(page);
    await expect(drawer.getByTestId('rule-card')).toHaveCount(0);
    await drawer.getByTestId('brain-tab-inbox').click();
    await expect(drawer.getByTestId('inbox-count')).toHaveText('4');
    const item = (text) => drawer.getByTestId('inbox-item').filter({ hasText: text });

    // אשר — RULE_A becomes a card.
    await item('אז נכנסים לפוזיציה').getByTestId('inbox-approve').click();
    await expect(drawer.getByTestId('inbox-count')).toHaveText('3');

    // מזג — the near-duplicate from the macro video is offered as a merge and adds evidence to the same card.
    const similar = item('אפשר להיכנס לפוזיציה');
    await expect(similar.getByTestId('inbox-similar-match')).toBeVisible();
    await similar.getByTestId('inbox-merge').click();
    await expect(drawer.getByTestId('inbox-count')).toHaveText('2');

    // ערוך — change the wording, then approve the edited rule.
    const editable = item('שינית קומפוננטה');
    await editable.getByTestId('inbox-edit').click();
    await drawer.getByTestId('inbox-edit-then').fill('טען את הדף בדפדפן ודרוש אפס שגיאות דף');
    await drawer.getByTestId('inbox-edit-save').click();
    const edited = item('ודרוש אפס שגיאות דף');
    await expect(edited.getByTestId('inbox-item-text')).toContainText('שינית קומפוננטה');
    await edited.getByTestId('inbox-approve').click();

    // דחה — no card is created.
    await item('RSI').getByTestId('inbox-reject').click();
    await expect(drawer.getByTestId('inbox-empty')).toBeVisible();

    const cards = await readStore(page, 'ymd_rule_cards_v1');
    expect(cards).toHaveLength(2);
    const trading = cards.find((card) => card.domain === 'markets_technical');
    expect(trading.id).toMatch(/^rule:[0-9a-f]{64}$/);
    expect(trading.evidence.map((evidence) => evidence.videoId)).toEqual([TECH_ID, MACRO_ID]);
    expect(trading.evidence[0].t).toBe(754);
    expect(trading.confidence).toBe(3);
    const inbox = await readStore(page, 'ymd_rule_inbox_v1');
    expect(inbox.map((entry) => entry.status).sort()).toEqual(['approved', 'approved', 'merged', 'rejected']);
  });

  await test.step('Iron Rules drawer: מסחר / בנייה segments, instant search, state survives a reload, rejected rule stays out', async () => {
    const drawer = await openDrawer(page);
    await expect(drawer.getByTestId('rules-segment-trading')).toContainText('מסחר');
    await expect(drawer.getByTestId('rules-segment-trading')).toContainText('1');
    await expect(drawer.getByTestId('rules-segment-building')).toContainText('בנייה');
    await expect(drawer.getByTestId('rules-segment-building')).toContainText('1');
    await expect(drawer.getByTestId('inbox-count')).toHaveText('0');

    const cards = drawer.getByTestId('rule-card');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('המחיר נסגר מעל ההתנגדות בנפח גבוה');
    await expect(cards.first().getByTestId('rule-evidence-count')).toHaveAttribute('data-count', '2');
    await expect(cards.first().getByTestId('summary-timestamp-link').first()).toHaveAttribute('href', `https://www.youtube.com/watch?v=${TECH_ID}&t=754s`);

    await drawer.getByTestId('rules-search').fill('אין כלל כזה');
    await expect(drawer.getByTestId('rules-empty')).toBeVisible();
    await drawer.getByTestId('rules-search').fill('התנגדות נפח');
    await expect(cards).toHaveCount(1);
    await drawer.getByTestId('rules-search').fill('');

    await drawer.getByTestId('rules-segment-building').click();
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('ודרוש אפס שגיאות דף');
  });

  await test.step('journal: header fields are saved; the XMI export is blocked until a regime and a bottom line exist', async () => {
    const drawer = await openDrawer(page);
    await drawer.getByTestId('brain-tab-journal').click();
    const journal = drawer.getByTestId('journal-panel');
    await expect(journal).toHaveAttribute('data-date-key-il', todayIL());
    await expect(journal.getByTestId('journal-setup')).toHaveCount(1);
    await expect(journal.getByTestId('journal-setup')).toHaveAttribute('data-status', 'open');
    await expect(journal.getByTestId('journal-level')).toHaveCount(1);
    await expect(journal.getByTestId('journal-expired')).toHaveCount(0);

    await journal.getByTestId('export-xmi-copy').click();
    await expect(journal.getByTestId('export-errors')).toContainText('משטר שוק');

    await journal.getByTestId('journal-regime').selectOption('Risk-On');
    await journal.getByTestId('journal-bottom-line').fill('יום חיובי: NVDA לפני פריצה, מחכים לסגירה מעל 135.');
    await journal.getByTestId('journal-plan').fill('לבדוק סגירה מעל 135\nלעדכן סטופ');
    await expect(journal.getByTestId('export-xmi-download')).toBeDisabled();
    await journal.getByTestId('journal-save').click();
    await expect(journal.getByTestId('journal-save')).toBeDisabled();

    const [day] = await readStore(page, DAYS_KEY);
    expect(day.journal.regime).toBe('Risk-On');
    expect(day.journal.tomorrowPlan).toEqual(['לבדוק סגירה מעל 135', 'לעדכן סטופ']);
  });

  await test.step('exports: xmi_daily_brief_v1 and ymd.export.v1 as a downloaded file and on the clipboard', async () => {
    const drawer = page.getByTestId('iron-rules-drawer');
    const journal = drawer.getByTestId('journal-panel');

    const brief = await downloadJson(page, journal.getByTestId('export-xmi-download'));
    expect(brief.name).toBe(`xmi_daily_brief_${todayIL()}.json`);
    expect(brief.json).toEqual({
      schema: 'xmi_daily_brief_v1',
      date: todayIL(),
      session: 'eod',
      regime: 'Risk-On',
      bottomLine: 'יום חיובי: NVDA לפני פריצה, מחכים לסגירה מעל 135.',
      macro: [{ metric: 'CPI', implication: 'לחץ על מניות צמיחה', tone: 'bearish', raw: true, value: '3.1%' }],
      catalysts: [],
      technicals: [{
        ticker: 'NVDA',
        direction: 'bullish',
        scenario: 'כניסה 133 · סטופ 128 · יעד 145 · R:R 2.4 — מתבטל: סגירה מתחת ל-128',
        fact: 'פריצת התנגדות',
        levels: 'התנגדות 135 (סגירה מעל)',
      }],
      smartMoney: [],
      tomorrowPlan: ['לבדוק סגירה מעל 135', 'לעדכן סטופ'],
    });
    await expect(journal.getByTestId('export-errors')).toHaveCount(0);

    await journal.getByTestId('export-xmi-copy').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText().then((text) => { try { return JSON.parse(text).schema; } catch { return null; } })))
      .toBe('xmi_daily_brief_v1');

    const full = await downloadJson(page, journal.getByTestId('export-ymd-download'));
    expect(full.name).toMatch(/^ymd-export-\d{4}-\d{2}-\d{2}\.json$/);
    expect(full.json.schema).toBe('ymd.export');
    expect(full.json.schemaVersion).toBe('1.0.0');
    expect(full.json.producer).toEqual({ app: 'youtube-mentor-dashboard', origin: 'http://localhost:5184' });
    const types = full.json.items.map((item) => item.type);
    for (const type of ['video_summary', 'rule_card', 'market_observation', 'regime_call', 'journal_day']) expect(types).toContain(type);
    expect(types.filter((type) => type === 'video_summary')).toHaveLength(3);
    expect(types.filter((type) => type === 'rule_card')).toHaveLength(2);
    expect(full.json.items.find((item) => item.type === 'journal_day').id).toBe(`journal:${todayIL()}`);
  });

  expect(paidRequests, 'iron rule: no paid AI request in any Phase 3 flow').toEqual([]);
  expect(xmiRequests, 'exports are file / clipboard only: no request to port 5193').toEqual([]);
  expect(pageErrors, 'no uncaught page errors').toEqual([]);
});

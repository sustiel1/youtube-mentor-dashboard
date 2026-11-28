# AUDIT BLUEPRINT — youtube-mentor-dashboard

> **סוג מסמך:** ביקורת קריאה-בלבד + תוכנית אב לשדרוג
> **תאריך:** 2026-11-28 · **ענף:** `feat/saved-market-rows-table` · **HEAD:** `9b90d8e` (+ WIP לא-מחויב של סשנים אחרים)
> **היקף:** 460 קבצי JS/JSX ב-`src` (~132K שורות), `vite.config.js` (2,212 שורות), `backend/`, `base44/functions/`, ופרויקטים שכנים `x-market-intelligence` ו-`ticker-memory-hub` (קריאה בלבד).
> **שיטה:** 5 סוכני ביקורת מקבילים (ארכיטקטורה, באגים + שער AI בתשלום, סיכומים, תמלולים, אקוסיסטם/מוח/UI) + אימות ישיר של הממצאים המרכזיים בקוד.
> **מקרא הפניות:** כל `path:line` נמדד בעץ הנוכחי בתאריך זה. ✔ = אומת ישירות ע"י הסשן הראשי (קריאת השורה המלאה); ללא ✔ = אומת ע"י סוכן ביקורת שפתח את השורה. מספרי שורות מתיישנים בכל commit — לפני תיקון יש לבצע `grep -n` על הסמל.

---

## 0. תקציר מנהלים

**השורה התחתונה:** האפליקציה עשירה מאוד בתכונות אך שבירה בשכבת הנתונים, והסיכומים חלשים מסיבה מבנית (פרומפט גנרי אחד לכל סוג סרטון, סכמה של "מלאי שדות" ולא של החלטות). לפני כל פיצ'ר חדש — יש לייצב שמירה ולסגור שתי הפרות של כלל הברזל (AI בתשלום).

**10 הממצאים החשובים ביותר:**

| # | ממצא | חומרה | הפניה |
|---|---|---|---|
| 1 | קריאה פגומה של מאגר הסרטונים מחזירה `[]` — והכתיבה הבאה **מוחקת את כל הסרטונים** | קריטי | `src/services/videoStorage.js:42-48` ✔ |
| 2 | מחיקה שקטה אחרי 30 יום של סרטונים לא-קבועים **ושל רשומות ניתוח** (`analysis:`/`ai_analysis_`) — גם כשהסרטון נותח | קריטי | `videoStorage.js:21` ✔, `:50-75` ✔, `:192-207` ✔ |
| 3 | "הצלחה שקרית": שמירת Brain בולעת שגיאת quota ומחזירה הצלחה; הוספה/שחזור סרטון מדווחים "הצלחה" גם כשהשמירה נכשלה | קריטי | `src/lib/localKnowledgeItemStore.js:47-53` ✔, `:96-103` ✔; `videoStorage.js:248-251`, `:610-611` |
| 4 | **הפרת כלל הברזל:** מצב "smart" (ברירת מחדל) מריץ **קריאת Gemini שנייה בתשלום אוטומטית** כשהראשונה חלשה | גבוה | `vite.config.js:539` ✔; ברירת מחדל `VideoDetailPanel.jsx:2292` |
| 5 | **הפרת כלל הברזל:** `analyzeVideoWithAI` נופל אוטומטית מ-Claude (Base44) ל-Gemini בתשלום | גבוה (מותנה ב-`VITE_ENABLE_BASE44`) | `src/api/functions.js:36-48` ✔ |
| 6 | "שמור תמלול" מריץ מיד ניתוח AI בתשלום באותה לחיצה (שתי פעולות בכפתור אחד) | גבוה | `VideoDetailPanel.jsx:7455-7477` ✔ |
| 7 | אחרי הדבקת GEM — מעבר לטאב `"definitions"`/`"political"` שאין להם `TabsContent` → המשתמש נוחת על פאנל ריק | גבוה (UX) | `VideoDetailPanel.jsx:6726-6738` ✔ |
| 8 | Gemini ממציא זמני פרקים (`i * 120`) ומסמן אותם `'real'` | גבוה | `VideoDetailPanel.jsx:8742-8746` ✔ |
| 9 | אין timeout/abort בקריאות AI בצד שרת; השרת לא מבטל קריאה כשהלקוח נוטש (0 מופעים של `on('close')`) → חיוב כפול בניסיון חוזר | בינוני-גבוה | `vite.config.js` ✔ (grep=0) |
| 10 | סיכום: פרומפט גנרי אחד, תקרות 5/4/4 פריטים, "לא צוין בתמלול" מוצג כתוכן, שדות שוק נזרקים | שורש החולשה | `vite.config.js:917-932` ✔, `src/services/videoAnalytics.js:1345-1346` ✔ |

**החלטות שדורשות אותך** (ריכוז בסעיף 6.4): מדיניות TTL של 30 יום; האם מותר בכלל נתיב API בתשלום או רק Gemini דרך מנוי הדפדפן; ערוץ קליטה מ-Gmail; יעד פרודקשן (Base44 מול מקומי בלבד).

---

## 1. Codebase & Bug Audit — באגים, צווארי בקבוק וקוד מת

### 1.1 מפת ארכיטקטורה

**אופי המערכת:** SPA מקומית (local-first). Base44 כבוי כברירת מחדל (`src/config/base44Flags.js:5-7`). כל ה-"backend" בפועל הוא middleware של שרת הפיתוח בתוך `vite.config.js` (רשימת plugins ב-`:2178-2205`) — **קיים רק ב-`vite dev`**, לא ב-build/preview.

**ניתוב:** `src/App.jsx` — נתב ידני מבוסס `currentPage` + `history.pushState` (`:55-85`, `:102-112`). רק WorkspaceLibrary ו-`/workspace-memory` [WIP] הם URL אמיתיים; כל שאר הדפים → רענון מחזיר ל-Dashboard. `src/pages.config.js:1-16` טוען את כל 16 הדפים eager (אין `React.lazy`).

**זרימת נתונים של סרטון:**

```
[הוספה] ExternalVideoModal → buildExternalVideoObject (oEmbed + description chapters)
   │  saveLocalVideo() — עוקף את useCreateVideo (ExternalVideoModal.jsx:275, :409)
   ▼
videoStorage.js → localStorage "yt_mentor_videos_v2" (blob JSON אחד לכל הסרטונים)
   ▼
useVideos ['videos'] (React Query) → VideoDetailPanel (14,000 שורות, 138 useState)
   ├─ מטא-דאטה: /api/youtube-video-metadata (scrape, בלי מפתח)
   ├─ תמלול:   /api/youtube-transcript (dev בלבד) → yt_mentor_transcript_cache_v1 + yt_transcript_segs_v1 + שדות ברשומה
   ├─ ניתוח:   Gemini (/api/gemini-video-content) · Claude (/api/claude-video-analyze) · Ollama מקומי
   │           · הדבקת GEM ידנית (חינם) · Perplexity (קישור בלבד, בלי API)
   │           → patch לרשומה + analysis:<id> / ai_analysis_<id> / market_brief_<id> / political_summary_<id> / gems-*-<id>
   ▼
שמירה: Brain (yt_knowledge_items_v1) · Workspace (workspace_library_v1 | IDB) · Workspace Day (workspace_days_v1)
       · Knowledge Library (yt_knowledge_library_v1) · Obsidian (/api/vault/*) · Memory Hub [WIP, HTTP 127.0.0.1:5199]
```

**שכבת אחסון — שני דורות במקביל:**
- **ישן:** localStorage — **191 קריאות `setItem/getItem/removeItem` ב-48 קבצים** (נמדד ✔). המניפסט מגדיר 67 מפתחות קבועים + 13 prefixes (`src/lib/persistence/storageManifest.js:17-101`); prefixes של row-timestamps (`yt_mentor_row_timestamps_v1::`, `yt_mentor_manual_row_timestamps_v1::`) **חסרים במניפסט** → ה-facade דוחה אותם, ההגירה והגיבוי מדלגים עליהם.
- **חדש:** IndexedDB `yt_mentor_app_data_v1` (10 stores: videos, analyses, transcripts, workspaceItems, snapshots…, `src/lib/persistence/appDataDb.js:31-91`) — פעיל **רק** תחת `VITE_YTMDB_STORAGE_MODE=indexedDB` ומכסה רק workspace, market brief, AAII/Fear&Greed. ה-store `videos` מקבל עותק בהגירה אך **אף אחד לא קורא ממנו בזמן ריצה**. DB שני נפרד: `yt_mentor_db_v1` (attachments).
- **ניתוח של סרטון אחד מפוזר בעד ~9 מקומות**, תמלול ב-4 מקומות — אין מקור אמת יחיד ואין מדיניות מחיקה אחידה.

**ניהול state:** React Query לישויות "Base44-shaped" בלבד; כל mutation עושה invalidate לכל `['videos']` → טעינה מלאה + סריקת localStorage + רינדור עץ. סנכרון בין רכיבים ב-`window.CustomEvent`; אין סנכרון בין לשוניות (רק `obsidianVaultConfig.js:227` מאזין ל-`storage`).

**God components:**

| קובץ | שורות | הערה |
|---|---|---|
| `src/components/dashboard/VideoDetailPanel.jsx` | 14,000 ✔ | 138 `useState` ✔; תמלול + 5 ספקי AI + GEM + אחסון ישיר (27 קריאות localStorage) + Obsidian + Brain + Workspace + ניווט |
| `src/pages/Admin.jsx` | 6,000 | 20 תת-רכיבים; `LegacyVaultMigrationTab` (`:1506`, ~470 שורות) ללא שימוש |
| `src/components/dashboard/MorningBriefPanels.jsx` | 3,467 | מודול-ענק תצוגתי |
| `src/components/dashboard/MacroGemDashboard.jsx` | 2,706 | |

### 1.2 ביקורת שער AI בתשלום (כלל הברזל)

**ממצא כללי:** אין קריאה בתשלום שיוצאת על mount/open/import/refresh בצד הלקוח. תיקוני עבר מחזיקים (`YMD-POLITICAL-AUTOFIRE-STOP` — האפקט ב-`VideoDetailPanel.jsx:4468` בונה fallback מקומי בלבד; `TRADINGBRAIN-FRESHIMPORT-COST-GUARD` — האפקט ב-`:8264` רק פותח דיאלוג אישור). **אבל יש שתי הפרות "נפילה בתשלום→בתשלום" ופער אחד של "שתי פעולות בכפתור":**

| אתר קריאה | ספק | טריגר | עומד בכלל? | הערה |
|---|---|---|---|---|
| `vite.config.js:517` → `:575` (מצב smart) | Gemini ×2 | לחיצה אחת על "התחל ניתוח" (`VideoDetailPanel.jsx:10340`) | ❌ **קריאה שנייה אוטומטית** | `console.log('... URL result insufficient — falling back to transcript')` `:539` ✔. סף "מספיק" נמוך מאוד (`:359-367`) |
| `src/api/functions.js:38` → `:48` | Claude (Base44) → Gemini | `TopicLearningPage.jsx:626` (לחיצה) | ❌ **נפילה אוטומטית לספק שני** | ✔ גם כש-Claude הצליח בלי chapters |
| `VideoDetailPanel.jsx:7473` | Claude | כפתור "שמור תמלול והרץ ניתוח AI" | ⚠️ מגודר בלחיצה, אך מאחד שמירה חינמית עם ניתוח בתשלום | ✔ מתועד ב-ledger: `YMD-SAVETRANSCRIPT-MISSING-COST-GUARD` |
| `VideoDetailPanel.jsx:10970-10975` "🚀 הרץ ניתוח" | Gemini | onClick | ⚠️ אין `disabled`/in-flight guard → לחיצה כפולה = 2–4 קריאות | ✔ |
| `RowTimestampGenerator.jsx` → `rowTimestamps.js:169` | Anthropic | `startConfirm` + `requestInFlightRef` | ✅ **הדפוס הטוב ביותר בקוד** | timeout 600s — ארוך מדי |
| `handleGenerateHebrewTitles` `VideoDetailPanel.jsx:4201` | Gemini Flash Lite | onClick (`:11343`, disabled) | ✅ | timeout 45s |
| `handleGeneratePoliticalSummary` `:4424` | Gemini | onClick | ✅ | אין timeout; תוצאה לא נשמרת ב-quota → תשלום חוזר |
| `handleAiRepairGemsJson` `:6905` | Gemini | onClick (disabled) | ✅ | תיקון דטרמיניסטי רץ קודם — נכון |
| `AiMappingModal.jsx:1141` | Gemini | onClick `:1230` | ✅ | fallback מקומי חינמי — נכון |
| Perplexity | — | קישור שהמשתמש פותח | ✅ | אין API |

**Timeouts:** כלל העבודה הוא 15–30 שניות ועד 2 ניסיונות. בפועל: אין timeout ב-`functions.js:48`, `geminiVideoContent.js:41`, `:4424`, `AiMappingModal.jsx:1141`, ובכל קריאות ה-SDK בצד השרת (`vite.config.js:517, 575, 684, 1202, 2048, 2130, 832, 1042`); ארוכים מדי: 600s (`claudeVideoAnalyzer.js:15`, `rowTimestamps.js:8`), 180s/150s בתיקון JSON. **הערה:** ההגדרות `ANTHROPIC_MESSAGE_MS=600,000` ו-`server.httpServer.timeout` הן "Approved AI Settings" מוגנות (`docs/governance/MASTER_PROJECT_BIBLE.md`) — שינוין דורש את אישורך המפורש.

### 1.3 באגים ונקודות שבירה (מדורג)

**קריטי — אובדן נתונים**

| # | באג | הפניה | תרחיש כשל |
|---|---|---|---|
| B1 | `loadVideosRaw` מחזיר `[]` על JSON פגום/חריגה; כל הכותבים (`upsertVideos`, `updateStoredVideo`, `deleteStoredVideo`, `forceUpsertVideo`) מתחילים ממנו | `videoStorage.js:42-48` ✔ | blob פגום → שמירה אחת דורסת את כל הספרייה ברשומה בודדת. (ב-`workspaceLibraryStore.js:91-117` יש הגנה — כאן אין) |
| B2 | TTL 30 יום מוחק סרטונים לא-קבועים ורשומות ניתוח, **בזמן קריאה** (`loadVideos` כותב בחזרה, ורץ גם בתוך `useMemo`) | `videoStorage.js:21, 50-75, 192-207` ✔ | סרטון שנותח לפני 31 יום ולא סומן קבוע — נעלם עם הניתוח שלו |
| B3 | `writeAll` של Brain בולע quota; `upsertKnowledgeItem` מחזיר פריט ומשדר "updated" | `localKnowledgeItemStore.js:47-53, 96-103` ✔ | "נשמר למוח" מוצג — ואחרי רענון אין כלום |
| B4 | הוספת סרטון מתעלמת מתוצאת `saveVideos` | `videoStorage.js:248-251` | quota → "נוסף בהצלחה", נעלם ברענון |
| B5 | שחזור סרטון מוחק את הארכיון גם כשהשמירה נכשלה | `videoStorage.js:610-611`, `:482`, `:507-511`; toast ב-`ExternalVideoModal.jsx:224` | הארכיון אבד לצמיתות + "שוחזר בהצלחה" |
| B6 | פעולות הרסניות (`purgeDeletedVideoRecord`, `clearVideoGeneratedCaches`) לפני קריאת רשת | `ExternalVideoModal.jsx:258-266` ✔ | כשל רשת → ארכיון ומטמון נמחקו, שום דבר לא נשמר |
| B7 | ייבוא-מחדש של כפילות: מטמון נמחק, שמירה שנכשלה נופלת לרשומה בזיכרון + toast הצלחה | `ExternalVideoModal.jsx:326-344` | |
| B8 | תוצאת Gemini בתשלום: `persistAnalysisState` מחזיר null ב-quota אך מוצג "הניתוח נשמר בהצלחה ✓" | `VideoDetailPanel.jsx:8796, 8813` | ניתוח ששולם אבד |

**גבוה**

| # | באג | הפניה |
|---|---|---|
| B9 | זמני פרקים מומצאים `i * 120` מסומנים `'real'` כשמקור הניתוח תמלול; פרקים שנכשלו בוולידציה נשמרים (`:8757`) | `VideoDetailPanel.jsx:8742-8746` ✔ |
| B10 | כותרות פרקים עבריות "דולפות" בין סרטונים: `useState` initializer קורא פעם אחת; הפאנל לא מקבל `key` לפי סרטון ונשאר mounted | `VideoDetailPanel.jsx:2309-2314` ✔; `Dashboard.jsx:1395` |
| B11 | מעבר טאב אחרי הדבקת GEM ל-`"definitions"`/`"political"` — אין להם `TabsContent` (קיימים: summary, chapters, notes, transcript, ai-analysis, app-builder, insights, useful-knowledge, topics-subtopics, specialized) | `VideoDetailPanel.jsx:6726-6738` ✔ |
| B12 | `localStorage.setItem` בתוך `useEffect` בלי try — quota מפיל את הפאנל הפוליטי | `VideoDetailPanel.jsx:4508` |
| B13 | `extractVideoId` בשכבת האחסון מזהה רק `[?&]v=` — `youtu.be`/`shorts` לא מזוהים ככפילות (קריטי ל-Bulk Mode) | `videoStorage.js:36-38` ✔ |
| B14 | 429 (rate limit) מדווח כ-`404 NO_TRANSCRIPT`; הלקוח מחזיר `null` לכל כשל | `vite.config.js:325-333` ✔; `src/services/youtubeTranscript.js:305-310` |

**בינוני**

| # | באג | הפניה |
|---|---|---|
| B15 | `toast.error` בגוף הרינדור — נורה בכל רינדור | `src/pages/Dashboard.jsx:924-926` ✔ |
| B16 | פאנל שנסגר נפתח מחדש בכל refetch (deep-link effect עם `pageParams` שנשאר) | `Dashboard.jsx:606-621` |
| B17 | "מחק הכל" מנקה מפתחות רק לסרטונים המסוננים; `political_summary_`/`hebrew_chapter_titles_`/`market_brief_` לא מנוקים | `Dashboard.jsx:894` |
| B18 | מחיקת סרטון: תוצאת שמירה נבלעת, `saveDeletedIds` עם `catch {}` → סרטון שנמחק חוזר בסריקת ערוצים | `videoStorage.js:556`, `:358-362` |
| B19 | אחרי ניתוח `description`/`transcriptSegments` מופשטים מהאחסון, אבל הזיכרון מחזיק אותם → UI לא תואם אחרי רענון | `videoStorage.js:311-346` |
| B20 | פתיחת סרטון דורסת `chapters` מתיאור YouTube בלי לחיצה; כשל Base44 נבלע `.catch(() => {})` | `VideoDetailPanel.jsx:3962-3993` |
| B21 | סיכום פוליטי בתשלום לא נשמר ב-quota → תשלום חוזר | `VideoDetailPanel.jsx:4444` |
| B22 | שמירת כותרות עבריות: `catch {}` ואז toast הצלחה אחרי קריאה בתשלום | `VideoDetailPanel.jsx:4222-4225` |

**נמוך**
- B23 — `sanitizeJsonGershayim` "בורח" עיוורות על תו בעמדת השגיאה עד 20 פעם (`vite.config.js:747-768`); `src/lib/claudeJsonRepair.js:11-17` עצמו מתעד שזה לא בטוח.
- B24 — regex שגוי `/^```jsons*/i` (`vite.config.js:2050`) — לא מזיק כרגע.
- B25 — שעון המכשיר במקום שעון ישראל: `Asia/Jerusalem` מופיע ב-5 מקומות בלבד בקוד; `Dashboard.jsx:155-165`, `videoAnalytics.js:2356-2377` (KPI "היום"), `workspaceDayModel.js:76-82` (dateKey של היומן!).
- B26 — מחרוזת עברית משובשת (mojibake) ב-`console.info` — `src/App.jsx:47` ✔ (קיימת ב-HEAD, לא מה-WIP).
- B27 — מחלקות RTL פיזיות (`ml/mr/pl/pr`) — 153 מופעים מול 28 לוגיות (`ms/me/ps/pe`).

### 1.4 צווארי בקבוק וביצועים
1. **blob יחיד לכל הסרטונים** — כל patch קורא וכותב את כל המערך (`videoStorage.js:256-`); תמלולים יושבים בתוך הרשומות → קרוב ל-quota.
2. **invalidate גורף** של `['videos']` בכל patch + `App.jsx:37-40` מנוי ברמת האפליקציה → רינדור כל העץ.
3. **`loadVideos` (שכותב!) בתוך `useMemo`** (`VideoDetailPanel.jsx:3222, 3274`) — עבודה כבדה וצד-תופעה בזמן רינדור.
4. **אין פיצול bundle** — כל הדפים eager, אין `manualChunks`.
5. **`main.jsx:6` ✔** — `ensureKnowledgeLibraryVaultFiles()` שולח POST ל-`/api/vault/...` בכל טעינה (קיים רק ב-dev).

### 1.5 קוד מת ו-endpoints בלי שרת
נבדק ב-`src/`, `e2e/`, `scripts/` לפני תיוג (לפי לקח 2026-09-29):
- `src/components/dashboard/SummaryTabView.jsx` — אין מייבאים ✔ (מכיל את עיצוב ה-hero/callouts היחיד לסיכום כללי — **לשימוש חוזר, לא למחיקה**).
- `src/ai/gemini/analyzeVideoWithGemini.js` + `prompts/*` — אין מייבאים ✔ (מכילים את ניסוחי הפרומפט הטובים ביותר — **למחזור**).
- `docs/GEM_CONTENT_CLASSIFICATION_RULES.md:163` מפנה ל-`src/ai/gemini/gemContentRouter.js` — **הקובץ לא קיים** ✔.
- `transcriptCanonicalStore.js` — מיובא רק בסקריפטי QA (לא בזמן ריצה).
- `transcript_api.py` — אין קורא; מכיל את לוגיקת עדיפות השפות הנכונה ביותר בריפו.
- `base44/functions/{healthCheck,fetchYouTubeVideos,processVideo,generateSummary}` — אין קוראים; `processVideo` הוא stub עם TODO.
- **endpoints שנקראים בלי מימוש בריפו:** `/api/gdrive/*`, 10 נתיבי `/api/vault/*` ב-Admin, `/api/gemini-basic-summary`, `/api/generate-political-reply`, `/api/youtube/resolve-channel` (vite רושם `/api/resolve-channel`), `/api/youtube/rss/check`, Base44 `fetchVideoStats`.

> ⚠️ אין להמליץ על מחיקה של אף פריט כאן לפני אישורך — חלקם fixtures/רפרנס.

---

## 2. Summaries Overhaul — מהפכת הסיכומים לפי תחום וסרטון

### 2.1 אבחון: למה הסיכומים מרגישים חלשים

| # | שורש | ראיה |
|---|---|---|
| S1 | **אין תבנית לפי תחום בנתיב ה-API.** פרומפט גנרי אחד לכל סרטון; השרת לא קורא `contentType` בכלל | `vite.config.js:382-452`, גוף הבקשה `:485-500` |
| S2 | **הסכמה מבקשת פרוזה ומלאי, לא החלטות.** "2-3 משפטים", "4-6 משפטים" + ~25 מערכים חופפים (`insights`, `keyInsights`, `keyTakeaways`, `usefulKnowledge`, `actionableIdeas`, `actionItems`…). אין TL;DR, אין "פסק דין", אין "מה עושים עם זה", אין רמת ביטחון | `src/ai/gemini/schemas/generalSchema.js:16-47` |
| S3 | **תקרות מלאכותיות ב-Claude:** "שמור על תשובה קצרה", keyPoints עד 5, השאר עד 4 | `vite.config.js:917-932` ✔ |
| S4 | **כפילויות:** `normalizeAiAnalysisResult` ממזג keyPoints+allPoints+knowledgePoints ו-keyInsights+learning+brainInsights, dedupe רק בהתאמה מדויקת; הטאב "תובנות" מאחד שוב | `videoAnalytics.js:1317-1362`; `VideoDetailPanel.jsx:12292-12294`. ב-brief נמדדו 53 פריטים מהם ~27 ייחודיים (`docs/MORNING_BRIEF_SPECIALIZED_OUTPUT_AUDIT.md`) |
| S5 | **פלייסהולדר מוצג כתוכן:** `mainLesson`/`strategyOrMethod` ריקים → "לא צוין בתמלול" בכרטיס מודגש | `videoAnalytics.js:1345-1346` ✔ |
| S6 | **שדות שוק נזרקים:** `keyLevels`, `stocksMentioned`, `tradingRules`, `riskRules`, `marketConditions` מתבקשים אך לא ממופים | `videoAnalytics.js:1323-1487` |
| S7 | **אין חותמות זמן בנתיב החינמי:** התמלול שמועתק ל-GEM מחובר ברווחים בלי סימוני זמן; בנתיב בתשלום ה-evidence gate רץ עם רשימת segments ריקה → כל זמני השורות נמחקים בכוונה | `VideoDetailPanel.jsx:8856-8860`; `vite.config.js:529, 586, 1083` |
| S8 | **3 מסווגים סותרים:** `detectContentType` (מת), `gemRecommender` (7 מפתחות), `detectVideoType` (5 סוגים) | `src/lib/gemRecommender.js:81-229`; `src/config/videoTabsConfig.js:80-108` |
| S9 | **פרומפט כפול ל-GEM:** ה-quick-copy מדביק הוראות+סכמה גנריות גם ל-GEM שיש לו הוראות משלו; ל-`general`/`market`/`technical`/`dayTrading` אין URL של GEM; אין GEM טכני בכלל; ל-Macro יש URL בלי מסמך הוראות | `src/ai/quickCopyPrompts.js:334-435`; `src/lib/gemsConfig.js:19-30` |
| S10 | **מסך הסיכום עצמו:** כרטיס `shortSummary` + נקודות + סיכום מלא + תגיות. "שכבת 3 שניות" קיימת **רק** ל-briefs (`src/lib/summaryBriefingDisplay.js:161-277`); הפוליטי מקבל 13 כרטיסים עם "שורה תחתונה" — המודל הטוב ביותר הקיים | `VideoDetailPanel.jsx:11083-11308`, `:10780-10945` |

### 2.2 עקרונות התכנון (לא נשברים)
1. **7 הטאבים האוניברסליים נשמרים** (invariant #1 ב-MASTER_PROJECT_BIBLE). התבניות החדשות חיות **בתוך** טאב "סיכום" (שכבת סריקה) וטאב "תוכן ייעודי" (פירוט לפי תחום) — לא משנים מבנה טאבים.
2. **GEM paste-back נשאר הנתיב הראשי והחינמי** (invariant #2). התבנית נמסרת כ: (א) מסמך הוראות GEM לכל תחום, (ב) פרומפט quick-copy שמשתמש **רק** בתמלול כשיש GEM ייעודי, (ג) אותה סכמה בנתיב ה-API האופציונלי — מאחורי כפתור.
3. **סכמת "החלטות", לא "מלאי":** כל שדה עונה על שאלה אחת. שדה ריק = לא מוצג (אסור פלייסהולדר).
4. **כל פריט עם ראיה:** `t` (שניות) + `quote` קצר מהתמלול, מאומת ע"י ה-evidence gate הקיים עם segments אמיתיים. זמן לא מאומת מוצג עם `≈`.
5. **3 שניות → 30 שניות → מלא:** שכבה עליונה (שורה תחתונה + פסק דין + 3 פעולות) → כרטיסי תחום → פירוט/פרקים.

### 2.3 מעטפת אחידה: `ymd_summary_v2`

```json
{
  "schema": "ymd_summary_v2",
  "domain": "markets_technical | macro | ai_dev | general",
  "videoId": "abc123XYZ00",
  "lang": "he",
  "scan": {
    "bottomLine": "משפט אחד, עד 140 תווים — מה הסרטון אומר בפועל",
    "verdict": "act | watch | learn | skip",
    "verdictReason": "למה — משפט אחד",
    "confidence": 1,
    "top3": [{ "text": "פעולה/תובנה ישימה", "t": 754, "quote": "ציטוט קצר" }],
    "whoFor": "למי זה רלוונטי (שורה אחת)",
    "timeSensitivity": { "kind": "evergreen | dated", "validUntilUtc": null }
  },
  "domainBlock": { "...": "לפי התבנית בסעיף 2.4" },
  "chapters": [{ "title": "כותרת תוכן ולא 'פרק 3'", "t": 0, "gist": "שורה אחת" }],
  "ruleCandidates": [{ "kind": "rule | checklist | mistake | pattern", "if": "תנאי", "then": "פעולה", "t": 1200, "quote": "..." }],
  "quotes": [{ "text": "...", "t": 300 }],
  "notCovered": ["מה הסרטון לא עונה עליו — במקום 'לא צוין בתמלול'"]
}
```

הערות: `confidence` 1–5. `top3` בדיוק עד 3. `ruleCandidates` מזין את מנוע הכללים (סעיף 4.3). `notCovered` הוא שדה אופציונלי מפורש — מחליף את הפלייסהולדר.

### 2.4 תבניות לפי תחום (`domainBlock`)

**א. שוק ההון וניתוח גרפים — `markets_technical`**

| שדה | מבנה | תצוגה |
|---|---|---|
| `regime` | `Risk-On \| Risk-Off \| Mixed` + `why` | תג צבעוני בראש (תואם `xmi_daily_brief_v1`) |
| `tickers[]` | `{symbol, bias: bullish/bearish/neutral, timeframe: intraday/swing/position, t}` | טבלה עם `tabular-nums`, קישור Finviz קיים |
| `levels[]` | `{symbol, type: support/resistance/trigger/stop/target, price, condition, t}` | טבלת מספרים, מחיר מיושר |
| `setups[]` | `{symbol, pattern, entry, stop, target, invalidation, rr, t}` | כרטיס setup — "מתי נכנסים / מתי טועים" |
| `indicators[]` | `{name, reading, implication}` | שורה לכל אינדיקטור |
| `bullCase` / `bearCase` | 1–3 נקודות כל אחד, עם `t` | שני עמודים זה מול זה |
| `riskNotes[]` | `{text, t}` | אזהרה אדומה |
| `validUntilUtc` | תאריך תפוגה לרמות ול-setups | תג "פג תוקף" אוטומטי (לוגיקה מקומית) |

כללי GEM: מספרים בלבד ל-levels (לא "בסביבות"), כל setup חייב `invalidation`, אסור ביטויים גנריים ("השוק תנודתי") — ניסוחים קיימים למחזור: `src/ai/gemini/prompts/marketPrompt.js:26-50`, `docs/gems/GEM-SHARED-CONVENTIONS.md:14-78`.

**ב. מאקרו — `macro`**

| שדה | מבנה |
|---|---|
| `thesis` | משפט אחד: התזה המאקרו של הדובר |
| `drivers[]` | `{driver: "ריבית/אינפלציה/תעסוקה/נזילות/גיאופוליטיקה", direction, evidence, t}` |
| `indicators[]` | `{metric, value, expectation, implication, t}` (תואם `macro{metric,value,implication,tone}` של XMI) |
| `calendar[]` | `{eventUtc, event, whyItMatters}` — מוצג בשעון ישראל |
| `assetImpact[]` | `{asset: "מניות/אג״ח/דולר/זהב/נפט/סקטור", direction, horizon}` |
| `scenarios[]` | `{if, then, probabilityWord}` |
| `regime` | כמו בשוק ההון |

**ג. AI Engineering / פיתוח — `ai_dev`**

| שדה | מבנה |
|---|---|
| `problem` | איזו בעיה הסרטון פותר (שורה אחת) |
| `stack[]` | `{tool, version?, role}` |
| `steps[]` | `{order, action, command?, t}` — מתכון ניתן לביצוע |
| `codeSnippets[]` | `{lang, code, purpose, t}` (רק מה שנאמר/הוצג בפועל) |
| `principles[]` | `{if, then}` → מועמדים לכללי פיתוח |
| `pitfalls[]` | `{mistake, fix, t}` |
| `applyToMyApps[]` | `{idea, targetProject?}` — גשר ל-APP Builder הקיים (לא מחליף אותו) |
| `freshness` | `{publishedAt, maybeOutdated: bool, why}` — תחום שמתיישן מהר |

**ד. למידה כללית — `general`**

| שדה | מבנה |
|---|---|
| `coreIdea` | "אם שכחתי את הסרטון — מה צריך להישאר" (ניסוח קיים ב-`generalPrompt.js:33-55`) |
| `keyIdeas[]` | עד 5, `{text, t, quote}` |
| `frameworks[]` | `{name, components[]}` |
| `actions[]` | `{text, effort: low/med/high}` |
| `mistakes[]` | `{text, t}` |
| `questionsToExplore[]` | שאלות המשך |

### 2.5 תצוגה — כרטיס סריקה (Scan Card)
בראש טאב "סיכום", זהה לכל התחומים:
```
┌──────────────────────────────────────────────────────────────┐
│ [פסק דין: לפעול ▲]  [ביטחון ●●●●○]  [שוק ההון · Swing]  [תוקף: 03.12] │
│ שורה תחתונה: ……………………………………………………………… (עד 140 תווים)          │
│ 1. ……………………………… ▶ 12:34                                       │
│ 2. ……………………………… ▶ 20:10                                       │
│ 3. ……………………………… ▶ 31:05                                       │
│ למי: ………………   ·  לא מכוסה: ………………                              │
└──────────────────────────────────────────────────────────────┘
▸ כרטיס תחום (accordion פתוח)   ▸ פרקים   ▸ ציטוטים   ▸ מועמדים לכללים (n)
```
- ▶ = `buildStaticYouTubeTimestampLink` הקיים (`src/lib/staticVideoTimestamp.js:59-79`), `≈` לזמן לא מאומת.
- בסיס ויזואלי: `SummaryTabView.jsx` (hero + callouts) והמודל הפוליטי ("שורה תחתונה").

### 2.6 צנרת יצירה (חינם קודם)
1. **מסווג תחום יחיד** `resolveSummaryDomain(video)` — מאחד את 3 המסווגים: כותרת/ערוץ/תגיות דרך `gemRecommender` הקיים (קוד מקומי, חינם) + עקיפה ידנית בבורר. ללא AI.
2. **תמלול עם סימוני זמן** `[mm:ss]` כל ~30 שניות בפרומפט ה-quick-copy (פונקציה קיימת `buildTxText`, `vite.config.js:369-380`) — מאפשר ל-GEM לצטט זמנים **בחינם**.
3. **GEM ייעודי לכל תחום** (4 מסמכי הוראות ב-`docs/gems/`, נכתבים ע"י `gem-architect`); כשיש GEM — הלוח מקבל **רק את התמלול**, לא פרומפט כפול.
4. **הדבקה חזרה** → validator לפי `ymd_summary_v2` → evidence gate עם segments אמיתיים → מיפוי מלא (כולל שדות השוק שנזרקים היום) → dedupe נורמלי (לא רק התאמה מדויקת).
5. **נתיב API (אופציונלי):** אותה סכמה, כפתור "נתח עם Gemini API (בתשלום)" עם אומדן עלות (דפוס `ClaudeConfirmModal`) — קריאה אחת, ללא נפילה לשלב שני.
6. **סיכום ישן נשמר** כ-`legacy` — אין המרה הרסנית; תצוגה חדשה מופיעה רק כשיש `ymd_summary_v2`.

---

## 3. Transcript Extraction & Bulk Pipeline — משיכת תמלולים ועיבוד בבאלק

### 3.1 מצב קיים

| שיטה | מיקום | שפות | אמינות | בעיות |
|---|---|---|---|---|
| `youtube-transcript` (npm) דרך proxy | `vite.config.js:291-351`; לקוח `src/services/youtubeTranscript.js:271-344` | `iw→he→en` התאמה **מדויקת** בלבד; לא מבחין ידני/אוטומטי; אין "כל שפה" | בינונית | **dev בלבד**; אין timeout; 429 → "אין תמלול" ✔; `getBestTranscript` לא שומר ל-cache בעוד `fetchTranscriptPayload` כן |
| `transcript_api.py` | שורש הריפו | he ידני → he אוטו → en ידני → en אוטו → כל שפה | גבוהה (שגיאות טיפוסיות) | **יתום** — אף אחד לא מריץ |
| הדבקה ידנית | `VideoDetailPanel.jsx:7455-7477` ✔ | כל שפה | גבוהה | מריץ AI בתשלום באותה לחיצה |
| IDB canonical store | `src/lib/persistence/transcriptCanonicalStore.js:153-177` | — | — | לא מחובר בזמן ריצה |
| Base44 `processVideo` | `base44/functions/processVideo/entry.ts:32-37` | — | — | stub |

**תור/באלק:** אין. `LearningQueue.jsx` הוא קיבוץ סטטוסים; הוספה בקישור **בודד** בלבד (`ExternalVideoModal.jsx:375`); אין Gmail/תוסף/הדבקה מרובה. הדבר הקרוב: `runChannelScan` (`src/services/channelScanService.js:147-310`) — נעילת in-flight, try/catch לכל פריט, progress — **תבנית טובה לשימוש חוזר**, אבל לא מושך תמלולים.

### 3.2 שיטת משיכה מומלצת — "סולם חינמי" (אף שלב לא בתשלום)

| שלב | מקור | פרטים | עלות |
|---|---|---|---|
| 0 | מטמון | IDB `transcripts` (חיבור ה-canonical store הקיים) → localStorage cache | 0 |
| 1 | `youtube-transcript` דרך שרת מקומי | הזרקת `fetch` עם `AbortSignal` של 20s (הספרייה תומכת `config.fetch`); סולם שפות מועבר מ-`transcript_api.py`: he/iw ידני → he/iw אוטו → en ידני → en אוטו → כל שפה; סיווג שגיאות: `NO_CAPTIONS` / `RATE_LIMITED` / `DISABLED` / `NETWORK` | 0 |
| 2 | `yt-dlp --skip-download --write-subs --write-auto-subs --sub-langs "he.*,iw.*,en.*" --sub-format json3` | תהליך-בן חסום (60s timeout, עד 2 במקביל) — הדפוס קיים ב-`x-market-intelligence/server/youtubeDownload.js` | 0 |
| 3 | תוסף דפדפן (שלב 3 בתוכנית) | content script ב-youtube.com קורא את רצועת הכתוביות מתוך הנגן בסשן של המשתמש — העמיד ביותר מול חסימות בוטים | 0 |
| 4 | הדבקה ידנית | נשאר כגיבוי; **מופרד** מכפתור הניתוח | 0 |
| — | Whisper מקומי | רק כאופציה עתידית מקומית (ללא API) לסרטונים בלי כתוביות | 0 (CPU) |

**אסור:** נפילה אוטומטית ל-Gemini-קורא-URL (בתשלום) כשאין תמלול — מציגים מצב ריק "אין כתוביות — הדבק ידנית / נתח עם AI (בתשלום)".

**Retry:** לכל היותר 2 ניסיונות עם backoff (2s, 6s) רק ל-`NETWORK`/`RATE_LIMITED`; `NO_CAPTIONS` לא חוזר. ציון איכות קיים: `validateTranscriptUsable` (`youtubeTranscript.js:55-79`).

**פרודקשן:** כל `/api` הוא dev-middleware. כיוון שהמערכת local-first, ההמלצה: לשמר את המודל "שרת מקומי" (Vite dev או שרת Node קטן ייעודי על אותו פורט) ולא לבנות backend ענני — ולתעד זאת כהחלטה.

### 3.3 Bulk Mode — עיצוב

**מודל נתונים:** store חדש ב-IDB `ingestQueue` (או `ingest_queue_v1` בשלב ביניים):
```json
{
  "id": "yt:abc123XYZ00",
  "videoId": "abc123XYZ00",
  "sourceChannel": "paste | gmail | extension | rss",
  "addedAtUtc": "2026-11-28T08:00:00Z",
  "state": "queued | meta_ok | transcript_ok | transcript_failed | awaiting_approval | summarizing | summarized | failed | skipped",
  "transcript": { "status": "ok|none|rate_limited|error", "lang": "he", "isGenerated": true, "quality": "full" },
  "error": null,
  "attempts": 0,
  "batchId": null
}
```
- **מפתח אידמפוטנטי = `videoId`** אחרי `parseYouTubeVideoId` (`src/lib/youtubeUrlParser.js:10-31`) — מוסיפים פעמיים → פריט אחד. מחליף את ה-regex החלש (B13).

**זרימה:**
```
[קליטה]  הדבקת טקסט חופשי (מייל שלם) → חילוץ כל קישורי YouTube → דה-דופ → תור
         תוסף "שלח ל-YMD" (POST ל-127.0.0.1:5184/api/ingest, אימות Origin)
         Gmail: ראה החלטה 6.4-ג
   ▼
[שלב A — אוטומטי, חינמי בלבד]  מטא-דאטה + פרקי תיאור + סולם תמלולים
   · concurrency 2 · try/catch לכל פריט · נעילת ריצה (RUNNING) · progress
   ▼
[שלב B — סקירה]  טבלה: כותרת · ערוץ · משך · תמלול ✓/✗ · תחום מוצע · תיבת סימון
   ▼
[שלב C — אישור מפורש]  כפתור "סכם N סרטונים"
   ├─ חינם (ברירת מחדל): חבילת quick-copy לכל סרטון / שליחה ל-Gemini web דרך תוסף (מנוי, לא API)
   └─ בתשלום: מודאל עם N מדויק + אומדן טוקנים/עלות → confirm + expectedCount (דפוס XMI geminiBulk)
   ▼
[שלב D — הדבקה/קליטה]  validator ymd_summary_v2 → סקירה → שמירה ל-Brain/Workspace
```
**מגבלות:** עד 10 סרטונים במנה; תקרת תקציב יומית לנתיב בתשלום (נשמרת ב-IDB, נאכפת לפני שליחה); אפס retry אוטומטי לקריאה בתשלום; outbox: `summarizing` נרשם **לפני** השליחה, `summarized`/`failed` אחריה.

---

## 4. Storage & "The Brain" — שמירה, ארגון ובניית "מוח"

### 4.1 סכימת אחסון מומלצת
**החלטה מומלצת: IndexedDB כמקור אמת יחיד, הרחבת ה-DB הקיים `yt_mentor_app_data_v1`** — לא SQLite חדש בדפדפן. נימוק: התשתית (generations, journal, migration) כבר קיימת וב-QA; תואם invariant #5 ("DB authoritative — localStorage is temporary UI state"). `ticker-memory-hub` (SQLite, HTTP מקומי) נשאר **אינדקס חוצה-אפליקציות** אופציונלי, לא מקור אמת של YMD.

| store | מפתח | תוכן |
|---|---|---|
| `videos` | `videoId` | מטא-דאטה בלבד (בלי תמלול, בלי ניתוח) |
| `transcripts` | `videoId` | `{segments[], text, lang, isGenerated, source, quality, fetchedAtUtc}` |
| `summaries` | `${videoId}:${schema}:${rev}` | `ymd_summary_v2` + legacy; גרסאות נשמרות |
| `ingestQueue` | `id` | סעיף 3.3 |
| `ruleCards` | `id` | סעיף 4.2 |
| `ruleInbox` | `id` | מועמדים לפני אישור |
| `journalDays` | `dateKeyIL` | סעיף 5.3 |
| `workspaceItems` | קיים | ללא שינוי |
| `meta` | קיים | הגדרות, גרסת סכמה, תקציב AI |

**localStorage** נשאר רק להעדפות UI (theme, טאב אחרון, פילטרים).

**סדר הגירה בטוח:** (1) תיקון B1–B5 ו-TTL; (2) write-through: כותבים ל-IDB ול-localStorage, קוראים מ-localStorage; (3) אימות ספירות + checksum; (4) היפוך קריאה ל-IDB; (5) רק אחרי אישורך — הסרת העותק הישן.

**גיבוי:** להרחיב את `src/lib/backup/fullBackupExport.js` [WIP] כך שרשימת המקטעים **תיגזר מהמניפסט** (היום חסרים: ניתוחים, תמלולים, `yt_knowledge_library_v1`, ערוצים, הגדרות, market brief מ-IDB) + פונקציית **שחזור** עם dry-run.

### 4.2 מודול "המוח" — מנוע כללים (Rules Engine)

**מצב קיים:** אין "כרטיס כלל" חוצה-סרטונים. הקרוב: דפי ספרייה קבועים `כללים.md`/`אזהרות.md` (`src/lib/knowledgeLibrary.js:28-145`) — טקסט + מקור, בלי מזהה/ביטחון/נעיצה/תוקף; וטבלת `brain_items` ב-`ticker-memory-hub/src/db.js:95-113` ✔ — סכימה מצוינת שאף אחד לא כותב אליה.

**RuleCard — מיושר לסכימת `brain_items` של ה-hub (כדי שסנכרון עתידי יהיה 1:1):**
```json
{
  "id": "rule:sha256(normText)",
  "kind": "rule | checklist | mistake | pattern | principle",
  "domain": "markets_technical | macro | ai_dev | general",
  "topicId": "שוק ההון/סווינג",
  "title": "כותרת קצרה (עד 60 תווים)",
  "if": "תנאי",
  "then": "פעולה",
  "text": "ניסוח מלא",
  "confidence": 3,
  "evidence": [{ "videoId": "abc123XYZ00", "t": 1200, "quote": "...", "mentor": "..." }],
  "regime": "Risk-On | Risk-Off | Mixed | any",
  "pinned": true,
  "status": "active | retired",
  "verifiedByUser": true,
  "reviewByUtc": "2027-02-28T00:00:00Z",
  "createdAtUtc": "...", "updatedAtUtc": "..."
}
```
- **id דטרמיניסטי** מטקסט מנורמל → אידמפוטנטיות (אין כפילות בלחיצה כפולה).
- **evidence מצטבר:** אותו כלל משלושה מנטורים = כרטיס אחד עם 3 ראיות → `confidence` עולה (חישוב מקומי).

**צנרת זיקוק (חינם כברירת מחדל):**
1. **חילוץ מקומי:** `ruleCandidates` מכל `ymd_summary_v2` + שדות קיימים (`rules`, `tradingRules`, `riskRules`, `mistakesToAvoid`, `checklists`) → `ruleInbox`.
2. **התאמה מקומית:** נרמול טקסט + דמיון Jaccard/trigram (קוד מקומי, 0 קריאות מודל) → הצעת "מיזוג לכרטיס קיים" או "כרטיס חדש".
3. **אישור אנושי:** תיבת דואר "כללים ממתינים" — אשר / מזג / ערוך / דחה. **אין שמירה אוטומטית** (תואם "Skipping review breaks the workflow").
4. **אופציונלי בתשלום:** כפתור "הצע ניסוח מאוחד ל-N כללים דומים" — עם אומדן עלות.

**תצוגה:**
- **מגירת "חוקי הברזל שלי"** — פאנל צד נעוץ זמין מכל מסך (במקום FAB נוסף), עם מצבי הקשר: **"מסחר"** (שוק ההון + מאקרו, מסונן לפי regime נוכחי מהיומן) ו**"בנייה"** (ai_dev).
- **כרטיס:** כותרת, אם→אז, תג ביטחון (●●●○○), מספר ראיות, ▶ קפיצה לרגע בסרטון, תג "לבדיקה" כש-`reviewByUtc` עבר.
- **חיפוש:** הרחבת `src/lib/chunkSearch.js` לאינדקס מקומי על ruleCards + summaries (כיום אין חיפוש על KnowledgeItems כלל).
- **ייצוא:** Obsidian `כללים.md` (מנגנון הספרייה הקיים, merge-not-overwrite) + JSON (סעיף 5).
- **Brain = Topic** נשמר: לכל כרטיס `topicId`.

---

## 5. Ecosystem Integration — חיבור ל-X, יומן יומי ואפליקציית שוק ההון

### 5.1 מצב קיים (נמדד)
- **x-market-intelligence:** סביבה רשמית `127.0.0.1:5193` ✔ (ה-5190 מיושן); מסלול הייבוא הפתוח: שכבת GEM (`tradingbrain_intelligence_layer` v2.x) + סיכום יומי **`xmi_daily_brief_v1`** (`src/lib/notebook/dailyBrief.js:8` ✔) עם `regime ∈ {Risk-On, Risk-Off, Mixed}` (`:9` ✔), `bottomLine` (≤400), `macro[]`, `catalysts[]`, `technicals[]`, `smartMoney[]`, `tomorrowPlan[]`. אין שום הפניה ל-YMD בקוד; מסמך ה-handoff שלו אוסר ייבוא קוד מ-YMD.
- **ticker-memory-hub:** רשימת מקורות מורשים ממפה `xi` ל-`http://127.0.0.1:5190` ✔ — **לא תואם 5193**. ל-YMD יש לקוח hub [WIP] ששולח רק שורות אזכור-מניה.
- **Workspace Day (YMD):** מיכל הפניות לפריטים שמורים בלבד — **אין** regime, bottomLine, תוכנית למחר; `dateKey` לפי שעון המכשיר (`src/lib/workspaceDayModel.js:76-82`).
- **ייצוא מגורסן:** רק גיבוי [WIP] (`ymd-full-backup-v1`) ו-day (`schemaVersion:1`). השאר ללא גרסה.

### 5.2 חוזה נתונים אחיד: `ymd.export.v1`

```json
{
  "schema": "ymd.export",
  "schemaVersion": "1.0.0",
  "exportedAtUtc": "2026-11-28T08:00:00Z",
  "producer": { "app": "youtube-mentor-dashboard", "origin": "http://localhost:5184" },
  "items": [
    { "type": "video_summary",       "id": "yt:abc123XYZ00", "data": { "...": "ymd_summary_v2" } },
    { "type": "rule_card",           "id": "rule:…",        "data": { "...": "RuleCard" } },
    { "type": "market_observation",  "id": "obs:sha256(videoId|symbol|type|price)",
      "data": { "symbol": "NVDA", "kind": "level|setup|bias", "direction": "bullish",
                "price": 132.5, "condition": "סגירה מעל", "timeframe": "swing",
                "validUntilUtc": "2026-12-05T21:00:00Z",
                "source": { "videoId": "abc123XYZ00", "t": 754, "url": "https://www.youtube.com/watch?v=abc123XYZ00&t=754s", "mentor": "..." } } },
    { "type": "regime_call",         "id": "regime:2026-11-28:yt:abc123XYZ00",
      "data": { "regime": "Risk-Off", "why": "...", "dateKeyIL": "2026-11-28", "source": { "...": "..." } } }
  ]
}
```
**כללי חוזה:** semver; בתוך major רק תוספות; צרכן מתעלם משדות לא מוכרים; כל `id` דטרמיניסטי (אידמפוטנטיות בצד הקולט); זמנים ב-UTC ISO בנתונים, שעון ישראל בתצוגה בלבד; validator משותף כקובץ טהור (ללא תלות React) — **מועתק** לכל צרכן, לא מיובא בין ריפואים.

### 5.3 (א) הזנה ל-x-market-intelligence / TradingBrain
1. **בלי שינוי בצד XMI:** YMD מייצא "סיכום יום של המנטורים" בפורמט **`xmi_daily_brief_v1` המדויק** (regime enum, bottomLine ≤400, `technicals[]` מ-`market_observation`, `macro[]` מבלוק המאקרו, `tomorrowPlan[]`) → הדבקה/ייבוא ידני ל-notebook של XMI. שדה מקור (`source: youtube`) נכנס לטקסט, לא לשדה חדש, עד שיוסכם אחרת.
2. **דרך ה-hub (שלב מאוחר):** `market_observation` + `rule_card` נשלחים ל-`ticker-memory-hub` (`POST /v1/items/batch` עם `Idempotency-Key` — כבר קיים בלקוח ה-WIP). **תנאי מוקדם:** עדכון allowlist ב-hub מ-5190 ל-5193 (שינוי בריפו אחר — דורש אישורך).
3. **אין** קריאה ישירה בין שתי האפליקציות ואין ייבוא קוד חוצה-ריפו.

### 5.4 (ב) יומן יומי (Daily Journal)
הרחבת רשומת ה-day הקיימת (`schemaVersion: 2`, הגירה אדיטיבית) בבלוק `journal`:
```json
{
  "dateKeyIL": "2026-11-28",
  "journal": {
    "regime": "Mixed", "regimeWhy": "...",
    "bottomLine": "...",
    "setups": [{ "obsId": "obs:…", "status": "open | triggered | invalidated | expired", "note": "" }],
    "levelsToWatch": ["obs:…"],
    "tomorrowPlan": ["..."],
    "rulesInFocus": ["rule:…"],
    "notes": "",
    "reviewedAtUtc": null
  }
}
```
- `dateKeyIL` מחושב ב-`Asia/Jerusalem` (תיקון B25).
- **תפוגה אוטומטית מקומית:** setup שעבר `validUntilUtc` → `expired` (חישוב בתצוגה, ללא AI).
- "הוסף ליומן" מכל שורת setup/level בסיכום — שימוש חוזר בבחירת שורות הקיימת (`workspaceRowSelection.js`).
- ייצוא Obsidian דרך החוזה הקיים `workspaceDayObsidianContract.js` (כיום `status:'stub'`).

### 5.5 (ג) אפליקציית שוק ההון / Swing עתידית
- צורכת קובץ `ymd.export.v1` (ייבוא ידני) או את ה-hub (קריאה בלבד).
- ישויות שהיא צריכה מוכנות בחוזה: `market_observation` (רמות/setups עם תפוגה), `rule_card` (צ'קליסט כניסה/יציאה, `kind: checklist`), `regime_call`, `journal`.
- המלצה: לא לבנות אותה לפני שלב 4 — קודם לייצב את מקור הנתונים.

---

## 6. UI/UX Redesign & Phased Execution Roadmap

### 6.1 שדרוגי תצוגה
| נושא | מצב היום | המלצה |
|---|---|---|
| ניגודיות/טוקנים | HSL בסגנון shadcn; primary כהה מתחלף לאדום (`src/index.css:13, 36`) | פלטה ניטרלית בהירה/כהה + צבעי סטטוס סמנטיים (הצלחה/אזהרה/סכנה/מידע) בלבד; primary לא אדום |
| גופן | `Segoe UI, Tahoma` בלבד | גופן עברי עם ספרות טבלאיות (למשל Heebo/Assistant מ-Google Fonts) |
| מספרים | `tabular-nums` ב-70 מופעים/28 קבצים | חובה בכל טבלת מחיר/אחוז/זמן; כלל lint/QA |
| זמן | `Asia/Jerusalem` ב-5 מקומות בלבד | פונקציה אחת `formatIL()` לכל תאריך/שעה; תווית "שעון ישראל" |
| תגי סטטוס | 8 רכיבי badge אד-הוק; `ui/badge` ב-0 שימושים | רכיב `StatusBadge` אחד: תמלול / סיכום / נשמר / עלות / תוקף |
| Accordions | `<details>` טבעי ב-13 קבצים | להמשיך ב-`<details>` (עקבי, נגיש) עם עיצוב אחיד, או `Collapsible` אחד — לא שניהם |
| RTL | 153 מחלקות פיזיות | מעבר הדרגתי ל-`ms/me/ps/pe` בקבצים שנוגעים בהם |
| ניווט | 7 משטחי ידע חופפים (KnowledgeLibrary, KnowledgeSearch, TopicKnowledgePage, TopicLearningPage, LearningHub, WorkspaceLibrary, WorkspaceMemory) | "מוח" אחד עם טאבים: כללים · ספרייה · חיפוש · יומן (תואם תוכנית Brain Phase 2) |
| מסך סרטון | 7 טאבים, סיכום חלש בראש | 7 טאבים נשמרים; Scan Card (2.5) בראש טאב סיכום; כותרת עם תגי סטטוס |
| מסך חדש | — | "תור קליטה" (Bulk) + מגירת "חוקי הברזל" |

### 6.2 תוכנית עבודה בשלבים

> כל משימה = PR קטן אחד. לכל משימה שנוגעת ב-AI: הוכחה בדוח (לוג רשת) — **0 קריאות בתשלום** בטעינה/פתיחה/רענון/ייבוא, **בדיוק אחת** אחרי לחיצה. כל שלב נגמר ב-build + סקריפטי QA רלוונטיים + QA ידני שלך.

#### Phase 1 — ייצוב נתונים וציות לכלל הברזל (סיכון נמוך, ערך מקסימלי)
| # | משימה | קבלה |
|---|---|---|
| 1.1 | `loadVideosRaw`: הבחנה בין "ריק" ל"פגום"; בפגום — חסימת כתיבה + באנר שגיאה + שמירת העותק הפגום לגיבוי | סקריפט QA: blob פגום → אף כתיבה לא דורסת; הודעה גלויה |
| 1.2 | בדיקת תוצאת שמירה ב-add/restore/delete/Brain/Gemini-result (B3–B8, B18) — כשל = toast שגיאה, אין מחיקת ארכיון לפני שמירה מוצלחת | QA עם quota מדומה: אין "הצלחה" שקרית; ארכיון שורד |
| 1.3 | סדר פעולות ב-ExternalVideoModal: רשת קודם, הרס אחרי שמירה (B6, B7) | כשל רשת מדומה → ארכיון ומטמון שלמים |
| 1.4 | **TTL** — לפי החלטתך (6.4-א); ברירת מחדל מוצעת: לעולם לא למחוק סרטון שנותח/נשמר; הוצאת `loadVideos` מתוך `useMemo` | QA: סרטון בן 40 יום עם ניתוח שורד טעינה |
| 1.5 | ביטול נפילה אוטומטית smart→Stage 2: הצגת "תוצאה חלשה — לנתח גם מהתמלול? (קריאה נוספת בתשלום)" | לוג: לחיצה אחת = קריאה אחת |
| 1.6 | ביטול נפילה Claude→Gemini ב-`functions.js` | לוג: כשל Claude → הודעה, 0 קריאות נוספות |
| 1.7 | פיצול "שמור תמלול" ↔ "נתח" לשני כפתורים | שמירה = 0 קריאות |
| 1.8 | in-flight guard + `disabled` לכל כפתורי AI; `AbortController` בלקוח + `req.on('close')` בשרת | לחיצה כפולה = קריאה אחת; ביטול לקוח מבטל בשרת |
| 1.9 | timeouts בקריאות חסרות (שינוי ערכים מוגנים — רק באישורך) | grep: אין fetch ל-AI בלי signal |
| 1.10 | באגי UX: מעבר טאב אחרי GEM (B11), כותרות עבריות לפי סרטון (B10), toast ברינדור (B15), פאנל שנפתח מעצמו (B16), אפקט פוליטי בלי try (B12) | QA ידני + Playwright ממוקד |
| 1.11 | שכבת אחסון: `extractVideoId` → `parseYouTubeVideoId` (B13); prefixes חסרים למניפסט | QA: `youtu.be`/`shorts` מזוהים ככפילות |

#### Phase 2 — סיכומים v2 + סולם תמלולים
| # | משימה | קבלה |
|---|---|---|
| 2.1 | `resolveSummaryDomain` מקומי + בורר עקיפה | 20 כותרות דוגמה → תחום נכון ≥ 90% (fixture) |
| 2.2 | validator + normalizer ל-`ymd_summary_v2` (כולל מיפוי שדות שוק שנזרקים היום; אין פלייסהולדר) | סקריפט QA על 4 fixtures |
| 2.3 | 4 מסמכי GEM (`gem-architect`) + quick-copy עם תמלול `[mm:ss]` ובלי פרומפט כפול | GEM מחזיר JSON תקין עם `t` אמיתיים ב-3 סרטונים אמיתיים |
| 2.4 | Scan Card + כרטיסי תחום בטאב סיכום (7 טאבים ללא שינוי) | סריקה ב-3 שניות: QA ידני שלך; RTL + `tabular-nums` |
| 2.5 | evidence gate עם segments אמיתיים; `≈` לזמן לא מאומת; ביטול `i*120` כ-`'real'` (B9) | אין זמן `'real'` בלי segment תומך |
| 2.6 | סולם תמלולים: timeout 20s, שפות כמו `transcript_api.py`, סיווג 429, חיבור canonical store, `yt-dlp` כשלב 2 | 10 סרטונים (he/en, ידני/אוטו) — דיווח סיבה מדויק לכל כשל |

#### Phase 3 — Bulk Mode + איחוד אחסון
| # | משימה | קבלה |
|---|---|---|
| 3.1 | store `ingestQueue` + מכונת מצבים + נעילת ריצה | הוספה כפולה = פריט אחד; רענון באמצע לא משכפל |
| 3.2 | הדבקה מרובה (חילוץ קישורים מטקסט חופשי/מייל) | הדבקת מייל עם 6 קישורים → 6 פריטים, 0 כפולים |
| 3.3 | שלב A אוטומטי חינמי (concurrency 2, try/catch לפריט) | פריט פגום לא עוצר את התור |
| 3.4 | שלב C: מודאל אישור עם N מדויק + אומדן + `expectedCount` + תקרת תקציב | לוג: 0 קריאות עד אישור; בדיוק N אחרי |
| 3.5 | IDB כמקור אמת ל-videos/transcripts/summaries (write-through → אימות → היפוך) | ספירות + checksum זהים; reload שומר הכל |
| 3.6 | גיבוי מבוסס-מניפסט + שחזור עם dry-run | גיבוי→מחיקה→שחזור = זהות מלאה |
| 3.7 | (אופציונלי) תוסף "שלח ל-YMD" | לחיצה ב-youtube.com → פריט בתור |

#### Phase 4 — המוח, אקוסיסטם ו-UI
| # | משימה | קבלה |
|---|---|---|
| 4.1 | `ruleCards` + `ruleInbox` + התאמה מקומית | אותו כלל מ-2 סרטונים → כרטיס אחד עם 2 ראיות |
| 4.2 | מגירת "חוקי הברזל" (מסחר/בנייה) + חיפוש מקומי | זמינה מכל מסך; חיפוש < 100ms על 1,000 כרטיסים |
| 4.3 | בלוק `journal` ביומן + `dateKeyIL` | יום נפתח לפי שעון ישראל; setup פג תוקף מסומן |
| 4.4 | ייצוא `ymd.export.v1` + ייצוא `xmi_daily_brief_v1` | הקובץ עובר את ה-validator של XMI בלי שינוי בצד XMI |
| 4.5 | איחוד ניווט ל"מוח" אחד | 7 משטחים → 1 עם טאבים; קישורים ישנים מפנים |
| 4.6 | פירוק הדרגתי של `VideoDetailPanel` ל-hooks (`useGemPasteFlow`, `useTranscriptFlow`, `useAnalysisProviders`, `useBrainSave`) בלי שינוי JSX | build + כל QA קיים ירוק; שורות הקובץ יורדות |

### 6.3 הנחיות ביצוע ל-Sonnet
- PR אחד = משימה אחת מהטבלה; לא לגעת בקבצים מחוץ להיקף.
- לפני עריכת `VideoDetailPanel.jsx` / `docs/open-items-ledger.md` — בדיקת סשנים מקבילים (ה-worktree משותף).
- `grep -n` על כל סמל לפני תיקון (מספרי השורות כאן יתיישנו).
- כל פיצ'ר AI: לציין בדוח הסיום היכן הקריאה מגודרת (קובץ/שורה/כפתור) והוכחת 0 קריאות בטעינה.

### 6.4 החלטות פתוחות שלך
| # | שאלה | אפשרויות | המלצה |
|---|---|---|---|
| א | TTL 30 יום | לבטל / להגן על סרטון שנותח או נשמר / להשאיר | להגן על כל סרטון שנותח/נשמר; למחוק רק סרטוני RSS שלא נפתחו |
| ב | נתיב AI בתשלום | API (Gemini/Claude) מאחורי כפתור / רק Gemini web דרך מנוי (paste-back/תוסף) | ברירת מחדל: Gemini web (0 עלות שולית); API כאופציה מסומנת |
| ג | קליטה מ-Gmail | הדבקת גוף מייל (Phase 3, אפס אינטגרציה) / Apps Script שמייצא JSON מתווית "YMD" / OAuth ישיר | להתחיל בהדבקה; Apps Script אם הנפח גדל |
| ד | יעד פרודקשן | מקומי בלבד (dev-server) / Base44 | לתעד "מקומי בלבד" כהחלטה; לסמן endpoints בלי שרת |
| ה | ערכי AI מוגנים (timeouts) | להשאיר / לקצר | לקצר timeout לקוח ל-AI ארוך ל-120s עם abort אמיתי — רק באישורך |
| ו | allowlist של ה-hub (5190→5193) | שינוי בריפו `ticker-memory-hub` | לבצע כשמגיעים ל-4.4 |

---

## נספח — הערות ביקורת
- **הביקורת לקריאה בלבד:** הקובץ היחיד שנוצר הוא מסמך זה. לא בוצעו commit/push/שינוי ענף.
- **שרת:** פורט 5184 כבר רץ מתיקיית הפרויקט (`vite --port 5184 --strictPort`) והחזיר HTTP 200 — לא הופל, כי ה-worktree משותף לסשנים פעילים ואינו "תקוע".
- **WIP של סשנים אחרים:** 10 קבצים שונו + 12 נתיבים חדשים (Memory Hub, backup, data-protection) — נכללו בביקורת ומסומנים [WIP]; לא שייכים לסשן זה.
- **הוק /verify:** לא הורץ על ה-diff הזר (ביקורת קריאה-בלבד); בנוסף `VERIFY_CONTRACT.md` לא קיים בשורש הפרויקט.
- **ביצועים:** ממצאי 1.4 הוסקו מקריאת קוד, לא נמדדו בזמן ריצה.

# VERIFY_CONTRACT — youtube-mentor-dashboard

חוזה הבדיקה של `/verify`. כל סעיף כאן הוא בדיקה שרצה בפועל; אין להוסיף בדיקה שאין לה פקודה.
אסור לערוך קובץ זה, את ה-spec או את סקריפטי ה-QA כדי להעביר בדיקה שנכשלה.

## 1. שרת

| פריט | ערך |
|---|---|
| תיקיית עבודה | שורש הריפו (`youtube-mentor-dashboard`) |
| פורט | `5184` (יחיד; אין שרת backend נפרד — כל `/api/*` הוא middleware של Vite dev) |
| כתובת | `http://localhost:5184/` |
| פקודת הפעלה | `npm run dev -- --port 5184 --strictPort` |
| עצירה | רק התהליך שמאזין על 5184 (`Get-NetTCPConnection -LocalPort 5184 -State Listen` → `Stop-Process -Id <OwningProcess>`). לא לעצור תהליכי node אחרים (5190/5193 שייכים לפרויקט אחר). |
| מוכנות | להמתין ל-HTTP 200 מ-`http://localhost:5184/` (polling על התשובה, לא `sleep` קבוע) |

## 2. Build

| פקודה | קריטריון מעבר |
|---|---|
| `npx vite build` | קוד יציאה 0, ו-`dist/index.html` + `dist/assets/index-*.js` נוצרו מחדש בריצה הזו (זמן שינוי מאוחר מתחילת ה-build). `vite.config.js` מגדיר `logLevel: 'error'`, ולכן אין שורת `built in` בפלט — אסור להסתמך עליה. הפלט נכתב ל-`dist/` (ב-`.gitignore`). |

## 3. Health routes

| בקשה | קריטריון מעבר |
|---|---|
| `GET http://localhost:5184/` | HTTP 200, וה-HTML מכיל `<html lang="he" dir="rtl">` ו-`<div id="root">` |
| `GET http://localhost:5184/api/youtube-transcript` (בלי `v`) | HTTP 400 עם `"error":"MISSING_V"` — מוכיח שה-middleware נטען; אין פנייה לרשת חיצונית |

HTTP 200 לבדו אינו מעבר — חובה להריץ גם את סעיפים 4–5.

## 4. סקריפטי QA (node, בלי דפדפן ובלי רשת)

| פקודה | מה נבדק |
|---|---|
| `node scripts/memory-ids-qa.mjs` | מזהי Memory Hub מול וקטורים קבועים |
| `node scripts/memory-adapters-qa.mjs` | מתאמי Memory Hub |
| `node scripts/memory-filter-qa.mjs` | סינון Memory Hub |
| `node --import ./scripts/register-src-aliases.mjs scripts/ymd-summary-v2-qa.mjs` | `ymd_summary_v2`: ולידציה, נרמול, סינון פלייסהולדרים, מסווג תחום (20 כותרות), פרומפט עם `[mm:ss]` |
| `node scripts/transcript-waterfall-qa.mjs` | סולם התמלולים: סדר שלבים, timeout, ביטול, סיווג שגיאות, נעילת in-flight |
| `node --import ./scripts/register-src-aliases.mjs scripts/ingest-queue-qa.mjs` | תור קליטה: חילוץ קישורים מטקסט Gmail, אידמפוטנטיות לפי `videoId`, נעילת ריצה, בידוד שגיאה לפריט |
| `node scripts/ymd-brain-rules-qa.mjs` | כרטיסי כללים: מזהים דטרמיניסטיים, חילוץ מקומי מ-`ymd_summary_v2`, inbox אידמפוטנטי, 4 פעולות אנושיות, דמיון Jaccard, חיפוש מיידי, כשל אחסון ≠ הצלחה |
| `node scripts/ymd-export-qa.mjs` | ייצוא `ymd.export.v1` ו-`xmi_daily_brief_v1`: בנייה, ולידציה לפי schema, מזהים דטרמיניסטיים, מגבלות XMI |
| `node --import ./scripts/register-src-aliases.mjs scripts/ymd-journal-qa.mjs` | יומן יומי: `dateKeyIL` לפי `Asia/Jerusalem`, `schemaVersion 2`, אידמפוטנטיות "הוסף ליומן", תפוגת setup מקומית |
| `node scripts/ymd-gem-docs-qa.mjs` | 4 מסמכי GEM (`docs/gems/*.md`): מבנה, דוגמת פלט עוברת ולידציה, מועמדי כללים נגזרים, אין כפילויות |

קריטריון מעבר לכל שורה: קוד יציאה 0.

## 5. E2E — זרימות ליבה (Playwright, headless, Chromium)

פקודה: `npx playwright test e2e/verify-contract.qa.spec.js --reporter=list`

נתונים: סרטון סינתטי נזרע ל-`localStorage` של פרופיל דפדפן זמני (`addInitScript`). הבדיקה אינה נוגעת בנתוני המשתמש ואינה פונה ל-YouTube.

| # | זרימה | קריטריוני מעבר |
|---|---|---|
| 5.1 | טעינת הדשבורד | `[data-testid="page-dashboard"]` מוצג; `document.documentElement.dir === "rtl"` |
| 5.2 | פתיחת סרטון | לחיצה על כרטיס הסרטון הזרוע פותחת את פאנל הסרטון; כותרת הסרטון מוצגת בפאנל |
| 5.3 | שמירת תמלול ידני | הדבקת תמלול ולחיצה על "שמור תמלול" → התמלול נשמר ברשומת הסרטון (`yt_mentor_videos_v2`) ונשאר אחרי `reload` |
| 5.4 | הדבקת GEM (`ymd_summary_v2`) | הדבקת JSON תקין בטאב "סיכום" → כרטיס הסריקה מציג שורה תחתונה, פסק דין ו-3 פעולות עם קישור `youtube.com/watch?v=…&t=…s`; נשאר אחרי `reload`; הטקסט "לא צוין בתמלול" אינו מוצג |
| 5.5 | תור קליטה | הדבקת טקסט עם קישורים כפולים → פריט אחד לכל `videoId`; כפתור הסיכום מציג את מספר הסרטונים המדויק |
| 5.6 | כלל הברזל | לאורך כל הזרימות: **0 בקשות POST** ל-`/api/gemini-*`, `/api/claude-*`, `/api/analyze-video`, `/api/political-summary`, `/api/generate-row-timestamps`, `api.anthropic.com`, `generativelanguage.googleapis.com`. (כל קריאת מודל בתשלום היא POST; `GET /api/claude-video-analyze/status` רק מדווח אם מוגדר מפתח ואינו פונה למודל.) |
| 5.7 | שגיאות | 0 `pageerror` לאורך הריצה |

כללי כתיבה ל-spec: המתנה רק על selectors או תשובות רשת — בלי `waitForTimeout` ובלי `sleep`.

### 5b. E2E — Phase 3: Brain, Journal, Exports

פקודה: `npx playwright test e2e/ymd-phase3-brain.qa.spec.js --reporter=list`

נתונים: סרטונים סינתטיים עם summaries נזרעים ל-`localStorage`; הבדיקה אינה פונה ל-YouTube, Gemini, Claude או XMI (5193).

| # | זרימה | קריטריוני מעבר |
|---|---|---|
| P3.1 | הדבקת `ymd_summary_v2` בחלון ה-GEM | הכפתור מציג "שמור סיכום v2"; לחיצה שומרת ומעברת ל-טאב summary; נשאר אחרי reload |
| P3.2 | מגירת Iron Rules | כפתור "חוקי הברזל" בדשבורד פותח מגירה; מועמדים נגזרים מה-summary |
| P3.3 | יומן יומי | שלושה סרטונים → שלושה setups ביומן; dateKeyIL נכון לשעון ישראל |
| P3.4 | ייצוא | ייצוא `ymd.export.v1` עם כל הפריטים; ייצוא `xmi_daily_brief_v1` עובר ולידציה |
| P3.5 | כלל הברזל | 0 בקשות POST ל-AI בתשלום לאורך כל הזרימות; 0 בקשות ל-5193 |
| P3.6 | שגיאות | 0 `pageerror` לאורך הריצה |

## 6. מחוץ לחוזה

- קריאות AI בתשלום (Gemini / Claude) — לא מורצות לעולם ב-`/verify`.
- משיכת תמלול אמיתית מ-YouTube / `yt-dlp` — תלויה ברשת; נבדקת ידנית בלבד.
- Obsidian vault, Memory Hub (`127.0.0.1:5199`), Base44 — לא חלק מהחוזה.

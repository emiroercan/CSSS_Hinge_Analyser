# CSSS Hinge Analyser — build contract (v2)

> **Partly RETIRED.** The v2 interface (HA.privacy, HA.charts, HA.ui, views, presenter mode) was replaced on 2026-12-09 — see `docs/V3.md`. Still current: the export format, the dataset `D`, `HA.time`, the loading API, the paper reference numbers and the hand-labels file (extended, see `docs/NOTES-build.md`).

A static, offline, single-page web app. Anyone drops their **Hinge data export zip** onto the page; everything is parsed
and analysed **in the browser**, nothing leaves the machine. Built for a talk at the BOUN Computational Social Science
Society ("Calculating Love: situationships within the framework of game theory", Thu 10 Dec 2026, 19:00). The presenter
(Emir) shows his own data on a projector with privacy toggles on; attendees run it on their own exports.

Audience: university students, mixed Turkish/English. UI language: **English** (short, plain). Data text is often Turkish.

## Hard rules

- **No build step, no npm, no CDN, no network.** Plain `<script>` files (NOT ES modules — the page must work from
  `file://`). Each file is an IIFE that attaches to the global `window.HA`:
  `(function () { const HA = window.HA = window.HA || {}; ... })();`
- No external libraries. Charts are hand-written SVG (see `HA.charts`).
- Modern evergreen browsers only (Chrome/Firefox/Safari 2025+): `DecompressionStream('deflate-raw')`, `Intl`, etc. are fine.
- Never send data anywhere. No `fetch` to remote hosts. No localStorage of export data (privacy prefs may be stored).
- Never render the selfie-verification image. Never render raw latitude/longitude, email, phone, last name.
- **All user-derived text and media must go through `HA.privacy`** (see below). This is the core feature.
- Files are owned by exactly one agent (see "Ownership"). Do not edit files you don't own; if you need something from
  another module, code against the API below and note the need in your final report.

## File layout

```
index.html                  shell, script tags in this order: core → analysis → views  (core agent)
css/app.css                 all styling incl. presenter mode, dark theme default (projector)  (core agent)
js/core/unzip.js            HA.unzip   (core)
js/core/csv.js              HA.csv     (core)
js/core/load.js             HA.load    (core)
js/core/time.js             HA.time    (core)
js/core/privacy.js          HA.privacy (core)
js/core/charts.js           HA.charts  (core)
js/core/ui.js               HA.ui, HA.views registry, presenter mode (core)
js/core/app.js              boot, drop zone, nav, re-render on privacy change (core)
js/core/demo.js             HA.demo — synthetic export for demos/tests (demo agent)
js/analysis/behaviour.js    HA.behaviour (behaviour agent)
js/analysis/nlp.js          HA.nlp (nlp agent)
js/views/overview.js        (behaviour agent)
js/views/swiping.js         (behaviour agent)
js/views/chats.js           (behaviour agent)
js/views/crowd.js           (behaviour agent)
js/views/language.js        (nlp agent)       — your like comments: NLP, several cards
js/views/texting.js         (nlp agent)       — your chat messages: NLP
js/views/profile.js         (profile agent)
js/views/surveillance.js    (profile agent)
labels/emir-hand-labels.json  hand labels of Emir's comments (demo agent generates; gitignored)
tools/export_labels.py      (demo agent)
test/run-node.js            node harness: loads core+analysis into a vm and runs on a zip  (core agent)
test/emir-export.zip        symlink to Emir's real export (107 MB, mostly media) — test data, never commit
```

Script order in index.html: unzip, csv, time, load, privacy, charts, ui, demo, behaviour, nlp, then all views, then app.js last.

## Export format (current Hinge export, CSV, 2025+)

Zip root contains folders, each `<name>/<name>.csv` + `<name>.txt` (description). Media files sit next to the CSV.
Folders may also be nested one level deeper (e.g. `export_xxx/match_likes/...`) — match on the path suffix.
Relevant tables (all timestamps ISO UTC like `2026-07-04T16:24:30.104Z` or `...30.000Z`):

| folder | columns |
|---|---|
| match_likes | timestamp, comment |
| match_roses | timestamp, comment |
| match_skips | timestamp, comment |
| match_blocks | timestamp, comment |
| chat_message | message, action ("sent"), timestamp, match_id ("match_12"), has_quote ("true"/"false") — **only the user's own sent messages** |
| chat_voice_note | (timestamp, match_id, file_url, …) voice notes; .aac files alongside |
| user | ~230 columns, one row per snapshot of the profile over time. Includes timestamp, first_name, last_name, birthday, age, gender_identity, height, hometown, job_title, workplaces, schools, education_attained, dating_intention, religions, politics, drinking, smoking, `*_displayed_on_profile`, timezone_id, hinge_location, location_area_1_long, location_country_short, latitude, longitude, max_distance, women_age_pref_min/max, men_age_pref_min/max, age_pref_min/max, gender_preference, app_language, device_model, device_platform, app_version, signup_timestamp, email, phone_number, … |
| user_media | caption, location, photo_url, video_url, timestamp, active, file_name, prompt  → files `user_media/<file_name>.jpg` (+ `.mp4` if video) |
| profile_prompt_answers | active, timestamp, answer, audio_url, prompt |
| profile_prompt_polls, profile_video_prompts, backstory_updates, conversation_starters, friends_take | small |
| app_http_requests | ip, port, timestamp  (~50k rows) |
| records_of_consent_history | timestamp, type (e.g. "Paywall Action", "Photo Access Permission Status", "Location OptIn Updated", "User Sign In") |
| ccpa_report | categories_of_personal_information, categories_of_sources…, business_or_commercial_purposes…, categories_of_third_parties… |
| store_subscription_purchases | timestamp, start_timestamp, end_timestamp, cancel_reason, currency, price_shown, prorated_charge, usd_price, usd_prorated_charge, is_discounted |
| store_boost_purchases, store_a_la_carte_purchases | purchases |
| selfie_verification_* | counts only, never render |
| registration, harm_reports, email_notification_preferences | small |

Empty CSV rows (all fields empty) must be skipped. CSV fields contain quotes, commas and newlines (RFC 4180).
Some tables may be missing in other people's exports: every consumer must cope with empty arrays.

**Legacy format (pre-2025, JSON):** zip with `matches.json` (array of objects with optional arrays `like`, `match`,
`chats`, `block`, `we_met`; like entries contain nested `like: [{timestamp, comment}]`; chats entries `{body, timestamp}`),
`user.json`, `prompts.json`, `media.json`. Best-effort support only; set `D.format = 'json-legacy'`. In legacy data
matches are linked to likes, so `D.hasMatchLinks = true` and chats carry `matchedAt`.

## The dataset `D` (produced by `HA.load`)

```js
// every event object ("Ev") carries:
{ t: Date, ms: Number /*UTC epoch ms*/, tz: 'Europe/Istanbul',
  date: 'YYYY-MM-DD', h: 0-23, min: 0-59, wd: 0-6 /*Mon=0*/, month: 'YYYY-MM' }   // local time in tz at that moment

D = {
  format: 'csv' | 'json-legacy',
  hasMatchLinks: false,
  tz: String,                  // latest timezone_id, fallback browser tz
  me: {                        // latest snapshot, PERSONAL
    firstName, age, gender, height, hometown, job, school, city, country, intention, signup: Date|null,
    device, appLanguage
  },
  userHistory: [ {ms, row} ],  // every user.csv snapshot, sorted; row = raw object (strip email/phone/lat/lon/last_name/ids)
  valueAt(field, ms) -> String|null,
  fieldHistory(field) -> [ {ms, value} ]   // only changes

  likes:  [ Ev & {comment, kind:'like'} ],
  roses:  [ Ev & {comment, kind:'rose'} ],
  sent:   likes ∪ roses sorted by ms,       // all outgoing likes
  skips:  [ Ev ],
  blocks: [ Ev ],                             // "remove match" / unmatch / block events
  swipes: [ Ev & {a:'L'|'R'|'S', comment} ],  // likes, roses, skips merged and sorted
  comments: sent.filter(c => c.comment.trim()) // with index i = position in this array (stable id: `c.idx`)

  chats: [ { id:'match_12', n:12, first:Date, last:Date, msgs:[ Ev & {text, quote:Boolean, voice:Boolean, voiceFile?} ],
            matchedAt?: Date } ] // sorted by first message; msgs sorted
  messages: flat list of all msgs with .chat = chat.n

  media:   [ Ev & {id, active:Boolean, prompt, caption, location, isVideo, path, videoPath?} ],
  prompts: [ Ev & {prompt, answer, active:Boolean, audio:Boolean} ],

  requests: [ Ev & {ip, port} ],
  consent:  [ Ev & {type} ],
  ccpa:     [ rawRow ],
  purchases: { subs:[Ev & {price, currency, usd, startMs, endMs, discounted}], boosts:[Ev...], alacarte:[Ev...] },
  counts: { '<folder>': rowCount },           // every table found, for "what Hinge keeps"
  fileList: [ path ],                         // every file in the zip
  media getter: D.fileURL(path) -> Promise<String|null>  // lazily unzips one file, returns blob: URL (cached)
}
```

## `HA.time`
`HA.time.ev(isoString, tz?) -> Ev` (uses `D`'s timezone history when built inside load; cached `Intl.DateTimeFormat`
per tz), `HA.time.fmtDate(ms)`, `HA.time.fmtDuration(seconds) -> '8 s' | '3.2 min' | '5 h' | '2.1 days'`,
`HA.time.median(arr)`, `HA.time.quantile(arr, q)`, `HA.time.mean(arr)`.

## `HA.privacy` — the core feature

Toggles (all booleans, `true` = SHOW). Persisted in localStorage key `ha.privacy`.

| key | controls |
|---|---|
| `identity` | my name, age, height, hometown, job, school, workplace, city, device, signup date |
| `photos` | my photos/videos (user_media) |
| `prompts` | my prompt answers text (prompt *questions* are always fine) |
| `likeText` | text of my like/rose comments |
| `messages` | text of my chat messages |
| `matches` | per-match detail: individual chat timelines/lists, chat ordering by date, exact dates of a specific match. When off, only aggregates over all chats are shown. Match names never exist in the data; matches are always shown as "Match 7" etc. |
| `places` | cities, locations, IP addresses, countries, distance setting |
| `money` | purchases, prices |

Presets (buttons): **Private** (all on — for yourself), **Presenter** (identity on, photos on, prompts on, likeText on,
messages off, matches off, places off, money off), **Anonymous** (all off — aggregates only).
Default on load: **Anonymous** (safe on a projector). A small persistent badge shows the current preset/state.

API:
```js
HA.privacy.state                 // {identity, photos, ...}
HA.privacy.allowed(key) -> bool
HA.privacy.text(key, str) -> str // str if allowed, else a mask: each word replaced by '▇' * min(len,8) — length preserved roughly
HA.privacy.html(key, str) -> HTML-escaped str or masked <span class="masked">…</span>
HA.privacy.alias(chatN) -> 'Match 7'  (stable)
HA.privacy.onChange(fn)
HA.privacy.set(key, bool), HA.privacy.preset(name)
HA.privacy.safeWords(list, {minDocs:3}) // for aggregate word lists when text is hidden: keep only words that occur in ≥minDocs
                                        // different documents and never appear Capitalised mid-sentence (likely names); drop
                                        // numbers, @handles, urls. Views showing word frequencies must call this when the
                                        // underlying text toggle is off.
```
Aggregate numbers (counts, medians, rates, histograms) are ALWAYS allowed. Exact dates/times are allowed (they are
about the user), except per-match timelines under `matches`.

## `HA.charts` (SVG, responsive width, CSS-var colours, `<title>` tooltips)

```js
HA.charts.bar(el, {data:[{label, value, color?, note?}], horizontal?:bool, fmt?:fn, max?:num, highlight?:label})
HA.charts.hist(el, {values:[num], bins?:num|[edges], log?:bool /*log-x bins*/, fmt?:fn, xLabel, yLabel,
                    markers?:[{x, label}] /*vertical reference lines e.g. paper medians*/})
HA.charts.line(el, {series:[{name, points:[[x,y]], color?, dashed?}], xType:'time'|'num', yFmt?, xLabel?, yLabel?,
                    band?:[{x0,x1,label}], yMin?, yMax?})
HA.charts.heat(el, {rows:[label], cols:[label], values:[[num]], fmt?})
HA.charts.funnel(el, {steps:[{label, value, note?}]})
HA.charts.scatter(el, {points:[{x,y,label?,highlight?}], xLabel, yLabel, xFmt?, yFmt?})
HA.charts.calendar(el, {days:{'YYYY-MM-DD': num}})          // GitHub-style
HA.charts.compare(el, {rows:[{label, you, ref, refLabel, fmt?}]})  // "you vs paper" dumbbell rows
```
Each returns nothing; it replaces `el`'s content. Colours: `--c1..--c6`, `--accent`, `--muted`, `--you` (highlight).

## `HA.ui` and views

```js
HA.views.register({ id:'swiping', title:'Swiping', order:20, render(root, D, ctx) })
// ctx = { privacy: HA.privacy, charts: HA.charts, ui: HA.ui, B: HA.behaviour.compute(D) (memoised), N: HA.nlp.compute(D) (memoised) }

HA.ui.card(root, { title, headline, note?, wide?:bool }) -> bodyElement
//   title: short label ("Decision time");  headline: ONE sentence with the number, the slide title in presenter mode
//   ("You reject a profile in 8 seconds — and spend 64 s when you write a comment.");  note: small print / method / caveat.
HA.ui.tiles(el, [{value, label, sub?}])
HA.ui.table(el, {cols:[{key,label,fmt?}], rows:[...], maxRows?})
HA.ui.esc(str)
HA.ui.toggle / select helpers as needed.
```
Views render the whole section into `root` synchronously (heavy computation belongs in `compute`, memoised).
Views are re-rendered from scratch on every privacy change — keep render cheap.

**Presenter mode** (key `P` or button): every card becomes a full-screen slide (headline big at top, chart centred,
note small); ←/→ or space to move, `Esc` exits; slide order = view order then card order. Speaker can hide a card from
the deck with a small "skip in presenter" toggle on each card.

## Analysis modules

`HA.behaviour.compute(D) -> B` and `HA.nlp.compute(D) -> N`: pure, deterministic, no DOM. Must cope with empty data
(new users with 0 chats, 0 comments). Each returns plain objects documented in a comment block at the top of the file.

### Reference numbers from the two papers (for "you vs science" comparisons)

Zhang & Yasseri, *What Happens After You Both Swipe Right* (≈2.1M conversations, 18.9M messages on a mobile dating app):
- 39% of conversations are a single unanswered message; a further 11% have exactly two messages; 51% are "mutual".
- Mutual conversations: mean 14.6 messages, median 8, mode 3. Women send median 4, men median 5 messages per conversation.
- Median message length 8 words; first message average 8 words / 42 characters.
- 37% of messages contain a "?", 21% contain "!". First messages: 47% exactly one "?", 46% none.
- Conversation duration (first→last message): median 2.5 days, mode 5 minutes, mean 11 days. Median 3.8 messages/day.
- First message: 15% at minute 0 after the match; half within 8 hours.
- Men initiate 79% of conversations; reply rate to male initiators 53%, female initiators 42%.
- Phone numbers exchanged in 19% of mutual conversations, typically on the last message (around message 22–27).
- Rudder (2014, OkCupid): fastest replies for first messages of 40–60 characters.

Bruch & Newman, *Aspirational pursuit of mates in online dating markets* (Science Advances 2018, four US cities):
- Both men and women message partners ~25% more desirable than themselves (men 26%, women 23%).
- Reply probability falls as the desirability gap grows; men are >2× as likely to get replies from less desirable women.
  For messages sent to more desirable women the reply rate never exceeds 21%.
- Modal behaviour: contacting people of about the same rank — people judge their own place well.
- People write longer messages to more desirable partners.
- Note for the talk: Hinge's export contains NONE of the data needed to compute desirability (no received likes, no
  match list, no partner ids) — the platform has the full graph, the user gets one side.

## Ownership
- core agent: index.html, css/app.css, js/core/{unzip,csv,time,load,privacy,charts,ui,app}.js, test/run-node.js
- demo agent: js/core/demo.js, tools/export_labels.py, labels/*
- behaviour agent: js/analysis/behaviour.js, js/views/{overview,swiping,chats,crowd}.js
- nlp agent: js/analysis/nlp.js, js/views/language.js, js/views/texting.js
- profile agent: js/views/{profile,surveillance}.js
- Each agent may add notes to `docs/NOTES-<agent>.md`.

## Loading API (core)
```js
HA.load.fromZip(fileOrBlobOrArrayBuffer, {onProgress?}) -> Promise<D>   // reads central directory, inflates only CSV/JSON
                                                                         // eagerly; media lazily via D.fileURL
HA.load.fromFiles({ 'match_likes/match_likes.csv': String|Uint8Array, ... }) -> Promise<D>  // used by demo + tests
```
The page also accepts a dropped/selected **folder** (unzipped export) and a "Try demo data" button (`HA.demo.files()`).
Dev URL params (only used when served over http): `?src=<relative zip url>` auto-loads, `?demo=1`, `?preset=private|presenter|anonymous`,
`?view=<id>`, `?labels=<relative json url>`, `?present=1` (start presenter mode).

## Testing (core provides these first, others use them)
- `node test/run-node.js <zip-path | --demo> [--eval '<js expression using HA and D>']` — loads every js/core (non-DOM)
  and js/analysis file into a vm context with a minimal `window`, builds D, prints the JSON of the expression
  (default: a summary of D's array lengths). Example: `--eval 'HA.behaviour.compute(D).funnel'`.
- `test/shot.sh '<query params>' <out.png> [width height]` — serves the repo on a local port with python http.server
  (the `test/emir-export.zip` symlink makes `?src=test/emir-export.zip` work) and screenshots with headless
  `google-chrome` (`--virtual-time-budget`), for checking views visually. Write screenshots to test/out/.
Until these exist, write your code against the contract and come back to test when they appear (poll with `ls`).

## Hand-labels file (`labels/*.json`, optional, loaded by the user via a button or `?labels=`)
```json
{ "source": "hand", "author": "…",
  "taxonomy": { "style": {"J":"joke / tease", ...}, "target": {"P":"photo","T":"prompt text","U":"unclear"}, "topic": {"fd":"food & drink", ...} },
  "items": [ { "ms": 1768990487038, "text40": "first 40 chars of the comment", "style":"J", "target":"T", "topic":"fd",
               "lang":"Turkish|English|Mixed|Greek-script Turkish|…", "tags":["…"], "repeat":"group name"|null,
               "chat": 12|null, "chatConf":"sure"|"likely"|null } ],
  "chatLang": { "1": "English", ... } }
```
Items are matched to `D.comments` by `ms` (exact UTC epoch ms of the like/rose timestamp).

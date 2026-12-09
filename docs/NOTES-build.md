# Builder notes (js/hinge-build.js, tools/export_labels.py, labels/*)

`HA.hingeBuild(D, labels?, opts?) -> H` — JS port of the first version's `tools/build.py` + `tools/like_classes.py`.
H has the shape of `window.HINGE` (see the comment block at the top of js/hinge-build.js). `opts.N` = a precomputed
`HA.nlp.compute(D)` to reuse (auto mode computes it otherwise, ≈ 0.3 s on Emir's export; hand mode doesn't need it).

## Faithfulness check
`node test/compare-build.js` loads the old `data.js` (read only) and `HA.hingeBuild(D, labels)` on test/emir-export.zip
with labels/emir-hand-labels.json and compares every value by path (numbers numerically, object key order ignored,
array order not): **0 unexplained differences** over 19 eras, 4,990 event stamps (`t, lt, h, wd, d, city` of every like,
skip, rose, block, message and comment), 36 matches (msgs, voice notes, openers, lang), 411 comments (all label fields,
chat links, conf, tags, rep), 15 repeat groups, 125 request days, consent, history, signup, registration, name.
The result is the same with any process timezone (`TZ=America/Los_Angeles node test/compare-build.js`).

Explained differences (applied before comparing, printed by the script):
- media paths are export-root-relative: `../raw/user_media/x.jpg` → `user_media/x.jpg` (same for `.mp4`, prompt and voice `.aac`).
- `built` = local time of the newest event in the export (`D.exportedAt`), not the build time.
- new keys `labelSource` ('hand' | 'auto') and `periods` (equal to the old index.html `PERIODS` constant with Emir's labels).
- `consent` and `requestDays` hold the same counts, but their keys come in time order (build.py: CSV file order). The old UI
  sorts/looks them up by key, so nothing visible changes.

Porting details that matter for exactness:
- local time: `timezone_id` value at that instant from the user.csv history, else the first recorded timezone (build.py
  used a fixed Europe/Istanbul fallback, which equals Emir's first timezone). Not D's Ev fields: they are recomputed here.
- `jlist` is build.py's (`'["A","B"]'` → `A,B`), not the loader's (`A, B`).
- `gap` uses Python's `round(x, 1)` semantics (exact binary value, ties to even).
- build.py's base opener (last *like* ≤ 10 min before the first message) is kept; with hand labels it is replaced exactly
  as build.py does (hand link → full opener; `chatsStartedAfterCommentlessLike` → `c:"", conf:"kesin"`; else `null`).
- a voice note / audio prompt whose .aac is not in the zip gets the placeholder path `chat_voice_note/missing.aac` /
  `profile_prompt_answers/missing.aac` (D.fileURL returns null for it), so the old UI still shows an audio bubble.

## Labels file (tools/export_labels.py, `version: 2`)
Run `python3 -I tools/export_labels.py`. Added to the v1 fields (which nlp.js validation still uses):
- per item `ui: {lang, tags, conf, why}` — the first version's values: like_classes language names ("TR + EN mixed",
  "Turkish in Greek letters", "Emoji, sound or song title", …), original Turkish tag names, "kesin"/"olası", reason text.
- top level `repeats: [{name, ms:[…]}]` (like_classes order; members by like timestamp) and `periods`.
A v1 file still works (English tags, `chatConf` sure/likely → kesin/olası, repeat groups from `item.repeat`, no reasons).
Comments not matched by `ms` get automatic labels; `labelSource` is 'hand' as soon as one item matches.

## Automatic mode (no labels, other people's exports, --demo)
- `s`, `g`, `k` from HA.nlp (same code letters; target is only P/T, never U).
- `lang`: nlp language mapped to the old names: Turkish/ASCII Turkish → "Turkish", Mixed → "TR + EN mixed",
  Greek-script Turkish → "Turkish in Greek letters", No words → "Emoji, sound or song title", other languages by name
  ("French", "Spanish", "Greek", …), short unclear comments → "Unclear".
- `tags`: "İstanbul / yerel gönderme" (an Istanbul place word among the topic hits — the one honest equivalent of a hand
  tag) plus surface tags "Kahkaha (haha, 😂)", "Emoji", "Soru işareti (?)", "Ünlem (!)", "Türkçe karaktersiz yazım".
- `repeats`: nlp near-duplicate clusters; the group name is the first comment's text cut to 48 characters (so it is
  comment text: the privacy mask must treat `repeats[].name` like `likeText`).
- chat links: the latest like **or rose** ≤ 10 min before a chat's first message. With a comment → comment `chat`,
  `conf: "olası"` and a full opener (`why` says it is an automatic time match); without → opener `{c:"", conf:"olası"}`.
- match `lang`: dominant language of the chat's own messages (nlp), "Unclear" for voice-only chats.
- `periods`: comment dates (all likes if there are no comments) split at gaps > 45 days, at most 6; if that leaves fewer
  than 3 periods, a cluster spanning ≥ 4 months is halved at the month boundary that balances its comment count.
  Labels like "May–Haz'25", "Ara'24–Oca'25", "Mar'26".

On Emir's export, auto vs hand: style 55% agreement, topic 67%, target 82%, language 90%; 4 auto repeat groups (12
comments) vs 15 hand groups (41); 5 comments linked by time vs 24 by hand (3 in common); match languages identical.

## Tests
- `node test/compare-build.js [zip] [labels] [data.js] [--all]` — exits 1 on any unexplained difference.
- `node test/build-thin.js` — minimal file maps via HA.load.fromFiles (empty tables, no user rows, chat only, voice note
  without file, media only, like-back), no D, labels matching nothing, a v1 labels file.
- `node test/run-node.js <zip|--demo> --labels <json> --eval 'HA.hingeBuild(D, labels)…'` (run-node now loads
  js/hinge-build.js and exposes `labels`).

## Loader gaps (worked around, not blocking)
- D keeps no raw timestamp strings: `t` is rebuilt with `toISOString()`. Identical for Hinge's `…sss Z` format; an export
  with other precision would print differently (values still equal).
- D keeps no raw `file_url` / `audio_url` when the .aac file is missing from the zip (hence the placeholder path).

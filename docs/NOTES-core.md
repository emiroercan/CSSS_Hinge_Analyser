# Core notes

## Extras beyond the contract
- **D**: `me.workplace`, `me.location` (hinge_location), `me.platform`; `D.userFields`, `D.exportedAt` (newest timestamp),
  `D.firstMs`, `D.tzAt(ms)`, `D.fileText(path)`, `D.tables` (small raw tables: registration, email prefs, selfie *records*, …).
  Every msg has `action`. Voice msgs have `voiceFile` (path) when the .aac is present. Prompts have `audioPath`.
  Subs carry `prorated, usdProrated, cancelReason`. `price`/`usd` are `null` on rows without a price (renewal/cancel rows).
  Boosts carry `usedMs`. À-la-carte rows carry `product, price, currency, usd`.
- Paths in D are relative to the export root (a nested `export_xxx/` prefix is stripped). `D.fileURL` refuses `selfie_verification*`.
- `selfie_verification_image` is only counted. Its bytes are never kept.
- **HA.time**: `local(ms,tz)`, `tzAt(ms)`, `toMs(x)`, `fmtDate(ms,{time:true})`, `fmtMonth('2026-07')`, `WEEKDAYS`, `MONTHS`.
- **HA.privacy**: `KEYS, LABELS, PRESETS, presetName(), setMany(obj), mask(str), esc, saved(), restore()`. `onChange` returns an unsubscribe function.
  `safeWords(docs)` returns `[{word,count,docs}]`. `safeWords(items, {docs})` filters your own word/phrase list: for n-grams, every word must be safe.
  Without `docs`, items need a `.docs` count.
- **HA.charts**: `donut`, `fmtNum`, `fmtPct`, `ticks`. Options: `bar.height`, `hist.height`, `line.height`, `line.xFmt`, `scatter.height`,
  `calendar.fmt`, `compare.youLabel`/`refLegend`/`fmt`, per-row `max`. Markers accept `{you:true, color}`. Presenter mode renders charts 1.45× taller.
- **HA.ui**: `card` also takes `headlineHtml`, `noteHtml`, `id`. Tiles take `valueHtml`/`subHtml`. Table columns take `html(v,row)` (trusted HTML, e.g. `HA.privacy.html`) and `num`.
  Also `media(el, D, {path, kind, privacyKey})` (lazy and privacy-aware), `el`, `present(on, startViewId)`, `presenting()`, `resetMemo(D)`.
  `ctx.D` and `ctx.view` are also set.
- **HA.app**: `D`, `rerender()`, `show(id)`, `loadZip`, `loadFiles`, `setLabels(json)`. `setLabels` sets `HA.labels` and `D.labels` and recomputes B/N.
- URL extras: `?theme=light`, `?privacy=open` (opens the panel).

## Behaviour
- Privacy always starts on Anonymous (or `?preset=`). The last state is saved to `ha.privacy` and offered as "Restore my last settings".
- The per-card skip toggles persist in `ha.skip`. Card id = `viewId:title`.
- Presenter: each `.card` in view order becomes a slide. Navigate with ←/→/space/PgUp/PgDn/Home/End or by clicking the left or right half. Esc or P exits.
  A privacy change rebuilds the deck and keeps the current slide.

## Known limits
- The zip64 code path is written to spec but has not been exercised by a real zip64 file. Stored and deflate both work.
- The legacy JSON format is best-effort and untested against a real legacy export.
- On Emir's export there are 646 text messages and 6 voice notes (652 messages). Python's csv module agrees. The "648" figure in the brief seems off.
- `test/shot.sh` drives Chrome over DevTools in real time (virtual time stalls on blob I/O). Env options: `SHOT_FULL=1`, `SHOT_EVAL='js'`, `SHOT_DUMP=1`, `SHOT_WAIT=ms`.

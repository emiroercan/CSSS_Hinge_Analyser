# Hinge Analyser

Analyse your own Hinge data export in the browser. Made for **"Calculating Love"**, BOUN Computational Social Science Society, 10 Dec 2026.

**Open:** https://emiroercan.github.io/CSSS_Hinge_Analyser/ — or download [`dist/Hinge_Analyser.html`](dist/Hinge_Analyser.html), a single offline file.

- Nothing is uploaded: the zip is read and analysed inside your browser tab.
- Get your data: Hinge app → Settings → Download My Data (arrives by email, not instant).
- Six tabs: your profile version by version (shown the way Hinge shows it), matches & chats, likes, like styles, stats (with the Swipeflow chart) and a deep dive.
- English and Turkish: the EN / TR button in the header switches everything, numbers and dates included (`?lang=tr` or `?lang=en` in the address picks one).
- Personal details start hidden; the lock button chooses what to show (name, photos, prompts, like comments, messages, matches, places, money).

## Site menu

The burger at the top left opens a list of the site's pages (Hinge Analyser, the game, …). Inside the analyser another page opens in an overlay on top of it, so a loaded export is never lost; "Hinge Analyser" closes the overlay. A page opened by its own address (e.g. `game.html`) links normally.

### Adding a page

1. Create the page as an `.html` file in the repo root (e.g. `rule37.html`).
2. Put `<script src="js/site-nav.js"></script>` just before its `</body>` (from a subfolder: `../js/site-nav.js`). That gives it the burger and the left spacing the burger needs.
3. Add one line to `PAGES` at the top of [`js/site-nav.js`](js/site-nav.js): `{id: "rule37", file: "rule37.html", en: "The 37% rule", tr: "%37 kuralı"},`

To make it a present-mode stop too, add `{page: "rule37"},` to `STOPS` in `js/present.js`.

## Presenting

- Open the site with `?present=1` (e.g. `https://emiroercan.github.io/CSSS_Hinge_Analyser/?present=1`), load the export, then step through the stops with the small pill at the bottom right (‹ › buttons) or **PageDown / PageUp** (what presentation clickers send). Arrow keys are left alone, so sliders and inputs keep working; PageDown / PageUp also work while you are in the game.
- Pages (the game) open in the site menu's overlay on top of the analyser, so the loaded export is never lost.
- Clicking the app's own tabs or picking a page from the menu keeps the pill in sync (a tab or page that is not a stop shows "– / n"). **✕** on the pill leaves present mode (and drops `?present=1` from the address).
- The stops live in one array, `STOPS` at the top of [`js/present.js`](js/present.js): `{page: "<id from PAGES>"}` or `{tab: "<tab>"}`, each with an optional `en` / `tr` label; reorder or delete lines there. Default: game → `#stats` (Swipeflow) → `#styles` → `#deep`.
- The menu and present mode are website-only: the offline file `dist/Hinge_Analyser.html` leaves them out.

Develop: plain scripts, no build step. `python3 -I tools/bundle.py` rebuilds the single-file version; see `docs/V3.md` (current design) and `docs/CONTRACT.md` (loader dataset; its UI sections describe the retired v2).

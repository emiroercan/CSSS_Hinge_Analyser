# Hinge Analyser

Analyse your own Hinge data export in the browser. Made for **"Calculating Love"**, BOUN Computational Social Science Society, 10 Dec 2026.

**Open:** https://emiroercan.github.io/CSSS_Hinge_Analyser/ — or download [`dist/Hinge_Analyser.html`](dist/Hinge_Analyser.html), a single offline file.

- Nothing is uploaded: the zip is read and analysed inside your browser tab.
- Get your data: Hinge app → Settings → Download My Data (arrives by email, not instant).
- Six tabs: your profile version by version (shown the way Hinge shows it), matches & chats, likes, like styles, stats (with the Swipeflow chart) and a deep dive.
- English and Turkish: the EN / TR button in the header switches everything, numbers and dates included (`?lang=tr` or `?lang=en` in the address picks one).
- Personal details start hidden; the lock button chooses what to show (name, photos, prompts, like comments, messages, matches, places, money).

## Presenting

- Open the site with `?present=1` (e.g. `https://emiroercan.github.io/CSSS_Hinge_Analyser/?present=1`), load the export, then step through the stops with the small pill at the bottom right (‹ › buttons) or **PageDown / PageUp** (what presentation clickers send). Arrow keys are left alone, so sliders and inputs keep working; PageDown / PageUp also work while you are in the game.
- The game ([`game.html`](game.html), "Biz şimdi neyiz?") opens in an overlay on top of the analyser, so the loaded export is never lost. It also works as its own page.
- Clicking the app's own tabs keeps the pill in sync. **✕** on the pill leaves present mode (and drops `?present=1` from the address).
- The stops live in one array, `STOPS` at the top of [`js/present.js`](js/present.js): reorder or delete lines there. Default: game → `#stats` (Swipeflow) → `#styles` → `#deep`.
- Present mode is website-only: the offline file `dist/Hinge_Analyser.html` leaves it out.

Develop: plain scripts, no build step. `python3 -I tools/bundle.py` rebuilds the single-file version; see `docs/V3.md` (current design) and `docs/CONTRACT.md` (loader dataset; its UI sections describe the retired v2).

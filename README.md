# Hinge Analyser

Analyse your own Hinge data export in the browser. Made for **"Calculating Love"**, BOUN Computational Social Science Society, 10 Dec 2026.

**Open:** https://emiroercan.github.io/CSSS_Hinge_Analyser/ — or download [`dist/Hinge_Analyser.html`](dist/Hinge_Analyser.html), a single offline file.

- Nothing is uploaded: the zip is read and analysed inside your browser tab.
- Get your data: Hinge app → Settings → Download My Data (arrives by email, not instant).
- Six tabs: your profile version by version (shown the way Hinge shows it), matches & chats, likes, like styles, stats (with the Swipeflow chart) and a deep dive.
- English and Turkish: the EN / TR button in the header switches everything, numbers and dates included (`?lang=tr` or `?lang=en` in the address picks one).
- Personal details start hidden; the lock button chooses what to show (name, photos, prompts, like comments, messages, matches, places, money).

## Site menu

The burger at the top left opens a list of the site's pages (Hinge Analyser, the game, the 37% rule, …). Inside the analyser another page opens in an overlay on top of it, so a loaded export is never lost; "Hinge Analyser" closes the overlay. A page opened by its own address (e.g. `game.html`) links normally.

### Adding a page

1. Create the page as an `.html` file in the repo root (e.g. `mypage.html`).
2. Put `<script src="js/site-nav.js"></script>` just before its `</body>` (from a subfolder: `../js/site-nav.js`). That gives it the burger and the left spacing the burger needs.
3. Add one line to `PAGES` at the top of [`js/site-nav.js`](js/site-nav.js): `{id: "mypage", file: "mypage.html", en: "My page", tr: "Sayfam"},`

To make it a present-mode stop too, add `{page: "mypage"},` to `STOPS` in `js/present.js`.

## Quiz

A Kahoot-style quiz for the room (no timers): `quiz.html`, also in the site menu as "Quiz".

- **Host:** open `quiz.html?host=1` (or "Host a quiz" on the join screen) on the projector laptop. The editor keeps the questions in that browser (add / edit / reorder / delete, import and export JSON, "Load the sample quiz"). "Open a room" shows a QR code and a 5-letter room code; then Start → Reveal → Leaderboard → Next … → Final ranking. The host can remove a player or end early. Reloading the page (or switching pages in the menu) resumes the room.
- **Players:** scan the QR code (or open `quiz.html?room=CODE`), pick a nickname, answer on the phone; an answer can be changed until the host reveals. After each reveal the phone shows right/wrong or how close, the points, the total and the rank ("3rd of 28").
- **Question types:** multiple choice (2–6 options; one correct, or several with "Several answers"), text (accepted answers), number (optional unit), percentage (slider). Up to 1000 points per question: choice and text 1000 or 0; several answers `round(1000 × max(0, right ticks − wrong ticks) / correct options)`; number and percentage 1000 at the answer, falling in a straight line to 0 at the lowest and highest scoring answers (`low` / `high`; when not set: the answer ∓ the tolerance, 25 points for a percentage and half the answer for a number unless the question sets its own). Ties share a rank.
- **Polls and anonymous questions:** any question can have no correct answer (a poll: no points, the host shows the distribution; for text, leave the accepted answers empty). "Anonymous" questions show only totals and distributions on the host screen; the server never sends who answered what for them.
- **Server:** the page needs [`server/quiz_server.py`](server/quiz_server.py) (Python standard library only) running somewhere with HTTPS. Its address is the one line in [`js/quiz-config.js`](js/quiz-config.js) (now `https://mutercimhane.net/quiz-api`); `?api=https://…` overrides it for one link, and the QR code passes it on. Install, proxy setup and updating: [`server/README.md`](server/README.md). The editor tells you when the server is too old for the questions you wrote.
- **Sample:** [`quiz/sample-quiz.json`](quiz/sample-quiz.json) (Turkish, for this talk; edit it).
- To make the quiz a present-mode stop, add `{page: "quiz"},` to `STOPS` in `js/present.js` (it is not one by default).

## Presenting

- Open the site with `?present=1` (e.g. `https://emiroercan.github.io/CSSS_Hinge_Analyser/?present=1`), load the export, then step through the stops with the small pill at the bottom right (‹ › buttons) or **PageDown / PageUp** (what presentation clickers send). Arrow keys are left alone, so sliders and inputs keep working; PageDown / PageUp also work while you are in the game.
- Pages (the game) open in the site menu's overlay on top of the analyser, so the loaded export is never lost.
- Clicking the app's own tabs or picking a page from the menu keeps the pill in sync (a tab or page that is not a stop shows "– / n"). **✕** on the pill leaves present mode (and drops `?present=1` from the address).
- The stops live in one array, `STOPS` at the top of [`js/present.js`](js/present.js): `{page: "<id from PAGES>"}` or `{tab: "<tab>"}`, each with an optional `en` / `tr` label; reorder or delete lines there. Default: game → the 37% rule (`secretary.html`) → `#stats` (Swipeflow) → `#styles` → `#deep`.
- The menu, present mode and the quiz are website-only: the offline file `dist/Hinge_Analyser.html` leaves them out.

Develop: plain scripts, no build step. `python3 -I tools/bundle.py` rebuilds the single-file version; see `docs/V3.md` (current design) and `docs/CONTRACT.md` (loader dataset; its UI sections describe the retired v2).

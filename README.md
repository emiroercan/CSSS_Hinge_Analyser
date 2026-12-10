# Hinge Analyser

Analyse your own Hinge data export in the browser. Made for **"Calculating Love"**, BOUN Computational Social Science Society, 10 Dec 2026.

**Open:** https://emiroercan.github.io/CSSS_Hinge_Analyser/ — or download [`dist/Hinge_Analyser.html`](dist/Hinge_Analyser.html), a single offline file.

- Nothing is uploaded: the zip is read and analysed inside your browser tab.
  While live reactions are switched on (below), each open page of the site regularly asks the event server (mutercimhane.net) for new emoji reactions; that request carries only a counter, with no data from your export and no id. Only tapping an emoji sends something: that emoji plus a random id. `window.LIVE_REACTIONS = false;` in [`js/quiz-config.js`](js/quiz-config.js) stops all of it. The offline file never contacts anything.
- Get your data: Hinge app → Settings → Download My Data (arrives by email, not instant).
- Six tabs: your profile version by version (shown the way Hinge shows it), matches & chats, likes, like styles, stats (with the Swipeflow chart) and a deep dive.
- English and Turkish: the EN / TR button in the header switches everything, numbers and dates included (`?lang=tr` or `?lang=en` in the address picks one).
- Personal details start hidden; the lock button chooses what to show (name, photos, prompts, like comments, messages, matches, places, money).

## Site menu

A list of the site's pages (Hinge Analyser, Game Theory, the 37% rule, Quiz) on every page. On screens 1100 px wide or more it is a sidebar at the left, open when a page loads; the page sits beside it, nothing is covered. The burger at its top collapses / expands it, and the browser remembers that choice. On narrower screens (phones) the burger opens it as a drawer over the page; a tap outside it, Esc or picking a page closes it. Inside the analyser another page opens in an overlay to the right of the sidebar, so a loaded export is never lost; "Hinge Analyser" closes the overlay. A page opened by its own address (e.g. `game.html`) links normally.

### Adding a page

1. Create the page as an `.html` file in the repo root (e.g. `mypage.html`).
2. Put `<script src="js/site-nav.js"></script>` just before its `</body>` (from a subfolder: `../js/site-nav.js`). That gives it the menu and the left spacing the sidebar or the burger needs.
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

## Live reactions

During the talk the audience can throw emojis at the screen.

- **Send (phones / touch screens):** a round emoji button at the bottom right of every page. Tap it and it grows upward into seven emojis: 🌹 💃 🫪 🦍 😂 ❤️ 💀. Tap one and it flies onto every open screen of the site; then the button shows a 10-second countdown. **One emoji per phone every 10 seconds** (the server enforces it too, and accepts nothing but these seven). If the server cannot be reached, the phone says so once and hides the button.
- **See (every page, desktop and phone):** the analyser, the game and the quiz float the emojis up from the bottom of the screen, above everything (also over a page shown in the overlay), without blocking any click.
- **Mute in one browser:** the face toggle on the present pill, the small face toggle at the bottom left (desktop), the toggle at the top of the opened emoji button (phones), or the **M** key; remembered until the tab is closed. `?live=0` in the address mutes one page view.
- **Switch the whole feature off** (after the event): `window.LIVE_REACTIONS = false;` in [`js/quiz-config.js`](js/quiz-config.js). No button, no floats, no requests, on any page.
- **Edit the emojis:** the list `EMOJI` at the top of [`js/live-react.js`](js/live-react.js) and `REACT_EMOJI` in [`server/quiz_server.py`](server/quiz_server.py) must stay the same, and each needs its picture in `assets/emoji/`.
- **Server:** the same `quiz_server.py` (version 1.2 or newer); updating it is the same re-run of `install.sh` ([`server/README.md`](server/README.md)).
- **Pictures:** the emojis are drawn from SVG files, so every screen shows them the same way, whatever its emoji font (🫪 is new in Emoji 17.0). They are [Twemoji](https://github.com/jdecked/twemoji) 17.0.3 graphics by Twitter, Inc and other contributors, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), unchanged; see [`assets/emoji/NOTICE.md`](assets/emoji/NOTICE.md).

## Presenting

- Open the site with `?present=1` (e.g. `https://emiroercan.github.io/CSSS_Hinge_Analyser/?present=1`), load the export, then step through the stops with the small pill at the bottom right (‹ › buttons) or **PageDown / PageUp** (what presentation clickers send). Arrow keys are left alone, so sliders and inputs keep working; PageDown / PageUp also work while you are in the game.
- Pages (the game) open in the site menu's overlay on top of the analyser, so the loaded export is never lost.
- Clicking the app's own tabs or picking a page from the menu keeps the pill in sync (a tab or page that is not a stop shows "– / n"). **✕** on the pill leaves present mode (and drops `?present=1` from the address).
- The stops live in one array, `STOPS` at the top of [`js/present.js`](js/present.js): `{page: "<id from PAGES>"}` or `{tab: "<tab>"}`, each with an optional `en` / `tr` label; reorder or delete lines there. Default: Game Theory (`game.html`) → the 37% rule (`secretary.html`) → `#stats` (Swipeflow) → `#styles` → `#deep`.
- The menu, present mode, the quiz and live reactions are website-only: the offline file `dist/Hinge_Analyser.html` leaves them out (and `tools/bundle.py` keeps its stricter Content-Security-Policy, which allows no connections).

Develop: plain scripts, no build step. `python3 -I tools/bundle.py` rebuilds the single-file version; see `docs/V3.md` (current design) and `docs/CONTRACT.md` (loader dataset; its UI sections describe the retired v2).

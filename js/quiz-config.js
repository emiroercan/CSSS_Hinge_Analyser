// Address of the quiz server (server/quiz_server.py), as the browser reaches it: the page calls <this>/api/...
// Change this one line when the server address changes. A link can override it with ?api=https://… .
// When quiz_server.py serves the site itself (--static), it answers this file with "" (= the page's own address).
window.QUIZ_API = "https://mutercimhane.net/quiz-api";
// Live reactions (js/live-react.js): the emoji button on phones and the floating emojis on the presenter's screen.
// Set to false after the event: no button, no network calls anywhere.
window.LIVE_REACTIONS = true;

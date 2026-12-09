// Present mode: a small pill to step through the game page and a few analyser tabs during a talk.
// Off unless the address has ?present=1. Not in the single-file bundle (tools/bundle.py drops the <!-- nobundle --> block).
// The loaded export lives only in this page's memory, so the game is shown in an iframe overlay on top of the
// analyser (never a page change); tab stops use the app's own HA.app.show().
//   Keys: PageDown / PageUp (what presentation clickers send). Arrow keys are never touched.
//   Exit: the ✕ on the pill (drops ?present=1 from the address).
(function () {
const HA = window.HA = window.HA || {};

/* ---------- the stops, in order: edit this array to reorder or remove ---------- */
// {game: "<page>"} shows that page in the overlay; {tab: "<id>"} is an analyser tab (profiles|chats|likes|styles|stats|deep).
const STOPS = [
  {game: "game.html", en: "Game: what are we?", tr: "Oyun: Biz şimdi neyiz?"},
  {tab: "stats",      en: "Stats · Swipeflow",  tr: "İstatistik · Swipeflow"},
  {tab: "styles",     en: "Like styles",        tr: "Like tarzları"},
  {tab: "deep",       en: "Deep dive",          tr: "Derin analiz"},
];

const L = (en, tr) => (HA.L ? HA.L(en, tr) : en);
const params = new URLSearchParams(location.search);
let on = false, cur = -1, pill = null, frame = null, style = null, obs = null;

const CSS = `
#pres-frame{position:fixed;inset:0;width:100%;height:100%;border:0;z-index:90;background:#fff}
#pres-pill{position:fixed;z-index:100;right:max(14px,env(safe-area-inset-right));bottom:calc(14px + var(--tabbar,0px) + env(safe-area-inset-bottom));
  display:flex;align-items:center;gap:2px;padding:3px;border-radius:999px;background:rgba(20,20,19,.82);color:#f0efec;
  font:500 13px/1 Inter,system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);opacity:.55;transition:opacity .15s;
  -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
#pres-pill:hover,#pres-pill:focus-within{opacity:1}
#pres-pill button{border:0;background:none;color:inherit;font:inherit;width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:15px}
#pres-pill button:hover{background:rgba(255,255,255,.15)}
#pres-pill button:disabled{opacity:.3;cursor:default;background:none}
#pres-pill .lbl{padding:0 8px;white-space:nowrap;font-variant-numeric:tabular-nums}
#pres-pill .x{margin-left:2px;border-left:1px solid rgba(255,255,255,.2);border-radius:0 50% 50% 0}`;

/* ---------- which stop is showing ---------- */
// cur: the stop on screen, or -1 when the presenter clicked a tab that is not a stop; last: the last stop shown.
let last = -1;
const activeTab = () => { const b = document.querySelector("#tabs button.on"); return b && b.dataset.v; };
function sync(){
  if (!on || (frame && !frame.hidden)) return;     // the game covers the tabs; nothing else can change the stop
  const t = activeTab(), i = STOPS.findIndex(s => s.tab === t);
  cur = i; if (i >= 0) last = i;
  draw();
}

function draw(){
  if (!pill) return;
  const s = STOPS[cur], n = STOPS.length;
  pill.querySelector(".lbl").textContent = (s ? (cur + 1) : "–") + " / " + n + (s ? " · " + L(s.en, s.tr) : "");
  pill.querySelector(".prev").disabled = cur >= 0 ? cur === 0 : last < 0;
  pill.querySelector(".next").disabled = (cur >= 0 ? cur : last) >= n - 1;
  pill.querySelector(".prev").title = L("Previous (PageUp)", "Önceki (PageUp)");
  pill.querySelector(".next").title = L("Next (PageDown)", "Sonraki (PageDown)");
  pill.querySelector(".x").title = L("Exit present mode", "Sunum modundan çık");
}

function go(i){
  if (!on || i < 0 || i >= STOPS.length) return;
  const s = STOPS[i];
  cur = last = i;
  if (s.game){
    if (!frame) makeFrame(s.game);
    else if (frame.getAttribute("src") !== s.game) frame.src = s.game;
    frame.hidden = false;
  } else {
    hideFrame();
    if (HA.app && HA.app.show) HA.app.show(s.tab);
    else location.hash = "#" + s.tab;
  }
  draw();
}
const next = () => go(cur >= 0 ? cur + 1 : last + 1);
const prev = () => go(cur >= 0 ? cur - 1 : last);

function hideFrame(){
  if (!frame || frame.hidden) return;
  frame.hidden = true;
  if (document.activeElement === frame) frame.blur();
  window.focus();
}
function makeFrame(src){
  frame = document.createElement("iframe");
  frame.id = "pres-frame"; frame.title = "Game"; frame.hidden = true;
  frame.addEventListener("load", () => {
    // same origin: listen for the clicker keys inside the game too
    try { frame.contentWindow.document.addEventListener("keydown", onKey); } catch (e) {}
  });
  frame.src = src;
  document.body.appendChild(frame);
}

/* ---------- keys: only PageDown / PageUp, from the page or from inside the game ---------- */
function onKey(e){
  if (!on || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key !== "PageDown" && e.key !== "PageUp") return;
  const t = e.target;
  if (t && (t.isContentEditable || t.tagName === "TEXTAREA")) return;   // let them scroll the text
  e.preventDefault();
  if (e.key === "PageDown") next(); else prev();
}

/* ---------- enter / exit ---------- */
function start(){
  if (on) return;
  on = true;
  style = document.createElement("style"); style.textContent = CSS; document.head.appendChild(style);
  pill = document.createElement("div");
  pill.id = "pres-pill"; pill.setAttribute("role", "toolbar"); pill.setAttribute("aria-label", "Presenter");
  pill.innerHTML = `<button class="prev" aria-label="Previous">‹</button><span class="lbl"></span><button class="next" aria-label="Next">›</button><button class="x" aria-label="Exit">✕</button>`;
  pill.querySelector(".prev").onclick = prev;
  pill.querySelector(".next").onclick = next;
  pill.querySelector(".x").onclick = stop;
  document.body.appendChild(pill);
  makeFrame(STOPS.find(s => s.game) ? STOPS.find(s => s.game).game : "game.html");
  document.addEventListener("keydown", onKey);
  // stay in sync when the presenter clicks the app's own tabs (or a link routes to one)
  const tabs = document.getElementById("tabs");
  if (tabs && window.MutationObserver){ obs = new MutationObserver(sync); obs.observe(tabs, {subtree: true, attributes: true, attributeFilter: ["class"]}); }
  sync();
}
function stop(){
  if (!on) return;
  on = false;
  document.removeEventListener("keydown", onKey);
  if (obs) obs.disconnect();
  [pill, frame, style].forEach(n => n && n.remove());
  pill = frame = style = obs = null; cur = last = -1;
  window.focus();
  const q = new URLSearchParams(location.search); q.delete("present");
  history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
}

HA.present = {STOPS, start, stop, go, next, prev, get index(){ return cur; }, get on(){ return on; }};
if (HA.onLang) HA.onLang(draw);
if (params.get("present") === "1") start();
})();

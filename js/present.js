// Present mode: a small pill to step through site pages (e.g. the game) and a few analyser tabs during a talk.
// Off unless the address has ?present=1. Not in the single-file bundle (tools/bundle.py drops the <!-- nobundle --> block).
// Pages are shown with the site menu's overlay (js/site-nav.js, HA.site), so the export loaded in this page's memory is
// never lost; tab stops use the app's own HA.app.show().
//   Keys: PageDown / PageUp (what presentation clickers send). Arrow keys are never touched.
//   Exit: the ✕ on the pill (drops ?present=1 from the address).
(function () {
const HA = window.HA = window.HA || {};
const S = HA.site;

/* ---------- the stops, in order: edit this array to reorder or remove ---------- */
// {page: "<id>"} shows that page from PAGES in js/site-nav.js (label: the menu's, unless en/tr are given here);
// {tab: "<id>"} is an analyser tab (profiles|chats|likes|styles|stats|deep).
const STOPS = [
  {page: "game",    en: "Game: what are we?", tr: "Oyun: Biz şimdi neyiz?"},
  {page: "secretary", en: "The 37% rule",     tr: "%37 kuralı"},
  {tab: "stats",   en: "Stats · Swipeflow", tr: "İstatistik · Swipeflow"},
  {tab: "styles",  en: "Like styles",       tr: "Like tarzları"},
  {tab: "deep",    en: "Deep dive",         tr: "Derin analiz"},
];

const L = (en, tr) => (HA.L ? HA.L(en, tr) : en);
const params = new URLSearchParams(location.search);
const label = s => { const p = s.page && S && S.page(s.page); return s.en ? L(s.en, s.tr) : p ? L(p.en, p.tr) : s.page || s.tab; };
let on = false, cur = -1, last = -1, pill = null, style = null, obs = null;

const CSS = `
#pres-pill{position:fixed;z-index:100;right:max(14px,env(safe-area-inset-right));bottom:calc(14px + var(--tabbar,0px) + env(safe-area-inset-bottom));
  display:flex;align-items:center;gap:2px;padding:3px;border-radius:999px;background:rgba(20,20,19,.82);color:#f0efec;
  font:500 13px/1 Inter,system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);opacity:.55;transition:opacity .15s;
  -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
html.site-overlay #pres-pill{bottom:calc(14px + env(safe-area-inset-bottom))}
#pres-pill:hover,#pres-pill:focus-within{opacity:1}
#pres-pill button{border:0;background:none;color:inherit;font:inherit;width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:15px}
#pres-pill button:hover{background:rgba(255,255,255,.15)}
#pres-pill button:disabled{opacity:.3;cursor:default;background:none}
#pres-pill .lbl{padding:0 8px;white-space:nowrap;font-variant-numeric:tabular-nums}
#pres-pill .x{margin-left:2px;border-left:1px solid rgba(255,255,255,.2);border-radius:0 50% 50% 0}`;

/* ---------- which stop is showing ---------- */
// cur: the stop on screen, or -1 for a tab or page that is not a stop; last: the last stop shown (Next goes on from it).
const activeTab = () => { const b = document.querySelector("#tabs button.on"); return b && b.dataset.v; };
function sync(){
  if (!on) return;
  const pg = S.current(), i = pg !== S.HOST ? STOPS.findIndex(s => s.page === pg) : STOPS.findIndex(s => s.tab === activeTab());
  cur = i; if (i >= 0) last = i;
  draw();
}

function draw(){
  if (!pill) return;
  const s = STOPS[cur], n = STOPS.length;
  pill.querySelector(".lbl").textContent = (s ? (cur + 1) : "–") + " / " + n + (s ? " · " + label(s) : "");
  pill.querySelector(".prev").disabled = cur >= 0 ? cur === 0 : last < 0;
  pill.querySelector(".next").disabled = (cur >= 0 ? cur : last) >= n - 1;
  pill.querySelector(".prev").title = L("Previous (PageUp)", "Önceki (PageUp)");
  pill.querySelector(".next").title = L("Next (PageDown)", "Sonraki (PageDown)");
  pill.querySelector(".x").title = L("Exit present mode", "Sunum modundan çık");
}

function go(i){
  if (!on || i < 0 || i >= STOPS.length) return;
  const s = STOPS[i];
  if (s.page) S.open(s.page);
  else { S.open(S.HOST); if (HA.app && HA.app.show) HA.app.show(s.tab); else location.hash = "#" + s.tab; }
  cur = last = i;
  draw();
}
const next = () => go(cur >= 0 ? cur + 1 : last + 1);
const prev = () => go(cur >= 0 ? cur - 1 : last);

/* ---------- keys: only PageDown / PageUp, from the page or from inside an overlay page (HA.site forwards those) ---------- */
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
  if (on || !S || !S.isHost) return;
  on = true;
  style = document.createElement("style"); style.textContent = CSS; document.head.appendChild(style);
  pill = document.createElement("div");
  pill.id = "pres-pill"; pill.setAttribute("role", "toolbar"); pill.setAttribute("aria-label", "Presenter");
  pill.innerHTML = `<button class="prev" aria-label="Previous">‹</button><span class="lbl"></span><button class="next" aria-label="Next">›</button><button class="x" aria-label="Exit">✕</button>`;
  pill.querySelector(".prev").onclick = prev;
  pill.querySelector(".next").onclick = next;
  pill.querySelector(".x").onclick = stop;
  document.body.appendChild(pill);
  const first = STOPS.find(s => s.page); if (first) S.preload(first.page);   // so the first page stop shows at once
  S.onKey(onKey);
  document.dispatchEvent(new Event("ha-present"));   // js/live-react.js puts its mute toggle on the pill
  // stay in sync when the presenter clicks the app's own tabs or picks a page from the menu
  const tabs = document.getElementById("tabs");
  if (tabs && window.MutationObserver){ obs = new MutationObserver(sync); obs.observe(tabs, {subtree: true, attributes: true, attributeFilter: ["class"]}); }
  sync();
}
function stop(){
  if (!on) return;
  on = false;
  S.offKey(onKey);
  if (obs) obs.disconnect();
  [pill, style].forEach(n => n && n.remove());
  pill = style = obs = null; cur = last = -1;
  document.dispatchEvent(new Event("ha-present"));
  S.open(S.HOST);   // back to the analyser, as before
  window.focus();
  const q = new URLSearchParams(location.search); q.delete("present");
  history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
}

HA.present = {STOPS, start, stop, go, next, prev, get index(){ return cur; }, get on(){ return on; }};
if (S){ S.onChange(sync); if (HA.onLang) HA.onLang(draw); }
if (params.get("present") === "1") start();
})();

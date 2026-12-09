// Site menu: a burger at the top left that opens a drawer listing the site's pages, plus the page overlay.
// The loaded export lives only in the analyser's memory, so inside index.html every other page is shown in ONE
// full-viewport iframe overlay on top of the analyser (no navigation); "Hinge Analyser" closes the overlay.
// On a page opened by itself the menu links navigate normally. Present mode (js/present.js) uses the same overlay.
// Not in the single-file bundle (it sits in index.html's <!-- nobundle --> block).
//
// It also loads js/live-react.js (live emoji reactions) on top-level pages.
//
// Adding a page: make the .html file, put <script src="js/site-nav.js"></script> before its </body>
// (adjust the path if the page is in a subfolder), and add one line to PAGES below.
(function () {
const HA = window.HA = window.HA || {};

/* ---------- the site's pages, in menu order: one line per page ---------- */
// file is relative to the site root (the folder that holds index.html).
const PAGES = [
  {id: "analyser", file: "index.html", en: "Hinge Analyser",      tr: "Hinge Analyser"},
  {id: "game",     file: "game.html",  en: "What are we? (game)", tr: "Biz şimdi neyiz? (oyun)"},
  {id: "secretary", file: "secretary.html", en: "The 37% rule", tr: "%37 kuralı"},
  {id: "quiz",     file: "quiz.html",  en: "Quiz",                tr: "Quiz"},
];
const HOST = "analyser";   // the page that keeps the export in memory and shows the others in the overlay

/* ---------- where are we ---------- */
const me = document.currentScript;
const ROOT = new URL("../", me ? me.src : location.href);           // this file is <root>/js/site-nav.js
const url = p => new URL(p.file, ROOT).href;
const rel = (() => { let r = decodeURIComponent(location.pathname).slice(decodeURIComponent(ROOT.pathname).length); return r || "index.html"; })();
const here = PAGES.find(p => p.file === rel) || null;
const isHost = !!(here && here.id === HOST && document.getElementById("tabs"));
let embedded = false;
try { embedded = !!(window.frameElement && window.frameElement.id === "site-frame"); } catch (e) {}

/* ---------- language ---------- */
function lang(){
  if (HA.lang) return HA.lang;
  let l = null;
  try { l = new URLSearchParams(location.search).get("lang"); } catch (e) {}
  if (l !== "en" && l !== "tr") { try { l = localStorage.getItem("ha-lang"); } catch (e) {} }
  if (l !== "en" && l !== "tr") l = /^tr/i.test(document.documentElement.lang || "") ? "tr" : "en";
  return l;
}
const T = (en, tr) => (lang() === "tr" ? tr : en);
const label = p => T(p.en, p.tr);

/* ---------- styles: the analyser's CSS variables, with fallbacks for other pages ---------- */
const CSS = `
html.sitenav-page body{padding-left:56px}
@media (max-width:720px){html.sitenav-page body{padding-left:0;padding-top:52px}}
#site-burger{flex:none;width:36px;height:36px;margin:0 -8px 0 -6px;display:grid;place-items:center;border:1px solid transparent;border-radius:10px;
  background:none;color:var(--ink,#0b0b0b);cursor:pointer;padding:0}
#site-burger:hover{background:var(--surface-2,rgba(127,127,127,.12))}
/* analyser header: the burger takes the room of the date range, which moves under the name (desktop; phones hide it) */
@media (min-width:721px){#site-burger~.brand{line-height:1.1}#site-burger~.brand small{display:block;margin:3px 0 0}#site-burger~.brand small:empty{display:none}}
#site-burger svg{width:20px;height:20px;stroke:currentColor;stroke-width:2;stroke-linecap:round;fill:none}
#site-burger.float,html.site-overlay #site-burger{position:fixed;z-index:95;top:calc(10px + env(safe-area-inset-top));left:max(10px,env(safe-area-inset-left));margin:0;
  background:var(--surface,var(--card,#fcfcfb));border-color:var(--line,#e2e1dc);box-shadow:0 2px 8px rgba(0,0,0,.08)}
#site-burger:focus-visible,#site-drawer a:focus-visible,#site-drawer .x:focus-visible{outline:2px solid var(--ink,#0b0b0b);outline-offset:2px}
#site-frame{position:fixed;inset:0;width:100%;height:100%;border:0;z-index:90;background:var(--bg,#f4f3f0)}
#site-scrim{position:fixed;inset:0;z-index:110;background:rgba(0,0,0,.3);opacity:0;visibility:hidden;transition:opacity .18s,visibility 0s .18s}
#site-drawer{position:fixed;z-index:111;top:0;bottom:0;left:0;width:280px;max-width:85vw;overflow:auto;
  background:var(--surface,var(--card,#fcfcfb));color:var(--ink,#0b0b0b);border-right:1px solid var(--line,#e2e1dc);box-shadow:8px 0 30px rgba(0,0,0,.15);
  padding:calc(12px + env(safe-area-inset-top)) 12px 20px max(12px,env(safe-area-inset-left));font:15px/1.4 var(--sans,var(--body,Inter,system-ui,sans-serif));
  transform:translateX(-102%);visibility:hidden;transition:transform .2s ease,visibility 0s .2s}
html.site-menu #site-drawer{transform:none;visibility:visible;transition:transform .2s ease}
html.site-menu #site-scrim{opacity:1;visibility:visible;transition:opacity .18s}
#site-drawer .hd{display:flex;align-items:center;justify-content:space-between;padding:2px 4px 10px 8px;border-bottom:1px solid var(--line,#e2e1dc);margin-bottom:8px}
#site-drawer .hd b{font:600 18px var(--serif,var(--display,Georgia,serif))}
#site-drawer .x{border:0;background:none;color:var(--ink-3,#8a8984);font-size:18px;width:36px;height:36px;border-radius:8px;cursor:pointer}
#site-drawer ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
#site-drawer a{display:flex;align-items:center;min-height:44px;padding:8px 12px;border-radius:10px;color:var(--ink-2,var(--muted,#52514e));text-decoration:none;font-weight:500}
#site-drawer a:hover{background:var(--surface-2,rgba(127,127,127,.12));color:var(--ink,#0b0b0b)}
#site-drawer a[aria-current="page"]{background:var(--accent,var(--ink,#111));color:var(--surface,var(--card,#fff))}
@media (prefers-reduced-motion:reduce){#site-drawer,#site-scrim{transition:none}}`;

/* ---------- overlay (host page only) ---------- */
let frame = null, shown = HOST;
const subs = [], keyFns = [];
function open(id){
  const p = PAGES.find(x => x.id === id);
  if (!p) return;
  if (!isHost) { if (p !== here) location.href = url(p); return; }
  if (id === HOST){
    if (frame && !frame.hidden){ frame.hidden = true; if (document.activeElement === frame) frame.blur(); window.focus(); }
  } else {
    if (!frame) makeFrame();
    if (frame.dataset.page !== id){ frame.dataset.page = id; frame.src = url(p); }
    frame.hidden = false;
  }
  shown = id;
  document.documentElement.classList.toggle("site-overlay", id !== HOST);
  // the header is its own stacking context (sticky, z-index 20), so over the overlay the burger must live in <body>
  const top = document.querySelector("header.top .topin");
  if (burger && top){ if (id === HOST){ if (burger.parentNode !== top) top.insertBefore(burger, top.firstChild); } else if (burger.parentNode !== document.body) document.body.appendChild(burger); }
  drawList();
  subs.forEach(f => f(id));
}
function preload(id){   // load a page into the (hidden) overlay ahead of time
  const p = PAGES.find(x => x.id === id);
  if (!isHost || !p || id === HOST || (frame && !frame.hidden)) return;
  if (!frame) makeFrame();
  if (frame.dataset.page !== id){ frame.dataset.page = id; frame.src = url(p); }
}
function makeFrame(){
  frame = document.createElement("iframe");
  frame.id = "site-frame"; frame.hidden = true;
  frame.addEventListener("load", () => {
    frame.title = label(PAGES.find(x => x.id === frame.dataset.page) || {en: "Page", tr: "Sayfa"});
    try {   // same origin: Esc / outside clicks / present-mode keys from inside the page too
      const d = frame.contentWindow.document;
      d.addEventListener("keydown", onKey);
      d.addEventListener("pointerdown", () => menu(false));
    } catch (e) {}
  });
  document.body.appendChild(frame);
}
function onKey(e){
  if (e.key === "Escape" && document.documentElement.classList.contains("site-menu")){ menu(false); burger && burger.focus(); return; }
  keyFns.forEach(f => f(e));
}

/* ---------- burger + drawer ---------- */
let burger = null, drawer = null;
function menu(on){
  if (!drawer) return;
  if (on == null) on = !document.documentElement.classList.contains("site-menu");
  document.documentElement.classList.toggle("site-menu", on);
  burger.setAttribute("aria-expanded", on ? "true" : "false");
  if (on){ const a = drawer.querySelector('a[aria-current="page"]') || drawer.querySelector("a"); if (a) setTimeout(() => a.focus(), 0); }
}
function drawList(){
  if (!drawer) return;
  const cur = isHost ? shown : here && here.id;
  drawer.querySelector(".hd b").textContent = "Calculating Love";
  drawer.querySelector(".x").setAttribute("aria-label", T("Close menu", "Menüyü kapat"));
  drawer.setAttribute("aria-label", T("Pages", "Sayfalar"));
  burger.setAttribute("aria-label", T("Pages", "Sayfalar"));
  burger.title = T("Pages", "Sayfalar");
  drawer.querySelector("ul").innerHTML = PAGES.map(p =>
    `<li><a href="${url(p)}" data-page="${p.id}"${p.id === cur ? ' aria-current="page"' : ""}></a></li>`).join("");
  drawer.querySelectorAll("a").forEach(a => { a.textContent = label(PAGES.find(p => p.id === a.dataset.page)); });
}
function build(){
  const st = document.createElement("style"); st.id = "site-nav-css"; st.textContent = CSS; document.head.appendChild(st);
  if (!isHost) document.documentElement.classList.add("sitenav-page");
  if (embedded) return;   // the analyser's own burger floats above the overlay: exactly one on screen
  burger = document.createElement("button");
  burger.id = "site-burger"; burger.type = "button";
  burger.setAttribute("aria-controls", "site-drawer"); burger.setAttribute("aria-expanded", "false");
  burger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  const top = isHost && document.querySelector("header.top .topin");
  if (top) top.insertBefore(burger, top.firstChild);
  else { burger.classList.add("float"); document.body.appendChild(burger); }
  const scrim = document.createElement("div"); scrim.id = "site-scrim";
  drawer = document.createElement("nav"); drawer.id = "site-drawer";
  drawer.innerHTML = '<div class="hd"><b></b><button type="button" class="x">✕</button></div><ul></ul>';
  document.body.append(scrim, drawer);
  burger.onclick = e => { e.stopPropagation(); menu(); };
  scrim.onclick = () => menu(false);
  drawer.querySelector(".x").onclick = () => { menu(false); burger.focus(); };
  drawer.addEventListener("click", e => {
    const a = e.target.closest("a[data-page]"); if (!a) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;   // let "open in new tab" work
    e.preventDefault(); menu(false); open(a.dataset.page);
  });
  document.addEventListener("keydown", onKey);
  drawList();
  if (HA.onLang) HA.onLang(drawList);
}

// standalone pages follow the theme chosen in the analyser (same key it saves)
if (!isHost){ try { const t = localStorage.getItem("hinge-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {} }

HA.site = {
  PAGES, HOST, isHost, embedded, open, preload, menu,
  current: () => (isHost ? shown : here && here.id),
  page: id => PAGES.find(p => p.id === id),
  onChange: f => subs.push(f),
  onKey: f => keyFns.push(f),
  offKey: f => { const i = keyFns.indexOf(f); if (i >= 0) keyFns.splice(i, 1); },
};
build();
// live reactions (emoji button on phones, floating emojis): top-level pages only; it reads js/quiz-config.js itself
if (!embedded){ const s = document.createElement("script"); s.src = new URL("js/live-react.js", ROOT).href; document.head.appendChild(s); }
})();

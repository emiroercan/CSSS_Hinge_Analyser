// Site menu: the list of the site's pages, plus the page overlay.
// Wide screens (WIDE and up): a sidebar docked at the left, part of the page (the page moves right to make room;
// nothing is covered or dimmed), open when a page loads; the burger collapses / expands it and the choice is remembered
// for the next page load (localStorage "ha-nav-open"). Narrower screens (phones, small tablets): a drawer that starts
// closed and slides over the page without a dim layer; a tap outside it, Esc or picking a page closes it.
// The loaded export lives only in the analyser's memory, so inside index.html every other page is shown in ONE
// iframe overlay over the analyser (no navigation), to the right of the docked sidebar; "Hinge Analyser" closes the
// overlay. On a page opened by itself the menu links navigate normally. Present mode (js/present.js) uses the same overlay.
// Not in the single-file bundle (it sits in index.html's <!-- nobundle --> block).
//
// It also loads js/live-react.js (live emoji reactions) on top-level pages.
//
// The menu's markup (burger, sidebar, tap layer) is written in every page at the top of <body>, its CSS is css/site.css
// and js/early.js sets the html classes in <head>, so the first paint already has the sidebar in place and nothing moves
// when this script runs at the end of the page: it only wires the menu up (and the analyser's overlay).
// Adding a page: make the .html file; in <head> link css/site.css and js/early.js; copy the menu markup from another
// page to the top of <body> (with aria-current on its own link); put <script src="js/site-nav.js"></script> before
// </body>; add one line to PAGES below and to the menu markup of the other pages.
(function () {
const HA = window.HA = window.HA || {};

/* ---------- the site's pages, in menu order: one line per page ---------- */
// file is relative to the site root (the folder that holds index.html).
const PAGES = [
  {id: "analyser", file: "index.html", en: "Hinge Analyser",      tr: "Hinge Analyser"},
  {id: "game",     file: "game.html",  en: "Game Theory",         tr: "Game Theory"},
  {id: "secretary", file: "secretary.html", en: "The 37% rule", tr: "%37 kuralı"},
  {id: "quiz",     file: "quiz.html",  en: "Quiz",                tr: "Quiz"},
];
const HOST = "analyser";   // the page that keeps the export in memory and shows the others in the overlay
// From this width up the menu is a docked sidebar. Below it the analyser's header already wraps to two rows and the
// game / 37% pages switch to their narrower layouts, so a drawer is the better fit there. Keep WIDE in step with SIDE.
const WIDE = 1100, SIDE = 208;   // px: breakpoint, sidebar width
const KEY = "ha-nav-open";       // "0" = the person collapsed the sidebar (wide screens); anything else = open

/* ---------- where are we ---------- */
const me = document.currentScript;
const ROOT = new URL("../", me ? me.src : location.href);           // this file is <root>/js/site-nav.js
const url = p => new URL(p.file, ROOT).href;
const rel = (() => { let r = decodeURIComponent(location.pathname).slice(decodeURIComponent(ROOT.pathname).length); return r || "index.html"; })();
const here = PAGES.find(p => p.file === rel) || null;
const isHost = document.documentElement.hasAttribute("data-site-host") || !!(here && here.id === HOST && document.getElementById("tabs"));
let embedded = false;
try { embedded = !!(window.frameElement && window.frameElement.id === "site-frame"); } catch (e) {}
const html = document.documentElement;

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

/* ---------- styles: css/site.css (loaded in every page's <head>; js/early.js sets the html classes there too) ---------- */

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
  html.classList.toggle("site-overlay", id !== HOST);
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
    syncFrame();
    try {   // same origin: Esc / outside clicks / present-mode keys from inside the page too
      const d = frame.contentWindow.document;
      d.addEventListener("keydown", onKey);
      d.addEventListener("pointerdown", closeDrawer);
    } catch (e) {}
  });
  document.body.appendChild(frame);
}
// the page in the overlay needs no room for the floating burger while the sidebar is docked
function syncFrame(){
  if (!frame) return;
  try { frame.contentDocument.documentElement.classList.toggle("sitenav-flush", html.classList.contains("site-docked")); } catch (e) {}
}
function onKey(e){
  if (e.key === "Escape" && html.classList.contains("site-menu") && !wide()){ menu(false); burger && burger.focus(); return; }
  keyFns.forEach(f => f(e));
}

/* ---------- burger + sidebar / drawer ---------- */
let burger = null, drawer = null, catcher = null, mq = null, holdCatch = false;
const wide = () => html.classList.contains("site-wide");
const saved = () => { try { return localStorage.getItem(KEY) !== "0"; } catch (e) { return true; } };
function menu(on){
  if (!drawer) return;
  if (on == null) on = !html.classList.contains("site-menu");
  html.classList.toggle("site-menu", on);
  html.classList.toggle("site-docked", on && wide());
  burger.setAttribute("aria-expanded", on ? "true" : "false");
  if (on && !wide()) catcher.hidden = false; else if (!holdCatch) catcher.hidden = true;
  syncFrame();
  if (on && !wide()){ const a = drawer.querySelector('a[aria-current="page"]') || drawer.querySelector("a"); if (a) setTimeout(() => a.focus(), 0); }
}
function closeDrawer(){ if (!wide() && html.classList.contains("site-menu")) menu(false); }
function mode(){   // on load and whenever the screen crosses WIDE: docked as last chosen, or a closed drawer
  html.classList.toggle("site-wide", mq.matches);
  menu(mq.matches ? saved() : false);
}
function drawList(){
  if (!drawer) return;
  const cur = isHost ? shown : here && here.id;
  const hb = drawer.querySelector(".hd b"); if (hb.textContent !== "Calculating Love") hb.textContent = "Calculating Love";
  drawer.querySelector(".x").setAttribute("aria-label", T("Close menu", "Menüyü kapat"));
  drawer.setAttribute("aria-label", T("Pages", "Sayfalar"));
  burger.setAttribute("aria-label", T("Pages", "Sayfalar"));
  burger.title = T("Pages", "Sayfalar");
  const ul = drawer.querySelector("ul");
  if (ul.querySelectorAll("a[data-page]").length !== PAGES.length)
    ul.innerHTML = PAGES.map(p => `<li><a href="${url(p)}" data-page="${p.id}"></a></li>`).join("");
  ul.querySelectorAll("a[data-page]").forEach(a => {
    const p = PAGES.find(x => x.id === a.dataset.page);
    if (p.id === cur) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    if (a.textContent !== label(p)) a.textContent = label(p);   // (the markup holds both languages, CSS shows one; same text, nothing moves)
  });
}
function build(){
  if (!isHost) html.classList.add("sitenav-page"); else html.classList.add("sitenav-host");
  if (embedded){   // the analyser's own menu stays on screen beside / above the overlay: exactly one menu
    html.classList.add("sitenav-embedded");
    ["site-burger", "site-drawer", "site-catch"].forEach(id => { const e = document.getElementById(id); if (e) e.remove(); });   // (hidden by CSS until now)
    try { if (parent.document.documentElement.classList.contains("site-docked")) html.classList.add("sitenav-flush"); } catch (e) {}
    return;
  }
  burger = document.getElementById("site-burger");
  drawer = document.getElementById("site-drawer");
  catcher = document.getElementById("site-catch");
  if (!burger || !drawer){   // a page without the menu markup: make it (it then appears a moment after the page)
    burger = document.createElement("button");
    burger.id = "site-burger"; burger.type = "button";
    burger.setAttribute("aria-controls", "site-drawer"); burger.setAttribute("aria-expanded", "false");
    burger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    drawer = document.createElement("nav"); drawer.id = "site-drawer";
    drawer.innerHTML = '<div class="hd"><b></b><button type="button" class="x">✕</button></div><ul></ul>';
    document.body.prepend(burger, drawer);
  }
  if (!catcher){ catcher = document.createElement("div"); catcher.id = "site-catch"; catcher.hidden = true; document.body.append(catcher); }
  const release = () => { if (!html.classList.contains("site-menu")) catcher.hidden = true; };
  catcher.addEventListener("pointerdown", e => {
    e.preventDefault();
    holdCatch = true; menu(false); holdCatch = false;   // the drawer goes at once; the layer stays until this tap's click
    setTimeout(release, 800);
  });
  catcher.addEventListener("click", release); catcher.addEventListener("pointercancel", release);
  burger.onclick = e => {
    e.stopPropagation();
    menu();
    if (wide()){ try { localStorage.setItem(KEY, html.classList.contains("site-menu") ? "1" : "0"); } catch (e) {} }
  };
  drawer.querySelector(".x").onclick = () => { menu(false); burger.focus(); };
  drawer.addEventListener("click", e => {
    const a = e.target.closest("a[data-page]"); if (!a) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;   // let "open in new tab" work
    e.preventDefault(); closeDrawer(); open(a.dataset.page);
  });
  // drawer: a tap outside it that the layer above did not get (the present pill) closes it too
  document.addEventListener("pointerdown", e => {
    if (!e.target.closest || !e.target.closest("#site-drawer,#site-burger")) closeDrawer();
  });
  document.addEventListener("keydown", onKey);
  mq = window.matchMedia("(min-width:" + WIDE + "px)");
  if (mq.addEventListener) mq.addEventListener("change", mode); else if (mq.addListener) mq.addListener(mode);
  drawList();
  mode();
  if (HA.onLang) HA.onLang(() => { html.setAttribute("data-lang", lang()); drawList(); });
}

// standalone pages follow the theme chosen in the analyser (same key it saves)
if (!isHost){ try { const t = localStorage.getItem("hinge-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {} }

HA.site = {
  PAGES, HOST, isHost, embedded, open, preload, menu,
  current: () => (isHost ? shown : here && here.id),
  docked: () => html.classList.contains("site-docked"),
  page: id => PAGES.find(p => p.id === id),
  onChange: f => subs.push(f),
  onKey: f => keyFns.push(f),
  offKey: f => { const i = keyFns.indexOf(f); if (i >= 0) keyFns.splice(i, 1); },
};
build();
// live reactions (emoji button on phones, floating emojis): top-level pages only; it reads js/quiz-config.js itself
if (!embedded){ const s = document.createElement("script"); s.src = new URL("js/live-react.js", ROOT).href; document.head.appendChild(s); }
})();

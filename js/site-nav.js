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
// Adding a page: make the .html file, put <script src="js/site-nav.js"></script> before its </body>
// (adjust the path if the page is in a subfolder), and add one line to PAGES below.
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
const isHost = !!(here && here.id === HOST && document.getElementById("tabs"));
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

/* ---------- styles: the analyser's CSS variables, with fallbacks for other pages ---------- */
// html classes: site-wide = wide screen (sidebar mode); site-menu = the menu is showing; site-docked = both (the page
// makes room); site-overlay = the analyser shows another page; sitenav-page = a page other than the analyser;
// sitenav-flush = a page in the overlay while the sidebar is docked (no room needed for the floating burger).
const CSS = `
:root{--sitenav-w:${SIDE}px}
html.sitenav-page body{padding-left:56px}
@media (max-width:720px){html.sitenav-page body{padding-left:0;padding-top:52px}}
html.sitenav-page.sitenav-flush body{padding-left:0;padding-top:0}
html.site-docked body{padding-left:var(--sitenav-w)}
#site-burger{flex:none;width:36px;height:36px;margin:0 -8px 0 -6px;display:grid;place-items:center;border:1px solid transparent;border-radius:10px;
  background:none;color:var(--ink,#0b0b0b);cursor:pointer;padding:0}
#site-burger:hover{background:var(--surface-2,rgba(127,127,127,.12))}
/* analyser header: the date range sits under the name (desktop; phones hide it), whether the burger is in the header or in the sidebar */
@media (min-width:721px){#site-burger~.brand,html.site-docked .topin>.brand{line-height:1.1}
  #site-burger~.brand small,html.site-docked .topin>.brand small{display:block;margin:3px 0 0}
  #site-burger~.brand small:empty,html.site-docked .topin>.brand small:empty{display:none}}
/* beside the docked sidebar the analyser's header keeps to one row at 1280 px: a little less space between its three groups */
html.site-docked header.top>.topin{column-gap:12px}
#site-burger svg{width:20px;height:20px;stroke:currentColor;stroke-width:2;stroke-linecap:round;fill:none}
html:not(.site-docked) #site-burger.float,html.site-overlay:not(.site-docked) #site-burger{position:fixed;z-index:95;top:calc(10px + env(safe-area-inset-top));left:max(10px,env(safe-area-inset-left));margin:0;
  background:var(--surface,var(--card,#fcfcfb));border-color:var(--line,#e2e1dc);box-shadow:0 2px 8px rgba(0,0,0,.08)}
#site-burger:focus-visible,#site-drawer a:focus-visible,#site-drawer .x:focus-visible{outline:2px solid var(--ink,#0b0b0b);outline-offset:2px}
#site-frame{position:fixed;inset:0;width:100%;height:100%;border:0;z-index:90;background:var(--bg,#f4f3f0)}
html.site-docked #site-frame{left:var(--sitenav-w);width:calc(100% - var(--sitenav-w))}
#site-drawer{position:fixed;z-index:98;top:0;bottom:0;left:0;width:280px;max-width:calc(100vw - 80px);overflow:auto;
  background:var(--surface,var(--card,#fcfcfb));color:var(--ink,#0b0b0b);border-right:1px solid var(--line,#e2e1dc);box-shadow:4px 0 12px -8px rgba(0,0,0,.2);
  padding:calc(12px + env(safe-area-inset-top)) 12px 20px max(12px,env(safe-area-inset-left));font:15px/1.4 var(--sans,var(--body,Inter,system-ui,sans-serif));
  transform:translateX(-102%);visibility:hidden;transition:transform .2s ease,visibility 0s .2s}
html.site-menu #site-drawer{transform:none;visibility:visible;transition:transform .2s ease}
/* drawer: an invisible layer (no colour, no dimming) takes the tap that closes it, so that tap does not also press
   whatever is under it (a tab, the emoji button) */
#site-catch{position:fixed;inset:0;z-index:97;background:none;-webkit-tap-highlight-color:transparent}
#site-catch[hidden]{display:none}
/* docked: part of the page, under modal layers (the analyser's full-screen card), no shadow, no animation */
html.site-wide #site-drawer{z-index:70;width:var(--sitenav-w);max-width:none;box-shadow:none;transition:none;padding:calc(10px + env(safe-area-inset-top)) 10px 20px max(10px,env(safe-area-inset-left))}
html.site-wide #site-drawer .x{display:none}
#site-drawer .hd{display:flex;align-items:center;justify-content:space-between;gap:4px;padding:2px 4px 10px 8px;border-bottom:1px solid var(--line,#e2e1dc);margin-bottom:8px}
#site-drawer .hd b{font:600 18px var(--serif,var(--display,Georgia,serif));white-space:nowrap}
#site-drawer .hd #site-burger{margin:0 0 0 -4px}
html.site-docked #site-drawer .hd{justify-content:flex-start;padding:0 0 8px;border-bottom:0;min-height:47px}
#site-drawer .x{border:0;background:none;color:var(--ink-3,#8a8984);font-size:18px;width:36px;height:36px;border-radius:8px;cursor:pointer}
#site-drawer ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
#site-drawer a{display:flex;align-items:center;min-height:44px;padding:8px 12px;border-radius:10px;color:var(--ink-2,var(--muted,#52514e));text-decoration:none;font-weight:500}
#site-drawer a:hover{background:var(--surface-2,rgba(127,127,127,.12));color:var(--ink,#0b0b0b)}
#site-drawer a[aria-current="page"]{background:var(--accent,var(--ink,#111));color:var(--surface,var(--card,#fff))}
/* live reactions' desktop mute toggle (js/live-react.js) sits at the bottom left: keep it beside the sidebar */
html.site-docked #lr-mute{left:calc(var(--sitenav-w) + 10px)}
/* analyser start page: the QR picture (js/core/qr.js) is drawn 148 px wide with no viewBox, so index.html's 132 px box
   cut off its right and bottom edges (finder patterns included) and phones could not read it. Show it at its own size
   (4 px per module, crisp). Set here, not in index.html, so the offline single file stays as it is. */
#qrbox .q{flex:none}
#qrbox .q svg{display:block;width:148px;height:148px}
@media (prefers-reduced-motion:reduce){#site-drawer,html.site-menu #site-drawer{transition:none}}`;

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
  place();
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
// where the burger lives: at the top of the docked sidebar; otherwise first in the analyser's header, or floating at
// the top left (other pages, and over the analyser's overlay), first in <body> so it is the first stop for Tab
function place(){
  if (!burger) return;
  const top = isHost && document.querySelector("header.top .topin");
  let box, before = null;
  if (html.classList.contains("site-docked")){ box = drawer.querySelector(".hd"); before = box.firstChild; }
  else if (top && shown === HOST){ box = top; before = top.firstChild; }
  else { box = document.body; before = document.body.firstChild; }   // first in the tab order, before the sidebar
  if (burger.parentNode !== box || (before && before !== burger)){
    const had = document.activeElement === burger;
    box.insertBefore(burger, before);
    if (had) burger.focus();   // moving a focused element drops its focus
  }
}
function menu(on){
  if (!drawer) return;
  if (on == null) on = !html.classList.contains("site-menu");
  html.classList.toggle("site-menu", on);
  html.classList.toggle("site-docked", on && wide());
  burger.setAttribute("aria-expanded", on ? "true" : "false");
  if (on && !wide()) catcher.hidden = false; else if (!holdCatch) catcher.hidden = true;
  place();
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
  if (!isHost) html.classList.add("sitenav-page");
  if (embedded){   // the analyser's own menu stays on screen beside / above the overlay: exactly one menu
    try { if (parent.document.documentElement.classList.contains("site-docked")) html.classList.add("sitenav-flush"); } catch (e) {}
    return;
  }
  burger = document.createElement("button");
  burger.id = "site-burger"; burger.type = "button";
  burger.setAttribute("aria-controls", "site-drawer"); burger.setAttribute("aria-expanded", "false");
  burger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  if (!isHost) burger.classList.add("float");
  drawer = document.createElement("nav"); drawer.id = "site-drawer";
  drawer.innerHTML = '<div class="hd"><b></b><button type="button" class="x">✕</button></div><ul></ul>';
  catcher = document.createElement("div"); catcher.id = "site-catch"; catcher.hidden = true;
  document.body.prepend(drawer);   // the menu comes first in the tab order, as it comes first on screen
  document.body.append(catcher);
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
  if (HA.onLang) HA.onLang(drawList);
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

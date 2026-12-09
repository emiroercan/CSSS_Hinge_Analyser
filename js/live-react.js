// Live reactions: on phones (touch screens) an emoji button at the bottom right expands into seven emojis; a tap sends
// one to the quiz server (server/quiz_server.py, POST /api/react), at most one every 10 seconds per phone. Every
// top-level page of the site (analyser, game, quiz; desktop and phone) asks the server every 2 s for new reactions
// (POST /api/reactions, carrying only a cursor number) and floats them up across the screen.
// Loaded by js/site-nav.js (so no page needs its own tag), never inside the overlay iframe: the top page draws the only
// float layer and is the only poller. Not in the single-file bundle (site-nav.js is not).
//   On/off for the whole site: window.LIVE_REACTIONS in js/quiz-config.js (false = no button, no requests at all).
//   Mute in one browser (remembered for the tab's session): the toggle on the present pill, the small toggle at the
//   bottom left (desktop) or inside the expanded emoji button (phones), the M key, or ?live=0 for one page view.
// The emojis are Twemoji SVG files in assets/emoji/ (see the NOTICE there), so every screen draws the same picture
// whatever its emoji font; the server only ever receives and sends the emoji character, from the same fixed list.
(function () {
"use strict";
const HA = window.HA = window.HA || {};
const S = HA.site;
if (!S || S.embedded || HA.react) return;

/* ---------- the seven emojis, in order (the same list as REACT_EMOJI in server/quiz_server.py) ---------- */
const EMOJI = [
  {e: "\u{1F339}",       f: "1f339", en: "Rose",              tr: "Gül"},
  {e: "\u{1F483}",       f: "1f483", en: "Dancer",            tr: "Dans eden kadın"},
  {e: "\u{1FAEA}",       f: "1faea", en: "Distorted face",    tr: "Çarpık surat"},
  {e: "\u{1F98D}",       f: "1f98d", en: "Gorilla",           tr: "Goril"},
  {e: "\u{1F602}",       f: "1f602", en: "Tears of joy",      tr: "Gülmekten ağlayan surat"},
  {e: "❤️",    f: "2764",  en: "Red heart",         tr: "Kırmızı kalp"},
  {e: "\u{1F480}",       f: "1f480", en: "Skull",             tr: "Kafatası"},
];
const COOLDOWN = 10;          // seconds; the server enforces it too
const POLL_MS = 2000;
const K_UNTIL = "ha-react-until", K_CID = "ha-react-cid", K_MUTE = "ha-react-mute";

const me = document.currentScript;
const ROOT = new URL("../", me ? me.src : location.href);
const img = f => new URL("assets/emoji/" + f + ".svg", ROOT).href;
const byChar = new Map(EMOJI.map(x => [x.e, x]));
const params = new URLSearchParams(location.search);

/* ---------- language (as js/site-nav.js) ---------- */
function lang(){
  if (HA.lang) return HA.lang;
  let l = params.get("lang");
  if (l !== "en" && l !== "tr") { try { l = localStorage.getItem("ha-lang"); } catch (e) {} }
  if (l !== "en" && l !== "tr") l = /^tr/i.test(document.documentElement.lang || "") ? "tr" : "en";
  return l;
}
const T = (en, tr) => (lang() === "tr" ? tr : en);

/* ---------- storage ---------- */
const ls = {get(k){ try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v){ try { localStorage.setItem(k, v); } catch (e) {} }};
const ss = {get(k){ try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set(k, v){ try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch (e) {} }};
let memUntil = 0;
const until = () => Math.max(memUntil, +ls.get(K_UNTIL) || 0);
const setUntil = t => { memUntil = t; ls.set(K_UNTIL, String(t)); };
function cid(){
  let c = ls.get(K_CID);
  if (!c || !/^[A-Za-z0-9_-]{8,64}$/.test(c)){
    const a = new Uint8Array(12); (window.crypto || {getRandomValues: x => x.map(() => Math.random() * 256 | 0)}).getRandomValues(a);
    c = "r" + Array.from(a, b => b.toString(16).padStart(2, "0")).join("");
    ls.set(K_CID, c);
  }
  return c;
}

/* ---------- the server (same address rules as js/quiz.js) ---------- */
function cleanBase(s){
  if (s == null) return null;
  try { const u = new URL(String(s), location.href); if (u.protocol !== "https:" && u.protocol !== "http:") return null; return (u.origin + u.pathname).replace(/\/+$/, ""); }
  catch (e) { return null; }
}
let API = null;
async function call(name, body){
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const t = ctl ? setTimeout(() => ctl.abort(), 8000) : 0;
  let r;
  try {
    // a "simple" CORS request (text/plain, no custom headers): no preflight; no cookies, no referrer
    r = await fetch(API + "/api/" + name, {method: "POST", headers: {"Content-Type": "text/plain;charset=UTF-8"}, body: JSON.stringify(body),
      cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: ctl && ctl.signal});
  } catch (e) { throw {code: "network", status: 0}; }
  finally { clearTimeout(t); }
  let j = null;
  try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j || typeof j !== "object") throw {code: (j && j.error) || "http", status: r.status, wait: j && j.wait};
  return j;
}

/* ---------- styles ---------- */
const CSS = `
#lr-layer{position:fixed;inset:0;z-index:105;pointer-events:none;overflow:hidden;contain:strict}
#lr-layer .f{position:absolute;bottom:-90px;width:var(--s,56px);height:var(--s,56px);will-change:transform,opacity;
  animation:lr-rise var(--d,4.2s) cubic-bezier(.25,.6,.45,1) forwards}
#lr-layer .f img{display:block;width:100%;height:100%;animation:lr-sway var(--w,1.4s) ease-in-out infinite alternate}
@keyframes lr-rise{0%{transform:translateY(0) scale(.6);opacity:0}10%{opacity:1;transform:translateY(-14vh) scale(1)}72%{opacity:1}100%{transform:translateY(-82vh) scale(1);opacity:0}}
@keyframes lr-sway{from{transform:translateX(-12px) rotate(-8deg)}to{transform:translateX(12px) rotate(8deg)}}
@keyframes lr-fade{0%{opacity:0}15%{opacity:1}75%{opacity:1}100%{opacity:0}}
#lr{position:fixed;z-index:96;right:max(12px,env(safe-area-inset-right));bottom:calc(14px + var(--tabbar,0px) + env(safe-area-inset-bottom));
  display:none;flex-direction:column;align-items:center;border-radius:28px;background:var(--surface,var(--card,#fcfcfb));
  border:1px solid var(--line,#e2e1dc);box-shadow:0 4px 16px rgba(0,0,0,.16);font:500 14px/1.2 var(--sans,var(--body,Inter,system-ui,sans-serif));color:var(--ink,#0b0b0b)}
html.site-overlay #lr{bottom:calc(14px + env(safe-area-inset-bottom))}
@media (pointer:coarse){html.lr-send #lr{display:flex}}
html.lr-typing #lr,html.lr-dead #lr,body:has(#ppanel:not([hidden])) #lr{display:none!important}
#lr button{-webkit-tap-highlight-color:transparent;font:inherit;color:inherit;cursor:pointer}
#lr button:focus-visible{outline:2px solid var(--ink,#0b0b0b);outline-offset:1px}
#lr-btn{position:relative;width:50px;height:50px;border:0;border-radius:50%;background:none;padding:0;display:grid;place-items:center;touch-action:manipulation}
#lr-btn .face{width:30px;height:30px;transition:opacity .15s,transform .15s}
#lr-btn .plus{position:absolute;right:5px;bottom:5px;width:16px;height:16px;border-radius:50%;background:var(--ink,#0b0b0b);color:var(--surface,#fff);
  font:700 13px/16px system-ui,sans-serif;text-align:center}
#lr-btn .x{position:absolute;inset:0;display:none;place-items:center;font-size:20px;color:var(--ink-2,#52514e)}
#lr-btn .ring{position:absolute;inset:3px;width:44px;height:44px;transform:rotate(-90deg);display:none}
#lr-btn .ring circle{fill:none;stroke:var(--accent,#d6336c);stroke-width:3.5;stroke-linecap:round}
#lr-btn .cd{position:absolute;inset:0;display:none;place-items:center;font:700 16px/1 system-ui,sans-serif;font-variant-numeric:tabular-nums}
#lr.cool #lr-btn .face{opacity:.25}#lr.cool #lr-btn .plus{display:none}
#lr.cool #lr-btn .ring,#lr.cool #lr-btn .cd{display:grid}
#lr.open #lr-btn .face,#lr.open #lr-btn .plus,#lr.open #lr-btn .ring,#lr.open #lr-btn .cd{display:none}#lr.open #lr-btn .x{display:grid}
#lr-list{display:flex;flex-direction:column;align-items:center;max-height:0;overflow:hidden;visibility:hidden;
  transition:max-height .2s ease,visibility 0s .2s}
#lr.open #lr-list{max-height:400px;visibility:visible;transition:max-height .2s ease}
#lr-list .e{width:44px;height:42px;border:0;border-radius:12px;background:none;padding:0;display:grid;place-items:center;touch-action:manipulation}
#lr-list .e img{width:30px;height:30px;transition:transform .1s}
#lr-list .e:active img{transform:scale(1.25)}
#lr-list .m{width:44px;height:30px;border:0;border-bottom:1px solid var(--line,#e2e1dc);border-radius:12px 12px 0 0;background:none;padding:0;display:grid;place-items:center;margin-top:4px}
#lr-list .m svg,.lr-mute svg{width:18px;height:18px}
#lr-tip{position:absolute;right:calc(100% + 8px);bottom:10px;max-width:calc(100vw - 96px);width:max-content;padding:7px 11px;border-radius:12px;
  background:rgba(20,20,19,.9);color:#f0efec;font-size:13.5px;line-height:1.25;pointer-events:none;opacity:0;transition:opacity .15s}
#lr-tip.on{opacity:1}
#lr-pop{position:absolute;left:10px;bottom:40px;width:30px;height:30px;pointer-events:none;opacity:0}
#lr-pop.go{animation:lr-pop .9s ease-out forwards}
@keyframes lr-pop{0%{opacity:0;transform:translateY(0) scale(.6)}20%{opacity:1}100%{opacity:0;transform:translateY(-90px) scale(1.3)}}
#lr-catch{position:fixed;inset:0;z-index:95;display:none}
#lr.open+#lr-catch{display:block}
/* short screens (phones on their side): the emojis open to the left */
@media (max-height:480px){#lr{flex-direction:row}#lr-list{flex-direction:row;max-height:none;max-width:0;transition:max-width .2s ease,visibility 0s .2s}
  #lr.open #lr-list{max-width:420px;max-height:none;transition:max-width .2s ease}
  #lr-list .m{width:30px;height:44px;border-bottom:0;border-right:1px solid var(--line,#e2e1dc);border-radius:12px 0 0 12px;margin:0 0 0 4px}}
/* room for the button under the content on phones */
@media (pointer:coarse){html.lr-send.sitenav-page body{padding-bottom:calc(78px + env(safe-area-inset-bottom))}}
@media (pointer:coarse) and (max-width:720px){html.lr-send footer.foot{padding-bottom:calc(var(--tabbar,0px) + 78px)}}
#lr-mute{position:fixed;z-index:96;left:max(10px,env(safe-area-inset-left));bottom:calc(10px + env(safe-area-inset-bottom));width:30px;height:30px;
  border-radius:50%;border:1px solid var(--line,#e2e1dc);background:var(--surface,var(--card,#fcfcfb));color:var(--ink,#0b0b0b);opacity:.45;
  display:none;place-items:center;padding:0;cursor:pointer;transition:opacity .15s}
#lr-mute:hover,#lr-mute:focus-visible{opacity:1}
#lr-mute:focus-visible{outline:2px solid var(--ink,#0b0b0b);outline-offset:2px}
@media (pointer:fine){html.lr-on:not(.lr-pill) #lr-mute{display:grid}}
@media (prefers-reduced-motion:reduce){
  #lr-layer .f{animation:lr-fade 3s ease forwards;bottom:10vh}#lr-layer .f img{animation:none}
  #lr-list,#lr.open #lr-list,#lr-tip,#lr-btn .face,#lr-mute{transition:none}#lr-pop.go{animation:lr-fade .9s ease forwards}}`;

const ICON_ON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.3 2.1 2 3.5 2s2.5-.7 3.5-2"/><path d="M9 9.5h.01M15 9.5h.01" stroke-width="3"/></svg>';
const ICON_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 15.5h7"/><path d="M9 9.5h.01M15 9.5h.01" stroke-width="3"/><path d="M4 4l16 16"/></svg>';

/* ================================================================ display: the floating emojis */
const phone = () => window.matchMedia && matchMedia("(pointer:coarse)").matches;
let muted = false, gen = 0, timer = 0, cursor = null, fails = 0, layer = null;
const MAX_ON_SCREEN = () => (phone() ? 15 : 40);

function setMuted(m){
  muted = !!m; ss.set(K_MUTE, muted ? "1" : null);
  if (muted && layer) layer.textContent = "";
  update();
}
function wantPoll(){ return !muted && !document.hidden; }
function update(){
  if (wantPoll()){ if (!gen || timer === -1) startPoll(); }
  else stopPoll();
  drawMute();
}
function startPoll(){ gen++; cursor = null; fails = 0; clearTimeout(timer); timer = 0; tick(gen); }
function stopPoll(){ gen++; clearTimeout(timer); timer = -1; cursor = null; }
async function tick(g){
  if (g !== gen) return;
  let delay = POLL_MS;
  try {
    const r = await call("reactions", cursor == null ? {} : {after: cursor});
    if (g !== gen) return;
    if (cursor != null && Array.isArray(r.reactions)) show(r.reactions);
    if (typeof r.cursor === "number") cursor = r.cursor;
    fails = 0;
  } catch (e){
    if (g !== gen) return;
    fails++;
    // unreachable, or an older server without reactions: back off quietly (no message on screen)
    delay = e.status === 404 ? 60000 : Math.min(60000, POLL_MS * Math.pow(2, Math.min(fails, 5)));
  }
  if (g === gen) timer = setTimeout(() => tick(g), delay);
}
function show(list){
  const items = list.filter(x => x && byChar.has(x.emoji));
  const step = items.length ? Math.min(300, POLL_MS / items.length) : 0;
  items.forEach((x, i) => setTimeout(() => float(byChar.get(x.emoji)), i * step));
}
function float(em){
  if (!em || muted) return;
  if (!layer){ layer = document.createElement("div"); layer.id = "lr-layer"; layer.setAttribute("aria-hidden", "true"); document.body.appendChild(layer); }
  if (layer.childElementCount >= MAX_ON_SCREEN()) return;
  const f = document.createElement("div");
  f.className = "f";
  const s = phone() ? 40 + Math.random() * 14 : Math.max(44, Math.min(80, innerWidth * 0.045)) * (0.85 + Math.random() * 0.3);
  f.style.cssText = `left:${(4 + Math.random() * 88).toFixed(1)}%;--s:${s.toFixed(0)}px;--d:${(3.6 + Math.random() * 0.9).toFixed(2)}s;--w:${(1.1 + Math.random() * 0.7).toFixed(2)}s`;
  const im = document.createElement("img");
  im.src = img(em.f); im.alt = ""; im.draggable = false; im.decoding = "async";
  im.style.animationDelay = (-Math.random()).toFixed(2) + "s";
  f.appendChild(im);
  const done = () => f.remove();
  f.addEventListener("animationend", e => { if (e.target === f) done(); });
  // with reduced motion some pages switch every animation off (!important): then it simply shows for 3 s
  setTimeout(done, window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches ? 3000 : 6000);
  layer.appendChild(f);
}

/* ---------- mute controls ---------- */
let muteBtn = null;
function muteLabel(){ return muted ? T("Show emoji reactions (M)", "Emoji tepkilerini göster (M)") : T("Hide emoji reactions (M)", "Emoji tepkilerini gizle (M)"); }
function paintMute(b){
  if (!b) return;
  b.innerHTML = muted ? ICON_OFF : ICON_ON;
  b.setAttribute("aria-pressed", muted ? "true" : "false");
  b.setAttribute("aria-label", muteLabel()); b.title = muteLabel();
}
function drawMute(){
  const pill = document.getElementById("pres-pill");
  document.documentElement.classList.toggle("lr-pill", !!pill);
  if (pill && !pill.querySelector(".lr-mute")){
    const b = document.createElement("button");
    b.type = "button"; b.className = "lr-mute";
    b.onclick = () => setMuted(!muted);
    pill.insertBefore(b, pill.querySelector(".x"));
  }
  document.querySelectorAll(".lr-mute, #lr-mute, #lr-list .m").forEach(paintMute);
}
function onKey(e){
  if (e.key !== "m" && e.key !== "M") return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  e.preventDefault();
  setMuted(!muted);
}

/* ================================================================ sender: the expanding button (touch screens) */
let box = null, btn = null, tipEl = null, tipT = 0, sending = false, cdT = 0;
function tip(text, ms){
  if (!tipEl) return;
  tipEl.textContent = text; tipEl.classList.add("on");
  clearTimeout(tipT); tipT = setTimeout(() => tipEl.classList.remove("on"), ms || 2200);
}
function left(){ return Math.max(0, Math.ceil((until() - Date.now()) / 1000)); }
function btnLabel(){
  const n = left();
  return n ? T(`Emoji reactions: next one in ${n} s`, `Emoji tepkileri: sıradaki ${n} sn sonra`) : T("Send an emoji to the screen", "Ekrana emoji gönder");
}
function paintCool(){
  if (!box) return;
  const ms = until() - Date.now(), on = ms > 0;
  box.classList.toggle("cool", on);
  if (on){
    box.querySelector(".cd").textContent = Math.ceil(ms / 1000);
    const c = box.querySelector(".ring circle"), len = 2 * Math.PI * 19;
    c.style.strokeDasharray = len.toFixed(2);
    c.style.strokeDashoffset = (len * (1 - Math.min(1, ms / (COOLDOWN * 1000)))).toFixed(2);
  }
  btn.setAttribute("aria-label", btnLabel());
  btn.setAttribute("aria-disabled", on ? "true" : "false");
  clearTimeout(cdT);
  if (on) cdT = setTimeout(paintCool, 200);
}
function expand(on, focusFirst){
  if (!box) return;
  box.classList.toggle("open", on);
  btn.setAttribute("aria-expanded", on ? "true" : "false");
  if (on && focusFirst){ const f = box.querySelector("#lr-list .e"); if (f) setTimeout(() => f.focus(), 0); }
}
function waitText(n){ return T(`Next emoji in ${n} s`, `Sıradaki emoji ${n} sn sonra`); }
async function send(i, kb){
  const em = EMOJI[i];
  expand(false);
  if (kb) btn.focus();
  if (sending) return;
  if (left()){ tip(waitText(left())); return; }
  sending = true;
  setUntil(Date.now() + COOLDOWN * 1000);   // blocks a second tap at once; corrected below if the server says otherwise
  paintCool();
  try {
    const r = await call("react", {emoji: em.e, cid: cid()});
    setUntil(Date.now() + (+r.wait || COOLDOWN) * 1000);
    const p = box.querySelector("#lr-pop");
    p.src = img(em.f); p.classList.remove("go"); void p.offsetWidth; p.classList.add("go");
    tip(T("Sent to the screen!", "Ekrana gönderildi!"), 1600);
  } catch (e){
    if (e.code === "cooldown"){ setUntil(Date.now() + Math.max(1, +e.wait || 1) * 1000); tip(waitText(left())); }
    else if (e.code === "busy"){ setUntil(0); tip(T("Lots of emojis right now, try again in a moment", "Şu an çok fazla emoji var, birazdan tekrar dene")); }
    else { setUntil(0); dead(); }
  } finally { sending = false; paintCool(); }
}
function dead(){
  // unreachable, or an older server without reactions: say so once, then hide the button for this page view
  tip(T("Emoji reactions aren't available right now", "Emoji tepkileri şu an kullanılamıyor"), 2600);
  expand(false);
  setTimeout(() => document.documentElement.classList.add("lr-dead"), 2700);
}
function drawSender(){
  if (!box) return;
  box.querySelector("#lr-list").setAttribute("aria-label", T("Emoji reactions", "Emoji tepkileri"));
  box.querySelectorAll("#lr-list .e").forEach((b, i) => {
    const em = EMOJI[i], name = T(em.en, em.tr);
    b.setAttribute("aria-label", T(`Send ${name}`, `${name} gönder`)); b.title = name;
  });
  paintCool();
  drawMute();
}
function buildSender(){
  box = document.createElement("div");
  box.id = "lr";
  box.innerHTML = '<div id="lr-list" role="group"><button type="button" class="m"></button>'
    + EMOJI.map((em, i) => `<button type="button" class="e" data-i="${i}"><img src="${img(em.f)}" alt="" draggable="false"></button>`).join("")
    + '</div><button type="button" id="lr-btn" aria-expanded="false" aria-controls="lr-list">'
    + `<img class="face" src="${img("1f602")}" alt="" draggable="false"><span class="plus" aria-hidden="true">+</span>`
    + '<svg class="ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19"/></svg><span class="cd" aria-hidden="true"></span>'
    + '<span class="x" aria-hidden="true">✕</span></button>'
    + '<span id="lr-tip" role="status" aria-live="polite"></span><img id="lr-pop" alt="" aria-hidden="true">';
  const catcher = document.createElement("div"); catcher.id = "lr-catch";
  document.body.append(box, catcher);
  btn = box.querySelector("#lr-btn"); tipEl = box.querySelector("#lr-tip");
  btn.addEventListener("click", e => {
    if (box.classList.contains("open")) return expand(false);
    if (left()) return tip(waitText(left()));
    expand(true, e.detail === 0);   // opened with the keyboard: focus the first emoji
  });
  box.querySelectorAll("#lr-list .e").forEach(b => b.addEventListener("click", e => send(+b.dataset.i, e.detail === 0)));
  box.querySelector("#lr-list .m").addEventListener("click", () => setMuted(!muted));
  catcher.addEventListener("pointerdown", e => { e.preventDefault(); expand(false); });
  box.addEventListener("keydown", e => { if (e.key === "Escape" && box.classList.contains("open")){ e.stopPropagation(); expand(false); btn.focus(); } });
  window.addEventListener("storage", e => { if (e.key === K_UNTIL) paintCool(); });   // another tab of this phone sent one
  drawSender();
}

/* hide the button while the person types (the phone keyboard would push it over the text box), here or in the overlay */
const typing = t => t && (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT"
  || (t.tagName === "INPUT" && !/^(range|checkbox|radio|button|submit|reset|color|file|image)$/i.test(t.type || "")));
function watchTyping(doc){
  doc.addEventListener("focusin", e => document.documentElement.classList.toggle("lr-typing", typing(e.target)));
  doc.addEventListener("focusout", () => setTimeout(() => {
    const f = document.getElementById("site-frame");
    let a = document.activeElement;
    try { if (a === f && f) a = f.contentDocument.activeElement; } catch (e) {}
    document.documentElement.classList.toggle("lr-typing", typing(a));
  }, 0));
}
// the overlay page: room for the button under its content, and the typing watch (same origin)
const FRAME_CSS = "@media (pointer:coarse){html.sitenav-page body{padding-bottom:calc(78px + env(safe-area-inset-bottom))}}";
function hookFrame(){
  const f = document.getElementById("site-frame");
  if (!f || f.dataset.lr) return;
  f.dataset.lr = "1";
  const on = () => {
    try {
      const d = f.contentDocument;
      if (!d || d.getElementById("lr-frame-css")) return;
      const st = d.createElement("style"); st.id = "lr-frame-css"; st.textContent = FRAME_CSS; d.head.appendChild(st);
      watchTyping(d);
      d.addEventListener("pointerdown", () => expand(false));
    } catch (e) {}
  };
  f.addEventListener("load", on);
  on();
}

/* ================================================================ start */
function boot(){
  if (window.LIVE_REACTIONS !== true) return;   // switched off (or an old quiz-config.js): nothing at all
  const cfg = window.QUIZ_API;
  API = (params.has("api") && cleanBase(params.get("api"))) || (cfg === "" ? cleanBase(location.origin) : cleanBase(cfg)) || cleanBase(location.origin);
  const st = document.createElement("style"); st.id = "live-react-css"; st.textContent = CSS; document.head.appendChild(st);
  muted = ss.get(K_MUTE) === "1" || params.get("live") === "0";   // ?live=0: off for this page view only
  document.documentElement.classList.add("lr-on", "lr-send");
  muteBtn = document.createElement("button");
  muteBtn.type = "button"; muteBtn.id = "lr-mute";
  muteBtn.onclick = () => setMuted(!muted);
  document.body.appendChild(muteBtn);
  buildSender();
  watchTyping(document);
  if (S.onChange) S.onChange(() => { hookFrame(); expand(false); });
  hookFrame();
  if (S.onKey) S.onKey(onKey);
  document.addEventListener("ha-present", drawMute);   // js/present.js: the pill came or went
  document.addEventListener("visibilitychange", update);
  if (HA.onLang) HA.onLang(drawSender);
  update();
  HA.react = {EMOJI, get muted(){ return muted; }, mute: setMuted, get polling(){ return timer !== -1 && !muted && !document.hidden; }};
}
HA.react = {loading: true};
if (typeof window.LIVE_REACTIONS !== "undefined" || typeof window.QUIZ_API !== "undefined") boot();
else {   // the analyser and the game do not load the config themselves
  const s = document.createElement("script");
  s.src = new URL("js/quiz-config.js", ROOT).href;
  s.onload = boot;
  document.head.appendChild(s);
}
})();

/* Quiz page (quiz.html): one page for both roles.
 *   players:  quiz.html?room=CODE        join with a nickname, answer on the phone, see points and rank
 *   host:     quiz.html?host=1           quiz editor -> room with QR -> question -> reveal -> leaderboard -> final ranking
 * Talks to server/quiz_server.py at window.QUIZ_API (js/quiz-config.js), or ?api=https://… . Every call is
 * <base>/api/<name>, so a base with a path (https://example.org/quiz-api) works.
 * Short polling (1 s) with a room version number; no timers in the game itself.
 * The server is the source of truth: a reload at any point resumes from the ids/keys kept in localStorage.
 * Every user-supplied string (nicknames, answers, question text) is put in the page as text (textContent),
 * never as HTML. Loaded in <head>: sets the theme at once, builds the page on DOMContentLoaded.
 */
(function () {
"use strict";
try { const t = localStorage.getItem("hinge-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}

const HA = window.HA = window.HA || {};
const L = (en, tr) => (HA.L ? HA.L(en, tr) : en);
const isTR = () => HA.lang === "tr";
const params = new URLSearchParams(location.search);
const LETTERS = "ABCDEF";
const POLL_MS = 1000;

/* ---------- storage ---------- */
function mk(area){
  return {
    get(k){ try { return JSON.parse(area().getItem(k) || "null"); } catch (e) { return null; } },
    set(k, v){ try { area().setItem(k, JSON.stringify(v)); } catch (e) {} },
    del(k){ try { area().removeItem(k); } catch (e) {} },
  };
}
const store = mk(() => localStorage), sess = mk(() => sessionStorage);
const K_PLAYER = "quiz-player", K_HOST = "quiz-host", K_DRAFT = "quiz-draft", K_ROLE = "quiz-role";
const K_SAVED = "quiz-saved", K_META = "quiz-draft-meta", K_DEMO = "quiz-demo";   // saved quizzes; what the draft is; demo progress (tab)

/* ---------- API address ---------- */
function cleanBase(s){
  if (s == null) return null;
  try {
    const u = new URL(String(s), location.href);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return (u.origin + u.pathname).replace(/\/+$/, "");
  } catch (e) { return null; }
}
let DEFAULT_API = null, PARAM_API = null, API = null;
function setupApi(){
  const cfg = window.QUIZ_API;
  DEFAULT_API = (cfg === "" ? cleanBase(location.origin) : cleanBase(cfg)) || cleanBase(location.origin);
  PARAM_API = params.has("api") ? cleanBase(params.get("api")) : null;
  API = PARAM_API || DEFAULT_API;
}
const apiLabel = () => (API || "").replace(/^https?:\/\//, "");

class ApiError extends Error {
  constructor(code, status, detail, body){ super(code); this.code = code; this.status = status; this.detail = detail; this.body = body; }
  get retry(){ return this.code === "network" || this.status >= 500 || this.status === 408 || this.status === 429; }
}
async function call(name, body, timeout){
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  const t = ctl ? setTimeout(() => ctl.abort(), timeout || 9000) : 0;
  let r;
  try {
    // text/plain + no custom headers = a "simple" CORS request: no preflight
    r = await fetch(API + "/api/" + name, body === undefined
      ? {cache: "no-store", signal: ctl && ctl.signal}
      : {method: "POST", headers: {"Content-Type": "text/plain;charset=UTF-8"}, body: JSON.stringify(body), cache: "no-store", signal: ctl && ctl.signal});
  } catch (e) {
    throw new ApiError("network", 0);
  } finally { clearTimeout(t); }
  let j = null;
  try { j = await r.json(); } catch (e) {}
  if (!r.ok || !j || typeof j !== "object") throw new ApiError((j && j.error) || "http", r.status, j && j.message, j);
  return j;
}

function errText(e){
  const d = e && e.detail ? e.detail : "";
  switch (e && e.code){
    case "network": case "http": case "server_error":
      return L(`Can't reach the quiz server (${apiLabel()}). Check your Wi-Fi or mobile data — retrying…`,
               `Quiz sunucusuna ulaşılamıyor (${apiLabel()}). Wi-Fi'ını ya da mobil verini kontrol et — tekrar deneniyor…`);
    case "room_not_found": return L("There is no room with this code. Check the code on the screen.", "Bu kodla bir oda yok. Ekrandaki kodu kontrol et.");
    case "room_full": return L("This room is full.", "Bu oda dolu.");
    case "rooms_full": return L("The server has too many open rooms right now. Try again in a minute.", "Sunucuda şu an çok fazla açık oda var. Bir dakika sonra tekrar dene.");
    case "quiz_over": return L("This quiz has already finished.", "Bu quiz bitti.");
    case "kicked": return L("The host removed you from this quiz.", "Quizi yöneten kişi seni bu quizden çıkardı.");
    case "not_open": return L("This question is closed now.", "Bu soru artık kapandı.");
    case "bad_player": return L("This phone is no longer in the room. Join again.", "Bu telefon artık odada değil. Tekrar katıl.");
    case "bad_key": return L("This browser is not the host of that room any more.", "Bu tarayıcı artık o odanın sunucusu değil.");
    case "bad_answer": return L("That answer can't be used: ", "Bu cevap kullanılamıyor: ") + d;
    case "bad_input": return L("Check what you typed: ", "Yazdığını kontrol et: ") + d;
    case "bad_quiz": return L("The quiz has a problem: ", "Quizde bir sorun var: ") + d;
    case "too_large": return L("The quiz is too large.", "Quiz çok büyük.");
    default: return L("Something went wrong", "Bir şeyler ters gitti") + (d ? ": " + d : ".");
  }
}

/* ---------- DOM helpers: strings always become text nodes ---------- */
function h(tag, props){
  const e = document.createElement(tag);
  if (props) for (const k in props){
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.slice(0, 2) === "on" && typeof v === "function") e.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") e[k] = v;
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (let i = 2; i < arguments.length; i++) add(e, arguments[i]);
  return e;
}
function add(e, c){
  if (c == null || c === false) return;
  if (Array.isArray(c)) c.forEach(x => add(e, x));
  else e.append(c instanceof Node ? c : document.createTextNode(String(c)));
}
const $ = id => document.getElementById(id);

/* ---------- numbers ---------- */
function fmtNum(x){
  if (x == null || !isFinite(x)) return "–";
  return Number(x).toLocaleString(isTR() ? "tr-TR" : "en-US", {maximumFractionDigits: 2});
}
const fmtPct = x => (x == null || !isFinite(x)) ? "–" : (isTR() ? "%" + fmtNum(x) : fmtNum(x) + "%");
const fmtInt = x => Number(x || 0).toLocaleString(isTR() ? "tr-TR" : "en-US");
// same rules as the server: one ',' or '.' is the decimal separator; spaces and a % sign are ignored
function parseNum(s){
  if (typeof s === "number") return isFinite(s) ? s : null;
  s = String(s == null ? "" : s).trim().replace(/−/g, "-").replace(/[%\s  ]/g, "");
  if (!s || (s.match(/[.,]/g) || []).length > 1) return null;
  s = s.replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const v = Number(s);
  return isFinite(v) ? v : null;
}
const ordOf = (rank, of, tied) => isTR()
  ? `${of} kişi içinde ${rank}.` + (tied ? " (berabere)" : "")
  : `${HA.ord ? HA.ord(rank) : rank} of ${of}` + (tied ? " (tied)" : "");

/* ---------- screens: rebuild when the key changes, otherwise update in place (keeps inputs and focus) ---------- */
let screenKey = null, screenUpdate = null;
function show(key, build){
  if (key === screenKey && screenUpdate){ screenUpdate(); return; }
  const r = build();
  screenKey = key; screenUpdate = r.update || null;
  $("app").replaceChildren(r.el);
  if (r.update) r.update();
  if (r.focus) setTimeout(() => { try { r.focus.focus(); } catch (e) {} }, 0);
}
function rerender(){ screenKey = null; render(); }

/* ---------- network banner + poll loop ---------- */
function setNet(msg){ const n = $("net"); if (!n) return; n.hidden = !msg; n.textContent = msg || ""; }
let loopId = 0, loopTimer = 0, loopNow = null;
function loop(fn){
  const id = ++loopId; let fails = 0;
  clearTimeout(loopTimer);
  const tick = async () => {
    if (id !== loopId) return;
    clearTimeout(loopTimer);
    let wait = POLL_MS;
    try { await fn(); fails = 0; setNet(null); }
    catch (e){
      if (id !== loopId) return;
      if (e instanceof ApiError && e.retry){ fails++; if (fails >= 2) setNet(errText(e)); wait = Math.min(5000, POLL_MS * (1 + fails)); }
      else { if (window.console) console.error(e); fails++; wait = 3000; }
    }
    if (id === loopId) loopTimer = setTimeout(tick, wait);
  };
  loopNow = tick;
  tick();
}
function stopLoop(){ loopId++; clearTimeout(loopTimer); loopNow = null; setNet(null); }
document.addEventListener("visibilitychange", () => { if (!document.hidden && loopNow) loopNow(); });

/* ---------- role ---------- */
let role = "player", pendingEdit = null;
// #demo=<data>: solo practice, no server.  #q=<data>: the editor with this quiz (an "edit link"). The data never reaches a server.
function hashArg(){ const m = /^#(demo|q)=([\s\S]*)$/.exec(location.hash || ""); return m ? {kind: m[1], data: m[2]} : null; }
function pickRole(link){
  if (link && link.kind === "demo") role = "demo";
  else if (link && link.kind === "q"){ role = "host"; pendingEdit = link.data; }
  else if (params.get("host") === "1" || params.get("quiz")) role = "host";
  else if (params.get("room")) role = "player";
  else role = sess.get(K_ROLE) === "host" ? "host" : "player";   // the analyser's overlay reloads this page without ?host=1
  if (role === "host") sess.set(K_ROLE, "host");
  document.body.classList.toggle("host", role === "host");
}
function pageURL(extra){   // this page's own address, keeping ?api= and ?lang=
  const q = new URLSearchParams();
  for (const k in extra) if (extra[k] != null) q.set(k, extra[k]);
  if (PARAM_API) q.set("api", PARAM_API);
  if (params.get("lang")) q.set("lang", params.get("lang"));
  const s = q.toString();
  return location.pathname + (s ? "?" + s : "");
}
function joinLink(room){   // what the QR code holds: public address of this page + room (+ api if not the default)
  const u = new URL(location.href);
  u.search = ""; u.hash = "";
  u.searchParams.set("room", room);
  if (PARAM_API && PARAM_API !== DEFAULT_API) u.searchParams.set("api", PARAM_API);
  return u.href;
}

/* ====================================================================== PLAYER */
let P = null, pst = null, pv = null, pend = null, playerMsg = null;

function playerBoot(){
  const s = store.get(K_PLAYER);
  const want = (params.get("room") || "").toUpperCase();
  if (s && s.api === API && s.id && s.token && (!want || s.room === want)){ P = s; startPlayer(); }
  else renderJoin();
}
function startPlayer(){
  loop(async () => {
    try {
      const r = await call("poll", {room: P.room, id: P.id, token: P.token, v: pv});
      if (!r.same){ pv = r.v; pst = r; render(); }
    } catch (e){
      if (e instanceof ApiError && ["kicked", "bad_player", "room_not_found"].includes(e.code)){
        stopLoop(); store.del(K_PLAYER);
        const room = P.room; P = null; pst = null; pv = null;
        if (e.code === "kicked") renderKicked();
        else { playerMsg = errText(e); renderJoin(e.code === "room_not_found" ? "" : room); }
        return;
      }
      throw e;
    }
  });
}

function renderJoin(prefill){
  stopLoop(); P = null; pst = null;
  const code = h("input", {class: "field", id: "jcode", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: 5, inputmode: "text",
    value: (prefill != null ? prefill : params.get("room") || "").toUpperCase().slice(0, 5), "aria-label": L("Room code", "Oda kodu"),
    style: "font:700 28px var(--body);letter-spacing:.2em;text-transform:uppercase;text-align:center"});
  const last = store.get("quiz-name") || "";
  const name = h("input", {class: "field", id: "jname", autocomplete: "nickname", maxlength: 30, value: last, enterkeyhint: "go", "aria-label": L("Nickname", "Takma ad")});
  const err = h("p", {class: "err", role: "alert", text: playerMsg || ""}); playerMsg = null;
  const btn = h("button", {class: "btn", type: "submit", text: L("Join", "Katıl")});
  const form = h("form", {class: "card", style: "display:flex;flex-direction:column;gap:14px", novalidate: true},
    h("div", null, h("label", {class: "lbl", for: "jcode", text: L("Room code", "Oda kodu")}), code),
    h("div", null, h("label", {class: "lbl", for: "jname", text: L("Your nickname", "Takma adın")}), name,
      h("p", {class: "help", style: "margin:6px 0 0", text: L("Shown on the big screen. No real name needed.", "Büyük ekranda görünür. Gerçek adın gerekmez.")})),
    err, btn);
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    const room = code.value.trim().toUpperCase(), nick = name.value.trim();
    if (room.length !== 5){ err.textContent = L("The room code has 5 characters.", "Oda kodu 5 karakter."); code.focus(); return; }
    if (!nick){ err.textContent = L("Pick a nickname.", "Bir takma ad seç."); name.focus(); return; }
    btn.disabled = true; err.textContent = "";
    try {
      const r = await call("join", {room, name: nick});
      store.set("quiz-name", nick);
      P = {api: API, room: r.room, id: r.id, token: r.token, name: r.name};
      store.set(K_PLAYER, P);
      sess.del(K_ROLE);
      history.replaceState(null, "", pageURL({room: r.room}));
      pst = r.state; pv = r.state.v;
      render(); startPlayer();
    } catch (e){ err.textContent = errText(e); btn.disabled = false; }
  });
  const hs = store.get(K_HOST);
  screenKey = "join"; screenUpdate = null;
  $("app").replaceChildren(h("div", {class: "ply"},
    h("h1", {text: L("Join the quiz", "Quize katıl")}),
    form,
    hs && hs.api === API ? h("a", {class: "linkish", href: pageURL({host: "1"}), text: L(`Back to the room you host (${hs.room})`, `Yönettiğin odaya dön (${hs.room})`)}) : null,
    h("a", {class: "linkish", href: pageURL({host: "1"}), text: L("Host a quiz →", "Quiz yönet →")})));
  setTimeout(() => (code.value.length === 5 ? name : code).focus(), 0);
}

function renderKicked(){
  screenKey = "kicked"; screenUpdate = null;
  $("app").replaceChildren(h("div", {class: "ply"}, h("div", {class: "card feedback"},
    h("p", {class: "verdict", text: L("You were removed", "Çıkarıldın")}),
    h("p", {class: "line", text: errText({code: "kicked"})}),
    h("button", {class: "btn", type: "button", text: L("Join again", "Tekrar katıl"), onclick: () => renderJoin("")}))));
}

function leaveRoom(){
  if (!confirm(L("Leave this quiz on this phone?", "Bu telefonda quizden çıkılsın mı?"))) return;
  stopLoop(); store.del(K_PLAYER); P = null; pst = null; pv = null;
  history.replaceState(null, "", pageURL({}));
  renderJoin("");
}

function meLine(){
  return h("p", {class: "me-tag"}, L("Playing as ", "Oyuncu: "), h("b", {text: pst.me.name}), " · ",
    h("button", {class: "linkish", type: "button", text: L("leave", "çık"), onclick: leaveRoom}));
}

function answerText(q, a){
  if (a == null) return "–";
  if (q.type === "choice" && Array.isArray(a)) return a.length ? a.map(i => LETTERS[i] || "?").join(", ") : L("nothing ticked", "hiçbiri");
  if (q.type === "choice") return (LETTERS[a] || "?") + " · " + (q.options[a] != null ? q.options[a] : "");
  if (q.type === "percent") return fmtPct(a);
  if (q.type === "number") return fmtNum(a) + (q.unit ? " " + q.unit : "");
  return String(a);
}

function renderPlayer(){
  if (!pst) return;
  const ph = pst.phase;
  if (ph === "lobby") return show("p-lobby", playerLobby);
  if (ph === "question") return show("p-q" + pst.question.i, playerQuestion);
  if (ph === "reveal" || ph === "board") return show("p-r" + pst.question.i + "-" + pst.v, playerFeedback);
  if (ph === "final") return show("p-final", playerFinal);
}

function playerLobby(){
  const n = h("span", {class: "num"});
  return {el: h("div", {class: "ply"},
    h("div", {class: "card feedback"},
      h("p", {class: "verdict", text: L("You're in!", "Odadasın!")}),
      h("p", {class: "ranknote", text: pst.me.name}),
      h("p", {class: "line"}, L("Waiting for the host to start. Players in the room: ", "Sunucunun başlatması bekleniyor. Odadaki oyuncu: "), n)),
    pst.title ? h("p", {class: "muted", style: "text-align:center", text: pst.title}) : null,
    meLine()),
  update(){ n.textContent = fmtInt(pst.players); }};
}

function playerQuestion(){
  const q = pst.question, qi = q.i;
  pend = null;
  const status = h("p", {class: "status", "aria-live": "polite"});
  const cur = () => (pend && pend.qi === qi && pend.state !== "saved" ? pend.value : pst.answer);
  let refresh = () => {};
  async function send(value){
    pend = {qi, value, state: "saving"}; upd();
    try {
      const r = await call("answer", {room: P.room, id: P.id, token: P.token, q: qi, answer: value});
      if (!pend || pend.qi !== qi) return;
      pend = {qi, value: r.answer, state: "saved"};
      pst.answer = r.answer;
    } catch (e){
      if (!pend || pend.qi !== qi) return;
      pend.state = "error"; pend.err = errText(e);
      if (e.code === "not_open" && loopNow) loopNow();
    }
    upd();
  }
  function upd(){
    refresh();
    status.className = "status";
    if (pend && pend.qi === qi && pend.state === "saving") status.textContent = L("Sending…", "Gönderiliyor…");
    else if (pend && pend.qi === qi && pend.state === "error"){ status.textContent = pend.err; status.className = "status err"; }
    else if (pst.answer != null){
      status.className = "status saved";
      status.textContent = (q.poll ? L("✓ Answer recorded: ", "✓ Cevap kaydedildi: ") : L("✓ Saved: ", "✓ Kaydedildi: ")) + answerText(q, pst.answer)
        + L(". You can change it until the host reveals the answer.", ". Cevap açıklanana kadar değiştirebilirsin.");
    } else status.textContent = q.poll || (q.type === "text" && q.open) ? L("Poll: no points, just answers on the big screen.", "Anket: puan yok, cevaplar büyük ekranda görünür.") : "";
  }

  let input, focus = null;
  if (q.type === "choice" && q.multi){
    let sel = new Set(Array.isArray(pst.answer) ? pst.answer : []);
    const btns = q.options.map((o, i) => h("button", {class: "choice multi", type: "button", "aria-pressed": "false",
      onclick: () => { if (sel.has(i)) sel.delete(i); else sel.add(i); paintSel(); }},
      h("span", {class: "opt-letter c" + i, text: LETTERS[i]}), h("span", {text: o})));
    const sendBtn = h("button", {class: "btn", type: "button", text: L("Send", "Gönder"), onclick: () => {
      if (!sel.size){ status.textContent = L("Tick at least one option.", "En az bir seçenek işaretle."); status.className = "status err"; return; }
      send([...sel].sort((a, b) => a - b)); }});
    const paintSel = () => btns.forEach((b, i) => b.setAttribute("aria-pressed", sel.has(i) ? "true" : "false"));
    input = h("div", {class: "choices", role: "group", "aria-label": L("Options (tick all that apply)", "Seçenekler (uyanların hepsini işaretle)")},
      h("p", {class: "help", text: L("Tick every option you think is right, then Send.", "Doğru olduğunu düşündüğün her seçeneği işaretle, sonra Gönder.")}), btns, sendBtn);
    refresh = () => { if (pend && pend.state === "saved" && Array.isArray(pend.value)) sel = new Set(pend.value); paintSel(); };
  } else if (q.type === "choice"){
    const btns = q.options.map((o, i) => h("button", {class: "choice", type: "button", "aria-pressed": "false", onclick: () => send(i)},
      h("span", {class: "opt-letter c" + i, text: LETTERS[i]}), h("span", {text: o})));
    input = h("div", {class: "choices", role: "group", "aria-label": L("Options", "Seçenekler")}, btns);
    refresh = () => { const c = cur(); btns.forEach((b, i) => b.setAttribute("aria-pressed", c === i ? "true" : "false")); };
  } else if (q.type === "text"){
    const f = h("input", {class: "field", type: "text", maxlength: 80, autocomplete: "off", enterkeyhint: "send", value: pst.answer != null ? pst.answer : "",
      "aria-label": L("Your answer", "Cevabın")});
    const form = h("form", {class: "answer-row", novalidate: true}, f, h("button", {class: "btn", type: "submit", text: L("Send", "Gönder")}));
    form.addEventListener("submit", ev => { ev.preventDefault(); const v = f.value.trim(); if (!v){ status.textContent = L("Type an answer first.", "Önce bir cevap yaz."); status.className = "status err"; return; } send(v); });
    input = form; focus = f;
  } else if (q.type === "number"){
    const f = h("input", {class: "field num", type: "text", inputmode: "decimal", autocomplete: "off", enterkeyhint: "send", value: pst.answer != null ? fmtNumRaw(pst.answer) : "",
      "aria-label": L("Your answer (a number)", "Cevabın (bir sayı)"), placeholder: L("a number", "bir sayı")});
    const form = h("form", {class: "answer-row", novalidate: true}, f, q.unit ? h("span", {class: "unit", text: q.unit}) : null, h("button", {class: "btn", type: "submit", text: L("Send", "Gönder")}));
    form.addEventListener("submit", ev => { ev.preventDefault(); const v = parseNum(f.value); if (v == null){ status.textContent = L("That is not a number (use , or . for decimals).", "Bu bir sayı değil (ondalık için , ya da . kullan)."); status.className = "status err"; return; } send(v); });
    input = form; focus = f;
  } else {
    const start = pst.answer != null ? pst.answer : 50;
    const big = h("div", {class: "big", "aria-hidden": "true"});
    const sl = h("input", {class: "slider", type: "range", min: 0, max: 100, step: 1, value: Math.round(start), "aria-label": L("Your answer in percent", "Yüzde olarak cevabın")});
    const box = h("input", {class: "field num", type: "text", inputmode: "decimal", autocomplete: "off", value: fmtNumRaw(start), "aria-label": L("Percent", "Yüzde"), style: "max-width:7em;text-align:center"});
    const paint = v => { big.textContent = fmtPct(v); sl.style.setProperty("--fill", Math.max(0, Math.min(100, v)) + "%"); };
    sl.addEventListener("input", () => { box.value = sl.value; paint(+sl.value); });
    box.addEventListener("input", () => { const v = parseNum(box.value); if (v != null && v >= 0 && v <= 100){ sl.value = Math.round(v); paint(v); } });
    paint(start);
    const form = h("form", {class: "pct", novalidate: true}, big, sl,
      h("div", {class: "answer-row"}, box, h("span", {class: "unit", text: "%"}), h("button", {class: "btn grow", type: "submit", text: L("Send", "Gönder")})));
    form.addEventListener("submit", ev => { ev.preventDefault(); const v = parseNum(box.value);
      if (v == null || v < 0 || v > 100){ status.textContent = L("Pick a number from 0 to 100.", "0 ile 100 arasında bir sayı seç."); status.className = "status err"; return; } send(v); });
    input = form;
  }
  return {el: h("div", {class: "ply"},
    h("p", {class: "qmeta", text: L(`Question ${qi + 1} of ${q.count}`, `Soru ${qi + 1} / ${q.count}`)}),
    markers(q),
    h("p", {class: "qtext", text: q.text}),
    input, status, meLine()),
  update: upd, focus};
}
function markers(q, full){   // small tags: anonymous / poll / several answers. full = the host's question (with answers)
  const t = [];
  const poll = full ? isPollQ(q) : (q.poll != null ? q.poll : q.type === "text" && q.open);
  if (q.anonymous) t.push(h("span", {class: "tag anon", title: L("Nobody sees who answered what, not even the host.", "Kimin ne cevap verdiğini kimse, sunucu bile görmez.")},
    L("Anonymous", "Anonim")));
  if (poll) t.push(h("span", {class: "tag", text: L("Poll · no points", "Anket · puansız")}));
  if (q.multi) t.push(h("span", {class: "tag", text: L("Several answers", "Birden fazla cevap")}));
  return t.length ? h("p", {class: "tags"}, t) : null;
}
function isPollQ(q){   // for the host's full question; players get q.poll from the server
  if (!q || q.poll != null) return !!(q && q.poll);
  if (q.type === "choice") return q.multi ? !(Array.isArray(q.correct) && q.correct.length) : q.correct == null;
  if (q.type === "text") return !(q.accept && q.accept.length);
  return q.answer == null;
}
function fmtNumRaw(x){ const s = String(x); return isTR() ? s.replace(".", ",") : s; }

function playerFeedback(){
  const q = pst.question, r = pst.result || {}, me = pst.me;
  const poll = !!(r.poll || r.open);
  const pctOf = n => (r.count ? fmtPct(Math.round(100 * n / r.count)) : "–");
  let cls = "", verdict, lines = [];
  if (poll){
    verdict = r.answered ? L("Answer recorded", "Cevabın kaydedildi") : L("No answer", "Cevap yok");
    lines.push(L("A poll: no points for anyone.", "Anket: kimseye puan yok."));
  }
  else if (!r.answered){ verdict = L("No answer", "Cevap yok"); cls = "no"; }
  else if (q.type === "choice" && q.multi){
    cls = r.points > 0 ? "ok" : "no";
    verdict = r.correct ? L("All correct!", "Hepsi doğru!") : r.points > 0 ? L("Partly right", "Kısmen doğru") : L("Not this time", "Bu sefer olmadı");
  }
  else if (q.type === "choice" || q.type === "text"){ cls = r.correct ? "ok" : "no"; verdict = r.correct ? L("Correct!", "Doğru!") : L("Not this time", "Bu sefer olmadı"); }
  else if (r.diff === 0){ cls = "ok"; verdict = L("Exact!", "Tam isabet!"); }
  else {
    cls = r.points > 0 ? "ok" : "no";
    verdict = q.type === "percent" ? L(`Off by ${fmtNum(r.diff)} percentage points`, `${fmtNum(r.diff)} yüzde puan uzaktın`)
      : L(`Off by ${fmtNum(r.diff)}${q.unit ? " " + q.unit : ""}`, `${fmtNum(r.diff)}${q.unit ? " " + q.unit : ""} uzaktın`);
  }
  let picks = null;
  if (q.type === "choice" && q.multi && r.answered){
    const good = new Set(Array.isArray(r.answer) ? r.answer : []);
    const mine = new Set(pst.answer || []);
    picks = h("ul", {class: "picks"}, q.options.map((o, i) => {
      if (!mine.has(i) && !(good.has(i) && !poll)) return null;
      const mark = poll ? "•" : mine.has(i) ? (good.has(i) ? "✓" : "✗") : "○";
      const note = poll ? (r.counts ? pctOf(r.counts[i]) : "") : mine.has(i) ? (good.has(i) ? L("right", "doğru") : L("wrong", "yanlış")) : L("missed", "atladın");
      return h("li", {class: poll ? "" : mine.has(i) ? (good.has(i) ? "ok" : "no") : "miss"},
        h("b", {text: mark}), h("span", {class: "opt-letter c" + i, text: LETTERS[i]}), h("span", {class: "grow", text: o}), h("small", {text: note}));
    }));
  } else if (r.answered) lines.push(h("span", null, L("Your answer: ", "Cevabın: "), h("b", {text: answerText(q, pst.answer)})));
  if (!poll && r.answer != null && !(q.type === "choice" && q.multi)) lines.push(h("span", null, L("Correct answer: ", "Doğru cevap: "), h("b", {text: answerText(q, r.answer)})));
  if (poll && r.answered && q.type === "choice" && !q.multi && r.counts) lines.push(L(`${pctOf(r.counts[pst.answer])} of the room picked the same.`, `Odanın ${pctOf(r.counts[pst.answer])} kadarı aynısını seçti.`));
  if (r.avg != null) lines.push(L("Room average: ", "Odanın ortalaması: ") + answerText(q, Math.round(r.avg * 10) / 10)
    + (poll && r.median != null ? L(" · median: ", " · medyan: ") + answerText(q, r.median) : ""));
  if (poll && r.answered && r.avg != null && (q.type === "number" || q.type === "percent"))
    lines.push(pst.answer > r.median ? L("You were above the median.", "Medyanın üstündeydin.") : pst.answer < r.median ? L("You were below the median.", "Medyanın altındaydın.") : L("You were exactly at the median.", "Tam medyandaydın."));
  return {el: h("div", {class: "ply"},
    h("p", {class: "qmeta", text: L(`Question ${q.i + 1} of ${q.count}`, `Soru ${q.i + 1} / ${q.count}`)}),
    markers(q),
    h("div", {class: "card feedback " + cls},
      h("p", {class: "verdict", text: verdict}),
      poll ? null : h("p", {class: "pts", text: "+" + fmtInt(r.points || 0)}),
      poll ? null : h("p", {class: "muted", style: "margin-top:-6px", text: L("points", "puan")}),
      picks,
      lines.map(x => h("p", {class: "line"}, x))),
    h("div", {class: "card feedback"},
      h("p", {class: "ranknote", text: ordOf(me.rank, me.of, me.tied)}),
      h("p", {class: "line", text: L("Total: ", "Toplam: ") + fmtInt(me.total) + L(" points", " puan")})),
    h("p", {class: "muted", style: "text-align:center", text: L("Next question coming up…", "Sıradaki soru geliyor…")}),
    meLine())};
}

function playerFinal(){
  const me = pst.me;
  return {el: h("div", {class: "ply"},
    h("h1", {text: L("Final ranking", "Final sıralaması")}),
    h("div", {class: "card feedback ok"},
      h("p", {class: "verdict", text: isTR() ? `${me.of} kişi içinde ${me.rank}. oldun` + (me.tied ? " (berabere)" : "") : `You finished ${HA.ord ? HA.ord(me.rank) : me.rank} of ${me.of}` + (me.tied ? " (tied)" : "")}),
      h("p", {class: "pts", text: fmtInt(me.total)}),
      h("p", {class: "muted", style: "margin-top:-6px", text: L("points", "puan")})),
    pst.podium && pst.podium.length ? h("div", {class: "card"},
      h("p", {class: "lbl", text: L("Podium", "Podyum")}),
      h("ol", {class: "podlist"}, pst.podium.map(p => h("li", null, h("b", {text: (isTR() ? p.rank + "." : (HA.ord ? HA.ord(p.rank) : p.rank))}), h("span", {text: p.name}), h("span", {class: "t", text: fmtInt(p.total)}))))) : null,
    h("p", {class: "muted", style: "text-align:center", text: L("Thanks for playing!", "Oynadığın için teşekkürler!")}),
    meLine())};
}

/* ====================================================================== HOST */
let H = null, hst = null, hv = null, busy = false, hostMsg = null, playersOpen = false;

function hostBoot(){
  const s = store.get(K_HOST);
  if (s && s.api === API && s.room && s.key){ H = s; startHost(); }
  else renderEditor();
}
function startHost(){
  loop(async () => {
    try {
      const r = await call("host", {room: H.room, key: H.key, v: hv});
      if (!r.same){ hv = r.v; hst = r; render(); }
    } catch (e){
      if (e instanceof ApiError && (e.code === "room_not_found" || e.code === "bad_key")){
        stopLoop(); store.del(K_HOST);
        hostMsg = L(`Room ${H.room} no longer exists on the server (it ended or expired).`, `${H.room} odası artık sunucuda yok (bitti ya da süresi doldu).`);
        H = null; hst = null; hv = null; renderEditor();
        return;
      }
      throw e;
    }
  });
}
async function act(action, extra){
  if (busy || !H) return;
  busy = true; document.querySelectorAll("[data-act]").forEach(b => { b.disabled = true; });
  try {
    const r = await call("action", Object.assign({room: H.room, key: H.key, action, phase: hst && hst.phase, qi: hst && hst.qi}, extra || {}));
    if (r.closed){ stopLoop(); store.del(K_HOST); H = null; hst = null; hv = null; busy = false; renderEditor(); return; }
    hv = r.v; hst = r;
  } catch (e){ alertMsg(errText(e)); }
  busy = false;
  document.querySelectorAll("[data-act]").forEach(b => { b.disabled = false; });
  render();
}
function alertMsg(t){ setNet(t); setTimeout(() => { if ($("net").textContent === t) setNet(null); }, 6000); }

function renderHost(){
  if (!hst) return;
  const ph = hst.phase;
  if (ph === "lobby") show("h-lobby", hostLobby);
  else if (ph === "question") show("h-q" + hst.qi, hostQuestion);
  else if (ph === "reveal") show("h-r" + hst.qi, hostReveal);
  else if (ph === "board") show("h-b" + hst.qi, hostBoard);
  else show("h-final", hostFinal);
  drawPlayersDialog();
}

function hostBar(){
  const n = h("span", {class: "num"});
  const bar = h("div", {class: "hbar"},
    h("span", {class: "code", title: L("Room code", "Oda kodu"), text: hst.room}),
    h("span", {class: "muted"}, n, " ", L("players", "oyuncu")),
    h("span", {class: "grow"}),
    h("button", {class: "btn ghost small", type: "button", text: L("Players", "Oyuncular"), onclick: () => { playersOpen = true; drawPlayersDialog(); }}),
    hst.phase !== "final" && hst.phase !== "lobby" ? h("button", {class: "btn danger small", type: "button", "data-act": "end", text: L("End quiz", "Quizi bitir"),
      onclick: () => { if (confirm(L("End the quiz now and show the final ranking?", "Quiz şimdi bitirilip final sıralaması gösterilsin mi?"))) act("end"); }}) : null);
  return {bar, update(){ n.textContent = fmtInt(hst.players.length); }};
}
function qLabel(q){ return {choice: L("Multiple choice", "Çoktan seçmeli"), text: L("Type the answer", "Cevabı yaz"), number: L("Guess the number", "Sayıyı tahmin et"), percent: L("Guess the percentage", "Yüzdeyi tahmin et")}[q.type]; }

function hostLobby(){
  const b = hostBar();
  const link = joinLink(hst.room);
  let qr;
  try { qr = HA.qr.svg(link); qr.setAttribute("aria-label", L("QR code to join: ", "Katılmak için QR kod: ") + link); }
  catch (e){ qr = h("p", {class: "muted", text: "QR"}); }
  const chips = h("div", {class: "chips"});
  const count = h("h2");
  const start = h("button", {class: "btn", type: "button", "data-act": "start", text: L("Start the quiz", "Quizi başlat"), onclick: () => act("start")});
  const el = h("div", {class: "stage"}, b.bar,
    h("div", {class: "lobby"},
      h("div", {class: "card joinbox"},
        h("p", {class: "lbl", text: L("Scan to join", "Katılmak için tara")}),
        h("div", {class: "qr"}, qr),
        h("p", {class: "url", text: shownLink(link)}),
        h("p", {class: "lbl", style: "margin-top:6px", text: L("Room code", "Oda kodu")}),
        h("div", {class: "bigcode", text: hst.room})),
      h("div", {class: "people"}, count, chips,
        h("div", {class: "controls", style: "margin-top:24px"}, start,
          h("button", {class: "btn ghost", type: "button", "data-act": "close", text: L("Cancel room", "Odayı iptal et"),
            onclick: () => { if (confirm(L("Close this room? Players will be sent out.", "Oda kapatılsın mı? Oyuncular çıkarılır."))) act("close"); }}),
          h("span", {class: "muted", text: L(`${hst.count} questions`, `${hst.count} soru`) + (hst.quiz.title ? " · " + hst.quiz.title : "")})))));
  return {el, update(){
    b.update();
    count.textContent = hst.players.length ? L(`${hst.players.length} joined`, `${hst.players.length} kişi katıldı`) : L("Waiting for players…", "Oyuncular bekleniyor…");
    const sorted = hst.players.slice().sort((x, y) => (x.id.slice(1) - y.id.slice(1)));
    chips.replaceChildren(...sorted.map(p => h("span", {class: "chip"}, h("span", {text: p.name}),
      h("button", {class: "x", type: "button", title: L("Remove", "Çıkar"), "aria-label": L("Remove ", "Çıkar: ") + p.name, text: "✕", onclick: () => kick(p)}))));
    start.disabled = busy || !hst.players.length;
  }};
}
function shownLink(link){ let t = link; try { t = decodeURIComponent(link); } catch (e) {} return t.replace(/^https?:\/\//, ""); }
function kick(p){ if (confirm(L(`Remove ${p.name} from the quiz?`, `${p.name} quizden çıkarılsın mı?`))) act("kick", {player: p.id}); }

function questionHead(q){
  return [h("p", {class: "qmeta", text: L(`Question ${hst.qi + 1} of ${hst.count}`, `Soru ${hst.qi + 1} / ${hst.count}`) + " · " + qLabel(q)}),
    markers(q, true),
    h("p", {class: "qtext", text: q.text})];
}
function hostQuestion(){
  const b = hostBar(), q = hst.quiz.questions[hst.qi], poll = isPollQ(q);
  const n = h("span", {class: "n"}), of = h("span", {class: "muted"}), bar = h("i");
  let body;
  if (q.type === "choice") body = [h("div", {class: "hopts"}, q.options.map((o, i) => h("div", {class: "hopt"}, h("span", {class: "opt-letter c" + i, text: LETTERS[i]}), h("span", {text: o})))),
    q.multi ? h("p", {class: "hint", text: L("Tick every option you think is right.", "Doğru olduğunu düşündüğün her seçeneği işaretle.")}) : null];
  else if (q.type === "percent") body = h("p", {class: "hint", text: L("Answer on your phone: 0 to 100%", "Telefonundan cevapla: %0 ile %100 arası")});
  else if (q.type === "number") body = h("p", {class: "hint", text: L("Answer on your phone with a number", "Telefonundan bir sayıyla cevapla") + (q.unit ? ` (${q.unit})` : "")});
  else body = h("p", {class: "hint", text: !poll ? L("Type your answer on your phone", "Cevabını telefonuna yaz") : L("Open question: type anything, no points", "Açık soru: istediğini yaz, puan yok")});
  const reveal = h("button", {class: "btn", type: "button", "data-act": "reveal", text: poll ? L("Show the answers", "Cevapları göster") : L("Reveal the answer", "Cevabı göster"), onclick: () => act("reveal")});
  return {el: h("div", {class: "stage hq"}, b.bar, questionHead(q), body,
    h("div", {class: "counter"}, n, of),
    h("div", {class: "progress"}, bar),
    h("div", {class: "controls"}, reveal, h("span", {class: "muted", text: L("Players can change their answer until you reveal.", "Oyuncular sen cevabı gösterene kadar değiştirebilir.")}))),
  update(){
    b.update();
    const tot = hst.players.length;
    n.textContent = fmtInt(hst.answered);
    of.textContent = L(` of ${tot} answered`, ` / ${tot} cevapladı`);
    bar.style.width = (tot ? 100 * hst.answered / tot : 0) + "%";
    reveal.disabled = busy;
  }};
}

// after a reveal: Leaderboard first, unless nothing could change (a poll): then Next first
function nextButtons(boardToo, nextFirst){
  const last = hst.qi + 1 >= hst.count;
  const board = boardToo ? h("button", {class: nextFirst ? "btn ghost" : "btn", type: "button", "data-act": "board", text: L("Leaderboard", "Puan tablosu"), onclick: () => act("board")}) : null;
  const next = h("button", {class: boardToo && !nextFirst ? "btn ghost" : "btn", type: "button", "data-act": "next", text: last ? L("Final ranking", "Final sıralaması") : L("Next question", "Sonraki soru"), onclick: () => act("next")});
  return h("div", {class: "controls"}, nextFirst ? [next, board] : [board, next],
    nextFirst && boardToo ? h("span", {class: "muted", text: L("A poll: the leaderboard did not change.", "Anket: puan tablosu değişmedi.")}) : null);
}

function hostReveal(){
  const b = hostBar(), q = hst.quiz.questions[hst.qi], s = hst.stats || {answered: 0};
  const poll = hst.scored === false || isPollQ(q), anon = !!q.anonymous;
  const pct = n => (s.answered ? fmtPct(Math.round(100 * n / s.answered)) : "–");
  let answerLine = null, dist;
  if (q.type === "choice"){
    const good = new Set(poll ? [] : q.multi ? q.correct : [q.correct]);
    const max = Math.max(1, ...s.counts);
    if (!poll) answerLine = h("p", {class: "answerbox"}, q.multi && good.size > 1 ? L("Answers: ", "Cevaplar: ") : L("Answer: ", "Cevap: "),
      h("span", {class: "ok", text: [...good].sort((x, y) => x - y).map(i => LETTERS[i] + " · " + q.options[i]).join(", ")}));
    dist = h("div", null, h("div", {class: "bars"}, q.options.map((o, i) => h("div", {class: "barrow" + (good.has(i) ? " ok" : "")},
      h("span", {class: "name"}, h("span", {class: "opt-letter c" + i, text: LETTERS[i]}), h("span", {text: (good.has(i) ? "✓ " : "") + o})),
      h("span", {class: "track"}, h("i", {style: `width:${100 * s.counts[i] / max}%`})),
      h("span", {class: "c", text: fmtInt(s.counts[i])}), h("span", {class: "c pc", text: pct(s.counts[i])})))),
      h("p", {class: "muted", style: "margin-top:10px", text: L(`${s.answered} answered`, `${s.answered} kişi cevapladı`)
        + (q.multi ? L(" · several answers allowed: % of players who ticked each", " · birden fazla seçilebilir: her seçeneği işaretleyenlerin yüzdesi") : "")}));
  } else if (q.type === "text"){
    if (!poll) answerLine = h("p", {class: "answerbox"}, L("Answer: ", "Cevap: "), h("span", {class: "ok", text: q.accept.join(" / ")}));
    const groups = (s.groups || []).slice(0, 40);
    dist = groups.length ? h("div", {class: "words"}, groups.map(g => h("span", {class: "word" + (g.correct ? " ok" : "")}, g.text, g.count > 1 ? h("small", {text: "×" + g.count}) : null)))
      : h("p", {class: "muted", text: L("No answers.", "Cevap yok.")});
  } else {
    const unit = q.type === "percent" ? null : q.unit;
    const fmtA = v => q.type === "percent" ? fmtPct(v) : fmtNum(v) + (unit ? " " + unit : "");
    if (!poll) answerLine = h("p", {class: "answerbox"}, L("Answer: ", "Cevap: "), h("span", {class: "ok", text: fmtA(q.answer)}));
    const bandArr = poll ? null : (hst.band || [q.answer - hst.tolerance, q.answer + hst.tolerance]);
    dist = h("div", null, histogram(q, s, bandArr, fmtA, poll),
      h("p", {class: "muted", text: L(`${s.answered} answers`, `${s.answered} cevap`) + (s.avg != null ? " · " + L("average ", "ortalama ") + fmtA(Math.round(s.avg * 10) / 10) + " · " + L("median ", "medyan ") + fmtA(s.median) : "")
        + (bandArr ? " · " + L("points from ", "puan aralığı ") + fmtA(bandArr[0]) + L(" to ", " – ") + fmtA(bandArr[1]) : "")}));
  }
  // names next to answers or points only when the question is neither a poll nor anonymous
  let side = null;
  if (!poll && !anon){
    const gains = hst.closest ? hst.closest.map(c => ({name: c.name, gained: c.gained, extra: q.type === "percent" ? fmtPct(c.guess) : fmtNum(c.guess)}))
      : hst.players.filter(p => p.gained > 0).sort((a, c) => c.gained - a.gained).slice(0, 5).map(p => ({name: p.name, gained: p.gained}));
    side = h("div", {class: "card"},
      h("p", {class: "lbl", text: hst.closest ? L("Closest guesses", "En yakın tahminler") : L("Points this round", "Bu turun puanları")}),
      gains.length ? h("ol", {class: "podlist"}, gains.map(g => h("li", null, h("span", {class: "grow", text: g.name}), g.extra ? h("span", {class: "muted", text: g.extra}) : null, h("span", {class: "t", text: "+" + fmtInt(g.gained)}))))
        : h("p", {class: "muted", text: L("Nobody scored on this one.", "Bu soruda kimse puan alamadı.")}));
  } else if (anon && !poll){
    side = h("div", {class: "card"}, h("p", {class: "lbl", text: L("Anonymous", "Anonim")}),
      h("p", {class: "muted", text: L("Points were given and are in the totals, but nobody's answer is shown with a name.", "Puanlar verildi ve toplama eklendi, ama kimsenin cevabı isimle gösterilmez.")}));
  }
  return {el: h("div", {class: "stage hq"}, b.bar, questionHead(q), answerLine,
    h("div", {class: side ? "two" : ""}, h("div", {class: "card"}, dist), side),
    q.note ? h("p", {class: "note", text: q.note}) : null,
    nextButtons(true, poll)),
  update: b.update};
}

function histogram(q, s, bandArr, fmtA, poll){
  const c = poll ? null : q.answer, guesses = s.guesses || [];
  let lo, hi;
  if (q.type === "percent"){ lo = 0; hi = 100; }
  else if (poll){
    lo = guesses.length ? guesses[0] : 0; hi = guesses.length ? guesses[guesses.length - 1] : 1;
    if (guesses.length > 4){ const q1 = guesses[Math.floor(guesses.length * .05)], q9 = guesses[Math.ceil(guesses.length * .95) - 1], w = (q9 - q1) || 1; lo = Math.max(lo, q1 - w); hi = Math.min(hi, q9 + w); }
    if (hi === lo){ lo -= 1; hi += 1; }
  } else {
    const w = bandArr[1] - bandArr[0];
    lo = bandArr[0] - w / 2; hi = bandArr[1] + w / 2;
    const inside = guesses.filter(g => g >= bandArr[0] - 1.5 * w && g <= bandArr[1] + 1.5 * w);   // stretch to most guesses, not to wild outliers
    if (inside.length){ lo = Math.min(lo, Math.min(...inside)); hi = Math.max(hi, Math.max(...inside)); }
    if (bandArr[0] >= 0 && lo < 0 && !guesses.some(g => g < 0)) lo = 0;   // no negative axis when nothing is negative
    if (hi === lo){ lo -= 1; hi += 1; }
  }
  const NB = 20, bins = new Array(NB).fill(0);
  let outside = 0;
  guesses.forEach(g => { if (g < lo || g > hi){ outside++; return; } bins[Math.min(NB - 1, Math.floor((g - lo) / (hi - lo) * NB))]++; });
  const max = Math.max(1, ...bins), pos = v => (100 * (v - lo) / (hi - lo));
  const zl = bandArr ? Math.max(0, pos(bandArr[0])) : 0, zr = bandArr ? Math.min(100, pos(bandArr[1])) : 0;
  const hist = h("div", {class: "hist"},
    bandArr ? h("div", {class: "zone", style: `left:${zl}%;width:${zr - zl}%`, title: L("scores points", "puan getiren aralık")}) : null,
    bins.map(n => h("div", {class: "bin", style: `height:${100 * n / max}%`, title: String(n)})),
    c != null ? h("div", {class: "mark", style: `left:${pos(c)}%`}, h("span", {text: "✓ " + fmtA(c)})) : null,
    s.avg != null && s.avg >= lo && s.avg <= hi ? h("div", {class: "mark avg", style: `left:${pos(s.avg)}%`}, h("span", {text: "⌀ " + fmtA(Math.round(s.avg * 10) / 10)})) : null);
  return h("div", null, h("div", {class: "hist-wrap"}, hist),
    h("div", {class: "axis"}, h("span", {text: fmtA(lo)}), h("span", {text: fmtA((lo + hi) / 2)}), h("span", {text: fmtA(hi)})),
    outside ? h("p", {class: "help", text: L(`${outside} guesses outside this range`, `${outside} tahmin bu aralığın dışında`)}) : null);
}

function hostBoard(){
  const b = hostBar(), top = hst.players.slice(0, 10);
  return {el: h("div", {class: "stage"}, b.bar,
    h("h1", {style: "font-size:2.2em", text: L("Leaderboard", "Puan tablosu")}),
    h("p", {class: "muted", text: L(`After question ${hst.qi + 1} of ${hst.count}`, `${hst.count} sorudan ${hst.qi + 1}. soru sonrası`)}),
    h("ol", {class: "board"}, top.map(p => h("li", null, h("span", {class: "r", text: p.rank + "."}), h("span", {class: "nm", text: p.name}),
      h("span", {class: "g", text: p.gained ? "+" + fmtInt(p.gained) : ""}), h("span", {class: "t", text: fmtInt(p.total)})))),
    hst.players.length > 10 ? h("p", {class: "muted", text: L(`…and ${hst.players.length - 10} more`, `…ve ${hst.players.length - 10} kişi daha`)}) : null,
    nextButtons(false)),
  update: b.update};
}

function hostFinal(){
  const b = hostBar(), ps = hst.players;
  const groups = [1, 2, 3].map(rank => ps.filter(p => p.rank === rank));
  const col = (i, cls) => groups[i].length ? h("div", {class: "pod " + cls},
    h("div", {class: "names", text: groups[i].map(p => p.name).join(", ")}),
    h("div", {class: "pts", text: fmtInt(groups[i][0].total) + L(" points", " puan")}),
    h("div", {class: "block"}, h("span", {text: String(i + 1)}))) : h("div");
  return {el: h("div", {class: "stage"}, b.bar,
    h("h1", {style: "font-size:2.4em;text-align:center", text: L("Final ranking", "Final sıralaması")}),
    ps.length ? h("div", {class: "podium"}, col(1, "p2"), col(0, "p1"), col(2, "p3")) : h("p", {class: "muted", text: L("Nobody played.", "Kimse oynamadı.")}),
    h("ol", {class: "fulllist card"}, ps.map(p => h("li", null, h("b", {class: "num", text: p.rank + "."}), h("span", {class: "nm", text: p.name}), h("span", {class: "t", text: fmtInt(p.total)})))),
    h("div", {class: "controls"},
      h("button", {class: "btn ghost", type: "button", "data-act": "close", text: L("Close the room and go back to the editor", "Odayı kapat, editöre dön"),
        onclick: () => { if (confirm(L("Close the room? The ranking disappears from the players' phones.", "Oda kapatılsın mı? Sıralama oyuncuların telefonlarından kaybolur."))) act("close"); }}))),
  update: b.update};
}

function drawPlayersDialog(){
  let d = $("pdlg");
  if (!playersOpen || !hst){ if (d) d.remove(); return; }
  const close = () => { playersOpen = false; drawPlayersDialog(); };
  if (!d){
    d = h("div", {class: "dlg", id: "pdlg", role: "dialog", "aria-modal": "true", "aria-label": L("Players", "Oyuncular"), onclick: ev => { if (ev.target === d) close(); }});
    d.addEventListener("keydown", ev => { if (ev.key === "Escape") close(); });
    document.body.append(d);
  }
  const inQ = hst.phase === "question";
  const list = hst.players.slice().sort((a, c) => a.name.localeCompare(c.name));
  d.replaceChildren(h("div", {class: "card"},
    h("div", {class: "row"}, h("h2", {class: "grow", text: L(`Players (${list.length})`, `Oyuncular (${list.length})`)}),
      h("button", {class: "btn ghost small", type: "button", text: L("Close", "Kapat"), onclick: close})),
    list.length ? h("ul", {class: "plist"}, list.map(p => h("li", null,
      h("span", {class: "nm", text: p.name}),
      inQ ? h("span", {class: p.answered ? "status saved" : "muted", text: p.answered ? L("answered", "cevapladı") : "…"}) : null,
      h("span", {class: "num muted", text: fmtInt(p.total)}),
      h("button", {class: "btn danger small", type: "button", text: L("Remove", "Çıkar"), onclick: () => kick(p)}))))
      : h("p", {class: "muted", text: L("No players yet.", "Henüz oyuncu yok.")})));
}

/* ====================================================================== EDITOR */
let draft = null, edErrors = null, serverOk = null;
const TYPE_NAMES = () => ({choice: L("Multiple choice", "Çoktan seçmeli"), text: L("Text answer", "Yazılı cevap"), number: L("Number", "Sayı"), percent: L("Percentage", "Yüzde")});

// every question has an id (never exported): it lets two people's edits of the same shared quiz be merged question by question
const newQid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
const goodQid = x => typeof x === "string" && /^[a-z0-9]{4,24}$/.test(x);
function blank(type){
  const id = newQid();
  if (type === "choice") return {id, type, text: "", options: ["", ""], correct: 0, corrects: [0], multi: false, poll: false, anonymous: false, note: ""};
  if (type === "text") return {id, type, text: "", accept: [], anonymous: false, note: ""};
  if (type === "number") return {id, type, text: "", answer: "", unit: "", tolerance: "", low: "", high: "", poll: false, anonymous: false, note: ""};
  return {id, type: "percent", text: "", answer: "", tolerance: "", low: "", high: "", poll: false, anonymous: false, note: ""};
}
function ensureIds(d){   // a draft from before ids, or with a duplicated id: give each question its own
  const seen = new Set();
  d.questions.forEach(q => { if (!goodQid(q.id) || seen.has(q.id)) q.id = newQid(); seen.add(q.id); });
  return d;
}
const str = v => (v == null ? "" : String(v));
function fromFile(obj){   // a quiz JSON (ours, old or new, or hand-written) -> editor draft
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.questions)) throw new Error(L("This file is not a quiz (no \"questions\" list).", "Bu dosya bir quiz değil (\"questions\" listesi yok)."));
  const qs = obj.questions.slice(0, 100).map(q => {
    const t = ["choice", "text", "number", "percent"].includes(q && q.type) ? q.type : "choice";
    const b = blank(t);
    b.text = String(q.text || ""); b.note = String(q.note || ""); b.anonymous = q.anonymous === true;
    if (t === "choice"){
      b.options = Array.isArray(q.options) ? q.options.slice(0, 6).map(String) : ["", ""]; while (b.options.length < 2) b.options.push("");
      const okI = i => Number.isInteger(i) && i >= 0 && i < b.options.length;
      b.multi = q.multi === true;
      if (b.multi){
        b.corrects = Array.isArray(q.correct) ? [...new Set(q.correct.filter(okI))].sort((x, y) => x - y) : okI(q.correct) ? [q.correct] : [];
        b.poll = !b.corrects.length; b.correct = b.corrects.length ? b.corrects[0] : 0;
      } else {
        b.poll = q.correct == null;
        b.correct = okI(q.correct) ? q.correct : 0; b.corrects = [b.correct];
      }
    }
    if (t === "text") b.accept = Array.isArray(q.accept) ? q.accept.map(String) : (typeof q.accept === "string" ? q.accept.split("\n") : []);
    if (t === "number" || t === "percent"){
      b.poll = q.answer == null || String(q.answer).trim() === "";
      b.answer = str(q.answer); b.tolerance = str(q.tolerance); b.low = str(q.low); b.high = str(q.high);
    }
    if (t === "number") b.unit = String(q.unit || "");
    return b;
  });
  return {title: String(obj.title || ""), questions: qs};
}
function toFile(d){   // editor draft -> quiz JSON (numbers as numbers; new fields only when used, so old quizzes export as before)
  const num = v => { const x = parseNum(v); return x == null ? v : x; };
  const has = v => v != null && String(v).trim() !== "";
  return {format: "calculating-love-quiz", version: 1, title: d.title, questions: d.questions.map(q => {
    const o = {type: q.type, text: q.text.trim()};
    if (q.type === "choice"){
      o.options = q.options.map(s => s.trim());
      if (q.multi){ o.multi = true; o.correct = q.poll ? [] : [...new Set(q.corrects || [])].sort((x, y) => x - y); }
      else if (!q.poll) o.correct = q.correct;
    }
    if (q.type === "text") o.accept = q.accept.map(s => s.trim()).filter(Boolean);
    if ((q.type === "number" || q.type === "percent") && !q.poll){
      o.answer = num(q.answer);
      if (has(q.tolerance)) o.tolerance = num(q.tolerance);
      if (has(q.low)) o.low = num(q.low);
      if (has(q.high)) o.high = num(q.high);
    }
    if (q.type === "number" && q.unit.trim()) o.unit = q.unit.trim();
    if (q.anonymous) o.anonymous = true;
    if (q.note && q.note.trim()) o.note = q.note.trim();
    return o;
  })};
}
function validate(d){
  const errs = {};
  const e = (i, m) => { (errs[i] = errs[i] || []).push(m); };
  const has = v => v != null && String(v).trim() !== "";
  if (!d.questions.length) errs.all = [L("Add at least one question.", "En az bir soru ekle.")];
  d.questions.forEach((q, i) => {
    if (!q.text.trim()) e(i, L("The question text is empty.", "Soru metni boş."));
    if (q.text.length > 400) e(i, L("The question is longer than 400 characters.", "Soru 400 karakterden uzun."));
    if (q.type === "choice"){
      if (q.options.some(o => !o.trim())) e(i, L("Fill in every option (or remove the empty ones).", "Her seçeneği doldur (ya da boş olanları sil)."));
      if (q.options.length < 2) e(i, L("At least 2 options.", "En az 2 seçenek."));
      if (q.multi && !q.poll && !(q.corrects || []).length) e(i, L("Tick at least one correct option (or make it a poll).", "En az bir doğru seçenek işaretle (ya da anket yap)."));
    }
    if ((q.type === "number" || q.type === "percent") && !q.poll){
      const pc = q.type === "percent", a = parseNum(q.answer);
      const inRange = v => !pc || (v >= 0 && v <= 100);
      if (a == null) e(i, L("The correct answer must be a number (or tick “no correct answer”).", "Doğru cevap bir sayı olmalı (ya da “doğru cevap yok”u işaretle)."));
      else if (!inRange(a)) e(i, L("The correct answer must be between 0 and 100.", "Doğru cevap 0 ile 100 arasında olmalı."));
      if (has(q.tolerance)){ const t = parseNum(q.tolerance); if (t == null || t <= 0) e(i, L("The tolerance must be a number above 0 (or empty for the default).", "Tolerans 0'dan büyük bir sayı olmalı (varsayılan için boş bırak).")); }
      if (has(q.low)){ const v = parseNum(q.low);
        if (v == null) e(i, L("The lowest scoring answer must be a number.", "Puan alan en düşük cevap bir sayı olmalı."));
        else if (!inRange(v)) e(i, L("The lowest scoring answer must be between 0 and 100.", "Puan alan en düşük cevap 0 ile 100 arasında olmalı."));
        else if (a != null && !(v < a)) e(i, L("The lowest scoring answer must be below the correct answer.", "Puan alan en düşük cevap doğru cevaptan küçük olmalı.")); }
      if (has(q.high)){ const v = parseNum(q.high);
        if (v == null) e(i, L("The highest scoring answer must be a number.", "Puan alan en yüksek cevap bir sayı olmalı."));
        else if (!inRange(v)) e(i, L("The highest scoring answer must be between 0 and 100.", "Puan alan en yüksek cevap 0 ile 100 arasında olmalı."));
        else if (a != null && !(v > a)) e(i, L("The highest scoring answer must be above the correct answer.", "Puan alan en yüksek cevap doğru cevaptan büyük olmalı.")); }
    }
  });
  return errs;
}
// features a quiz needs beyond a 1.0 server (same names as FEATURES in server/quiz_server.py)
function needs(file){
  const f = new Set();
  file.questions.forEach(q => {
    if (q.anonymous) f.add("anonymous");
    if (q.type === "choice" && q.multi) f.add("multi");
    if ((q.type === "choice" && (q.multi ? !(q.correct || []).length : q.correct == null)) || ((q.type === "number" || q.type === "percent") && q.answer == null)) f.add("poll");
    if (q.low != null || q.high != null) f.add("bounds");
  });
  return [...f];
}
const FEATURE_NAMES = () => ({anonymous: L("anonymous questions", "anonim sorular"), multi: L("several-answer questions", "çok cevaplı sorular"),
  poll: L("questions without a correct answer (polls)", "doğru cevabı olmayan sorular (anketler)"), bounds: L("lowest/highest scoring answers", "puan alan en düşük/en yüksek cevap")});
let serverInfo = null;
function saveDraft(){ store.set(K_DRAFT, draft); paintFile(); if (linked()) schedulePush(); }
// quizzes that ship with the site (quiz/*.json); the first one is what a new editor starts with
const SHIPPED = [{id: "calculating-love", file: "quiz/calculating-love.json"}, {id: "sample", file: "quiz/sample-quiz.json"}];
async function loadShipped(id){
  const s = SHIPPED.find(x => x.id === id);
  const r = await fetch(new URL(s.file, location.href).href, {cache: "no-store"});
  if (!r.ok) throw new Error("HTTP " + r.status);
  return fromFile(await r.json());
}
const loadSample = () => loadShipped("sample");

/* ---------- what the draft is: meta = {name: the saved quiz it is (or null), shipped: loaded untouched from quiz/, base: its
   content when it was last opened or saved}. Unsaved changes = the content differs from base. ---------- */
let meta = {name: null, shipped: false, base: null, sid: null, srev: 0, sbase: null, sname: null, sapi: null};
const canon = d => JSON.stringify(toFile(d));
const isDirty = () => !!draft && meta.base !== canon(draft);
const hasContent = d => !!d && d.questions.some(q => q.text.trim());
// replacing the draft would lose something: it has questions and is neither saved as it is nor an untouched shipped quiz
// (a draft linked to a shared quiz is safe once the server has it: then only changes not yet sent count)
const unsaved = () => linked() ? sDirty() : hasContent(draft) && (isDirty() || (!meta.name && !meta.shipped));
function setDraft(d, how){   // how.shared = a shared quiz from the server ({id, name, rev}): the draft is linked to it
  draft = ensureIds(d); edErrors = null; fileNote = null; sync.note = null;
  const sh = how && how.shared;
  meta = {name: (how && how.name) || null, shipped: !!(how && how.shipped), base: canon(d),
    sid: sh ? sh.id : null, srev: sh ? sh.rev : 0, sbase: sh ? dataOf(d) : null, sname: sh ? sh.name : null, sapi: sh ? API : null};
  sync.state = sh ? "ok" : "idle"; sync.at = sh ? Date.now() : 0;
  store.set(K_META, meta); saveDraft();
  if (sh) startPull();
}
function loadMeta(){
  const m = store.get(K_META), s = v => (typeof v === "string" ? v : null);
  meta = m && typeof m === "object" ? {name: s(m.name), shipped: !!m.shipped, base: s(m.base),
      sid: s(m.sid), srev: Number.isInteger(m.srev) ? m.srev : 0, sbase: s(m.sbase), sname: s(m.sname), sapi: s(m.sapi)}
    : {name: null, shipped: false, base: null, sid: null, srev: 0, sbase: null, sname: null, sapi: null};   // a draft from before saved quizzes existed: treated as unsaved
}

/* ---------- saved quizzes (localStorage "quiz-saved": [{name, savedAt, quiz}], newest first; quiz = the export JSON) ---------- */
const cleanName = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 120);
function savedList(){
  const l = store.get(K_SAVED);
  return Array.isArray(l) ? l.filter(x => x && typeof x.name === "string" && x.name && x.quiz && Array.isArray(x.quiz.questions)) : [];
}
function writeSaved(list){ try { localStorage.setItem(K_SAVED, JSON.stringify(list)); return true; } catch (e){ return false; } }
const fmtWhen = t => new Date(t).toLocaleString(isTR() ? "tr-TR" : "en-GB", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});
let fileNote = null;   // {text, cls}: the last save's result, shown in the file bar until the next edit
async function doSave(asNew){
  if (!draft || screenKey !== "editor" || $("qdlg")) return;
  if (linked()){ if (asNew) return shareNew(true); sync.state = sDirty() ? "saving" : sync.state; paintFile(); return pushNow(); }
  let name = cleanName(draft.title);
  if (asNew || !name){
    name = await askName(asNew ? L("Save as", "Farklı kaydet") : L("Save the quiz", "Quizi kaydet"), name || (meta.name || ""));
    if (name == null) return;
  }
  const list = savedList(), i = list.findIndex(x => x.name === name);
  if (i >= 0 && name !== meta.name && !(await ask(L(`There is already a saved quiz called “${name}”. Replace it with this one?`, `“${name}” adında kayıtlı bir quiz zaten var. Bununla değiştirilsin mi?`), L("Replace", "Değiştir"), true))) return;
  draft.title = name;
  const t = $("qtitle"); if (t) t.value = name;
  if (i >= 0) list.splice(i, 1);
  list.unshift({name, savedAt: Date.now(), quiz: toFile(draft)});
  if (!writeSaved(list)){ fileNote = {text: L("✗ Could not save: this browser's storage is full or switched off.", "✗ Kaydedilemedi: bu tarayıcının depolama alanı dolu ya da kapalı."), cls: "err"}; paintFile(); return; }
  meta = {name, shipped: false, base: canon(draft)}; store.set(K_META, meta);
  fileNote = {text: L(`✓ Saved “${name}” in this browser`, `✓ “${name}” bu tarayıcıya kaydedildi`), cls: "help status saved"};
  saveDraft();
  const ob = $("openlist"); if (ob) ob.textContent = openLabel();
}
const openLabel = () => L("Open…", "Aç…") + " (" + savedList().length + ")";
function paintFile(){
  const el = $("filestate"), sb = $("save");
  if (!el || !draft) return;
  paintShareButtons();
  if (linked()) return paintSync(el, sb);
  const dirty = isDirty();
  if (sb){ sb.textContent = L("Save", "Kaydet") + (dirty || !meta.name ? " •" : ""); sb.dataset.dirty = dirty ? "1" : "0"; }
  if (fileNote && !dirty){ el.className = fileNote.cls; el.textContent = fileNote.text; return; }
  fileNote = null;
  const s = meta.name ? savedList().find(x => x.name === meta.name) : null;
  if (meta.name && !dirty){ el.className = "help status saved"; el.textContent = L(`Open: “${meta.name}”, saved`, `Açık: “${meta.name}”, kaydedildi`) + (s ? " " + fmtWhen(s.savedAt) : ""); }
  else if (meta.name){ el.className = "help unsaved"; el.textContent = L(`Open: “${meta.name}” · unsaved changes`, `Açık: “${meta.name}” · kaydedilmemiş değişiklikler var`); }
  else if (meta.shipped && !dirty){ el.className = "help"; el.textContent = L("A quiz that ships with the site, not in your saved quizzes yet.", "Siteyle gelen bir quiz; henüz kayıtlı quizlerinde değil."); }
  else { el.className = "help unsaved"; el.textContent = L("Not saved yet · Save keeps it in this browser under its title.", "Henüz kaydedilmedi · Kaydet, quizi başlığıyla bu tarayıcıda saklar."); }
}

/* ---------- shared quizzes on the server (1.3): the draft is linked to one (meta.sid); every change is sent within a second,
   and the editor asks every few seconds whether someone else saved a newer revision. Two people's edits are merged question
   by question (by question id): a question changed here keeps this browser's version, one changed only there takes theirs;
   added questions are kept, deleted ones go. The merge base is the last revision this browser has seen (meta.sbase). ---------- */
const PUSH_MS = 600, PULL_MS = 3000;
const sync = {busy: false, timer: 0, pullTimer: 0, state: "idle", at: 0, note: null, fails: 0};
const dataOf = d => JSON.stringify({title: d.title, questions: d.questions});
const linked = () => !!(meta && meta.sid && meta.sapi === API);
const sDirty = () => linked() && !!draft && meta.sbase !== dataOf(draft);
const shareName = () => cleanName(draft.title) || meta.sname || L("Untitled quiz", "Başlıksız quiz");
function saveMeta(){ store.set(K_META, meta); }
function libOk(){ return !!(serverInfo && (serverInfo.features || []).includes("library")); }
async function needLibrary(){   // true if the server keeps shared quizzes; otherwise says why not
  if (!libOk()){ try { serverInfo = await call("health", undefined, 6000); } catch (e){ return errText(e); } }
  if (!libOk()) return L(`The quiz server is older than this page (version ${serverInfo.version || "?"}) and cannot keep shared quizzes. Update it to 1.3: copy the new server/ folder to the VPS and run "bash install.sh" again (server/README.md, "Updating the server").`,
    `Quiz sunucusu bu sayfadan eski (sürüm ${serverInfo.version || "?"}) ve ortak quiz saklayamıyor. 1.3'e güncelle: yeni server/ klasörünü VPS'e kopyala ve "bash install.sh" komutunu tekrar çalıştır (server/README.md, "Updating the server").`);
  return null;
}
function cleanData(x){   // a draft that came from the server, made safe for the editor (whoever wrote it)
  const o = x && typeof x === "object" ? x : {};
  const qs = (Array.isArray(o.questions) ? o.questions : []).slice(0, 100).map(q => {
    q = q && typeof q === "object" ? q : {};
    const b = Object.assign(blank(["choice", "text", "number", "percent"].includes(q.type) ? q.type : "choice"), q);
    b.type = ["choice", "text", "number", "percent"].includes(b.type) ? b.type : "choice";
    ["text", "note", "answer", "unit", "tolerance", "low", "high"].forEach(k => { if (k in b) b[k] = str(b[k]); });
    ["multi", "poll", "anonymous"].forEach(k => { if (k in b) b[k] = b[k] === true; });
    if (b.type === "choice"){
      b.options = Array.isArray(b.options) ? b.options.slice(0, 6).map(str) : ["", ""]; while (b.options.length < 2) b.options.push("");
      if (!Number.isInteger(b.correct) || b.correct < 0 || b.correct >= b.options.length) b.correct = 0;
      b.corrects = Array.isArray(b.corrects) ? b.corrects.filter(i => Number.isInteger(i) && i >= 0 && i < b.options.length) : [b.correct];
    }
    if (b.type === "text") b.accept = Array.isArray(b.accept) ? b.accept.map(str) : [];
    return b;
  });
  return ensureIds({title: str(o.title).slice(0, 120), questions: qs});
}
function mergeDrafts(base, mine, theirs){
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const ix = d => new Map(d.questions.map(q => [q.id, q]));
  const B = ix(base), M = ix(mine), T = ix(theirs);
  const keep = id => {
    const m = M.get(id), t = T.get(id), b = B.get(id);
    if (m && t) return b && same(m, b) ? t : m;            // changed here: mine; otherwise theirs
    if (m) return !b ? m : same(m, b) ? null : m;           // deleted there (kept if I changed it); or new here
    if (t) return !b ? t : same(t, b) ? null : t;           // deleted here (kept if they changed it); or new there
    return null;
  };
  const ids = d => d.questions.map(q => q.id);
  const moved = !same(ids(mine).filter(id => B.has(id)), ids(base).filter(id => M.has(id)));
  const first = moved ? ids(mine) : ids(theirs), second = moved ? ids(theirs) : ids(mine);
  const order = first.slice();
  second.forEach((id, k) => {   // the other side's new questions go after the question before them there
    if (order.includes(id)) return;
    let at = 0;
    for (let j = k - 1; j >= 0; j--){ const p = order.indexOf(second[j]); if (p >= 0){ at = p + 1; break; } }
    order.splice(at, 0, id);
  });
  return {title: mine.title !== base.title ? mine.title : theirs.title, questions: order.map(keep).filter(Boolean)};
}
function schedulePush(ms){
  if (ms === 0){ clearTimeout(sync.timer); sync.timer = 0; }
  if (!sync.timer) sync.timer = setTimeout(() => { sync.timer = 0; push(); }, ms == null ? PUSH_MS : ms);
}
function pushNow(){ schedulePush(0); }
async function push(){
  if (!linked() || !draft) return;
  if (sync.busy){ sync.again = true; return; }
  if (!sDirty()){ if (sync.state === "saving") { sync.state = "ok"; paintFile(); } return; }
  const sent = dataOf(draft), id = meta.sid;
  sync.busy = true; sync.again = false; if (sync.state !== "offline") sync.state = "saving"; paintFile();
  try {
    const r = await call("lib-save", {id, rev: meta.srev, name: shareName(), data: JSON.parse(sent)}, 15000);
    if (meta.sid === id){ meta.srev = r.rev; meta.sbase = sent; meta.sname = r.name; saveMeta(); }
    sync.state = "ok"; sync.at = Date.now(); sync.fails = 0;
  } catch (e){
    if (e.code === "conflict" && e.body && e.body.current && meta.sid === id){ sync.busy = false; takeRemote(e.body.current); sync.again = true; }
    else if (e.code === "lib_not_found" && meta.sid === id){ sync.busy = false; lostShared(); return; }
    else if (e.code === "bad_input" || e.code === "too_large"){ sync.state = "error"; sync.err = errText(e); }
    else { sync.state = "offline"; sync.fails++; sync.busy = false; paintFile(); schedulePush(Math.min(15000, 2000 * sync.fails)); return; }
  }
  sync.busy = false;
  if (sync.again || sDirty()){ sync.again = false; if (sDirty() && sync.state !== "error") schedulePush(); }
  paintFile();
}
function takeRemote(cur){   // cur = {id, name, rev, data}: a newer revision than meta.srev
  if (!linked() || cur.id !== meta.sid || !(cur.rev > meta.srev)) return;
  const theirs = cleanData(cur.data);
  let base = null; try { base = meta.sbase ? cleanData(JSON.parse(meta.sbase)) : null; } catch (e) {}
  const mine = draft, changedHere = meta.sbase !== dataOf(mine);
  const next = changedHere && base ? mergeDrafts(base, mine, theirs) : theirs;
  meta.srev = cur.rev; meta.sbase = dataOf(theirs); meta.sname = cur.name; saveMeta();
  sync.at = Date.now(); sync.note = L("updated with a teammate's changes", "bir ekip arkadaşının değişiklikleriyle güncellendi");
  if (dataOf(next) !== dataOf(mine)){ draft = next; store.set(K_DRAFT, draft); edErrors = null; redrawKeepFocus(); }
  if (sDirty()) schedulePush();
  paintFile();
}
function lostShared(){
  const n = meta.sname;
  meta.sid = null; meta.srev = 0; meta.sbase = null; meta.sapi = null; saveMeta(); stopPull();
  sync.state = "idle";
  hostMsg = L(`“${n}” is no longer on the server (someone deleted it). Your copy is still here: “Save on server” shares it again.`,
    `“${n}” artık sunucuda yok (biri sildi). Kopyan hâlâ burada: “Sunucuya kaydet” onu yeniden paylaşır.`);
  redrawKeepFocus();
}
function stopPull(){ clearTimeout(sync.pullTimer); sync.pullTimer = 0; }
function startPull(ms){ stopPull(); sync.pullTimer = setTimeout(pull, ms == null ? PULL_MS : ms); }
async function pull(){
  stopPull();
  if (screenKey !== "editor" || !linked()) return;
  if (!document.hidden && !sync.busy){
    const id = meta.sid;
    try {
      const r = await call("lib-get", {id, rev: meta.srev}, 8000);
      if (!r.same && meta.sid === id && !sync.busy) takeRemote(r);
      if (sync.state === "offline"){ sync.state = "ok"; sync.fails = 0; if (sDirty()) pushNow(); paintFile(); }
    } catch (e){
      if (e.code === "lib_not_found" && meta.sid === id) return lostShared();
      if (e instanceof ApiError && e.retry && sync.state !== "offline"){ sync.state = "offline"; paintFile(); }
    }
  }
  if (screenKey === "editor" && linked()) startPull();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && screenKey === "editor" && linked()) startPull(0); });
window.addEventListener("pagehide", () => { if (sDirty() && navigator.sendBeacon){   // a last save when the tab closes (text/plain: no preflight)
  try { navigator.sendBeacon(API + "/api/lib-save", new Blob([JSON.stringify({id: meta.sid, rev: meta.srev, name: shareName(), data: JSON.parse(dataOf(draft))})], {type: "text/plain;charset=UTF-8"})); } catch (e) {}
} });
function redrawKeepFocus(){   // rebuild the editor without losing the field the person is typing in
  if (screenKey !== "editor") return;
  const a = document.activeElement; let f = null;
  if (a && a.id && $("app").contains(a)){
    const card = a.closest(".qcard");
    f = {id: a.id, qid: card ? card.dataset.qid : null, i: card ? card.dataset.i : null, s: a.selectionStart, e: a.selectionEnd};
  }
  const y = window.scrollY;
  drawEditor();
  window.scrollTo(0, y);
  if (!f) return;
  let id = f.id;
  if (f.qid){ const j = draft.questions.findIndex(q => q.id === f.qid); if (j < 0) return; id = "q" + j + f.id.slice(("q" + f.i).length); }
  const el = $(id);
  if (el){ el.focus({preventScroll: true}); try { if (f.s != null) el.setSelectionRange(f.s, f.e); } catch (e) {} }
}
function paintSync(el, sb){
  const dirty = sDirty(), n = meta.sname || shareName();
  if (sb){ sb.textContent = L("Save", "Kaydet") + (dirty ? " •" : ""); sb.dataset.dirty = dirty ? "1" : "0"; }
  if (sync.state === "offline"){ el.className = "err"; el.textContent = L(`✗ Can't reach the quiz server. Your changes to “${n}” are kept in this browser and will be saved on the server when it's back.`, `✗ Quiz sunucusuna ulaşılamıyor. “${n}” üzerindeki değişikliklerin bu tarayıcıda tutuluyor; sunucu geri gelince oraya kaydedilecek.`); return; }
  if (sync.state === "error"){ el.className = "err"; el.textContent = L("✗ The server did not take the last change: ", "✗ Sunucu son değişikliği kabul etmedi: ") + (sync.err || ""); return; }
  el.className = dirty ? "help unsaved" : "help status saved";
  el.textContent = dirty ? L(`☁ Shared on the server: “${n}” · saving…`, `☁ Sunucuda ortak: “${n}” · kaydediliyor…`)
    : L(`☁ Shared on the server: “${n}” · every change is saved`, `☁ Sunucuda ortak: “${n}” · her değişiklik kaydediliyor`)
      + (sync.at ? L(" · synced ", " · eşitlendi ") + new Date(sync.at).toLocaleTimeString(isTR() ? "tr-TR" : "en-GB", {hour: "2-digit", minute: "2-digit", second: "2-digit"}) : "")
      + (sync.note ? " · " + sync.note : "");
}
function paintShareButtons(){
  const on = linked();
  const a = $("share"), b = $("sharelink"), c = $("unshare");
  if (a) a.hidden = on;
  if (b) b.hidden = !on;
  if (c) c.hidden = !on;
  const sa = $("saveas"); if (sa) sa.textContent = on ? L("Save a copy…", "Kopya kaydet…") : L("Save as…", "Farklı kaydet…");
}
const shareURL = id => { const u = pageBase(); u.searchParams.set("host", "1"); u.searchParams.set("quiz", id);
  if (PARAM_API && PARAM_API !== DEFAULT_API) u.searchParams.set("api", PARAM_API); return u.href; };
async function shareNew(copy){   // puts the quiz in the editor on the server as a new shared quiz and links the editor to it
  if (!draft || $("qdlg")) return;
  const why = await needLibrary();
  if (why){ fileNote = null; const el = $("filestate"); if (el){ el.className = "err"; el.textContent = why; } return; }
  const name = await askName(copy ? L("Save a copy on the server", "Sunucuya bir kopya kaydet") : L("Save on the server", "Sunucuya kaydet"),
    copy ? cleanName(shareName() + L(" (copy)", " (kopya)")) : shareName(),
    L("Everyone with the link (and everyone who opens the editor's Open… list) sees and edits this quiz.", "Linke sahip herkes (ve editörün Aç… listesini açan herkes) bu quizi görür ve düzenler."));
  if (name == null) return;
  draft.title = name; const t = $("qtitle"); if (t) t.value = name;
  const d = ensureIds(JSON.parse(dataOf(draft)));
  try {
    const r = await call("lib-save", {name, data: d}, 15000);
    setDraft(d, {shared: r});
    drawEditor();
    showLink("share", shareURL(r.id), name);
  } catch (e){ const el = $("filestate"); if (el){ el.className = "err"; el.textContent = errText(e); } }
}
async function openShared(id, quiet){   // loads a shared quiz into the editor (asks first if that would lose something)
  let r;
  try { r = await call("lib-get", {id}, 10000); }
  catch (e){
    if (!quiet){ hostMsg = e.code === "lib_not_found" ? L("That shared quiz is not on the server (it may have been deleted).", "O ortak quiz sunucuda yok (silinmiş olabilir).")
      : L("Could not open the shared quiz: ", "Ortak quiz açılamadı: ") + errText(e); drawEditor(); }
    return false;
  }
  if (linked() && meta.sid === r.id){ takeRemote(r); startPull(); return true; }
  if (unsaved()){
    if (quiet) return false;
    drawEditor();
    if (!(await ask(L(`Open the shared quiz “${r.name}”? The quiz in the editor has unsaved changes; they will be lost.`, `“${r.name}” ortak quizi açılsın mı? Editördeki quizde kaydedilmemiş değişiklikler var; kaybolacaklar.`), L("Open", "Aç"), true))) return false;
  }
  setDraft(cleanData(r.data), {shared: r});
  sync.at = Date.now();
  drawEditor(); if (!quiet) window.scrollTo(0, 0);
  return true;
}
async function autoShared(){   // a fresh editor (or one with an untouched shipped quiz) opens the team's latest shared quiz
  if (linked() || !draft || !(meta.shipped && !isDirty()) || !libOk()) return;
  let l; try { l = await call("lib-list", {}, 8000); } catch (e){ return; }
  const x = l.quizzes && l.quizzes[0];
  if (!x || linked() || !(meta.shipped && !isDirty()) || screenKey !== "editor" || $("qdlg")) return;
  if (await openShared(x.id, true)){
    hostMsg = L(`Opened the shared quiz “${x.name}”, the last one changed on the server. Open… lists the others.`, `Sunucuda en son değişen ortak quiz “${x.name}” açıldı. Diğerleri Aç… listesinde.`);
    drawEditor();
  }
}
function unshare(){
  meta.sid = null; meta.srev = 0; meta.sbase = null; meta.sapi = null; meta.name = null; meta.shipped = false; meta.base = canon(draft); saveMeta(); stopPull();
  sync.state = "idle"; sync.note = null;
  fileNote = {text: L("Disconnected: this copy is only in this browser now. Changes are no longer sent to the server.", "Bağlantı kesildi: bu kopya artık yalnızca bu tarayıcıda. Değişiklikler artık sunucuya gönderilmiyor."), cls: "help"};
  paintFile();
}

/* ---------- in-page dialogs (never window.confirm / prompt) ---------- */
function modal(label, body, onCancel){
  const old = $("qdlg"); if (old && old._cancel) old._cancel();
  const prev = document.activeElement;
  const d = h("div", {class: "dlg", id: "qdlg", role: "dialog", "aria-modal": "true", "aria-label": label});
  const onKey = ev => { if (ev.key === "Escape"){ ev.stopPropagation(); d._cancel(); } };   // also when focus fell back to the page
  const close = () => { d.remove(); document.removeEventListener("keydown", onKey, true); if (prev && prev.focus && document.contains(prev)) { try { prev.focus(); } catch (e) {} } };
  d._cancel = () => { close(); if (onCancel) onCancel(); };
  d.addEventListener("click", ev => { if (ev.target === d) d._cancel(); });
  document.addEventListener("keydown", onKey, true);
  d.append(h("div", {class: "card"}, body));
  document.body.append(d);
  return {el: d, close};
}
function ask(message, okText, danger){
  return new Promise(res => {
    let m;
    const yes = h("button", {class: danger ? "btn danger" : "btn", type: "button", "data-dlg": "ok", text: okText || L("OK", "Tamam"), onclick: () => { m.close(); res(true); }});
    const no = h("button", {class: "btn ghost", type: "button", "data-dlg": "cancel", text: L("Cancel", "Vazgeç"), onclick: () => { m.close(); res(false); }});
    m = modal(okText || "", h("div", {class: "dlgbody"}, h("p", {class: "dlgmsg", text: message}), h("div", {class: "row"}, yes, no)), () => res(false));
    setTimeout(() => no.focus(), 0);
  });
}
function askName(title, initial, help){
  return new Promise(res => {
    let m;
    const f = h("input", {class: "field", id: "dlgname", maxlength: 120, value: initial || "", autocomplete: "off", enterkeyhint: "done"});
    const err = h("p", {class: "err", role: "alert"});
    const form = h("form", {class: "dlgbody", novalidate: true},
      h("h2", {text: title}),
      h("div", null, h("label", {class: "lbl", for: "dlgname", text: L("Name (also the quiz title)", "Ad (aynı zamanda quizin başlığı)")}), f),
      help ? h("p", {class: "help", text: help}) : null,
      err,
      h("div", {class: "row"}, h("button", {class: "btn", type: "submit", "data-dlg": "ok", text: L("Save", "Kaydet")}),
        h("button", {class: "btn ghost", type: "button", "data-dlg": "cancel", text: L("Cancel", "Vazgeç"), onclick: () => { m.close(); res(null); }})));
    form.addEventListener("submit", ev => {
      ev.preventDefault();
      const n = cleanName(f.value);
      if (!n){ err.textContent = L("Give the quiz a name.", "Quize bir ad ver."); f.focus(); return; }
      m.close(); res(n);
    });
    m = modal(title, form, () => res(null));
    setTimeout(() => { f.focus(); f.select(); }, 0);
  });
}

/* ---------- links: the quiz JSON, deflate-raw compressed ("z.") or plain ("b."), base64url, in the address's #hash
   (the part after # never reaches GitHub's or any other server) ---------- */
const LINK_MAX = 400000, JSON_MAX = 256 * 1024;   // the quiz JSON at most 256 KB, as the server's limit for a new room
class LinkError extends Error { constructor(code, detail){ super(code); this.code = code; this.detail = detail; } }
function b64uEncode(bytes){
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64uDecode(s){
  if (!/^[A-Za-z0-9_-]+$/.test(s) || s.length % 4 === 1) throw new LinkError("broken");
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
async function packQuiz(file){
  const bytes = new TextEncoder().encode(JSON.stringify({title: file.title, questions: file.questions}));
  if (typeof CompressionStream === "function"){
    try {
      const z = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
      return "z." + b64uEncode(new Uint8Array(z));
    } catch (e) {}   // a browser without "deflate-raw": plain below
  }
  return "b." + b64uEncode(bytes);
}
async function unpackQuiz(data){
  if (typeof data !== "string" || !data) throw new LinkError("broken");
  if (data.length > LINK_MAX) throw new LinkError("too_large");
  const m = /^([zb])\.([A-Za-z0-9_-]+)$/.exec(data);
  if (!m) throw new LinkError("broken");
  let bytes = b64uDecode(m[2]);
  if (m[1] === "z"){
    let ds;
    try { ds = new DecompressionStream("deflate-raw"); } catch (e){ throw new LinkError("old_browser"); }
    const rd = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const parts = []; let n = 0;
    try {
      for (;;){
        const {done, value} = await rd.read();
        if (done) break;
        n += value.length;
        if (n > JSON_MAX){ rd.cancel().catch(() => {}); throw new LinkError("too_large"); }
        parts.push(value);
      }
    } catch (e){ throw e instanceof LinkError ? e : new LinkError("broken"); }
    bytes = new Uint8Array(n); let o = 0;
    parts.forEach(p => { bytes.set(p, o); o += p.length; });
  } else if (bytes.length > JSON_MAX) throw new LinkError("too_large");
  let obj;
  try { obj = JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(bytes)); } catch (e){ throw new LinkError("broken"); }
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || !Array.isArray(obj.questions)) throw new LinkError("broken");
  return obj;
}
function linkErrText(e){
  switch (e && e.code){
    case "too_large": return L("The quiz in this link is too large.", "Bu linkteki quiz çok büyük.");
    case "old_browser": return L("This browser is too old to open this link. Try a current Chrome, Safari or Firefox.", "Bu tarayıcı bu linki açamayacak kadar eski. Güncel bir Chrome, Safari ya da Firefox dene.");
    case "bad_quiz": case "bad_input": return L("The quiz in this link has a problem: ", "Bu linkteki quizde bir sorun var: ") + e.message;
    default: return L("This link is broken or incomplete (maybe it was cut off when it was copied).", "Bu link bozuk ya da eksik (kopyalanırken kesilmiş olabilir).");
  }
}
function pageBase(){ const u = new URL(location.href); u.search = ""; u.hash = ""; return u; }
const demoURL = data => pageBase().href + "#demo=" + data;
function editURL(data){
  const u = pageBase(); u.searchParams.set("host", "1");
  if (PARAM_API && PARAM_API !== DEFAULT_API) u.searchParams.set("api", PARAM_API);
  return u.href + "#q=" + data;
}
function showLink(kind, url, name){
  const demo = kind === "demo", share = kind === "share";
  const label = demo ? L("Demo link", "Deneme linki") : share ? L("Share link", "Paylaşım linki") : L("Edit link", "Düzenleme linki");
  const f = h("input", {class: "field", id: "linkfield", readonly: true, value: url, "aria-label": L("Link", "Link"), style: "font-size:16px"});
  const st = h("p", {class: "help", id: "linkstatus", role: "status"});
  const copy = async () => {
    let done = false;
    try { if (navigator.clipboard && window.isSecureContext){ await navigator.clipboard.writeText(url); done = true; } } catch (e) {}
    if (!done){ try { f.focus(); f.select(); done = document.execCommand("copy"); } catch (e) {} }
    st.className = done ? "help status saved" : "help";
    st.textContent = done ? L("✓ Copied. Paste it anywhere: a message, a mail, a note.", "✓ Kopyalandı. İstediğin yere yapıştır: mesaj, e-posta, not.")
      : L("Select the link above and copy it.", "Yukarıdaki linki seçip kopyala.");
  };
  let m;
  m = modal(label, h("div", {class: "dlgbody"},
    h("h2", {text: label + (name ? " · " + name : "")}),
    h("p", {class: "muted", text: share
      ? L("Send this link to the people you work with. It opens this quiz in their editor; everyone's changes are saved on the quiz server and show up in the others' editors within a few seconds.",
          "Bu linki birlikte çalıştığın kişilere gönder. Quiz onların editöründe açılır; herkesin değişiklikleri quiz sunucusuna kaydedilir ve birkaç saniye içinde diğerlerinin editöründe görünür.")
      : demo
      ? L("Anyone with this link can play the quiz alone in their browser, right away, without a room or a server. The link contains the questions and the answers (anyone can read them): use it for practice, not for the live competition.",
          "Bu linke sahip herkes quizi tarayıcısında, hemen, oda ya da sunucu olmadan tek başına oynayabilir. Link soruları ve cevapları içerir (herkes okuyabilir): canlı yarışma için değil, pratik için kullan.")
      : L("Open this link on another device (or send it to yourself) to edit this exact quiz there, then Save it in that browser. It contains the whole quiz, answers included.",
          "Bu linki başka bir cihazda aç (ya da kendine gönder): bu quiz orada düzenlemeye hazır açılır, sonra o tarayıcıda Kaydet. Link, cevaplar dahil quizin tamamını içerir.")}),
    f,
    share ? null : h("p", {class: "help", text: L(`${fmtInt(url.length)} characters`, `${fmtInt(url.length)} karakter`)}),
    h("div", {class: "row"},
      h("button", {class: "btn", type: "button", id: "linkcopy", text: L("Copy", "Kopyala"), onclick: copy}),
      h("a", {class: "btn ghost", id: "linkopen", href: url, target: "_blank", rel: "noopener", text: demo ? L("Try it ↗", "Dene ↗") : L("Open ↗", "Aç ↗")}),
      h("button", {class: "btn ghost", type: "button", text: L("Close", "Kapat"), onclick: () => m.close()})),
    st));
  copy();
}
async function demoLinkFor(file){   // the quiz must pass the server's checks: a demo plays exactly what a room would
  HA.quizScore.validateQuiz(file);
  return demoURL(await packQuiz(file));
}
async function copyDemoLink(out){
  edErrors = validate(draft);
  if (Object.keys(edErrors).length){ drawEditor(); const n = $("filestate"); if (n){ n.className = "err"; n.textContent = L("Fix the marked questions first: a demo needs a complete quiz.", "Önce işaretli soruları düzelt: deneme için quiz eksiksiz olmalı."); }
    const first = document.querySelector(".qerr"); if (first) first.scrollIntoView({block: "center"}); return; }
  edErrors = null;
  try { showLink("demo", await demoLinkFor(toFile(draft)), cleanName(draft.title)); }
  catch (e){ if (out){ out.className = "err"; out.textContent = linkErrText(e.code === "bad_quiz" || e.code === "bad_input" ? e : {code: "broken"}); } }
}
async function copyEditLink(){ showLink("edit", editURL(await packQuiz(toFile(draft))), cleanName(draft.title)); }

/* ---------- the Open list ---------- */
function openList(){
  const ul = h("ul", {class: "slist", id: "savedlist"});
  const sul = h("ul", {class: "slist", id: "sharedlist"}, h("li", {class: "muted", text: L("Asking the server…", "Sunucuya soruluyor…")}));
  let m;
  const drawShared = async () => {
    const why = await needLibrary();
    if (why){ sul.replaceChildren(h("li", {class: "muted", text: why})); return; }
    let l; try { l = await call("lib-list", {}, 8000); } catch (e){ sul.replaceChildren(h("li", {class: "muted", text: errText(e)})); return; }
    const qs = l.quizzes || [];
    sul.replaceChildren(...(qs.length ? qs.map(x => {
      const li = h("li", {"data-id": x.id});
      const here = linked() && meta.sid === x.id;
      const info = h("div", {class: "grow sinfo"}, h("b", {class: "sname", text: x.name}),
        h("span", {class: "muted", text: L(`${x.count} questions · changed ${fmtWhen(x.updated * 1000)}`, `${x.count} soru · ${fmtWhen(x.updated * 1000)} değişti`) + (here ? L(" · open now", " · şu an açık") : "")}));
      const msg = h("p", {class: "err", role: "alert", hidden: true});
      const buttons = h("div", {class: "row"},
        h("button", {class: "btn small", type: "button", "data-s": "sopen", text: L("Open", "Aç"), onclick: () => { m.close(); openShared(x.id); }}),
        h("button", {class: "btn ghost small", type: "button", "data-s": "slink", text: L("Link", "Link"), onclick: () => { m.close(); showLink("share", shareURL(x.id), x.name); }}),
        h("button", {class: "btn danger small", type: "button", "data-s": "sdel", text: L("Delete", "Sil"), onclick: () => {
          buttons.replaceChildren(h("span", {class: "dlgmsg", text: L(`Delete “${x.name}” from the server, for everyone?`, `“${x.name}” sunucudan, herkes için silinsin mi?`)}),
            h("button", {class: "btn danger small", type: "button", "data-s": "sdel-yes", text: L("Delete", "Sil"), onclick: async () => {
              try { await call("lib-delete", {id: x.id}, 8000); } catch (e){ if (e.code !== "lib_not_found"){ msg.hidden = false; msg.textContent = errText(e); return; } }
              if (linked() && meta.sid === x.id) unshare();
              drawShared(); }}),
            h("button", {class: "btn ghost small", type: "button", "data-s": "sdel-no", text: L("Keep", "Tut"), onclick: drawShared}));
          const y = buttons.querySelector("[data-s=sdel-no]"); if (y) y.focus(); }}));
      li.append(info, buttons, msg);
      return li;
    }) : [h("li", {class: "muted", text: L("No shared quizzes yet. “Save on server” puts the quiz in the editor there.", "Henüz ortak quiz yok. “Sunucuya kaydet”, editördeki quizi oraya koyar.")})]));
  };
  const draw = () => {
    const list = savedList();
    ul.replaceChildren(...(list.length ? list.map(x => {
      const li = h("li", {"data-name": x.name});
      const info = h("div", {class: "grow sinfo"}, h("b", {class: "sname", text: x.name}),
        h("span", {class: "muted", text: L(`${x.quiz.questions.length} questions · saved ${fmtWhen(x.savedAt)}`, `${x.quiz.questions.length} soru · ${fmtWhen(x.savedAt)} kaydedildi`)
          + (x.name === meta.name ? L(" · open now", " · şu an açık") : "")}));
      const msg = h("p", {class: "err", role: "alert", hidden: true});
      const buttons = h("div", {class: "row"},
        h("button", {class: "btn small", type: "button", "data-s": "open", text: L("Open", "Aç"), onclick: () => openSaved(x, m)}),
        h("button", {class: "btn ghost small", type: "button", "data-s": "demo", text: L("Demo link", "Deneme linki"), onclick: async () => {
          try { const url = await demoLinkFor(x.quiz); m.close(); showLink("demo", url, x.name); }
          catch (e){ msg.hidden = false; msg.textContent = linkErrText(e.code === "bad_quiz" || e.code === "bad_input" ? e : {code: "broken"}); } }}),
        h("button", {class: "btn danger small", type: "button", "data-s": "del", text: L("Delete", "Sil"), onclick: () => {
          buttons.replaceChildren(h("span", {class: "dlgmsg", text: L(`Delete “${x.name}” from this browser?`, `“${x.name}” bu tarayıcıdan silinsin mi?`)}),
            h("button", {class: "btn danger small", type: "button", "data-s": "del-yes", text: L("Delete", "Sil"), onclick: () => {
              writeSaved(savedList().filter(y => y.name !== x.name));
              if (meta.name === x.name){ meta.name = null; store.set(K_META, meta); }
              draw(); paintFile(); const ob = $("openlist"); if (ob) ob.textContent = openLabel(); }}),
            h("button", {class: "btn ghost small", type: "button", "data-s": "del-no", text: L("Keep", "Tut"), onclick: draw}));
          const y = buttons.querySelector("[data-s=del-no]"); if (y) y.focus(); }}));
      li.append(info, buttons, msg);
      return li;
    }) : [h("li", {class: "muted", text: L("No saved quizzes yet. “Save” keeps the quiz in the editor here, in this browser.", "Henüz kayıtlı quiz yok. “Kaydet”, editördeki quizi burada, bu tarayıcıda saklar.")})]));
  };
  draw();
  m = modal(L("Saved quizzes", "Kayıtlı quizler"), h("div", {class: "dlgbody"},
    h("div", {class: "row"}, h("h2", {class: "grow", text: L("Shared on the server", "Sunucuda ortak")}),
      h("button", {class: "btn ghost small", type: "button", text: L("Close", "Kapat"), onclick: () => m.close()})),
    h("p", {class: "help", text: L("Everyone on the team sees these; changes are saved for everyone.", "Ekipteki herkes bunları görür; değişiklikler herkes için kaydedilir.")}),
    sul,
    h("h2", {text: L("In this browser", "Bu tarayıcıda")}),
    h("p", {class: "help", text: L("Kept in this browser only. To move a quiz to another device, use its edit link (or Export JSON).", "Yalnızca bu tarayıcıda saklanır. Bir quizi başka bir cihaza taşımak için düzenleme linkini (ya da JSON dışa aktarmayı) kullan.")}),
    ul));
  drawShared();
  setTimeout(() => { const b = ul.querySelector("button"); if (b) b.focus(); }, 0);
}
async function openSaved(x, m){
  m.close();
  if (x.name === meta.name && !isDirty()) return;
  if (unsaved() && !(await ask(L(`Open “${x.name}”? The quiz in the editor has unsaved changes; they will be lost.`, `“${x.name}” açılsın mı? Editördeki quizde kaydedilmemiş değişiklikler var; kaybolacaklar.`), L("Open", "Aç"), true))) return;
  let d;
  try { d = fromFile(x.quiz); } catch (e){ hostMsg = L("This saved quiz cannot be read.", "Bu kayıtlı quiz okunamıyor."); drawEditor(); return; }
  setDraft(d, {name: x.name}); drawEditor(); window.scrollTo(0, 0);
}

/* ---------- an edit link (#q=…) opened: ask before replacing an unsaved draft, then offer to save ---------- */
let linkOffer = false;
async function takeEditLink(data){
  history.replaceState(null, "", location.pathname + location.search);   // a reload must not ask again
  let d;
  try { d = fromFile(await unpackQuiz(data)); }
  catch (e){ hostMsg = L("Could not open the edit link: ", "Düzenleme linki açılamadı: ") + linkErrText(e instanceof LinkError ? e : {code: "broken"}); return; }
  if (unsaved()){
    drawEditor();
    const t = cleanName(d.title) || L("untitled", "başlıksız");
    if (!(await ask(L(`This link holds the quiz “${t}” (${d.questions.length} questions). Replace the quiz in the editor? It has unsaved changes, which will be lost.`,
      `Bu link “${t}” quizini (${d.questions.length} soru) içeriyor. Editördeki quiz bununla değiştirilsin mi? Editördekinde kaydedilmemiş değişiklikler var; kaybolacaklar.`), L("Replace", "Değiştir"), true))){
      hostMsg = L("Kept your draft. The quiz from the link was not loaded.", "Taslağın korundu. Linkteki quiz yüklenmedi."); return;
    }
  }
  setDraft(d, {}); linkOffer = true;
}
function tooOld(missing){
  const v = serverInfo && serverInfo.version ? serverInfo.version : "?";
  return L(`The quiz server is older than this page (server version ${v}) and cannot run: ${missing.map(f => FEATURE_NAMES()[f]).join(", ")}. Update it: copy the new server/ folder to the VPS and run "bash install.sh" again (server/README.md, "Updating the server"). Or remove those settings from the quiz.`,
    `Quiz sunucusu bu sayfadan eski (sunucu sürümü ${v}) ve şunları çalıştıramaz: ${missing.map(f => FEATURE_NAMES()[f]).join(", ")}. Güncelle: yeni server/ klasörünü VPS'e kopyala ve "bash install.sh" komutunu tekrar çalıştır (server/README.md, "Updating the server"). Ya da bu ayarları quizden çıkar.`);
}
async function checkServer(out){
  out.textContent = L("Checking the quiz server…", "Quiz sunucusu kontrol ediliyor…"); out.className = "help";
  let need = [];
  try { const j = await call("health", undefined, 6000); serverOk = !!j.ok; serverInfo = j; need = needs(toFile(draft)).filter(f => !(j.features || []).includes(f)); }
  catch (e){ serverOk = false; }
  if (serverOk && need.length){ out.className = "err"; out.textContent = tooOld(need); return; }
  out.className = serverOk ? "help status saved" : "err";
  out.textContent = serverOk ? L(`✓ Quiz server reachable: ${apiLabel()}`, `✓ Quiz sunucusuna ulaşılıyor: ${apiLabel()}`)
    : L(`✗ Can't reach the quiz server at ${apiLabel()}. Check the address in js/quiz-config.js (or ?api=) and that the server is running.`,
        `✗ ${apiLabel()} adresindeki quiz sunucusuna ulaşılamıyor. js/quiz-config.js içindeki adresi (ya da ?api=) ve sunucunun çalıştığını kontrol et.`);
}

async function renderEditor(){
  stopLoop(); screenKey = "editor"; screenUpdate = null;
  if (!draft){
    draft = store.get(K_DRAFT);
    if (draft && Array.isArray(draft.questions)){ loadMeta(); ensureIds(draft); }
    else {   // a new editor starts with the first shipped quiz (Calculating Love); an existing draft is never replaced here
      let d = null;
      for (const s of SHIPPED){ try { d = await loadShipped(s.id); break; } catch (e) {} }
      if (d) setDraft(d, {shipped: true});
      else { draft = {title: "", questions: [blank("choice")]}; meta = {name: null, shipped: false, base: canon(draft)}; }
    }
  }
  if (pendingEdit != null){ const data = pendingEdit; pendingEdit = null; await takeEditLink(data); }
  const want = params.get("quiz");
  if (want){
    params.delete("quiz"); history.replaceState(null, "", pageURL({host: "1"}) + location.hash);   // a reload stays on the editor
    drawEditor();
    await openShared(want);
  } else drawEditor();
  if (linked()){ if (sDirty()) pushNow(); startPull(0); }
  else { try { if (!libOk()) serverInfo = await call("health", undefined, 6000); } catch (e) {} autoShared(); }
}
function drawEditor(){
  if (screenKey !== "editor") return;
  const errs = edErrors || {};
  const srv = h("p", {class: "help"});
  const msg = hostMsg ? h("p", {class: "msg", role: "status", text: hostMsg}) : null; hostMsg = null;
  const offer = linkOffer ? h("div", {class: "msg row", id: "linkoffer", role: "status"},
    h("span", {class: "grow", text: L(`Loaded “${cleanName(draft.title) || L("untitled", "başlıksız")}” from the edit link. Save it in this browser?`, `“${cleanName(draft.title) || "başlıksız"}” düzenleme linkinden yüklendi. Bu tarayıcıya kaydedilsin mi?`)}),
    h("button", {class: "btn small", type: "button", id: "offersave", text: L("Save it", "Kaydet"), onclick: () => { linkOffer = false; const o = $("linkoffer"); if (o) o.remove(); doSave(false); }}),
    h("button", {class: "btn ghost small", type: "button", text: L("Not now", "Şimdi değil"), onclick: () => { linkOffer = false; const o = $("linkoffer"); if (o) o.remove(); }})) : null;
  const fileIn = h("input", {type: "file", accept: ".json,application/json", hidden: true});
  fileIn.addEventListener("change", () => {
    const f = fileIn.files && fileIn.files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const d = fromFile(JSON.parse(String(rd.result)));
        if (draft.questions.some(q => q.text.trim()) && !confirm(L("Replace the current questions with the imported quiz?", "Mevcut sorular içe aktarılan quizle değiştirilsin mi?"))) return;
        setDraft(d, {}); drawEditor();
      } catch (e){ alert(L("Could not import: ", "İçe aktarılamadı: ") + (e && e.message || e)); }
    };
    rd.readAsText(f);
    fileIn.value = "";
  });
  const title = h("input", {class: "field", id: "qtitle", maxlength: 120, value: draft.title, placeholder: L("e.g. Calculating Love quiz", "ör. Calculating Love quizi")});
  title.addEventListener("input", () => { draft.title = title.value; saveDraft(); });
  const fileBar = h("div", {class: "card filebar"},
    h("div", {class: "row"},
      h("button", {class: "btn small", type: "button", id: "save", title: L("Save (Ctrl+S)", "Kaydet (Ctrl+S)"), text: L("Save", "Kaydet"), onclick: () => doSave(false)}),
      h("button", {class: "btn ghost small", type: "button", id: "saveas", text: L("Save as…", "Farklı kaydet…"), onclick: () => doSave(true)}),
      h("button", {class: "btn ghost small", type: "button", id: "openlist", text: openLabel(), onclick: openList}),
      h("button", {class: "btn small", type: "button", id: "share", text: L("☁ Save on server", "☁ Sunucuya kaydet"), title: L("Share this quiz with your team: every change is saved on the quiz server", "Bu quizi ekibinle paylaş: her değişiklik quiz sunucusuna kaydedilir"), onclick: () => shareNew(false)}),
      h("button", {class: "btn ghost small", type: "button", id: "sharelink", hidden: true, text: L("Share link", "Paylaşım linki"), onclick: () => showLink("share", shareURL(meta.sid), meta.sname)}),
      h("button", {class: "btn ghost small", type: "button", id: "unshare", hidden: true, text: L("Disconnect", "Bağlantıyı kes"), title: L("Keep a copy only in this browser; stop sending changes to the server", "Yalnızca bu tarayıcıda bir kopya tut; değişiklikleri sunucuya göndermeyi bırak"), onclick: unshare}),
      h("span", {class: "grow"}),
      h("button", {class: "btn ghost small", type: "button", id: "editlink", text: L("Copy edit link", "Düzenleme linkini kopyala"), onclick: () => copyEditLink()}),
      h("button", {class: "btn ghost small", type: "button", id: "demolink", text: L("Copy demo link", "Deneme linkini kopyala"), onclick: () => copyDemoLink($("filestate"))})),
    h("p", {class: "help", id: "filestate", "aria-live": "polite"}));

  const cards = draft.questions.map((q, i) => questionCard(q, i, errs[i]));
  const startBtn = h("button", {class: "btn", type: "button", id: "openroom", text: L("Open a room with this quiz", "Bu quizle oda aç")});
  const startErr = h("p", {class: "err", role: "alert"});
  startBtn.addEventListener("click", async () => {
    edErrors = validate(draft);
    if (Object.keys(edErrors).length){ drawEditor(); const first = document.querySelector(".qerr"); if (first) first.scrollIntoView({block: "center"});
      const e2 = document.querySelector("#starterr"); if (e2) e2.textContent = L("Fix the marked questions first.", "Önce işaretli soruları düzelt."); return; }
    edErrors = null; startBtn.disabled = true; startErr.textContent = "";
    const file = toFile(draft), need = needs(file);
    if (need.length){   // a 1.0 server would reject these questions or score them wrongly: check before opening a room
      try { serverInfo = await call("health", undefined, 6000); } catch (e){ startErr.textContent = errText(e); startBtn.disabled = false; return; }
      const missing = need.filter(f => !(serverInfo.features || []).includes(f));
      if (missing.length){ startErr.textContent = tooOld(missing); startBtn.disabled = false; return; }
    }
    try {
      const r = await call("create", {quiz: file}, 15000);
      H = {api: API, room: r.room, key: r.key}; store.set(K_HOST, H);
      hst = r.state; hv = r.state.v; screenKey = null;
      render(); startHost();
    } catch (e){ startErr.textContent = errText(e); startBtn.disabled = false; }
  });
  startErr.id = "starterr";
  const addBar = h("div", {class: "row"}, h("span", {class: "muted", text: L("Add:", "Ekle:")}),
    ["choice", "text", "number", "percent"].map(t => h("button", {class: "btn ghost small", type: "button", "data-add": t, text: "+ " + TYPE_NAMES()[t],
      onclick: () => { draft.questions.push(blank(t)); saveDraft(); drawEditor(); const c = document.querySelectorAll(".qcard"); const last = c[c.length - 1]; if (last){ last.scrollIntoView({block: "center"}); const ta = last.querySelector("textarea"); if (ta) ta.focus(); } }})));
  $("app").replaceChildren(h("div", {class: "ed"},
    h("div", {class: "row"}, h("h1", {class: "grow", text: L("Quiz editor", "Quiz editörü")}),
      h("a", {class: "linkish", href: pageURL({}), onclick: () => sess.del(K_ROLE), text: L("Join as a player instead", "Oyuncu olarak katıl")})),
    msg, offer, fileBar,
    h("p", {class: "muted", text: L("Questions are saved in this browser, and on the quiz server for the whole team once the quiz is shared (☁). Open a room to show a QR code; players join on their phones. No timers: you reveal each answer when you are ready.",
      "Sorular bu tarayıcıda, quiz paylaşılınca (☁) da tüm ekip için quiz sunucusunda saklanır. Oda açınca bir QR kod çıkar; oyuncular telefonlarından katılır. Süre yok: her cevabı hazır olduğunda sen gösterirsin.")}),
    srv,
    h("div", {class: "row"},
      h("button", {class: "btn ghost small", type: "button", id: "loadcl", text: L("Load “Calculating Love”", "“Calculating Love”ı yükle"), onclick: async () => {
        let d;
        try { d = await loadShipped("calculating-love"); } catch (e){ hostMsg = L("Could not load the quiz: ", "Quiz yüklenemedi: ") + e.message; drawEditor(); return; }
        if (unsaved() && !(await ask(L("Replace the quiz in the editor with “Calculating Love”? It has unsaved changes, which will be lost.", "Editördeki quiz “Calculating Love” ile değiştirilsin mi? Editördekinde kaydedilmemiş değişiklikler var; kaybolacaklar."), L("Replace", "Değiştir"), true))) return;
        setDraft(d, {shipped: true}); drawEditor(); }}),
      h("button", {class: "btn ghost small", type: "button", id: "loadsample", text: L("Load the sample quiz", "Örnek quizi yükle"), onclick: async () => {
        if (draft.questions.some(q => q.text.trim()) && !confirm(L("Replace the current questions with the sample?", "Mevcut sorular örnekle değiştirilsin mi?"))) return;
        try { setDraft(await loadSample(), {shipped: true}); drawEditor(); } catch (e){ alert(L("Could not load the sample: ", "Örnek yüklenemedi: ") + e.message); } }}),
      h("button", {class: "btn ghost small", type: "button", id: "import", text: L("Import JSON…", "JSON içe aktar…"), onclick: () => fileIn.click()}),
      h("button", {class: "btn ghost small", type: "button", id: "export", text: L("Export JSON", "JSON dışa aktar"), onclick: exportDraft}),
      h("button", {class: "btn ghost small", type: "button", text: L("Check server", "Sunucuyu kontrol et"), onclick: () => checkServer(srv)}),
      fileIn),
    h("div", null, h("label", {class: "lbl", for: "qtitle", text: L("Quiz title (optional)", "Quiz başlığı (isteğe bağlı)")}), title),
    errs.all ? h("p", {class: "qerr", text: errs.all.join(" ")}) : null,
    cards, addBar,
    h("div", {class: "sticky row"}, startBtn, h("span", {class: "muted", text: L(`${draft.questions.length} questions`, `${draft.questions.length} soru`)}), startErr)));
  paintFile();
  checkServer(srv);
}
function exportDraft(){
  const blob = new Blob([JSON.stringify(toFile(draft), null, 2) + "\n"], {type: "application/json"});
  const a = h("a", {href: URL.createObjectURL(blob), download: (draft.title.trim() || "quiz").replace(/[^\w\-çğıöşüÇĞİÖŞÜ ]+/g, "").trim().replace(/\s+/g, "-") + ".json"});
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function questionCard(q, i, errs){
  const n = draft.questions.length;
  const set = (k, v) => { q[k] = v; saveDraft(); };
  const sel = h("select", {"aria-label": L("Question type", "Soru türü")},
    Object.entries(TYPE_NAMES()).map(([t, name]) => h("option", {value: t, selected: q.type === t, text: name})));
  sel.addEventListener("change", () => {
    const b = blank(sel.value); b.id = q.id; b.text = q.text; b.note = q.note; b.anonymous = !!q.anonymous;
    draft.questions[i] = b; saveDraft(); drawEditor();
  });
  const move = d => { const j = i + d; const a = draft.questions; [a[i], a[j]] = [a[j], a[i]]; saveDraft(); drawEditor(); };
  const head = h("div", {class: "qhead"}, h("span", {class: "n", text: (i + 1) + "."}), sel, h("span", {class: "grow"}),
    h("button", {class: "ibtn", type: "button", title: L("Move up", "Yukarı taşı"), "aria-label": L("Move up", "Yukarı taşı"), "data-q": "up", disabled: i === 0, text: "↑", onclick: () => move(-1)}),
    h("button", {class: "ibtn", type: "button", title: L("Move down", "Aşağı taşı"), "aria-label": L("Move down", "Aşağı taşı"), "data-q": "down", disabled: i === n - 1, text: "↓", onclick: () => move(1)}),
    h("button", {class: "ibtn", type: "button", title: L("Delete", "Sil"), "aria-label": L("Delete question", "Soruyu sil"), "data-q": "del", text: "🗑",
      onclick: () => { if (!q.text.trim() || confirm(L("Delete this question?", "Bu soru silinsin mi?"))){ draft.questions.splice(i, 1); saveDraft(); drawEditor(); } }}));
  const id = "q" + i;
  const text = h("textarea", {class: "field", id: id + "t", maxlength: 400, rows: 2, value: q.text, placeholder: L("The question", "Soru")});
  text.addEventListener("input", () => set("text", text.value));
  const field = (label, el, help) => h("div", null, h("label", {class: "lbl", for: el.id, text: label}), el, help ? h("p", {class: "help", style: "margin:4px 0 0", text: help}) : null);
  const inp = (k, attrs) => { const e = h("input", Object.assign({class: "field", id: id + k, value: q[k] == null ? "" : q[k]}, attrs || {})); e.addEventListener("input", () => set(k, e.value)); return e; };
  const flag = (k, label, help, redraw) => {   // a checkbox option of the question
    const c = h("input", {type: "checkbox", id: id + "f" + k, "data-flag": k, checked: !!q[k]});
    c.addEventListener("change", () => {
      q[k] = c.checked;
      if (k === "multi" && c.checked && !(q.corrects && q.corrects.length)) q.corrects = q.poll ? [] : [q.correct || 0];
      if (k === "multi" && !c.checked && q.corrects && q.corrects.length) q.correct = q.corrects[0];
      saveDraft(); if (redraw) drawEditor();
    });
    return h("label", {class: "flag", for: c.id, title: help || null}, c, h("span", {text: label}));
  };
  const flags = h("div", {class: "flags"},
    flag("anonymous", L("Anonymous", "Anonim"), L("The host screen shows only totals and the distribution, never who answered what.", "Sunucu ekranı yalnızca toplamları ve dağılımı gösterir, kimin ne cevap verdiğini asla göstermez.")),
    q.type === "choice" ? flag("multi", L("Several answers", "Birden fazla cevap"), L("Players can tick several options.", "Oyuncular birden fazla seçenek işaretleyebilir."), true) : null,
    q.type !== "text" ? flag("poll", L("No correct answer (poll)", "Doğru cevap yok (anket)"), L("Nobody gets points; the host shows the distribution.", "Kimse puan almaz; sunucu dağılımı gösterir."), true) : null);
  let body;
  if (q.type === "choice"){
    const multi = !!q.multi, poll = !!q.poll;
    if (multi && !Array.isArray(q.corrects)) q.corrects = [q.correct || 0];
    const rows = q.options.map((o, j) => {
      const mark = poll ? null : multi
        ? h("input", {type: "checkbox", name: id + "m", checked: q.corrects.includes(j), "aria-label": L(`Option ${LETTERS[j]} is correct`, `${LETTERS[j]} seçeneği doğru`),
            onchange: ev => { const set_ = new Set(q.corrects); if (ev.target.checked) set_.add(j); else set_.delete(j); q.corrects = [...set_].sort((x, y) => x - y); saveDraft(); }})
        : h("input", {type: "radio", name: id + "c", checked: q.correct === j, "aria-label": L(`Option ${LETTERS[j]} is correct`, `${LETTERS[j]} seçeneği doğru`), onchange: () => set("correct", j)});
      const t = h("input", {class: "field", id: id + "o" + j, value: o, maxlength: 120, placeholder: L("Option ", "Seçenek ") + LETTERS[j], "aria-label": L("Option ", "Seçenek ") + LETTERS[j]});
      t.addEventListener("input", () => { q.options[j] = t.value; saveDraft(); });
      return h("div", {class: "optrow"}, h("span", {class: "opt-letter c" + j, text: LETTERS[j]}), mark, t,
        h("button", {class: "ibtn", type: "button", disabled: q.options.length <= 2, title: L("Remove option", "Seçeneği sil"), "aria-label": L("Remove option", "Seçeneği sil"), text: "✕",
          onclick: () => {
            q.options.splice(j, 1);
            if (q.correct >= q.options.length || q.correct === j) q.correct = 0; else if (q.correct > j) q.correct--;
            if (Array.isArray(q.corrects)) q.corrects = q.corrects.filter(x => x !== j).map(x => (x > j ? x - 1 : x));
            saveDraft(); drawEditor(); }}));
    });
    body = h("div", {style: "display:flex;flex-direction:column;gap:8px"},
      h("p", {class: "lbl", text: poll ? L("Options (a poll: no correct one)", "Seçenekler (anket: doğrusu yok)") : multi ? L("Options (tick every correct one)", "Seçenekler (her doğruyu işaretle)") : L("Options (tick the correct one)", "Seçenekler (doğruyu işaretle)")}), rows,
      q.options.length < 6 ? h("button", {class: "btn ghost small", type: "button", style: "align-self:flex-start", text: L("+ Option", "+ Seçenek"), onclick: () => { q.options.push(""); saveDraft(); drawEditor(); }}) : null,
      multi && !poll ? h("p", {class: "help", text: L("Points: 1000 × (right ticks − wrong ticks) ÷ number of correct options, never below 0.", "Puan: 1000 × (doğru işaret − yanlış işaret) ÷ doğru seçenek sayısı, 0'ın altına inmez.")}) : null);
  } else if (q.type === "text"){
    const ta = h("textarea", {class: "field", id: id + "a", rows: 3, value: q.accept.join("\n"), placeholder: L("one accepted answer per line", "her satıra bir kabul edilen cevap")});
    ta.addEventListener("input", () => set("accept", ta.value.split("\n")));
    body = field(L("Accepted answers", "Kabul edilen cevaplar"), ta, L("One per line. Capitals, extra spaces and I/İ/ı don't matter. Leave empty for an open question: no points, the answers are shown on the screen.",
      "Her satıra bir tane. Büyük/küçük harf, fazla boşluk ve I/İ/ı fark etmez. Açık soru için boş bırak: puan yok, cevaplar ekranda gösterilir."));
  } else {
    const pc = q.type === "percent";
    const unit = pc ? null : field(L("Unit (optional)", "Birim (isteğe bağlı)"), inp("unit", {maxlength: 20, placeholder: L("e.g. km", "ör. km")}));
    body = q.poll ? h("div", {class: "grid3"}, unit, h("p", {class: "help", style: "align-self:end", text: L("A poll: no correct answer, no points. The host shows a histogram with the average and median.", "Anket: doğru cevap yok, puan yok. Sunucu ortalama ve medyanla bir histogram gösterir.")}))
      : h("div", null, h("div", {class: "grid3"},
        field(L("Correct answer", "Doğru cevap") + (pc ? " (0–100)" : ""), inp("answer", {inputmode: "decimal"})),
        unit,
        field(L("Tolerance (optional)", "Tolerans (isteğe bağlı)"), inp("tolerance", {inputmode: "decimal", placeholder: pc ? "25" : L("half the answer", "cevabın yarısı")})),
        field(L("Lowest scoring answer (optional)", "Puan alan en düşük cevap (isteğe bağlı)"), inp("low", {inputmode: "decimal", placeholder: L("answer − tolerance", "cevap − tolerans")})),
        field(L("Highest scoring answer (optional)", "Puan alan en yüksek cevap (isteğe bağlı)"), inp("high", {inputmode: "decimal", placeholder: L("answer + tolerance", "cevap + tolerans")}))),
        h("p", {class: "help", style: "margin-top:6px", text: L("Exact = 1000 points, falling in a straight line to 0 at the lowest and highest scoring answers (when empty: the answer ∓ the tolerance). Outside them: 0.",
          "Tam isabet 1000 puan; puan alan en düşük ve en yüksek cevaba doğru düz bir çizgiyle 0'a iner (boşsa: cevap ∓ tolerans). Dışında: 0.")}));
  }
  const note = h("input", {class: "field", id: id + "n", maxlength: 400, value: q.note || "", placeholder: L("e.g. the source, shown with the answer", "ör. kaynak, cevapla birlikte gösterilir")});
  note.addEventListener("input", () => set("note", note.value));
  return h("section", {class: "card qcard", "data-qid": q.id, "data-i": String(i), "aria-label": L("Question ", "Soru ") + (i + 1)}, head,
    field(L("Question", "Soru"), text), flags, body,
    field(L("Note on the answer screen (optional)", "Cevap ekranında not (isteğe bağlı)"), note),
    errs ? h("p", {class: "qerr", text: errs.join(" ")}) : null);
}

/* ====================================================================== DEMO (#demo=…: one person, no server)
 * The quiz comes from the link, is checked with the server's own rules (js/quiz-score.js, a port of quiz_server.py) and is
 * scored by the same functions, so the points are the live quiz's points. No room, no polling, no fetch: nothing leaves the
 * browser. Progress is kept for this tab (sessionStorage), so a reload continues where it was. */
let DQ = null, demoErr = null, demo = null, demoKey = null;
const QS = () => HA.quizScore;
function hashKey(s){ let x = 2166136261; for (let i = 0; i < s.length; i++){ x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return s.length + "-" + x.toString(36); }
async function demoBoot(data){
  screenKey = null;
  $("app").replaceChildren(h("p", {class: "muted", text: L("Opening the quiz…", "Quiz açılıyor…")}));
  try { DQ = QS().validateQuiz(await unpackQuiz(data)); }
  catch (e){ demoErr = e; DQ = null; return renderDemo(); }
  demoKey = hashKey(data);
  const s = sess.get(K_DEMO);
  demo = {phase: "title", i: 0, answers: []};
  if (s && s.key === demoKey && Array.isArray(s.answers) && ["title", "q", "r", "final"].includes(s.phase) && Number.isInteger(s.i) && s.i >= 0 && s.i < DQ.questions.length){
    try { s.answers.forEach((a, i) => { if (a != null) QS().cleanAnswer(DQ.questions[i], a); }); demo = {phase: s.phase, i: s.i, answers: s.answers.slice(0, DQ.questions.length)}; }
    catch (e) {}
  }
  renderDemo();
}
function demoSave(){ sess.set(K_DEMO, {key: demoKey, phase: demo.phase, i: demo.i, answers: demo.answers}); }
function demoGo(phase, i){
  demo.phase = phase; if (i != null) demo.i = i;
  demoSave(); renderDemo();
  try { window.scrollTo(0, 0); } catch (e) {}
}
function renderDemo(){
  if (!DQ) return show("d-broken", demoBroken);
  if (demo.phase === "q") return show("d-q" + demo.i, demoQuestion);
  if (demo.phase === "r") return show("d-r" + demo.i, demoResult);
  if (demo.phase === "final") return show("d-final", demoFinal);
  return show("d-title", demoTitle);
}
const dScored = () => DQ.questions.filter(q => QS().scored(q)).length;
function demoPoints(i){ const a = demo.answers[i]; return a == null ? null : QS().score(DQ.questions[i], a)[0]; }
const demoTotal = () => DQ.questions.reduce((t, q, i) => t + (demoPoints(i) || 0), 0);
function demoTags(q){
  const t = [];
  if (!QS().scored(q)) t.push(h("span", {class: "tag", text: L("Poll · no points", "Anket · puansız")}));
  if (q.multi) t.push(h("span", {class: "tag", text: L("Several answers", "Birden fazla cevap")}));
  return t.length ? h("p", {class: "tags"}, t) : null;
}
const demoMeta = i => h("p", {class: "qmeta", text: L(`Question ${i + 1} of ${DQ.questions.length}`, `Soru ${i + 1} / ${DQ.questions.length}`)});
const demoFoot = () => h("p", {class: "help demo-foot", text: L("Practice mode: runs only in this browser, nothing is sent anywhere.", "Deneme modu: yalnızca bu tarayıcıda çalışır, hiçbir şey bir yere gönderilmez.")});

function demoBroken(){
  return {el: h("div", {class: "ply demo"},
    h("div", {class: "card feedback no", id: "demo-error"},
      h("p", {class: "verdict", text: L("This quiz link doesn't work", "Bu quiz linki çalışmıyor")}),
      h("p", {class: "line", text: linkErrText(demoErr)}),
      h("p", {class: "muted", text: L("Ask the person who shared it for the link again.", "Linki paylaşan kişiden linki tekrar iste.")})),
    h("a", {class: "linkish", href: pageURL({}), text: L("Go to the quiz page", "Quiz sayfasına git")}))};
}
function demoTitle(){
  const n = DQ.questions.length, sc = dScored(), polls = n - sc;
  const start = h("button", {class: "btn", type: "button", id: "dstart", text: L("Start", "Başla"), onclick: () => { demo.answers = []; demoGo("q", 0); }});
  return {el: h("div", {class: "ply demo"},
    h("p", {class: "qmeta", text: L("Practice quiz", "Deneme quizi")}),
    h("h1", {id: "dtitle", text: DQ.title || L("Quiz", "Quiz")}),
    h("div", {class: "card", style: "display:flex;flex-direction:column;gap:12px"},
      h("p", {class: "ranknote", text: L(`${n} questions · up to ${fmtInt(1000 * sc)} points`, `${n} soru · en fazla ${fmtInt(1000 * sc)} puan`)}),
      polls ? h("p", {class: "muted", text: L(`${polls === 1 ? "One question is a poll" : polls + " questions are polls"}: no points, just your answer.`, `${polls} soru anket: puan yok, sadece cevabın.`)}) : null,
      h("p", {class: "muted", text: L("Play alone, at your own pace: answer, check, see your points. No account, no timer.", "Kendi başına, kendi hızında oyna: cevapla, kontrol et, puanını gör. Hesap yok, süre yok.")}),
      start),
    demoFoot()),
  focus: start};
}
function demoQuestion(){
  const i = demo.i, q = DQ.questions[i], poll = !QS().scored(q);
  const status = h("p", {class: "status", role: "status"});
  const bad = m => { status.textContent = m; status.className = "status err"; };
  const checkText = poll ? L("Answer", "Cevapla") : L("Check", "Kontrol et");
  const check = v => {
    let a;
    try { a = QS().cleanAnswer(q, v); } catch (e){ return bad(L("That answer can't be used: ", "Bu cevap kullanılamıyor: ") + e.message); }
    demo.answers[i] = a; demoGo("r");
  };
  let input, focus = null;
  if (q.type === "choice"){
    const sel = new Set();
    const paint = () => btns.forEach((b, j) => b.setAttribute("aria-pressed", sel.has(j) ? "true" : "false"));
    const btns = q.options.map((o, j) => h("button", {class: "choice" + (q.multi ? " multi" : ""), type: "button", "aria-pressed": "false",
      onclick: () => { if (q.multi){ if (sel.has(j)) sel.delete(j); else sel.add(j); } else { sel.clear(); sel.add(j); } paint(); status.textContent = ""; }},
      h("span", {class: "opt-letter c" + j, text: LETTERS[j]}), h("span", {text: o})));
    const go = h("button", {class: "btn", type: "button", id: "dcheck", text: checkText, onclick: () => {
      if (!sel.size) return bad(q.multi ? L("Tick at least one option.", "En az bir seçenek işaretle.") : L("Pick an option first.", "Önce bir seçenek seç."));
      check(q.multi ? [...sel].sort((a, b) => a - b) : [...sel][0]); }});
    input = h("div", {class: "choices", role: "group", "aria-label": q.multi ? L("Options (tick all that apply)", "Seçenekler (uyanların hepsini işaretle)") : L("Options", "Seçenekler")},
      q.multi ? h("p", {class: "help", text: poll ? L("Tick every option that applies, then Answer.", "Uyan her seçeneği işaretle, sonra Cevapla.") : L("Tick every option you think is right, then Check.", "Doğru olduğunu düşündüğün her seçeneği işaretle, sonra Kontrol et.")}) : null,
      btns, go);
  } else if (q.type === "text"){
    const f = h("input", {class: "field", type: "text", maxlength: 80, autocomplete: "off", enterkeyhint: "done", "aria-label": L("Your answer", "Cevabın")});
    const form = h("form", {class: "answer-row", novalidate: true}, f, h("button", {class: "btn", type: "submit", id: "dcheck", text: checkText}));
    form.addEventListener("submit", ev => { ev.preventDefault(); if (!f.value.trim()) return bad(L("Type an answer first.", "Önce bir cevap yaz.")); check(f.value); });
    input = form; focus = f;
  } else if (q.type === "number"){
    const f = h("input", {class: "field num", type: "text", inputmode: "decimal", autocomplete: "off", enterkeyhint: "done", "aria-label": L("Your answer (a number)", "Cevabın (bir sayı)"), placeholder: L("a number", "bir sayı")});
    const form = h("form", {class: "answer-row", novalidate: true}, f, q.unit ? h("span", {class: "unit", text: q.unit}) : null, h("button", {class: "btn", type: "submit", id: "dcheck", text: checkText}));
    form.addEventListener("submit", ev => { ev.preventDefault(); const v = parseNum(f.value);
      if (v == null) return bad(L("That is not a number (use , or . for decimals).", "Bu bir sayı değil (ondalık için , ya da . kullan).")); check(v); });
    input = form; focus = f;
  } else {
    const big = h("div", {class: "big", "aria-hidden": "true"});
    const sl = h("input", {class: "slider", type: "range", min: 0, max: 100, step: 1, value: 50, "aria-label": L("Your answer in percent", "Yüzde olarak cevabın")});
    const box = h("input", {class: "field num", type: "text", inputmode: "decimal", autocomplete: "off", value: "50", "aria-label": L("Percent", "Yüzde"), style: "max-width:7em;text-align:center"});
    const paint = v => { big.textContent = fmtPct(v); sl.style.setProperty("--fill", Math.max(0, Math.min(100, v)) + "%"); };
    sl.addEventListener("input", () => { box.value = sl.value; paint(+sl.value); });
    box.addEventListener("input", () => { const v = parseNum(box.value); if (v != null && v >= 0 && v <= 100){ sl.value = Math.round(v); paint(v); } });
    paint(50);
    const form = h("form", {class: "pct", novalidate: true}, big, sl,
      h("div", {class: "answer-row"}, box, h("span", {class: "unit", text: "%"}), h("button", {class: "btn grow", type: "submit", id: "dcheck", text: checkText})));
    form.addEventListener("submit", ev => { ev.preventDefault(); const v = parseNum(box.value);
      if (v == null || v < 0 || v > 100) return bad(L("Pick a number from 0 to 100.", "0 ile 100 arasında bir sayı seç.")); check(v); });
    input = form;
  }
  return {el: h("div", {class: "ply demo"},
    demoMeta(i), demoTags(q),
    h("p", {class: "qtext", text: q.text}),
    input, status,
    h("p", {class: "help", text: L(`Score so far: ${fmtInt(demoTotal())}`, `Şu ana kadarki puan: ${fmtInt(demoTotal())}`)})),
  focus};
}
function demoResult(){
  const i = demo.i, q = DQ.questions[i], a = demo.answers[i], S = QS();
  if (a == null){ demo.phase = "q"; return demoQuestion(); }
  const poll = !S.scored(q), [pts, correct] = S.score(q, a), good = S.correctDisplay(q);
  let cls = "", verdict, lines = [], picks = null;
  if (poll){ verdict = L("Answer recorded", "Cevabın kaydedildi"); lines.push(L("A poll: no points, there is no correct answer.", "Anket: puan yok, doğru cevabı yok.")); }
  else if (q.type === "choice" && q.multi){ cls = pts > 0 ? "ok" : "no"; verdict = correct ? L("All correct!", "Hepsi doğru!") : pts > 0 ? L("Partly right", "Kısmen doğru") : L("Not this time", "Bu sefer olmadı"); }
  else if (q.type === "choice" || q.type === "text"){ cls = correct ? "ok" : "no"; verdict = correct ? L("Correct!", "Doğru!") : L("Not this time", "Bu sefer olmadı"); }
  else {
    const diff = Math.abs(a - q.answer);
    if (diff === 0){ cls = "ok"; verdict = L("Exact!", "Tam isabet!"); }
    else { cls = pts > 0 ? "ok" : "no";
      verdict = q.type === "percent" ? L(`Off by ${fmtNum(diff)} percentage points`, `${fmtNum(diff)} yüzde puan uzaktın`)
        : L(`Off by ${fmtNum(diff)}${q.unit ? " " + q.unit : ""}`, `${fmtNum(diff)}${q.unit ? " " + q.unit : ""} uzaktın`); }
  }
  if (q.type === "choice" && q.multi){
    const ok = new Set(poll ? [] : good), mine = new Set(a);
    picks = h("ul", {class: "picks"}, q.options.map((o, j) => {
      if (!mine.has(j) && !ok.has(j)) return null;
      const mark = poll ? "•" : mine.has(j) ? (ok.has(j) ? "✓" : "✗") : "○";
      const note = poll ? L("your pick", "seçimin") : mine.has(j) ? (ok.has(j) ? L("right", "doğru") : L("wrong", "yanlış")) : L("missed", "atladın");
      return h("li", {class: poll ? "" : mine.has(j) ? (ok.has(j) ? "ok" : "no") : "miss"},
        h("b", {text: mark}), h("span", {class: "opt-letter c" + j, text: LETTERS[j]}), h("span", {class: "grow", text: o}), h("small", {text: note}));
    }));
  } else {
    lines.push(h("span", null, L("Your answer: ", "Cevabın: "), h("b", {text: answerText(q, a)})));
    if (!poll) lines.push(h("span", null, L("Correct answer: ", "Doğru cevap: "), h("b", {text: answerText(q, good)})));
    if (!poll && (q.type === "number" || q.type === "percent")){
      let [lo, hi] = S.band(q); const f = v => answerText(q, v);
      if (q.type === "percent"){ lo = Math.max(0, lo); hi = Math.min(100, hi); }   // a percentage answer is 0 to 100 anyway
      lines.push(L(`Points for answers from ${f(lo)} to ${f(hi)}: ${fmtInt(1000)} at the answer, less the further away.`, `${f(lo)} ile ${f(hi)} arasındaki cevaplar puan alır: cevapta ${fmtInt(1000)}, uzaklaştıkça azalır.`));
    }
  }
  const last = i + 1 >= DQ.questions.length;
  const next = h("button", {class: "btn", type: "button", id: "dnext", text: last ? L("See your score", "Puanını gör") : L("Next question", "Sonraki soru"),
    onclick: () => (last ? demoGo("final") : demoGo("q", i + 1))});
  return {el: h("div", {class: "ply demo"},
    demoMeta(i), demoTags(q),
    h("p", {class: "qtext small", text: q.text}),
    h("div", {class: "card feedback " + cls, id: "dresult"},
      h("p", {class: "verdict", text: verdict}),
      poll ? null : h("p", {class: "pts", id: "dpts", text: "+" + fmtInt(pts)}),
      poll ? null : h("p", {class: "muted", style: "margin-top:-6px", text: L("points", "puan")}),
      picks,
      lines.map(x => h("p", {class: "line"}, x)),
      q.note ? h("p", {class: "note", text: q.note}) : null),
    h("p", {class: "line", style: "text-align:center", text: L(`Total: ${fmtInt(demoTotal())} of ${fmtInt(1000 * dScored())} points`, `Toplam: ${fmtInt(demoTotal())} / ${fmtInt(1000 * dScored())} puan`)}),
    next),
  focus: next};
}
function demoFinal(){
  const total = demoTotal(), max = 1000 * dScored();
  const again = h("button", {class: "btn", type: "button", id: "dagain", text: L("Play again", "Tekrar oyna"), onclick: () => { demo.answers = []; demoGo("q", 0); }});
  return {el: h("div", {class: "ply demo"},
    h("h1", {text: L("Your score", "Puanın")}),
    h("div", {class: "card feedback ok"},
      h("p", {class: "pts", id: "dtotal", text: fmtInt(total)}),
      h("p", {class: "muted", style: "margin-top:-6px", text: L(`of ${fmtInt(max)} points`, `/ ${fmtInt(max)} puan`)}),
      DQ.title ? h("p", {class: "line", text: DQ.title}) : null),
    h("ol", {class: "dlist card", id: "dbreak"}, DQ.questions.map((q, i) => {
      const p = demoPoints(i), poll = !QS().scored(q), a = demo.answers[i];
      return h("li", null, h("b", {class: "num", text: (i + 1) + "."}),
        h("span", {class: "dq"}, h("span", {class: "dqt", text: q.text}), h("small", {class: "muted", text: L("Your answer: ", "Cevabın: ") + (a == null ? "–" : answerText(q, a))})),
        h("span", {class: "t", text: poll ? L("poll", "anket") : fmtInt(p || 0)}));
    })),
    again,
    h("button", {class: "linkish", type: "button", text: L("Back to the start", "Başa dön"), onclick: () => { demo.answers = []; demoGo("title", 0); }}),
    demoFoot()),
  focus: again};
}

/* ====================================================================== boot */
function render(){
  if (role === "demo"){ if (DQ || demoErr) renderDemo(); }
  else if (role === "host"){ if (H && hst) renderHost(); }
  else if (P && pst) renderPlayer();
}
function setupChrome(){
  const lb = $("lang");
  if (lb) lb.addEventListener("click", () => { if (HA.setLang) HA.setLang(isTR() ? "en" : "tr"); });
  const tb = $("theme");
  const paintTheme = () => { if (tb) tb.textContent = L("Theme", "Tema"); };
  if (tb) tb.addEventListener("click", () => {
    const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.dataset.theme = cur === "dark" ? "light" : "dark";
    try { localStorage.setItem("hinge-theme", document.documentElement.dataset.theme); } catch (e) {}
  });
  const brand = () => { const b = $("brand"); if (b) b.firstChild.textContent = role === "host" ? L("Quiz · host ", "Quiz · yönetici ") : role === "demo" ? L("Quiz · practice ", "Quiz · deneme ") : "Quiz "; };
  if (HA.applyStatic) HA.applyStatic();
  paintTheme(); brand();
  if (HA.onLang) HA.onLang(() => { paintTheme(); brand(); document.title = "Quiz · Calculating Love";
    if (screenKey === "editor") drawEditor(); else if (screenKey === "join") renderJoin($("jcode") ? $("jcode").value : null); else if (screenKey === "kicked") renderKicked(); else rerender(); });
}
function boot(){
  const link = hashArg();
  setupApi(); pickRole(link); setupChrome();
  // Ctrl/Cmd+S in the editor: save the quiz (Shift: save as), not the browser's "save page"
  document.addEventListener("keydown", ev => {
    if (screenKey !== "editor" || !(ev.ctrlKey || ev.metaKey) || ev.altKey || (ev.key !== "s" && ev.key !== "S")) return;
    ev.preventDefault();
    doSave(ev.shiftKey);
  });
  // another quiz link pasted into this tab's address bar: start over with it
  window.addEventListener("hashchange", () => { if (hashArg()) location.reload(); });
  if (role === "demo") demoBoot(link.data);
  else if (role === "host") hostBoot(); else playerBoot();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();

HA.quiz = {get api(){ return API; }, parseNum, joinLink: r => joinLink(r), packQuiz, unpackQuiz, demoURL, editURL};   // for tests and the console
})();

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
      onclick: async () => { if (await ask(L("End the quiz now and show the final ranking?", "Quiz şimdi bitirilip final sıralaması gösterilsin mi?"), L("End quiz", "Quizi bitir"), true)) act("end"); }}) : null);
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
            onclick: async () => { if (await ask(L("Close this room? Players will be sent out.", "Oda kapatılsın mı? Oyuncular çıkarılır."), L("Close the room", "Odayı kapat"), true)) act("close"); }}),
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
async function kick(p){ if (await ask(L(`Remove ${p.name} from the quiz?`, `${p.name} quizden çıkarılsın mı?`), L("Remove", "Çıkar"), true)) act("kick", {player: p.id}); }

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
      h("button", {class: "btn ghost", type: "button", "data-act": "close", text: L("Close the room and go back to the quiz", "Odayı kapat, quize dön"),
        onclick: async () => { if (await ask(L("Close the room? The ranking disappears from the players' phones.", "Oda kapatılsın mı? Sıralama oyuncuların telefonlarından kaybolur."), L("Close the room", "Odayı kapat"), true)) act("close"); }}))),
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

/* ====================================================================== QUIZ STUDIO (host, no room open)
 * Two screens, styled like the Fropie stock panel (page header, cards, list + detail):
 *   the library  ?host=1            the team's quizzes on the quiz server, and the ones kept only in this browser
 *   the studio   ?host=1&quiz=<id>  one quiz: its questions on the left, the selected question on the right
 *                ?host=1&quiz=local a quiz kept only in this browser (no server, an old server, or an edit link)
 * Everything is saved automatically: a team quiz on the server within a second (with the editor's name, so the library
 * shows who changed what last), a local quiz in this browser's list. The studio asks for newer revisions every few
 * seconds and merges them question by question, so two people can work on one quiz, one after the other or at once. */
let draft = null, serverInfo = null, view = null, selQid = null, notice = null;
const K_ME = "quiz-me";
const TYPE_NAMES = () => ({choice: L("Multiple choice", "Çoktan seçmeli"), text: L("Text answer", "Yazılı cevap"), number: L("Number", "Sayı"), percent: L("Percentage", "Yüzde")});
const TYPE_SHORT = () => ({choice: L("Choice", "Seçmeli"), text: L("Text", "Yazılı"), number: L("Number", "Sayı"), percent: L("Percent", "Yüzde")});

// every question has an id (never exported): it lets two people's edits of one team quiz be merged question by question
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
// quizzes that ship with the site (quiz/*.json): templates for a new quiz
const SHIPPED = [{id: "calculating-love", file: "quiz/calculating-love.json"}, {id: "sample", file: "quiz/sample-quiz.json"}];
async function loadShipped(id){
  const s = SHIPPED.find(x => x.id === id);
  const r = await fetch(new URL(s.file, location.href).href, {cache: "no-store"});
  if (!r.ok) throw new Error("HTTP " + r.status);
  return fromFile(await r.json());
}
const cleanName = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 120);
/* ---------- quizzes kept in this browser (localStorage "quiz-saved") ---------- */
function savedList(){
  const l = store.get(K_SAVED);
  return Array.isArray(l) ? l.filter(x => x && typeof x.name === "string" && x.name && x.quiz && Array.isArray(x.quiz.questions)) : [];
}
function writeSaved(list){ try { localStorage.setItem(K_SAVED, JSON.stringify(list)); return true; } catch (e){ return false; } }
const fmtWhen = t => new Date(t).toLocaleString(isTR() ? "tr-TR" : "en-GB", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"});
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
function tooOld(missing){
  const v = serverInfo && serverInfo.version ? serverInfo.version : "?";
  return L(`The quiz server is older than this page (server version ${v}) and cannot run: ${missing.map(f => FEATURE_NAMES()[f]).join(", ")}. Update it: copy the new server/ folder to the VPS and run "bash install.sh" again (server/README.md, "Updating the server"). Or remove those settings from the quiz.`,
    `Quiz sunucusu bu sayfadan eski (sunucu sürümü ${v}) ve şunları çalıştıramaz: ${missing.map(f => FEATURE_NAMES()[f]).join(", ")}. Güncelle: yeni server/ klasörünü VPS'e kopyala ve "bash install.sh" komutunu tekrar çalıştır (server/README.md, "Updating the server"). Ya da bu ayarları quizden çıkar.`);
}
function askText(title, initial, label, help, okText, max){
  return new Promise(res => {
    let m;
    const f = h("input", {class: "sinput", id: "dlgname", maxlength: max || 120, value: initial || "", autocomplete: "off", enterkeyhint: "done"});
    const err = h("p", {class: "err", role: "alert"});
    const form = h("form", {class: "dlgbody", novalidate: true},
      h("h2", {text: title}),
      h("div", null, h("label", {class: "lbl2", for: "dlgname", text: label}), f),
      help ? h("p", {class: "help", text: help}) : null, err,
      h("div", {class: "dfoot"}, h("button", {class: "sbtn plain", type: "button", "data-dlg": "cancel", text: L("Cancel", "Vazgeç"), onclick: () => { m.close(); res(null); }}),
        h("button", {class: "sbtn primary", type: "submit", "data-dlg": "ok", text: okText || L("Save", "Kaydet")})));
    form.addEventListener("submit", ev => {
      ev.preventDefault();
      const n = cleanName(f.value).slice(0, max || 120);
      if (!n){ err.textContent = L("Type a name.", "Bir ad yaz."); f.focus(); return; }
      m.close(); res(n);
    });
    m = modal(title, form, () => res(null));
    setTimeout(() => { f.focus(); f.select(); }, 0);
  });
}

/* ---------- who is editing (shown to the team as "last changed by") ---------- */
const me = () => cleanName(store.get(K_ME) || "").slice(0, 30);
async function askMe(){
  const n = await askText(L("Your name", "Adın"), me(), L("Name", "Ad"),
    L("Shown next to the quizzes you change, so the team knows who did what. Kept in this browser.", "Değiştirdiğin quizlerin yanında görünür; ekip kimin ne yaptığını bilir. Bu tarayıcıda saklanır."), L("Save", "Kaydet"), 30);
  if (n == null) return false;
  store.set(K_ME, n); return true;
}
function relTime(ms){
  if (!ms) return "";
  const s = (Date.now() - ms) / 1000;
  if (s < 45) return L("just now", "az önce");
  if (s < 3600) return L(`${Math.round(s / 60)} min ago`, `${Math.round(s / 60)} dk önce`);
  if (s < 86400) return L(`${Math.round(s / 3600)} h ago`, `${Math.round(s / 3600)} sa önce`);
  if (s < 172800) return L("yesterday", "dün");
  return fmtWhen(ms);
}

/* ---------- what the draft is: meta.lid = its entry in this browser's list; meta.sid.. = the team quiz it is linked to ---------- */
let meta = {lid: null, sid: null, srev: 0, sbase: null, sname: null, sapi: null, sby: null, sat: 0};
function saveMeta(){ store.set(K_META, meta); }
function loadMeta(){
  const m = store.get(K_META) || {}, s = v => (typeof v === "string" ? v : null);
  meta = {lid: s(m.lid), sid: s(m.sid), srev: Number.isInteger(m.srev) ? m.srev : 0, sbase: s(m.sbase), sname: s(m.sname), sapi: s(m.sapi),
    sby: s(m.sby), sat: typeof m.sat === "number" ? m.sat : 0};
}
const canon = d => JSON.stringify(toFile(d));
const hasContent = d => !!d && d.questions.some(q => q.text.trim());
function setDraft(d, how){   // how.shared = the team quiz ({id, name, rev, by, updated}); how.lid = its entry in this browser
  draft = ensureIds(d); sync.note = null;
  const sh = how && how.shared;
  meta = {lid: sh ? null : (how && how.lid) || null, sid: sh ? sh.id : null, srev: sh ? sh.rev : 0, sbase: sh ? dataOf(draft) : null,
    sname: sh ? sh.name : null, sapi: sh ? API : null, sby: sh ? sh.by || null : null, sat: sh ? (sh.updated || 0) * 1000 : 0};
  sync.state = sh ? "ok" : "idle";
  saveMeta(); store.set(K_DRAFT, draft);
  selQid = draft.questions.length ? draft.questions[0].id : null;
  if (sh) startPull(); else stopPull();
}
function saveDraft(){
  store.set(K_DRAFT, draft);
  if (linked()) schedulePush(); else saveLocalCopy();
  paintStatus();
}
function doSave(){ if (linked()) pushNow(); else saveLocalCopy(); paintStatus(); }   // Ctrl+S: everything saves itself anyway

/* ---------- quizzes kept only in this browser (localStorage "quiz-saved": [{id, name, savedAt, quiz}], newest first) ---------- */
function localList(){
  const l = savedList(); let changed = false;
  l.forEach(x => { if (!goodQid(x.id)){ x.id = newQid(); changed = true; } });
  if (changed) writeSaved(l);
  return l;
}
function saveLocalCopy(){
  if (!draft || linked()) return true;
  if (!meta.lid){ meta.lid = newQid(); saveMeta(); }
  const l = localList().filter(x => x.id !== meta.lid);
  // quiz: the export JSON (what older pages read); draft: the editor's own data, kept exactly (unfinished answers, ids)
  l.unshift({id: meta.lid, name: cleanName(draft.title) || L("Untitled quiz", "Başlıksız quiz"), savedAt: Date.now(), quiz: toFile(draft), draft: JSON.parse(dataOf(draft))});
  const ok = writeSaved(l);
  if (!ok) notice = {kind: "err", text: L("This browser's storage is full or switched off: the quiz could not be kept here.", "Bu tarayıcının depolama alanı dolu ya da kapalı: quiz burada saklanamadı.")};
  return ok;
}
function dropLocal(id){ writeSaved(localList().filter(x => x.id !== id)); }
const localDraft = x => (x.draft && Array.isArray(x.draft.questions) ? cleanData(x.draft) : fromFile(x.quiz));

/* ---------- team quizzes: sending and receiving changes ---------- */
const PUSH_MS = 600, PULL_MS = 3000;
const sync = {busy: false, timer: 0, pullTimer: 0, state: "idle", note: null, noteAt: 0, fails: 0, err: null, again: false};
const dataOf = d => JSON.stringify({title: d.title, questions: d.questions});
const linked = () => !!(meta && meta.sid && meta.sapi === API);
const sDirty = () => linked() && !!draft && meta.sbase !== dataOf(draft);
const shareName = () => cleanName(draft.title) || meta.sname || L("Untitled quiz", "Başlıksız quiz");
const libOk = () => !!(serverInfo && (serverInfo.features || []).includes("library"));
// the last answers are kept, so the library draws at once on the next visit (and is updated a moment later)
const K_SINFO = "quiz-server-info", K_LIBC = "quiz-lib-cache";
let healthState = "unknown";   // "unknown" (not asked yet in this page view) | "ok" | "down"
(function(){ const c = store.get(K_SINFO); if (c && c.api === API && c.info && typeof c.info === "object") serverInfo = c.info; })();
function libWhy(){   // why there are no team quizzes, or null
  if (libOk()) return null;
  if (healthState === "unknown") return null;   // still asking
  if (!serverInfo) return L(`Can't reach the quiz server (${apiLabel()}). Quizzes are kept in this browser until it is back.`, `Quiz sunucusuna ulaşılamıyor (${apiLabel()}). Sunucu geri gelene kadar quizler bu tarayıcıda saklanır.`);
  return L(`The quiz server is older than this page (version ${serverInfo.version || "?"}) and cannot keep team quizzes. Update it to 1.3 (server/README.md, "Updating the server"). Until then quizzes are kept in this browser.`,
    `Quiz sunucusu bu sayfadan eski (sürüm ${serverInfo.version || "?"}) ve ekip quizlerini saklayamıyor. 1.3'e güncelle (server/README.md, "Updating the server"). O zamana kadar quizler bu tarayıcıda saklanır.`);
}
async function refreshHealth(){
  try { serverInfo = await call("health", undefined, 5000); healthState = "ok"; store.set(K_SINFO, {api: API, info: serverInfo}); }
  catch (e){ serverInfo = null; healthState = "down"; }
  return serverInfo;
}
function cleanData(x){   // a draft from the server or this browser's list, made safe for the editor (whoever wrote it)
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
function mergeDrafts(base, mine, theirs){   // three-way, question by question (by id)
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
  if (!sDirty()){ if (sync.state === "saving"){ sync.state = "ok"; paintStatus(); } return; }
  const sent = dataOf(draft), id = meta.sid;
  sync.busy = true; sync.again = false; if (sync.state !== "offline") sync.state = "saving"; paintStatus();
  try {
    const r = await call("lib-save", {id, rev: meta.srev, name: shareName(), data: JSON.parse(sent), by: me()}, 15000);
    if (meta.sid === id){ meta.srev = r.rev; meta.sbase = sent; meta.sname = r.name; meta.sby = r.by || null; meta.sat = r.updated * 1000; saveMeta(); }
    sync.state = "ok"; sync.fails = 0;
  } catch (e){
    if (e.code === "conflict" && e.body && e.body.current && meta.sid === id){ sync.busy = false; takeRemote(e.body.current); sync.again = true; }
    else if (e.code === "lib_not_found" && meta.sid === id){ sync.busy = false; lostShared(); return; }
    else if (e.code === "bad_input" || e.code === "too_large"){ sync.state = "error"; sync.err = errText(e); }
    else { sync.state = "offline"; sync.fails++; sync.busy = false; paintStatus(); schedulePush(Math.min(15000, 2000 * sync.fails)); return; }
  }
  sync.busy = false;
  if (sync.again || sDirty()){ sync.again = false; if (sDirty() && sync.state !== "error") schedulePush(); }
  paintStatus();
}
async function flush(){   // before leaving a team quiz: send what is still waiting (a merge may need a second send)
  for (let tries = 0; tries < 3 && linked() && sDirty(); tries++){
    for (let k = 0; k < 50 && sync.busy; k++) await new Promise(r => setTimeout(r, 100));
    clearTimeout(sync.timer); sync.timer = 0;
    await push();
    if (sync.state === "offline" || sync.state === "error") break;
  }
  return !sDirty();
}
function takeRemote(cur){   // cur = {id, name, rev, by, updated, data}: a newer revision than meta.srev
  if (!linked() || cur.id !== meta.sid || !(cur.rev > meta.srev)) return;
  const theirs = cleanData(cur.data);
  let base = null; try { base = meta.sbase ? cleanData(JSON.parse(meta.sbase)) : null; } catch (e) {}
  const mine = draft, changedHere = meta.sbase !== dataOf(mine);
  const next = changedHere && base ? mergeDrafts(base, mine, theirs) : theirs;
  meta.srev = cur.rev; meta.sbase = dataOf(theirs); meta.sname = cur.name; meta.sby = cur.by || null; meta.sat = (cur.updated || 0) * 1000; saveMeta();
  if (cur.by !== me() || !cur.by){ sync.note = cur.by || L("Someone", "Biri"); sync.noteAt = Date.now(); }
  if (dataOf(next) !== dataOf(mine)){ draft = next; store.set(K_DRAFT, draft); redrawKeepFocus(); }
  if (sDirty()) schedulePush();
  paintStatus();
}
function lostShared(){   // the team quiz was deleted on the server: the copy here becomes a quiz of this browser
  const n = meta.sname || shareName();
  meta = {lid: null, sid: null, srev: 0, sbase: null, sname: null, sapi: null, sby: null, sat: 0}; saveMeta(); stopPull();
  sync.state = "idle"; saveLocalCopy();
  notice = {kind: "warn", text: L(`“${n}” was deleted from the server by someone. Your copy is kept in this browser.`, `“${n}” biri tarafından sunucudan silindi. Kopyan bu tarayıcıda saklanıyor.`),
    action: libOk() ? {label: L("Save to team again", "Tekrar ekibe kaydet"), run: toTeam} : null};
  if (screenKey === "editor" && view === "studio") go("local", true);
}
function stopPull(){ clearTimeout(sync.pullTimer); sync.pullTimer = 0; }
function startPull(ms){ stopPull(); sync.pullTimer = setTimeout(pull, ms == null ? PULL_MS : ms); }
async function pull(){
  stopPull();
  if (screenKey !== "editor" || view !== "studio" || !linked()) return;
  if (!document.hidden && !sync.busy){
    const id = meta.sid;
    try {
      const r = await call("lib-get", {id, rev: meta.srev}, 8000);
      if (!r.same && meta.sid === id && !sync.busy) takeRemote(r);
      if (sync.state === "offline"){ sync.state = "ok"; sync.fails = 0; if (sDirty()) pushNow(); paintStatus(); }
    } catch (e){
      if (e.code === "lib_not_found" && meta.sid === id) return lostShared();
      if (e instanceof ApiError && e.retry && sync.state !== "offline"){ sync.state = "offline"; paintStatus(); }
    }
  }
  if (screenKey === "editor" && view === "studio" && linked()) startPull();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden || screenKey !== "editor") return;
  if (view === "studio" && linked()) startPull(0);
  if (view === "library") refreshLibrary();
});
window.addEventListener("pagehide", () => { if (sDirty() && navigator.sendBeacon){   // a last save when the tab closes (text/plain: no preflight)
  try { navigator.sendBeacon(API + "/api/lib-save", new Blob([JSON.stringify({id: meta.sid, rev: meta.srev, name: shareName(), data: JSON.parse(dataOf(draft)), by: me()})], {type: "text/plain;charset=UTF-8"})); } catch (e) {}
} });
const shareURL = id => { const u = pageBase(); u.searchParams.set("host", "1"); u.searchParams.set("quiz", id);
  if (PARAM_API && PARAM_API !== DEFAULT_API) u.searchParams.set("api", PARAM_API); return u.href; };

/* ---------- moving between screens: the address says where we are (back/forward work) ---------- */
function go(where, replace){   // "library" | "local" | a team quiz id
  const url = where === "library" ? pageURL({host: "1"}) : pageURL({host: "1", quiz: where});
  if (location.pathname + location.search !== url) history[replace ? "replaceState" : "pushState"](null, "", url);
  return route();
}
window.addEventListener("popstate", () => { if (role === "host" && !H && screenKey === "editor") route(); });
async function route(){
  if (H) return;   // a room is open: its screens own the page
  stopLoop(); screenKey = "editor"; screenUpdate = null; closeMenu();
  const q = new URLSearchParams(location.search).get("quiz");
  if (!q){ if (view !== "library" && view !== null && linked()) await flush(); return showLibrary(); }
  if (q === "local"){ if (!draft || linked()) return go("library", true); view = "studio"; stopPull(); return drawStudio(); }
  return openTeamQuiz(q);
}
async function renderEditor(){   // called when the host has no room (start, a room ended, the language changed)
  stopLoop(); screenKey = "editor"; screenUpdate = null;
  if (hostMsg){ notice = {kind: "warn", text: hostMsg}; hostMsg = null; }
  if (!draft){
    const d = store.get(K_DRAFT);
    if (d && Array.isArray(d.questions)){
      const om = store.get(K_META) || {};
      draft = ensureIds(cleanData(d)); loadMeta();
      if (!linked() && !meta.lid && hasContent(draft)){   // a draft from before the studio: keep it in this browser's list
        const same = typeof om.name === "string" ? localList().find(x => x.name === om.name) : null;
        if (same){ meta.lid = same.id; saveMeta(); saveLocalCopy(); }
        else if (!(om.shipped && om.base === canon(draft))) saveLocalCopy();   // (an untouched shipped quiz is not worth keeping)
      }
    }
  }
  if (pendingEdit != null){ const data = pendingEdit; pendingEdit = null; if (await takeEditLink(data)) return go("local", true); }
  return route();
}
const drawEditor = () => (view === "studio" ? drawStudio() : drawLibrary());
async function openTeamQuiz(id){
  if (linked() && meta.sid === id && draft){
    view = "studio"; drawStudio(); if (sDirty()) pushNow(); startPull(0); return;
  }
  view = "studio-loading";
  $("app").replaceChildren(h("div", {class: "lib"}, h("p", {class: "muted", text: L("Opening the quiz…", "Quiz açılıyor…")})));
  if (!libOk()) await refreshHealth();
  let r;
  try { r = await call("lib-get", {id}, 10000); }
  catch (e){
    notice = {kind: "err", text: e.code === "lib_not_found" ? L("That quiz is not on the server (someone may have deleted it).", "O quiz sunucuda yok (biri silmiş olabilir).")
      : L("Could not open the quiz: ", "Quiz açılamadı: ") + errText(e)};
    return go("library", true);
  }
  if (!(await leaveDraft())) return;
  setDraft(cleanData(r.data), {shared: r});
  view = "studio"; drawStudio(); window.scrollTo(0, 0);
}
async function leaveDraft(){   // before another quiz replaces the draft: nothing may be lost
  if (linked() && !(await flush())){
    const id = newQid();
    const l = localList(); l.unshift({id, name: shareName() + L(" (unsent changes)", " (gönderilemeyen değişiklikler)"), savedAt: Date.now(), quiz: toFile(draft), draft: JSON.parse(dataOf(draft))}); writeSaved(l);
    notice = {kind: "warn", text: L("Some changes could not reach the server; they are kept in this browser's list.", "Bazı değişiklikler sunucuya ulaşamadı; bu tarayıcının listesinde saklanıyor.")};
  } else if (!linked()) saveLocalCopy();
  return true;
}

/* ---------- small UI pieces ---------- */
function ico(name){   // stroke icons (16px), drawn here so the page needs no icon font
  const P = {back: "M15 18l-6-6 6-6", plus: "M12 5v14M5 12h14", play: "M7 5l12 7-12 7z", share: "M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v14",
    chev: "M6 9l6 6 6-6", up: "M12 19V5M5 12l7-7 7 7", down: "M12 5v14M19 12l-7 7-7-7", copy: "M9 9h11v11H9zM5 15V4h11", trash: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
    search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0", refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
    upload: "M12 16V4M7 9l5-5 5 5M4 20h16", more: "M5 12h.01M12 12h.01M19 12h.01", link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    next: "M9 18l6-6-6-6", cloud: "M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z", laptop: "M4 6h16v10H4zM2 20h20"};
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "ic"); s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", P[name] || ""); s.append(p);
  return s;
}
const btn = (cls, text, onclick, extra) => h("button", Object.assign({class: "sbtn " + cls, type: "button", onclick}, extra || {}), extra && extra.icon ? ico(extra.icon) : null, text ? h("span", {text}) : null);
function iconBtn(icon, label, onclick, extra){ return h("button", Object.assign({class: "ibtn2", type: "button", title: label, "aria-label": label, onclick}, extra || {}), ico(icon)); }
let menuEl = null;
function closeMenu(){ if (menuEl){ menuEl.remove(); menuEl = null; document.removeEventListener("pointerdown", menuAway, true); document.removeEventListener("keydown", menuKey, true); } }
function menuAway(ev){ if (menuEl && !menuEl.contains(ev.target) && !(menuEl._anchor && menuEl._anchor.contains(ev.target))) closeMenu(); }
function menuKey(ev){ if (ev.key === "Escape"){ ev.stopPropagation(); const a = menuEl && menuEl._anchor; closeMenu(); if (a) a.focus(); } }
function openMenu(anchor, items, id){   // items: [{label, icon, run, danger, sep}]
  const wasOpen = menuEl && menuEl._anchor === anchor;
  closeMenu(); if (wasOpen) return;
  const m = h("div", {class: "smenu", role: "menu", id: id || null});
  items.forEach(it => {
    if (!it) return;
    if (it.sep){ m.append(h("div", {class: "msep"})); return; }
    m.append(h("button", {type: "button", role: "menuitem", class: it.danger ? "danger" : null, "data-m": it.key || null, disabled: it.disabled || null,
      onclick: () => { closeMenu(); it.run(); }}, it.icon ? ico(it.icon) : null, h("span", {text: it.label})));
  });
  document.body.append(m);
  const r = anchor.getBoundingClientRect(), w = m.offsetWidth;
  m.style.top = Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 6) + "px";
  m.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + "px";
  m._anchor = anchor; menuEl = m;
  document.addEventListener("pointerdown", menuAway, true); document.addEventListener("keydown", menuKey, true);
  const f = m.querySelector("button:not([disabled])"); if (f) f.focus();
}
function noticeBox(){
  if (!notice) return null;
  const n = notice;
  const el = h("div", {class: "snotice " + (n.kind || "info"), id: "notice", role: n.kind === "err" ? "alert" : "status"},
    h("span", {class: "grow", text: n.text}),
    n.action ? btn("plain small", n.action.label, () => { notice = null; n.action.run(); }, {id: "noticeact"}) : null,
    iconBtn("plus", L("Dismiss", "Kapat"), () => { notice = null; el.remove(); }, {class: "ibtn2 x"}));
  notice = null;   // shown once
  return el;
}
function pageHead(title, desc, right, crumb){
  return h("div", {class: "phead"},
    h("div", {class: "phead-l"}, crumb || null, typeof title === "string" ? h("h1", {class: "ptitle", text: title}) : title, desc ? (typeof desc === "string" ? h("p", {class: "pdesc", text: desc}) : desc) : null),
    h("div", {class: "phead-r"}, right));
}
function meChip(){
  const n = me();
  return h("button", {class: "chipbtn" + (n ? "" : " empty"), type: "button", id: "mechip", title: L("Your name, shown to the team", "Ekibe görünen adın"),
    onclick: async () => { if (await askMe()) drawEditor(); }}, ico("user"), h("span", {text: n || L("Add your name", "Adını ekle")}));
}
function fileInput(onfile){
  const f = h("input", {type: "file", accept: ".json,application/json", hidden: true});
  f.addEventListener("change", () => {
    const x = f.files && f.files[0]; if (!x) return;
    const rd = new FileReader();
    rd.onload = () => { let d; try { d = fromFile(JSON.parse(String(rd.result))); } catch (e){ notice = {kind: "err", text: L("Could not import: ", "İçe aktarılamadı: ") + (e && e.message || e)}; drawEditor(); return; } onfile(d); };
    rd.readAsText(x); f.value = "";
  });
  return f;
}

/* ====================================================================== the library */
let libState = {items: null, err: null, at: 0, fresh: false}, libSearch = "", libTimer = 0;
(function(){ const c = store.get(K_LIBC); if (c && c.api === API && Array.isArray(c.items)) libState = {items: c.items, err: null, at: c.at || 0, fresh: false}; })();
async function loadLibrary(){   // the server check and the list, at the same time
  // (the list is asked at the same time only from a server known to keep team quizzes: an older one answers 404)
  const both = libOk();
  const [, r] = await Promise.all([refreshHealth(), both ? call("lib-list", {}, 8000).catch(e => e) : null]);
  if (!both && libOk()) return loadLibrary();
  if (!libOk()){ libState = {items: null, err: null, at: 0, fresh: true}; return; }
  if (r instanceof Error) libState = {items: libState.items, err: r, at: libState.at, fresh: true};
  else { libState = {items: r.quizzes || [], err: null, at: Date.now(), fresh: true}; store.set(K_LIBC, {api: API, items: libState.items, at: libState.at}); }
}
async function refreshLibrary(){ await loadLibrary(); if (screenKey === "editor" && view === "library") drawLibraryBody(); }
async function showLibrary(){
  view = "library"; stopPull();
  drawLibrary();
  await loadLibrary();
  if (screenKey === "editor" && view === "library") drawLibraryBody();
  clearInterval(libTimer);
  libTimer = setInterval(() => { if (screenKey !== "editor" || view !== "library"){ clearInterval(libTimer); return; } if (!document.hidden) refreshLibrary(); }, 15000);
}
function drawLibrary(){
  if (screenKey !== "editor" || view !== "library") return;
  closeMenu();
  const imp = fileInput(d => createQuiz(d, cleanName(d.title) || L("Imported quiz", "İçe aktarılan quiz")));
  const search = h("input", {class: "sinput search", id: "libsearch", type: "search", value: libSearch, placeholder: L("Search quizzes…", "Quiz ara…"), "aria-label": L("Search quizzes", "Quiz ara"), autocomplete: "off"});
  search.addEventListener("input", () => { libSearch = search.value; drawLibraryBody(); });
  $("app").replaceChildren(h("div", {class: "lib studio-ui"},
    pageHead(L("Quizzes", "Quizler"), L("The team's quizzes live on the quiz server: open one to carry on where someone left off, or start a new one. Everything saves by itself.",
      "Ekibin quizleri quiz sunucusunda durur: birini açıp kaldığı yerden devam et ya da yenisini başlat. Her şey kendiliğinden kaydedilir."),
      [me() ? meChip() : null, btn("plain", L("Import JSON", "JSON içe aktar"), () => imp.click(), {id: "import", icon: "upload"}), btn("primary", L("New quiz", "Yeni quiz"), newQuizDialog, {id: "newquiz", icon: "plus"}), imp]),
    noticeBox(),
    me() ? null : nameBanner(),
    h("div", {class: "scard controls"},
      h("label", {class: "ctl-l", for: "libsearch", text: L("Search", "Ara")}), search,
      h("span", {class: "grow"}),
      h("span", {class: "schip", id: "libstate"}),
      iconBtn("refresh", L("Refresh", "Yenile"), () => refreshLibrary(), {id: "librefresh"})),
    h("div", {id: "libbody", class: "libbody"})));
  drawLibraryBody();
}
function nameBanner(){
  const f = h("input", {class: "sinput", id: "mename", maxlength: 30, placeholder: L("e.g. Emir", "ör. Emir"), autocomplete: "name", "aria-label": L("Your name", "Adın")});
  const form = h("form", {class: "snotice info namebar", id: "namebar"},
    h("span", {class: "grow", text: L("What's your name? Your teammates will see who changed a quiz last.", "Adın ne? Ekip arkadaşların bir quizi en son kimin değiştirdiğini görür.")}),
    f, h("button", {class: "sbtn primary small", type: "submit", text: L("Save", "Kaydet")}));
  form.addEventListener("submit", ev => { ev.preventDefault(); const n = cleanName(f.value).slice(0, 30); if (!n){ f.focus(); return; } store.set(K_ME, n); drawLibrary(); });
  return form;
}
function drawLibraryBody(){
  const body = $("libbody"); if (!body) return;
  const st = $("libstate");
  const why = libWhy();
  if (st){
    st.className = "schip " + (why ? "err" : libState.err ? "stale" : libState.items && libState.fresh ? "" : "busy");
    st.textContent = why ? L("No team server", "Ekip sunucusu yok") : libState.err ? L("Offline · showing the last list", "Çevrimdışı · son liste gösteriliyor")
      : libState.items && !libState.fresh ? L("Updating…", "Güncelleniyor…")
      : libState.items ? L(`Quiz server · updated ${new Date(libState.at).toLocaleTimeString(isTR() ? "tr-TR" : "en-GB", {hour: "2-digit", minute: "2-digit"})}`, `Quiz sunucusu · ${new Date(libState.at).toLocaleTimeString("tr-TR", {hour: "2-digit", minute: "2-digit"})} güncellendi`)
      : L("Loading…", "Yükleniyor…");
  }
  const q = libSearch.trim().toLocaleLowerCase(isTR() ? "tr" : "en");
  const hit = name => !q || name.toLocaleLowerCase(isTR() ? "tr" : "en").includes(q);
  const team = (libState.items || []).filter(x => hit(x.name));
  const local = localList().filter(x => hit(x.name));
  // team quizzes
  let teamBody;
  if (why) teamBody = h("div", {class: "empty"}, h("b", {text: L("Team quizzes are not available", "Ekip quizleri kullanılamıyor")}), h("p", {text: why}),
    btn("plain small", L("Try again", "Tekrar dene"), async () => { await refreshHealth(); refreshLibrary(); drawLibrary(); }, {icon: "refresh"}));
  else if (!libState.items) teamBody = libState.err ? h("div", {class: "empty"}, h("p", {class: "muted", text: errText(libState.err)}))
    : h("div", {class: "skel", "aria-label": L("Loading the team's quizzes…", "Ekibin quizleri yükleniyor…")}, h("i"), h("i"), h("i"));
  else if (!libState.items.length) teamBody = h("div", {class: "empty"},
    h("b", {text: L("No team quizzes yet", "Henüz ekip quizi yok")}),
    h("p", {text: L("Create the first one: everyone who opens this page will see it and can edit it.", "İlkini oluştur: bu sayfayı açan herkes onu görür ve düzenleyebilir.")}),
    h("div", {class: "row"}, btn("primary small", L("New quiz", "Yeni quiz"), newQuizDialog, {icon: "plus"}),
      btn("plain small", L("Start from “Calculating Love”", "“Calculating Love” ile başla"), async () => { try { const d = await loadShipped("calculating-love"); createQuiz(d, d.title); } catch (e){ notice = {kind: "err", text: e.message}; drawLibrary(); } }, {id: "seedcl"})));
  else if (!team.length) teamBody = h("div", {class: "empty"}, h("p", {class: "muted", text: L("No team quiz matches the search.", "Aramayla eşleşen ekip quizi yok.")}));
  else teamBody = h("table", {class: "stable", id: "teamtable"},
    h("thead", null, h("tr", null, h("th", {text: L("Quiz", "Quiz")}), h("th", {class: "hide-s", text: L("Last change", "Son değişiklik")}), h("th", {class: "acts", text: ""}))),
    h("tbody", null, team.map(teamRow)));
  const parts = [h("section", {class: "scard", id: "teamcard"},
    h("div", {class: "scard-head"}, h("h2", {class: "scard-title"}, ico("cloud"), h("span", {text: L("Team quizzes", "Ekip quizleri")})),
      libState.items && libState.items.length ? h("span", {class: "pill", text: String(libState.items.length)}) : null,
      h("span", {class: "grow"}), h("span", {class: "csub hide-s", text: L("Everyone sees and edits these", "Herkes görür ve düzenler")})),
    teamBody)];
  if (localList().length) parts.push(h("section", {class: "scard", id: "localcard"},
    h("div", {class: "scard-head"}, h("h2", {class: "scard-title"}, ico("laptop"), h("span", {text: L("Only in this browser", "Yalnızca bu tarayıcıda")})),
      h("span", {class: "pill gray", text: String(localList().length)}), h("span", {class: "grow"}),
      h("span", {class: "csub hide-s", text: libOk() ? L("Move them to the team to share them", "Paylaşmak için ekibe taşı") : L("Kept in this browser's storage", "Bu tarayıcının deposunda saklanır")})),
    local.length ? h("table", {class: "stable", id: "localtable"}, h("tbody", null, local.map(localRow)))
      : h("div", {class: "empty"}, h("p", {class: "muted", text: L("No quiz in this browser matches the search.", "Aramayla eşleşen yerel quiz yok.")}))));
  body.replaceChildren(...parts);
}
function teamRow(x){
  const open = () => go(x.id);
  const here = linked() && meta.sid === x.id;
  const more = iconBtn("more", L("More", "Daha fazla"), ev => openMenu(ev.currentTarget, [
    {label: L("Copy share link", "Paylaşım linkini kopyala"), icon: "link", key: "link", run: () => showLink("share", shareURL(x.id), x.name)},
    {label: L("Duplicate", "Kopyasını oluştur"), icon: "copy", key: "dup", run: () => duplicateTeam(x)},
    {label: L("Download JSON", "JSON indir"), icon: "down", key: "json", run: async () => { try { const r = await call("lib-get", {id: x.id}); downloadQuiz(cleanData(r.data)); } catch (e){ notice = {kind: "err", text: errText(e)}; drawLibrary(); } }},
    {sep: true},
    {label: L("Delete for everyone…", "Herkes için sil…"), icon: "trash", key: "del", danger: true, run: () => deleteTeam(x)}]), {"data-s": "more"});
  const tr = h("tr", {class: "clickrow" + (here ? " here" : ""), "data-id": x.id},
    h("td", null, h("div", {class: "cellname"}, h("b", {class: "sname", text: x.name}),
      h("span", {class: "muted small", text: L(`${x.count} question${x.count === 1 ? "" : "s"}`, `${x.count} soru`)}, h("span", {class: "show-s", text: " · " + (x.by || "—") + " · " + relTime(x.updated * 1000)}),
        here ? h("b", {class: "openmark", text: L(" · open in this tab", " · bu sekmede açık")}) : null))),
    h("td", {class: "hide-s"}, h("div", {class: "cellname"}, h("span", {text: x.by || L("Someone", "Biri")}), h("span", {class: "muted small", text: relTime(x.updated * 1000)}))),
    h("td", {class: "acts"}, h("div", {class: "rowacts"},
      btn("plain small", L("Edit", "Düzenle"), open, {"data-s": "open"}),
      btn("plain small", L("Start", "Başlat"), ev => playTeam(x, ev.currentTarget), {icon: "play", "data-s": "play", title: L("Open a room with this quiz", "Bu quizle oda aç")}),
      more)));
  tr.addEventListener("click", ev => { if (!ev.target.closest("button")) open(); });
  return tr;
}
function localRow(x){
  const more = iconBtn("more", L("More", "Daha fazla"), ev => openMenu(ev.currentTarget, [
    {label: L("Download JSON", "JSON indir"), icon: "down", key: "json", run: () => downloadQuiz(localDraft(x))},
    {sep: true},
    {label: L("Delete from this browser…", "Bu tarayıcıdan sil…"), icon: "trash", key: "del", danger: true, run: async () => {
      if (!(await ask(L(`Delete “${x.name}” from this browser? This cannot be undone.`, `“${x.name}” bu tarayıcıdan silinsin mi? Geri alınamaz.`), L("Delete", "Sil"), true))) return;
      dropLocal(x.id); if (!linked() && meta.lid === x.id){ meta.lid = null; saveMeta(); draft = null; store.del(K_DRAFT); } drawLibraryBody(); }}]), {"data-s": "more"});
  const open = () => openLocal(x);
  const tr = h("tr", {class: "clickrow", "data-lid": x.id},
    h("td", null, h("div", {class: "cellname"}, h("b", {class: "sname", text: x.name}),
      h("span", {class: "muted small", text: L(`${(x.quiz.questions || []).length} question${(x.quiz.questions || []).length === 1 ? "" : "s"} · saved ${relTime(x.savedAt)}`, `${(x.quiz.questions || []).length} soru · ${relTime(x.savedAt)} kaydedildi`)}))),
    h("td", {class: "acts"}, h("div", {class: "rowacts"},
      libOk() ? btn("plain small", L("Move to team", "Ekibe taşı"), () => moveToTeam(x), {icon: "cloud", "data-s": "toteam"}) : null,
      btn("plain small", L("Edit", "Düzenle"), open, {"data-s": "open"}),
      more)));
  tr.addEventListener("click", ev => { if (!ev.target.closest("button")) open(); });
  return tr;
}
function downloadQuiz(d){
  const blob = new Blob([JSON.stringify(toFile(d), null, 2) + "\n"], {type: "application/json"});
  const a = h("a", {href: URL.createObjectURL(blob), download: (cleanName(d.title) || "quiz").replace(/[^\w\-çğıöşüÇĞİÖŞÜ ]+/g, "").trim().replace(/\s+/g, "-") + ".json"});
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
async function createQuiz(d, name){   // a new quiz (blank, template or import): on the team server when there is one, else here
  d = ensureIds(JSON.parse(JSON.stringify(d)));
  d.title = cleanName(name) || cleanName(d.title) || L("Untitled quiz", "Başlıksız quiz");
  if (!(await leaveDraft())) return;
  if (!libOk()) await refreshHealth();
  if (libOk()){
    try {
      const r = await call("lib-save", {name: d.title, data: d, by: me()}, 15000);
      setDraft(d, {shared: r}); return go(r.id);
    } catch (e){ notice = {kind: "warn", text: L("Could not save it on the server (", "Sunucuya kaydedilemedi (") + errText(e) + L("): it is kept in this browser for now.", "): şimdilik bu tarayıcıda saklanıyor.")}; }
  }
  setDraft(d, {}); saveLocalCopy(); return go("local");
}
async function openLocal(x){
  if (!(await leaveDraft())) return;
  let d; try { d = localDraft(x); } catch (e){ notice = {kind: "err", text: L("This quiz cannot be read.", "Bu quiz okunamıyor.")}; return drawLibrary(); }
  setDraft(d, {lid: x.id}); go("local");
}
async function moveToTeam(x){   // a quiz of this browser becomes a team quiz (and leaves this browser's list)
  let d; try { d = ensureIds(localDraft(x)); } catch (e){ return; }
  try {
    const r = await call("lib-save", {name: cleanName(d.title) || x.name, data: d, by: me()}, 15000);
    dropLocal(x.id);
    if (!linked() && meta.lid === x.id) setDraft(d, {shared: r});
    notice = {kind: "info", text: L(`“${r.name}” is now a team quiz.`, `“${r.name}” artık bir ekip quizi.`), action: {label: L("Open", "Aç"), run: () => go(r.id)}};
    await refreshLibrary(); drawLibrary();
  } catch (e){ notice = {kind: "err", text: errText(e)}; drawLibrary(); }
}
async function toTeam(){   // the open local quiz becomes a team quiz
  if (!draft || linked()) return;
  if (!libOk()) await refreshHealth();
  if (!libOk()){ notice = {kind: "err", text: libWhy()}; return drawEditor(); }
  const d = ensureIds(JSON.parse(dataOf(draft))), lid = meta.lid;
  try {
    const r = await call("lib-save", {name: cleanName(d.title) || L("Untitled quiz", "Başlıksız quiz"), data: d, by: me()}, 15000);
    if (lid) dropLocal(lid);
    setDraft(d, {shared: r}); selQid = selQid || (d.questions[0] && d.questions[0].id);
    notice = {kind: "info", text: L("Saved to the team. Send the share link to your teammates, or let them pick it from the list.", "Ekibe kaydedildi. Paylaşım linkini ekip arkadaşlarına gönder ya da listeden seçsinler.")};
    await go(r.id, true);
    showLink("share", shareURL(r.id), r.name);
  } catch (e){ notice = {kind: "err", text: errText(e)}; drawEditor(); }
}
async function duplicateTeam(x){
  try {
    const r = await call("lib-get", {id: x.id}, 10000);
    const d = cleanData(r.data); d.questions.forEach(q => { q.id = newQid(); });
    await createQuiz(d, cleanName(r.name + L(" (copy)", " (kopya)")));
  } catch (e){ notice = {kind: "err", text: errText(e)}; drawEditor(); }
}
async function deleteTeam(x){
  if (!(await ask(L(`Delete “${x.name}” for the whole team? Nobody will be able to open it any more.`, `“${x.name}” tüm ekip için silinsin mi? Artık kimse açamayacak.`), L("Delete for everyone", "Herkes için sil"), true))) return false;
  try { await call("lib-delete", {id: x.id}, 8000); } catch (e){ if (e.code !== "lib_not_found"){ notice = {kind: "err", text: errText(e)}; drawEditor(); return false; } }
  if (linked() && meta.sid === x.id){ meta = {lid: null, sid: null, srev: 0, sbase: null, sname: null, sapi: null, sby: null, sat: 0}; saveMeta(); stopPull(); draft = null; store.del(K_DRAFT); }
  notice = {kind: "info", text: L(`Deleted “${x.name}”.`, `“${x.name}” silindi.`)};
  if (view === "library"){ await refreshLibrary(); drawLibrary(); } else go("library");
  return true;
}
async function playTeam(x, b){
  if (b) b.disabled = true;
  try {
    const r = await call("lib-get", {id: x.id}, 10000);
    const d = cleanData(r.data), errs = validate(d), bad = Object.keys(errs).filter(k => k !== "all");
    if (Object.keys(errs).length){
      if (!(await leaveDraft())) return;
      setDraft(d, {shared: r});
      if (bad.length) selQid = d.questions[+bad[0]].id;
      notice = {kind: "warn", text: L("This quiz is not ready yet: finish the marked questions, then press “Open a room”.", "Bu quiz henüz hazır değil: işaretli soruları tamamla, sonra “Oda aç”a bas.")};
      return go(x.id);
    }
    await openRoom(toFile(d));
  } catch (e){ notice = {kind: "err", text: e.message && !e.code ? e.message : errText(e)}; drawEditor(); }
  finally { if (b) b.disabled = false; }
}
async function openRoom(file){   // throws Error(message) when the server can't run the quiz
  const need = needs(file);
  if (need.length){
    const s = await refreshHealth();
    if (!s) throw new Error(L(`Can't reach the quiz server (${apiLabel()}).`, `Quiz sunucusuna ulaşılamıyor (${apiLabel()}).`));
    const missing = need.filter(f => !(s.features || []).includes(f));
    if (missing.length) throw new Error(tooOld(missing));
  }
  const r = await call("create", {quiz: file}, 15000);
  stopPull(); clearInterval(libTimer); closeMenu();
  H = {api: API, room: r.room, key: r.key}; store.set(K_HOST, H);
  hst = r.state; hv = r.state.v; screenKey = null;
  render(); startHost();
}

/* ---------- new quiz: name + where to start from ---------- */
function newQuizDialog(){
  let m, pick = "blank";
  const name = h("input", {class: "sinput", id: "newname", maxlength: 120, placeholder: L("e.g. Campus quiz", "ör. Kampüs quizi"), autocomplete: "off"});
  const opts = [
    {k: "blank", t: L("Blank", "Boş"), d: L("One empty question to start with", "Başlamak için tek bir boş soru")},
    {k: "calculating-love", t: "Calculating Love", d: L("The talk's 7 questions (game theory, dating data)", "Konuşmanın 7 sorusu (oyun teorisi, flört verisi)")},
    {k: "sample", t: L("Sample quiz", "Örnek quiz"), d: L("A short Turkish sample with every question type", "Her soru türünden kısa bir Türkçe örnek")}];
  const grid = h("div", {class: "tpls", role: "radiogroup", "aria-label": L("Start from", "Başlangıç")});
  const paint = () => grid.querySelectorAll(".tpl").forEach(b => b.setAttribute("aria-checked", b.dataset.k === pick ? "true" : "false"));
  opts.forEach(o => grid.append(h("button", {class: "tpl", type: "button", role: "radio", "data-k": o.k, onclick: () => { pick = o.k; paint(); }},
    h("b", {text: o.t}), h("span", {text: o.d}))));
  paint();
  const err = h("p", {class: "err", role: "alert"});
  const where = libOk() ? L("Saved as a team quiz: everyone can see and edit it.", "Ekip quizi olarak kaydedilir: herkes görüp düzenleyebilir.")
    : (libWhy() || "");
  const form = h("form", {class: "dlgbody", novalidate: true},
    h("h2", {text: L("New quiz", "Yeni quiz")}),
    h("div", null, h("label", {class: "lbl2", for: "newname", text: L("Name", "Ad")}), name),
    h("div", null, h("span", {class: "lbl2", text: L("Start from", "Başlangıç")}), grid),
    h("p", {class: "help", text: where}), err,
    h("div", {class: "dfoot"}, h("button", {class: "sbtn plain", type: "button", "data-dlg": "cancel", text: L("Cancel", "Vazgeç"), onclick: () => m.close()}),
      h("button", {class: "sbtn primary", type: "submit", "data-dlg": "ok", text: L("Create", "Oluştur")})));
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    let d;
    try { d = pick === "blank" ? {title: "", questions: [blank("choice")]} : await loadShipped(pick); }
    catch (e){ err.textContent = L("Could not load the template: ", "Şablon yüklenemedi: ") + e.message; return; }
    m.close();
    createQuiz(d, cleanName(name.value) || (pick === "blank" ? "" : d.title));
  });
  m = modal(L("New quiz", "Yeni quiz"), form);
  setTimeout(() => name.focus(), 0);
}

/* ====================================================================== the studio (one quiz) */
const selIndex = () => { const i = draft.questions.findIndex(q => q.id === selQid); return i >= 0 ? i : (draft.questions.length ? 0 : -1); };
function drawStudio(){
  if (screenKey !== "editor" || view !== "studio" || !draft) return;
  closeMenu();
  const errs = validate(draft), i = selIndex();
  if (i >= 0) selQid = draft.questions[i].id;
  const title = h("input", {class: "titlein", id: "qtitle", maxlength: 120, value: draft.title, placeholder: L("Untitled quiz", "Başlıksız quiz"), "aria-label": L("Quiz title", "Quiz başlığı")});
  title.addEventListener("input", () => { draft.title = title.value; saveDraft(); });
  const imp = fileInput(async d => {
    if (hasContent(draft) && !(await ask(L(`Replace the questions of this quiz with the ${d.questions.length} questions from the file?`, `Bu quizin soruları dosyadaki ${d.questions.length} soruyla değiştirilsin mi?`), L("Replace", "Değiştir"), true))) return;
    draft.questions = ensureIds(d).questions; if (!cleanName(draft.title)) draft.title = d.title;
    selQid = draft.questions.length ? draft.questions[0].id : null; saveDraft(); drawStudio();
  });
  const tools = btn("plain", L("Tools", "Araçlar"), ev => openMenu(ev.currentTarget, [
    {label: L("Demo link (practice)", "Deneme linki (pratik)"), icon: "play", key: "demo", run: demoLink},
    linked() ? {label: L("Share link", "Paylaşım linki"), icon: "link", key: "share", run: () => showLink("share", shareURL(meta.sid), shareName())} : null,
    {label: L("Duplicate", "Kopyasını oluştur"), icon: "copy", key: "dup", run: () => { const d = JSON.parse(dataOf(draft)); d.questions.forEach(q => { q.id = newQid(); }); createQuiz(d, shareName() + L(" (copy)", " (kopya)")); }},
    {sep: true},
    {label: L("Download JSON", "JSON indir"), icon: "down", key: "export", run: () => downloadQuiz(draft)},
    {label: L("Replace questions from JSON…", "Soruları JSON'dan yükle…"), icon: "upload", key: "import", run: () => imp.click()},
    {label: L("Check the quiz server", "Quiz sunucusunu kontrol et"), icon: "refresh", key: "server", run: checkServerNotice},
    {sep: true},
    {label: linked() ? L("Delete for everyone…", "Herkes için sil…") : L("Delete from this browser…", "Bu tarayıcıdan sil…"), icon: "trash", key: "del", danger: true, run: deleteOpen}], "toolsmenu"), {id: "tools", icon: "chev"});
  const crumb = h("a", {class: "crumb", id: "back", href: pageURL({host: "1"}), onclick: ev => { ev.preventDefault(); go("library"); }}, ico("back"), h("span", {text: L("Quizzes", "Quizler")}));
  const where = linked() ? h("span", {class: "badge blue", title: L("Everyone in the team sees and edits this quiz", "Ekipteki herkes bu quizi görür ve düzenler")}, ico("cloud"), h("span", {text: L("Team quiz", "Ekip quizi")}))
    : h("span", {class: "badge gray", title: L("Kept only in this browser", "Yalnızca bu tarayıcıda saklanır")}, ico("laptop"), h("span", {text: L("This browser only", "Yalnızca bu tarayıcı")}));
  $("app").replaceChildren(h("div", {class: "studio studio-ui"},
    pageHead(title, h("div", {class: "pmeta"}, where, h("span", {class: "schip", id: "savestate"}), imp),
      [linked() ? btn("plain", L("Share", "Paylaş"), () => showLink("share", shareURL(meta.sid), shareName()), {id: "sharebtn", icon: "link"})
        : libOk() ? btn("plain", L("Save to team", "Ekibe kaydet"), toTeam, {id: "toteam", icon: "cloud"}) : null,
       tools,
       btn("primary", L("Open a room", "Oda aç"), openRoomFromStudio, {id: "openroom", icon: "play"})], crumb),
    noticeBox(),
    h("p", {class: "err", id: "starterr", role: "alert"}),
    h("div", {class: "sgrid"},
      h("aside", {class: "scard qside", "aria-label": L("Questions", "Sorular")},
        h("div", {class: "scard-head"}, h("h2", {class: "scard-title", text: L("Questions", "Sorular")}), h("span", {class: "pill", id: "qcount"}),
          h("span", {class: "grow"}), h("span", {class: "csub", id: "qready"})),
        h("ol", {class: "qlist", id: "qlist"}),
        h("div", {class: "qside-foot"}, btn("plain wide", L("Add a question", "Soru ekle"), ev => addMenu(ev.currentTarget), {id: "addq", icon: "plus"}))),
      h("section", {class: "scard qdetail", id: "qdetail"}))));
  drawList(errs); drawDetail(errs);
  paintStatus();
}
function drawList(errs){
  const ol = $("qlist"); if (!ol) return;
  errs = errs || validate(draft);
  const n = draft.questions.length, bad = draft.questions.filter((q, i) => errs[i]).length;
  $("qcount").textContent = String(n);
  const r = $("qready"); r.className = "csub " + (bad || !n ? "warn" : "ok");
  r.textContent = !n ? L("empty", "boş") : bad ? L(`${bad} to finish`, `${bad} eksik`) : L("ready to play", "oynamaya hazır");
  ol.replaceChildren(...draft.questions.map((q, i) => {
    const on = q.id === selQid, e = errs[i];
    const tags = [TYPE_SHORT()[q.type]];
    if (q.type !== "text" && q.poll) tags.push(L("poll", "anket"));
    if (q.type === "text" && !q.accept.some(a => a.trim())) tags.push(L("open", "açık uçlu"));
    if (q.anonymous) tags.push(L("anonymous", "anonim"));
    return h("li", {class: "qitem" + (on ? " on" : "") + (e ? " bad" : ""), "data-qid": q.id},
      h("button", {type: "button", class: "qpick", "aria-current": on ? "true" : null, title: e ? e.join(" ") : null, onclick: () => selectQ(q.id)},
        h("span", {class: "qn", text: String(i + 1)}),
        h("span", {class: "qbody"}, h("span", {class: "qtt" + (q.text.trim() ? "" : " empty"), text: q.text.trim() || L("Empty question", "Boş soru")}),
          h("span", {class: "qtags", text: tags.join(" · ")})),
        e ? h("span", {class: "qdot", "aria-label": L("unfinished", "eksik")}) : null));
  }));
  if (!n) ol.append(h("li", {class: "qempty muted", text: L("No questions yet.", "Henüz soru yok.")}));
}
function refreshSide(){   // after an edit in the detail panel: list, counters and the issue box, without touching the fields
  const errs = validate(draft);
  drawList(errs);
  const box = $("qissues"), i = selIndex();
  if (box){ const e = i >= 0 ? errs[i] : null; box.hidden = !e; box.textContent = e ? e.join(" ") : ""; }
}
function selectQ(qid, focus){
  selQid = qid; drawList(); drawDetail();
  const d = $("qdetail");
  if (d && window.matchMedia("(max-width: 900px)").matches) d.scrollIntoView({block: "start", behavior: "smooth"});
  if (focus){ const t = d && d.querySelector("textarea"); if (t) t.focus(); }
}
function addMenu(anchor){
  openMenu(anchor, ["choice", "text", "number", "percent"].map(t => ({label: TYPE_NAMES()[t], key: "add-" + t, run: () => addQuestion(t)})), "addmenu");
}
function addQuestion(t){
  const q = blank(t), i = selIndex();
  draft.questions.splice(i < 0 ? draft.questions.length : i + 1, 0, q);
  saveDraft(); selectQ(q.id, true);
}
const flagHelp = () => ({
  anonymous: [L("Anonymous", "Anonim"), L("The screen shows only totals and the distribution, never who answered what.", "Ekran yalnızca toplamları ve dağılımı gösterir, kimin ne cevap verdiğini asla göstermez.")],
  multi: [L("Several answers", "Birden fazla cevap"), L("Players can tick several options. Points: 1000 × (right − wrong ticks) ÷ correct options.", "Oyuncular birden fazla seçenek işaretleyebilir. Puan: 1000 × (doğru − yanlış işaret) ÷ doğru seçenek sayısı.")],
  poll: [L("No correct answer (poll)", "Doğru cevap yok (anket)"), L("Nobody gets points; the screen shows how the room answered.", "Kimse puan almaz; ekran salonun nasıl cevap verdiğini gösterir.")]});
function drawDetail(errs){
  const box = $("qdetail"); if (!box) return;
  errs = errs || validate(draft);
  const i = selIndex();
  if (i < 0){
    box.removeAttribute("data-qid");
    box.replaceChildren(h("div", {class: "empty big"}, h("b", {text: L("This quiz has no questions yet", "Bu quizde henüz soru yok")}),
      h("p", {text: L("Pick a type to add the first one.", "İlkini eklemek için bir tür seç.")}),
      h("div", {class: "row"}, ["choice", "text", "number", "percent"].map(t => btn("plain small", TYPE_NAMES()[t], () => addQuestion(t), {"data-add": t, icon: "plus"})))));
    return;
  }
  const q = draft.questions[i], n = draft.questions.length, id = "q" + i;
  box.dataset.qid = q.id; box.dataset.i = String(i);
  const set = (k, v) => { q[k] = v; saveDraft(); refreshSide(); };
  const redraw = () => { saveDraft(); drawList(); drawDetail(); };
  // header: number, type, actions
  const seg = h("div", {class: "seg", role: "radiogroup", "aria-label": L("Question type", "Soru türü")},
    ["choice", "text", "number", "percent"].map(t => h("button", {type: "button", role: "radio", class: "segb", "data-type": t, "aria-checked": q.type === t ? "true" : "false",
      onclick: () => { if (q.type === t) return; const b = blank(t); b.id = q.id; b.text = q.text; b.note = q.note; b.anonymous = !!q.anonymous; draft.questions[i] = b; redraw(); }}, TYPE_SHORT()[t])));
  const move = d => { const a = draft.questions, j = i + d; [a[i], a[j]] = [a[j], a[i]]; redraw(); };
  const head = h("div", {class: "scard-head qdhead"},
    h("h2", {class: "scard-title", text: L(`Question ${i + 1}`, `Soru ${i + 1}`)}), h("span", {class: "csub", text: L(`of ${n}`, `/ ${n}`)}),
    seg, h("span", {class: "grow"}),
    h("div", {class: "qtools"},
      iconBtn("up", L("Move up", "Yukarı taşı"), () => move(-1), {disabled: i === 0, "data-q": "up"}),
      iconBtn("down", L("Move down", "Aşağı taşı"), () => move(1), {disabled: i === n - 1, "data-q": "down"}),
      iconBtn("copy", L("Duplicate question", "Soruyu çoğalt"), () => { const c = JSON.parse(JSON.stringify(q)); c.id = newQid(); draft.questions.splice(i + 1, 0, c); saveDraft(); selectQ(c.id); }, {"data-q": "dup"}),
      iconBtn("trash", L("Delete question", "Soruyu sil"), async () => {
        if (q.text.trim() && !(await ask(L(`Delete question ${i + 1}?`, `${i + 1}. soru silinsin mi?`), L("Delete", "Sil"), true))) return;
        draft.questions.splice(i, 1); const nx = draft.questions[Math.min(i, draft.questions.length - 1)]; selQid = nx ? nx.id : null; redraw(); }, {"data-q": "del", class: "ibtn2 danger"})));
  const field = (label, el, help) => h("div", {class: "fld"}, h("label", {class: "lbl2", for: el.id, text: label}), el, help ? h("p", {class: "help", text: help}) : null);
  const inp = (k, attrs) => { const e = h("input", Object.assign({class: "sinput", id: id + k, value: q[k] == null ? "" : q[k]}, attrs || {})); e.addEventListener("input", () => set(k, e.value)); return e; };
  const text = h("textarea", {class: "sinput qtext-in", id: id + "t", maxlength: 400, rows: 3, value: q.text, placeholder: L("Type the question…", "Soruyu yaz…")});
  text.addEventListener("input", () => set("text", text.value));
  // the answer, by type
  let answer, answerTitle;
  if (q.type === "choice"){
    const multi = !!q.multi, poll = !!q.poll;
    if (multi && !Array.isArray(q.corrects)) q.corrects = [q.correct || 0];
    answerTitle = poll ? L("Options · a poll, no correct one", "Seçenekler · anket, doğrusu yok") : multi ? L("Options · tick every correct one", "Seçenekler · her doğruyu işaretle") : L("Options · tick the correct one", "Seçenekler · doğruyu işaretle");
    answer = h("div", {class: "opts"}, q.options.map((o, j) => {
      const mark = poll ? null : multi
        ? h("input", {type: "checkbox", class: "okmark", name: id + "m", checked: q.corrects.includes(j), "aria-label": L(`Option ${LETTERS[j]} is correct`, `${LETTERS[j]} seçeneği doğru`),
            onchange: ev => { const s_ = new Set(q.corrects); if (ev.target.checked) s_.add(j); else s_.delete(j); q.corrects = [...s_].sort((x, y) => x - y); saveDraft(); refreshSide(); }})
        : h("input", {type: "radio", class: "okmark", name: id + "c", checked: q.correct === j, "aria-label": L(`Option ${LETTERS[j]} is correct`, `${LETTERS[j]} seçeneği doğru`), onchange: () => set("correct", j)});
      const t = h("input", {class: "sinput", id: id + "o" + j, value: o, maxlength: 120, placeholder: L("Option ", "Seçenek ") + LETTERS[j], "aria-label": L("Option ", "Seçenek ") + LETTERS[j]});
      t.addEventListener("input", () => { q.options[j] = t.value; saveDraft(); refreshSide(); });
      return h("div", {class: "optrow2" + (!poll && (multi ? q.corrects.includes(j) : q.correct === j) ? " right" : "")}, h("span", {class: "opt-letter c" + j, text: LETTERS[j]}), t, mark,
        iconBtn("plus", L("Remove option", "Seçeneği sil"), () => {
          q.options.splice(j, 1);
          if (q.correct >= q.options.length || q.correct === j) q.correct = 0; else if (q.correct > j) q.correct--;
          if (Array.isArray(q.corrects)) q.corrects = q.corrects.filter(x => x !== j).map(x => (x > j ? x - 1 : x));
          redraw(); }, {disabled: q.options.length <= 2, class: "ibtn2 x"}));
    }), q.options.length < 6 ? btn("ghost small", L("Add option", "Seçenek ekle"), () => { q.options.push(""); redraw(); setTimeout(() => { const e = $(id + "o" + (q.options.length - 1)); if (e) e.focus(); }, 0); }, {icon: "plus", id: "addopt"}) : null);
  } else if (q.type === "text"){
    answerTitle = L("Accepted answers", "Kabul edilen cevaplar");
    const ta = h("textarea", {class: "sinput", id: id + "a", rows: 3, value: q.accept.join("\n"), placeholder: L("one accepted answer per line", "her satıra bir kabul edilen cevap")});
    ta.addEventListener("input", () => set("accept", ta.value.split("\n")));
    answer = h("div", null, ta, h("p", {class: "help", text: L("One per line. Capitals, extra spaces and I/İ/ı don't matter. Empty = an open question: no points, the answers appear on the screen.",
      "Her satıra bir tane. Büyük/küçük harf, fazla boşluk ve I/İ/ı fark etmez. Boş = açık uçlu soru: puan yok, cevaplar ekranda görünür.")}));
  } else {
    const pc = q.type === "percent";
    answerTitle = q.poll ? L("Answer · a poll", "Cevap · anket") : L("Correct answer and scoring", "Doğru cevap ve puanlama");
    const unit = pc ? null : field(L("Unit (optional)", "Birim (isteğe bağlı)"), inp("unit", {maxlength: 20, placeholder: L("e.g. km", "ör. km")}));
    answer = q.poll ? h("div", {class: "grid3"}, unit, h("p", {class: "help", text: L("No correct answer, no points. The screen shows a histogram with the average and median.", "Doğru cevap yok, puan yok. Ekran ortalama ve medyanla bir histogram gösterir.")}))
      : h("div", null, h("div", {class: "grid3"},
          field(L("Correct answer", "Doğru cevap") + (pc ? " (0–100)" : ""), inp("answer", {inputmode: "decimal"})),
          unit,
          field(L("Tolerance", "Tolerans"), inp("tolerance", {inputmode: "decimal", placeholder: pc ? "25" : L("half the answer", "cevabın yarısı")})),
          field(L("Lowest that scores", "Puan alan en düşük"), inp("low", {inputmode: "decimal", placeholder: L("answer − tolerance", "cevap − tolerans")})),
          field(L("Highest that scores", "Puan alan en yüksek"), inp("high", {inputmode: "decimal", placeholder: L("answer + tolerance", "cevap + tolerans")}))),
        h("p", {class: "help", text: L("Exact = 1000 points, falling in a straight line to 0 at the lowest and highest scoring answers (empty: the answer ∓ the tolerance).",
          "Tam isabet 1000 puan; puan alan en düşük ve en yüksek cevaba doğru düz bir çizgiyle 0'a iner (boşsa: cevap ∓ tolerans).")}));
  }
  // settings: switches with one line of help each
  const sw = k => {
    const [t, d] = flagHelp()[k];
    const c = h("input", {type: "checkbox", id: id + "f" + k, "data-flag": k, checked: !!q[k], role: "switch"});
    c.addEventListener("change", () => {
      q[k] = c.checked;
      if (k === "multi" && c.checked && !(q.corrects && q.corrects.length)) q.corrects = q.poll ? [] : [q.correct || 0];
      if (k === "multi" && !c.checked && q.corrects && q.corrects.length) q.correct = q.corrects[0];
      if (k === "anonymous"){ saveDraft(); refreshSide(); } else redraw();
    });
    return h("label", {class: "setrow", for: c.id}, h("span", {class: "setx"}, h("b", {text: t}), h("span", {text: d})), h("span", {class: "switch"}, c, h("i")));
  };
  const note = h("input", {class: "sinput", id: id + "n", maxlength: 400, value: q.note || "", placeholder: L("e.g. the source, shown with the answer", "ör. kaynak, cevapla birlikte gösterilir")});
  note.addEventListener("input", () => set("note", note.value));
  const e = errs[i];
  box.replaceChildren(head,
    h("div", {class: "qform"},
      h("div", {class: "snotice warn small", id: "qissues", role: "status", hidden: !e, text: e ? e.join(" ") : ""}),
      field(L("Question", "Soru"), text),
      h("div", {class: "fld"}, h("span", {class: "lbl2", text: answerTitle}), answer),
      h("div", {class: "fld"}, h("span", {class: "lbl2", text: L("Settings", "Ayarlar")}),
        h("div", {class: "sets"}, sw("anonymous"), q.type === "choice" ? sw("multi") : null, q.type !== "text" ? sw("poll") : null)),
      field(L("Note on the answer screen (optional)", "Cevap ekranında not (isteğe bağlı)"), note)),
    h("div", {class: "qdfoot"},
      btn("plain small", L("Previous", "Önceki"), () => selectQ(draft.questions[i - 1].id), {icon: "back", disabled: i === 0, id: "qprev"}),
      h("span", {class: "grow"}),
      i < n - 1 ? btn("plain small rev", L("Next", "Sonraki"), () => selectQ(draft.questions[i + 1].id), {icon: "next", id: "qnext"})
        : btn("plain small", L("Add a question", "Soru ekle"), ev => addMenu(ev.currentTarget), {icon: "plus", id: "qaddend"})));
}
function paintStatus(){
  const el = $("savestate"); if (!el || !draft) return;
  let cls = "", t;
  if (!linked()) t = L("Saved in this browser", "Bu tarayıcıda kaydedildi");
  else if (sync.state === "offline"){ cls = "stale"; t = L("Offline · kept here, will be sent", "Çevrimdışı · burada tutuluyor, gönderilecek"); }
  else if (sync.state === "error"){ cls = "err"; t = L("Not saved: ", "Kaydedilmedi: ") + (sync.err || ""); }
  else if (sDirty() || sync.state === "saving"){ cls = "busy"; t = L("Saving…", "Kaydediliyor…"); }
  else {
    const who = meta.sby || "", when = relTime(meta.sat);
    t = sync.note && Date.now() - sync.noteAt < 90000 ? L(`Updated with ${sync.note}'s changes · ${when}`, `${sync.note} değiştirdi · ${when}`)
      : L("Saved", "Kaydedildi") + (who ? " · " + who : "") + (when ? " · " + when : "");
  }
  el.className = "schip " + cls; el.textContent = t;
  el.title = linked() ? L("Every change is saved on the quiz server for the whole team.", "Her değişiklik tüm ekip için quiz sunucusuna kaydedilir.") : L("Kept in this browser's storage.", "Bu tarayıcının deposunda saklanır.");
}
setInterval(() => { if (screenKey === "editor" && view === "studio") paintStatus(); }, 20000);
function redrawKeepFocus(){   // rebuild the studio after someone else's change without losing the field being typed in
  if (screenKey !== "editor" || view !== "studio") return;
  const a = document.activeElement; let f = null;
  if (a && a.id && $("app").contains(a)){
    const card = a.closest("#qdetail");
    f = {id: a.id, qid: card ? card.dataset.qid : null, i: card ? card.dataset.i : null, s: a.selectionStart, e: a.selectionEnd};
  }
  const y = window.scrollY;
  if (f && f.qid) selQid = f.qid;
  drawStudio();
  window.scrollTo(0, y);
  if (!f) return;
  let id = f.id;
  if (f.qid && f.id.indexOf("q" + f.i) === 0){ const j = draft.questions.findIndex(q => q.id === f.qid); if (j < 0) return; id = "q" + j + f.id.slice(("q" + f.i).length); }
  const el = $(id);
  if (el){ el.focus({preventScroll: true}); try { if (f.s != null) el.setSelectionRange(f.s, f.e); } catch (e) {} }
}
function firstBad(errs){ const k = Object.keys(errs).filter(x => x !== "all").map(Number).sort((a, b) => a - b)[0]; return k == null ? null : draft.questions[k]; }
async function openRoomFromStudio(){
  const errs = validate(draft), out = $("starterr"), b = $("openroom");
  if (Object.keys(errs).length){
    const q = firstBad(errs); if (q) selectQ(q.id);
    out.textContent = errs.all ? errs.all.join(" ") : L(`${Object.keys(errs).length} question(s) to finish first: they are marked in the list.`, `Önce ${Object.keys(errs).length} soruyu tamamla: listede işaretliler.`);
    return;
  }
  out.textContent = ""; if (b) b.disabled = true;
  if (linked()) flush();
  try { await openRoom(toFile(draft)); }
  catch (e){ out.textContent = e.message && !e.code ? e.message : errText(e); if (b) b.disabled = false; }
}
async function demoLink(){
  const errs = validate(draft);
  if (Object.keys(errs).length){ const q = firstBad(errs); if (q) selectQ(q.id); $("starterr").textContent = L("A demo needs a complete quiz: finish the marked questions first.", "Deneme için quiz eksiksiz olmalı: önce işaretli soruları tamamla."); return; }
  try { showLink("demo", await demoLinkFor(toFile(draft)), shareName()); }
  catch (e){ $("starterr").textContent = linkErrText(e.code === "bad_quiz" || e.code === "bad_input" ? e : {code: "broken"}); }
}
async function checkServerNotice(){
  const s = await refreshHealth();
  const need = needs(toFile(draft)).filter(f => !(s && (s.features || []).includes(f)));
  notice = !s ? {kind: "err", text: L(`✗ Can't reach the quiz server at ${apiLabel()}.`, `✗ ${apiLabel()} adresindeki quiz sunucusuna ulaşılamıyor.`)}
    : need.length ? {kind: "err", text: tooOld(need)}
    : {kind: "info", text: L(`✓ Quiz server reachable: ${apiLabel()} (version ${s.version}).`, `✓ Quiz sunucusuna ulaşılıyor: ${apiLabel()} (sürüm ${s.version}).`) + (libOk() ? "" : " " + libWhy())};
  drawStudio();
}
async function deleteOpen(){
  if (linked()) return deleteTeam({id: meta.sid, name: shareName()});
  if (!(await ask(L(`Delete “${shareName()}” from this browser? This cannot be undone.`, `“${shareName()}” bu tarayıcıdan silinsin mi? Geri alınamaz.`), L("Delete", "Sil"), true))) return;
  if (meta.lid) dropLocal(meta.lid);
  meta.lid = null; saveMeta(); draft = null; store.del(K_DRAFT);
  go("library");
}
document.addEventListener("keydown", ev => {   // Alt+↑ / Alt+↓: previous / next question
  if (screenKey !== "editor" || view !== "studio" || !ev.altKey || (ev.key !== "ArrowUp" && ev.key !== "ArrowDown") || $("qdlg")) return;
  const i = selIndex(), j = i + (ev.key === "ArrowUp" ? -1 : 1);
  if (i < 0 || j < 0 || j >= draft.questions.length) return;
  ev.preventDefault(); selectQ(draft.questions[j].id);
});

/* ---------- an edit link (#q=…): the quiz opens here as a quiz of this browser, ready to be saved to the team ---------- */
async function takeEditLink(data){
  history.replaceState(null, "", location.pathname + location.search);   // a reload must not open it again
  let d;
  try { d = fromFile(await unpackQuiz(data)); }
  catch (e){ notice = {kind: "err", text: L("Could not open the edit link: ", "Düzenleme linki açılamadı: ") + linkErrText(e instanceof LinkError ? e : {code: "broken"})}; return false; }
  if (!(await leaveDraft())) return false;
  setDraft(d, {}); saveLocalCopy();
  if (!libOk()) await refreshHealth();
  notice = {kind: "info", text: L("Opened from an edit link and kept in this browser.", "Düzenleme linkinden açıldı ve bu tarayıcıda saklandı."), action: libOk() ? {label: L("Save to team", "Ekibe kaydet"), run: toTeam} : null};
  return true;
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

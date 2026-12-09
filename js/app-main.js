// The first version's Hinge Archive UI, made to run on any export loaded in the browser.
// Data: D = await HA.load.fromZip(file); RAW = HA.hingeBuild(D, labels); H = HA.v3privacy.mask(RAW, state).
// Every render function below is the first version's, run on H and re-run when H changes.
(function () {
const HA = window.HA = window.HA || {};
const P = HA.v3privacy;
let H = null, RAW = null, D = null, LABELS = null;
const params = new URLSearchParams(location.search);
const isHttp = /^https?:$/.test(location.protocol);

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const L = HA.L;
const fmt = n => HA.fmt(n);
const MON = () => HA.MON();
const fdate = d => HA.fdate(d);
const DAYS = () => HA.DAYS();
const NS = "http://www.w3.org/2000/svg";
const maxOf = (arr, d = 0) => arr.length ? Math.max(...arr) : d;
const priv = () => (H && H.privacy) || P.state;
const hand = () => RAW && RAW.labelSource === "hand";
const stub = (what, key) => `<div class="hiddenstub">🔒 ${esc(what)} ${L("hidden by your privacy settings", "gizlilik ayarların nedeniyle gizli")}${key ? ` · <button data-showkey="${key}">${L("show", "göster")}</button>` : ""}</div>`;
const matchName = n => L("Match", "Eşleşme") + " " + n;

/* ---------- environment ---------- */
const UA = navigator.userAgent || "";
const IOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const TOUCH = IOS || /Android/.test(UA) || (window.matchMedia && matchMedia("(pointer: coarse)").matches);
if (TOUCH) document.documentElement.classList.add("touch");
const isPhone = () => window.matchMedia && matchMedia("(max-width:720px)").matches;

/* ---------- theme + tabs ---------- */
$("#theme").onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.documentElement.dataset.theme = cur === "dark" ? "light" : "dark";
  try { localStorage.setItem("hinge-theme", document.documentElement.dataset.theme); } catch(e) {}
};
const done = {};   // lazily rendered tabs, reset when H changes
let curTab = "profiles";
function show(v){
  if (!$("#v-" + v)) v = "profiles";
  curTab = v;
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("on", b.dataset.v === v));
  document.querySelectorAll("section.view").forEach(s => s.classList.toggle("on", s.id === "v-" + v));
  closeFull();
  if (H){
    if (v === "stats" && !done.stats) { renderStats(); done.stats = 1; }
    if (v === "likes" && !done.likes) { renderLikes(); done.likes = 1; }
    if (v === "styles" && !done.styles) { renderStyles(); done.styles = 1; }
    if (v === "deep" && !done.deep) { renderDeep(); done.deep = 1; }
    addFs(); hydrate();
  }
  try { localStorage.setItem("hinge-tab", v); } catch(e) {}
  if (location.hash !== "#" + v) history.replaceState(null, "", location.pathname + location.search + "#" + v);
  window.scrollTo(0,0);
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b && b.dataset.v) show(b.dataset.v); };
window.addEventListener("hashchange", () => { const t = location.hash.slice(1); if (H && t && t !== curTab) route(t); });

/* ---------- tooltip (mouse hover, or tap on touch screens) ---------- */
const tip = $("#tip");
function tipOn(e, html){ if (!html) return; tip.innerHTML = html; tip.style.opacity = 1; tipMove(e); }
function tipMove(e){
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY - h - 10;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (x < 8) x = 8;
  if (y < 8) y = e.clientY + 16;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
function tipOff(){ tip.style.opacity = 0; }
function hover(el, html){
  el.addEventListener("mouseenter", e => tipOn(e, html)); el.addEventListener("mousemove", tipMove); el.addEventListener("mouseleave", tipOff);
  el.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") tipOn(e, html); });
}
document.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") tipOff(); }, true);
window.addEventListener("scroll", () => { if (TOUCH) tipOff(); }, {passive: true});

/* ---------- small svg helpers ---------- */
function svg(w, h){ const s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", `0 0 ${w} ${h}`); s.setAttribute("width", "100%"); s.style.maxWidth = w + "px"; s.style.display = "block"; return s; }
function el(tag, attrs, parent){ const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
function txt(parent, x, y, s, attrs={}){ const t = el("text", Object.assign({x, y}, attrs), parent); t.textContent = s; return t; }
// column with rounded data end, square at the baseline
function colPath(x, y, w, h){ const r = Math.min(4, w/2, h); if (h <= 0) return ""; return `M${x},${y+h}V${y+r}Q${x},${y} ${x+r},${y}H${x+w-r}Q${x+w},${y} ${x+w},${y+r}V${y+h}Z`; }
function barPathH(x, y, w, h){ const r = Math.min(4, h/2, w); if (w <= 0) return ""; return `M${x},${y}H${x+w-r}Q${x+w},${y} ${x+w},${y+r}V${y+h-r}Q${x+w},${y+h} ${x+w-r},${y+h}H${x}Z`; }
function niceMax(v){ if (!(v > 0)) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1,1.5,2,2.5,5,10]) if (m*p >= v) return m*p; }
function nTicks(max){ const l = max / Math.pow(10, Math.floor(Math.log10(max))); return l === 1.5 ? 3 : (l === 2.5 || l === 5) ? 5 : 4; }
function yGrid(g, x0, x1, y0, y1, max, ticks, f = fmt){
  const gg = el("g", {class:"grid"}, g);
  for (let i = 0; i <= ticks; i++){
    const v = max * i / ticks, y = y1 - (y1 - y0) * i / ticks;
    el("line", {x1:x0, x2:x1, y1:y, y2:y}, gg);
    txt(g, x0 - 6, y + 4, f(v), {"text-anchor":"end"});
  }
}
const empty = (target, msg = L("Nothing in your export for this.", "Export'unda bunun için bir şey yok.")) => { target.innerHTML = `<p class="note">${esc(msg)}</p>`; };

/* vertical bars: data [{label, v, tip, color, onclick}] */
function columns(target, data, {h=220, color="var(--s1)", labelEvery=1, yFmt=fmt, minW=0}={}){
  if (!data.length) return empty(target);
  const n = data.length, W = Math.max(minW, 560), L = 44, R = 8, T = 10, B = 26;
  const s = svg(W, h), max = niceMax(Math.max(...data.map(d => d.v)));
  yGrid(s, L, W - R, T, h - B, max, nTicks(max), yFmt);
  const band = (W - L - R) / n, bw = Math.min(24, Math.max(2, band - 2));
  data.forEach((d, i) => {
    const x = L + i*band + (band - bw)/2, bh = (h - B - T) * d.v / max;
    const p = el("path", {d: colPath(x, h - B - bh, bw, bh), fill: d.color || color}, s);
    const hit = el("rect", {x: L + i*band, y: T, width: band, height: h - B - T, fill: "transparent", style: d.onclick ? "cursor:pointer" : ""}, s);
    hover(hit, d.tip || `<b>${esc(d.label)}</b><br>${fmt(d.v)}`);
    hit.addEventListener("mouseenter", () => p.style.opacity = .75); hit.addEventListener("mouseleave", () => p.style.opacity = 1);
    if (d.onclick) hit.onclick = d.onclick;
    if (i % labelEvery === 0) txt(s, L + i*band + band/2, h - 8, d.label, {"text-anchor":"middle"});
  });
  target.innerHTML = ""; target.appendChild(s);
}

/* horizontal bars */
function hbars(target, data, {color="var(--s1)", total}={}){
  if (!data.length) return empty(target);
  const W = Math.max(300, Math.round(target.clientWidth || 460)), rowH = 26, L = Math.min(190, Math.max(70, 7.5 * Math.max(...data.map(d => String(d.label).length)) + 12)), R = 76, h = data.length * rowH + 4;
  const s = svg(W, h), max = Math.max(...data.map(d => d.v)) || 1;
  data.forEach((d, i) => {
    const y = i*rowH + 5, bw = (W - L - R) * d.v / max;
    txt(s, L - 8, y + 12, d.label, {"text-anchor":"end"});
    el("path", {d: barPathH(L, y, bw, 16), fill: d.color || color}, s);
    const pct = total ? ` · ${HA.pct(Math.round(100*d.v/total), 0)}` : "";
    txt(s, L + bw + 6, y + 12, fmt(d.v) + pct);
    const hit = el("rect", {x:0, y:i*rowH, width:W, height:rowH, fill:"transparent"}, s);
    hover(hit, d.tip || `<b>${esc(d.label)}</b><br>${fmt(d.v)}${pct}`);
  });
  target.innerHTML = ""; target.appendChild(s);
}

/* line with crosshair: pts [{label, v, tip}] */
function line(target, pts, {h=220, yMax, yFmt=fmt, color="var(--s1)"}={}){
  if (!pts.length) return empty(target);
  const W = 560, L = 44, R = 16, T = 12, B = 26, s = svg(W, h);
  const max = yMax ?? niceMax(Math.max(...pts.map(p => p.v)));
  yGrid(s, L, W - R, T, h - B, max, yMax ? 4 : nTicks(max), yFmt);
  const X = i => L + (W - L - R) * (pts.length === 1 ? .5 : i/(pts.length - 1)), Y = v => h - B - (h - B - T) * v / max;
  el("path", {d: `M${X(0)},${h-B} ` + pts.map((p,i) => `L${X(i)},${Y(p.v)}`).join(" ") + ` L${X(pts.length-1)},${h-B}Z`, fill: color, opacity: .1}, s);
  el("path", {d: pts.map((p,i) => (i ? "L" : "M") + X(i) + "," + Y(p.v)).join(" "), fill:"none", stroke: color, "stroke-width":2, "stroke-linejoin":"round", "stroke-linecap":"round"}, s);
  const every = Math.ceil(pts.length / 8);
  pts.forEach((p, i) => { if (i % every === 0) txt(s, X(i), h - 8, p.label, {"text-anchor": i === 0 ? "start" : (X(i) > W - 40 ? "end" : "middle")}); });
  const last = pts.length - 1;
  el("circle", {cx:X(last), cy:Y(pts[last].v), r:4, fill:color, stroke:"var(--surface)", "stroke-width":2}, s);
  const ch = el("line", {y1:T, y2:h-B, stroke:"var(--ink-3)", "stroke-width":1, opacity:0}, s);
  const dot = el("circle", {r:5, fill:color, stroke:"var(--surface)", "stroke-width":2, opacity:0}, s);
  const ov = el("rect", {x:L, y:T, width:W-L-R, height:h-B-T, fill:"transparent"}, s);
  const move = e => {
    const r = s.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width;
    const i = Math.max(0, Math.min(last, Math.round((x - L) / (W - L - R) * last)));
    ch.setAttribute("x1", X(i)); ch.setAttribute("x2", X(i)); ch.setAttribute("opacity", 1);
    dot.setAttribute("cx", X(i)); dot.setAttribute("cy", Y(pts[i].v)); dot.setAttribute("opacity", 1);
    tipOn(e, pts[i].tip || `<b>${pts[i].label}</b><br>${yFmt(pts[i].v)}`);
  };
  ov.addEventListener("mousemove", move);
  ov.addEventListener("pointerdown", e => { if (e.pointerType !== "mouse") move(e); });
  ov.addEventListener("mouseleave", () => { ch.setAttribute("opacity", 0); dot.setAttribute("opacity", 0); tipOff(); });
  target.innerHTML = ""; target.appendChild(s);
}

const qColor = (v, max) => v === 0 ? "var(--q0)" : `var(--q${Math.min(5, 1 + Math.floor(4 * Math.sqrt(v / max)))})`;
function rampLegend(max, unit = L("/day", "/gün")){
  return `<div class="legend" style="align-items:center">${L("Less", "Az")} ${[0,1,2,3,4,5].map(i => `<i style="background:var(--q${i});margin:0"></i>`).join("")} ${L("More", "Çok")} <span style="margin-left:8px">(${L("max", "en çok")} ${fmt(max)}${unit})</span></div>`;
}

/* calendar: counts {yyyy-mm-dd: n} */
function calendar(target, counts, from, to, label = HA.L("swipes", "swipe"), extra = () => ""){
  if (!from || !to) return empty(target);
  const start = new Date(from + "T00:00:00Z"); start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const end = new Date(to + "T00:00:00Z");
  const weeks = Math.ceil((end - start) / 864e5 / 7) + 1, c = 13, L = 30, T = 18;
  const s = svg(L + weeks * c + 4, T + 7 * c + 4); s.style.maxWidth = "none"; s.setAttribute("width", L + weeks*c + 4);
  const max = Math.max(1, ...Object.values(counts));
  [0,2,4,6].forEach(i => txt(s, 0, T + i*c + 10, DAYS()[i], {style:"font-size:10px"}));
  let lastM = -1;
  for (let d = new Date(start), i = 0; d <= end; d.setUTCDate(d.getUTCDate() + 1), i++){
    const w = Math.floor(i / 7), wd = i % 7, key = d.toISOString().slice(0, 10), v = counts[key] || 0;
    if (d.getUTCDate() <= 7 && wd === 0 && d.getUTCMonth() !== lastM){ lastM = d.getUTCMonth(); txt(s, L + w*c, 11, MON()[lastM] + (lastM === 0 ? " " + String(d.getUTCFullYear()).slice(2) : ""), {style:"font-size:10px"}); }
    const r = el("rect", {x: L + w*c, y: T + wd*c, width: c - 2, height: c - 2, rx: 2, fill: qColor(v, max)}, s);
    hover(r, `<b>${fdate(key)}</b><br>${fmt(v)} ${label}${extra(key)}`);
  }
  target.innerHTML = ""; target.appendChild(s); target.insertAdjacentHTML("beforeend", rampLegend(max));
}

/* ---------- media: export-relative paths resolved lazily with D.fileURL ---------- */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
const MISSING = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 50"><rect width="40" height="50" fill="#e6e5e0"/><circle cx="20" cy="20" r="7" fill="#cfcec8"/><path d="M8 44c2-9 7-12 12-12s10 3 12 12z" fill="#cfcec8"/></svg>');
let io = null;
function loadMedia(m){
  const path = m.dataset.src; m.removeAttribute("data-src");
  if (!D || !D.fileURL) return;
  const poster = m.dataset.poster;
  if (poster) D.fileURL(poster).then(u => { if (u) m.poster = u; });
  D.fileURL(path).then(u => {
    if (u){ m.src = u; if (m.tagName === "VIDEO" && m.autoplay) { const pr = m.play && m.play(); if (pr && pr.catch) pr.catch(() => {}); } }
    else if (m.tagName === "IMG") m.src = MISSING;
    else m.outerHTML = `<span class="note">${m.tagName === "AUDIO" ? L("🎤 audio not in the export", "🎤 ses export'ta yok") : L("video not in the export", "video export'ta yok")}</span>`;
  });
}
function hydrate(){
  const els = document.querySelectorAll("[data-src]");
  if (!("IntersectionObserver" in window)) { els.forEach(loadMedia); return; }
  if (!io) io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting){ io.unobserve(e.target); if (e.target.dataset.src) loadMedia(e.target); } }), {rootMargin: "600px"});
  els.forEach(m => io.observe(m));
}
const imgTag = (path, attrs = "") => path ? `<img data-src="${esc(path)}" src="${BLANK}" ${attrs} alt="">` : `<span class="tph"></span>`;
const audioTag = (path, style = "") => path === "__hidden__" ? `<span style="opacity:.8">🎤 ${L("voice note (hidden)", "sesli mesaj (gizli)")}</span>` : `<audio controls preload="none" data-src="${esc(path)}" style="${style}"></audio>`;

/* ======================= PROFILES ======================= */
const IC = {
  age: '<svg viewBox="0 0 24 24"><rect x="4" y="9" width="16" height="11" rx="2"/><path d="M8 9V7m4 2V6m4 3V7"/></svg>',
  height: '<svg viewBox="0 0 24 24"><path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/></svg>',
  loc: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/></svg>',
  gender: '<svg viewBox="0 0 24 24"><circle cx="10" cy="14" r="5"/><path d="M14 10l6-6m-5 0h5v5"/></svg>',
  orient: '<svg viewBox="0 0 24 24"><path d="M12 20s-8-5-8-11a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z"/></svg>',
  work: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2"/></svg>',
  school: '<svg viewBox="0 0 24 24"><path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7v9H3z"/><path d="M10 20v-5h4v5"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/></svg>',
  smoke: '<svg viewBox="0 0 24 24"><rect x="2" y="14" width="16" height="4"/><path d="M20 14v4M18 4c0 3 3 3 3 6"/></svg>',
  glass: '<svg viewBox="0 0 24 24"><path d="M6 3h12l-1 8a5 5 0 0 1-10 0zM12 16v5M8 21h8"/></svg>',
  edu: '<svg viewBox="0 0 24 24"><path d="M4 19V5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2z"/></svg>',
};
const HEART = '<svg viewBox="0 0 24 24"><path d="M12 20s-8-5-8-11a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z" fill="none" stroke="#7b4fc9" stroke-width="2"/></svg>';

function photoHTML(p){
  const media = !p.img && !p.video ? `<div class="hid">${priv().photos ? L("Photo not in the export", "Fotoğraf export'ta yok") : L("🔒 Photo hidden", "🔒 Fotoğraf gizli")}</div>`
    : p.video ? `<video data-src="${esc(p.video)}" data-poster="${esc(p.img || "")}" muted loop playsinline autoplay preload="none"></video>`
    : `<img data-src="${esc(p.img)}" src="${BLANK}" alt="">`;
  return `<div class="ph">${media}${p.prompt ? `<div class="pp">${esc(HA.dl(p.prompt))}${p.caption ? `<div style="font:400 18px var(--serif);margin-top:4px">${esc(p.caption)}</div>` : ""}</div>` : ""}${p.location ? `<div class="loc">📍 ${esc(p.location)}</div>` : ""}<div class="heart">${HEART}</div></div>`;
}
function promptHTML(p){
  return `<div class="pr"><div class="q">${esc(HA.dl(p.prompt))}</div>${p.audio ? (p.audio === "__hidden__" ? `<div class="a">🎤 ${esc("████ █████")}</div>` : audioTag(p.audio)) : `<div class="a">${esc(p.answer)}</div>`}<div class="heart" style="bottom:14px">${HEART}</div></div>`;
}
function infoHTML(i){
  const row = (ic, f, label) => f && f.v ? `<div class="r ${f.shown ? "" : "hidden"}">${IC[ic]}<span>${esc(label || f.v)}</span>${f.shown ? "" : `<em>${L("hidden", "gizli")}</em>`}</div>` : "";
  const hgt = i.height === "__hidden__" ? `<span>${IC.height}███</span>` : i.height ? `<span>${IC.height}${Math.floor(i.height/30.48)}′${Math.round((i.height/2.54)%12)}″ · ${esc(i.height)} cm</span>` : "";
  const top = [i.age != null && i.age !== "" ? `<span>${IC.age}${esc(i.age)}</span>` : "", hgt, i.location ? `<span>${IC.loc}${esc(i.location)}</span>` : ""].join("");
  return `<div class="info">${top ? `<div class="row1">${top}</div>` : ""}
    ${row("gender", i.gender)}${row("orient", i.orientation)}
    ${row("work", i.work)}${row("work", i.job)}${row("school", i.school)}${row("edu", i.education)}${row("home", i.hometown)}
    ${row("search", i.intention)}${row("smoke", i.smoking, i.smoking?.v === "No" ? L("Doesn't smoke", "Sigara içmiyor") : i.smoking?.v)}
    ${i.drinking?.shown ? `<div class="r">${IC.glass}<span>${L("Drinking: shown, answer not in export", "İçki: gösteriliyor, cevap export'ta yok")}</span></div>` : ""}
  </div>`;
}

let curEra = null;
const FLD = {location:"konum", job:"meslek", school:"okul", work:"iş yeri", hometown:"memleket", intention:"amaç", education:"eğitim", gender:"cinsiyet", orientation:"yönelim", religion:"din", politics:"siyaset"};
const fld = k => L(k, FLD[k] || k);
function renderEra(idx){
  curEra = idx;
  const e = H.eras[idx], prev = H.eras[idx - 1], re = RAW.eras[idx], rprev = RAW.eras[idx - 1];
  document.querySelectorAll("#eras button").forEach(b => b.classList.toggle("on", +b.dataset.i === idx));
  const P_ = e.photos || [], Q = e.prompts || [], parts = [];
  // Hinge layout: photo, prompt, info, photo, photo, prompt, photo, prompt, photo, photo
  const order = ["p0","q0","info","p1","p2","q1","p3","q2","p4","p5"];
  for (const k of order){
    if (k === "info") parts.push(infoHTML(e.info || {}));
    else if (k[0] === "p" && P_[+k[1]]) parts.push(photoHTML(P_[+k[1]]));
    else if (k[0] === "q" && Q[+k[1]]) parts.push(promptHTML(Q[+k[1]]));
  }
  const tm = String(e.end || "").slice(11, 16);
  $("#screen").innerHTML = `<div class="sbar"><span>${tm}</span><span>${fdate(e.local)}</span></div>
    <div class="pname"><h1>${esc(e.info?.name || "")}</h1><span class="dots">···</span></div>
    <div class="feed">${parts.join("")}${P_.length < 6 ? `<p class="note" style="text-align:center">${L(`Only ${P_.length} photos in the export for this date`, `Bu tarih için export'ta yalnızca ${P_.length} fotoğraf var`)}</p>` : ""}${Q.length === 0 ? `<p class="note" style="text-align:center">${L("No prompts recorded yet", "Henüz kayıtlı prompt yok")}</p>` : ""}</div>
    <div class="pbar"><div>✕</div><div style="visibility:hidden"></div></div>`;
  $("#screen").scrollTop = 0;

  // side panel
  const i = e.info || {}, pf = i.pref || {age: ["", ""]};
  const hiddenList = ["gender","orientation","hometown","job","work","school","education","religion","politics"].filter(k => i[k]?.v && !i[k].shown).map(k => `${fld(k)}: ${i[k].v}`);
  let diff = "";
  if (prev){
    // what changed is decided on the unmasked data, then shown masked
    const pids = new Set(prev.photos.map(p => p.id)), nids = new Set(P_.map(p => p.id));
    const added = P_.filter(p => !pids.has(p.id)), removed = prev.photos.filter(p => !nids.has(p.id));
    const pk = q => q.prompt + "|" + q.answer + (q.audio || "");
    const qa = new Set(rprev.prompts.map(pk)), qn = new Set(re.prompts.map(pk));
    const addQ = Q.filter((q, j) => !qa.has(pk(re.prompts[j]))), remQ = prev.prompts.filter((q, j) => !qn.has(pk(rprev.prompts[j])));
    const val = (info, k) => typeof info[k] === "object" ? info[k]?.v : info[k];
    const changes = [];
    for (const k of ["location","job","school","work","hometown","intention","education"]){
      if (val(re.info, k) !== val(rprev.info, k)) changes.push(`<li>${fld(k)}: <span class="rem">${esc(val(prev.info, k) || "—")}</span> → <span class="add">${esc(val(i, k) || "—")}</span></li>`);
    }
    diff = `<div class="card"><h3>${L("What changed", "Neler değişti")}</h3><p class="note">${L("Compared with", "Karşılaştırılan:")} ${fdate(prev.local)}</p>
      ${added.length ? `<div class="note" style="margin:8px 0 4px">${L("New photos", "Yeni fotoğraflar")}</div><div class="thumbs">${added.map(p => imgTag(p.img)).join("")}</div>` : ""}
      ${removed.length ? `<div class="note" style="margin:8px 0 4px">${L("Gone", "Kaldırılanlar")}</div><div class="thumbs" style="opacity:.45">${removed.map(p => imgTag(p.img)).join("")}</div>` : ""}
      <ul class="diff" style="padding-left:18px;margin:10px 0 0">
        ${addQ.map(q => `<li class="add">+ ${esc(HA.dl(q.prompt))}: ${esc(q.answer || L("voice note", "sesli mesaj"))}</li>`).join("")}
        ${remQ.map(q => `<li class="rem">${esc(HA.dl(q.prompt))}: ${esc(q.answer || L("voice note", "sesli mesaj"))}</li>`).join("")}
        ${changes.join("")}
      </ul>${!added.length && !removed.length && !addQ.length && !remQ.length && !changes.length ? `<p class="note">${L("Edits that didn't change what was shown (re-saves, typo fixes, or uploads that were replaced the same night).", "Görünen hiçbir şeyi değiştirmeyen düzenlemeler (yeniden kayıt, yazım düzeltmesi ya da aynı gece değiştirilen yüklemeler).")}</p>` : ""}</div>`;
  }
  // stats while this version was live
  const next = H.eras[idx + 1], from = e.end, to = next ? next.end : "9999";
  const inR = x => x.t >= from && x.t < to;
  const lk = H.likes.filter(inR).length, sk = H.skips.filter(inR).length, mt = H.matches.filter(m => m.msgs.length && inR(m.msgs[0])).length;
  const days = Math.max(1, Math.round(((next ? new Date(next.end) : new Date(H.built)) - new Date(e.end)) / 864e5));
  $("#side").innerHTML = `
    <div class="card"><h3>${e.current ? L("Current profile", "Güncel profil") : L(`Version ${idx + 1} of ${H.eras.length}`, `Sürüm ${idx + 1} / ${H.eras.length}`)}</h3>
      <p class="note">${L(`Edited ${fdate(e.local)} · ${e.newMedia} photo uploads, ${e.newPrompts} prompt edits · live ${days} day${days > 1 ? "s" : ""}`, `Düzenleme: ${fdate(e.local)} · ${e.newMedia} fotoğraf yüklemesi, ${e.newPrompts} prompt düzenlemesi · ${days} gün yayında`)}</p>
      <dl class="kv" style="margin-top:10px">
        <dt>${L("Liked", "Like atılan")}</dt><dd>${fmt(lk)} ${L("profiles", "profil")}</dd><dt>${L("Skipped", "Pas geçilen")}</dt><dd>${fmt(sk)}</dd>
        <dt>${L("New chats", "Yeni sohbet")}</dt><dd>${mt}</dd>
      </dl></div>
    <div class="card"><h3>${L("Your settings then", "O zamanki ayarların")}</h3><dl class="kv" style="margin-top:8px">
      <dt>${L("Looking for", "Aradığın")}</dt><dd>${esc(pf.gender || "—")}</dd>
      <dt>${L("Age range", "Yaş aralığı")}</dt><dd>${esc((pf.age || [])[0] ?? "")}–${esc((pf.age || [])[1] ?? "")}</dd>
      <dt>${L("Max distance", "Maks. mesafe")}</dt><dd>${esc(pf.distance ?? "—")} km</dd>
      <dt>${L("Location", "Konum")}</dt><dd>${[i.location, i.city].filter(Boolean).map(esc).join(", ")} ${esc(i.country || "")}</dd>
    </dl>${hiddenList.length ? `<p class="note" style="margin-top:10px">${L("Filled in but hidden:", "Doldurulmuş ama gizli:")} ${esc(hiddenList.join(" · "))}</p>` : ""}</div>
    ${diff}`;
  addFs(); hydrate();
}
function renderProfiles(){
  if (!H.eras || !H.eras.length){
    $("#eras").innerHTML = ""; $("#screen").innerHTML = `<p class="note" style="padding:30px;text-align:center">${L("No profile photos or prompts in this export.", "Bu export'ta profil fotoğrafı ya da prompt yok.")}</p>`; $("#side").innerHTML = ""; return;
  }
  $("#eras").innerHTML = H.eras.map((e, i) => `<button data-i="${i}"><div class="dt">${fdate(e.local)}${e.current ? L(" · now", " · şimdi") : ""}</div><div class="ds">${esc(e.info?.location || "")} · ${e.newMedia ? e.newMedia + L(" photos", " fotoğraf") : ""}${e.newMedia && e.newPrompts ? ", " : ""}${e.newPrompts ? e.newPrompts + L(" prompts", " prompt") : ""}</div></button>`).reverse().join("");
  $("#eras").onclick = ev => { const b = ev.target.closest("button"); if (b) renderEra(+b.dataset.i); };
  renderEra(curEra != null && curEra < H.eras.length ? curEra : H.eras.length - 1);
}

/* ======================= CHATS ======================= */
const AVC = ["#2a78d6","#eb6834","#1baf7a","#c98500","#d55181","#008300","#6250d6","#e34948"];
let curMatch = null;
function matchStats(m){
  const t0 = new Date(m.msgs[0].t), t1 = new Date(m.msgs[m.msgs.length - 1].t);
  const words = m.msgs.reduce((a, x) => a + ((x.x || "").match(/\S+/g) || []).length, 0);
  return {days: Math.round((t1 - t0) / 864e5), words, span: (t1 - t0) / 36e5};
}
function renderMatchList(){
  const q = $("#q").value.trim().toLowerCase(), sort = $("#sort").value;
  let list = H.matches.slice();
  if (sort === "date") list.reverse(); if (sort === "len") list.sort((a, b) => b.msgs.length - a.msgs.length);
  let hits = 0;
  const rows = list.map(m => {
    let preview = m.msgs[0].x || L("🎤 voice note", "🎤 sesli mesaj");
    if (q){ const f = m.msgs.filter(x => (x.x || "").toLowerCase().includes(q)); if (!f.length) return ""; hits += f.length; preview = f[0].x; }
    return `<button class="mitem ${curMatch === m.id ? "on" : ""}" data-id="${esc(m.id)}"><div class="av" style="background:${AVC[m.n % 8]}">${m.n}</div>
      <div style="min-width:0"><div class="t">${matchName(m.n)}</div><div class="p">${esc(preview)}</div></div>
      <div class="n">${fdate(m.msgs[0].d).replace(/ \d{4}$/, "")} ’${m.msgs[0].d.slice(2,4)}<br>${m.msgs.length} ${L("msgs", "mesaj")}</div></button>`;
  }).join("");
  $("#mlist").innerHTML = rows || `<p class="note">${L("No messages match.", "Aramaya uyan mesaj yok.")}</p>`;
  $("#qcount").textContent = q ? L(`${hits} message${hits === 1 ? "" : "s"} contain “${q}”`, `“${q}” geçen ${hits} mesaj`) : "";
}
function openMatch(id, user){
  const m = H.matches.find(x => x.id === id);
  if (!m || !priv().matches) return;
  curMatch = id; const st = matchStats(m), q = $("#q").value.trim();
  const hl = s => { let h = esc(s); if (q){ const re = new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"); h = h.replace(re, x => `<mark>${x}</mark>`); } return h; };
  let body = "", lastD = "", lastT = null;
  if (m.opener){
    const o = m.opener, oc = o.idx != null ? H.comments[o.idx] : null, g = o.gap || 0;
    const gapTxt = g < 60 ? Math.max(1, Math.round(g)) + L(" min", " dk") : g < 2880 ? Math.round(g / 60) + L(" h", " saat") : Math.round(g / 1440) + L(" days", " gün");
    if (o.c){
      body += `<div class="sep">${fdate(oc ? oc.d : m.msgs[0].d)} · ${L("conversation you opened with a like", "like'la açtığın sohbet")}</div>`;
      body += `<div class="bub" style="background:var(--surface-2);color:var(--ink);border:1px solid var(--line)"><span style="font-size:11px;color:var(--ink-3);display:block">${L(`${o.rose ? "🌹 rose" : "♡ like"} comment`, `${o.rose ? "🌹 gül" : "♡ like"} yorumu`)}${o.conf === "olası" ? L(" · possible match", " · olası eşleşme") : ""}</span>${esc(o.c)}<span class="tm">${oc ? String(oc.lt).slice(11) : ""}</span></div>`;
      body += `<div class="gapnote">${L(`${gapTxt} later`, `${gapTxt} sonra`)} · ${esc(HA.dl(o.why || ""))}</div>`;
    } else body += `<div class="gapnote">${esc(HA.dl(o.why || ""))}</div>`;
  }
  for (const x of m.msgs){
    if (x.d !== lastD){ body += `<div class="sep">${fdate(x.d)}</div>`; lastD = x.d; }
    else if (lastT && (new Date(x.t) - lastT) > 3 * 36e5) body += `<div class="gapnote">${Math.round((new Date(x.t) - lastT) / 36e5)} ${L("h later", "saat sonra")}</div>`;
    lastT = new Date(x.t);
    body += x.a ? `<div class="bub" style="padding:6px">${audioTag(x.a, "height:36px;max-width:100%")}<span class="tm">${String(x.lt).slice(11)}</span></div>`
                : `<div class="bub">${hl(x.x)}<span class="tm">${String(x.lt).slice(11)}</span></div>`;
  }
  $("#chat").innerHTML = `<div class="hd"><button class="back" aria-label="${L("Back to all chats", "Tüm sohbetlere dön")}">‹</button><div class="av" style="background:${AVC[m.n % 8]}">${m.n}</div><div style="min-width:0"><div style="font-weight:600">${matchName(m.n)}</div>
    <div class="meta">${fdate(m.msgs[0].d)} · ${L(`${m.msgs.length} messages · ${fmt(st.words)} words · ${st.days ? "over " + st.days + " days" : "all in one day"}`, `${m.msgs.length} mesaj · ${fmt(st.words)} kelime · ${st.days ? st.days + " gün sürdü" : "hepsi aynı gün"}`)}${m.msgs[0].city ? " · " + esc(m.msgs[0].city) : ""}</div></div></div>
    <div class="body">${body}</div>`;
  $("#chat .back").onclick = () => { $("#chatsgrid").classList.remove("open"); window.scrollTo(0, 0); };
  document.querySelectorAll(".mitem").forEach(b => b.classList.toggle("on", b.dataset.id === id));
  if (user){ $("#chatsgrid").classList.add("open"); if (isPhone()) window.scrollTo(0, 0); }
  const mk = $("#chat mark"); if (mk) mk.scrollIntoView({block:"center"});
  hydrate();
}
function renderChats(){
  const pv = priv(), M = H.matches;
  $("#chatsub").innerHTML = L(`${fmt(M.length)} conversation${M.length === 1 ? "" : "s"}. Hinge's export only includes the messages <b>you</b> sent, so each chat shows your side. Matches you never messaged don't appear. When a chat clearly continues one of your like comments (${hand() ? "matched by hand from what was said" : "guessed automatically from the timing, so treat it as a maybe"}), that comment is shown as the first message.`,
    `${fmt(M.length)} sohbet. Hinge'in export'u yalnızca <b>senin</b> gönderdiğin mesajları içerir, o yüzden her sohbette sadece senin tarafın görünür. Hiç mesaj atmadığın eşleşmeler listede yok. Bir sohbet like yorumlarından birinin devamıysa (${hand() ? "söylenenlere bakılarak elle eşleştirildi" : "zamanlamaya bakılarak otomatik tahmin edildi, yani belki"}), o yorum ilk mesaj olarak gösterilir.`);
  const off = !pv.matches || !M.length;
  $("#chatsgrid").hidden = off; $("#matchesoff").hidden = !off;
  if (off){
    const lens = M.map(m => m.msgs.length).sort((a, b) => a - b), all = lens.reduce((a, b) => a + b, 0);
    const voice = M.reduce((a, m) => a + m.msgs.filter(x => x.a).length, 0);
    $("#matchesoff").innerHTML = !M.length ? `<p class="note">${L("No conversations in this export.", "Bu export'ta sohbet yok.")}</p>` : `<div class="tiles">${[
      [L("Conversations", "Sohbet"), fmt(M.length), L("chats where you sent a message", "mesaj attığın sohbetler")],
      [L("Messages sent", "Gönderilen mesaj"), fmt(all), L(`${voice} voice notes`, `${voice} sesli mesaj`)],
      [L("Typical chat", "Tipik sohbet"), fmt(lens[Math.floor(lens.length / 2)]) + L(" msgs", " mesaj"), L("median", "medyan")],
      [L("Longest chat", "En uzun sohbet"), fmt(lens[lens.length - 1]) + L(" msgs", " mesaj"), L(`${M.filter(m => m.msgs.length >= 50).length} chats with 50+`, `50+ mesajlı ${M.filter(m => m.msgs.length >= 50).length} sohbet`)],
    ].map(([l, v, d]) => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join("")}</div>
      ${stub(L("The chat list and single chats are", "Sohbet listesi ve tek tek sohbetler"), "matches")}`;
    return;
  }
  $("#q").disabled = !pv.messages;
  $("#q").placeholder = pv.messages ? L("Search your messages…", "Mesajlarında ara…") : L("Message search is off (privacy)", "Mesaj araması kapalı (gizlilik)");
  if (!pv.messages) $("#q").value = "";
  renderMatchList();
  $("#mlist").onclick = e => { const b = e.target.closest(".mitem"); if (b) openMatch(b.dataset.id, true); };
  $("#q").oninput = () => { renderMatchList(); if (curMatch) openMatch(curMatch); };
  $("#sort").onchange = renderMatchList;
  const keep = curMatch && M.find(m => m.id === curMatch);
  openMatch(keep ? curMatch : M.slice().sort((a, b) => b.msgs.length - a.msgs.length)[0].id);
}

/* ======================= LIKES ======================= */
function renderLikes(){
  const Lx = HA.L, L = H.likes, withC = L.filter(l => (l.c || "").trim()), R = H.roses;
  const rWithC = RAW.likes.filter(l => (l.c || "").trim());   // lengths from the unmasked text
  if (!L.length && !R.length){ $("#liketiles").innerHTML = `<p class="note">${Lx("No likes in this export.", "Bu export'ta like yok.")}</p>`; }
  const avg = rWithC.length ? Math.round(rWithC.reduce((a, l) => a + l.c.length, 0) / rWithC.length) : 0;
  if (L.length) $("#liketiles").innerHTML = [
    [Lx("Likes sent", "Gönderilen like"), fmt(L.length), Lx(`since ${fdate(L[0].d)}`, `ilk like: ${fdate(L[0].d)}`)],
    [Lx("With a comment", "Yorumlu"), HA.pct(Math.round(100 * withC.length / L.length), 0), Lx(`${fmt(withC.length)} comments`, `${fmt(withC.length)} yorum`)],
    [Lx("Roses", "Gül"), R.length, Lx(`${R.filter(r => r.c).length} with a note`, `${R.filter(r => r.c).length} notlu`)],
    [Lx("Average comment", "Ortalama yorum"), Lx(`${avg} chars`, `${avg} karakter`), Lx("longest ", "en uzun ") + maxOf(rWithC.map(l => l.c.length))],
  ].map(([l, v, d]) => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join("");

  const CMT = Object.fromEntries(H.comments.map(c => [c.t, c]));   // comment by timestamp
  const langOf = l => CMT[l.t]?.lang || "";
  const pv = priv();
  $("#lq").disabled = !pv.likeText; $("#lq").placeholder = pv.likeText ? Lx("Search comments…", "Yorumlarda ara…") : Lx("Comment search is off (privacy)", "Yorum araması kapalı (gizlilik)");
  if (!pv.likeText) $("#lq").value = "";
  const draw = () => {
    const q = $("#lq").value.trim().toLowerCase(), f = $("#lf").value;
    let items = f === "r" ? R.map(r => ({...r, rose: 1})) : (f === "c" ? withC : L).map(l => l).concat(f === "c" ? R.filter(r => r.c).map(r => ({...r, rose: 1})) : []);
    if (f === "all") items = items.concat(R.map(r => ({...r, rose: 1})));
    items = items.filter(l => !q || (l.c || "").toLowerCase().includes(q)).sort((a, b) => b.t.localeCompare(a.t));
    $("#lcount").textContent = Lx(`${fmt(items.length)} shown`, `${fmt(items.length)} gösteriliyor`);
    $("#cmts").innerHTML = items.slice(0, 700).map(l => `<div class="cm ${l.rose ? "rose" : ""}"><div class="x">${l.c ? esc(l.c) : `<span class="note">${Lx("(no comment)", "(yorum yok)")}</span>`}</div>
      <div class="m"><span>${l.rose ? Lx("🌹 Rose", "🌹 Gül") : "♡ Like"}</span><span>${fdate(l.d)} ${String(l.lt).slice(11)}</span><span>${esc(l.city || "")}</span>${l.c ? `<span>${esc(HA.dl(langOf(l)))}</span>` : ""}</div></div>`).join("");
  };
  $("#lq").oninput = draw; $("#lf").onchange = draw; draw();

  const byM = {};
  L.forEach(l => { const k = l.d.slice(0, 7); (byM[k] ||= {n:0, c:0}).n++; if ((l.c || "").trim()) byM[k].c++; });
  const months = Object.keys(byM).sort().filter(k => byM[k].n >= 5);
  line($("#c-cmtrate"), months.map(k => ({label: MON()[+k.slice(5) - 1] + " " + k.slice(2, 4), v: byM[k].c / byM[k].n, tip: `<b>${MON()[+k.slice(5) - 1]} ${k.slice(0, 4)}</b><br>${Lx(`${HA.pct(Math.round(100 * byM[k].c / byM[k].n), 0)} · ${byM[k].c} of ${byM[k].n} likes had a comment`, `${HA.pct(Math.round(100 * byM[k].c / byM[k].n), 0)} · yorumlu like: ${byM[k].c} / ${byM[k].n}`)}`})), {yMax: 1, yFmt: v => HA.pct(Math.round(v * 100), 0)});

  $("#langnote").textContent = hand() ? Lx("Labelled by hand, roses included", "Elle etiketlendi, güller dahil") : Lx("Detected automatically, roses included", "Otomatik tespit edildi, güller dahil");
  const lc = {}; H.comments.forEach(c => lc[c.lang || "?"] = (lc[c.lang || "?"] || 0) + 1);
  hbars($("#c-lang"), Object.entries(lc).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({label: HA.dl(k), v})), {total: H.comments.length});

  const bins = [[1,20],[21,40],[41,60],[61,80],[81,100],[101,140],[141,999]];
  columns($("#c-clen"), bins.map(([a, b]) => ({label: b > 500 ? "141+" : `${a}–${b}`, v: rWithC.filter(l => l.c.length >= a && l.c.length <= b).length})), {h: 180});
}


/* ======================= LIKE STYLES ======================= */
let NMl = null, NMc = {};
const nm = kind => { if (NMl !== HA.lang){ NMl = HA.lang; NMc = {}; } return NMc[kind] || (NMc[kind] = HA.names(kind)); };
const STY = () => nm("style"), TOP = () => nm("topic"), TGT = () => nm("target");
const sty = k => STY()[k] || k || "?", top_ = k => TOP()[k] || k || "?", tgt = k => TGT()[k] || k || "?";
const low = s => String(s).toLocaleLowerCase(HA.lang === "tr" ? "tr" : "en");
const listJ = a => a.length > 1 ? a.slice(0, -1).join(", ") + L(" and ", " ve ") + a[a.length - 1] : (a[0] || "");
let PERIODS = [];
const periodOf = c => PERIODS.findIndex(p => c.d < p[1]);
const SF = {s:"", k:"", g:"", tag:"", q:""};
const pc = v => HA.pct(100 * v, 1);
const pTr = p => p < 0.001 ? "< " + HA.num(0.001, 3) : "≈ " + HA.num(p, p < 0.1 ? 2 : 1);
// two-sided Fisher exact test for [[a,b],[c,d]]
function fisher(a, b, c, d){
  const n = a + b + c + d, lf = [0]; for (let i = 1; i <= n; i++) lf[i] = lf[i - 1] + Math.log(i);
  const r1 = a + b, r2 = c + d, c1 = a + c, c2 = b + d;
  const pr = x => Math.exp(lf[r1] + lf[r2] + lf[c1] + lf[c2] - lf[n] - lf[x] - lf[r1 - x] - lf[c1 - x] - lf[r2 - c1 + x]);
  const p0 = pr(a); let p = 0;
  for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++){ const q = pr(x); if (q <= p0 * (1 + 1e-7)) p += q; }
  return Math.min(1, p);
}

function heatTable(target, rows, cols, cell, {cw = 70, ch = 30, lw = 170, pct = false, onClick} = {}){
  if (!rows.length || !cols.length) return empty(target);
  const W = lw + cols.length * cw + 4, Hh = 44 + rows.length * ch, s = svg(W, Hh); s.style.maxWidth = "none"; s.setAttribute("width", W);
  const wrap = (c) => { const out = [""]; c.split(" ").forEach(w => { const cur = out[out.length - 1]; if (cur && (cur + " " + w).length > cw / 6.3) out.push(w); else out[out.length - 1] = cur ? cur + " " + w : w; }); return out.length > 2 ? [out[0], out.slice(1).join(" ").slice(0, Math.floor(cw / 6.3) - 1) + "…"] : out; };
  const vals = rows.flatMap((r, i) => cols.map((c, j) => cell(i, j).v)), max = Math.max(1e-9, ...vals);
  cols.forEach((c, j) => { const ls = wrap(c); ls.forEach((l, k) => txt(s, lw + j * cw + cw / 2, (ls.length === 1 ? 34 : 20) + k * 14, l, {"text-anchor": "middle", style: "font-size:11.5px"})); });
  rows.forEach((r, i) => {
    txt(s, lw - 10, 44 + i * ch + ch / 2 + 4, r, {"text-anchor": "end"});
    cols.forEach((c, j) => {
      const {v, tip, n} = cell(i, j), x = lw + j * cw, y = 44 + i * ch;
      const lvl = v === 0 ? 0 : Math.min(5, 1 + Math.floor(4 * Math.sqrt(v / max)));
      el("rect", {x: x + 1, y: y + 1, width: cw - 2, height: ch - 2, rx: 3, fill: `var(--q${lvl})`}, s);
      if (v > 0){ const t = txt(s, x + cw / 2, y + ch / 2 + 4, pct ? HA.pct(Math.round(v * 100), 0) : v, {"text-anchor": "middle"}); t.style.fill = lvl >= 4 ? "#fff" : (lvl === 0 ? "var(--ink-3)" : "#0b0b0b"); t.style.pointerEvents = "none"; }
      const hit = el("rect", {x, y, width: cw, height: ch, fill: "transparent", style: onClick && n ? "cursor:pointer" : ""}, s);
      hover(hit, tip); if (onClick && n) hit.onclick = () => onClick(i, j);
    });
  });
  target.innerHTML = ""; target.appendChild(s);
}

function renderStyles(){
  const C = H.comments, N = C.length;
  PERIODS = H.periods || [];
  const autoL = !hand();   // automatic labels: no intro text, and no photo-vs-prompt guess (it is mostly wrong)
  const pr = (a, b) => HA.pct(Math.round(100 * a / b), 0), nC = n => L(`${n} comments`, `${n} yorum`);
  $("#v-styles").classList.toggle("auto", autoL);
  $("#stylesub").hidden = autoL;
  $("#stylesub").innerHTML = autoL ? "" : L(`I read all ${fmt(N)} like comments and rose notes one by one and classified them by hand: ` +
    `<b>style</b> (how you wrote it), <b>topic</b> (what it is about), <b>target</b> (photo or prompt) and cultural nuance tags. The export doesn't show the other profile, so the target is guessed from the wording of the comment. Click a bar, cell or tag to filter the list below.`,
    `${fmt(N)} like yorumu ve gül notunun hepsini tek tek okuyup elle sınıfladım: ` +
    `<b>tarz</b> (nasıl yazdın), <b>konu</b> (ne hakkında), <b>hedef</b> (fotoğrafa mı prompt'a mı) ve kültürel nüans etiketleri. Export karşı profili göstermediği için hedef, yorumun ifadesinden tahmin. Bir çubuğa, hücreye ya da etikete tıklayınca alttaki liste filtrelenir.`);
  if (autoL) SF.g = "";
  if (!N){
    $("#sttiles").innerHTML = `<p class="note">${L("No comments on likes in this export.", "Bu export'ta yorumlu like yok.")}</p>`;
    ["#c-style","#c-topic","#c-stx","#c-sper","#c-target","#tags","#reps","#convtiles","#conv-s","#conv-k","#conv-g","#conv-t","#convnote","#convlist","#scmts"].forEach(s => $(s).innerHTML = "");
    $("#convintro").textContent = ""; $("#scount").textContent = ""; return;
  }
  const cnt = (key) => { const o = {}; C.forEach(c => o[c[key]] = (o[c[key]] || 0) + 1); return o; };
  const cs = cnt("s"), ck = cnt("k"), cg = cnt("g");
  const repN = new Set(H.repeats.flatMap(r => r.idx)).size;
  const byN = o => Object.entries(o).sort((a, b) => b[1] - a[1]);
  const topS = byN(cs)[0], topK = byN(ck);
  const short = k => low(top_(k).split(",")[0].split(" &")[0]);
  const dates = C.filter(c => c.s === "D"), dTop = byN(dates.reduce((o, c) => (o[c.k] = (o[c.k] || 0) + 1, o), {}))[0];
  $("#sttiles").innerHTML = [
    [L("Most common style", "En sık tarz"), sty(topS[0]), `${pr(topS[1], N)} · ${nC(topS[1])}`],
    [L("Most common topic", "En sık konu"), top_(topK[0][0]).split(" &")[0], topK.length > 2 ? L(`then ${short(topK[1][0])} (${topK[1][1]}), ${short(topK[2][0])} (${topK[2][1]})`, `sonra ${short(topK[1][0])} (${topK[1][1]}), ${short(topK[2][0])} (${topK[2][1]})`) : ""],
    autoL ? null : [L("Written on photos", "Fotoğrafa yazılan"), pr(cg.P || 0, N), L(`${cg.P || 0} comments; the rest on prompts`, `${cg.P || 0} yorum; gerisi prompt'lara`)],
    [L("Reused", "Tekrar kullanılan"), repN, L(`${H.repeats.length} different lines/ideas`, `${H.repeats.length} farklı cümle/fikir`)],
    [L("Date invites", "Date teklifi"), cs.D || 0, `${pr(cs.D || 0, N)}${dTop ? L(" · mostly " + short(dTop[0]), " · çoğu " + short(dTop[0])) : ""}`],
  ].filter(Boolean).map(([l, v, d]) => `<div class="tile"><div class="l">${l}</div><div class="v" style="font-size:22px">${esc(v)}</div><div class="d">${esc(d)}</div></div>`).join("");

  const click = (k, v) => () => { Object.assign(SF, {s:"", k:"", g:"", tag:""}, {[k]: v}); syncSel(); drawList(true); };
  const ex = (key, code) => { const e = C.filter(c => c[key] === code); return e.slice(-2).map(c => `“${esc(c.c.slice(0, 60))}”`).join("<br>"); };
  hbars($("#c-style"), byN(cs).map(([k, v]) => ({label: sty(k), v, tip: `<b>${sty(k)}</b> · ${v} (${pr(v, N)})<br><span style="opacity:.8">${ex("s", k)}</span>`})), {total: N});
  hbars($("#c-topic"), byN(ck).map(([k, v]) => ({label: top_(k), v, tip: `<b>${top_(k)}</b> · ${v} (${pr(v, N)})<br><span style="opacity:.8">${ex("k", k)}</span>`})), {total: N});
  // clickable rows
  [["#c-style", "s", byN(cs)], ["#c-topic", "k", byN(ck)]].forEach(([sel, key, arr]) => {
    const rects = $(sel).querySelectorAll('rect[fill="transparent"]'); rects.forEach((r, i) => { r.style.cursor = "pointer"; r.onclick = click(key, arr[i][0]); });
  });
  hbars($("#c-target"), byN(cg).map(([k, v]) => ({label: tgt(k), v})), {total: N});
  $("#c-target").querySelectorAll('rect[fill="transparent"]').forEach((r, i) => { const k = byN(cg)[i][0]; r.style.cursor = "pointer"; r.onclick = click("g", k); });
  const shareP = k => { const e = C.filter(c => c.s === k); return e.length ? Math.round(100 * e.filter(c => c.g === "P").length / e.length) : 0; };
  { const ss = Object.keys(cs).filter(k => cs[k] >= 5).map(k => [k, shareP(k)]).sort((a, b) => b[1] - a[1]);
    const lowP = ss.filter(x => x[1] <= 10).map(x => low(sty(x[0])));
    $("#targetnote").innerHTML = ss.length >= 2 && ss[0][1] > 0 ? `<p>${L(`Your photo comments are mostly ${esc(low(sty(ss[0][0])))} (${HA.pct(ss[0][1], 0)} of them go on photos) and ${esc(low(sty(ss[1][0])))} (${HA.pct(ss[1][1], 0)})${lowP.length ? `; ${esc(listJ(lowP))} almost always go on prompts` : ""}.`, `Fotoğraflara çoğunlukla ${esc(low(sty(ss[0][0])))} (${HA.pct(ss[0][1], 0)}'i fotoğrafa) ve ${esc(low(sty(ss[1][0])))} (${HA.pct(ss[1][1], 0)}) yazmışsın${lowP.length ? `; ${esc(listJ(lowP))} neredeyse hep prompt'lara` : ""}.`)}</p>` : ""; }

  // style x topic
  const sKeys = byN(cs).map(x => x[0]), kKeys = byN(ck).map(x => x[0]);
  heatTable($("#c-stx"), sKeys.map(sty), kKeys.map(top_), (i, j) => {
    const e = C.filter(c => c.s === sKeys[i] && c.k === kKeys[j]);
    return {v: e.length, n: e.length, tip: `<b>${sty(sKeys[i])} × ${top_(kKeys[j])}</b><br>${nC(e.length)}${e.length ? "<br><span style='opacity:.8'>" + e.slice(-2).map(c => "“" + esc(c.c.slice(0, 60)) + "”").join("<br>") + "</span>" : ""}`};
  }, {cw: 80, lw: 150, onClick: (i, j) => { Object.assign(SF, {s: sKeys[i], k: kKeys[j], g: "", tag: ""}); syncSel(); drawList(true); }});

  // style by period (share of period)
  const perN = PERIODS.map((p, i) => C.filter(c => periodOf(c) === i).length);
  heatTable($("#c-sper"), sKeys.map(sty), PERIODS.map((p, i) => `${HA.periodLabel(p)} ${L(`n = ${perN[i]}`, nC(perN[i]))}`), (i, j) => {
    const n = C.filter(c => c.s === sKeys[i] && periodOf(c) === j).length;
    return {v: perN[j] ? n / perN[j] : 0, n, tip: `<b>${esc(HA.periodLabel(PERIODS[j]))}</b> · ${sty(sKeys[i])}<br>${n} / ${nC(perN[j])} (${perN[j] ? pr(n, perN[j]) : HA.pct(0, 0)})`};
  }, {cw: 72, lw: 140, pct: true});

  // tags
  const tc = {}; C.forEach(c => (c.tags || []).forEach(t => tc[t] = (tc[t] || 0) + 1));
  $("#tags").innerHTML = byN(tc).map(([t, n]) => `<button class="chip tagb" data-t="${esc(t)}" style="cursor:pointer">${esc(HA.dl(t))} <b style="color:var(--ink)">${n}</b></button>`).join("") || `<span class="note">${L("No tags.", "Etiket yok.")}</span>`;
  $("#tags").onclick = e => { const b = e.target.closest(".tagb"); if (b) click("tag", b.dataset.t)(); };
  document.querySelectorAll("#tags .tagb").forEach(b => { const ex2 = C.filter(c => (c.tags || []).includes(b.dataset.t)).slice(-3).map(c => "“" + esc(c.c.slice(0, 70)) + "”").join("<br>"); hover(b, ex2); });

  // repeats
  const mo = priv().matches;
  $("#reps").innerHTML = H.repeats.map(r => `<div class="cm"><div style="font-weight:600;margin-bottom:6px">${esc(r.name)} <span class="chip" style="margin-left:4px">${r.idx.length}×</span></div>
    ${r.idx.map(i => `<div class="m" style="display:block;margin:3px 0"><span style="color:var(--ink-2)">${fdate(C[i].d)}</span> · ${esc(C[i].c.slice(0, 90))}${C[i].chat ? ` <b>→ ${mo ? matchName(C[i].chat) : L("chat", "sohbet")}</b>` : ""}</div>`).join("")}</div>`).join("") || `<p class="note">${L("No repeated lines found.", "Tekrar eden cümle bulunmadı.")}</p>`;

  // filters
  const opt = (o, all) => `<option value="">${all}</option>` + Object.entries(o).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("");
  const withUnknown = (dict, key) => Object.assign({}, dict, Object.fromEntries(C.map(c => c[key]).filter(k => k && !dict[k]).map(k => [k, k])));
  $("#sfs").innerHTML = opt(withUnknown(STY(), "s"), L("All styles", "Tüm tarzlar")); $("#sft").innerHTML = opt(withUnknown(TOP(), "k"), L("All topics", "Tüm konular")); $("#sfg").innerHTML = opt(withUnknown(TGT(), "g"), L("Photo + prompt", "Foto + prompt"));
  $("#sftag").innerHTML = opt(Object.assign({"__chat": L("→ Led to a chat", "→ Sohbete dönenler")}, Object.fromEntries(Object.keys(tc).map(t => [t, HA.dl(t)]))), L("All nuances", "Tüm nüanslar"));
  [["#sfs", "s"], ["#sft", "k"], ["#sfg", "g"], ["#sftag", "tag"]].forEach(([sel, key]) => $(sel).onchange = e => { SF[key] = e.target.value; drawList(); });
  const lt = priv().likeText;
  $("#sq").disabled = !lt; $("#sq").placeholder = lt ? L("Search comments…", "Yorumlarda ara…") : L("Search is off (privacy)", "Arama kapalı (gizlilik)");
  if (!lt){ $("#sq").value = ""; SF.q = ""; }
  $("#sq").oninput = e => { SF.q = e.target.value.trim().toLowerCase(); drawList(); };
  $("#sclear").onclick = () => { Object.assign(SF, {s:"", k:"", g:"", tag:"", q:""}); $("#sq").value = ""; syncSel(); drawList(); };
  syncSel(); drawList();
  $("#convposs").onchange = renderConv; renderConv();
}
function renderConv(){
  const C = H.comments, poss = $("#convposs").checked, MM = Object.fromEntries(H.matches.map(m => [m.n, m]));
  const hit = c => c.chat && MM[c.chat] && (poss || c.conf === "kesin");
  const H1 = C.filter(hit), base = H1.length / C.length;
  const len = arr => arr.length ? Math.round(arr.reduce((a, c) => a + MM[c.chat].msgs.length, 0) / arr.length) : 0;
  const M = H.matches, withO = M.filter(m => m.opener && m.opener.c), sure = withO.filter(m => m.opener.conf === "kesin").length;
  const noC = M.filter(m => m.opener && !m.opener.c).length, none = M.length - withO.length - noC;
  $("#convintro").textContent = (hand()
    ? L("I read the first messages of each chat and matched them by hand to the like each one replied to. ", "Her sohbetin ilk mesajlarını okuyup hangi like'a cevap verdiğini elle eşleştirdim. ")
    : L("Each chat was linked automatically to the like you sent shortly before it started, judging by timing, so the matches are \"possible\". ", "Her sohbet, başlamadan kısa süre önce gönderdiğin like'a zamanlamaya bakılarak otomatik bağlandı; bu yüzden eşleşmeler \"olası\". ")) +
    L(`The export doesn't link likes to people, so there is no other way. Of ${M.length} chats, ${withO.length} continue a like comment (${sure} certain, ${withO.length - sure} possible). ${noC} start right after a like without a comment, ${none} have no comment to link. Rate = comments that led to a chat ÷ all comments in that group. The numbers are small: a single chat moves a rate by a few points.`,
      `Export like'ları kişilere bağlamadığı için başka yolu yok. ${M.length} sohbetin ${withO.length} tanesi bir like yorumunun devamı (${sure} kesin, ${withO.length - sure} olası). ${noC} tanesi yorumsuz bir like'tan hemen sonra başlıyor, ${none} tanesinde bağlanacak yorum yok. Oran = sohbete dönen yorum ÷ o gruptaki tüm yorumlar. Sayılar küçük: tek bir sohbet oranı birkaç puan oynatır.`);
  const ratio = (f) => { const a = C.filter(f); return a.length ? pc(a.filter(hit).length / a.length) : "–"; };
  const repHit = H.repeats.filter(r => r.idx.some(i => hit(C[i]))).slice(0, 3).map(r => r.name);
  $("#convtiles").innerHTML = [
    [L("Comments that led to a chat", "Sohbete dönen yorum"), H1.length, L(`of ${C.length} comments · overall rate ${pc(base)}`, `${C.length} yorumdan · genel oran ${pc(base)}`)],
    !hand() ? null : [L("Written on prompts", "Prompt'a yazılanlar"), ratio(c => c.g === "T"), `${C.filter(c => c.g === "T" && hit(c)).length} / ${C.filter(c => c.g === "T").length}`],
    !hand() ? null : [L("Written on photos", "Fotoğrafa yazılanlar"), ratio(c => c.g === "P"), `${C.filter(c => c.g === "P" && hit(c)).length} / ${C.filter(c => c.g === "P").length}`],
    [L("Reused lines", "Tekrar kullanılan cümleler"), ratio(c => c.rep), `${C.filter(c => c.rep && hit(c)).length} / ${C.filter(c => c.rep).length}${repHit.length ? " (" + esc(repHit.join(", ")) + ")" : ""}`],
  ].filter(Boolean).map(([l, v, d]) => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join("");
  const rows = (target, groups) => {
    const max = Math.max(...groups.map(g => g.n ? g.h / g.n : 0), base * 2, 1e-9);
    groups.sort((a, b) => (b.h / b.n) - (a.h / a.n) || b.n - a.n);
    $(target).innerHTML = groups.map(g => {
      const r = g.n ? g.h / g.n : 0;
      return `<div class="wr" style="grid-template-columns:150px 1fr 96px" title="${esc(g.label)}"><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(g.label)}</span>
        <div style="position:relative;height:10px"><div class="b" style="width:${Math.max(r ? 2 : 0, 100 * r / max)}%"></div><div style="position:absolute;top:-3px;bottom:-3px;left:${100 * base / max}%;border-left:1px dashed var(--ink-3)"></div></div>
        <span class="c">${g.h}/${g.n} · ${pc(r)}</span></div>`; }).join("") + `<div class="note" style="margin-top:4px">${L("Dashed line: overall rate", "Kesikli çizgi: genel oran")} (${pc(base)})</div>`;
    $(target).querySelectorAll(".wr").forEach((el, i) => { const g = groups[i]; hover(el, `<b>${esc(g.label)}</b><br>${L(`${g.h} / ${g.n} comments led to a chat`, `${g.h} / ${g.n} yorum sohbete döndü`)}${g.h ? `<br>${L(`These chats average ${len(C.filter(c => g.f(c) && hit(c)))} messages`, `Bu sohbetler ortalama ${len(C.filter(c => g.f(c) && hit(c)))} mesaj`)}` : ""}`); });
  };
  const keysOf = (dict, key) => [...new Set([...Object.keys(dict), ...C.map(c => c[key])])].filter(Boolean);
  const by = (dict, key) => keysOf(dict, key).map(k => ({label: dict[k] || k, n: C.filter(c => c[key] === k).length, h: C.filter(c => c[key] === k && hit(c)).length, f: c => c[key] === k})).filter(g => g.n);
  rows("#conv-s", by(STY(), "s")); rows("#conv-k", by(TOP(), "k")); rows("#conv-g", by(TGT(), "g"));
  const tags = [...new Set(C.flatMap(c => c.tags || []))];
  rows("#conv-t", tags.map(t => ({label: HA.dl(t), n: C.filter(c => (c.tags || []).includes(t)).length, h: C.filter(c => (c.tags || []).includes(t) && hit(c)).length, f: c => (c.tags || []).includes(t)})));

  // findings, computed from the data (same five points as the first version)
  const rate = f => { const a = C.filter(f); return a.length ? a.filter(hit).length / a.length : 0; };
  const test = (f) => { const a = C.filter(f), b = C.filter(c => !f(c)); return fisher(a.filter(hit).length, a.length - a.filter(hit).length, b.filter(hit).length, b.length - b.filter(hit).length); };
  const list = listJ;
  const quote = c => "“" + esc(c.c.length > 40 ? c.c.slice(0, 38) + "…" : c.c) + "”";
  const out = [];
  if (!H1.length) out.push(`<p>${L("No comments are linked to a chat, so no rate can be computed.", "Sohbete bağlanan yorum yok, bu yüzden oran hesaplanamıyor.")}</p>`);
  else {
    const sg = by(STY(), "s").filter(g => g.n >= Math.max(8, 0.05 * C.length)).map(g => Object.assign(g, {r: g.h / g.n})).sort((a, b) => b.r - a.r);
    if (sg.length >= 3 && sg[0].h){
      const best = sg.slice(0, 2), inBest = c => best.some(g => g.f(c)), p = test(inBest);
      const exs = C.filter(c => inBest(c) && hit(c)).slice(-3).map(quote);
      out.push(`<p>${L(`<b>${esc(best[0].label)} and ${esc(low(best[1].label))} are the styles that work best.</b> These two styles led to a chat ${pc(rate(inBest))} of the time, the other comments ${pc(rate(c => !inBest(c)))}. ${p < 0.05 ? "This gap is unlikely to be chance" : "This gap could be chance"} (Fisher test p ${pTr(p)}).${exs.length ? " Examples: " + exs.join(", ") + "." : ""}`,
        `<b>${esc(best[0].label)} ve ${esc(low(best[1].label))} en iyi işleyen tarzlar.</b> Bu iki tarz ${pc(rate(inBest))} oranla sohbete dönmüş, geri kalan yorumlar ${pc(rate(c => !inBest(c)))}. ${p < 0.05 ? "Bu farkın şans eseri çıkma ihtimali düşük" : "Bu fark şans eseri de çıkmış olabilir"} (Fisher testi p ${pTr(p)}).${exs.length ? " Örnekler: " + exs.join(", ") + "." : ""}`)}</p>`);
    }
    const most = by(STY(), "s").sort((a, b) => b.n - a.n)[0];
    if (most){
      const r = most.h / most.n, l = len(C.filter(c => most.f(c) && hit(c))), all = len(H1);
      out.push(`<p>${L(`<b>${esc(most.label)} is the style you wrote most ${r < base ? "but is among the least effective" : "and it led to chats above average"}.</b> ${pc(r)}.${most.h && l > all ? ` When it did, the chat ran long: ${l} messages on average (overall ${all}).` : ""}`,
        `<b>${esc(most.label)} en çok yazdığın tarz ${r < base ? "ama en az dönenlerden" : "ve ortalamanın üstünde dönmüş"}.</b> ${pc(r)}.${most.h && l > all ? ` Döndüğünde ise uzun sürmüş: ortalama ${l} mesaj (genel ortalama ${all}).` : ""}`)}</p>`);
    }
    const zs = by(STY(), "s").filter(g => g.n >= 5 && !g.h), zt = tags.map(t => ({t, n: C.filter(c => (c.tags || []).includes(t)).length, h: C.filter(c => (c.tags || []).includes(t) && hit(c)).length})).filter(x => x.n >= 5 && !x.h).sort((a, b) => b.n - a.n).slice(0, 4);
    const zk = by(TOP(), "k").filter(g => g.n >= 10 && !g.h).sort((a, b) => b.n - a.n)[0];
    if (zs.length || zt.length || zk){
      out.push(`<p>${zs.length ? `<b>${esc(list(zs.map((g, i) => i ? low(g.label) : g.label)))} ${L("never led to a chat", "hiç dönmemiş")}</b> (${zs.map(g => "0/" + g.n).join(L(" and ", " ve "))}). ` : ""}${zt.length ? L(`${zs.length ? "Same for comments tagged" : "Comments tagged"} ${esc(list(zt.map(x => HA.dl(x.t))))}${zs.length ? "" : " never led to a chat"}. `, `${esc(list(zt.map(x => HA.dl(x.t))))} etiketli yorumlar${zs.length ? " da öyle" : " hiç sohbete dönmemiş"}. `) : ""}${zk ? L(`None of the ${zk.n} comments on the topic ${esc(zk.label)} led to a chat.`, `${esc(zk.label)} konulu ${zk.n} yorumun hiçbiri sohbete dönmemiş.`) : ""}</p>`);
    }
    const nT = C.filter(c => c.g === "T").length, nP = C.filter(c => c.g === "P").length;
    if (hand() && nT >= 5 && nP >= 5){
      const rT = rate(c => c.g === "T"), rP = rate(c => c.g === "P");
      const a = C.filter(c => c.g === "T"), b = C.filter(c => c.g === "P");
      const p = fisher(a.filter(hit).length, a.length - a.filter(hit).length, b.filter(hit).length, b.length - b.filter(hit).length);
      out.push(`<p>${L(`<b>${rT >= rP ? "Write on the prompt, not the photo." : "Writing on the photo worked better than writing on the prompt."}</b> Comments on prompts: ${pc(rT)}, comments on photos: ${pc(rP)}. ${p < 0.05 ? "The gap is significant" : p < 0.1 ? "The gap is borderline" : "The gap could be chance"} (p ${pTr(p)}).`,
        `<b>${rT >= rP ? "Fotoğraf yerine prompt'a yaz." : "Prompt yerine fotoğrafa yazmak daha iyi işlemiş."}</b> Prompt'a yazılanlar ${pc(rT)}, fotoğrafa yazılanlar ${pc(rP)}. ${p < 0.05 ? "Fark anlamlı" : p < 0.1 ? "Fark sınırda" : "Fark şans eseri de olabilir"} (p ${pTr(p)}).`)}</p>`);
    }
    const kl = by(TOP(), "k").map(g => ({g, hs: C.filter(c => g.f(c) && hit(c))})).filter(x => x.hs.length >= 2).map(x => ({label: x.g.label, l: len(x.hs)})).sort((a, b) => b.l - a.l)[0];
    if (kl) out.push(`<p>${L(`<b>The topic ${esc(kl.label)} opened the longest chats.</b> Chats that started with this topic ran ${kl.l} messages on average.`, `<b>${esc(kl.label)} konusu en uzun sohbetleri açmış.</b> Bu konuyla başlayan sohbetler ortalama ${kl.l} mesaj sürmüş.`)}</p>`);
  }
  $("#convnote").innerHTML = out.join("");
  if (!priv().matches){ $("#convlist").innerHTML = stub(L("The list of matched chats is", "Bağlanan sohbetlerin listesi"), "matches"); return; }
  $("#convlist").innerHTML = C.filter(c => c.chat && MM[c.chat]).sort((a, b) => b.t.localeCompare(a.t)).map(c => { const m = MM[c.chat];
    return `<div class="cm ${c.kind === "rose" ? "rose" : ""}" style="${hit(c) ? "" : "opacity:.45"}"><div class="x">${esc(c.c)}</div>
      <div class="m"><span>${c.kind === "rose" ? "🌹" : "♡"} ${fdate(c.d)}</span><span class="chip" style="padding:0 8px">${sty(c.s)}</span><span class="chip" style="padding:0 8px">${top_(c.k)}</span><span class="chip tgt-only" style="padding:0 8px">${tgt(c.g)}</span><span class="chip" style="padding:0 8px;${c.conf === "kesin" ? "border-color:var(--s3)" : ""}">${esc(HA.dl(c.conf || ""))}</span></div>
      <div class="m" style="margin-top:6px">→ <button class="chip openm" data-id="${esc(m.id)}" style="cursor:pointer">${matchName(m.n)} · ${m.msgs.length} ${L(m.msgs.length === 1 ? "message" : "messages", "mesaj")}</button><span>${esc(HA.dl(m.opener?.why || ""))}</span></div>
      <div class="m" style="margin-top:4px;font-style:italic">“${esc((m.msgs[0].x || "🎤").slice(0, 90))}”</div></div>`; }).join("") || `<p class="note">${L("No comments are linked to a chat.", "Sohbete bağlanan yorum yok.")}</p>`;
  $("#convlist").onclick = e => { const b = e.target.closest(".openm"); if (b){ show("chats"); openMatch(b.dataset.id, true); } };
}
function syncSel(){ $("#sfs").value = SF.s; $("#sft").value = SF.k; $("#sfg").value = SF.g; $("#sftag").value = SF.tag; }
function drawList(scroll){
  const mo = priv().matches;
  const C = H.comments.filter(c => (!SF.s || c.s === SF.s) && (!SF.k || c.k === SF.k) && (!SF.g || c.g === SF.g) && (!SF.tag || (SF.tag === "__chat" ? c.chat : (c.tags || []).includes(SF.tag))) && (!SF.q || c.c.toLowerCase().includes(SF.q)));
  $("#scount").textContent = `${C.length} / ${H.comments.length} ${L("comments", "yorum")}`;
  $("#scmts").innerHTML = C.slice().reverse().map(c => `<div class="cm ${c.kind === "rose" ? "rose" : ""}"><div class="x">${esc(c.c)}</div>
    <div class="m"><span>${c.kind === "rose" ? "🌹" : "♡"} ${fdate(c.d)}</span><span class="chip" style="padding:0 8px">${sty(c.s)}</span><span class="chip" style="padding:0 8px">${top_(c.k)}</span><span class="chip tgt-only" style="padding:0 8px">${tgt(c.g)}</span>${(c.tags || []).map(t => `<span class="chip" style="padding:0 8px">${esc(HA.dl(t))}</span>`).join("")}<span>${esc(HA.dl(c.lang))}</span>${c.rep ? `<span>${L("reused", "tekrar")} ×${c.rep}</span>` : ""}${c.chat ? `<b>→ ${mo ? matchName(c.chat) : L("chat", "sohbet")} (${esc(HA.dl(c.conf || ""))})</b>` : ""}</div></div>`).join("") || `<p class="note">${L("No comments with this filter.", "Bu filtreyle yorum yok.")}</p>`;
  if (scroll) $("#scmts").closest(".card").scrollIntoView({behavior: "smooth", block: "start"});
}

/* ======================= STATS ======================= */
const STOP = new Set(("the a an and or but to of in on at for is it i you me my your that this be was are with so just not do no if its it's im i'm like what have can all about too would get one dont don't yea yeah ya u ok okay lol " +
  "ve bir bu da de mi mı mu mü ne ben sen o ki ya çok cok gibi için icin var yok ama ile daha bi şey sey yani olur hic hiç diye kadar ki ya da de mi sonra simdi şimdi zaten bunu onu benim senin hem bile öyle oyle böyle boyle olarak olan oldu en her").split(/\s+/));
const ranges = ns => { const out = []; ns.sort((a, b) => a - b).forEach(n => { const l = out[out.length - 1]; if (l && n === l[1] + 1) l[1] = n; else out.push([n, n]); }); return out.map(([a, b]) => a === b ? a : `${a}–${b}`).join(", "); };
function renderStats(){
  const Lx = HA.L, L = H.likes, S = H.skips, M = H.matches, allMsgs = M.flatMap(m => m.msgs), pv = priv(), hist = H.history || {};
  ["#c-sankey", "#c-month", "#c-heat", "#c-age", "#c-cal", "#c-req"].forEach(s => $(s).innerHTML = "");
  const firsts = [L[0], S[0], H.roses[0]].filter(Boolean).map(x => x.t).sort();
  const first = firsts[0] || H.built;
  $("#statsub").textContent = Lx(`Account created ${fdate(H.signup)}. Swipe history starts ${fdate(first)}; everything before that wasn't in the export.`, `Hesap açılışı: ${fdate(H.signup)}. Swipe geçmişi ${fdate(first)} tarihinde başlıyor; öncesi export'ta yok.`);
  const LS = L.length + S.length;
  $("#tiles").innerHTML = [
    [Lx("Total swipes", "Toplam swipe"), fmt(LS + H.roses.length), Lx("likes, roses + skips", "like + gül + pas")],
    [Lx("Like rate", "Like oranı"), LS ? HA.pct(100 * L.length / LS, 1) : "–", L.length ? Lx(`1 like per ${HA.num(LS / L.length, 1)} swipes`, `1 like / ${HA.num(LS / L.length, 1)} swipe`) : ""],
    [Lx("Conversations", "Sohbet"), M.length, L.length ? Lx(`${HA.num(100 * M.length / L.length, 1)} per 100 likes`, `100 like başına ${HA.num(100 * M.length / L.length, 1)}`) : ""],
    [Lx("Messages sent", "Gönderilen mesaj"), fmt(allMsgs.length), (n => Lx(`${n} voice notes`, `${n} sesli mesaj`))(M.reduce((a, m) => a + m.msgs.filter(x => x.a).length, 0))],
    [Lx("Unmatched / blocked", "Eşleşme kaldırma / engelleme"), H.blocks.length, Lx("by you", "senin yaptığın")],
  ].map(([l, v, d]) => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join("");

  // sankey
  if (LS + H.roses.length) { const R = H.roses.length, short = M.filter(m => m.msgs.length < 10).length, mid = M.filter(m => m.msgs.length >= 10 && m.msgs.length < 50).length, long = M.length - short - mid;
    const withC = L.filter(l => (l.c || "").trim()).length;
    const nodes = [
      {id: "seen", col: 0, label: Lx("Total swipes", "Toplam swipe"), color: "var(--ink-3)"},
      {id: "skip", col: 1, label: Lx("Skipped", "Pas geçilen"), color: "var(--muted-series)"},
      {id: "likec", col: 1, label: Lx("Liked with a comment", "Yorumlu like"), color: "var(--s1)"},
      {id: "like", col: 1, label: Lx("Liked, no comment", "Yorumsuz like"), color: "var(--q2)"},
      {id: "rose", col: 1, label: Lx("Rose", "Gül"), color: "var(--s5)"},
      {id: "none", col: 2, label: Lx("No conversation", "Sohbet yok"), color: "var(--muted-series)"},
      {id: "conv", col: 2, label: Lx("Conversation", "Sohbet"), color: "var(--s3)"},
      {id: "short", col: 3, label: Lx("Fizzled (<10 msgs)", "Söndü (<10 mesaj)"), color: "var(--q2)"},
      {id: "mid", col: 3, label: Lx("Got going (10–49)", "Açıldı (10–49)"), color: "var(--s1)"},
      {id: "long", col: 3, label: Lx("Long chat (50+)", "Uzun sohbet (50+)"), color: "var(--q5)"},
    ];
    // export can't link a chat to the like that started it, so conversations are split across the two like types proportionally.
    // Roses get no outgoing band at all: nothing in the export says what happened to them, so the node ends in a "?".
    const likeAll = L.length, conv = Math.min(M.length, likeAll);
    const share = v => likeAll ? conv * v / likeAll : 0;
    const links = [
      ["seen", "skip", S.length], ["seen", "likec", withC], ["seen", "like", L.length - withC], ["seen", "rose", R],
      ["skip", "none", S.length],
      ["likec", "none", withC - share(withC)], ["like", "none", L.length - withC - share(L.length - withC)],
      ["likec", "conv", share(withC)], ["like", "conv", share(L.length - withC)],
      ["conv", "short", short], ["conv", "mid", mid], ["conv", "long", long],
    ].map(([a, b, v]) => ({a, b, v}));
    const N = Object.fromEntries(nodes.map(n => [n.id, Object.assign(n, {inV: 0, outV: 0, inO: 0, outO: 0})]));
    links.forEach(l => { N[l.a].outV += l.v; N[l.b].inV += l.v; });
    nodes.forEach(n => n.v = Math.max(n.inV, n.outV));
    const W = 1100, Hh = 470, T = 12, nw = 14, gap = 38, minH = 4, cols = 4, labelW = 170;
    const colX = c => 10 + c * (W - labelW - 10 - nw) / (cols - 1);
    const k = Math.min(...[0,1,2,3].map(c => { const ns = nodes.filter(n => n.col === c); const tot = ns.reduce((a, n) => a + n.v, 0); return tot ? (Hh - T - 36 - gap * (ns.length - 1)) / tot : Infinity; }));
    const hgt = n => Math.max(minH, n.v * k);
    for (let c = 0; c < cols; c++){ let y = T; nodes.filter(n => n.col === c).forEach(n => { n.x = colX(c); n.y = y; n.h = hgt(n); y += n.h + gap; }); }
    const s = svg(W, Hh); s.style.maxWidth = "none"; s.setAttribute("width", W); s.style.minWidth = "760px"; s.setAttribute("width", "100%"); s.style.maxWidth = W + "px";
    const pct = (v, of) => of ? HA.pct(100 * v / of, v / of < .01 ? 2 : 1) : HA.pct(0, 0);
    links.forEach(l => {
      if (!(l.v > 0)) return;
      const a = N[l.a], b = N[l.b];
      const th = a.v ? a.h * l.v / a.outV : 0, thb = b.inV ? b.h * l.v / b.inV : 0, t = Math.max(1.5, Math.min(th, thb));
      const y0 = a.y + a.outO + th / 2, y1 = b.y + b.inO + thb / 2; a.outO += th; b.inO += thb;
      const x0 = a.x + nw, x1 = b.x, mx = (x0 + x1) / 2;
      const p = el("path", {d: `M${x0},${y0}C${mx},${y0} ${mx},${y1} ${x1},${y1}`, fill: "none", stroke: b.id === "none" || b.id === "skip" ? "var(--muted-series)" : b.color, "stroke-width": t, opacity: .35}, s);
      const est = l.b === "conv" || (l.b === "none" && l.a !== "skip");
      hover(p, `<b>${a.label} → ${b.label}</b><br>${est ? "≈ " + HA.num(l.v, 1) : fmt(l.v)} · ${Lx(`${pct(l.v, a.v)} of ${a.label.toLowerCase()}`, `${a.label} içinde ${pct(l.v, a.v)}`)}${est ? `<br><span style='opacity:.75'>${Lx("Estimated split: the export doesn't link chats to the like that started them", "Tahmini dağılım: export sohbetleri onları başlatan like'a bağlamıyor")}</span>` : ""}`);
      p.addEventListener("mouseenter", () => p.setAttribute("opacity", .6)); p.addEventListener("mouseleave", () => p.setAttribute("opacity", .35));
    });
    nodes.forEach(n => {
      const r = el("rect", {x: n.x, y: n.y, width: nw, height: n.h, rx: 2, fill: n.color}, s);
      hover(r, `<b>${n.label}</b><br>${fmt(Math.round(n.v))} · ${Lx(`${pct(n.v, N.seen.v)} of all swipes`, `tüm swipe içinde ${pct(n.v, N.seen.v)}`)}`);
      const tx = n.x + nw + 8, ty = n.y + n.h / 2;
      txt(s, tx, ty - 2, n.label, {style: "font-size:13px;fill:var(--ink);font-weight:500"});
      txt(s, tx, ty + 13, `${fmt(Math.round(n.v))} · ${pct(n.v, N.seen.v)}`, {style: "font-size:12px"});
      if (n.id === "rose" && n.v > 0){   // unknown outcome: a dotted stub ending in "?"
        const qx0 = tx + 74, qx1 = qx0 + 46;
        el("line", {x1: qx0, x2: qx1, y1: ty, y2: ty, stroke: n.color, "stroke-width": 2, "stroke-dasharray": "2 5", "stroke-linecap": "round", opacity: .8}, s);
        const q = txt(s, qx1 + 8, ty + 6, "?", {style: "font-size:18px;font-weight:600;fill:var(--ink-2)"});
        const qh = el("rect", {x: qx0 - 4, y: ty - 14, width: qx1 - qx0 + 30, height: 28, fill: "transparent"}, s);
        hover(qh, Lx("<b>Rose → ?</b><br>The export doesn't say what happened to roses", "<b>Gül → ?</b><br>Export güllere ne olduğunu söylemiyor"));
      }
    });
    $("#c-sankey").appendChild(s); } else empty($("#c-sankey"));

  // calendar
  const day = {}, dl = {}, ds = {};
  L.forEach(x => { day[x.d] = (day[x.d] || 0) + 1; dl[x.d] = (dl[x.d] || 0) + 1; });
  S.forEach(x => { day[x.d] = (day[x.d] || 0) + 1; ds[x.d] = (ds[x.d] || 0) + 1; });
  const lastDay = String(H.built).slice(0, 10);
  calendar($("#c-cal"), day, first.slice(0, 10), lastDay, Lx("profiles", "profil"), k => day[k] ? `<br>${dl[k] || 0} ${Lx("likes", "like")} · ${ds[k] || 0} ${Lx("skips", "pas")}` : "");

  // monthly stacked (skips on bottom gray, likes on top blue), 2px surface gap
  const mon = {};
  for (let d = new Date(first.slice(0, 7) + "-01"); d <= new Date(lastDay); d.setMonth(d.getMonth() + 1)) mon[d.toISOString().slice(0, 7)] = {l:0, s:0};
  L.forEach(x => mon[x.d.slice(0, 7)] && mon[x.d.slice(0, 7)].l++); S.forEach(x => mon[x.d.slice(0, 7)] && mon[x.d.slice(0, 7)].s++);
  const mk = Object.keys(mon).sort();
  if (mk.length) { const W = 560, h = 230, Lm = 44, R = 8, T = 10, B = 26, s = svg(W, h);
    const max = niceMax(Math.max(...mk.map(k => mon[k].l + mon[k].s)));
    yGrid(s, Lm, W - R, T, h - B, max, nTicks(max));
    const band = (W - Lm - R) / mk.length, bw = Math.max(1, Math.min(24, band - 3));
    mk.forEach((k, i) => {
      const x = Lm + i * band + (band - bw) / 2, sc = (h - B - T) / max, hs = mon[k].s * sc, hl = mon[k].l * sc;
      if (hs > 0) el("path", {d: mon[k].l ? `M${x},${h-B}V${h-B-hs}H${x+bw}V${h-B}Z` : colPath(x, h - B - hs, bw, hs), fill: "var(--muted-series)"}, s);
      if (hl > 0) el("path", {d: colPath(x, h - B - hs - hl - (hs > 0 ? 2 : 0), bw, hl), fill: "var(--s1)"}, s);
      const hit = el("rect", {x: Lm + i * band, y: T, width: band, height: h - B - T, fill: "transparent"}, s);
      hover(hit, `<b>${MON()[+k.slice(5) - 1]} ${k.slice(0, 4)}</b><br>${mon[k].l} ${Lx("likes", "like")} · ${mon[k].s} ${Lx("skips", "pas")}`);
      if (i % Math.max(2, Math.ceil(mk.length / 12)) === 0) txt(s, x + bw / 2, h - 8, MON()[+k.slice(5) - 1] + (k.slice(5) === "01" || i === 0 ? " " + k.slice(2, 4) : ""), {"text-anchor": "middle"});
    });
    $("#c-month").appendChild(s); } else empty($("#c-month"));

  const rk = mk.filter(k => mon[k].l + mon[k].s >= 20);
  line($("#c-rate"), rk.map(k => ({label: MON()[+k.slice(5) - 1] + " " + k.slice(2, 4), v: mon[k].l / (mon[k].l + mon[k].s), tip: `<b>${MON()[+k.slice(5) - 1]} ${k.slice(0, 4)}</b><br>${Lx(`Liked ${HA.pct(100 * mon[k].l / (mon[k].l + mon[k].s), 0)} · ${mon[k].l} of ${mon[k].l + mon[k].s}`, `Like oranı ${HA.pct(100 * mon[k].l / (mon[k].l + mon[k].s), 0)} · ${mon[k].l} / ${mon[k].l + mon[k].s}`)}`})), {yFmt: v => HA.pct(Math.round(v * 100), 0)});

  // heat weekday x hour
  { const grid = Array.from({length: 7}, () => Array(24).fill(0));
    [...L, ...S].forEach(x => grid[x.wd][x.h]++);
    const max = Math.max(1, ...grid.flat()), c = 20, Lm = 34, T = 4, s = svg(Lm + 24 * c + 4, T + 7 * c + 22);
    s.style.minWidth = "440px";
    grid.forEach((row, wd) => { txt(s, 0, T + wd * c + 14, DAYS()[wd]); row.forEach((v, h) => {
      const r = el("rect", {x: Lm + h * c, y: T + wd * c, width: c - 2, height: c - 2, rx: 3, fill: qColor(v, max)}, s);
      hover(r, `<b>${DAYS()[wd]} ${String(h).padStart(2, "0")}:00</b><br>${fmt(v)} ${Lx("swipes", "swipe")}`); }); });
    [0, 6, 12, 18, 23].forEach(h => txt(s, Lm + h * c + c / 2 - 1, T + 7 * c + 14, String(h).padStart(2, "0"), {"text-anchor": "middle"}));
    $("#c-heat").appendChild(s); $("#c-heat").insertAdjacentHTML("beforeend", rampLegend(max, Lx(" per slot", " / hücre"))); }

  // sessions
  { const ev = [...L.map(x => ({...x, k: "l"})), ...S.map(x => ({...x, k: "s"}))].sort((a, b) => a.t.localeCompare(b.t));
    const ss = []; let cur = null;
    ev.forEach(x => { const t = new Date(x.t); if (cur && t - cur.end < 6e5){ cur.end = t; cur.n++; if (x.k === "l") cur.l++; } else { cur = {start: t, end: t, n: 1, l: x.k === "l" ? 1 : 0, d: x.d, lt: x.lt}; ss.push(cur); } });
    const lens = ss.map(s => (s.end - s.start) / 6e4).sort((a, b) => a - b), med = lens[Math.floor(lens.length / 2)];
    const tot = lens.reduce((a, b) => a + b, 0), big = ss.slice().sort((a, b) => b.n - a.n).slice(0, 5);
    $("#sess").innerHTML = !ss.length ? `<p class="note">${Lx("No swipes in this export.", "Bu export'ta swipe yok.")}</p>` : `<div class="tiles" style="grid-template-columns:repeat(3,minmax(0,1fr));margin:10px 0">
      <div class="tile"><div class="l">${Lx("Sessions", "Oturum")}</div><div class="v">${fmt(ss.length)}</div></div>
      <div class="tile"><div class="l">${Lx("Typical session", "Tipik oturum")}</div><div class="v">${Math.round(med) || "<1"} ${Lx("min", "dk")}</div><div class="d">${Math.round(ss.reduce((a, s) => a + s.n, 0) / ss.length)} ${Lx("profiles", "profil")}</div></div>
      <div class="tile"><div class="l">${Lx("Total swiping", "Toplam swipe süresi")}</div><div class="v">${HA.num(tot / 60, 0)} ${Lx("h", "sa")}</div><div class="d">${Lx("time between first and last swipe", "ilk ve son swipe arasındaki süre")}</div></div></div>
      <table class="t"><tr><th>${Lx("Biggest binges", "En yoğun oturumlar")}</th><th class="num">${Lx("Profiles", "Profil")}</th><th class="num">${Lx("Liked", "Like")}</th><th class="num">${Lx("Minutes", "Dakika")}</th></tr>
      ${big.map(s => `<tr><td>${fdate(s.d)} · ${String(s.lt).slice(11)}</td><td class="num">${s.n}</td><td class="num">${s.l}</td><td class="num">${Math.round((s.end - s.start) / 6e4)}</td></tr>`).join("")}</table>`; }

  // conversations
  $("#convbarnote").textContent = pv.matches ? Lx("In the order you matched. Click a bar to open the chat.", "Eşleşme sırasına göre. Sohbeti açmak için bir çubuğa tıkla.") : Lx("In the order you matched.", "Eşleşme sırasına göre.");
  columns($("#c-conv"), M.map(m => ({label: "", v: m.msgs.length, color: m.msgs.length >= 50 ? "var(--s1)" : "var(--q2)",
    tip: pv.matches ? `<b>${matchName(m.n)}</b> · ${fdate(m.msgs[0].d)}<br>${Lx(`${m.msgs.length} messages · ${matchStats(m).days} days`, `${m.msgs.length} mesaj · ${matchStats(m).days} gün`)}<br><span style="opacity:.75">${esc((m.msgs[0].x || Lx("voice note", "sesli mesaj")).slice(0, 80))}</span>`
                    : `<b>${Lx(`${m.msgs.length} messages`, `${m.msgs.length} mesaj`)}</b> · ${Lx(`${matchStats(m).days} days`, `${matchStats(m).days} gün`)}`,
    onclick: pv.matches ? () => { show("chats"); openMatch(m.id, true); } : null})), {h: 220});
  if (M.length) { const s = $("#c-conv svg"), W = 560, n = M.length, band = (W - 52) / n; let lastY = "";
    M.forEach((m, i) => { const y = m.msgs[0].d.slice(0, 4); if (y !== lastY){ txt(s, 44 + i * band + 2, 214, y); lastY = y; } }); }

  const hr = Array(24).fill(0); allMsgs.forEach(x => hr[x.h]++);
  columns($("#c-hour"), hr.map((v, h) => ({label: String(h).padStart(2, "0"), v, tip: `<b>${String(h).padStart(2, "0")}:00–${String(h).padStart(2, "0")}:59</b><br>${Lx(`${v} messages`, `${v} mesaj`)}`})), {labelEvery: 3});

  // words (always counted on the unmasked text; shown only when both texts may be shown)
  const rMsgs = RAW.matches.flatMap(m => m.msgs);
  if (pv.messages && pv.likeText){
    const wc = {};
    [...rMsgs.map(x => x.x || ""), ...RAW.likes.map(x => x.c || "")].forEach(t => (t.toLocaleLowerCase("tr").match(/[\p{L}']+/gu) || []).forEach(w => { if (w.length > 2 && !STOP.has(w) && !/^(ha|ah|hd|hs|js|dj|sk)+[hajdsk]*$/.test(w)) wc[w] = (wc[w] || 0) + 1; }));
    const top = Object.entries(wc).sort((a, b) => b[1] - a[1]).slice(0, 18), tmax = top.length ? top[0][1] : 1;
    $("#words").innerHTML = top.map(([w, c]) => `<div class="wr"><span>${esc(w)}</span><div class="b" style="width:${100 * c / tmax}%"></div><span class="c">${c}</span></div>`).join("") || `<p class="note">${Lx("No text.", "Metin yok.")}</p>`;
  } else $("#words").innerHTML = stub(Lx("Your words are", "Kelimelerin"), !pv.messages ? "messages" : "likeText");

  const ml = {}; M.forEach(m => ml[m.lang || "?"] = (ml[m.lang || "?"] || 0) + m.msgs.filter(x => x.x).length);
  { const order = Object.entries(ml).sort((a, b) => b[1] - a[1]), main = order[0] && order[0][0];
    const mcount = k => M.filter(m => (m.lang || "?") === k).length;
    const parts = order.slice(1).map(([k]) => Lx(`chat${mcount(k) > 1 ? "s" : ""} ${ranges(M.filter(m => (m.lang || "?") === k).map(m => m.n))} ${mcount(k) > 1 ? "are" : "is"} ${HA.dl(k)}`, `sohbet ${ranges(M.filter(m => (m.lang || "?") === k).map(m => m.n))}: ${HA.dl(k)}`));
    $("#mlangnote").textContent = Lx(`Per conversation, ${hand() ? "labelled by hand" : "detected automatically from your messages"}`, `Sohbet başına, ${hand() ? "elle etiketlendi" : "mesajlarından otomatik tespit edildi"}`) + (pv.matches && parts.length && parts.length <= 3 ? Lx(`: ${parts.join(", ")}, the rest ${HA.dl(main)}`, `: ${parts.join(", ")}, geri kalanı ${HA.dl(main)}`) : ""); }
  hbars($("#c-mlang"), Object.entries(ml).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({label: HA.dl(k), v, tip: `<b>${esc(HA.dl(k))}</b><br>${Lx(`${v} messages in ${M.filter(m => (m.lang || "?") === k).length} conversations`, `${M.filter(m => (m.lang || "?") === k).length} sohbette ${v} mesaj`)}`})), {total: allMsgs.filter(x => x.x).length});
  const txts = rMsgs.filter(x => x.x).map(x => x.x);
  if (txts.length){
    const smash = txts.filter(t => /\b(?=[a-z]*h)[hajdsk]{5,}\b/i.test(t)).length;
    const emo = {}; txts.join(" ").match(/\p{Extended_Pictographic}/gu)?.forEach(e => emo[e] = (emo[e] || 0) + 1);
    const avgW = HA.num(txts.reduce((a, t) => a + (t.match(/\S+/g) || []).length, 0) / txts.length, 1);
    const qs = txts.filter(t => t.includes("?")).length, lower = txts.filter(t => t === t.toLowerCase()).length;
    const longest = txts.slice().sort((a, b) => b.length - a.length)[0];
    $("#habits").innerHTML = `<dl class="kv" style="margin-top:8px">
      <dt>${Lx("Words per message", "Mesaj başına kelime")}</dt><dd>${avgW}</dd>
      <dt>${Lx("Keyboard-smash laughs", "Klavye kahkahaları")}</dt><dd>${smash} (“hahdha”, “jsjsk”…)</dd>
      <dt>${Lx("Questions asked", "Sorulan soru")}</dt><dd>${qs} · ${Lx(`${HA.pct(Math.round(100 * qs / txts.length), 0)} of messages`, `${HA.pct(Math.round(100 * qs / txts.length), 0)} (mesajlar içinde)`)}</dd>
      <dt>${Lx("All lowercase", "Tamamı küçük harf")}</dt><dd>${Lx(`${HA.pct(Math.round(100 * lower / txts.length), 0)} of messages`, `${HA.pct(Math.round(100 * lower / txts.length), 0)} (mesajlar içinde)`)}</dd>
      <dt>${Lx("Top emoji", "En sık emoji")}</dt><dd>${pv.messages ? (Object.entries(emo).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([e, c]) => `${e} ${c}`).join("  ") || Lx("none", "yok")) : `<span class="note">${Lx("🔒 hidden", "🔒 gizli")}</span>`}</dd>
      <dt>${Lx("Longest message", "En uzun mesaj")}</dt><dd>${Lx(`${longest.length} chars`, `${longest.length} karakter`)}</dd></dl>`;
  } else $("#habits").innerHTML = `<p class="note">${Lx("No text messages.", "Metin mesajı yok.")}</p>`;

  // cities
  const cc = {}; [...L, ...S].forEach(x => { const k = x.city || "?"; cc[k] = (cc[k] || 0) + 1; });
  const cl = {}; L.forEach(x => { const k = x.city || "?"; cl[k] = (cl[k] || 0) + 1; });
  hbars($("#c-city"), Object.entries(cc).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => ({label: k.length > 15 ? k.slice(0, 14) + "…" : k, v, tip: `<b>${esc(k)}</b><br>${Lx(`${fmt(v)} swipes · ${cl[k] || 0} likes (${HA.pct(Math.round(100 * (cl[k] || 0) / v), 0)})`, `${fmt(v)} swipe · ${cl[k] || 0} like (${HA.pct(Math.round(100 * (cl[k] || 0) / v), 0)})`)}`})));

  // age preference band (step)
  { const pairs = [["women_age_pref_min", "women_age_pref_max"], ["men_age_pref_min", "men_age_pref_max"], ["age_pref_min", "age_pref_max"]]
      .filter(([a, b]) => (hist[a] || []).length && (hist[b] || []).length).sort((x, y) => (hist[y[0]].length + hist[y[1]].length) - (hist[x[0]].length + hist[x[1]].length));
    if (pairs.length && firsts.length){
      const hmin = hist[pairs[0][0]], hmax = hist[pairs[0][1]];
      const pts = [...new Set([...hmin, ...hmax].map(x => x.t))].sort();
      const at = (h, t) => { let v = null; for (const x of h) if (x.t <= t) v = +x.v; return v; };
      const t0 = new Date(first.slice(0, 7) + "-01").getTime(), t1 = Math.max(new Date(H.built).getTime(), t0 + 864e5);
      const steps = pts.filter(t => new Date(t) >= t0).map(t => ({t, lo: at(hmin, t), hi: at(hmax, t)}));
      steps.unshift({t: new Date(t0).toISOString(), lo: at(hmin, new Date(t0).toISOString()) ?? +hmin[0].v, hi: at(hmax, new Date(t0).toISOString()) ?? +hmax[0].v});
      // axis range from settings that lasted a while (momentary edits would flatten the band)
      const lasting = steps.filter((p, i) => ((i < steps.length - 1 ? new Date(steps[i + 1].t).getTime() : t1) - new Date(p.t).getTime()) >= Math.max(3 * 864e5, 0.03 * (t1 - t0)));
      const vals = (lasting.length ? lasting : steps).flatMap(p => [p.lo, p.hi]).filter(v => v != null && isFinite(v));
      let y0 = Math.max(16, Math.floor((Math.min(...vals) - 2) / 4) * 4), y1 = Math.ceil((Math.max(...vals) + 2) / 4) * 4;
      if (y1 - y0 < 24) y1 = y0 + 24;
      const W = 560, h = 200, Lm = 44, R = 14, T = 10, B = 26, s = svg(W, h);
      const X = t => Lm + (W - Lm - R) * (new Date(t) - t0) / (t1 - t0), Y = v => Math.max(T, Math.min(h - B, h - B - (h - B - T) * (v - y0) / (y1 - y0)));
      yGrid(s, Lm, W - R, T, h - B, 4, 4, v => Math.round(y0 + v * (y1 - y0) / 4));
      let d = "", d2 = "";
      steps.forEach((p, i) => { const xa = X(p.t), xb = i < steps.length - 1 ? X(steps[i + 1].t) : W - R;
        el("rect", {x: xa, y: Y(p.hi), width: Math.max(1, xb - xa), height: Math.max(0, Y(p.lo) - Y(p.hi)), fill: "var(--s1)", opacity: .12}, s);
        d += (i ? "L" : "M") + xa + "," + Y(p.hi) + "L" + xb + "," + Y(p.hi); d2 += (i ? "L" : "M") + xa + "," + Y(p.lo) + "L" + xb + "," + Y(p.lo);
        const hit = el("rect", {x: xa, y: T, width: Math.max(2, xb - xa), height: h - B - T, fill: "transparent"}, s);
        hover(hit, `<b>${Lx(`From ${fdate(p.t)}`, `${fdate(p.t)} itibarıyla`)}</b><br>${Lx("Ages", "Yaş")} ${p.lo}–${p.hi}`); });
      el("path", {d, fill: "none", stroke: "var(--s1)", "stroke-width": 2}, s); el("path", {d: d2, fill: "none", stroke: "var(--s1)", "stroke-width": 2}, s);
      const stepM = (t1 - t0) / 864e5 > 900 ? 6 : 3;
      for (let t = new Date(t0); t.getTime() <= t1; t.setMonth(t.getMonth() + stepM)) txt(s, X(t.toISOString()), h - 8, MON()[t.getMonth()] + " " + String(t.getFullYear()).slice(2), {"text-anchor": "middle"});
      $("#c-age").appendChild(s);
    } else empty($("#c-age"), Lx("No age preference history in this export.", "Bu export'ta yaş tercihi geçmişi yok."));
    const gp = (hist.gender_preference || []).map(x => `${fdate(x.t)}: ${x.v}`).join(" → ");
    const dist = hist.max_distance || [];
    $("#prefnotes").innerHTML = (gp ? `<p>${Lx("Gender preference", "Cinsiyet tercihi")}: ${esc(gp)}</p>` : "") + (dist.length ? (pv.places
      ? `<p>${Lx(`Max distance changed ${dist.length - 1} times, from ${esc(dist[0].v)} km to ${esc(dist[dist.length - 1].v)} km (range ${Math.min(...dist.map(x => +x.v))}–${Math.max(...dist.map(x => +x.v))} km).`, `Maksimum mesafe ${dist.length - 1} kez değişti: ${esc(dist[0].v)} km → ${esc(dist[dist.length - 1].v)} km (aralık ${Math.min(...dist.map(x => +x.v))}–${Math.max(...dist.map(x => +x.v))} km).`)}</p>`
      : `<p>${Lx(`Max distance changed ${dist.length - 1} times (the distances are hidden by your privacy settings).`, `Maksimum mesafe ${dist.length - 1} kez değişti (mesafeler gizlilik ayarların nedeniyle gizli).`)}</p>`) : ""); }

  // travel
  { const hl = hist.hinge_location || [], hc = hist.location_area_1_long || [], hco = hist.location_country_short || [];
    const at = (h, t) => { let v = null; for (const x of h) if (x.t <= t) v = x.v; return v; };
    const coN = {}; hco.forEach(x => coN[x.v] = (coN[x.v] || 0) + 1); const home = Object.entries(coN).sort((a, b) => b[1] - a[1])[0]?.[0];
    const segs = []; hc.forEach(x => { const co = at(hco, x.t); const name = `${x.v}${co && co !== home ? ", " + co : ""}`; if (!segs.length || segs[segs.length - 1].name !== name) segs.push({name, t: x.t, area: at(hl, x.t)}); });
    segs.forEach((s, i) => { s.until = segs[i + 1]?.t || H.built; s.days = Math.max(0, Math.round((new Date(s.until) - new Date(s.t)) / 864e5)); });
    $("#travel").innerHTML = !segs.length ? `<p class="note">${Lx("No location history in this export.", "Bu export'ta konum geçmişi yok.")}</p>` : `<div class="scrollx"><table class="t"><tr><th>${Lx("From", "Başlangıç")}</th><th>${Lx("Place", "Yer")}</th><th class="num">${Lx("Days", "Gün")}</th><th class="num">${Lx("Swipes", "Swipe")}</th></tr>${segs.slice().reverse().map(s => {
      const n = [...L, ...S].filter(x => x.t >= s.t && x.t < s.until).length;
      return `<tr><td>${fdate(s.t)}</td><td>${esc(s.name)} <span class="note">${esc(s.area || "")}</span></td><td class="num">${s.days}</td><td class="num">${fmt(n)}</td></tr>`; }).join("")}</table></div>`; }

  // app requests calendar
  const rd = H.requestDays || {}, rk2 = Object.keys(rd).sort();
  calendar($("#c-req"), rd, rk2[0], rk2[rk2.length - 1], Lx("server requests", "sunucu isteği"));
  const c = H.consent || {}, langs = [...new Set((hist.app_language || []).map(x => x.v))];
  const LN = {en: "English", fr: "French", tr: "Turkish", de: "German", es: "Spanish", it: "Italian", nl: "Dutch", pt: "Portuguese"};
  const lname = v => HA.dl(LN[String(v).slice(0, 2).toLowerCase()] || v);
  const lsw = langs.length > 1 && langs.length <= 3 ? " (" + langs.map(lname).join(" ↔ ") + ")" : "";
  $("#consent").textContent = Lx(`Also logged: ${c["User Sign In"] || 0} sign-ins, ${c["Photo Access Permission Status"] || 0} photo-permission checks, ${c["Location OptIn Updated"] || 0} location permission changes, ${Math.max(0, (hist.app_language || []).length - 1)} app-language switches${lsw}, ${(hist.device_model || []).length} device switches.`,
    `Ayrıca kaydedilenler: ${c["User Sign In"] || 0} giriş, ${c["Photo Access Permission Status"] || 0} fotoğraf izni kontrolü, ${c["Location OptIn Updated"] || 0} konum izni değişikliği, ${Math.max(0, (hist.app_language || []).length - 1)} uygulama dili değişikliği${lsw}, ${(hist.device_model || []).length} cihaz değişikliği.`);
}

/* ======================= DEEP DIVE ======================= */
function renderDeep(){
  const root = $("#deep");
  if (!HA.extras || typeof HA.extras.render !== "function"){
    root.innerHTML = `<h2>${L("Deep dive", "Derin analiz")}</h2><p class="sub">${L("This build doesn't include the extra analyses.", "Bu sürümde ek analizler yok.")}</p>`; return;
  }
  root.innerHTML = "";
  try {
    HA.extras.render({ root, H, RAW, D, privacy: priv(), labels: LABELS,
      helpers: { $, esc, fmt, fdate, svg, el, txt, columns, hbars, line, calendar, heatTable, hover, qColor } });
  } catch (e) { console.error(e); root.insertAdjacentHTML("beforeend", `<p class="note">${L("Deep dive failed:", "Derin analiz açılamadı:")} ${esc(e.message)}</p>`); }
  addFs(); hydrate();
}

/* ---------- full-screen cards (for the projector) ---------- */
function addFs(){
  const t = L("Show full screen (Esc to close)", "Tam ekran (kapatmak için Esc)"), a = L("Full screen", "Tam ekran");
  document.querySelectorAll("main .card").forEach(c => { if (!c.querySelector(":scope>.fsb")) c.insertAdjacentHTML("afterbegin", `<button class="fsb">⤢</button>`); const b = c.querySelector(":scope>.fsb"); b.title = t; b.setAttribute("aria-label", a); });
}
let fullCard = null;
function closeFull(){ if (!fullCard) return; fullCard.classList.remove("full"); const b = fullCard.querySelector(":scope>.fsb"); if (b) b.textContent = "⤢"; fullCard = null; $("#fsback").hidden = true; document.body.style.overflow = ""; }
document.addEventListener("click", e => {
  const b = e.target.closest(".fsb"); if (!b) return;
  const c = b.parentElement;
  if (fullCard === c) return closeFull();
  closeFull(); fullCard = c; c.classList.add("full"); b.textContent = "✕"; $("#fsback").hidden = false; document.body.style.overflow = "hidden";
});
$("#fsback").onclick = closeFull;

/* ---------- privacy panel + banner ---------- */
const LOCK = {private: "🔓", presenter: "◐", anonymous: "🔒", custom: "◑"};
function renderPanel(){
  const st = P.state, cur = P.presetName(st), sv = P.saved();
  $("#pbtn").innerHTML = `${LOCK[cur]} <span class="pl">${cur === "custom" ? L("Custom", "Özel ayar") : P.PRESETS[cur].label}</span>`;
  $("#pbtn").classList.toggle("private", cur === "private");
  $("#banner").hidden = !(cur === "anonymous" && document.documentElement.classList.contains("loaded"));
  $("#ppanel").innerHTML = `<h3>${L("What may appear on screen", "Ekranda neler görünebilir")} <button class="x" aria-label="${L("Close", "Kapat")}">✕</button></h3>
    <p class="note" style="margin:0">${L("Counts and charts never change; only text, photos and details are hidden.", "Sayılar ve grafikler hiç değişmez; yalnızca metinler, fotoğraflar ve ayrıntılar gizlenir.")}</p>
    <div class="presets">${Object.entries(P.PRESETS).map(([k, p]) => `<button data-preset="${k}" class="${cur === k ? "on" : ""}" title="${esc(p.hint)}">${p.label}</button>`).join("")}</div>
    ${P.KEYS.map(k => `<label class="tg"><input type="checkbox" data-key="${k}" ${st[k] ? "checked" : ""}><span>${esc(P.LABELS[k][0])}<small>${esc(P.LABELS[k][1])}</small></span></label>`).join("")}
    <div class="foot">${L(`Every visit starts on ${P.PRESETS.anonymous.label}.`, `Her ziyaret “${P.PRESETS.anonymous.label}” ayarıyla başlar.`)}${sv && P.presetName(sv) !== cur && P.KEYS.some(k => !!sv[k] !== !!st[k]) ? ` <button id="prestore">${L("Restore my last settings", "Son ayarlarımı geri yükle")}</button>` : ""}</div>`;
  updateHdr();
}
function panel(on){ const p = $("#ppanel"); p.hidden = on === undefined ? !p.hidden : !on; }
$("#pbtn").onclick = e => { e.stopPropagation(); panel(); };
$("#ppanel").addEventListener("click", e => {
  e.stopPropagation();
  if (e.target.closest(".x")) return panel(false);
  const pr = e.target.closest("[data-preset]"); if (pr) return P.preset(pr.dataset.preset);
  if (e.target.id === "prestore") return P.set(P.saved());
});
$("#ppanel").addEventListener("change", e => { const k = e.target.dataset.key; if (k) P.set({[k]: e.target.checked}); });
document.addEventListener("click", e => {
  if (!$("#ppanel").hidden && !e.target.closest("#ppanel,#pbtn")) panel(false);
  const sk = e.target.closest("[data-showkey]"); if (sk) P.set({[sk.dataset.showkey]: true});
});
document.addEventListener("keydown", e => { if (e.key === "Escape"){ panel(false); closeFull(); tipOff(); } });
$("#bshow").onclick = () => P.preset("private");
$("#bchoose").onclick = e => { e.stopPropagation(); panel(true); };
function updateHdr(){ document.documentElement.style.setProperty("--hdr", $("header.top").offsetHeight + "px"); }
window.addEventListener("resize", updateHdr);

P.onChange(() => { renderPanel(); if (RAW) { H = P.mask(RAW, P.state); renderAll(); } });

/* ---------- render everything for the current H ---------- */
function renderAll(){
  const y = window.scrollY;
  for (const k in done) delete done[k];
  $("#range").textContent = `${fdate(H.signup)} – ${fdate(H.built)}`;
  renderProfiles(); renderChats();
  show(curTab);
  window.scrollTo(0, y);
}
function route(t){
  if (t && t.startsWith("chat-")){ show("chats"); openMatch("match_" + t.slice(5), true); }
  else show(t && $("#v-" + t) ? t : "profiles");
}

/* ---------- landing: load an export ---------- */
function progress(frac, label){
  const p = $("#progress"); p.hidden = false;
  p.querySelector(".bar span").style.width = Math.round(Math.max(0.03, Math.min(1, frac || 0)) * 100) + "%";
  p.querySelector(".progress-label").textContent = label || "";
}
function fail(err){
  console.error(err);
  $("#progress").hidden = true;
  let msg = err && err.message ? err.message : String(err);
  if (/zip|central directory|signature/i.test(msg) && !/Hinge/.test(msg)) msg += L(" Is this the .zip file Hinge emailed you?", " Hinge'in e-postayla gönderdiği .zip dosyası bu mu?");
  $("#error").innerHTML = `<b>${L("Could not read this export.", "Bu export okunamadı.")}</b> ${esc(msg)}`;
  $("#error").hidden = false;
}
const tick = () => new Promise(r => setTimeout(r, 0));
async function build(){
  if (typeof HA.hingeBuild !== "function") throw new Error(L("This copy of the app is missing js/hinge-build.js.", "Uygulamanın bu kopyasında js/hinge-build.js eksik."));
  RAW = await HA.hingeBuild(D, LABELS);
  H = P.mask(RAW, P.state);
}
async function run(getD){
  $("#error").hidden = true;
  progress(0, L("Starting…", "Başlıyor…")); await tick();
  try {
    D = await getD((f, l) => progress(f * 0.9, l));
    progress(0.93, L("Reading your likes, chats and profile…", "Like'ların, sohbetlerin ve profilin okunuyor…")); await tick();
    await build();
    $("#progress").hidden = true;
    document.documentElement.classList.add("loaded");
    renderPanel();
    let t = location.hash.slice(1); try { t = t || localStorage.getItem("hinge-tab"); } catch(e) {}
    curTab = "profiles"; curEra = null; curMatch = null;
    for (const k in done) delete done[k];
    $("#range").textContent = `${fdate(H.signup)} – ${fdate(H.built)}`;
    renderProfiles(); renderChats();
    route(t);
    updateHdr();
  } catch (e) { fail(e); }
}
function loadZip(file){ return run(onProgress => HA.load.fromZip(file, {onProgress})); }
function loadDemo(){
  if (!HA.demo || !HA.demo.files) return fail(new Error(L("Demo data is not available in this build.", "Demo verisi bu sürümde yok.")));
  return run(async onProgress => HA.load.fromFiles(await HA.demo.files(), {onProgress}));
}
async function setLabels(json){
  if (!json || !Array.isArray(json.items)) { alert(L("That file doesn't look like a labels file (no \"items\").", "Bu dosya bir etiket dosyasına benzemiyor (\"items\" yok).")); return; }
  LABELS = json; HA.dlUser(LABELS && LABELS.i18n);
  if (D){ try { await build(); renderAll(); } catch (e) { console.error(e); alert(L("Could not apply labels: ", "Etiketler uygulanamadı: ") + e.message); } }
}
async function takeFiles(files){
  files = [...files];
  const json = files.find(f => /\.json$/i.test(f.name)), zip = files.find(f => /\.zip$/i.test(f.name)) || files.find(f => f !== json);
  if (json){ try { const j = JSON.parse(await json.text()); if (!zip) return setLabels(j); if (Array.isArray(j.items)){ LABELS = j; HA.dlUser(LABELS && LABELS.i18n); } } catch (e) { return fail(new Error(L("Could not read ", "Okunamadı: ") + json.name + ": " + e.message)); } }
  if (!zip) return;
  if (D) return;  // already showing an export; use "Open another export"
  if (zip.name && !/\.zip$/i.test(zip.name) && zip.type && !/zip|octet/.test(zip.type)) return fail(new Error(L(`Please choose the .zip file (got “${zip.name}”).`, `Lütfen .zip dosyasını seç (seçilen: “${zip.name}”).`)));
  loadZip(zip);
}
if (IOS) $("#file").removeAttribute("accept");   // iOS greys out .zip files for some accept lists
$("#pick").onclick = () => $("#file").click();
$("#file").onchange = e => { const f = e.target.files; if (f && f.length) takeFiles(f); e.target.value = ""; };
const demoBtn = $("#demo");
const demoOff = !HA.demo || typeof HA.demo.files !== "function", demoTitle = () => { if (demoOff) demoBtn.title = L("Demo data not available in this build", "Demo verisi bu sürümde yok"); };
if (demoOff){ demoBtn.disabled = true; demoTitle(); }
demoBtn.onclick = loadDemo;
["dragenter", "dragover"].forEach(t => document.addEventListener(t, e => { e.preventDefault(); if (!D) $("#drop").classList.add("over"); }));
document.addEventListener("dragleave", e => { if (e.target === document.documentElement || !e.relatedTarget) $("#drop").classList.remove("over"); });
document.addEventListener("drop", e => {
  e.preventDefault(); $("#drop").classList.remove("over");
  const f = e.dataTransfer && e.dataTransfer.files;
  if (f && f.length) takeFiles(f);
});
$("#loadlabels").onclick = () => $("#labelsfile").click();
$("#labelsfile").onchange = async e => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; try { setLabels(JSON.parse(await f.text())); } catch (err) { alert(L("Could not read labels: ", "Etiketler okunamadı: ") + err.message); } };
$("#another").onclick = () => { location.href = location.pathname + (params.get("preset") ? "?preset=" + encodeURIComponent(params.get("preset")) : ""); };
const renderQR = () => { if (HA.qrSVG) $("#qrbox").innerHTML = `<div class="q">${HA.qrSVG}</div><div><h3>${L("Open it on your phone", "Telefonunda aç")}</h3><p class="note" style="margin:4px 0 0">${L("Scan to open this page, then pick your export zip from Files / Downloads.", "Bu sayfayı açmak için tara, sonra export zip'ini Dosyalar / İndirilenler'den seç.")}<br><b style="color:var(--ink-2)">${esc(HA.siteURL || "")}</b></p></div>`; };
renderQR();
HA.onLang(() => { renderPanel(); renderQR(); demoTitle(); if (RAW){ H = P.mask(RAW, P.state); renderAll(); } });

/* ---------- boot ---------- */
P.preset(P.PRESETS[params.get("preset")] ? params.get("preset") : "anonymous", true);
renderPanel();
HA.app = { get D(){ return D; }, get H(){ return H; }, get RAW(){ return RAW; }, show, rerender: () => H && renderAll(), loadZip, loadDemo, setLabels, openMatch };
(async () => {
  const lu = isHttp && params.get("labels");
  if (lu){ try { const r = await fetch(lu); if (r.ok){ const j = await r.json(); if (Array.isArray(j.items)){ LABELS = j; HA.dlUser(LABELS && LABELS.i18n); } } } catch (e) { console.warn("labels:", e.message); } }
  if (isHttp && params.get("src")){
    const src = params.get("src");
    run(async onProgress => {
      onProgress(0.01, L("Fetching ", "Getiriliyor: ") + src);
      const r = await fetch(src);
      if (!r.ok) throw new Error(L(`Could not fetch ${src} (${r.status})`, `${src} getirilemedi (${r.status})`));
      return HA.load.fromZip(await r.blob(), {onProgress});
    });
  } else if (params.get("demo") === "1") loadDemo();
})();
})();

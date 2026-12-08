// HA.privacy — what may be shown on screen. Toggles are booleans, true = SHOW.
// Every page load starts in the "anonymous" preset (safe on a projector) unless the URL says ?preset=...
// The last used state is remembered in localStorage 'ha.privacy' and can be restored explicitly (HA.privacy.restore()).
//   HA.privacy.state, allowed(key), text(key, str), html(key, str), alias(chatN), onChange(fn) -> unsubscribe,
//   set(key, bool), preset(name), presetName() -> 'private'|'presenter'|'anonymous'|'custom', safeWords(list, opts)
//   KEYS, LABELS, PRESETS, mask(str), restore(), saved()
(function () {
  const HA = window.HA = window.HA || {};

  const KEYS = ['identity', 'photos', 'prompts', 'likeText', 'messages', 'matches', 'places', 'money'];
  const LABELS = {
    identity: { label: 'Identity', hint: 'Name, age, height, hometown, job, school, device, signup date' },
    photos: { label: 'Photos', hint: 'Your profile photos and videos' },
    prompts: { label: 'Prompt answers', hint: 'What you wrote under your profile prompts' },
    likeText: { label: 'Like comments', hint: 'Text you sent with likes and roses' },
    messages: { label: 'Chat messages', hint: 'Text of your chat messages' },
    matches: { label: 'Per-match detail', hint: 'Individual chat timelines and dates (off = aggregates only)' },
    places: { label: 'Places', hint: 'Cities, locations, IP addresses, distance setting' },
    money: { label: 'Money', hint: 'Purchases and prices' },
  };
  const all = (v) => Object.fromEntries(KEYS.map((k) => [k, v]));
  const PRESETS = {
    private: { label: 'Private', hint: 'Everything visible — for your own screen', state: all(true) },
    presenter: { label: 'Presenter', hint: 'Profile and like comments; no chats, matches, places or money',
      state: { identity: true, photos: true, prompts: true, likeText: true, messages: false, matches: false, places: false, money: false } },
    anonymous: { label: 'Anonymous', hint: 'Aggregates only — safe for a projector', state: all(false) },
  };
  const STORE = 'ha.privacy';

  const state = Object.assign({}, PRESETS.anonymous.state);
  const listeners = [];

  function readStore() {
    try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); return s && typeof s === 'object' ? s : null; } catch (e) { return null; }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode */ }
  }
  function emit() {
    save();
    for (const fn of listeners.slice()) { try { fn(state); } catch (e) { console.error(e); } }
  }

  function allowed(key) { return !!state[key]; }
  function set(key, v) {
    if (!KEYS.includes(key)) throw new Error('Unknown privacy key: ' + key);
    v = !!v;
    if (state[key] === v) return;
    state[key] = v;
    emit();
  }
  function setMany(obj, silent) {
    let changed = false;
    for (const k of KEYS) if (k in obj && state[k] !== !!obj[k]) { state[k] = !!obj[k]; changed = true; }
    if (changed && !silent) emit();
    return changed;
  }
  function preset(name) {
    const p = PRESETS[String(name || '').toLowerCase()];
    if (!p) throw new Error('Unknown preset: ' + name);
    setMany(p.state);
  }
  function presetName() {
    for (const n in PRESETS) if (KEYS.every((k) => state[k] === PRESETS[n].state[k])) return n;
    return 'custom';
  }
  function saved() { return readStore(); }
  function restore() { const s = readStore(); if (s) setMany(s); }
  function onChange(fn) {
    listeners.push(fn);
    return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
  }

  const BLOCK = '▇';
  function mask(str) {
    return String(str == null ? '' : str).replace(/\S+/g, (w) => BLOCK.repeat(Math.min([...w].length, 8)));
  }
  function text(key, str) {
    if (str == null) return '';
    return allowed(key) ? String(str) : mask(str);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function html(key, str) {
    if (str == null || str === '') return '';
    if (allowed(key)) return esc(str);
    return '<span class="masked" title="Hidden by privacy settings">' + mask(str) + '</span>';
  }
  function alias(chatN) { return 'Match ' + chatN; }

  // ---- safeWords ----
  // safeWords(docs: [String], {minDocs:3, stop?:Set|Array, minLen:2}) -> [{word, count, docs}] sorted by count desc
  // safeWords(words: [String|{word|w|text, ...}], {docs:[String], minDocs:3}) -> the same items, filtered
  // Words are lower-cased tokens of letters. A word is kept only if it occurs in >= minDocs different documents and
  // never appears Capitalised mid-sentence (likely a name). Numbers, @handles and URLs are dropped.
  const lower = (w) => w.replace(/İ/g, 'i').replace(/I/g, 'i').toLowerCase();
  const TOKEN = /[\p{L}\p{M}][\p{L}\p{M}'’]*/gu;
  function cleanDoc(s) {
    return String(s || '').replace(/https?:\/\/\S+|www\.\S+|\S+\.(com|net|org|io|me)\S*/gi, ' ').replace(/[@#][\w.]+/g, ' ');
  }
  function scanDocs(docs) {
    const df = new Map(), cnt = new Map(), named = new Set();
    for (const raw of docs) {
      const doc = cleanDoc(raw);
      const seen = new Set();
      let m;
      TOKEN.lastIndex = 0;
      while ((m = TOKEN.exec(doc))) {
        const tok = m[0].replace(/['’]+$/, '');
        const w = lower(tok);
        cnt.set(w, (cnt.get(w) || 0) + 1);
        if (!seen.has(w)) { seen.add(w); df.set(w, (df.get(w) || 0) + 1); }
        const first = tok[0];
        if (first !== first.toLowerCase() && !/^(I|I'm|I’m|I'll|I've|I'd|OK|Ok)$/.test(tok)) {
          // mid-sentence = there is a previous non-space char and it is not sentence-ending punctuation
          const before = doc.slice(0, m.index).replace(/\s+$/, '');
          if (before && !/[.!?…:;"“(\n-]$/.test(before)) named.add(w);
        }
      }
    }
    return { df, cnt, named };
  }
  function safeWords(list, opts) {
    opts = opts || {};
    const minDocs = opts.minDocs == null ? 3 : opts.minDocs;
    const minLen = opts.minLen == null ? 2 : opts.minLen;
    const stop = opts.stop ? new Set(opts.stop) : null;
    list = list || [];
    const wordOf = (it) => (typeof it === 'string' ? it : it && (it.word || it.w || it.text || it.label || ''));
    const ok = (w, df, named) => w && [...w].length >= minLen && !/\d/.test(w) && !named.has(w) && (df.get(w) || 0) >= minDocs && !(stop && stop.has(w));
    if (!opts.docs) {
      const allStrings = list.every((x) => typeof x === 'string');
      if (allStrings) { // list = documents
        const { df, cnt, named } = scanDocs(list);
        const out = [];
        for (const [w, c] of cnt) if (ok(w, df, named)) out.push({ word: w, count: c, docs: df.get(w) });
        return out.sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : 1));
      }
      // items without documents: rely on item.docs (document frequency) if present
      return list.filter((it) => {
        const w = lower(String(wordOf(it)));
        const d = typeof it === 'object' ? (it.docs ?? it.df ?? it.nDocs) : null;
        return w && !/\d/.test(w) && !/^[@#]|\/\/|www\./.test(w) && d != null && d >= minDocs;
      });
    }
    const { df, named } = scanDocs(opts.docs);
    return list.filter((it) => {
      const raw = String(wordOf(it));
      // phrases (n-grams) must have every word safe
      const parts = raw.split(/\s+/).filter(Boolean).map(lower);
      return parts.length && parts.every((w) => ok(w, df, named));
    });
  }

  // initial state: URL preset (dev), else anonymous
  try {
    const q = typeof location !== 'undefined' && location.search ? new URLSearchParams(location.search) : null;
    const p = q && q.get('preset');
    if (p && PRESETS[p.toLowerCase()]) setMany(PRESETS[p.toLowerCase()].state, true);
  } catch (e) { /* ignore */ }

  HA.privacy = { state, KEYS, LABELS, PRESETS, allowed, set, setMany, preset, presetName, text, html, mask, esc, alias,
    onChange, safeWords, saved, restore };
})();

// Privacy for the v3 UI: state, presets and the data transform H = HA.v3privacy.mask(RAW, state).
// Text is replaced with block characters that keep length and word boundaries, photos/audio are dropped
// (the UI shows neutral placeholders), places become "Place A", "Place B", ... (stable per session).
// Numbers never change: masking only touches strings and media paths.
(function () {
  const HA = window.HA = window.HA || {};
  const KEYS = ['identity', 'photos', 'prompts', 'likeText', 'messages', 'matches', 'places', 'money'];
  // [English, Turkish] pairs; LABELS[k] and PRESETS[k].label / .hint read the current language on every access
  const L = (pair) => HA.L(pair[0], pair[1]);
  const LABEL_TEXT = {
    identity: [['Personal info', 'Kişisel bilgiler'], ['name, age, height, job, school, hometown, gender, device', 'ad, yaş, boy, iş, okul, memleket, cinsiyet, cihaz']],
    photos: [['Photos', 'Fotoğraflar'], ['your profile photos and videos', 'profil fotoğrafların ve videoların']],
    prompts: [['Prompt answers', 'Prompt cevapları'], ['the questions always stay', 'sorular hep görünür']],
    likeText: [['Like comments', 'Like yorumları'], ['what you wrote with likes and roses', "like'larla ve güllerle yazdıkların"]],
    messages: [['Messages', 'Mesajlar'], ['chat text, previews and voice notes', 'sohbet metni, önizlemeler ve sesli mesajlar']],
    matches: [['Per-match detail', 'Eşleşme detayı'], ['chat list, single chats, match numbers', 'sohbet listesi, tek tek sohbetler, eşleşme numaraları']],
    places: [['Places', 'Yerler'], ['cities, locations, countries, distance, travel', 'şehirler, konumlar, ülkeler, mesafe, seyahat']],
    money: [['Money', 'Para'], ['what you paid (Deep dive)', 'ne ödediğin (Derin analiz)']],
  };
  const LABELS = {};
  KEYS.forEach((k) => Object.defineProperty(LABELS, k, { enumerable: true, get: () => LABEL_TEXT[k].map(L) }));
  const all = (v) => Object.fromEntries(KEYS.map((k) => [k, v]));
  const preset = (label, hint, state) => ({ get label() { return L(label); }, get hint() { return L(hint); }, state });
  const PRESETS = {
    private: preset(['Private', 'Sadece ben'], ['everything shown', 'her şey görünür'], all(true)),
    presenter: preset(['Presenter', 'Sunum'], ['profile + likes, no chats or places', "profil + like'lar; sohbet ve yer yok"],
      { identity: true, photos: true, prompts: true, likeText: true, messages: false, matches: false, places: false, money: false }),
    anonymous: preset(['Anonymous', 'Anonim'], ['only numbers', 'yalnızca sayılar'], all(false)),
  };

  const blk = (s) => (s == null ? s : String(s).replace(/\S/g, '█'));
  const places = new Map();
  const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function place(v) {
    if (v == null || v === '' || v === '?') return v;
    const key = String(v);
    if (!places.has(key)) {
      const i = places.size;
      places.set(key, i < 26 ? ABC[i] : ABC[Math.floor(i / 26) - 1] + ABC[i % 26]);   // the letter only; the word follows the language
    }
    return HA.L('Place ', 'Yer ') + places.get(key);
  }
  const countries = new Map();
  function country(v) {
    if (v == null || v === '') return v;
    if (!countries.has(v)) countries.set(v, 'C' + (countries.size + 1));
    return countries.get(v);
  }

  const clone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

  // which history fields fall under which toggle
  const HIST = {
    identity: ['schools', 'workplaces', 'job_title', 'hometown', 'dating_intention', 'education_attained', 'device_model',
      'gender_preference', 'first_name', 'gender_identity', 'religions', 'politics', 'device_platform'],
    places: ['hinge_location', 'location_area_1_long', 'location_country_short', 'max_distance', 'device_region', 'timezone_id',
      'max_distance_dealbreaker'],
  };
  const IDF = ['gender', 'orientation', 'hometown', 'job', 'work', 'school', 'education', 'smoking', 'drinking', 'intention', 'religion', 'politics'];

  function mask(RAW, st) {
    if (!RAW) return RAW;
    const H = clone(RAW);
    H.privacy = Object.assign({}, st);
    const evPlace = (x) => { if (x && 'city' in x) x.city = place(x.city); };
    if (!st.identity) {
      H.name = blk(H.name);
      for (const e of H.eras || []) {
        const i = e.info || {};
        i.name = blk(i.name);
        i.age = blk(i.age);
        i.height = i.height ? '__hidden__' : i.height;
        for (const k of IDF) if (i[k] && typeof i[k] === 'object' && i[k].v != null) i[k].v = blk(i[k].v);
        if (i.pref) i.pref.gender = blk(i.pref.gender);
      }
    }
    if (!st.photos) {
      for (const e of H.eras || []) for (const p of e.photos || []) { p.img = null; p.video = null; }
    }
    if (!st.prompts) {
      for (const e of H.eras || []) {
        for (const q of e.prompts || []) { q.answer = blk(q.answer); if (q.audio) q.audio = '__hidden__'; }
        for (const p of e.photos || []) p.caption = blk(p.caption);
      }
    }
    if (!st.likeText) {
      for (const l of H.likes || []) l.c = blk(l.c);
      for (const l of H.roses || []) l.c = blk(l.c);
      for (const c of H.comments || []) c.c = blk(c.c);
      for (const r of H.repeats || []) r.name = blk(r.name);
      for (const m of H.matches || []) if (m.opener && m.opener.c) m.opener.c = blk(m.opener.c);
    }
    if (!st.messages) {
      for (const m of H.matches || []) {
        for (const x of m.msgs || []) { x.x = blk(x.x); if (x.a) x.a = '__hidden__'; }
        if (m.opener && m.opener.why) m.opener.why = blk(m.opener.why);
      }
    }
    if (!st.places) {
      for (const k of ['likes', 'skips', 'roses', 'blocks', 'comments']) (H[k] || []).forEach(evPlace);
      for (const m of H.matches || []) (m.msgs || []).forEach(evPlace);
      for (const e of H.eras || []) {
        const i = e.info || {};
        i.location = place(i.location); i.city = place(i.city); i.country = country(i.country);
        if (i.pref) i.pref.distance = blk(i.pref.distance);
        for (const p of e.photos || []) p.location = place(p.location);
      }
    }
    const hist = H.history || {};
    for (const key of ['identity', 'places']) {
      if (st[key]) continue;
      for (const f of HIST[key]) {
        if (!Array.isArray(hist[f])) continue;
        hist[f] = hist[f].map((x) => Object.assign({}, x, { v: f === 'location_country_short' ? country(x.v)
          : (key === 'places' && f !== 'max_distance' && f !== 'max_distance_dealbreaker' ? place(x.v) : blk(x.v)) }));
      }
    }
    return H;
  }

  let state = all(false);
  const listeners = [];
  function presetName(s = state) {
    for (const n in PRESETS) if (KEYS.every((k) => !!PRESETS[n].state[k] === !!s[k])) return n;
    return 'custom';
  }
  function save() { try { localStorage.setItem('ha.privacy', JSON.stringify(state)); } catch (e) { /* ignore */ } }
  function saved() { try { return JSON.parse(localStorage.getItem('ha.privacy') || 'null'); } catch (e) { return null; } }
  function set(obj, quiet) {
    state = Object.assign({}, state, obj);
    if (!quiet) save();
    listeners.forEach((f) => f(state));
  }

  HA.v3privacy = {
    KEYS, LABELS, PRESETS, mask, blk, place,
    get state() { return Object.assign({}, state); },
    presetName, set, saved,
    preset(n, quiet) { if (PRESETS[n]) set(Object.assign({}, PRESETS[n].state), quiet); },
    onChange(f) { listeners.push(f); },
  };
})();

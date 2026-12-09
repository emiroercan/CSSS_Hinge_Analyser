// HA.hingeBuild(D, labels?, opts?) -> H
// JavaScript port of the first version's builder (~/Documents/hinge-export/tools/build.py + tools/like_classes.py).
// H has the shape of the first version's `window.HINGE` (data.js), so its rendering code runs on it unchanged:
//
// H = { built:'YYYY-MM-DDTHH:MM' (local time of the newest event in the export), signup:iso|null, registration:row|null,
//       name, eras:[{start, end, local, current, newMedia, newPrompts, photos:[{id, img, prompt, caption, location, t, video?}],
//                    prompts:[{prompt, answer, t, audio?}], info:{name, age, height, location, city, country,
//                    gender|orientation|hometown|job|work|school|education|smoking|drinking|intention|religion|politics:{v, shown},
//                    pref:{gender, age:[min,max], distance}}}],
//       likes|roses:[stamp & {c}], skips|blocks:[stamp],        stamp = {t:utc iso, lt:'YYYY-MM-DD HH:MM', h, wd (Mon=0), d, city}
//       matches:[{id, n, msgs:[stamp & {x, a?}], opener:null|{c, gap (min), t, conf?, why?, rose?, idx?}, lang}],
//       comments:[stamp & {c, kind:'like'|'rose', s, g, k, chat:n|null, conf?:'kesin'|'olası', lang, tags:[..], rep?:n}],
//       repeats:[{name, idx:[comment index]}], consent:{type:n}, requestDays:{'YYYY-MM-DD':n},
//       history:{field:[{t, v}]},
//       labelSource:'hand'|'auto', periods:[[label, endDateExclusive 'YYYY-MM-DD' | '9999'], ...] }
//
// Differences from data.js: media paths are export-root-relative ('user_media/<id>.jpg', 'chat_voice_note/<f>.aac', ...);
// `built` is the newest event, not the build time; `labelSource` and `periods` are new.
// Local times follow the timezone_id history of user.csv exactly like build.py (value at that instant, else the first
// recorded timezone; build.py's fixed fallback was Europe/Istanbul, which is Emir's first timezone).
//
// labels (optional): the hand-labels JSON (labels/*.json, see tools/export_labels.py). Items are matched to comments by
// UTC epoch ms. Matched comments take the hand values (Turkish UI values from item.ui when present); unmatched comments
// and the no-labels case are filled from HA.nlp: rule-based style, lexicon topic, photo/prompt target, language,
// near-duplicate clusters (-> repeats), time-heuristic chat links (like ≤ 10 min before a chat's first message, "olası").
// opts.N: a precomputed HA.nlp.compute(D) result to reuse.
// Pure and deterministic; never throws on thin data (missing tables give empty arrays/objects).
(function () {
  const HA = window.HA = window.HA || {};

  const TR_MON = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  const EN_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const LIKEBACK_WHY = 'yorumsuz like attıktan dakikalar sonra yazmaya başladın';
  const AUTO_WHY = "ilk mesaj bu like'tan 10 dakikadan kısa süre sonra geldi (otomatik zaman eşleşmesi)";
  const HISTORY_FIELDS = ['hinge_location', 'location_area_1_long', 'location_country_short', 'timezone_id', 'max_distance',
    'women_age_pref_min', 'women_age_pref_max', 'gender_preference', 'app_language', 'device_region',
    'schools', 'workplaces', 'job_title', 'hometown', 'dating_intention', 'device_model', 'app_version',
    'max_distance_dealbreaker', 'age_dealbreaker', 'education_attained'];
  const CONF_TR = { sure: 'kesin', likely: 'olası', kesin: 'kesin', 'olası': 'olası', muhtemel: 'olası' };
  // HA.nlp language -> the first version's language names (tools/like_classes.py)
  const LANG_TR = { Turkish: 'Turkish', 'ASCII Turkish': 'Turkish', English: 'English', Mixed: 'TR + EN mixed',
    'Greek-script Turkish': 'Turkish in Greek letters', 'No words': 'Emoji, sound or song title', Unclear: 'Unclear' };
  const OTHER_LANG = { el: 'Greek', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', nl: 'Dutch' };
  const CHAT_LANG = { TR: 'Turkish', EN: 'English', MIX: 'TR + EN mixed' };
  // automatic tags: one honest equivalent of a first-version tag, the rest plain surface features
  const TAG = { local: 'İstanbul / yerel gönderme', laugh: 'Kahkaha (haha, 😂)', emoji: 'Emoji', q: 'Soru işareti (?)',
    excl: 'Ünlem (!)', ascii: 'Türkçe karaktersiz yazım' };
  const ISTANBUL = ('istanbul ist kadikoy besiktas taksim sishane galata karakoy uskudar levent sariyer cihangir nisantasi ' +
    'atasehir bagcilar kagithane celiktepe beyoglu fatih eminonu bogaz bosphorus marmaray metrobus vapur kuzguncuk balat ' +
    'beykoz kilyos mecidiyekoy maslak sisli bakirkoy yenikapi aksaray avcilar moda bebek').split(' ');

  // Display texts baked into H are stable keys; the display side translates them with HA.dl(...)
  if (HA.dlAdd) {
    HA.dlAdd(LIKEBACK_WHY, 'started writing minutes after a comment-less like', LIKEBACK_WHY);
    HA.dlAdd(AUTO_WHY, 'the first message came less than 10 minutes after this like (automatic time match)', AUTO_WHY);
    HA.dlAdd('Voice prompt', 'Voice prompt', 'Sesli prompt');
  }

  const arr = (x) => (Array.isArray(x) ? x : []);
  const pad = (n) => (n < 10 ? '0' : '') + n;
  const iso = (ms) => new Date(ms).toISOString();

  // Python round(x, 1) for x >= 0: correctly rounded from the binary value, exact ties to even
  function pyRound1(x) {
    if (!isFinite(x)) return x;
    const q = x * 4;
    if (Number.isInteger(q) && Math.abs(q % 2) === 1) { // x = odd/4: an exact .x5 tie
      const lo = Math.floor(x * 10);
      return (lo % 2 === 0 ? lo : lo + 1) / 10;
    }
    return Number(x.toFixed(1));
  }

  // build.py's jlist: '["A","B"]' -> 'A,B' (brackets and quotes dropped, nothing else)
  function jlist(v) {
    if (!v) return null;
    v = String(v).trim();
    if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1);
    return v.replace(/"/g, '').trim() || null;
  }

  function monthLabel(a, b, MON) { // 'YYYY-MM-DD' x2 -> "May–Haz'25", "Ara'24–Oca'25", "May'25"
    MON = MON || TR_MON;
    const ya = a.slice(2, 4), yb = b.slice(2, 4), ma = MON[+a.slice(5, 7) - 1], mb = MON[+b.slice(5, 7) - 1];
    if (a.slice(0, 7) === b.slice(0, 7)) return ma + "'" + ya;
    if (ya === yb) return ma + '–' + mb + "'" + yb;
    return ma + "'" + ya + '–' + mb + "'" + yb;
  }

  // Activity clusters split at gaps > 45 days, at most 6 (the largest gaps win). When that leaves fewer than 3 periods,
  // a cluster covering ≥ 4 calendar months is halved at the month boundary that best balances its comment count.
  function autoPeriods(dates) {
    const all = dates.filter(Boolean).slice().sort();
    if (!all.length) return [];
    const dn = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000;
    let gaps = [];
    for (let i = 1; i < all.length; i++) { const g = dn(all[i]) - dn(all[i - 1]); if (g > 45) gaps.push({ i, g }); }
    if (gaps.length > 5) gaps = gaps.slice().sort((a, b) => b.g - a.g || a.i - b.i).slice(0, 5);
    const cuts = gaps.map((x) => x.i).sort((a, b) => a - b);
    let cl = []; // [start, end) index ranges into `all`
    let s = 0;
    for (const c of cuts.concat([all.length])) { cl.push([s, c]); s = c; }
    const months = (r) => new Set(all.slice(r[0], r[1]).map((d) => d.slice(0, 7))).size;
    while (cl.length < 3) {
      let best = -1;
      cl.forEach((r, k) => { if (months(r) >= 4 && (best < 0 || months(r) > months(cl[best]))) best = k; });
      if (best < 0) break;
      const [a, b] = cl[best];
      let cut = -1, score = Infinity;
      for (let i = a + 1; i < b; i++) {
        if (all[i].slice(0, 7) === all[i - 1].slice(0, 7)) continue;
        const sc = Math.abs((i - a) - (b - i));
        if (sc < score) { score = sc; cut = i; }
      }
      if (cut < 0) break;
      cl = cl.slice(0, best).concat([[a, cut], [cut, b]], cl.slice(best + 1));
    }
    return cl.map(([a, b]) => [monthLabel(all[a], all[b - 1]), b < all.length ? all[b] : '9999', monthLabel(all[a], all[b - 1], EN_MON)]);
  }

  function hingeBuild(D, labels, opts) {
    D = D || {};
    opts = opts || {};
    const fieldHistory = typeof D.fieldHistory === 'function' ? D.fieldHistory : () => [];
    const valueAt = typeof D.valueAt === 'function' ? D.valueAt : () => null;
    const latest = (f) => valueAt(f, null);

    // ---------- local time exactly like build.py: timezone_id value at that instant ----------
    const tzHist = fieldHistory('timezone_id');
    const tzFallback = (tzHist[0] && tzHist[0].value) || D.tz || (HA.time && HA.time.browserTz) || 'UTC';
    const tzFor = (ms) => valueAt('timezone_id', ms) || tzFallback;
    function loc(ms) {
      const l = HA.time.local(ms, tzFor(ms));
      const d = l.y + '-' + pad(l.mo) + '-' + pad(l.d);
      return { d, lt: d + ' ' + pad(l.h) + ':' + pad(l.min), h: l.h, wd: l.wd };
    }
    function stamp(ms) {
      const l = loc(ms);
      return { t: iso(ms), lt: l.lt, h: l.h, wd: l.wd, d: l.d, city: valueAt('location_area_1_long', ms) };
    }

    // ---------- profile eras ----------
    const media = arr(D.media).filter((m) => isFinite(m.ms));
    const prompts = arr(D.prompts).filter((p) => isFinite(p.ms));
    const evMs = media.map((m) => m.ms).concat(prompts.map((p) => p.ms)).sort((a, b) => a - b);
    const sessions = [];
    let cur = [];
    for (const t of evMs) {
      if (cur.length && t - cur[cur.length - 1] > 12 * 3600 * 1000) { sessions.push(cur); cur = []; }
      cur.push(t);
    }
    if (cur.length) sessions.push(cur);

    const junk = (p) => { if (p.audio) return false; const a = String(p.answer || '').trim(); return a.length < 6 && a.indexOf(' ') < 0; };
    const mediaItem = (m) => {
      const item = { id: m.id, img: m.path || 'user_media/' + m.id + '.jpg', prompt: m.prompt || '', caption: m.caption || '',
        location: m.location || '', t: iso(m.ms) };
      if (m.videoPath) item.video = m.videoPath;
      return item;
    };
    const promptItem = (p) => {
      const item = { prompt: p.prompt || 'Voice prompt', answer: p.answer || '', t: iso(p.ms) };
      // the loader keeps only paths of .aac files present in the export; a placeholder keeps the old UI's audio branch
      if (p.audio) item.audio = p.audioPath || 'profile_prompt_answers/missing.aac';
      return item;
    };
    function birthdayAge(ms) {
      const b = valueAt('birthday', ms);
      const m = String(b || '').match(/^(\d{4})-(\d\d)-(\d\d)/);
      if (!m) return null;
      const d = new Date(ms);
      const mo = d.getUTCMonth() + 1, day = d.getUTCDate();
      return d.getUTCFullYear() - +m[1] - ((mo < +m[2] || (mo === +m[2] && day < +m[3])) ? 1 : 0);
    }
    function infoAt(ms) {
      const v = (f) => valueAt(f, ms);
      const shown = (f) => v(f + '_displayed_on_profile') === 'true';
      const pair = (val, f) => ({ v: val, shown: shown(f) });
      return {
        name: v('first_name'), age: birthdayAge(ms), height: v('height'), location: v('hinge_location'),
        city: v('location_area_1_long'), country: v('location_country_short'),
        gender: pair(v('gender_identity'), 'gender_identity'),
        orientation: pair(jlist(v('sexual_orientations')), 'sexual_orientations'),
        hometown: pair(v('hometown'), 'hometown'),
        job: pair(v('job_title'), 'job_title'),
        work: pair(jlist(v('workplaces')), 'workplaces'),
        school: pair(jlist(v('schools')), 'schools'),
        education: pair(v('education_attained'), 'education_attained'),
        smoking: pair(v('smoking'), 'smoking'),
        drinking: pair(v('drinking'), 'drinking'),
        intention: pair(v('dating_intention'), 'dating_intention'),
        religion: pair(jlist(v('religions')), 'religion'),
        politics: pair(v('politics'), 'politics'),
        pref: { gender: v('gender_preference'), age: [v('women_age_pref_min'), v('women_age_pref_max')], distance: v('max_distance') },
      };
    }
    const eras = sessions.map((s, i) => {
      const start = s[0], end = s[s.length - 1], last = i === sessions.length - 1;
      let photos, plist = [];
      const latestById = new Map();
      if (last) {
        for (const m of media) if (m.active) latestById.set(m.id, m);
        photos = [...latestById.values()].sort((a, b) => a.ms - b.ms);
        const seen = new Set();
        const ps = prompts.filter((p) => p.active);
        for (let j = ps.length - 1; j >= 0; j--) { const p = ps[j]; if (!seen.has(p.prompt)) { seen.add(p.prompt); plist.push(p); } }
        plist.reverse();
      } else {
        for (const m of media) if (m.ms <= end) latestById.set(m.id, m);
        photos = [...latestById.values()].sort((a, b) => a.ms - b.ms).slice(-6);
        const seen = new Set();
        const ps = prompts.filter((p) => p.ms <= end);
        for (let j = ps.length - 1; j >= 0; j--) {
          const p = ps[j];
          if (junk(p)) continue;
          const key = p.prompt || 'voice';
          if (!seen.has(key)) { seen.add(key); plist.push(p); }
          if (plist.length === 3) break;
        }
        plist.reverse();
      }
      return {
        start: iso(start), end: iso(end), local: loc(end).d, current: last,
        newMedia: media.filter((m) => m.ms >= start && m.ms <= end).length,
        newPrompts: prompts.filter((p) => p.ms >= start && p.ms <= end).length,
        photos: photos.map(mediaItem), prompts: plist.map(promptItem), info: infoAt(end),
      };
    });

    // ---------- swipes ----------
    const likes = arr(D.likes).map((l) => Object.assign(stamp(l.ms), { c: l.comment || '' }));
    const skips = arr(D.skips).map((s) => stamp(s.ms));
    const roses = arr(D.roses).map((r) => Object.assign(stamp(r.ms), { c: r.comment || '' }));
    const blocks = arr(D.blocks).map((b) => stamp(b.ms));

    // ---------- chats ----------
    const likeMs = arr(D.likes).map((l) => l.ms);
    const matches = arr(D.chats).filter((ch) => ch && arr(ch.msgs).length).map((ch) => {
      const msgs = ch.msgs.map((m) => m.voice
        ? Object.assign(stamp(m.ms), { x: '', a: m.voiceFile || 'chat_voice_note/missing.aac' })
        : Object.assign(stamp(m.ms), { x: m.text || '' }));
      const first = ch.msgs[0].ms;
      // build.py: a like seconds/minutes before the first message is most likely the "like back" that made the match
      let opener = null, i = -1;
      for (let j = likeMs.length - 1; j >= 0; j--) if (likeMs[j] <= first) { i = j; break; }
      if (i >= 0) {
        const gap = (first - likeMs[i]) / 1000 / 60;
        if (gap <= 10) opener = { c: likes[i].c, gap: pyRound1(gap), t: likes[i].t };
      }
      const n = isFinite(ch.n) ? ch.n : parseInt(String(ch.id).split('_')[1], 10);
      return { id: ch.id, n, msgs, opener, _first: first };
    });

    // ---------- comments ----------
    const dComments = arr(D.comments);
    const comments = dComments.map((c) => Object.assign(stamp(c.ms), { c: c.comment || '', kind: c.kind || 'like' }));
    const idxByMs = new Map();
    dComments.forEach((c, i) => { if (!idxByMs.has(c.ms)) idxByMs.set(c.ms, i); });

    // hand labels: match items by ms (in order when several share one ms)
    const hand = new Array(comments.length).fill(null);
    let nHand = 0;
    if (labels && Array.isArray(labels.items)) {
      const q = new Map();
      for (const it of labels.items) { if (!it || it.ms == null) continue; if (!q.has(it.ms)) q.set(it.ms, []); q.get(it.ms).push(it); }
      dComments.forEach((c, i) => { const l = q.get(c.ms); if (l && l.length) { hand[i] = l.shift(); nHand++; } });
    }
    const useHand = nHand > 0;

    // automatic labels (only computed when some comment or chat needs them)
    let N = opts.N || null, nTried = false;
    const nlp = () => {
      if (!N && !nTried) { nTried = true; try { N = HA.nlp && HA.nlp.compute ? HA.nlp.compute(D) : null; } catch (e) { N = null; } }
      return N;
    };
    function autoLang(nc) {
      if (!nc) return 'Unclear';
      if (nc.lang === 'Other language') {
        let code = null;
        try { code = HA.nlp.detectLang(nc.text, HA.nlp.tokens(nc.text)).otherLang; } catch (e) { /* ignore */ }
        return OTHER_LANG[code] || 'Other language';
      }
      return LANG_TR[nc.lang] || nc.lang || 'Unclear';
    }
    function autoTags(nc) {
      const t = [];
      if (!nc) return t;
      if (arr(nc.topicHits).some((h) => ISTANBUL.some((s) => h === s || (s.length >= 4 && h.startsWith(s))))) t.push(TAG.local);
      if (arr(nc.laugh).length) t.push(TAG.laugh);
      if (arr(nc.emoji).length) t.push(TAG.emoji);
      if (nc.q) t.push(TAG.q);
      if (nc.excl) t.push(TAG.excl);
      if (nc.lang === 'ASCII Turkish') t.push(TAG.ascii);
      return t;
    }
    let autoByIdx = null;
    const autoOf = (i) => {
      if (!autoByIdx) { autoByIdx = new Map(); const NN = nlp(); for (const c of arr(NN && NN.comments)) autoByIdx.set(c.idx, c); }
      return autoByIdx.get(i) || null;
    };

    comments.forEach((c, i) => {
      const it = hand[i];
      if (it) {
        const ui = it.ui || {};
        c.s = it.style; c.g = it.target; c.k = it.topic;
        c._lang = ui.lang || it.lang || 'Turkish';
        c._tags = Array.isArray(ui.tags) ? ui.tags.slice() : arr(it.tags).slice();
        if (it.chat != null) { c._chat = +it.chat; c._conf = ui.conf || CONF_TR[it.chatConf] || 'olası'; c._why = ui.why || ''; }
      } else {
        const nc = autoOf(i);
        c.s = (nc && nc.style) || 'J'; c.g = (nc && nc.target) || 'U'; c.k = (nc && nc.topic) || 'li';
        c._lang = autoLang(nc); c._tags = autoTags(nc);
      }
    });

    // chat links: hand (match number -> comment) or the ≤ 10-min time heuristic
    const linkByChat = new Map();
    if (useHand) {
      comments.forEach((c, i) => { if (c._chat != null && !linkByChat.has(c._chat)) linkByChat.set(c._chat, { i, conf: c._conf, why: c._why }); });
    }
    const chatLang = (labels && labels.chatLang) || {};
    const likeback = new Set(arr(labels && labels.chatsStartedAfterCommentlessLike).map(Number));
    const sent = arr(D.sent);
    const autoChatLang = (n) => {
      const NN = nlp();
      const row = NN && NN.texting && arr(NN.texting.lang && NN.texting.lang.chats).find((x) => x.chat === n);
      return (row && CHAT_LANG[row.dominant]) || 'Unclear';
    };
    const linked = new Set();
    for (const m of matches) {
      m.lang = useHand && chatLang[String(m.n)] != null ? chatLang[String(m.n)] : autoChatLang(m.n);
      if (useHand) {
        const L = linkByChat.get(m.n);
        if (L) {
          const c = comments[L.i];
          m.opener = { c: c.c, gap: pyRound1((m._first - dComments[L.i].ms) / 1000 / 60), t: c.t, conf: L.conf, why: L.why,
            rose: c.kind === 'rose', idx: L.i };
          continue;
        }
        if (likeback.has(m.n)) { m.opener = Object.assign({}, m.opener || {}, { c: '', conf: 'kesin', why: LIKEBACK_WHY }); continue; }
        if (labels && labels.chatLang && chatLang[String(m.n)] != null) { m.opener = null; continue; } // a hand-read chat
      }
      // automatic: the latest like or rose ≤ 10 min before the first message
      m.opener = null;
      let best = null;
      for (let j = sent.length - 1; j >= 0; j--) { const s = sent[j]; if (s.ms > m._first) continue; if (m._first - s.ms <= 600000) best = s; break; }
      if (!best) continue;
      const gap = pyRound1((m._first - best.ms) / 1000 / 60);
      const ci = (best.comment || '').trim() ? idxByMs.get(best.ms) : undefined;
      if (ci != null && !hand[ci] && !linked.has(ci)) {
        linked.add(ci);
        const c = comments[ci];
        c._chat = m.n; c._conf = 'olası';
        m.opener = { c: c.c, gap, t: c.t, conf: 'olası', why: AUTO_WHY, rose: c.kind === 'rose', idx: ci };
      } else if (ci == null) {
        m.opener = { c: '', gap, t: iso(best.ms), conf: 'olası', why: LIKEBACK_WHY };
      }
    }
    matches.sort((a, b) => a._first - b._first);
    for (const m of matches) delete m._first;

    // final comment fields in build.py's key order
    comments.forEach((c) => {
      if (c._chat != null) { c.chat = c._chat; c.conf = c._conf; } else c.chat = null;
      c.lang = c._lang; c.tags = c._tags;
      delete c._chat; delete c._conf; delete c._why; delete c._lang; delete c._tags;
    });

    // ---------- repeats ----------
    let repeats = [];
    if (useHand) {
      if (Array.isArray(labels.repeats)) {
        repeats = labels.repeats.map((r) => ({ name: r.name, idx: arr(r.ms).map((ms) => idxByMs.get(ms)).filter((i) => i != null) }));
      } else {
        const g = new Map();
        comments.forEach((c, i) => { const r = hand[i] && hand[i].repeat; if (r) { if (!g.has(r)) g.set(r, []); g.get(r).push(i); } });
        repeats = [...g].map(([name, idx]) => ({ name, idx }));
      }
    } else {
      const NN = nlp();
      repeats = arr(NN && NN.reuse && NN.reuse.clusters).map((cl) => {
        const t = String(cl.rep || '');
        const chars = [...t];
        return { name: chars.length > 48 ? chars.slice(0, 47).join('') + '…' : t, idx: arr(cl.members).slice().sort((a, b) => a - b) };
      });
    }
    repeats = repeats.filter((r) => r.idx.length).map((r, k) => ({ r, k })).sort((a, b) => b.r.idx.length - a.r.idx.length || a.k - b.k).map((x) => x.r);
    for (const r of repeats) for (const i of r.idx) comments[i].rep = r.idx.length;

    // ---------- other ----------
    const consent = {};
    for (const r of arr(D.consent)) if (r.type !== 'Paywall Action') consent[r.type] = (consent[r.type] || 0) + 1;
    const requestDays = {};
    for (const r of arr(D.requests)) { const d = loc(r.ms).d; requestDays[d] = (requestDays[d] || 0) + 1; }
    const history = {};
    for (const f of HISTORY_FIELDS) history[f] = fieldHistory(f).map((h) => ({ t: iso(h.ms), v: h.value }));
    const reg = arr(D.tables && D.tables.registration);

    let builtMs = D.exportedAt instanceof Date ? D.exportedAt.getTime() : +D.exportedAt;
    if (!isFinite(builtMs) || !builtMs) builtMs = 0;
    const bl = builtMs ? loc(builtMs) : null;

    const periods = useHand && Array.isArray(labels.periods) && labels.periods.length
      ? labels.periods.map((p) => [String(p[0]), String(p[1])])
      : autoPeriods(comments.length ? comments.map((c) => c.d) : likes.concat(roses).map((l) => l.d));

    return {
      built: bl ? bl.lt.replace(' ', 'T') : '',
      signup: latest('signup_timestamp'),
      registration: reg[0] || null,
      name: latest('first_name'),
      eras,
      likes, skips, roses, blocks,
      matches, comments, repeats,
      consent, requestDays,
      history,
      labelSource: useHand ? 'hand' : 'auto',
      periods,
    };
  }

  HA.hingeBuild = hingeBuild;
  HA.hingeBuild.autoPeriods = autoPeriods;
  HA.hingeBuild.TAGS = TAG;
})();

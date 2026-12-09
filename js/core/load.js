// HA.load — turns a Hinge export (zip, folder or in-memory file map) into the dataset D (see docs/CONTRACT.md).
//   HA.load.fromZip(fileOrBlobOrArrayBuffer, {onProgress?(fraction, label)}) -> Promise<D>
//   HA.load.fromFiles({ 'match_likes/match_likes.csv': String|Uint8Array|ArrayBuffer|Blob|File, ... }, opts) -> Promise<D>
// Paths may carry one or more leading folders (export_xxx/...): the export root is detected and stripped, so every path
// in D (fileList, media.path, voiceFile, ...) is relative to the export root, e.g. 'user_media/abc.jpg'.
(function () {
  const HA = window.HA = window.HA || {};

  const STRIP = new Set(['email', 'email_verified', 'phone_number', 'latitude', 'longitude', 'last_name', 'fbid',
    'google_id', 'apple_id', 'sms_id', 'postal_code', 'user_id', 'id', 'device_id', 'idfa', 'advertising_id']);
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
    mp4: 'video/mp4', mov: 'video/quicktime', aac: 'audio/aac', m4a: 'audio/mp4', mp3: 'audio/mpeg',
    json: 'application/json', csv: 'text/csv', txt: 'text/plain' };
  const extOf = (p) => (p.match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
  const baseName = (u) => String(u || '').split('?')[0].split('/').pop();
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // ---------- sources ----------
  function ignorable(p) {
    return !p || p.endsWith('/') || /(^|\/)__MACOSX\//.test(p) || /(^|\/)\.[^/]*$/.test(p);
  }

  function detectRoot(paths) {
    const votes = new Map();
    for (const p of paths) {
      let m = p.match(/^(.*?)([^/]+)\/\2\.csv$/);
      if (!m) m = p.match(/^(.*?)(matches|user)\.json$/);
      if (m) votes.set(m[1], (votes.get(m[1]) || 0) + 1);
    }
    let best = '', bestN = 0;
    for (const [k, n] of votes) if (n > bestN || (n === bestN && k.length < best.length)) { best = k; bestN = n; }
    return best;
  }

  // a source: {paths:[normalized], has(p), text(p), blob(p, mime)}
  function makeSource(rawPaths, readText, readBlob) {
    const real = rawPaths.filter((p) => !ignorable(p));
    const root = detectRoot(real);
    const map = new Map();
    for (const p of real) {
      const n = root && p.startsWith(root) ? p.slice(root.length) : p;
      if (!map.has(n)) map.set(n, p);
    }
    const resolve = (p) => map.get(p) || map.get(String(p).replace(/^\/+/, '')) || (root && map.get(String(p).slice(root.length))) || null;
    return {
      root,
      paths: [...map.keys()],
      has: (p) => !!resolve(p),
      text: (p) => { const r = resolve(p); return r ? readText(r) : Promise.resolve(null); },
      blob: (p, mime) => { const r = resolve(p); return r ? readBlob(r, mime) : Promise.resolve(null); },
    };
  }

  async function zipSource(src) {
    const z = await HA.unzip.open(src);
    return makeSource(z.entries.filter((e) => !e.dir).map((e) => e.name), (p) => z.text(p), (p, mime) => z.blob(p, mime));
  }

  function filesSource(files) {
    const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    const isBlob = (v) => v && typeof v.slice === 'function' && typeof v.arrayBuffer === 'function';
    const readText = async (p) => {
      const v = files[p];
      if (typeof v === 'string') return v.charCodeAt(0) === 0xfeff ? v.slice(1) : v;
      if (isBlob(v)) return HA.unzip.decodeText(new Uint8Array(await v.arrayBuffer()));
      if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return HA.unzip.decodeText(v instanceof ArrayBuffer ? new Uint8Array(v) : v);
      return null;
    };
    const readBlob = async (p, mime) => {
      const v = files[p];
      if (isBlob(v)) return mime && v.type !== mime ? v.slice(0, v.size, mime) : v;
      if (typeof v === 'string') return new Blob([enc ? enc.encode(v) : v], { type: mime || '' });
      if (v) return new Blob([v], { type: mime || '' });
      return null;
    };
    return makeSource(Object.keys(files), readText, readBlob);
  }

  // ---------- helpers ----------
  function jlist(v) {
    if (v == null) return null;
    let s = String(v).trim();
    if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
    s = s.replace(/"/g, '').split(',').map((x) => x.trim()).filter(Boolean).join(', ');
    return s || null;
  }
  const bool = (v) => String(v).toLowerCase() === 'true';
  const numOrNull = (v) => { const x = parseFloat(v); return isFinite(x) ? x : null; };
  const byMs = (a, b) => a.ms - b.ms;

  function evRows(rows, extra, tsKey) {
    const out = [];
    for (const r of rows || []) {
      const e = HA.time.ev(r[tsKey || 'timestamp']);
      if (!e) continue;
      out.push(extra ? Object.assign(e, extra(r)) : e);
    }
    return out.sort(byMs);
  }

  // ---------- user history ----------
  function buildHistory(userRows) {
    const snaps = [];
    for (const r of userRows || []) {
      const ms = HA.time.toMs(r.timestamp);
      if (!isFinite(ms)) continue;
      const row = {};
      for (const k in r) if (!STRIP.has(k)) row[k] = r[k];
      snaps.push({ ms, row });
    }
    snaps.sort((a, b) => a.ms - b.ms);
    const changes = new Map(); // field -> [{ms, value}]
    for (const s of snaps) {
      for (const k in s.row) {
        const v = s.row[k];
        if (k === 'timestamp' || v === '' || v == null) continue;
        let h = changes.get(k);
        if (!h) changes.set(k, (h = []));
        if (!h.length || h[h.length - 1].value !== v) h.push({ ms: s.ms, value: v });
      }
    }
    function valueAt(field, ms) {
      const h = changes.get(field);
      if (!h || !h.length) return null;
      if (ms == null) return h[h.length - 1].value;
      let lo = 0, hi = h.length - 1, ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (h[mid].ms <= ms) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans < 0 ? null : h[ans].value;
    }
    const fieldHistory = (field) => (changes.get(field) || []).map((c) => ({ ms: c.ms, value: c.value }));
    const latest = (field) => valueAt(field, null);
    return { snaps, valueAt, fieldHistory, latest, fields: () => [...changes.keys()] };
  }

  function ageFrom(birthday, atMs) {
    const m = String(birthday || '').match(/^(\d{4})-(\d\d)-(\d\d)/);
    if (!m) return null;
    const d = new Date(atMs);
    let a = d.getUTCFullYear() - +m[1];
    if (d.getUTCMonth() + 1 < +m[2] || (d.getUTCMonth() + 1 === +m[2] && d.getUTCDate() < +m[3])) a--;
    return a;
  }

  // ---------- D assembly ----------
  function assemble(t, src, extra) {
    const H = buildHistory(t.user);
    const tzHist = H.fieldHistory('timezone_id');
    const browserTz = HA.time.browserTz;
    const resolver = (ms) => {
      if (!tzHist.length) return browserTz;
      return H.valueAt('timezone_id', ms) || tzHist[0].value;
    };
    HA.time.setResolver(resolver);

    const likes = evRows(t.match_likes, (r) => ({ comment: r.comment || '', kind: 'like' }));
    const roses = evRows(t.match_roses, (r) => ({ comment: r.comment || '', kind: 'rose' }));
    const skips = evRows(t.match_skips, () => ({ comment: '' }));
    const blocks = evRows(t.match_blocks, (r) => ({ comment: r.comment || '' }));
    for (const l of likes) l.a = 'L';
    for (const r of roses) r.a = 'R';
    for (const s of skips) s.a = 'S';
    const sent = likes.concat(roses).sort(byMs);
    const swipes = sent.concat(skips).sort(byMs);
    const comments = sent.filter((c) => c.comment && c.comment.trim());
    comments.forEach((c, i) => { c.idx = i; });

    // chats
    const paths = new Set(src ? src.paths : []);
    const findIn = (folder, url) => {
      const b = baseName(url);
      if (!b) return null;
      const p = folder + '/' + b;
      return paths.has(p) ? p : null;
    };
    const chatMap = new Map();
    const chatOf = (id) => {
      id = String(id || 'match_0');
      let c = chatMap.get(id);
      if (!c) {
        const n = parseInt((id.match(/(\d+)\s*$/) || [, '0'])[1], 10);
        chatMap.set(id, (c = { id, n, first: null, last: null, msgs: [] }));
      }
      return c;
    };
    for (const r of t.chat_message || []) {
      const e = HA.time.ev(r.timestamp);
      if (!e) continue;
      e.text = r.message || r.body || '';
      e.quote = bool(r.has_quote);
      e.voice = false;
      e.action = r.action || 'sent';
      chatOf(r.match_id).msgs.push(e);
    }
    for (const r of t.chat_voice_note || []) {
      const e = HA.time.ev(r.timestamp);
      if (!e) continue;
      e.text = '';
      e.quote = bool(r.has_quote);
      e.voice = true;
      e.action = r.action || 'sent';
      const f = findIn('chat_voice_note', r.file_url);
      if (f) e.voiceFile = f;
      chatOf(r.match_id).msgs.push(e);
    }
    if (extra && extra.chats) for (const c of extra.chats) { const cc = chatOf(c.id); cc.msgs.push(...c.msgs); if (c.matchedAt) cc.matchedAt = c.matchedAt; }
    const chats = [...chatMap.values()].filter((c) => c.msgs.length);
    for (const c of chats) {
      c.msgs.sort(byMs);
      c.first = c.msgs[0].t;
      c.last = c.msgs[c.msgs.length - 1].t;
      for (const m of c.msgs) m.chat = c.n;
    }
    chats.sort((a, b) => a.first - b.first || a.n - b.n);
    const messages = chats.flatMap((c) => c.msgs).sort(byMs);

    // profile media + prompts
    const media = evRows(t.user_media, (r) => {
      const id = r.file_name || baseName(r.photo_url).replace(/\.[^.]+$/, '');
      const o = { id, active: bool(r.active), prompt: r.prompt || '', caption: r.caption || '', location: r.location || '',
        isVideo: !!r.video_url, path: null };
      for (const ext of ['jpg', 'jpeg', 'png', 'webp']) if (paths.has('user_media/' + id + '.' + ext)) { o.path = 'user_media/' + id + '.' + ext; break; }
      if (o.isVideo && paths.has('user_media/' + id + '.mp4')) o.videoPath = 'user_media/' + id + '.mp4';
      return o;
    });
    const prompts = evRows(t.profile_prompt_answers, (r) => {
      const o = { prompt: r.prompt || '', answer: r.answer || '', active: bool(r.active), audio: !!r.audio_url };
      if (r.audio_url) { const f = findIn('profile_prompt_answers', r.audio_url); if (f) o.audioPath = f; }
      return o;
    });

    const requests = evRows(t.app_http_requests, (r) => ({ ip: r.ip || '', port: r.port || '' }));
    const consent = evRows(t.records_of_consent_history, (r) => ({ type: r.type || '' }));
    const subs = evRows(t.store_subscription_purchases, (r) => ({
      price: numOrNull(r.price_shown), currency: r.currency || '', usd: numOrNull(r.usd_price),
      prorated: numOrNull(r.prorated_charge), usdProrated: numOrNull(r.usd_prorated_charge),
      startMs: HA.time.toMs(r.start_timestamp) || null, endMs: HA.time.toMs(r.end_timestamp) || null,
      discounted: bool(r.is_discounted), cancelReason: r.cancel_reason || '' }));
    const boosts = evRows(t.store_boost_purchases, (r) => ({ usedMs: HA.time.toMs(r.used_timestamp) || null }));
    const alacarte = evRows(t.store_a_la_carte_purchases, (r) => ({
      product: r.product_name || '', price: numOrNull(r.price_shown), currency: r.currency || '', usd: numOrNull(r.usd_price) }));

    // export span: newest timestamp anywhere (≈ export date)
    let lastMs = 0, firstMs = Infinity;
    for (const arr of [swipes, blocks, messages, media, prompts, consent]) {
      if (arr.length) { lastMs = Math.max(lastMs, arr[arr.length - 1].ms); firstMs = Math.min(firstMs, arr[0].ms); }
    }
    if (requests.length) lastMs = Math.max(lastMs, requests[requests.length - 1].ms);
    if (H.snaps.length) lastMs = Math.max(lastMs, H.snaps[H.snaps.length - 1].ms);
    if (!lastMs) lastMs = Date.now();

    const L = H.latest;
    const signupMs = HA.time.toMs(L('signup_timestamp'));
    const tz = L('timezone_id') || browserTz;
    const me = {
      firstName: L('first_name'),
      age: ageFrom(L('birthday'), lastMs) ?? numOrNull(L('age')),
      gender: L('gender_identity') || L('gender'),
      height: numOrNull(L('height')),
      hometown: L('hometown'),
      job: L('job_title'),
      school: jlist(L('schools')),
      workplace: jlist(L('workplaces')),
      city: L('location_area_1_long') || L('metro_area'),
      location: L('hinge_location'),
      country: L('location_country_short'),
      intention: L('dating_intention'),
      signup: isFinite(signupMs) ? new Date(signupMs) : null,
      device: L('device_model'),
      platform: L('device_platform'),
      appLanguage: L('app_language'),
    };

    const counts = Object.assign({}, extra && extra.counts);
    for (const k in t) if (!(k in counts)) counts[k] = (t[k] || []).length;

    const urlCache = new Map();
    const D = {
      format: (extra && extra.format) || 'csv',
      hasMatchLinks: !!(extra && extra.hasMatchLinks),
      tz,
      me,
      userHistory: H.snaps,
      valueAt: H.valueAt,
      fieldHistory: H.fieldHistory,
      userFields: H.fields(),
      likes, roses, sent, skips, blocks, swipes, comments,
      chats, messages,
      media, prompts,
      requests, consent,
      ccpa: t.ccpa_report || [],
      purchases: { subs, boosts, alacarte },
      tables: {},
      counts,
      fileList: src ? src.paths.slice().sort() : [],
      exportedAt: new Date(lastMs),
      firstMs: isFinite(firstMs) ? firstMs : null,
      tzAt: resolver,
      fileURL(path) {
        if (!src || !path) return Promise.resolve(null);
        if (/(^|\/)selfie_verification/.test(path)) return Promise.resolve(null); // never
        if (!urlCache.has(path)) {
          urlCache.set(path, src.blob(path, MIME[extOf(path)] || '').then((b) => (b ? URL.createObjectURL(b) : null))
            .catch(() => null));
        }
        return urlCache.get(path);
      },
      fileText(path) { return src && !/selfie_verification/.test(path) ? src.text(path) : Promise.resolve(null); },
    };
    // small non-personal tables kept raw for "what Hinge keeps" views
    for (const k of ['registration', 'email_notification_preferences', 'profile_prompt_polls', 'profile_video_prompts',
      'backstory_updates', 'conversation_starters', 'friends_take', 'harm_reports', 'selfie_verification_record',
      'selfie_verification_record_of_consent']) if (t[k]) D.tables[k] = t[k];
    return D;
  }

  // ---------- CSV export ----------
  async function loadCsvTables(src, onProgress) {
    const tableFiles = [];
    for (const p of src.paths) {
      const m = p.match(/^([^/]+)\/\1\.csv$/);
      if (m) tableFiles.push([m[1], p]);
    }
    const t = {}, counts = {};
    let i = 0;
    for (const [name, p] of tableFiles) {
      onProgress((i++ / tableFiles.length) * 0.8, HA.L('Reading ', 'Okunuyor: ') + name);
      const text = await src.text(p);
      if (/^selfie_verification_image/.test(name)) { // count only, never keep image bytes
        counts[name] = HA.csv.parse(text || '').length;
        continue;
      }
      t[name] = HA.csv.parse(text || '');
      if (i % 4 === 0) await tick();
    }
    return { t, counts };
  }

  // ---------- legacy JSON export (best effort) ----------
  async function loadLegacy(src) {
    const readJson = async (name) => {
      const p = src.paths.find((x) => x === name || x.endsWith('/' + name));
      if (!p) return null;
      try { return JSON.parse(await src.text(p)); } catch (e) { return null; }
    };
    const matches = (await readJson('matches.json')) || [];
    const user = (await readJson('user.json')) || {};
    const prompts = (await readJson('prompts.json')) || [];
    const media = (await readJson('media.json')) || [];
    const t = { match_likes: [], match_skips: [], match_blocks: [], user: [], profile_prompt_answers: [], user_media: [] };
    const chats = [];
    matches.forEach((m, i) => {
      const liked = Array.isArray(m.like) && m.like.length;
      const matched = Array.isArray(m.match) && m.match.length;
      if (liked) for (const l of m.like) {
        const inner = Array.isArray(l.like) && l.like.length ? l.like : [{ timestamp: l.timestamp, comment: l.comment }];
        for (const x of inner) t.match_likes.push({ timestamp: x.timestamp || l.timestamp, comment: x.comment || '' });
      }
      if (Array.isArray(m.block)) for (const b of m.block) {
        if (!liked && !matched) t.match_skips.push({ timestamp: b.timestamp, comment: '' });
        else t.match_blocks.push({ timestamp: b.timestamp, comment: b.block_type || '' });
      }
      if (Array.isArray(m.chats) && m.chats.length) {
        const id = 'match_' + (chats.length + 1);
        const msgs = [];
        for (const c of m.chats) {
          const e = HA.time.ev(c.timestamp);
          if (e) msgs.push(Object.assign(e, { text: c.body || '', quote: false, voice: false, action: 'sent' }));
        }
        const mt = matched ? HA.time.ev(m.match[0].timestamp) : null;
        chats.push({ id, msgs, matchedAt: mt ? mt.t : undefined });
      }
    });
    // flatten user.json into one snapshot row
    const row = {};
    (function flat(o) { for (const k in o) { const v = o[k]; if (v && typeof v === 'object' && !Array.isArray(v)) flat(v); else row[k] = Array.isArray(v) ? v.join(', ') : String(v ?? ''); } })(user);
    if (!row.first_name && row.name) row.first_name = row.name;
    row.timestamp = row.timestamp || row.create_date || row.signup_timestamp || new Date().toISOString();
    if (!row.signup_timestamp && row.create_date) row.signup_timestamp = row.create_date;
    if (!row.gender_identity && row.gender) row.gender_identity = row.gender;
    t.user.push(row);
    for (const p of Array.isArray(prompts) ? prompts : []) {
      t.profile_prompt_answers.push({ timestamp: p.user_updated || p.created || p.timestamp, prompt: p.prompt || '',
        answer: p.text || p.answer || '', active: 'true', audio_url: '' });
    }
    for (const m of Array.isArray(media) ? media : []) {
      t.user_media.push({ timestamp: m.timestamp || row.timestamp, file_name: baseName(m.url).replace(/\.[^.]+$/, ''),
        prompt: m.prompt || '', caption: m.caption || '', location: '', active: 'true',
        video_url: m.type === 'video' ? m.url : '' });
    }
    const counts = { matches: matches.length, user: 1, prompts: prompts.length || 0, media: media.length || 0 };
    return { t, extra: { format: 'json-legacy', hasMatchLinks: true, chats, counts } };
  }

  async function fromSource(src, opts) {
    const onProgress = (opts && opts.onProgress) || (() => {});
    const hasCsv = src.paths.some((p) => /^([^/]+)\/\1\.csv$/.test(p));
    const hasLegacy = src.paths.some((p) => /(^|\/)matches\.json$/.test(p));
    let D;
    if (hasCsv) {
      const { t, counts } = await loadCsvTables(src, onProgress);
      onProgress(0.85, HA.L('Building timeline', 'Zaman çizelgesi kuruluyor'));
      await tick();
      D = assemble(t, src, { counts });
    } else if (hasLegacy) {
      onProgress(0.3, HA.L('Reading legacy JSON export', 'Eski JSON export okunuyor'));
      const { t, extra } = await loadLegacy(src);
      D = assemble(t, src, extra);
    } else {
      throw new Error(HA.L("This doesn't look like a Hinge export: no match_likes/, user/ or matches.json inside.", "Bu bir Hinge export'una benzemiyor: içinde match_likes/, user/ ya da matches.json yok."));
    }
    onProgress(1, HA.L('Done', 'Bitti'));
    return D;
  }

  async function fromZip(file, opts) {
    const onProgress = (opts && opts.onProgress) || (() => {});
    onProgress(0, HA.L('Opening zip', 'Zip açılıyor'));
    let src;
    try { src = await zipSource(file); } catch (e) { throw new Error(HA.L('Could not open the zip: ', 'Zip açılamadı: ') + e.message); }
    return fromSource(src, opts);
  }

  function fromFiles(files, opts) {
    return fromSource(filesSource(files), opts);
  }

  HA.load = { fromZip, fromFiles, jlist, STRIP };
})();

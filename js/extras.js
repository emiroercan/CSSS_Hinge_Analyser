/* HA.extras.render(ctx) — the "Deep dive" tab, in the first version's visual language.
 *
 * ctx = { root, H, RAW, D, privacy, labels, helpers:{$, esc, fmt, fdate, svg, el, txt, columns, hbars, line, calendar, heatTable, hover, qColor} }
 * Renders from scratch into ctx.root on every call. Aggregates only: never prints message/comment text, names, places or IPs.
 * Heavy computation is memoised per D (WeakMap). Every card is wrapped so a failure in one never breaks the tab.
 */
(function () {
  const HA = window.HA = window.HA || {};

  /* ------------------------------------------------------------------ memoised analysis */
  const memo = new WeakMap(), memoVal = new WeakMap();
  function analysis(D) {
    let m = memo.get(D);
    if (m) return m;
    m = { B: null, N: null, X: null };
    try { m.B = HA.behaviour.compute(D); } catch (e) { m.B = null; }
    try { m.N = HA.nlp.compute(D); } catch (e) { m.N = null; }
    m.X = activity(D);
    memo.set(D, m);
    return m;
  }
  function validation(D, N, labels) {
    if (!labels || !N) return null;
    let byLab = memoVal.get(D);
    if (!byLab) { byLab = new WeakMap(); memoVal.set(D, byLab); }
    if (!byLab.has(labels)) { let v = null; try { v = HA.nlp.validate(N, labels); } catch (e) { v = null; } byLab.set(labels, v); }
    return byLab.get(labels);
  }
  // counts about app activity, disclosure and snapshots (never the values themselves)
  function activity(D) {
    const X = {};
    const rq = D.requests || [];
    const reqDays = new Set(), ips = new Set();
    let sw = 0, prev = null;
    for (let i = 0; i < rq.length; i++) {
      reqDays.add(rq[i].date); ips.add(rq[i].ip);
      if (prev !== null && rq[i].ip !== prev) sw++;
      prev = rq[i].ip;
    }
    const swDays = new Set((D.swipes || []).map((s) => s.date));
    let noSwipe = 0; reqDays.forEach((d) => { if (!swDays.has(d)) noSwipe++; });
    X.requests = rq.length; X.days = reqDays.size; X.noSwipeDays = noSwipe; X.ips = ips.size; X.ipSwitches = sw;
    X.paywall = (D.consent || []).filter((c) => /paywall/i.test(c.type || '')).length;
    X.snapshots = (D.userHistory || []).length;
    X.locSnapshots = (D.userHistory || []).filter((h) => {
      const r = h.row || {};
      return Object.keys(r).some((k) => /^(hinge_location|location_area|location_country|latitude|longitude)/.test(k) && String(r[k] == null ? '' : r[k]).trim() !== '');
    }).length;
    // disclosure (CCPA report): which categories are declared as processed / declared empty
    const dis = { processed: [], empty: [] };
    (D.ccpa || []).forEach((r) => {
      const name = String(r.categories_of_personal_information || '').split(/,| such as|\(/)[0].trim();
      if (!name) return;
      let purposes = [];
      try { const p = JSON.parse(r.business_or_commercial_purposes_for_which_the_personal_information_was_collected || '[]'); purposes = Array.isArray(p) ? p : []; } catch (e) { purposes = [1]; }
      const has = String(r.categories_of_sources_from_which_personal_information_was_collected || '').trim() !== '' || purposes.length > 0;
      (has ? dis.processed : dis.empty).push(name);
    });
    X.disclosure = dis;
    return X;
  }

  /* ------------------------------------------------------------------ small formatters */
  const tt = (en, tr) => HA.L(en, tr);
  const pc = (x, d) => (x == null || !isFinite(x)) ? '–' : HA.pct(100 * x, d == null ? 0 : d);
  const pcs = (x) => (x == null || !isFinite(x)) ? '–' : (x > 0 && x < 0.001 ? tt('<0.1%', '<%0,1') : HA.pct(100 * x, x < 0.01 ? 2 : 1));
  const secs = (s) => (s == null || !isFinite(s)) ? '–' : s < 10 ? HA.num(s, 1) + ' ' + tt('s', 'sn') : s < 100 ? Math.round(s) + ' ' + tt('s', 'sn') : HA.num(s / 60, 1) + ' ' + tt('min', 'dk');
  const pval = (p) => (p < 0.001 ? tt('p < 0.001', 'p < 0,001') : 'p = ' + HA.num(p, 2));
  const r1 = (x) => Math.round(x * 10) / 10;                       // numeric (chart values)
  const r1s = (x) => { const v = r1(x); return HA.num(v, Number.isInteger(v) ? 0 : 1); }; // for display
  const axisPct = (v) => HA.pct(v, Number.isInteger(v) ? 0 : 1);
  const NICE = { app_http_requests: ['network requests', 'ağ istekleri'], records_of_consent_history: ['consent records', 'onay kayıtları'],
    match_skips: ['skips', 'paslar'], match_likes: ['likes', "like'lar"], match_roses: ['roses', 'güller'],
    match_blocks: ['blocks / unmatches', 'engeller / eşleşme bozmalar'], chat_message: ['chat messages', 'sohbet mesajları'],
    chat_voice_note: ['voice notes', 'sesli mesajlar'], user: ['profile snapshots', 'profil kayıtları'],
    user_media: ['photos & videos', 'fotoğraflar ve videolar'], profile_prompt_answers: ['prompt answers', 'prompt cevapları'],
    ccpa_report: ['disclosure rows', 'beyan satırları'], store_subscription_purchases: ['subscriptions', 'abonelikler'],
    store_boost_purchases: ['boosts', "boost'lar"], store_a_la_carte_purchases: ['à la carte purchases', 'tek seferlik satın alımlar'],
    email_notification_preferences: ['email preferences', 'e-posta tercihleri'] };
  const nice = (k) => (NICE[k] ? tt(NICE[k][0], NICE[k][1]) : k.replace(/_/g, ' '));
  // labels that come from the analysis modules in English
  const POS = { '1st': '1.', '2nd–5th': '2.–5.', '6th–20th': '6.–20.', '21st+': '21.+' };
  const posLabel = (l) => (HA.lang === 'tr' && POS[l]) || l;
  const KIND = { 'phone number': ['phone number', 'telefon numarası'], '@handle': ['@handle', '@kullanıcı adı'],
    'WhatsApp / phone': ['WhatsApp / phone', 'WhatsApp / telefon'], 'Snapchat / other': ['Snapchat / other', 'Snapchat / diğer'] };
  const kindLabel = (k) => (KIND[k] ? tt(KIND[k][0], KIND[k][1]) : k);

  /* ------------------------------------------------------------------ render */
  function render(ctx) {
    const root = ctx.root;
    if (!root) return;
    root.innerHTML = '';
    const h = ctx.helpers || {};
    const D = ctx.D;
    const esc = h.esc || ((s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));
    const fmt = h.fmt || ((n) => HA.fmt(n));
    const privacy = ctx.privacy || {};
    const NS = 'http://www.w3.org/2000/svg';
    const svg = h.svg || ((w, hh) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 ' + w + ' ' + hh); s.setAttribute('width', '100%'); s.style.maxWidth = w + 'px'; s.style.display = 'block'; return s; });
    const el = h.el || ((tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; });
    const txt = h.txt || ((parent, x, y, s, attrs) => { const t = el('text', Object.assign({ x, y }, attrs || {}), parent); t.textContent = s; return t; });
    const hover = h.hover || (() => {});

    const head = document.createElement('div');
    head.innerHTML = '<h2>' + tt('Deep dive', 'Derin analiz') + '</h2>';
    root.appendChild(head);

    if (!D) { head.insertAdjacentHTML('beforeend', '<p class="note">' + tt('No export loaded.', 'Export yüklenmedi.') + '</p>'); return; }
    const A = analysis(D), B = A.B, N = A.N, X = A.X;
    const T = N && N.texting;

    /* ---- layout helpers ---- */
    function group(title) {
      const t = document.createElement('div');
      t.style.cssText = 'font:600 13px var(--sans);letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3);margin:26px 0 10px';
      t.textContent = title;
      const g = document.createElement('div'); g.className = 'grid g2';
      root.appendChild(t); root.appendChild(g);
      return g;
    }
    // card(grid, title, lead, info) -> body element (card already attached)
    //   lead: optional one-line finding, only where the chart alone doesn't show it;  info: method / caveat, shown as a tooltip on the "i"
    function card(grid, title, lead, info) {
      const c = document.createElement('div'); c.className = 'card';
      c.innerHTML = '<h3 style="margin-bottom:12px">' + esc(title) + (info ? ' <span class="xi" tabindex="0" style="display:inline-grid;place-items:center;width:18px;height:18px;border:1px solid var(--line);border-radius:50%;font:500 11px var(--sans);color:var(--ink-3);cursor:help;vertical-align:3px;margin-left:4px">i</span>' : '') + '</h3>' +
        (lead ? '<p class="sub" style="margin:0 0 12px">' + lead + '</p>' : '') + '<div class="cbody"></div>';
      grid.appendChild(c);
      if (info) hover(c.querySelector('.xi'), info);
      return c.querySelector('.cbody');
    }
    function stub(grid, title, msg) {
      const c = document.createElement('div'); c.className = 'card';
      c.innerHTML = '<h3>' + esc(title) + '</h3><p class="note" style="margin:6px 0 0">' + esc(msg) + '</p>';
      grid.appendChild(c);
    }
    const tiles = (rows) => '<div class="tiles" style="margin-bottom:12px;grid-template-columns:repeat(auto-fit,minmax(118px,1fr))">' + rows.map((r) =>
      '<div class="tile"><div class="l">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + '</div>' + (r[2] ? '<div class="d">' + esc(r[2]) + '</div>' : '') + '</div>').join('') + '</div>';
    const safe = (grid, title, fn) => { try { fn(); } catch (e) { stub(grid, title, tt('Not enough data for this one.', 'Bunun için yeterli veri yok.')); if (window.console) console.warn('extras:', title, e); } };
    const legend = (items) => '<div class="legend">' + items.map((i) => '<span><i style="background:' + i[0] + '"></i>' + esc(i[1]) + '</span>').join('') + '</div>';
    const columnsOf = (body, data, o) => { const t = document.createElement('div'); body.appendChild(t); h.columns(t, data, o || {}); };

    /* two-series histogram of shares (grouped rounded bars, same look as columns()) */
    function dualHist(body, bins, sA, sB, colA, colB, nameA, nameB, unit) {
      const t = document.createElement('div'); body.appendChild(t);
      const W = 560, hh = 210, L = 44, R = 8, T0 = 10, B0 = 26, s = svg(W, hh);
      const max = Math.max(0.05, ...sA, ...sB), top = Math.ceil(max * 20) / 20;
      const g = el('g', { class: 'grid' }, s);
      for (let i = 0; i <= 4; i++) {
        const v = top * i / 4, y = hh - B0 - (hh - B0 - T0) * i / 4;
        el('line', { x1: L, x2: W - R, y1: y, y2: y }, g); txt(s, L - 6, y + 4, HA.pct(Math.round(v * 100), 0), { 'text-anchor': 'end' });
      }
      const band = (W - L - R) / bins.length, bw = Math.min(14, band / 2 - 2);
      bins.forEach((lab, i) => {
        [[sA[i], colA, nameA, -1], [sB[i], colB, nameB, 0]].forEach(([v, col, nm, k]) => {
          const bh = (hh - B0 - T0) * v / top, x = L + i * band + band / 2 + (k === -1 ? -bw - 1 : 1);
          if (bh > 0) el('rect', { x, y: hh - B0 - bh, width: bw, height: bh, rx: 3, fill: col }, s);
        });
        txt(s, L + i * band + band / 2, hh - 8, lab, { 'text-anchor': 'middle' });
        const hit = el('rect', { x: L + i * band, y: T0, width: band, height: hh - B0 - T0, fill: 'transparent' }, s);
        hover(hit, '<b>' + esc(lab) + ' ' + esc(unit) + '</b><br>' + esc(nameA) + ': ' + pc(sA[i], 1) + '<br>' + esc(nameB) + ': ' + pc(sB[i], 1));
      });
      t.appendChild(s);
    }

    const noSwipes = !B || B.empty;

    /* ================================================================== A. How you swipe */
    const gA = group(tt('A · How you swipe', 'A · Swipe alışkanlıkların'));
    if (noSwipes) {
      stub(gA, tt('Swiping', "Swipe'lar"), tt('There are no swipes in this export, so there is nothing to analyse here.', "Bu export'ta swipe yok, burada analiz edilecek bir şey yok."));
    } else {
      // (1) decision time
      const tDec = tt('Decision time', 'Karar süresi');
      safe(gA, tDec, () => {
        const d = B.decision, kinds = [[tt('Skip', 'Pas'), d.skip], [tt('Plain like', 'Yorumsuz like'), d.plain], [tt('Like + comment', 'Yorumlu like'), d.comment], [tt('Rose', 'Gül'), d.rose]];
        if (d.skip.n < 5) return stub(gA, tDec, tt('Not enough timed swipes yet.', 'Süresi ölçülebilen yeterli swipe yok.'));
        const med = (k) => (k.n >= 3 ? secs(k.median) : '–');
        const body = card(gA, tDec, '',
          tt('Median seconds since your previous swipe in the same session (gap ≤ ' + B.sessions.gapMin + ' min). First swipes of a session and sub-second gaps are dropped.',
            'Aynı oturumdaki önceki swipe\'tan bu yana geçen sürenin medyanı, saniye (aralık ≤ ' + B.sessions.gapMin + ' dk). Oturumun ilk swipe\'ı ve bir saniyeden kısa aralıklar çıkarıldı.'));
        body.insertAdjacentHTML('beforeend', tiles(kinds.map(([n, k]) => [n, med(k), 'n = ' + fmt(k.n)])));
        const likes = [].concat(d.plain.values, d.comment.values, d.rose.values);
        if (likes.length >= 5) {
          const edges = [0, 2, 4, 8, 16, 32, 64, 128, Infinity], labels = [tt('<2 s', '<2 sn'), '2–4', '4–8', '8–16', '16–32', '32–64', '64–128', tt('128+ s', '128+ sn')];
          const share = (vals) => labels.map((_, i) => vals.filter((v) => v >= edges[i] && v < edges[i + 1]).length / (vals.length || 1));
          body.insertAdjacentHTML('beforeend', legend([['var(--muted-series)', tt('Skips', 'Pas')], ['var(--s1)', tt('Likes', 'Like')]]));
          dualHist(body, labels, share(d.skip.values), share(likes), 'var(--muted-series)', 'var(--s1)', tt('Skips', 'Pas'), tt('Likes', 'Like'), tt('s', 'sn'));
        }
      });

      // (2) pickier within a session
      const tFat = tt('Like rate by position in a session', 'Oturum içindeki sıraya göre like oranı');
      safe(gA, tFat, () => {
        const bins = (B.fatigue || []).filter((b) => b.n >= 30);
        if (bins.length < 2) return stub(gA, tFat, tt('Not enough long sessions.', 'Yeterince uzun oturum yok.'));
        const body = card(gA, tFat, '',
          tt('Session = swipes at most 10 minutes apart. Bins with n < 30 are left out; hover a bar for its 95% CI.', 'Oturum = en fazla 10 dakika arayla yapılan swipe\'lar. n < 30 olan gruplar çıkarıldı; %95 GA için çubuğun üstüne gel.'));
        columnsOf(body, bins.map((b) => ({ label: b.label, v: Math.round(b.p * 1000) / 10, tip: '<b>' + tt('Swipes ', 'Swipe ') + esc(b.label) + '</b><br>' + pc(b.p, 1) + tt(' liked (95% ', ' like (%95 GA ') + pc(b.lo) + '–' + pc(b.hi) + ')<br>n = ' + fmt(b.n) })),
          { h: 200, yFmt: axisPct });
      });

      // (3) hot hand
      const tHot = tt('Hot hand', 'Sıcak el');
      safe(gA, tHot, () => {
        const hh = B.hotHand;
        if (!hh) return stub(gA, tHot, tt('Not enough back-to-back swipes.', 'Art arda yeterli swipe yok.'));
        const body = card(gA, tHot, '',
          tt('Like rate on the swipe right after a like vs right after a skip, within sessions. Permutation test, ' + fmt(hh.reps) + ' shuffles of ' + fmt(hh.pairs) + ' pairs.',
            'Oturum içinde, like\'tan hemen sonraki swipe\'ın like oranı ile pastan hemen sonrakinin karşılaştırması. Permütasyon testi: ' + fmt(hh.pairs) + ' çift, ' + fmt(hh.reps) + ' karıştırma.'));
        body.insertAdjacentHTML('beforeend', '<div style="margin-bottom:8px"><span class="chip">' + esc(pval(hh.p)) + '</span></div>');
        columnsOf(body, [
          { label: tt('after a skip', 'pastan sonra'), v: Math.round(hh.afterSkip.p * 1000) / 10, color: 'var(--muted-series)', tip: '<b>' + tt('After a skip', 'Pastan sonra') + '</b><br>' + pc(hh.afterSkip.p, 1) + tt(' liked', ' like') + '<br>n = ' + fmt(hh.afterSkip.n) },
          { label: tt('after a like', 'like\'tan sonra'), v: Math.round(hh.afterLike.p * 1000) / 10, color: 'var(--s1)', tip: '<b>' + tt('After a like', 'Like\'tan sonra') + '</b><br>' + pc(hh.afterLike.p, 1) + tt(' liked', ' like') + '<br>n = ' + fmt(hh.afterLike.n) }],
          { h: 180, yFmt: axisPct });
      });

      // (4) daily limit and paying (money toggle)
      safe(gA, tt('Likes per day', 'Günlük like sayısı'), () => {
        const ttl = tt('Likes per day', 'Günlük like sayısı');
        if (!privacy.money) return stub(gA, ttl, tt('Hidden by your privacy settings (money).', 'Gizlilik ayarların nedeniyle gizlendi (para).'));
        const dly = B.daily, cap = dly && dly.cap, sub = dly && dly.subs;
        if (!dly || !dly.hist.length) return stub(gA, ttl, tt('Not enough days with likes.', 'Like atılan gün yeterli değil.'));
        const body = card(gA, ttl, '', cap ? tt('Days with at least one like. Highlighted: a value reached on several days and almost never exceeded, most likely the free daily limit.', 'En az bir like atılan günler. Vurgulu: birkaç günde ulaşılan ve neredeyse hiç aşılmayan değer, büyük olasılıkla ücretsiz günlük limit.') : '');
        if (sub && sub.paid.days >= 3 && sub.free.days >= 3) {
          body.insertAdjacentHTML('beforeend', tiles([
            [tt('Subscribed', 'Abone'), r1s(sub.paid.likesPerDay) + tt(' likes/day', ' like/gün'), fmt(sub.paid.days) + tt(' days · like rate ', ' gün · like oranı ') + pc(sub.paid.rate.p, 1)],
            [tt('Free', 'Ücretsiz'), r1s(sub.free.likesPerDay) + tt(' likes/day', ' like/gün'), fmt(sub.free.days) + tt(' days · like rate ', ' gün · like oranı ') + pc(sub.free.rate.p, 1)]]));
        }
        const byN = {}; dly.hist.forEach((x) => { byN[x.likes] = x.days; });
        const maxL = Math.max.apply(null, dly.hist.map((x) => x.likes)), data = [];
        for (let i = 1; i <= maxL; i++) data.push({ label: String(i), v: byN[i] || 0, color: cap && i === cap.value ? 'var(--s2)' : undefined,
          tip: '<b>' + tt(i + ' likes in a day', 'Günde ' + i + ' like') + '</b><br>' + fmt(byN[i] || 0) + tt(' days', ' gün') });
        if (cap) body.insertAdjacentHTML('beforeend', legend([['var(--s1)', tt('Days', 'Gün')], ['var(--s2)', tt('Likely daily limit', 'Muhtemel günlük limit')]]));
        columnsOf(body, data, { h: 190, labelEvery: maxL > 20 ? 5 : maxL > 12 ? 2 : 1 });
      });

      // (5) 37% rule
      const t37 = tt('The 37% rule', '%37 kuralı');
      safe(gA, t37, () => {
        const sp = B.stopping && B.stopping.sims && B.stopping.sims[0];
        if (!sp || sp.N < 20) return stub(gA, t37, tt('Too few profiles to illustrate it.', 'Bunu göstermek için profil sayısı çok az.'));
        const fd = h.fdate || HA.fdate;
        const body = card(gA, t37, '',
          tt('Secretary problem: pass on the first N/e options, then take the first one better than all before it. Illustration only: you never ranked these profiles. Simulated ' + fmt(sp.trials) + ' random orders.',
            'Sekreter problemi: ilk N/e seçeneği pas geç, sonra öncekilerin hepsinden iyi olan ilk seçeneği al. Sadece örnek: bu profilleri hiç sıralamadın. ' + fmt(sp.trials) + ' rastgele sıralama simüle edildi.'));
        body.insertAdjacentHTML('beforeend', tiles([[tt('Rule finds the best', 'Kural en iyiyi bulur'), pc(sp.successRule), ''], [tt('Random pick', 'Rastgele seçim'), pcs(sp.successRandom), tt('1 in ', '1 / ') + fmt(sp.N)]]));
        const W = 560, s = svg(W, 52), x1 = 8 + (W - 16) * sp.k / sp.N;
        el('path', { d: 'M8,14h' + (x1 - 8) + 'v22h-' + (x1 - 8) + 'z', fill: 'var(--muted-series)' }, s);
        el('path', { d: 'M' + x1 + ',14h' + (W - 8 - x1) + 'v22h-' + (W - 8 - x1) + 'z', fill: 'var(--s1)' }, s);
        txt(s, 8 + (x1 - 8) / 2, 30, tt('look: first ', 'bak: ilk ') + fmt(sp.k), { 'text-anchor': 'middle', style: 'fill:#fff;font-size:12px' }).style.fill = '#0b0b0b';
        txt(s, x1 + (W - 8 - x1) / 2, 30, tt('then take the first better one', 'sonra daha iyi olan ilk seçeneği al'), { 'text-anchor': 'middle' }).style.fill = '#fff';
        txt(s, x1, 48, fd(sp.cutoffDate), { 'text-anchor': 'middle' });
        body.appendChild(s);
      });
    }

    /* ================================================================== B. How you write */
    const gB = group(tt('B · How you write', 'B · Nasıl yazıyorsun'));
    const hasMsgs = T && T.nText >= 5;
    if (!hasMsgs) {
      stub(gB, tt('Writing', 'Yazma'), tt('There are too few chat messages in this export for these analyses.', "Bu export'ta bu analizler için çok az sohbet mesajı var."));
    } else {
      // (6) vs the paper
      const tZY = tt('You vs Zhang & Yasseri', 'Sen ve Zhang & Yasseri');
      safe(gB, tZY, () => {
        const rows = [{ label: tt('You · words per message', 'Sen · mesaj başına kelime'), v: T.medianWords, color: 'var(--s1)' }, { label: tt('Paper · words per message', 'Makale · mesaj başına kelime'), v: 8, color: 'var(--muted-series)' }];
        if (T.medianPerChat != null && T.nChats >= 3) {
          rows.push({ label: tt('You · messages per chat', 'Sen · sohbet başına mesaj'), v: T.medianPerChat, color: 'var(--s1)' }, { label: tt('Paper · per person', 'Makale · kişi başına'), v: 4.5, color: 'var(--muted-series)', tip: '<b>' + tt('Paper', 'Makale') + '</b><br>' + tt('median 4 (women) to 5 (men) per conversation', 'sohbet başına medyan 4 (kadın) ile 5 (erkek) arası') });
        }
        const body = card(gB, tZY, '',
          tt('Medians. Zhang & Yasseri (2016): about 2.1M conversations on another dating app. Your export holds only the messages you sent, so only your side is compared.',
            'Medyanlar. Zhang & Yasseri (2016): başka bir flört uygulamasında yaklaşık 2,1 milyon sohbet. Export\'unda sadece senin gönderdiğin mesajlar var, o yüzden yalnızca senin tarafın karşılaştırılıyor.'));
        const t = document.createElement('div'); t.style.width = '520px'; t.style.maxWidth = '100%'; body.appendChild(t); h.hbars(t, rows);
      });

      // (7) effort over a conversation
      const tEff = tt('Words per message, by position in the chat', 'Mesaj başına kelime, sohbetteki sıraya göre');
      safe(gB, tEff, () => {
        const bp = ((T.decay && T.decay.byPos) || []).filter((b) => b.n >= 10);
        if (bp.length < 2) return stub(gB, tt('Effort over a conversation', 'Sohbet boyunca çaba'), tt('Not enough long chats.', 'Yeterince uzun sohbet yok.'));
        const body = card(gB, tEff, '', '');
        columnsOf(body, bp.map((b) => ({ label: posLabel(b.label), v: r1(b.mean), tip: '<b>' + esc(posLabel(b.label)) + tt(' message', ' mesaj') + '</b><br>' + tt(r1s(b.mean) + ' words on average', 'ortalama ' + r1s(b.mean) + ' kelime') + '<br>n = ' + fmt(b.n) })), { h: 190 });
      });

      // (8) Turkish letters dropped
      const tDia = tt('Turkish letters dropped (ç ğ ı ö ş ü)', 'Atlanan Türkçe harfler (ç ğ ı ö ş ü)');
      safe(gB, tDia, () => {
        const dc = N.lang && N.lang.diacritics;
        if (!dc) return;
        const sides = [['comments', tt('Like comments', 'Like yorumları'), dc.comments], ['chats', tt('Chats', 'Sohbetler'), dc.messages]].filter((s) => s[2] && s[2].need >= 10);
        if (!sides.length) return; // user writes (almost) no Turkish: skip
        const body = card(gB, tDia, '',
          tt('Share of words that need a special letter but are typed in plain ASCII (cok, guzel). Dictionary-based, so approximate.',
            'Özel harf gereken ama düz ASCII yazılan kelimelerin payı (cok, guzel). Sözlük tabanlı, yani yaklaşık.'));
        columnsOf(body, sides.map((s) => ({ label: s[1], v: Math.round(s[2].rate * 100), color: s[0] === 'chats' ? 'var(--s2)' : 'var(--s1)',
          tip: '<b>' + esc(s[1]) + '</b><br>' + tt(fmt(s[2].dropped) + ' of ' + fmt(s[2].need) + ' words', fmt(s[2].need) + ' kelimeden ' + fmt(s[2].dropped) + ' tanesi') })), { h: 170, yFmt: axisPct });
      });

      // (9) last words
      safe(gB, tt('Ending on a question', 'Soruyla biten sohbetler'), () => {
        const L = T.last;
        if (!L || L.nDead < 5) return;
        const lastQ = L.lastQLike, rate = L.lastQLikeRate, base = L.overallQLikeRate;
        const body = card(gB, tt('Ending on a question', 'Soruyla biten sohbetler'), '',
          tt('Share of your messages that are questions (a question mark or a question word): the last message of chats quiet for 14+ days (n = ' + fmt(L.nDead) + ') vs all your messages.',
            'Mesajlarının soru olan payı (soru işareti ya da soru sözcüğü): 14+ gündür sessiz sohbetlerin son mesajı (n = ' + fmt(L.nDead) + ') ile tüm mesajların karşılaştırması.'));
        columnsOf(body, [
          { label: tt('last message of a chat', 'sohbetin son mesajı'), v: Math.round(rate * 1000) / 10, color: 'var(--s2)', tip: '<b>' + tt('Last message you sent', 'Gönderdiğin son mesaj') + '</b><br>' + tt(fmt(lastQ) + ' of ' + fmt(L.nDead) + ' were questions', fmt(L.nDead) + ' mesajın ' + fmt(lastQ) + ' tanesi soruydu') },
          { label: tt('any message', 'herhangi bir mesaj'), v: Math.round(base * 1000) / 10, color: 'var(--muted-series)', tip: '<b>' + tt('All your messages', 'Tüm mesajların') + '</b><br>' + tt(pc(base, 1) + ' are questions', pc(base, 1) + ' soru') }],
          { h: 170, yFmt: axisPct });
      });
      // (10) moving off the app
      const tMov = tt('Moving off the app', 'Başka uygulamaya geçiş');
      safe(gB, tMov, () => {
        const hd = T.handoff;
        if (!hd || !T.nChats) return;
        if (!hd.nChats) return stub(gB, tMov, tt('No chat in this export moves to Instagram or a phone number.', "Bu export'taki hiçbir sohbet Instagram'a ya da telefon numarasına geçmiyor."));
        const body = card(gB, tMov, '',
          tt('A handle or phone number shared in the chat, detected by pattern. Zhang & Yasseri: numbers exchanged in 19% of mutual chats, around message 22–27.',
            'Sohbette paylaşılan kullanıcı adı ya da telefon numarası, kalıpla tespit edildi. Zhang & Yasseri: karşılıklı sohbetlerin %19\'unda numara paylaşılıyor, 22.–27. mesaj civarında.'));
        body.insertAdjacentHTML('beforeend', tiles([[tt('Chats', 'Sohbet'), fmt(hd.nChats), pc(hd.share) + tt(' of ', ' · toplam ') + fmt(T.nChats)], [tt('Median position', 'Medyan sıra'), ordinal(Math.round(hd.medianPos)), tt('of your messages', 'mesajların arasında')], [tt('In the last 2 messages', 'Son 2 mesajda'), pc(hd.lastShare), '']]));
        const W = 560, s = svg(W, 64), L0 = 16, R0 = W - 16;
        el('line', { x1: L0, x2: R0, y1: 28, y2: 28, stroke: 'var(--line)', 'stroke-width': 2 }, s);
        hd.items.forEach((it, i) => {
          const c = el('circle', { cx: L0 + (R0 - L0) * Math.max(0, Math.min(1, it.rel)), cy: 28 + ((i % 3) - 1) * 9, r: 6, fill: 'var(--s1)', opacity: 0.8, stroke: 'var(--surface)', 'stroke-width': 1.5 }, s);
          hover(c, '<b>' + tt('Message ' + it.pos + ' of ' + it.total, 'Mesaj ' + it.pos + ' / ' + it.total) + '</b><br>' + esc(kindLabel(it.kind || '')));
        });
        txt(s, L0, 58, tt('start of chat', 'sohbetin başı')); txt(s, R0, 58, tt('end of chat', 'sohbetin sonu'), { 'text-anchor': 'end' });
        body.appendChild(s);
      });

      // (11) machine vs hand labels
      safe(gB, tt('Machine vs hand labels', 'Makine etiketi ve el etiketi'), () => {
        const V = validation(D, N, ctx.labels);
        if (!V || !V.n) return;
        const part = (k) => (V[k] && V[k].n ? V[k] : null);
        const ts = [[tt('Style', 'Tarz'), 'style'], [tt('Topic', 'Konu'), 'topic'], [tt('Language', 'Dil'), 'lang']].filter((x) => part(x[1]));
        const sty = part('style');
        const body = card(gB, tt('Machine vs hand labels', 'Makine etiketi ve el etiketi'), '',
          tt('Rule-based classifier against your ' + fmt(V.n) + ' hand labels. Baseline = always guessing the most common hand label. Matrix: rows = your label, columns = the machine’s.',
            'Kural tabanlı sınıflandırıcı, senin ' + fmt(V.n) + ' el etiketine karşı. Taban = hep en yaygın el etiketini tahmin etmek. Matris: satırlar = senin etiketin, sütunlar = makinenin.'));
        body.insertAdjacentHTML('beforeend', tiles(ts.map(([name, k]) => [name, pc(V[k].acc), 'κ ' + (V[k].kappa == null ? '–' : HA.num(V[k].kappa, 2)) + tt(' · baseline ', ' · taban ') + pc(V[k].baseline && V[k].baseline.acc)])));
        if (sty && sty.matrix) {
          const keys = sty.keys.filter((k, i) => sty.matrix[i].some((x) => x > 0) || sty.matrix.some((r) => r[i] > 0));
          const idx = keys.map((k) => sty.keys.indexOf(k)), short = HA.names('style');
          // column heads: one-word forms, so nine of them fit side by side (the rows and the tooltips carry the full names)
          const HEAD = { J: ['Joke', 'Espri'], Q: ['Question', 'Soru'], D: ['Date', 'Date'], C: ['Compl.', 'İltifat'], F: ['Fun fact', 'Fun fact'], S: ['About me', 'Kendinden'], O: ['Opinion', 'Fikir'], A: ['Answer', 'Cevap'], R: ['React.', 'Tepki'] };
          const wrap = document.createElement('div'); wrap.className = 'scrollx'; body.appendChild(wrap);
          h.heatTable(wrap, keys.map((k) => short[k] || k), keys.map((k) => (HEAD[k] ? tt(HEAD[k][0], HEAD[k][1]) : short[k] || k)),
            (i, j) => ({ v: sty.matrix[idx[i]][idx[j]], n: sty.matrix[idx[i]][idx[j]], tip: '<b>' + tt('You: ', 'Sen: ') + esc(short[keys[i]] || keys[i]) + '</b><br>' + tt('machine: ', 'makine: ') + esc(short[keys[j]] || keys[j]) + '<br>' + sty.matrix[idx[i]][idx[j]] + tt(' comments', ' yorum') }),
            { cw: 46, ch: 26, lw: 140 });
        }
      });
    }
    function ordinal(n) { return HA.ord(n); }

    /* ================================================================== C. What Hinge keeps */
    const gC = group(tt('C · What Hinge keeps', "C · Hinge'in elinde ne var"));

    // (12) rows per table
    safe(gC, tt('Rows in your export', "Export'undaki satırlar"), () => {
      const entries = Object.entries(D.counts || {}).filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]);
      if (!entries.length) return;
      const total = entries.reduce((s, e) => s + e[1], 0);
      const body = card(gC, tt('Rows in your export', "Export'undaki satırlar") + ' · ' + fmt(total), '', '');
      const t = document.createElement('div'); t.style.width = '520px'; t.style.maxWidth = '100%'; body.appendChild(t);
      h.hbars(t, entries.slice(0, 12).map((e) => ({ label: nice(e[0]), v: e[1] })), { color: 'var(--s3)' });
    });

    // (13) app activity
    safe(gC, tt('App activity log', 'Uygulama etkinlik kaydı'), () => {
      if (!X.requests && !X.snapshots && !X.paywall) return;
      const body = card(gC, tt('App activity log', 'Uygulama etkinlik kaydı'), '', '');
      const rows = [];
      if (X.requests) rows.push([tt('Requests', 'İstek'), fmt(X.requests)], [tt('Days active', 'Aktif gün'), fmt(X.days)], [tt('Active, no swipe', 'Aktif, swipe yok'), fmt(X.noSwipeDays), tt('days', 'gün')], [tt('Distinct IPs', 'Farklı IP'), fmt(X.ips)], [tt('IP switches', 'IP değişimi'), fmt(X.ipSwitches)]);
      rows.push([tt('Paywall actions', 'Paywall işlemi'), fmt(X.paywall)], [tt('Profile snapshots', 'Profil kaydı'), fmt(X.snapshots)]);
      body.insertAdjacentHTML('beforeend', tiles(rows));
    });

    // (14) disclosure gap
    safe(gC, tt('The disclosure gap', 'Beyan açığı'), () => {
      const ds = X.disclosure, tot = ds.processed.length + ds.empty.length;
      if (!tot) return;
      const geo = ds.empty.some((n) => /geoloc/i.test(n)), net = ds.empty.some((n) => /network/i.test(n));
      const facts = [];
      if (geo && X.locSnapshots) facts.push(tt(fmt(X.locSnapshots) + ' profile snapshots with location fields', 'konum alanları olan ' + fmt(X.locSnapshots) + ' profil kaydı'));
      if (net && X.requests) facts.push(tt(fmt(X.requests) + ' network requests', fmt(X.requests) + ' ağ isteği'));
      const what = [geo ? tt('geolocation', 'konum') : '', net ? tt('network activity', 'ağ etkinliği') : ''].filter(Boolean).join(tt(' or ', ' ya da '));
      const lead = facts.length
        ? tt('The disclosure lists nothing for ' + what + ', yet the export contains ' + facts.join(' and ') + '.', 'Beyanda ' + what + ' için hiçbir şey listelenmemiş, ama export\'ta ' + facts.join(' ve ') + ' var.')
        : tt('Hinge’s own disclosure declares ' + ds.processed.length + ' of ' + tot + ' data categories as processed and ' + ds.empty.length + ' as empty.',
          'Hinge\'in kendi beyanında ' + tot + ' veri kategorisinin ' + ds.processed.length + ' tanesi işleniyor, ' + ds.empty.length + ' tanesi boş.');
      const body = card(gC, tt('The disclosure gap', 'Beyan açığı'), esc(lead),
        tt('The CCPA report in the export against the export itself. The two may define the categories differently: a question, not a verdict.',
          'Export\'taki CCPA raporu ile export\'un kendisinin karşılaştırması. İkisi kategorileri farklı tanımlıyor olabilir: bu bir soru, hüküm değil.'));
      body.insertAdjacentHTML('beforeend', tiles([[tt('Declared processed', 'İşlendiği beyan edilen'), String(ds.processed.length), tt('of ' + tot + ' categories', 'toplam ' + tot + ' kategori')], [tt('Declared empty', 'Boş beyan edilen'), String(ds.empty.length), '']]));
      if (ds.empty.length) body.insertAdjacentHTML('beforeend', '<div style="display:flex;flex-wrap:wrap;gap:6px">' + ds.empty.map((n) => '<span class="chip">' + esc(n) + '</span>').join('') + '</div>');
    });

    // (15) what's missing
    safe(gC, tt('Not in the export', "Export'ta olmayanlar"), () => {
      const body = card(gC, tt('Not in the export', "Export'ta olmayanlar"), '',
        tt('Bruch & Newman (2018) rank desirability from who contacts whom, which needs both sides of every exchange. It cannot be rebuilt from one person’s export.',
          'Bruch & Newman (2018) çekiciliği kimin kime yazdığına bakarak sıralıyor; bunun için her yazışmanın iki tarafı da gerekir. Tek kişinin export\'undan yeniden kurulamaz.'));
      body.insertAdjacentHTML('beforeend', '<div style="display:flex;flex-wrap:wrap;gap:6px">' +
        [tt('Likes you received', "Sana gelen like'lar"), tt('Your match list', 'Eşleşme listen'), tt('Their messages', 'Karşı tarafın mesajları'), tt('Any desirability score', 'Herhangi bir çekicilik puanı')].map((x) => '<span class="chip">' + esc(x) + '</span>').join('') + '</div>');
    });
  }

  HA.extras = { render };
})();

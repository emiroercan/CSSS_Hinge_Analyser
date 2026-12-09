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
  const pc = (x, d) => (x == null || !isFinite(x)) ? '–' : (100 * x).toFixed(d == null ? 0 : d) + '%';
  const pcs = (x) => (x == null || !isFinite(x)) ? '–' : (x > 0 && x < 0.001 ? '<0.1%' : (100 * x).toFixed(x < 0.01 ? 2 : 1) + '%');
  const secs = (s) => (s == null || !isFinite(s)) ? '–' : s < 10 ? s.toFixed(1) + ' s' : s < 100 ? Math.round(s) + ' s' : (s / 60).toFixed(1) + ' min';
  const pval = (p) => (p < 0.001 ? 'p < 0.001' : 'p = ' + p.toFixed(2));
  const r1 = (x) => Math.round(x * 10) / 10;
  const NICE = { app_http_requests: 'network requests', records_of_consent_history: 'consent records', match_skips: 'skips', match_likes: 'likes',
    match_roses: 'roses', match_blocks: 'blocks / unmatches', chat_message: 'chat messages', chat_voice_note: 'voice notes', user: 'profile snapshots',
    user_media: 'photos & videos', profile_prompt_answers: 'prompt answers', ccpa_report: 'disclosure rows', store_subscription_purchases: 'subscriptions',
    store_boost_purchases: 'boosts', store_a_la_carte_purchases: 'à la carte purchases', email_notification_preferences: 'email preferences' };
  const nice = (k) => NICE[k] || k.replace(/_/g, ' ');

  /* ------------------------------------------------------------------ render */
  function render(ctx) {
    const root = ctx.root;
    if (!root) return;
    root.innerHTML = '';
    const h = ctx.helpers || {};
    const D = ctx.D;
    const esc = h.esc || ((s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])));
    const fmt = h.fmt || ((n) => Number(n).toLocaleString('en-US'));
    const privacy = ctx.privacy || {};
    const NS = 'http://www.w3.org/2000/svg';
    const svg = h.svg || ((w, hh) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 ' + w + ' ' + hh); s.setAttribute('width', '100%'); s.style.maxWidth = w + 'px'; s.style.display = 'block'; return s; });
    const el = h.el || ((tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; });
    const txt = h.txt || ((parent, x, y, s, attrs) => { const t = el('text', Object.assign({ x, y }, attrs || {}), parent); t.textContent = s; return t; });
    const hover = h.hover || (() => {});

    const head = document.createElement('div');
    head.innerHTML = '<h2>Deep dive</h2><p class="sub">The analyses behind the talk: how you swipe, how you write, and what Hinge keeps. ' +
      'Every number comes from your own export, and nothing here shows message text, names, places or addresses.</p>';
    root.appendChild(head);

    if (!D) { head.insertAdjacentHTML('beforeend', '<p class="note">No export loaded.</p>'); return; }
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
    // card(grid, title, lead, note) -> body element (card already attached)
    function card(grid, title, lead, note) {
      const c = document.createElement('div'); c.className = 'card';
      c.innerHTML = '<h3>' + esc(title) + '</h3><p class="sub" style="font-size:16px;color:var(--ink);margin:0 0 12px">' + lead + '</p><div class="cbody"></div>' +
        (note ? '<p class="note" style="margin:10px 0 0">' + note + '</p>' : '');
      grid.appendChild(c);
      return c.querySelector('.cbody');
    }
    function stub(grid, title, msg) {
      const c = document.createElement('div'); c.className = 'card';
      c.innerHTML = '<h3>' + esc(title) + '</h3><p class="note" style="margin:6px 0 0">' + esc(msg) + '</p>';
      grid.appendChild(c);
    }
    const tiles = (rows) => '<div class="tiles" style="margin-bottom:12px;grid-template-columns:repeat(auto-fit,minmax(118px,1fr))">' + rows.map((r) =>
      '<div class="tile"><div class="l">' + esc(r[0]) + '</div><div class="v">' + esc(r[1]) + '</div>' + (r[2] ? '<div class="d">' + esc(r[2]) + '</div>' : '') + '</div>').join('') + '</div>';
    const safe = (grid, title, fn) => { try { fn(); } catch (e) { stub(grid, title, 'Not enough data for this one.'); if (window.console) console.warn('extras:', title, e); } };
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
        el('line', { x1: L, x2: W - R, y1: y, y2: y }, g); txt(s, L - 6, y + 4, Math.round(v * 100) + '%', { 'text-anchor': 'end' });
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
    const gA = group('A · How you swipe');
    if (noSwipes) {
      stub(gA, 'Swiping', 'There are no swipes in this export, so there is nothing to analyse here.');
    } else {
      // (1) decision time
      safe(gA, 'Decision time', () => {
        const d = B.decision, kinds = [['Skip', d.skip], ['Plain like', d.plain], ['Like + comment', d.comment], ['Rose', d.rose]];
        if (d.skip.n < 5) return stub(gA, 'Decision time', 'Not enough timed swipes yet.');
        const med = (k) => (k.n >= 3 ? secs(k.median) : '–');
        let lead = 'A skip takes you a median ' + secs(d.skip.median);
        if (d.plain.n >= 3) lead += ', a plain like ' + secs(d.plain.median);
        if (d.comment.n >= 3) lead += ', a like with a comment ' + secs(d.comment.median) + ' (' + r1(d.comment.median / d.skip.median) + '× a skip)';
        const body = card(gA, 'Decision time', esc(lead) + '.',
          'Seconds since your previous swipe in the same session (gap ≤ ' + B.sessions.gapMin + ' min). First swipes of a session and sub-second ones are dropped.');
        body.insertAdjacentHTML('beforeend', tiles(kinds.map(([n, k]) => [n, med(k), 'n = ' + fmt(k.n)])));
        const likes = [].concat(d.plain.values, d.comment.values, d.rose.values);
        if (likes.length >= 5) {
          const edges = [0, 2, 4, 8, 16, 32, 64, 128, Infinity], labels = ['<2', '2–4', '4–8', '8–16', '16–32', '32–64', '64–128', '128+'];
          const share = (vals) => labels.map((_, i) => vals.filter((v) => v >= edges[i] && v < edges[i + 1]).length / (vals.length || 1));
          body.insertAdjacentHTML('beforeend', legend([['var(--muted-series)', 'Skips'], ['var(--s1)', 'Likes (all kinds)']]));
          dualHist(body, labels, share(d.skip.values), share(likes), 'var(--muted-series)', 'var(--s1)', 'Skips', 'Likes', 's');
        }
      });

      // (2) pickier within a session
      safe(gA, 'Pickier as a session goes on?', () => {
        const bins = (B.fatigue || []).filter((b) => b.n >= 30);
        if (bins.length < 2) return stub(gA, 'Pickier as a session goes on?', 'Not enough long sessions to compare.');
        const a = bins[0], z = bins[bins.length - 1];
        const verdict = z.hi < a.lo ? 'you do get pickier' : a.hi < z.lo ? 'you actually get less picky' : 'no clear change';
        const body = card(gA, 'Pickier as a session goes on?',
          'You like ' + pc(a.p, 1) + ' of profiles in swipes ' + esc(a.label) + ' of a session and ' + pc(z.p, 1) + ' at ' + esc(z.label) + ' — ' + verdict + '.',
          'Like rate by position in a session (a session ends after a 10-minute pause). Bins with fewer than 30 swipes are left out.');
        columnsOf(body, bins.map((b) => ({ label: b.label, v: Math.round(b.p * 1000) / 10, tip: '<b>Swipes ' + esc(b.label) + '</b><br>' + pc(b.p, 1) + ' liked (95% ' + pc(b.lo) + '–' + pc(b.hi) + ')<br>n = ' + fmt(b.n) })),
          { h: 200, yFmt: (v) => v + '%' });
      });

      // (3) hot hand
      safe(gA, 'Hot hand', () => {
        const hh = B.hotHand;
        if (!hh) return stub(gA, 'Hot hand', 'Not enough back-to-back swipes.');
        const sig = hh.p <= 0.05;
        const lead = 'After a like you like the next profile ' + pc(hh.afterLike.p, 1) + ' of the time, after a skip ' + pc(hh.afterSkip.p, 1) + ' — ' +
          (sig ? 'a real difference' : 'no real effect') + ' (' + pval(hh.p) + ').';
        const body = card(gA, 'Hot hand', esc(lead),
          'Permutation test: ' + fmt(hh.reps) + ' shuffles of ' + fmt(hh.pairs) + ' consecutive pairs within sessions.');
        columnsOf(body, [
          { label: 'after a skip', v: Math.round(hh.afterSkip.p * 1000) / 10, color: 'var(--muted-series)', tip: '<b>After a skip</b><br>' + pc(hh.afterSkip.p, 1) + ' liked<br>n = ' + fmt(hh.afterSkip.n) },
          { label: 'after a like', v: Math.round(hh.afterLike.p * 1000) / 10, color: 'var(--s1)', tip: '<b>After a like</b><br>' + pc(hh.afterLike.p, 1) + ' liked<br>n = ' + fmt(hh.afterLike.n) }],
          { h: 180, yFmt: (v) => v + '%' });
      });

      // (4) daily limit and paying (money toggle)
      safe(gA, 'The daily limit and paying', () => {
        const ttl = 'The daily limit and paying';
        if (!privacy.money) return stub(gA, ttl, 'Hidden by your privacy settings (money).');
        const dly = B.daily, cap = dly && dly.cap, sub = dly && dly.subs;
        if (!dly || !dly.hist.length) return stub(gA, ttl, 'Not enough days with likes.');
        let lead = cap ? 'Your likes per day top out at ' + cap.value + ' on ' + cap.days + ' days — the daily limit, most likely' : 'You have no clear daily like limit';
        if (sub && sub.paid.days >= 3 && sub.free.days >= 3) lead += '; on subscribed days you like ' + r1(sub.paid.likesPerDay) + ' a day, on free days ' + r1(sub.free.likesPerDay);
        const body = card(gA, ttl, esc(lead) + '.', 'Days with at least one like. A cap is a value reached on several days that is almost never exceeded' + (cap && cap.basis ? ' (found on ' + esc(cap.basis) + ')' : '') + '.');
        if (sub && sub.paid.days >= 3 && sub.free.days >= 3) {
          body.insertAdjacentHTML('beforeend', tiles([
            ['Paid days', fmt(sub.paid.days), r1(sub.paid.likesPerDay) + ' likes/day · rate ' + pc(sub.paid.rate.p, 1)],
            ['Free days', fmt(sub.free.days), r1(sub.free.likesPerDay) + ' likes/day · rate ' + pc(sub.free.rate.p, 1)]]));
        }
        const byN = {}; dly.hist.forEach((x) => { byN[x.likes] = x.days; });
        const maxL = Math.max.apply(null, dly.hist.map((x) => x.likes)), data = [];
        for (let i = 1; i <= maxL; i++) data.push({ label: String(i), v: byN[i] || 0, color: cap && i === cap.value ? 'var(--s2)' : undefined,
          tip: '<b>' + i + ' likes in a day</b><br>' + fmt(byN[i] || 0) + ' days' });
        columnsOf(body, data, { h: 190, labelEvery: maxL > 20 ? 5 : maxL > 12 ? 2 : 1 });
      });

      // (5) 37% rule
      safe(gA, 'The 37% rule', () => {
        const sp = B.stopping && B.stopping.sims && B.stopping.sims[0];
        if (!sp || sp.N < 20) return stub(gA, 'The 37% rule', 'Too few profiles to illustrate it.');
        const fd = h.fdate || ((x) => x);
        const body = card(gA, 'The 37% rule (for fun)',
          'With your ' + fmt(sp.N) + ' profiles, the secretary-problem rule says: look at the first ' + fmt(sp.k) + ' (until ' + esc(fd(sp.cutoffDate)) + '), then take the first one better than all of those.',
          'Illustration only: you never ranked these profiles, and dating is not a one-shot choice. Simulated ' + fmt(sp.trials) + ' random rankings.');
        body.insertAdjacentHTML('beforeend', tiles([['Chance the rule finds the very best', pc(sp.successRule), 'close to 1/e ≈ 37%'], ['Picking at random', pcs(sp.successRandom), '1 in ' + fmt(sp.N)]]));
        const W = 560, s = svg(W, 52), x1 = 8 + (W - 16) * sp.k / sp.N;
        el('path', { d: 'M8,14h' + (x1 - 8) + 'v22h-' + (x1 - 8) + 'z', fill: 'var(--muted-series)' }, s);
        el('path', { d: 'M' + x1 + ',14h' + (W - 8 - x1) + 'v22h-' + (W - 8 - x1) + 'z', fill: 'var(--s1)' }, s);
        txt(s, 8 + (x1 - 8) / 2, 30, 'look only', { 'text-anchor': 'middle', style: 'fill:#fff;font-size:12px' }).style.fill = '#0b0b0b';
        txt(s, x1 + (W - 8 - x1) / 2, 30, 'then leap', { 'text-anchor': 'middle' }).style.fill = '#fff';
        txt(s, 8, 48, 'first profile', {}); txt(s, W - 8, 48, 'last', { 'text-anchor': 'end' });
        body.appendChild(s);
      });
    }

    /* ================================================================== B. How you write */
    const gB = group('B · How you write');
    const hasMsgs = T && T.nText >= 5;
    if (!hasMsgs) {
      stub(gB, 'Writing', 'There are too few chat messages in this export for these analyses.');
    } else {
      // (6) vs the paper
      safe(gB, 'You vs the paper', () => {
        const rows = [{ label: 'You · words per message', v: T.medianWords, color: 'var(--s1)' }, { label: 'Paper · words per message', v: 8, color: 'var(--muted-series)' }];
        let lead = 'Your median message is ' + T.medianWords + ' words, against 8 in the paper';
        if (T.medianPerChat != null && T.nChats >= 3) {
          rows.push({ label: 'You · messages per chat', v: T.medianPerChat, color: 'var(--s1)' }, { label: 'Paper · per person', v: 4.5, color: 'var(--muted-series)', tip: '<b>Paper</b><br>median 4 (women) to 5 (men) per conversation' });
          lead += ', and you send a median ' + T.medianPerChat + ' messages per chat, against 4–5 per person';
        }
        const body = card(gB, 'You vs the paper', esc(lead) + '.',
          'Your export holds only the messages you sent, so only your side is compared (Zhang & Yasseri, ~2.1M conversations on another app).');
        const t = document.createElement('div'); t.style.width = '520px'; t.style.maxWidth = '100%'; body.appendChild(t); h.hbars(t, rows);
      });

      // (7) effort over a conversation
      safe(gB, 'Effort over a conversation', () => {
        const bp = ((T.decay && T.decay.byPos) || []).filter((b) => b.n >= 10);
        if (bp.length < 2) return stub(gB, 'Effort over a conversation', 'Not enough long chats.');
        const a = bp[0], z = bp[bp.length - 1];
        const body = card(gB, 'Effort over a conversation',
          'Your messages average ' + r1(a.mean) + ' words at the ' + esc(a.label) + ' message and ' + r1(z.mean) + ' by the ' + esc(z.label) + '.',
          'Mean words per message by its position in the chat. Positions with fewer than 10 messages are left out.');
        columnsOf(body, bp.map((b) => ({ label: b.label, v: r1(b.mean), tip: '<b>' + esc(b.label) + ' message</b><br>' + r1(b.mean) + ' words on average<br>n = ' + fmt(b.n) })), { h: 190 });
      });

      // (8) Turkish letters dropped
      safe(gB, 'Turkish letters dropped', () => {
        const dc = N.lang && N.lang.diacritics;
        if (!dc) return;
        const sides = [['Like comments', dc.comments], ['Chats', dc.messages]].filter((s) => s[1] && s[1].need >= 10);
        if (!sides.length) return; // user writes (almost) no Turkish: skip
        const lead = sides.length === 2
          ? 'When a Turkish word needs ç, ğ, ı, ö, ş or ü, you leave it out ' + pc(sides[0][1].rate) + ' of the time in comments and ' + pc(sides[1][1].rate) + ' in chats.'
          : 'When a Turkish word needs ç, ğ, ı, ö, ş or ü, you leave it out ' + pc(sides[0][1].rate) + ' of the time in ' + sides[0][0].toLowerCase() + '.';
        const body = card(gB, 'Turkish letters dropped', esc(lead),
          'Share of words that should carry a special letter but are typed in plain ASCII (cok, guzel). Dictionary-based, so approximate.');
        columnsOf(body, sides.map((s) => ({ label: s[0], v: Math.round(s[1].rate * 100), color: s[0] === 'Chats' ? 'var(--s2)' : 'var(--s1)',
          tip: '<b>' + esc(s[0]) + '</b><br>' + fmt(s[1].dropped) + ' of ' + fmt(s[1].need) + ' words' })), { h: 170, yFmt: (v) => v + '%' });
      });

      // (9) last words
      safe(gB, 'Last words', () => {
        const L = T.last;
        if (!L || L.nDead < 5) return;
        const lastQ = L.lastQLike, rate = L.lastQLikeRate, base = L.overallQLikeRate;
        const body = card(gB, 'Last words',
          lead9(L, rate, base),
          'Chats that went quiet for 14+ days; “question” = a question mark or a question word. You only see your own side of the ending.');
        columnsOf(body, [
          { label: 'last message of a chat', v: Math.round(rate * 1000) / 10, color: 'var(--s2)', tip: '<b>Last message you sent</b><br>' + fmt(lastQ) + ' of ' + fmt(L.nDead) + ' were questions' },
          { label: 'any message', v: Math.round(base * 1000) / 10, color: 'var(--muted-series)', tip: '<b>All your messages</b><br>' + pc(base, 1) + ' are questions' }],
          { h: 170, yFmt: (v) => v + '%' });
      });
      function lead9(L, rate, base) {
        return esc('Of ' + L.nDead + ' chats that went quiet, ' + pc(rate) + ' ended on a question from you — against ' + pc(base) + ' of all your messages being questions.');
      }

      // (10) moving off the app
      safe(gB, 'Moving off the app', () => {
        const hd = T.handoff;
        if (!hd || !T.nChats) return;
        if (!hd.nChats) return stub(gB, 'Moving off the app', 'No chat in this export moves to Instagram or a phone number.');
        const kinds = Object.entries(hd.kinds || {}).map(([k, n]) => n + ' ' + k).join(', ');
        const body = card(gB, 'Moving off the app',
          fmt(hd.nChats) + ' of ' + fmt(T.nChats) + ' chats (' + pc(hd.share) + ') move to ' + esc(kinds.replace(/\d+ /g, '').replace(/, /g, ' / ') || 'another app') +
          ', typically at your ' + ordinal(Math.round(hd.medianPos)) + ' message' + (hd.lastShare >= 0.5 ? ', mostly at the very end' : '') + '.',
          'Detected by pattern (handle or number shared), never shown. The paper: phone numbers in 19% of mutual chats, around message 22–27.');
        body.insertAdjacentHTML('beforeend', tiles([['Chats with a hand-off', fmt(hd.nChats), pc(hd.share) + ' of all chats'], ['Median position', ordinal(Math.round(hd.medianPos)), 'message of the chat'], ['In the last 2 messages', pc(hd.lastShare), 'of hand-offs']]));
        const W = 560, s = svg(W, 64), L0 = 16, R0 = W - 16;
        el('line', { x1: L0, x2: R0, y1: 28, y2: 28, stroke: 'var(--line)', 'stroke-width': 2 }, s);
        hd.items.forEach((it, i) => {
          const c = el('circle', { cx: L0 + (R0 - L0) * Math.max(0, Math.min(1, it.rel)), cy: 28 + ((i % 3) - 1) * 9, r: 6, fill: 'var(--s1)', opacity: 0.8, stroke: 'var(--surface)', 'stroke-width': 1.5 }, s);
          hover(c, '<b>Message ' + it.pos + ' of ' + it.total + '</b><br>' + esc(it.kind || ''));
        });
        txt(s, L0, 58, 'start of chat'); txt(s, R0, 58, 'end of chat', { 'text-anchor': 'end' });
        body.appendChild(s);
      });

      // (11) machine vs hand labels
      safe(gB, 'Machine vs hand labels', () => {
        const V = validation(D, N, ctx.labels);
        if (!V || !V.n) return;
        const part = (k) => (V[k] && V[k].n ? V[k] : null);
        const ts = [['Style', 'style'], ['Topic', 'topic'], ['Language', 'lang']].filter((x) => part(x[1]));
        const sty = part('style');
        const body = card(gB, 'Machine vs hand labels',
          sty ? 'On the ' + fmt(V.n) + ' comments you labelled by hand, the automatic rules agree on style ' + pc(sty.acc) + ' of the time (κ = ' + (sty.kappa == null ? '–' : sty.kappa.toFixed(2)) + ').'
              : 'The automatic labels were compared with your ' + fmt(V.n) + ' hand labels.',
          'κ is agreement beyond chance; “baseline” is the score of always guessing the most common hand label. Rows = your label, columns = the machine’s.');
        body.insertAdjacentHTML('beforeend', tiles(ts.map(([name, k]) => [name + ' agreement', pc(V[k].acc), 'κ ' + (V[k].kappa == null ? '–' : V[k].kappa.toFixed(2)) + ' · baseline ' + pc(V[k].baseline && V[k].baseline.acc)])));
        if (sty && sty.matrix) {
          const keys = sty.keys.filter((k, i) => sty.matrix[i].some((x) => x > 0) || sty.matrix.some((r) => r[i] > 0));
          const idx = keys.map((k) => sty.keys.indexOf(k)), short = (HA.nlp && HA.nlp.STYLE_SHORT) || {};
          const wrap = document.createElement('div'); wrap.className = 'scrollx'; body.appendChild(wrap);
          h.heatTable(wrap, keys.map((k) => short[k] || k), keys.map((k) => short[k] || k),
            (i, j) => ({ v: sty.matrix[idx[i]][idx[j]], n: sty.matrix[idx[i]][idx[j]], tip: '<b>You: ' + esc(short[keys[i]] || keys[i]) + '</b><br>machine: ' + esc(short[keys[j]] || keys[j]) + '<br>' + sty.matrix[idx[i]][idx[j]] + ' comments' }),
            { cw: 48, ch: 26, lw: 100 });
        }
      });
    }
    function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

    /* ================================================================== C. What Hinge keeps */
    const gC = group('C · What Hinge keeps');

    // (12) rows per table
    safe(gC, 'Rows per table', () => {
      const entries = Object.entries(D.counts || {}).filter((e) => e[1] > 0).sort((a, b) => b[1] - a[1]);
      if (!entries.length) return;
      const total = entries.reduce((s, e) => s + e[1], 0), top = entries[0];
      const body = card(gC, 'Rows per table',
        'Your export holds ' + fmt(total) + ' rows in ' + entries.length + ' tables, and ' + pc(top[1] / total) + ' of them are ' + esc(nice(top[0])) + '.',
        entries.length > 12 ? 'Twelve biggest of ' + entries.length + ' non-empty tables.' : '');
      const t = document.createElement('div'); t.style.width = '520px'; t.style.maxWidth = '100%'; body.appendChild(t);
      h.hbars(t, entries.slice(0, 12).map((e) => ({ label: nice(e[0]), v: e[1] })), { color: 'var(--s3)', total });
    });

    // (13) app activity
    safe(gC, 'App activity', () => {
      if (!X.requests && !X.snapshots && !X.paywall) return;
      const lead = X.requests
        ? 'Hinge logged ' + fmt(X.requests) + ' requests from your phone over ' + fmt(X.days) + ' days' + (X.noSwipeDays ? ', and on ' + fmt(X.noSwipeDays) + ' of them you opened the app without swiping once' : '') + '.'
        : 'The export has no network log, but it keeps ' + fmt(X.snapshots) + ' snapshots of your profile.';
      const body = card(gC, 'App activity', esc(lead), 'Only counts are shown; the addresses themselves are never displayed.');
      const rows = [];
      if (X.requests) rows.push(['Requests', fmt(X.requests)], ['Days active', fmt(X.days)], ['Opened, no swipe', fmt(X.noSwipeDays), 'days'], ['Distinct IPs', fmt(X.ips)], ['IP switches', fmt(X.ipSwitches), 'between requests']);
      rows.push(['Paywall actions', fmt(X.paywall)], ['Profile snapshots', fmt(X.snapshots)]);
      body.insertAdjacentHTML('beforeend', tiles(rows));
    });

    // (14) disclosure gap
    safe(gC, 'The disclosure gap', () => {
      const ds = X.disclosure, tot = ds.processed.length + ds.empty.length;
      if (!tot) return;
      const geo = ds.empty.some((n) => /geoloc/i.test(n)), net = ds.empty.some((n) => /network/i.test(n));
      const facts = [];
      if (geo && X.locSnapshots) facts.push(fmt(X.locSnapshots) + ' profile snapshots with location fields');
      if (net && X.requests) facts.push(fmt(X.requests) + ' network requests');
      const what = [geo ? 'geolocation' : '', net ? 'network activity' : ''].filter(Boolean).join(' or ');
      const lead = facts.length
        ? 'The disclosure lists nothing for ' + what + ', yet the export contains ' + facts.join(' and ') + '.'
        : 'Hinge’s own disclosure declares ' + ds.processed.length + ' of ' + tot + ' data categories as processed and ' + ds.empty.length + ' as empty.';
      const body = card(gC, 'The disclosure gap', esc(lead),
        'Compares the CCPA report with the data export. The two documents may use the categories differently, so read it as a question, not a verdict.');
      body.insertAdjacentHTML('beforeend', tiles([['Declared as processed', String(ds.processed.length), 'of ' + tot + ' categories'], ['Declared empty', String(ds.empty.length), 'of ' + tot + ' categories']]));
      if (ds.empty.length) body.insertAdjacentHTML('beforeend', '<div style="display:flex;flex-wrap:wrap;gap:6px">' + ds.empty.map((n) => '<span class="chip">' + esc(n) + '</span>').join('') + '</div>');
    });

    // (15) what's missing
    safe(gC, 'What the export leaves out', () => {
      const n = (D.swipes || []).length;
      const body = card(gC, 'What the export leaves out',
        'Hinge sees the whole graph; you get one side of it' + (n ? ' — your ' + fmt(n) + ' swipes and nothing about who swiped on you' : '') + '.',
        'Bruch & Newman (2018) rank people by who contacts whom, which needs everyone’s side. A desirability score cannot be rebuilt from this export.');
      const items = [['Likes you received', 'not in the export'], ['Your match list', 'only chats you wrote in'], ['Their messages', 'only your sent side'], ['A desirability score', 'Hinge keeps it internal']];
      body.insertAdjacentHTML('beforeend', '<div class="tiles" style="margin-bottom:0">' + items.map((i) =>
        '<div class="tile"><div class="l">' + esc(i[0]) + '</div><div class="d" style="font-size:13px;margin-top:4px">' + esc(i[1]) + '</div></div>').join('') + '</div>');
    });
  }

  HA.extras = { render };
})();

/* HA.behaviour.compute(D) -> B   (pure, deterministic, no DOM; seeded RNG for all randomness)
 *
 * B = {
 *   empty: bool,                       // no swipes at all
 *   n: {seen, liked, likes, roses, skips, comments, chats, blocks, sessions, days},
 *   likeRate: Prop, commentRate: Prop, // Prop = {k, n, p, lo, hi}  (Wilson 95%)
 *   span: {first: 'YYYY-MM-DD', last, days},
 *   sessions: {list:[{i0, i1, n, likes, startMs, endMs, durS, date}], count, gapMin:10, medianSize, biggest},
 *   decision: { instant, noPrev,       // counts of swipes dropped
 *     skip|plain|comment|rose: {n, median, q1, q3, values:[seconds]},
 *     skipUnder2s: Prop, ratioCommentToSkip },
 *   funnel: [{key,label,value,note}],  // seen > liked > comment > chats > >=10 msgs > >3 days
 *   fatigue: [{label, n, k, p, lo, hi}], fatigueDrop: pp difference first bin - last bin with n>=30 (fraction) | null
 *   hotHand: {afterLike: Prop, afterSkip: Prop, diff, diffLo, diffHi, p, reps, pairs} | null
 *   monthly: [{month, n, k, p, lo, hi, faint}], monthlyMinN: 30, monthlyDrift: {first, last, ...} | null
 *   daily: { hist:[{likes, days}], perDay:{date: likes}, cap: {value, days, above, minCandidate} | null,
 *            subs: {periods:[{startMs,endMs,days}], paid:Group, free:Group} | null }   // Group = {days, swipes, sent, likes, rate:Prop, likesPerDay, capDays}
 *   when: { swipes:[7][24], rate:[7][24], n:[7][24], calendar:{date: n}, streak:{len,start,end}, weekdays:[...] },
 *   stopping: { N:{swipes, sessions}, sims:[{label, N, k, trials, successRule, successRandom, cutoffDate, cutoffIndex}], e: Math.E, firstDate, lastDate },
 *   chats: { n, counts:[own msgs per chat], median, mean, shareOne, shareTwo, shareGE10, hist:[{label,value}],
 *            spans:[days], medianSpanDays, medianSpanDaysMulti, survival:[[days, share]], aliveAt:{'1':Prop,'3':Prop,'7':Prop},
 *            rates:[msgs/day], medianRate, likeBacks:{k,n}, unmatched:{chats, blocks}, ge10, gt3d,
 *            list:[{n, first, last, firstMs, lastMs, count, spanDays, likeBack, unmatched}] },   // list is for the 'matches' toggle only
 *   standouts: [{id, score, text}],     // top 3 chosen automatically
 *   crowd: {seen, likeRate, commentRate, chats, medSkipS, medPlainLikeS, medCommentLikeS, medMsgsPerChat, hotHandDiff, fatigueDrop}
 * }
 */
(function () {
  const HA = window.HA = window.HA || {};

  function wilson(k, n) {
    if (!n) return { k: 0, n: 0, p: NaN, lo: NaN, hi: NaN };
    const z = 1.959964, p = k / n, z2 = z * z;
    const den = 1 + z2 / n;
    const c = (p + z2 / (2 * n)) / den;
    const h = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / den;
    return { k, n, p, lo: Math.max(0, c - h), hi: Math.min(1, c + h) };
  }
  function quantile(arr, q) {
    if (!arr.length) return NaN;
    const a = Float64Array.from(arr).sort();
    const pos = (a.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return a[lo] + (a[hi] - a[lo]) * (pos - lo);
  }
  function summ(arr) {
    return { n: arr.length, median: quantile(arr, 0.5), q1: quantile(arr, 0.25), q3: quantile(arr, 0.75), values: arr };
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function dayNum(s) { const p = s.split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); }
  function r(x, d) { if (x === null || !isFinite(x)) return null; const f = Math.pow(10, d); return Math.round(x * f) / f; }
  const MIN = 60000, DAY = 864e5;

  function compute(D) {
    const sw = D.swipes || [], chats = D.chats || [], blocks = D.blocks || [];
    const sent = D.sent || [];
    const B = { empty: sw.length === 0 };
    const nLikes = sw.filter(s => s.a === 'L').length, nRoses = sw.filter(s => s.a === 'R').length;
    const nSkips = sw.length - nLikes - nRoses;
    const liked = nLikes + nRoses;
    const nComments = (D.comments || []).length;
    B.n = { seen: sw.length, liked, likes: nLikes, roses: nRoses, skips: nSkips, comments: nComments,
            chats: chats.length, blocks: blocks.length };
    B.likeRate = wilson(liked, sw.length);
    B.commentRate = wilson(nComments, liked);

    /* ---- sessions ---- */
    const sessions = [];
    const sessOf = new Int32Array(sw.length), posIn = new Int32Array(sw.length);
    for (let i = 0; i < sw.length; i++) {
      if (i === 0 || sw[i].ms - sw[i - 1].ms > 10 * MIN) {
        sessions.push({ i0: i, i1: i, n: 0, likes: 0, startMs: sw[i].ms, endMs: sw[i].ms, date: sw[i].date });
      }
      const s = sessions[sessions.length - 1];
      s.i1 = i; s.n++; s.endMs = sw[i].ms; if (sw[i].a !== 'S') s.likes++;
      sessOf[i] = sessions.length - 1; posIn[i] = s.n;
    }
    sessions.forEach(s => { s.durS = (s.endMs - s.startMs) / 1000; });
    let biggest = null;
    sessions.forEach(s => { if (!biggest || s.n > biggest.n) biggest = s; });
    B.sessions = { list: sessions, count: sessions.length, gapMin: 10,
                   medianSize: sessions.length ? quantile(sessions.map(s => s.n), 0.5) : NaN, biggest };
    B.n.sessions = sessions.length;

    const dayKeys = {};
    sw.forEach(s => { dayKeys[s.date] = (dayKeys[s.date] || 0) + 1; });
    const days = Object.keys(dayKeys).sort();
    B.n.days = days.length;
    B.span = { first: days[0] || null, last: days[days.length - 1] || null,
               days: days.length ? dayNum(days[days.length - 1]) - dayNum(days[0]) + 1 : 0 };

    /* ---- decision time ---- */
    const dsk = [], dpl = [], dcm = [], dro = [];
    let instant = 0, noPrev = 0;
    for (let i = 0; i < sw.length; i++) {
      if (posIn[i] === 1) { noPrev++; continue; }
      const dt = (sw[i].ms - sw[i - 1].ms) / 1000;
      if (dt < 0.5) { instant++; continue; }
      const s = sw[i];
      if (s.a === 'S') dsk.push(dt);
      else if (s.a === 'R') dro.push(dt);
      else if ((s.comment || '').trim()) dcm.push(dt);
      else dpl.push(dt);
    }
    const dec = { instant, noPrev, skip: summ(dsk), plain: summ(dpl), comment: summ(dcm), rose: summ(dro) };
    dec.skipUnder2s = wilson(dsk.filter(x => x < 2).length, dsk.length);
    dec.ratioCommentToSkip = dec.skip.median > 0 ? dec.comment.median / dec.skip.median : NaN;
    B.decision = dec;

    /* ---- chats basics (needed for funnel) ---- */
    const chatInfo = chats.map(c => {
      const firstMs = c.msgs.length ? c.msgs[0].ms : (c.first ? +c.first : 0);
      const lastMs = c.msgs.length ? c.msgs[c.msgs.length - 1].ms : (c.last ? +c.last : firstMs);
      return { n: c.n, firstMs, lastMs, count: c.msgs.length, spanDays: (lastMs - firstMs) / DAY };
    });
    const ge10 = chatInfo.filter(c => c.count >= 10).length;
    const gt3d = chatInfo.filter(c => c.spanDays > 3).length;
    B.funnel = [
      { key: 'seen', label: 'Profiles seen', value: sw.length, note: 'every like, rose and skip in the export' },
      { key: 'liked', label: 'Liked (likes + roses)', value: liked },
      { key: 'comment', label: 'Liked with a comment', value: nComments },
      { key: 'chats', label: 'Conversations', value: chats.length, note: 'includes people who liked you first; the export has no match list' },
      { key: 'ge10', label: 'You sent 10+ messages', value: ge10 },
      { key: 'gt3d', label: 'Lasted more than 3 days', value: gt3d, note: 'first to last message you sent' }
    ];

    /* ---- fatigue ---- */
    const edges = [[1, 10, '1–10'], [11, 20, '11–20'], [21, 30, '21–30'], [31, 40, '31–40'], [41, 50, '41–50'], [51, 1e9, '51+']];
    B.fatigue = edges.map(e => {
      let n = 0, k = 0;
      for (let i = 0; i < sw.length; i++) if (posIn[i] >= e[0] && posIn[i] <= e[1]) { n++; if (sw[i].a !== 'S') k++; }
      return Object.assign({ label: e[2] }, wilson(k, n));
    });
    const okBins = B.fatigue.filter(b => b.n >= 30);
    B.fatigueDrop = okBins.length >= 2 ? okBins[0].p - okBins[okBins.length - 1].p : null;

    /* ---- hot hand ---- */
    B.hotHand = null;
    if (sw.length > 50) {
      const L = new Uint8Array(sw.length), starts = [];
      for (let i = 0; i < sw.length; i++) L[i] = sw[i].a === 'S' ? 0 : 1;
      sessions.forEach(s => { if (s.n >= 2) starts.push([s.i0, s.i1]); });
      const stat = function () {
        let ll = 0, l = 0, sl = 0, s = 0;
        for (const [a, b] of starts) for (let i = a + 1; i <= b; i++) {
          if (L[i - 1]) { l++; ll += L[i]; } else { s++; sl += L[i]; }
        }
        return [ll, l, sl, s];
      };
      const [ll, l, sl, s] = stat();
      if (l >= 20 && s >= 20) {
        const p1 = ll / l, p0 = sl / s, diff = p1 - p0;
        const se = Math.sqrt(p1 * (1 - p1) / l + p0 * (1 - p0) / s);
        const rnd = mulberry32(20261210), reps = 2000;
        let extreme = 0;
        for (let rep = 0; rep < reps; rep++) {
          for (const [a, b] of starts) for (let i = b; i > a; i--) {
            const j = a + Math.floor(rnd() * (i - a + 1)); const t = L[i]; L[i] = L[j]; L[j] = t;
          }
          const [a1, b1, a0, b0] = stat();
          const d = (b1 ? a1 / b1 : 0) - (b0 ? a0 / b0 : 0);
          if (Math.abs(d) >= Math.abs(diff) - 1e-12) extreme++;
        }
        B.hotHand = { afterLike: wilson(ll, l), afterSkip: wilson(sl, s), diff, diffLo: diff - 1.96 * se, diffHi: diff + 1.96 * se,
                      p: (extreme + 1) / (reps + 1), reps, pairs: l + s };
      }
    }

    /* ---- monthly like rate ---- */
    const mm = {};
    sw.forEach(s => { const m = mm[s.month] || (mm[s.month] = { n: 0, k: 0 }); m.n++; if (s.a !== 'S') m.k++; });
    B.monthlyMinN = 30;
    B.monthly = Object.keys(mm).sort().map(m => Object.assign({ month: m, faint: mm[m].n < 30 }, wilson(mm[m].k, mm[m].n)));
    const solid = B.monthly.filter(m => !m.faint);
    B.monthlyDrift = solid.length >= 2 ? { first: solid[0], last: solid[solid.length - 1],
      max: solid.reduce((a, b) => b.p > a.p ? b : a), min: solid.reduce((a, b) => b.p < a.p ? b : a) } : null;

    /* ---- daily likes, cap, subscriptions ---- */
    const perDay = {};
    D.likes.forEach(l => { perDay[l.date] = (perDay[l.date] || 0) + 1; });
    const dayInfo = {}; // per active day
    sw.forEach(s => {
      const d = dayInfo[s.date] || (dayInfo[s.date] = { swipes: 0, sent: 0, firstMs: s.ms });
      d.swipes++; if (s.a !== 'S') d.sent++;
    });
    const hmap = {};
    Object.keys(perDay).forEach(k => { hmap[perDay[k]] = (hmap[perDay[k]] || 0) + 1; });
    const hist = Object.keys(hmap).map(Number).sort((a, b) => a - b).map(k => ({ likes: k, days: hmap[k] }));

    // subscription periods (merged)
    let periods = [];
    const subs = (D.purchases && D.purchases.subs) || [];
    subs.map(s => [s.startMs, s.endMs]).filter(p => isFinite(p[0]) && isFinite(p[1]) && p[1] > p[0]).sort((a, b) => a[0] - b[0])
      .forEach(p => {
        const last = periods[periods.length - 1];
        if (last && p[0] <= last[1]) last[1] = Math.max(last[1], p[1]); else periods.push([p[0], p[1]]);
      });
    const isPaid = ms => periods.some(p => ms >= p[0] && ms < p[1]);
    function pickCap(dates) {
      const c = {};
      dates.forEach(d => { const v = perDay[d] || 0; if (v >= 5) c[v] = (c[v] || 0) + 1; });
      let best = null;
      Object.keys(c).forEach(k => { if (!best || c[k] > c[best] || (c[k] === c[best] && +k > +best)) best = k; });
      return best === null ? null : { value: +best, days: c[best] };
    }
    const activeDays = Object.keys(dayInfo);
    let paidDays = [], freeDays = [];
    activeDays.forEach(d => (periods.length && isPaid(dayInfo[d].firstMs) ? paidDays : freeDays).push(d));
    let capBase = periods.length && freeDays.length >= 20 ? freeDays : activeDays;
    let cap = pickCap(capBase);
    if (cap) cap.above = capBase.filter(d => (perDay[d] || 0) > cap.value).length;
    if (cap) cap.basis = capBase === freeDays && periods.length ? 'free days' : 'all days';
    function group(dl) {
      let swipes = 0, sentN = 0, likesN = 0, capDays = 0;
      dl.forEach(d => { swipes += dayInfo[d].swipes; sentN += dayInfo[d].sent; likesN += perDay[d] || 0; if (cap && (perDay[d] || 0) >= cap.value) capDays++; });
      return { days: dl.length, swipes, sent: sentN, likes: likesN, rate: wilson(sentN, swipes),
               likesPerDay: dl.length ? likesN / dl.length : NaN, capDays };
    }
    B.daily = { hist, perDay, cap, subs: null };
    if (periods.length) {
      B.daily.subs = { periods: periods.map(p => ({ startMs: p[0], endMs: p[1], days: (p[1] - p[0]) / DAY })),
                       paid: group(paidDays), free: group(freeDays) };
    }

    /* ---- when you swipe ---- */
    const mk = () => Array.from({ length: 7 }, () => new Array(24).fill(0));
    const wn = mk(), wk = mk();
    sw.forEach(s => { wn[s.wd][s.h]++; if (s.a !== 'S') wk[s.wd][s.h]++; });
    const wrate = wn.map((row, i) => row.map((n, j) => (n >= 20 ? wk[i][j] / n : null)));
    let streak = { len: 0, start: null, end: null };
    if (days.length) {
      let sLen = 1, sStart = days[0];
      for (let i = 0; i < days.length; i++) {
        if (i > 0) { if (dayNum(days[i]) - dayNum(days[i - 1]) === 1) sLen++; else { sLen = 1; sStart = days[i]; } }
        if (sLen > streak.len) streak = { len: sLen, start: sStart, end: days[i] };
      }
    }
    B.when = { swipes: wn, rate: wrate, n: wn, calendar: dayKeys, streak,
               weekdayTotals: wn.map(r => r.reduce((a, b) => a + b, 0)) };

    /* ---- optimal stopping (illustrative) ---- */
    const rng = mulberry32(37373737);
    function simulate(N) {
      const k = Math.max(1, Math.floor(N / Math.E));
      if (N < 3) return { N, k, trials: 0, successRule: NaN, successRandom: N ? 1 / N : NaN };
      const trials = Math.max(300, Math.min(4000, Math.floor(1.5e7 / N)));
      let win = 0;
      for (let t = 0; t < trials; t++) {
        let bestFirst = -1, bestAll = -1, bestAllIdx = -1, pick = -1;
        for (let i = 0; i < N; i++) {
          const v = rng();
          if (v > bestAll) { bestAll = v; bestAllIdx = i; }
          if (i < k) { if (v > bestFirst) bestFirst = v; }
          else if (pick < 0 && v > bestFirst) pick = i;
        }
        if (pick < 0) pick = N - 1;
        if (pick === bestAllIdx) win++;
      }
      return { N, k, trials, successRule: win / trials, successRandom: 1 / N };
    }
    const stopping = { e: Math.E, firstDate: B.span.first, lastDate: B.span.last, N: { swipes: sw.length, sessions: sessions.length }, sims: [] };
    if (sw.length >= 3) {
      const a = simulate(sw.length); a.label = 'Profiles'; a.cutoffIndex = a.k;
      a.cutoffDate = sw[Math.min(a.k, sw.length - 1)].date; stopping.sims.push(a);
    }
    if (sessions.length >= 3) {
      const b = simulate(sessions.length); b.label = 'Sessions'; b.cutoffIndex = b.k;
      b.cutoffDate = sessions[Math.min(b.k, sessions.length - 1)].date; stopping.sims.push(b);
    }
    B.stopping = stopping;

    /* ---- chats ---- */
    const counts = chatInfo.map(c => c.count);
    const spans = chatInfo.map(c => c.spanDays);
    const multi = chatInfo.filter(c => c.count >= 2);
    // like-backs and unmatches
    const sentMs = sent.map(s => s.ms);
    function lastSentBefore(ms) {
      let lo = 0, hi = sentMs.length - 1, ans = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (sentMs[m] <= ms) { ans = m; lo = m + 1; } else hi = m - 1; }
      return ans;
    }
    const blockMs = blocks.map(b => b.ms).sort((a, b) => a - b);
    const byLast = chatInfo.slice().sort((a, b) => a.lastMs - b.lastMs);
    const unm = new Set(); let unmBlocks = 0;
    blockMs.forEach(bm => {
      // assign block to chat with the latest last message at or before the block, within 2 days
      let lo = 0, hi = byLast.length - 1, ans = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (byLast[m].lastMs <= bm) { ans = m; lo = m + 1; } else hi = m - 1; }
      if (ans >= 0 && bm - byLast[ans].lastMs <= 2 * DAY && !unm.has(byLast[ans].n)) { unm.add(byLast[ans].n); unmBlocks++; }
    });
    let likeBacks = 0;
    chatInfo.forEach(c => {
      const i = lastSentBefore(c.firstMs);
      c.likeBack = i >= 0 && c.firstMs - sentMs[i] <= 10 * MIN;
      if (c.likeBack) likeBacks++;
      c.unmatched = unm.has(c.n);
    });
    const hb = [['1', 1, 1], ['2', 2, 2], ['3', 3, 3], ['4–5', 4, 5], ['6–9', 6, 9], ['10–19', 10, 19], ['20–49', 20, 49], ['50+', 50, 1e9]];
    const surv = [];
    if (chatInfo.length) {
      const maxSpan = Math.max.apply(null, spans);
      const xs = [0, 1 / 144, 1 / 24, 0.25, 0.5];
      for (let d = 1; d <= 7; d += 0.5) xs.push(d);
      for (let d = 8; d <= Math.min(Math.ceil(maxSpan), 180); d++) xs.push(d);
      xs.forEach(d => surv.push([d, spans.filter(s => s > d).length / spans.length]));
    }
    const aliveAt = {};
    [1, 3, 7].forEach(d => { aliveAt[d] = wilson(spans.filter(s => s > d).length, spans.length); });
    const rates = multi.map(c => c.count / Math.max(1, c.spanDays));
    B.chats = {
      n: chats.length, counts, median: quantile(counts, 0.5), mean: counts.length ? counts.reduce((a, b) => a + b, 0) / counts.length : NaN,
      shareOne: wilson(counts.filter(c => c === 1).length, counts.length),
      shareTwo: wilson(counts.filter(c => c === 2).length, counts.length),
      shareGE10: wilson(ge10, counts.length),
      hist: hb.map(h => ({ label: h[0], value: counts.filter(c => c >= h[1] && c <= h[2]).length })),
      spans, medianSpanDays: quantile(spans, 0.5), medianSpanDaysMulti: quantile(multi.map(c => c.spanDays), 0.5), nMulti: multi.length,
      survival: surv, aliveAt, rates, medianRate: quantile(rates, 0.5),
      likeBacks: { k: likeBacks, n: chats.length },
      unmatched: { chats: unm.size, blocks: blocks.length },
      ge10, gt3d,
      list: chatInfo.map(c => ({ n: c.n, firstMs: c.firstMs, lastMs: c.lastMs, count: c.count, spanDays: c.spanDays, likeBack: c.likeBack, unmatched: c.unmatched }))
    };

    /* ---- crowd code payload ---- */
    B.crowd = {
      seen: sw.length, likeRate: r(B.likeRate.p, 3), commentRate: r(B.commentRate.p, 3), chats: chats.length,
      medSkipS: r(dec.skip.median, 1), medPlainLikeS: r(dec.plain.median, 1), medCommentLikeS: r(dec.comment.median, 1),
      medMsgsPerChat: r(B.chats.median, 1), hotHandDiff: B.hotHand ? r(B.hotHand.diff, 3) : null, fatigueDrop: r(B.fatigueDrop, 3)
    };

    B.standouts = standouts(B);
    return B;
  }

  const pc = (x, d) => (x * 100).toFixed(d === undefined ? 0 : d) + '%';
  function standouts(B) {
    const c = [], d = B.decision, ch = B.chats;
    if (d.skip.n >= 30 && d.comment.n >= 10 && d.skip.median > 0) {
      const ratio = d.comment.median / d.skip.median;
      c.push({ id: 'decision', score: Math.log(Math.max(ratio, 1 / ratio)) * 0.8,
        text: 'A like with a comment takes you ' + ratio.toFixed(1) + '× as long as a skip (' + d.comment.median.toFixed(0) + ' s vs ' + d.skip.median.toFixed(0) + ' s median).' });
    }
    if (d.skipUnder2s.n >= 30) {
      const p = d.skipUnder2s.p;
      c.push({ id: 'fastskip', score: p > 0.5 ? Math.log(p / 0.5) + 0.4 : 0.1,
        text: pc(p) + ' of your skips happen within 2 seconds of the previous swipe.' });
    }
    if (B.hotHand) {
      const h = B.hotHand;
      c.push({ id: 'hothand', score: h.p < 0.05 ? 1.2 + Math.abs(h.diff) * 3 : 0.15,
        text: (h.p < 0.05 ? 'Momentum is real: ' : 'No clear momentum: ') + 'you like ' + pc(h.afterLike.p) + ' after a like and ' + pc(h.afterSkip.p) + ' after a skip (permutation p = ' + (h.p < 0.001 ? '<0.001' : h.p.toFixed(3)) + ').' });
    }
    if (B.fatigueDrop !== null) {
      const f = B.fatigue.filter(b => b.n >= 30);
      const rel = f[0].p > 0 ? f[f.length - 1].p / f[0].p : 1;
      c.push({ id: 'fatigue', score: Math.abs(Math.log(rel)) * 0.9,
        text: 'Your like rate goes from ' + pc(f[0].p) + ' in the first 10 swipes of a session to ' + pc(f[f.length - 1].p) + ' at ' + f[f.length - 1].label + '.' });
    }
    if (ch.n >= 10) {
      const ratio = ch.median / 4.5;
      c.push({ id: 'msgs', score: Math.abs(Math.log(ratio)),
        text: 'You send a median of ' + ch.median + ' messages per conversation; the paper’s per-person median is 4–5.' });
      if (ch.unmatched.chats >= 3) c.push({ id: 'unmatch', score: 0.5 + ch.unmatched.chats / ch.n,
        text: ch.unmatched.chats + ' of your ' + ch.n + ' conversations ended in an unmatch within 2 days of your last message.' });
    }
    if (B.n.comments >= 20) c.push({ id: 'comment', score: 0.3 + Math.abs(B.commentRate.p - 0.5),
      text: pc(B.commentRate.p) + ' of your likes carry a comment.' });
    if (B.daily.cap && B.daily.cap.days >= 5) c.push({ id: 'cap', score: 0.5 + Math.min(1, B.daily.cap.days / 30),
      text: 'On ' + B.daily.cap.days + ' days you stopped at exactly ' + B.daily.cap.value + ' likes — the free-tier cap, probably.' });
    const sp = B.stopping.sims[0];
    if (sp && sp.N >= 20) c.push({ id: 'stopping', score: 0.6,
      text: 'The 37% rule would have you look at your first ' + sp.k.toLocaleString('en') + ' profiles (until ' + sp.cutoffDate + ') before choosing anyone.' });
    if (B.monthlyDrift && Math.abs(B.monthlyDrift.last.p - B.monthlyDrift.first.p) > 0.05) {
      const m = B.monthlyDrift;
      c.push({ id: 'drift', score: Math.abs(Math.log(Math.max(m.last.p, 0.01) / Math.max(m.first.p, 0.01))) * 0.8,
        text: 'Your monthly like rate moved from ' + pc(m.first.p) + ' (' + m.first.month + ') to ' + pc(m.last.p) + ' (' + m.last.month + ').' });
    }
    c.sort((a, b) => b.score - a.score);
    return c.slice(0, 3);
  }
  function HA_fmtDays(d) {
    if (d < 1 / 24) return Math.max(1, Math.round(d * 1440)) + ' min';
    if (d < 1) return (d * 24).toFixed(1) + ' h';
    return d.toFixed(1) + ' days';
  }

  let memo = null, memoD = null;
  const fmt = {
    pct: pc,
    prop: function (P, d) { return isFinite(P.p) ? pc(P.p, d) + ' (95% CI ' + pc(P.lo, d) + '\u2013' + pc(P.hi, d) + ', n = ' + P.n.toLocaleString('en') + ')' : 'n/a'; },
    secs: function (s) { if (!isFinite(s)) return 'n/a'; if (s < 100) return (s < 10 ? s.toFixed(1) : s.toFixed(0)) + ' s'; if (s < 5400) return (s / 60).toFixed(1) + ' min'; return (s / 3600).toFixed(1) + ' h'; },
    days: HA_fmtDays,
    int: function (n) { return isFinite(n) ? Math.round(n).toLocaleString('en') : 'n/a'; },
    p: function (p) { return p < 0.001 ? 'p < 0.001' : 'p = ' + p.toFixed(3); }
  };
  HA.behaviour = { fmt, compute: function (D) { if (memoD === D && memo) return memo; memo = compute(D); memoD = D; return memo; }, wilson, quantile, mulberry32 };
})();

(function () {
  const HA = window.HA = window.HA || {};
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const mkdiv = (p, cls) => { const d = document.createElement('div'); if (cls) d.className = cls; p.appendChild(d); return d; };
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
  const monthMs = m => { const p = m.split('-'); return Date.UTC(+p[0], +p[1] - 1, 15); };

  HA.views.register({
    id: 'swiping', title: 'Swiping', order: 20,
    render(root, D, ctx) {
      const B = ctx.B, F = HA.behaviour.fmt, ui = ctx.ui, ch = ctx.charts;
      if (B.empty) { ui.card(root, { title: 'Swiping', headline: 'This export contains no swipes.', note: 'Nothing to show.' }); return; }
      const dec = B.decision;

      /* 1. decision time */
      let body = ui.card(root, {
        title: 'Decision time', wide: true,
        headline: isFinite(dec.comment.median)
          ? 'You reject a profile in ' + F.secs(dec.skip.median) + '; a like with a comment takes ' + F.secs(dec.comment.median) + '.'
          : 'You reject a profile in ' + F.secs(dec.skip.median) + '; a plain like takes ' + F.secs(dec.plain.median) + '.',
        note: 'Sessions = runs of swipes with gaps ≤ 10 min (' + F.int(B.sessions.count) + ' sessions). Decision time of a swipe = time since the previous swipe in the same session; '
          + 'the first swipe of a session has none (' + F.int(dec.noPrev) + ' dropped). ' + F.int(dec.instant) + ' swipes came < 0.5 s after the previous one (likely batch/UI artefacts) and are excluded. '
          + 'Medians with interquartile range; ' + F.prop(dec.skipUnder2s, 0) + ' of skips are under 2 s. '
          + 'Caveat: this is time between logged actions, so it includes any time spent on a profile before writing a comment or reading prompts, and it is only an upper bound for "thinking".'
      });
      const tb = mkdiv(body);
      ui.table(tb, { cols: [{ key: 'k', label: 'Action' }, { key: 'n', label: 'n' }, { key: 'med', label: 'Median' }, { key: 'iqr', label: 'IQR (Q1–Q3)' }],
        rows: [['Skip', dec.skip], ['Like, no comment', dec.plain], ['Like with comment', dec.comment], ['Rose', dec.rose]].map(r => ({
          k: r[0], n: F.int(r[1].n), med: F.secs(r[1].median), iqr: r[1].n ? F.secs(r[1].q1) + ' – ' + F.secs(r[1].q3) : 'n/a' })) });
      const hw = mkdiv(body); hw.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:1em';
      [['Skips', dec.skip], ['Likes (no comment, with comment, rose)', null]].forEach((x, i) => {
        const box = mkdiv(hw); const t = document.createElement('div'); t.textContent = x[0]; t.className = 'muted'; box.appendChild(t);
        const c = mkdiv(box);
        const vals = i === 0 ? dec.skip.values : dec.plain.values.concat(dec.comment.values, dec.rose.values);
        if (vals.length) ch.hist(c, { values: vals, log: true, bins: 24, xLabel: 'seconds (log scale)', yLabel: 'swipes',
          markers: [{ x: i === 0 ? dec.skip.median : HA.behaviour.quantile(vals, 0.5), label: 'median' }] });
      });

      /* 2. fatigue */
      const fat = B.fatigue.filter(b => b.n > 0);
      const f0 = fat.filter(b => b.n >= 30);
      body = ui.card(root, {
        title: 'Fatigue within a session', wide: true,
        headline: f0.length >= 2
          ? 'Your like rate ' + (Math.abs(f0[0].p - f0[f0.length - 1].p) < 0.01 ? 'stays about the same' : f0[f0.length - 1].p < f0[0].p ? 'falls' : 'rises') + ' from ' + F.pct(f0[0].p) + ' in the first 10 swipes of a session to ' + F.pct(f0[f0.length - 1].p) + ' at ' + f0[f0.length - 1].label + '.'
          : 'Too few long sessions to see a fatigue pattern (n per bin is small).',
        note: 'Like rate (likes + roses) by position of the swipe within its session (session = gap ≤ 10 min). Error bars/columns show Wilson 95% CIs. '
          + 'Caveat: this is descriptive; long sessions may simply be a different mood or a different time of day, and no significance test is claimed.'
      });
      const fw = mkdiv(body); fw.style.maxWidth = '720px'; ch.bar(fw, { data: fat.map(b => ({ label: b.label, value: b.p * 100, note: 'n = ' + b.n + ', CI ' + F.pct(b.lo, 1) + '–' + F.pct(b.hi, 1) })), fmt: v => v.toFixed(0) + '%' });
      ui.table(mkdiv(body), { cols: [{ key: 'label', label: 'Position' }, { key: 'n', label: 'n' }, { key: 'p', label: 'Like rate' }, { key: 'ci', label: '95% CI' }],
        rows: fat.map(b => ({ label: b.label, n: F.int(b.n), p: F.pct(b.p, 1), ci: F.pct(b.lo, 1) + '–' + F.pct(b.hi, 1) })) });

      /* 3. hot hand */
      const h = B.hotHand;
      body = ui.card(root, {
        title: 'Momentum (hot hand)', wide: true,
        headline: h ? 'After a like you like again ' + F.pct(h.afterLike.p) + ' of the time, after a skip ' + F.pct(h.afterSkip.p) + ' (' + F.p(h.p) + ').' : 'Not enough within-session swipes to test momentum.',
        note: h ? 'P(like | previous swipe was a like) vs P(like | previous was a skip), only for consecutive swipes inside a session; n = ' + F.int(h.afterLike.n) + ' and ' + F.int(h.afterSkip.n)
          + ' pairs. Difference ' + (h.diff * 100).toFixed(1) + ' pp (approx. 95% CI ' + (h.diffLo * 100).toFixed(1) + ' to ' + (h.diffHi * 100).toFixed(1) + '). '
          + 'The p-value comes from a permutation test: actions are shuffled inside each session (' + h.reps + ' repetitions, fixed seed), which keeps each session’s like rate and removes the order. '
          + 'A positive difference can also come from drifting taste within a session; it does not prove a causal "streak".' : 'Needs at least 20 pairs of each kind.'
      });
      if (h) {
        ch.compare(mkdiv(body), { rows: [{ label: 'Like rate after a like', you: h.afterLike.p, ref: h.afterSkip.p, refLabel: 'after a skip', fmt: v => (v * 100).toFixed(1) + '%' }] });
      }

      /* 4. shifting standards */
      const m = B.monthly;
      const solid = m.filter(x => !x.faint), faint = m.filter(x => x.faint);
      body = ui.card(root, {
        title: 'Shifting standards', wide: true,
        headline: B.monthlyDrift
          ? 'Your monthly like rate ranged from ' + F.pct(B.monthlyDrift.min.p) + ' (' + B.monthlyDrift.min.month + ') to ' + F.pct(B.monthlyDrift.max.p) + ' (' + B.monthlyDrift.max.month + '); overall ' + F.pct(B.likeRate.p) + '.'
          : 'Overall you like ' + F.pct(B.likeRate.p) + ' of the profiles you see; too few full months to show a trend.',
        note: 'Like rate (likes + roses / swipes) per calendar month. Months with fewer than ' + B.monthlyMinN + ' swipes (' + faint.length + ' here) are left off the chart and the headline range, as their rates are too noisy. '
          + (m.length ? 'Monthly n ranges ' + F.int(Math.min.apply(null, m.map(x => x.n))) + '–' + F.int(Math.max.apply(null, m.map(x => x.n))) + '; ' : '') + 'a typical solid month has a 95% CI of about ±'
          + (m.filter(x => !x.faint).length ? (m.filter(x => !x.faint).reduce((a, x) => a + (x.hi - x.lo) / 2, 0) / m.filter(x => !x.faint).length * 100).toFixed(1) + ' pp' : 'n/a') + '. '
          + 'Changes can reflect your standards, the pool shown to you, or who you were swiping alongside; the export cannot tell them apart.'
      });
      const series = [{ name: 'Like rate (n ≥ 30)', points: solid.map(x => [monthMs(x.month), x.p * 100]) }];
      if (false) series.push({ name: 'Months with n < 30', points: faint.map(x => [monthMs(x.month), x.p * 100]), dashed: true, color: 'var(--muted)' });
      if (m.length >= 2) series.push({ name: 'Overall', points: [[monthMs(m[0].month), B.likeRate.p * 100], [monthMs(m[m.length - 1].month), B.likeRate.p * 100]], dashed: true, color: 'var(--accent)' });
      ch.line(mkdiv(body), { series, xType: 'time', yFmt: v => v.toFixed(0) + '%', yLabel: 'like rate', yMin: 0 });

      /* 5. daily cap (money-gated) */
      const dl = B.daily, cap = dl.cap, S = dl.subs;
      if (!ctx.privacy.allowed('money')) {
        ui.card(root, { title: 'Daily like cap and subscription', headline: 'Daily likes and subscription comparison are hidden (money is off).',
          note: 'Turn on the "money" privacy switch to show likes per day, the free-tier cap and the paid-vs-free comparison.' });
      } else {
        let hl;
        if (cap && S) hl = 'On free days you like ' + S.free.likesPerDay.toFixed(1) + ' per active day, on paid days ' + S.paid.likesPerDay.toFixed(1) + '; the free cap looks like ' + cap.value + '.';
        else if (cap) hl = 'On ' + F.int(cap.days) + ' days you liked exactly ' + cap.value + ' profiles — probably the free daily cap.';
        else hl = 'No daily like cap is visible in your data.';
        body = ui.card(root, {
          title: 'Daily like cap and subscription', wide: true, headline: hl,
          note: 'Likes per calendar day (standard likes only, roses excluded). The cap is detected, not hardcoded: Hinge’s free tier is about 8 likes/day, so the most common daily count among days with ≥ 5 likes'
            + (cap ? ' (' + cap.basis + ') is taken as the cap: ' + cap.value + ' (' + cap.days + ' days; ' + cap.above + ' days went above it, which suggests a paid period, a rose or a day boundary effect)' : '') + '. '
            + 'Subscription periods are merged from the purchase records (start–end). Paid vs free compares ACTIVE days (days with at least one swipe) and like rate over swipes; '
            + 'this is not causal: you may buy Hinge+ exactly when you are in a swiping mood.'
        });
        const bars = dl.hist.map(x => ({ label: String(x.likes), value: x.days, color: cap && x.likes === cap.value ? 'var(--you)' : undefined }));
        const cw = mkdiv(body); cw.style.maxWidth = '900px'; ch.bar(cw, { data: bars, fmt: v => String(v), highlight: cap ? String(cap.value) : undefined });
        if (S) {
          const g = (n, x) => ({ n, days: F.int(x.days), lpd: x.likesPerDay.toFixed(1), rate: F.prop(x.rate, 1), cap: F.int(x.capDays) });
          ui.table(mkdiv(body), { cols: [{ key: 'n', label: '' }, { key: 'days', label: 'Active days' }, { key: 'lpd', label: 'Likes / day' }, { key: 'rate', label: 'Like rate' }, { key: 'cap', label: 'Days at cap' }],
            rows: [g('Free', S.free), g('Paid', S.paid)] });
          const p = mkdiv(body); p.className = 'muted';
          p.textContent = 'Subscription periods: ' + S.periods.map(x => HA.time.fmtDate(x.startMs) + ' → ' + HA.time.fmtDate(x.endMs)).join('; ');
        }
      }

      /* 6. when */
      const pk = (() => { let best = [0, 0, -1]; B.when.swipes.forEach((r, i) => r.forEach((v, j) => { if (v > best[2]) best = [i, j, v]; })); return best; })();
      body = ui.card(root, {
        title: 'When you swipe', wide: true,
        headline: 'Your peak is ' + WD[pk[0]] + ' at ' + String(pk[1]).padStart(2, '0') + ':00 (' + F.int(pk[2]) + ' swipes in that slot).',
        note: 'Local time in ' + D.tz + '. Top: swipes per weekday-hour slot. Bottom: like rate per slot, only slots with at least 20 swipes (others blank/0). Rates in sparse slots are noisy; no significance is claimed.'
      });
      ch.heat(mkdiv(body), { rows: WD, cols: hours, values: B.when.swipes, fmt: v => String(v) });
      ch.heat(mkdiv(body), { rows: WD, cols: hours, values: B.when.rate.map(r => r.map(v => v === null ? 0 : v)), fmt: v => (v * 100).toFixed(0) + '%' });

      /* 7. calendar, streak, biggest session */
      const bg = B.sessions.biggest, st = B.when.streak;
      body = ui.card(root, {
        title: 'Swiping days and sessions', wide: true,
        headline: 'You swiped on ' + F.int(B.n.days) + ' of ' + F.int(B.span.days) + ' days; your longest streak is ' + st.len + ' days in a row.',
        note: 'Streak = consecutive calendar days with at least one swipe (' + st.start + ' to ' + st.end + '). Biggest session: ' + F.int(bg.n) + ' swipes in ' + F.secs(bg.durS) + ' on ' + bg.date
          + '. Median session size ' + F.int(B.sessions.medianSize) + ' swipes over ' + F.int(B.sessions.count) + ' sessions (gap ≤ 10 min).'
      });
      ch.calendar(mkdiv(body), { days: B.when.calendar });

      /* 8. optimal stopping */
      const sp = B.stopping.sims;
      body = ui.card(root, {
        title: 'Optimal stopping: the 37% rule', wide: true,
        headline: sp.length ? 'The 37% rule would have you look at your first ' + F.int(sp[0].k) + ' profiles (until ' + sp[0].cutoffDate + ') and then pick the first one better than all before.' : 'Too little data for the stopping simulation.',
        note: 'Illustrative only. The secretary problem assumes you see N candidates once, in random order, can rank them, and must accept or reject each on the spot. '
          + 'Rule: look at the first N/e (≈ 37%) without choosing, then take the first one better than everything so far. Success = you end up with the single best of N. '
          + 'Simulated with random orderings (fixed seed) vs picking at random (1/N). Real swiping breaks the assumptions (no true ranking, rejected people may come back, you can see more later), so read it as a thought experiment.'
      });
      if (sp.length) {
        ui.table(mkdiv(body), { cols: [{ key: 'l', label: 'N is your number of…' }, { key: 'N', label: 'N' }, { key: 'k', label: 'Look-phase N/e' }, { key: 'd', label: 'Look until' }, { key: 'r', label: '37% rule wins' }, { key: 'x', label: 'Random pick wins' }],
          rows: sp.map(s => ({ l: s.label, N: F.int(s.N), k: F.int(s.k), d: s.cutoffDate, r: isFinite(s.successRule) ? F.pct(s.successRule, 1) + ' (' + F.int(s.trials) + ' sims)' : 'n/a', x: (s.successRandom * 100).toPrecision(2) + '%' })) });
        ch.compare(mkdiv(body), { rows: sp.filter(s => isFinite(s.successRule)).map(s => ({ label: 'N = ' + s.label.toLowerCase(), you: s.successRule, ref: s.successRandom, refLabel: 'random pick 1/N', fmt: v => (v * 100).toFixed(1) + '%' })) });
      }
    }
  });
})();

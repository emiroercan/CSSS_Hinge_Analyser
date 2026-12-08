(function () {
  const HA = window.HA = window.HA || {};
  const mkdiv = (p, cls) => { const d = document.createElement('div'); if (cls) d.className = cls; p.appendChild(d); return d; };

  function swimlane(el, list, privacy) {
    const rows = list.slice().sort((a, b) => a.firstMs - b.firstMs);
    const W = 900, rh = 11, left = 70, top = 20, H = top + rows.length * rh + 18;
    const t0 = Math.min.apply(null, rows.map(r => r.firstMs)), t1 = Math.max.apply(null, rows.map(r => r.lastMs));
    const X = ms => left + (ms - t0) / Math.max(1, t1 - t0) * (W - left - 10);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img">';
    const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear();
    for (let y = y0; y <= y1 + 1; y++) for (let m = 0; m < 12; m += 3) {
      const ms = Date.UTC(y, m, 1); if (ms < t0 || ms > t1) continue;
      s += '<line x1="' + X(ms).toFixed(1) + '" x2="' + X(ms).toFixed(1) + '" y1="' + (top - 4) + '" y2="' + (H - 14) + '" stroke="var(--muted)" stroke-opacity=".25"/>'
        + '<text x="' + X(ms).toFixed(1) + '" y="12" font-size="10" fill="var(--muted)" text-anchor="middle">' + y + '-' + String(m + 1).padStart(2, '0') + '</text>';
    }
    rows.forEach((r, i) => {
      const y = top + i * rh + rh / 2;
      const col = r.unmatched ? 'var(--c4)' : (r.likeBack ? 'var(--c2)' : 'var(--c1)');
      const x1 = X(r.firstMs), x2 = Math.max(X(r.lastMs), x1 + 2);
      s += '<text x="' + (left - 4) + '" y="' + (y + 3) + '" font-size="8" text-anchor="end" fill="var(--muted)">' + privacy.alias(r.n) + '</text>'
        + '<line x1="' + x1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y1="' + y + '" y2="' + y + '" stroke="' + col + '" stroke-width="4" stroke-linecap="round">'
        + '<title>' + privacy.alias(r.n) + ': ' + r.count + ' messages from you, ' + HA.behaviour.fmt.days(r.spanDays) + (r.unmatched ? ', ended in an unmatch' : '') + (r.likeBack ? ', first message right after a like' : '') + '</title></line>';
    });
    s += '</svg>';
    el.innerHTML = s;
  }

  HA.views.register({
    id: 'chats', title: 'Conversations', order: 40,
    render(root, D, ctx) {
      const B = ctx.B, F = HA.behaviour.fmt, ui = ctx.ui, ch = ctx.charts, C = B.chats;
      if (!C.n) {
        ui.card(root, { title: 'Conversations', headline: 'This export contains no chat messages from you.',
          note: 'The export only contains messages you sent. With none, nothing can be said about conversation length or pace.' });
        return;
      }

      /* 1. messages per chat */
      let body = ui.card(root, {
        title: 'Messages per conversation', wide: true,
        headline: 'You send a median of ' + C.median + ' messages per conversation; ' + F.pct(C.shareOne.p) + ' contain just one message from you.',
        note: 'n = ' + F.int(C.n) + ' conversations; only YOUR sent messages are in the export, so this is the sent side only. Paper (Zhang & Yasseri): per-person median 4 (women) / 5 (men) messages per conversation, '
          + 'the paper\u2019s 39% single-message / 11% two-message shares are NOT comparable (they count unanswered first messages over all matched pairs; your export only has chats where you wrote, and no matches or received messages), so only the per-person median is compared. Your single-message share: ' + F.prop(C.shareOne, 0) + '; two messages: ' + F.prop(C.shareTwo, 0) + '; 10+: ' + F.prop(C.shareGE10, 0)
          + '. Mean ' + C.mean.toFixed(1) + '. The median comparison is only rough: different platform, and the paper\u2019s figure is per person per conversation.'
      });
      const bw = mkdiv(body); bw.style.maxWidth = '720px'; ch.bar(bw, { data: C.hist, fmt: v => String(v) });
      ch.compare(mkdiv(body), { rows: [
        { label: 'Median messages you send', you: C.median, ref: 4.5, refLabel: 'paper per-person median 4–5', fmt: v => v.toFixed(1) },
] });

      /* 2. lifespan */
      const ms = C.medianSpanDays;
      body = ui.card(root, {
        title: 'How long conversations live', wide: true,
        headline: 'Half of your conversations are over within ' + F.days(ms) + '; ' + F.pct(C.aliveAt[3].p) + ' are still going after 3 days.',
        note: 'Lifespan = first to last message YOU sent (a conversation with one message has lifespan 0). Curve = share of conversations still alive after d days. Median over all ' + F.int(C.n) + ' conversations: ' + F.days(ms)
          + (isFinite(C.medianSpanDaysMulti) ? '; among the ' + F.int(C.nMulti) + ' with 2+ messages: ' + F.days(C.medianSpanDaysMulti) : '') + '. Alive after 1 day: ' + F.prop(C.aliveAt[1], 0) + '; after 7 days: ' + F.prop(C.aliveAt[7], 0)
          + '. The paper\u2019s 2.5-day median (first to last message of BOTH sides, all matched conversations) is shown for orientation only and is not directly comparable to your own-message lifespan. Caveat: the other person’s last message and the real end are invisible, and conversations still ongoing at export time look "dead".'
      });
      const pts = C.survival.filter(p => p[0] <= 30);
      ch.line(mkdiv(body), { xType: 'num', series: [
        { name: 'Your conversations', points: pts },
        { name: 'Paper median 2.5 d (not like-for-like)', points: [[2.5, 0], [2.5, 1]], dashed: true, color: 'var(--accent)' }],
        xLabel: 'days since your first message', yLabel: 'share still alive', yFmt: v => (v * 100).toFixed(0) + '%', yMin: 0, yMax: 1 });

      /* 3. pace */
      body = ui.card(root, {
        title: 'Pace', 
        headline: isFinite(C.medianRate) ? 'In conversations that got going, you send a median of ' + C.medianRate.toFixed(1) + ' messages a day.' : 'Not enough multi-message conversations to measure pace.',
        note: 'Messages per day = your messages / lifespan in days (lifespans under a day count as one day), for the ' + F.int(C.nMulti) + ' conversations with 2+ messages from you. Paper: median 3.8 messages/day (both sides, all conversations), so expect yours to be lower by construction.'
      });
      if (isFinite(C.medianRate)) ch.compare(mkdiv(body), { rows: [{ label: 'Messages per day', you: C.medianRate, ref: 3.8, refLabel: 'paper', fmt: v => v.toFixed(1) }] });

      /* 4. like-backs */
      const lb = C.likeBacks;
      ui.card(root, {
        title: 'Likes that came back',
        headline: F.int(lb.k) + ' of your ' + F.int(lb.n) + ' conversations started within 10 minutes of a like you sent (' + F.pct(lb.k / lb.n) + ').',
        note: 'Heuristic: the first message came 0–10 min after your most recent like or rose. That is most likely someone who liked you first and whom you liked back (you matched the moment you liked). It can also be a coincidence or a match that already existed. Interval ' + F.prop(HA.behaviour.wilson(lb.k, lb.n), 0) + '.'
      });

      /* 5. unmatches */
      const um = C.unmatched;
      ui.card(root, {
        title: 'Unmatches',
        headline: um.chats + ' of your ' + F.int(C.n) + ' conversations ended in an unmatch.',
        note: 'Counted when one of your "remove match / block" events falls within 2 days after the last message you sent in a conversation (each event is assigned to at most one conversation, the nearest earlier). '
          + 'Your export has ' + F.int(um.blocks) + ' such events in total; the rest are unmatches without a recent conversation or ones the heuristic could not attach. Interval ' + F.prop(HA.behaviour.wilson(um.chats, C.n), 0) + '. '
          + 'It cannot say who initiated the unmatch.'
      });

      /* 6. swimlane (matches only) */
      if (!ctx.privacy.allowed('matches')) {
        ui.card(root, { title: 'Conversation timeline', headline: 'The per-conversation timeline is hidden (matches is off).',
          note: 'Turn on the "matches" privacy switch to see one lane per conversation over time.' });
      } else {
        body = ui.card(root, {
          title: 'Conversation timeline', wide: true,
          headline: 'Your ' + F.int(C.n) + ' conversations over time, from first to last message you sent.',
          note: 'One lane per conversation, labelled with an anonymous alias (no names exist in the export). Blue-ish = ordinary; green = first message right after a like; purple = ended in an unmatch. Hover for details.'
        });
        const sc = mkdiv(body); sc.style.cssText = 'max-height:520px;overflow:auto';
        swimlane(sc, C.list, ctx.privacy);
      }
    }
  });
})();

(function () {
  const HA = window.HA = window.HA || {};
  HA.views.register({
    id: 'overview', title: 'Overview', order: 10,
    render(root, D, ctx) {
      const B = ctx.B, F = HA.behaviour.fmt, ui = ctx.ui;
      if (B.empty) {
        ui.card(root, { title: 'Overview', headline: 'This export contains no swipes.', note: 'No likes, roses or skips were found, so there is nothing to analyse here.' });
        return;
      }
      // tiles
      let body = ui.card(root, {
        title: 'Your Hinge in numbers', wide: true,
        headline: 'You saw ' + F.int(B.n.seen) + ' profiles over ' + F.int(B.span.days) + ' days and liked ' + F.pct(B.likeRate.p) + ' of them.',
        note: 'Profiles seen = every like, rose and skip in the export (' + F.int(B.n.likes) + ' likes, ' + F.int(B.n.roses) + ' roses, ' + F.int(B.n.skips) + ' skips). '
          + 'Like rate = (likes + roses) / profiles seen, 95% Wilson CI ' + F.pct(B.likeRate.lo, 1) + '–' + F.pct(B.likeRate.hi, 1) + '. '
          + 'Comment rate = likes with a written comment / likes. Median skip time excludes swipes < 0.5 s after the previous one and the first swipe of each session (gap > 10 min).'
      });
      const t = document.createElement('div'); body.appendChild(t);
      ui.tiles(t, [
        { value: F.int(B.n.seen), label: 'profiles seen', sub: F.int(B.n.sessions) + ' sessions' },
        { value: F.pct(B.likeRate.p, 1), label: 'like rate', sub: 'CI ' + F.pct(B.likeRate.lo, 1) + '–' + F.pct(B.likeRate.hi, 1) },
        { value: isFinite(B.commentRate.p) ? F.pct(B.commentRate.p) : 'n/a', label: 'of likes with a comment', sub: F.int(B.n.comments) + ' comments' },
        { value: F.int(B.n.chats), label: 'conversations', sub: 'you sent at least 1 message' },
        { value: F.secs(B.decision.skip.median), label: 'median time to skip', sub: 'n = ' + F.int(B.decision.skip.n) }
      ]);

      // funnel
      body = ui.card(root, {
        title: 'The funnel', wide: true,
        headline: B.n.chats
          ? 'Of ' + F.int(B.n.seen) + ' profiles, ' + F.int(B.n.liked) + ' got a like, ' + F.int(B.n.chats) + ' became conversations and ' + F.int(B.chats.gt3d) + ' lasted more than 3 days.'
          : 'Of ' + F.int(B.n.seen) + ' profiles, ' + F.int(B.n.liked) + ' got a like and none became a conversation in this export.',
        note: 'Conversations are chats in which you sent at least one message. They also include people who liked you first: the export has no match list and no received likes, '
          + 'so the step from "liked" to "conversation" is not a match rate. "10+ messages" counts only YOUR sent messages; "lasted more than 3 days" is first to last message you sent.'
      });
      const f = document.createElement('div'); body.appendChild(f);
      ctx.charts.funnel(f, { steps: B.funnel.map(s => ({ label: s.label, value: s.value, note: s.note })) });

      // standouts
      body = ui.card(root, {
        title: 'Three things that stand out', wide: true,
        headline: B.standouts.length ? B.standouts[0].text : 'Not enough data yet to pick out anything unusual.',
        note: 'Chosen automatically from all the cards: the largest deviations from the papers’ reference numbers and the strongest effects (ranked by log-ratio or by permutation test). '
          + 'This is a ranking, not a significance test; open the individual cards for n and confidence intervals.'
      });
      const ol = document.createElement('ol'); ol.className = 'standouts';
      B.standouts.forEach(s => { const li = document.createElement('li'); li.textContent = s.text; ol.appendChild(li); });
      body.appendChild(ol);
    }
  });
})();

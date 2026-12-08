// View "Your words": NLP on the user's like / rose comments (HA.nlp.compute -> ctx.N). nlp agent.
(function () {
  const HA = window.HA = window.HA || {};
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x, d) => (x == null || !isFinite(x) ? '–' : (x * 100).toFixed(d == null ? 0 : d) + '%');
  const num = (x, d) => (x == null || !isFinite(x) ? '–' : (+x).toFixed(d == null ? 0 : d).replace(/\.0+$/, ''));
  const secs = (s) => (s == null ? '–' : HA.time && HA.time.fmtDuration ? HA.time.fmtDuration(s) : Math.round(s) + ' s');
  const div = (p, css, html) => { const d = document.createElement('div'); if (css) d.style.cssText = css; if (html != null) d.innerHTML = html; p.appendChild(d); return d; };
  const monthMs = (m) => { const p = String(m).split('-'); return Date.UTC(+p[0], +p[1] - 1, 15); };

  // shared word-list renderer (also used by texting.js): two columns of distinctive words
  function filt(list, key, docs) { // privacy: when the text toggle is off keep only safe, frequent words
    const P = HA.privacy;
    if (P.allowed(key)) return list;
    const keep = P.safeWords(list.filter((w) => w.word !== '(laughter)'), { docs: docs || [], minDocs: 3 });
    return list.filter((w) => w.word === '(laughter)' || keep.includes(w));
  }
  function wordLists(body, lo, o) {
    const a = filt(lo.a || [], o.keyA, lo.docsA), b = filt(lo.b || [], o.keyB, lo.docsB);
    const grid = div(body, 'display:grid;grid-template-columns:1fr 1fr;gap:18px');
    for (const [list, name, sign] of [[a, lo.aName, 1], [b, lo.bName, -1]]) {
      const col = div(grid);
      div(col, 'font-weight:700;margin-bottom:6px', 'More typical of <span style="color:var(--accent)">' + esc(name) + '</span>');
      if (!list.length) { div(col, '', '<span class="muted">No word stands out (or all were hidden by privacy).</span>'); continue; }
      const max = Math.max(...list.map((w) => Math.abs(w.z)));
      for (const w of list.slice(0, 12)) {
        const z = Math.abs(w.z);
        const row = div(col, 'display:grid;grid-template-columns:minmax(0,9em) 1fr 3.2em;gap:8px;align-items:center;margin:3px 0;font-size:16px');
        div(row, 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' + (z >= 1.96 ? ';font-weight:700' : ''), esc(w.word)).title = w.word + ': ' + (sign > 0 ? w.na : w.nb) + ' vs ' + (sign > 0 ? w.nb : w.na) + ' uses, z = ' + w.z.toFixed(2);
        div(row, 'height:10px;border-radius:5px;background:' + (sign > 0 ? 'var(--c1)' : 'var(--c2)') + ';width:' + Math.max(4, 100 * z / max) + '%');
        div(row, 'font-family:var(--mono);font-size:13px;color:var(--muted);text-align:right', z.toFixed(1));
      }
    }
  }

  function emptyCard(ui, root, what) {
    ui.card(root, { title: 'Your words', headline: 'This export has no ' + what + ' to analyse.', note: 'Comments are the optional text you add when you like or rose a profile. Nothing to show.' });
  }

  HA.views.register({
    id: 'words', title: 'Your words', order: 42,
    render(root, D, ctx) {
      const N = ctx.N, ui = ctx.ui, ch = ctx.charts, P = ctx.privacy;
      if (!N) { emptyCard(ui, root, 'data'); return; }
      const C = N.comments, R = N.rate;
      const showText = P.allowed('likeText');
      const T = (s) => P.html('likeText', s);
      if (!R.sent) { emptyCard(ui, root, 'likes'); return; }

      /* 1. comment rate */
      let body = ui.card(root, {
        title: 'Comment rate',
        headline: 'You added a comment to ' + pct(R.rate) + ' of your ' + R.sent + ' likes' + (R.roses ? ' and roses' : '') + '.',
        note: 'Share of sent likes/roses whose comment field is not empty, per month (months with fewer than 5 likes are not drawn). '
          + 'Likes: ' + pct(R.likeRate) + (R.roses ? ', roses: ' + pct(R.roseRate) + ' (n = ' + R.roses + ')' : '') + '. '
          + 'Hinge shows comments to the receiver, so a comment is a small, costly signal on top of a free like.',
      });
      ui.tiles(body, [{ value: R.withComment, label: 'comments' }, { value: R.sent - R.withComment, label: 'likes without a word' }, { value: pct(R.rate), label: 'comment rate' }]);
      const months = R.byMonth.filter((m) => m.sent >= 5);
      if (months.length >= 2) ch.line(div(body, 'margin-top:12px'), { series: [{ name: 'comment rate', points: months.map((m) => [monthMs(m.month), m.rate * 100]) }], xType: 'time', yFmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%', yMin: 0, yMax: 100, yLabel: '% of likes with a comment' });
      if (!C.length) { ui.card(root, { title: 'No comments', headline: 'You never wrote a comment, so there is no text to analyse here.', note: 'The cards below need at least one like or rose with a comment.' }); return; }

      /* 2. language mix */
      const lc = N.lang.comments.counts;
      const order = N.taxonomy.langs.filter((l) => lc[l]);
      const trN = (lc['Turkish'] || 0) + (lc['ASCII Turkish'] || 0) + (lc['Greek-script Turkish'] || 0);
      const top = order.slice().sort((a, b) => lc[b] - lc[a])[0];
      body = ui.card(root, {
        title: 'Language mix',
        headline: (trN && lc['English']
          ? pct(trN / C.length) + ' of your comments are in Turkish and ' + pct(lc['English'] / C.length) + ' in English'
          : 'Most of your comments are in ' + top) + (lc['Greek-script Turkish'] ? ' — and ' + lc['Greek-script Turkish'] + ' are Turkish written in Greek letters.' : '.'),
        note: 'Per comment, each word votes: Turkish if it has ç ğ ı ö ş ü, is one of ' + HA.nlp.lexiconSizes().trFunc + ' Turkish function words (proper and ASCII spelling), '
          + 'has a Turkish stem or a Turkish suffix (' + HA.nlp.TR_SUFFIX.slice(0, 6).join(', ') + ' …) or a case ending after an apostrophe (İstanbul\'da); English if it is one of '
          + HA.nlp.lexiconSizes().enFunc + ' English function words (English content words such as "vibe" or "date" inside Turkish do not count). '
          + 'Mixed = the minority language has ≥ 2 words and ≥ 30%. ASCII Turkish = Turkish with no Turkish letters at all and at least one word that needs them ("cok", "guzel"). '
          + 'Greek-script Turkish = mostly Greek letters that, transliterated (μπ→b, ου→u, γι→y …), read as Turkish. Unclear = too short to tell (names, dishes, titles).',
      });
      ch.bar(div(body), { data: order.map((l) => ({ label: l, value: lc[l], note: pct(lc[l] / C.length) })), horizontal: true });
      const gk = C.filter((c) => c.lang === 'Greek-script Turkish').slice(0, 2);
      if (gk.length) {
        const ex = div(body, 'margin-top:10px;font-size:15px');
        for (const c of gk) div(ex, 'margin:4px 0', '<span class="muted">Greek script:</span> ' + T(c.text) + (showText ? ' <span class="muted">→ ' + esc(HA.nlp.greekToLatin(c.text)) + '</span>' : ''));
      }

      /* 3. styles */
      const SC = N.styles.counts, SN = N.taxonomy.styleShort;
      const sk = Object.keys(SN).filter((k) => SC[k]).sort((a, b) => SC[b] - SC[a]);
      body = ui.card(root, {
        title: 'Comment styles', wide: true,
        headline: 'The rules read ' + pct(SC[sk[0]] / C.length) + ' of your comments as "' + SN[sk[0]].toLowerCase() + '"' + (sk[1] ? ', ' + pct(SC[sk[1]] / C.length) + ' as "' + SN[sk[1]].toLowerCase() + '"' : '') + '.',
        note: 'An automatic, rule-based classifier: the ordered rules below are tried top to bottom and the first one that fires decides. '
          + 'Text is lower-cased Turkish-aware and stripped of diacritics first, so "çok" and "cok" match the same patterns. No machine learning, nothing leaves the browser. '
          + (N.validation && N.validation.n ? 'Agreement with hand labels: see the next card.' : 'Load a hand-label file to measure how often these rules agree with a human.'),
      });
      const sg = div(body, 'display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px');
      ch.bar(div(sg), { data: sk.map((k) => ({ label: SN[k], value: SC[k], note: N.taxonomy.style[k] })), horizontal: true });
      const exBox = div(sg, 'font-size:15px');
      div(exBox, 'font-weight:700;margin-bottom:4px', 'One example each');
      for (const k of sk) {
        const hs = N.validation && N.validation.handStyle;
        const pool = C.filter((x) => x.style === k && x.chars >= 12 && x.chars <= 90 && x.cluster == null);
        const c = (hs && pool.find((x) => hs[x.idx] === k)) || pool[0] || C.find((x) => x.style === k);
        if (c) div(exBox, 'margin:5px 0;line-height:1.35', '<b>' + esc(SN[k]) + '</b> · ' + T(c.text));
      }
      const det = document.createElement('details'); det.style.cssText = 'margin-top:12px;font-size:14px';
      det.innerHTML = '<summary style="cursor:pointer;color:var(--accent)">Show the ' + N.styles.rules.length + ' rules (in order)</summary>'
        + '<ol style="margin:8px 0 0 1.2em;padding:0;line-height:1.45">' + N.styles.rules.map((r) => '<li><b>' + esc(SN[r.style]) + '</b> <span class="muted">[' + r.id + ', fired ' + (N.styles.byRule[r.id] || 0) + '×]</span> — ' + esc(r.label) + '</li>').join('') + '</ol>';
      body.appendChild(det);

      /* 4. validation */
      const V = N.validation;
      if (V && V.n) {
        const S = V.style;
        body = ui.card(root, {
          title: 'Machine vs hand labels', wide: true,
          headline: 'Machine and human agree on ' + pct(S.acc) + ' of comment styles (κ = ' + num(S.kappa, 2) + '; always guessing "' + SN[S.baseline.label].toLowerCase() + '": ' + pct(S.baseline.acc) + ').',
          note: 'Human = ' + (V.author ? V.author + '\'s ' : '') + 'hand labels, matched to comments by exact timestamp (' + V.n + ' of ' + V.nItems + ' items). Matrix rows = human label, columns = machine label (J Q D C F S O A R as in the rule list); the diagonal is agreement. '
            + 'Cohen\'s κ corrects for chance agreement (0 = chance, 1 = perfect; 0.41–0.60 is conventionally "moderate"). '
            + 'The rules were written to generalise to anyone\'s comments, not tuned sentence by sentence, so this is an honest, not an optimistic, number. '
            + 'Style is genuinely ambiguous: a teasing question is both a joke and a question, and the human picked one.',
        });
        ui.tiles(body, [
          { value: pct(S.acc), label: 'style agreement', sub: 'κ = ' + num(S.kappa, 2) + ', baseline ' + pct(S.baseline.acc) },
          { value: pct(V.topic.acc), label: 'topic agreement', sub: 'κ = ' + num(V.topic.kappa, 2) + ', baseline ' + pct(V.topic.baseline.acc) },
          { value: pct(V.lang.acc), label: 'language agreement', sub: 'κ = ' + num(V.lang.kappa, 2) },
          { value: pct(V.target.acc), label: 'photo vs prompt', sub: 'κ = ' + num(V.target.kappa, 2) + ', baseline ' + pct(V.target.baseline.acc) },
        ]);
        const hg = div(body, 'display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:18px;margin-top:14px');
        ch.heat(div(hg), { rows: S.keys.map((k) => SN[k]), cols: S.keys, values: S.matrix });
        ui.table(div(hg), { cols: [{ key: 'k', label: 'Style' }, { key: 'nHand', label: 'hand n' }, { key: 'p', label: 'precision' }, { key: 'r', label: 'recall' }],
          rows: S.perClass.map((r) => ({ k: SN[r.k], nHand: r.nHand, p: pct(r.precision), r: pct(r.recall) })) });
        // disagreements
        body = ui.card(root, {
          title: 'Where the machine and I disagree', wide: true,
          headline: V.disagreements.length + ' comments got a different style from the machine than from the human' + (V.topConfusions[0] ? '; the biggest mix-up: human "' + SN[V.topConfusions[0].hand].toLowerCase() + '" read as "' + SN[V.topConfusions[0].auto].toLowerCase() + '" (' + V.topConfusions[0].n + '×).' : '.'),
          note: 'Every row is one disagreement; "rule" is the id of the rule that fired (see the rule list). '
            + (showText ? '' : 'Comment text is hidden by the privacy setting "like comments".'),
        });
        const rows = V.disagreements.slice().sort((a, b) => (a.hand + a.auto < b.hand + b.auto ? -1 : 1));
        // interleave so the table shows the variety of confusions, not 30 of the same pair
        const byPair = new Map(); for (const d of rows) { const k = d.hand + '>' + d.auto; if (!byPair.has(k)) byPair.set(k, []); byPair.get(k).push(d); }
        const pairs = [...byPair.values()].sort((a, b) => b.length - a.length), mixed = [];
        for (let i = 0; mixed.length < rows.length; i++) for (const p of pairs) if (p[i]) mixed.push(p[i]);
        ui.table(body, { cols: [{ key: 'hand', label: 'Human' }, { key: 'auto', label: 'Machine' }, { key: 'rule', label: 'rule' }, { key: 'text', label: 'Comment', html: (v) => T(v) }],
          rows: mixed.map((d) => ({ hand: SN[d.hand], auto: SN[d.auto], rule: d.rule, text: d.text })), maxRows: 14 });
      }

      /* 5. topics */
      const TC = N.topics.counts, TN = N.taxonomy.topic;
      const tk = Object.keys(TN).filter((k) => TC[k]).sort((a, b) => TC[b] - TC[a]);
      const tk2 = tk.filter((k) => k !== 'li');
      const ls = HA.nlp.lexiconSizes();
      body = ui.card(root, {
        title: 'Topics',
        headline: tk2.length ? 'Your most common topic is ' + TN[tk2[0]] + ' (' + pct(TC[tk2[0]] / C.length) + ' of comments)' + (tk2[1] ? ', then ' + TN[tk2[1]] + ' (' + pct(TC[tk2[1]] / C.length) + ').' : '.') : 'No topic keyword matched your comments.',
        note: 'Keyword lexicons in Turkish and English (' + Object.values(ls.topics).reduce((a, b) => a + b, 0) + ' stems over 10 topics, matched as word beginnings after stripping diacritics, so "kahveci", "kahvesi" and "kahve" all hit "kahve"). '
          + 'The topic with most hits wins; comments with no hit fall into "everyday life & absurd" (' + pct((TC.li || 0) / C.length) + ').',
      });
      ch.bar(div(body), { data: tk.map((k) => ({ label: TN[k], value: TC[k], note: pct(TC[k] / C.length) })), horizontal: true });
      const tg = N.targets.counts;
      div(body, 'margin-top:8px;font-size:15px', 'Aimed at a <b>photo</b>: ' + (tg.P || 0) + ' (' + pct((tg.P || 0) / C.length) + ') · at a <b>prompt</b>: ' + (tg.T || 0)
        + ' <span class="muted">(photo = mentions a photo, outfit, hair, "here/burası" or is a compliment; otherwise prompt)</span>');

      /* 6. length */
      const E = N.effort;
      body = ui.card(root, {
        title: 'Comment length',
        headline: 'Your median comment is ' + E.medianChars + ' characters / ' + E.medianWords + ' words; a typical first message in the paper is 42 characters / 8 words.',
        note: 'Characters = Unicode code points incl. spaces; words = letter/number tokens. Paper: Zhang & Yasseri (first messages average 8 words / 42 characters). '
          + 'Rudder (OkCupid, 2014) found the fastest replies for first messages of 40–60 characters; ' + pct(E.sweet) + ' of your comments fall in that band.',
      });
      ch.hist(div(body), { values: E.chars.map((c) => Math.max(1, c)), log: true, bins: 18, xLabel: 'characters per comment (log scale)', yLabel: 'comments',
        markers: [{ x: 42, label: 'paper 42' }, { x: E.medianChars, label: 'you ' + E.medianChars }] });
      ch.compare(div(body, 'margin-top:8px'), { rows: [
        { label: 'Characters (median)', you: E.medianChars, ref: 42, refLabel: 'paper mean' },
        { label: 'Words (median)', you: E.medianWords, ref: 8, refLabel: 'paper mean' },
      ], refLegend: 'Zhang & Yasseri' });

      /* 7. effort vs time */
      const dec = E.decision;
      body = ui.card(root, {
        title: 'Effort costs time',
        headline: dec.n >= 10 && dec.rho != null
          ? (dec.rho > 0.1 ? 'Longer comments take longer to write: ' : dec.rho < -0.1 ? 'Oddly, longer comments came faster: ' : 'Comment length barely relates to time spent: ') + 'Spearman ρ = ' + num(dec.rho, 2) + ' (n = ' + dec.n + ').'
          : 'Too few comments with a measurable decision time to test this.',
        note: 'Time = seconds since your previous swipe in the same session (sessions break at 10-minute gaps; gaps under 0.5 s are dropped), so it includes reading the profile. '
          + 'Median time: commented like ' + secs(dec.medComment) + ' (n = ' + dec.nComment + '), plain like ' + secs(dec.medPlain) + ' (n = ' + dec.nPlain + '), skip ' + secs(dec.medSkip) + ' (n = ' + dec.nSkip + '). '
          + 'Spearman = rank correlation, robust to the long tail; p ' + (dec.p == null ? '= –' : dec.p < 0.001 ? '< 0.001' : '≈ ' + num(dec.p, 3)) + ' (normal approximation). Costly-signalling reading: a long comment is a visible proof of time spent.',
      });
      if (dec.points.length) ch.scatter(div(body), { points: dec.points.map((p) => ({ x: p.x, y: p.y })), xLabel: 'comment length (characters)', yLabel: 'seconds on the profile', yFmt: (v) => Math.round(v) + ' s' });

      /* 8. reused lines */
      const RU = N.reuse;
      body = ui.card(root, {
        title: 'Lines you copy-paste',
        headline: RU.clusters.length
          ? RU.clusters.length + ' line' + (RU.clusters.length > 1 ? 's were' : ' was') + ' sent (nearly) verbatim to ' + RU.nInClusters + ' profiles — ' + pct(RU.share) + ' of comments; the other ' + pct(1 - RU.share) + ' are one-offs.'
          : 'You never copy-pasted a comment: every one of your ' + C.length + ' comments is a one-off.',
        note: 'Near-duplicates: lower-case, strip diacritics and punctuation, compare character-trigram sets; two comments are linked when Jaccard similarity ≥ ' + RU.threshold + ', and linked comments form a cluster. '
          + 'This finds copy-paste, not the same idea re-worded. Game-theory reading: a reused line is a cheap mass strategy, a one-off is a bespoke (costlier, more credible) signal.'
          + (N.validation && N.validation.repeats ? ' Against the hand-marked repeats: precision ' + pct(N.validation.repeats.precision) + ', recall ' + pct(N.validation.repeats.recall) + ' (the human also grouped re-worded ideas).' : ''),
      });
      if (RU.clusters.length) {
        ui.table(body, { cols: [{ key: 'size', label: 'times' }, { key: 'span', label: 'over' }, { key: 'rep', label: 'Line', html: (v) => T(v) }],
          rows: RU.clusters.map((c) => ({ size: c.size, span: c.spanDays < 1 ? 'same day' : num(c.spanDays, 0) + ' days', rep: c.rep })), maxRows: 10 });
      }

      /* 9. punctuation & laughter */
      const PC = N.punct.comments;
      const lt = N.laughter.comments.types;
      body = ui.card(root, {
        title: 'Questions, exclamations, laughter',
        headline: pct(PC.qRate) + ' of your comments contain a "?" (paper: 37%) and ' + pct(PC.exclRate) + ' an "!" (paper: 21%).',
        note: '"?" and "!" are counted literally, as in Zhang & Yasseri (their numbers are for all messages). "Question-like" also counts Turkish questions without a question mark (mı/mi/mu/mü particles, "ne dinliyorsun"): '
          + pct(PC.qLikeRate) + '. Laughter = haha/hehe, lol/lmao, xd, sjsj, jaja, keyboard smash (≥ 5 home-row letters with few vowels: "hahdhsa") or 😂🤣💀. Emoji include :) style emoticons.',
      });
      ch.compare(div(body), { rows: [
        { label: 'contain "?"', you: PC.qRate * 100, ref: 37, refLabel: 'paper', fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' },
        { label: 'contain "!"', you: PC.exclRate * 100, ref: 21, refLabel: 'paper', fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' },
      ], refLegend: 'Zhang & Yasseri' });
      ui.tiles(div(body, 'margin-top:10px'), [{ value: pct(PC.qLikeRate), label: 'question-like', sub: 'incl. mı/mi without "?"' }, { value: pct(PC.emojiRate, 1), label: 'with emoji' }, { value: pct(PC.laughRate, 1), label: 'with laughter' }]);
      if (lt.length || N.emoji.comments.length) div(body, 'margin-top:8px;font-size:15px', (lt.length ? 'Laughter: ' + lt.map((x) => esc(x.k) + ' ×' + x.n).join(', ') + '. ' : '') + (N.emoji.comments.length ? 'Emoji: ' + N.emoji.comments.slice(0, 12).map((x) => esc(x.e) + '×' + x.n).join(' ') : ''));

      /* 10. comments -> chats */
      const CV = N.conversion;
      const small = CV.nLinkedComment < 30;
      body = ui.card(root, {
        title: 'Which comments became chats', wide: true,
        headline: CV.nChats
          ? CV.nLinkedComment + ' of your ' + C.length + ' comments can be tied to a chat (' + pct(CV.comment.rate) + ')' + (CV.plain.n ? '; plain likes: ' + CV.plain.k + ' of ' + CV.plain.n + ' (' + pct(CV.plain.rate) + ').' : '.')
          : 'No chats in this export, so no comment can be linked to a conversation.',
        note: 'The export has no match ids on likes. Link rule: a chat whose first message you sent ≤ 10 min after a like is tied to that like (' + CV.nLinkedTime + ' chats; this usually means they had liked you first and you liked back, so the comment did not cause the match). '
          + (CV.usedHand ? 'Plus ' + CV.nLinkedHand + ' links read by hand from the conversations (hand-label file). ' : '')
          + 'Rates with Wilson 95% confidence intervals. ' + (small ? '⚠ Only ' + CV.nLinkedComment + ' linked comments: differences between styles are mostly noise — read the intervals, not the bars.' : ''),
      });
      if (CV.nChats && CV.nLinkedComment) {
        const g2 = div(body, 'display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px');
        const rowsS = CV.byStyle.filter((r) => r.n >= 3);
        ch.bar(div(g2), { data: rowsS.map((r) => ({ label: r.label + ' (n=' + r.n + ')', value: r.rate * 100, note: r.k + '/' + r.n + ', 95% CI ' + pct(r.lo) + '–' + pct(r.hi) })), horizontal: true, fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' });
        ui.table(div(g2), { cols: [{ key: 'label', label: 'Topic' }, { key: 'kn', label: 'chats / n' }, { key: 'ci', label: 'rate (95% CI)' }],
          rows: CV.byTopic.filter((r) => r.n >= 3).sort((a, b) => b.rate - a.rate).map((r) => ({ label: r.label, kn: r.k + ' / ' + r.n, ci: pct(r.rate) + ' (' + pct(r.lo) + '–' + pct(r.hi) + ')' })) });
      }

      /* 11. distinctive words */
      const DW = N.distinct.commentsVsMessages;
      const topA = filt(DW.a, 'likeText', DW.docsA).filter((w) => w.word !== '(laughter)')[0];
      body = ui.card(root, {
        title: 'Distinctive words', wide: true,
        headline: (DW.a.length || DW.b.length) ? 'The word most typical of your like comments (vs your chats) is ' + (topA ? '"' + topA.word + '"' : 'hidden') + (DW.b[0] && DW.b[0].word === '(laughter)' ? '; of your chats, laughter.' : '.') : 'Not enough text to find distinctive words.',
        note: 'Weighted log-odds ratio with an informative Dirichlet prior (Monroe, Colaresi & Quinn 2008), prior = the pooled word counts of both corpora; bar = z-score, bold = |z| ≥ 1.96. '
          + 'Tokens are lower-cased Turkish-aware (İ→i, I→ı only inside visibly Turkish words), diacritics folded so "çok" = "cok", Turkish + English stop words removed, laughter merged into "(laughter)". '
          + 'When text is hidden, only words used in ≥ 3 different messages and never capitalised mid-sentence (likely names) are shown.',
      });
      wordLists(body, DW, { keyA: 'likeText', keyB: 'messages' });
      const CW = N.distinct.convertedVsNot;
      if (CW && CW.a.concat(CW.b).some((w) => Math.abs(w.z) >= 1.96)) {
        div(body, 'margin-top:16px;font-weight:700', 'Comments that turned into chats vs the rest <span class="muted" style="font-weight:400">(n is small — treat as anecdote)</span>');
        wordLists(div(body), CW, { keyA: 'likeText', keyB: 'likeText' });
      }
    },
  });
  HA.nlpViews = Object.assign(HA.nlpViews || {}, { wordLists, pct, num, div, esc });
})();

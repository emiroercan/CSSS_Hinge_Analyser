// View "Your texting": NLP on the user's own sent chat messages (HA.nlp.compute -> ctx.N.texting). nlp agent.
(function () {
  const HA = window.HA = window.HA || {};
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (x, d) => (x == null || !isFinite(x) ? '–' : (x * 100).toFixed(d == null ? 0 : d) + '%');
  const num = (x, d) => (x == null || !isFinite(x) ? '–' : (+x).toFixed(d == null ? 0 : d).replace(/\.0+$/, ''));
  const div = (p, css, html) => { const d = document.createElement('div'); if (css) d.style.cssText = css; if (html != null) d.innerHTML = html; p.appendChild(d); return d; };
  const LN = { TR: 'Turkish', EN: 'English', MIX: 'Mixed' };
  const ONE_SIDE = 'The export holds only the messages YOU sent — never theirs.';

  HA.views.register({
    id: 'texting', title: 'Your texting', order: 45,
    render(root, D, ctx) {
      const N = ctx.N, ui = ctx.ui, ch = ctx.charts, P = ctx.privacy;
      const T = N && N.texting;
      if (!T || !T.nText) {
        ui.card(root, { title: 'Your texting', headline: 'This export has no chat messages to analyse.', note: ONE_SIDE + ' Either you never messaged a match, or the chat_message table is missing.' });
        return;
      }
      const M = (s) => P.html('messages', s);
      const matches = P.allowed('matches');

      /* 1. overview */
      let body = ui.card(root, {
        title: 'One side of the conversation',
        headline: 'You sent ' + T.nMsgs + ' messages in ' + T.nChats + ' chats — a median of ' + num(T.medianPerChat) + ' per chat; in the paper people send 4–5.',
        note: ONE_SIDE + ' So every number here is about your half. Paper (Zhang & Yasseri): women send a median of 4, men 5 messages per conversation; a mutual conversation has a median of 8 messages in total (both sides). '
          + (T.nVoice ? T.nVoice + ' voice notes and ' : '') + (T.nEmpty ? T.nEmpty + ' messages without text are excluded from the text analysis.' : ''),
      });
      ui.tiles(body, [
        { value: T.nMsgs, label: 'messages sent' }, { value: T.nChats, label: 'chats' },
        { value: num(T.medianPerChat), label: 'median per chat', sub: 'paper: 4–5 (one side)' },
        { value: pct(T.singleShare), label: 'chats with 1 message', sub: 'not comparable to the paper: unanswered matches are invisible here' },
      ]);
      ch.hist(div(body, 'margin-top:12px'), { values: T.perChat.map((n) => Math.max(1, n)), log: true, bins: 14, xLabel: 'messages you sent per chat (log scale)', yLabel: 'chats',
        markers: [{ x: 4.5, label: 'paper 4–5' }, { x: T.medianPerChat, label: 'you ' + num(T.medianPerChat) }] });

      /* 2. length */
      body = ui.card(root, {
        title: 'Message length',
        headline: 'Your median message is ' + num(T.medianWords) + ' words (' + num(T.medianChars) + ' characters); the paper\'s median is 8 words.',
        note: 'Words = letter/number tokens; emoji are not words. Mean ' + num(T.meanWords, 1) + ' words. Short messages in fast back-and-forth are normal: a reply like "super" is 1 word.',
      });
      ch.hist(div(body), { values: T.words.map((w) => Math.max(1, w)), log: true, bins: 14, xLabel: 'words per message (log scale)', yLabel: 'messages',
        markers: [{ x: 8, label: 'paper 8' }, { x: T.medianWords, label: 'you ' + num(T.medianWords) }] });

      /* 3. bursts */
      const Bu = T.bursts;
      body = ui.card(root, {
        title: 'Double texting',
        headline: 'Your messages come in bursts: ' + pct(Bu.multiShare) + ' of your bursts hold 2+ messages sent within 2 minutes of each other (mean ' + num(Bu.meanSize, 1) + ').',
        note: 'A burst = consecutive messages in one chat with ≤ 2 min between them; ' + Bu.nTurns + ' bursts in total, the longest ' + Bu.maxSize + ' messages. '
          + 'Caveat: because their replies are not in the export, a lively back-and-forth also looks like one long burst — this is an upper bound on double-texting, not a measurement of it.',
      });
      ch.bar(div(body), { data: Bu.hist.map((h) => ({ label: h.label + (h.label === '1' ? ' message' : ' messages'), value: h.value })), fmt: (v) => String(v) });

      /* 4. effort decay */
      const dp = T.decay.byPos.filter((b) => b.n);
      const first = dp[0], late = dp[dp.length - 1];
      const early = T.decay.byPos[1] && T.decay.byPos[1].n ? T.decay.byPos[1] : first;
      body = ui.card(root, {
        title: 'Effort over a conversation', wide: true,
        headline: dp.length >= 2 ? 'Your messages ' + (late.mean < early.mean ? 'shrink' : 'grow') + ' from ' + num(early.mean, 1) + ' words (' + early.label + ' message) to ' + num(late.mean, 1) + ' words (' + late.label + ').' : 'Too few messages to see a trend.',
        note: 'Mean words per message by its position among the messages you sent in that chat, and by day since your first message in the chat. '
          + 'Spearman ρ (position vs words) = ' + num(T.decay.spearman.rho, 2) + ' over ' + T.decay.spearman.n + ' messages. '
          + 'Caveat: long chats dominate the late buckets, so this mixes "effort fades" with "chatty chats use short replies".',
      });
      const g = div(body, 'display:grid;grid-template-columns:1fr 1fr;gap:18px');
      const gA = div(g, 'min-width:0'), gB = div(g, 'min-width:0');
      div(gA, 'font-weight:700', 'Mean words, by message number'); div(gB, 'font-weight:700', 'Mean words, by day of the chat');
      ch.bar(div(gA), { data: T.decay.byPos.map((b) => ({ label: b.label, value: b.mean || 0, note: 'n = ' + b.n + ', median ' + num(b.median) })), fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(1) });
      ch.bar(div(gB), { data: T.decay.byDay.map((b) => ({ label: b.label, value: b.mean || 0, note: 'n = ' + b.n + ', median ' + num(b.median) })), fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(1) });

      /* 5. code-switching */
      const L = T.lang;
      const dom = L.chatsByDominant;
      body = ui.card(root, {
        title: 'Code-switching',
        headline: L.nSwitchChats + ' of ' + T.nChats + ' chats switch between Turkish and English' + (dom.TR || dom.EN ? '; ' + (dom.TR || 0) + ' are mostly Turkish, ' + (dom.EN || 0) + ' mostly English.' : '.'),
        note: 'Language per message with the same word-voting rules as comments (Turkish incl. ASCII and Greek-script Turkish). A switch = two consecutive language-bearing messages in different languages; '
          + 'very short messages ("super", "oha") are usually "unclear" and skipped. ' + L.nSwitches + ' switches in total. Caveat: a quoted English song, film or show title inside a Turkish chat also counts as a switch.',
      });
      const lc = L.counts, lk = Object.keys(lc).sort((a, b) => lc[b] - lc[a]);
      ch.bar(div(body), { data: lk.map((k) => ({ label: k, value: lc[k], note: pct(lc[k] / T.nText) })), horizontal: true });
      if (L.examples.length && P.allowed('messages')) {
        const ex = div(body, 'margin-top:10px;font-size:15px');
        div(ex, 'font-weight:700', 'Switch points');
        const exs = L.examples.filter((e) => e.before.split(/\s+/).length >= 3 && e.after.split(/\s+/).length >= 3);
      for (const e of (exs.length ? exs : L.examples).slice(0, 4)) {
          div(ex, 'margin:6px 0;line-height:1.35', (matches ? '<span class="muted">' + esc(P.alias(e.chat)) + ', msg ' + e.pos + ':</span> ' : '')
            + M(e.before) + ' <span style="color:var(--accent)">→ ' + LN[e.to] + ':</span> ' + M(e.after));
        }
      }

      /* 6. dropped letters */
      const dc = N.lang.diacritics;
      body = ui.card(root, {
        title: 'Turkish without Turkish letters',
        headline: 'In chats you skip Turkish letters in ' + pct(dc.messages.rate) + ' of the words that need them' + (dc.comments.need ? ' — in like comments ' + pct(dc.comments.rate) + '.' : '.'),
        note: 'Counted only on a fixed lexicon of common Turkish words that contain ç ğ ı ö ş ü (e.g. çok, için, değil, güzel, şey): written as "cok/icin/degil" = dropped. '
          + 'Words: ' + dc.messages.need + ' in chats, ' + dc.comments.need + ' in comments. A lower rate in comments would mean you "dress up" for the first impression.',
      });
      ui.tiles(body, [
        { value: pct(dc.comments.rate), label: 'letters dropped in like comments', sub: dc.comments.dropped + ' of ' + dc.comments.need + ' words' },
        { value: pct(dc.messages.rate), label: 'letters dropped in chats', sub: dc.messages.dropped + ' of ' + dc.messages.need + ' words' },
      ]);

      /* 7. last words */
      const La = T.last;
      body = ui.card(root, {
        title: 'Last words',
        headline: La.nDead ? 'In ' + La.lastQ + ' of ' + La.nDead + ' ended chats your last message had a "?" (' + pct(La.rate) + ') — vs ' + pct(La.overallQRate, 1) + ' of your other messages.' : 'No chat has gone quiet yet (all had activity in the last 14 days of the export).',
        note: 'Ended = no message from you in the last 14 days before the end of the export. Since their messages are missing we cannot tell who went silent; a question left as the last message is a ghosting proxy (you asked, nothing came that you answered). '
          + 'Wilson 95% CI for the last-message rate: ' + pct(La.lo) + '–' + pct(La.hi) + '. Your last turn was a multi-message burst in ' + pct(La.lastMultiRate) + ' of ended chats (all turns: ' + pct(La.multiShare) + ').',
      });
      ch.compare(div(body), { rows: [
        { label: 'last message has "?"', you: (La.rate || 0) * 100, ref: (La.overallQRate || 0) * 100, refLabel: 'other msgs', fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' },
        { label: 'any message has "?" (paper)', you: (T.questions.qRate || 0) * 100, ref: 37, refLabel: 'paper', fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' },
        { label: 'last msg question-like (mı/mi)', you: (La.lastQLikeRate || 0) * 100, ref: (La.overallQLikeRate || 0) * 100, refLabel: 'other msgs', fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' },
      ], refLegend: 'reference' });

      /* 8. handoff */
      const H = T.handoff;
      body = ui.card(root, {
        title: 'Moving off the app',
        headline: H.nChats ? 'You moved ' + H.nChats + ' of ' + T.nChats + ' chats to ' + Object.keys(H.kinds).sort((a, b) => H.kinds[b] - H.kinds[a])[0] + ', at a median of your message ' + num(H.medianPos) + ' — ' + pct(H.lastShare) + ' of the time within your last 3 messages.' : 'No message mentions Instagram, WhatsApp, a phone number or an @handle.',
        note: 'Detected by patterns: insta/instagram/ig (incl. Turkish case endings: "instadan"), whatsapp/wp/telegram/numara/number, an @handle, or 10+ digits. '
          + 'Paper: phone numbers are swapped in 19% of mutual conversations, typically on the last message, around message 22–27 counting BOTH sides — your count is your messages only, so the same moment would read lower. '
          + 'After the handoff the conversation leaves Hinge, which is why chats "end" there.',
      });
      if (H.nChats) {
        ch.compare(div(body), { rows: [
          { label: 'chats with a handoff', you: H.share * 100, ref: 19, refLabel: 'paper (mutual)', fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' },
          { label: 'position (your message #)', you: H.medianPos, ref: 24.5, refLabel: 'paper 22–27 (both sides)' },
          { label: 'position, % of the way in', you: H.medianRel * 100, ref: 100, refLabel: 'paper: last msg', fmt: (v) => v == null || !isFinite(v) ? '–' : v.toFixed(0) + '%' },
        ], refLegend: 'Zhang & Yasseri' });
        if (matches) ui.table(div(body, 'margin-top:8px'), { cols: [{ key: 'm', label: 'Chat' }, { key: 'pos', label: 'at message' }, { key: 'kind', label: 'via' }, { key: 't', label: 'Message', html: (v) => M(v) }],
          rows: H.items.map((h) => ({ m: P.alias(h.chat), pos: h.pos + ' of ' + h.total, kind: h.kind, t: h.text })) });
      }

      /* 9. laughter & emoji */
      const lt = T.vocab.types, em = T.vocab.emoji;
      const top = lt[0];
      body = ui.card(root, {
        title: 'Laughter & emoji',
        headline: pct(T.questions.laughRate) + ' of your messages laugh' + (top ? ', mostly by ' + top.k + (top.k === 'keyboard smash' ? ' ("hahdhsa")' : '') : '') + '; ' + pct(T.questions.emojiRate, 1) + ' use an emoji.',
        note: 'Laughter types: haha/hehe, lol/lmao, xd, sjsj/ksks, jaja, keyboard smash (≥ 5 home-row letters a s d f g h j k l with few vowels and some h/j/s: "hdhdhsjs") and 😂🤣😹💀. '
          + 'Like comments laugh in ' + pct(N.punct.comments.laughRate, 1) + ' of cases — first impressions are more composed than chats.',
      });
      if (lt.length) ch.bar(div(body), { data: lt.map((x) => ({ label: x.k, value: x.n })), horizontal: true });
      if (em.length) div(body, 'margin-top:8px;font-size:18px', em.slice(0, 16).map((x) => esc(x.e) + '<span class="muted" style="font-size:13px">×' + x.n + '</span>').join('  '));

      /* 10. early vs late words */
      const EL = T.distinct.earlyLate;
      body = ui.card(root, {
        title: 'Early vs late words', wide: true,
        headline: (EL.a.length || EL.b.length) ? 'What you talk about in your first 5 messages vs later in a chat.' : 'Not enough messages to compare early and late words.',
        note: 'Weighted log-odds with informative Dirichlet prior (Monroe et al. 2008); first 5 of your messages per chat (' + EL.nA + ') vs the rest (' + EL.nB + '). Bar = z-score, bold = |z| ≥ 1.96. '
          + 'With text hidden, only words used in ≥ 3 messages and never capitalised mid-sentence are shown.',
      });
      if (HA.nlpViews && HA.nlpViews.wordLists) HA.nlpViews.wordLists(body, EL, { keyA: 'messages', keyB: 'messages' });

      /* 11. per chat */
      if (matches) {
        body = ui.card(root, {
          title: 'Chat by chat', wide: true,
          headline: 'Your ' + T.nChats + ' chats, one row each.',
          note: 'Only shown when "per-match detail" is on. Language = dominant language of your messages; handoff = your message number where you suggested Instagram/phone.',
        });
        ui.table(body, { cols: [{ key: 'm', label: 'Chat' }, { key: 'start', label: 'Started' }, { key: 'n', label: 'your msgs' }, { key: 'days', label: 'first→last' },
          { key: 'mw', label: 'median words' }, { key: 'lang', label: 'language' }, { key: 'sw', label: 'switches' }, { key: 'h', label: 'handoff' }, { key: 'q', label: 'last msg "?"' }],
        rows: T.chats.map((c) => ({ m: P.alias(c.chat), start: HA.time && HA.time.fmtDate ? HA.time.fmtDate(c.first) : new Date(c.first).toISOString().slice(0, 10), n: c.n,
          days: c.days < 1 ? '< 1 day' : num(c.days, 0) + ' days', mw: num(c.medianWords), lang: LN[c.lang] || '–', sw: c.switches || '', h: c.handoff ? '#' + c.handoff : '', q: c.lastQ ? 'yes' : '' })), maxRows: 60 });
      }
    },
  });
})();

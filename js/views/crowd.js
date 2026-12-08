(function () {
  const HA = window.HA = window.HA || {};
  const KEYS = [
    ['seen', 'Profiles seen', v => Math.round(v).toLocaleString('en'), true],
    ['likeRate', 'Like rate', v => (v * 100).toFixed(1) + '%'],
    ['commentRate', 'Share of likes with a comment', v => (v * 100).toFixed(0) + '%'],
    ['chats', 'Conversations', v => Math.round(v).toLocaleString('en'), true],
    ['medSkipS', 'Median time to skip (s)', v => v.toFixed(1)],
    ['medPlainLikeS', 'Median time to like, no comment (s)', v => v.toFixed(1)],
    ['medCommentLikeS', 'Median time to like with comment (s)', v => v.toFixed(1)],
    ['medMsgsPerChat', 'Median messages you send per conversation', v => v.toFixed(1)],
    ['hotHandDiff', 'Momentum: P(like | after like) − P(like | after skip)', v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + ' pp'],
    ['fatigueDrop', 'Fatigue: like rate first 10 swipes − last bin', v => (v * 100).toFixed(1) + ' pp']
  ];
  const b64u = s => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = s => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  function encode(c) { const o = { v: 1 }; KEYS.forEach(k => { o[k[0]] = c[k[0]]; }); return 'HA1.' + b64u(JSON.stringify(o)); }
  function decode(line) {
    const m = /HA1\.([A-Za-z0-9_-]+)/.exec(line);
    if (!m) return null;
    try {
      const o = JSON.parse(unb64u(m[1]));
      if (!o || typeof o !== 'object' || o.v !== 1) return null;
      const out = {};
      KEYS.forEach(k => { out[k[0]] = typeof o[k[0]] === 'number' && isFinite(o[k[0]]) ? o[k[0]] : null; });
      return out;
    } catch (e) { return null; }
  }
  let pasted = '';
  const median = a => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };

  function strip(el, vals, you, fmt, log) {
    const W = 560, H = 54, pad = 14;
    const v = vals.filter(x => x !== null && isFinite(x));
    if (!v.length) { el.textContent = 'no data'; return; }
    const tf = log ? (x => Math.log10(Math.max(x, 1e-3))) : (x => x);
    let lo = Math.min.apply(null, v.concat(you === null ? [] : [you]).map(tf)), hi = Math.max.apply(null, v.concat(you === null ? [] : [you]).map(tf));
    if (hi === lo) { lo -= 1; hi += 1; }
    const X = x => pad + (tf(x) - lo) / (hi - lo) * (W - 2 * pad);
    const med = median(v);
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" style="max-height:70px">';
    s += '<line x1="' + pad + '" x2="' + (W - pad) + '" y1="34" y2="34" stroke="var(--muted)" stroke-opacity=".5"/>';
    const sorted = v.slice().sort((a, b) => a - b); let prev = null, stack = 0;
    sorted.forEach(x => {
      const px = X(x); stack = prev !== null && Math.abs(px - prev) < 7 ? stack + 1 : 0; prev = px;
      s += '<circle cx="' + px.toFixed(1) + '" cy="' + (30 - Math.min(stack, 3) * 6) + '" r="3.5" fill="var(--c1)" fill-opacity=".6"><title>' + fmt(x) + '</title></circle>';
    });
    s += '<line x1="' + X(med).toFixed(1) + '" x2="' + X(med).toFixed(1) + '" y1="6" y2="40" stroke="var(--accent)" stroke-width="2"><title>room median ' + fmt(med) + '</title></line>';
    s += '<text x="' + X(med).toFixed(1) + '" y="51" text-anchor="middle" font-size="11" fill="var(--accent)">median ' + fmt(med) + '</text>';
    if (you !== null) s += '<polygon points="' + X(you).toFixed(1) + ',36 ' + (X(you) - 6).toFixed(1) + ',46 ' + (X(you) + 6).toFixed(1) + ',46" fill="var(--you)"><title>you ' + fmt(you) + '</title></polygon>';
    s += '</svg>';
    el.innerHTML = s;
  }

  HA.views.register({
    id: 'crowd', title: 'The room', order: 90,
    render(root, D, ctx) {
      const B = ctx.B, ui = ctx.ui;
      const mine = B.crowd, code = encode(mine);
      let body = ui.card(root, {
        title: 'Your anonymous code', wide: true,
        headline: 'Send your code to the presenter.',
        note: 'The code is base64url of a small JSON with 10 rounded numbers (profiles seen, like rate, comment rate, conversations, median decision times, median messages per conversation, momentum and fatigue effects). '
          + 'It contains no text, names, dates, places or identifiers, and it is built entirely in your browser; nothing is sent anywhere unless you copy and send it yourself.'
      });
      const ta = document.createElement('textarea'); ta.readOnly = true; ta.value = code; ta.rows = 3; ta.style.cssText = 'width:100%;font-family:monospace;font-size:13px';
      body.appendChild(ta);
      const btn = document.createElement('button'); btn.textContent = 'Copy code'; btn.className = 'btn';
      btn.onclick = () => {
        const done = () => { btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = 'Copy code'; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, () => { ta.select(); document.execCommand('copy'); done(); });
        else { ta.select(); document.execCommand('copy'); done(); }
      };
      body.appendChild(btn);
      const det = document.createElement('details'); det.innerHTML = '<summary>What is inside?</summary>';
      const pre = document.createElement('pre'); pre.textContent = JSON.stringify(mine, null, 1); det.appendChild(pre); body.appendChild(det);

      body = ui.card(root, {
        title: 'The room', wide: true,
        headline: 'Paste the room’s codes below to see where you sit.',
        note: 'One code per line; anything that is not a valid HA1 code is ignored. Each dot is one participant, the line is the room median, the triangle is you (when your own code is among the pasted ones, or loaded from your data). '
          + 'Small rooms are noisy: read these as a picture, not as evidence.'
      });
      const pasteBox = document.createElement('textarea'); pasteBox.rows = 5; pasteBox.placeholder = 'HA1.eyJ2IjoxLC4uLn0\nHA1....'; pasteBox.style.cssText = 'width:100%;font-family:monospace;font-size:13px';
      const out = document.createElement('div');
      pasteBox.value = pasted;
      body.appendChild(pasteBox); body.appendChild(out);
      const draw = () => {
        pasted = pasteBox.value;
        const codes = pasteBox.value.split(/\r?\n/).map(decode).filter(Boolean);
        out.innerHTML = '';
        const n = document.createElement('p'); n.className = 'muted';
        n.textContent = codes.length ? codes.length + ' participant' + (codes.length === 1 ? '' : 's') + ' (valid codes).' : 'No valid codes yet.';
        out.appendChild(n);
        if (!codes.length) return;
        KEYS.forEach(k => {
          const vals = codes.map(c => c[k[0]]).filter(v => v !== null);
          const row = document.createElement('div'); row.style.margin = '.4em 0';
          const lab = document.createElement('div'); lab.textContent = k[1] + ' (n = ' + vals.length + ')'; lab.style.fontSize = '.9em';
          const st = document.createElement('div');
          row.appendChild(lab); row.appendChild(st); out.appendChild(row);
          strip(st, vals, mine[k[0]], k[2], !!k[3]);
        });
      };
      pasteBox.addEventListener('input', draw);
      if (pasted) draw();
    }
  });
})();

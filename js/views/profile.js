// Profile view: versions, churn, moving goalposts, self-presentation.
(function () {
  const HA = window.HA = window.HA || {};
  const memo = new WeakMap();
  const DAY = 86400000;
  const esc = s => HA.ui && HA.ui.esc ? HA.ui.esc(s) : String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  const allowed = k => HA.privacy.allowed(k);
  const pct = x => (Math.round(x * 1000) / 10) + '%';

  function injectStyle() {
    if (document.getElementById('pv-style')) return;
    const s = document.createElement('style');
    s.id = 'pv-style';
    s.textContent = `
.pv-line{display:flex;gap:14px;overflow-x:auto;padding:6px 2px 12px;align-items:flex-start}
.pv-ver{flex:0 0 190px;border:1px solid rgba(128,128,128,.35);border-radius:18px;padding:10px;background:rgba(128,128,128,.08)}
.pv-ver.cur{border-color:var(--you,#e6b800);box-shadow:0 0 0 1px var(--you,#e6b800)}
.pv-ver h4{margin:0 0 2px;font-size:.95em}
.pv-sub{font-size:.75em;color:var(--muted,#999);margin-bottom:6px}
.pv-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin-bottom:6px}
.pv-ph{aspect-ratio:3/4;border-radius:5px;background:rgba(128,128,128,.25);overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:.6em;color:var(--muted,#999);text-align:center}
.pv-ph img{width:100%;height:100%;object-fit:cover}
.pv-pr{font-size:.72em;border-top:1px solid rgba(128,128,128,.25);padding:4px 0}
.pv-pr b{display:block;color:var(--muted,#999);font-weight:600}
.pv-hid{color:var(--muted,#999);font-style:italic;font-size:.9em;padding:8px 0}
.pv-t{border-collapse:collapse;width:100%;font-size:.88em}
.pv-t th,.pv-t td{text-align:left;padding:3px 8px;border-bottom:1px solid rgba(128,128,128,.25)}
.pv-t td.n,.pv-t th.n{text-align:right}
`;
    document.head.appendChild(s);
  }
  function hiddenNote(body, key, extra) {
    const d = document.createElement('div');
    d.className = 'pv-hid';
    d.textContent = 'Hidden by your privacy settings (' + key + ').' + (extra ? ' ' + extra : '');
    body.appendChild(d);
  }
  function table(body, cols, rows) {
    const t = document.createElement('table');
    t.className = 'pv-t';
    t.innerHTML = '<thead><tr>' + cols.map(c => '<th class="' + (c.n ? 'n' : '') + '">' + esc(c.label) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr>' + cols.map(c => '<td class="' + (c.n ? 'n' : '') + '">' + (c.html ? r[c.key] : esc(r[c.key])) + '</td>').join('') + '</tr>').join('') + '</tbody>';
    body.appendChild(t);
  }

  function junk(p) {
    if (p.audio) return false;
    const a = (p.answer || '').trim();
    return a.length < 6 && a.indexOf(' ') < 0;
  }

  // ---------- compute ----------
  function dedupeMedia(list) {
    const m = new Map();
    list.forEach(x => m.set(x.id || x.path, x));
    return Array.from(m.values()).sort((a, b) => a.ms - b.ms);
  }
  function compute(D) {
    if (memo.has(D)) return memo.get(D);
    const media = (D.media || []).slice().sort((a, b) => a.ms - b.ms);
    const prompts = (D.prompts || []).slice().sort((a, b) => a.ms - b.ms);
    const evs = media.map(m => m.ms).concat(prompts.map(p => p.ms)).sort((a, b) => a - b);
    const sessions = [];
    let cur = null;
    evs.forEach(t => {
      if (cur && t - cur.end > 12 * 3600e3) { sessions.push(cur); cur = null; }
      if (!cur) cur = { start: t, end: t };
      cur.end = t;
    });
    if (cur) sessions.push(cur);
    const versions = sessions.map((s, i) => {
      const last = i === sessions.length - 1;
      let photos, pr;
      if (last) {
        photos = dedupeMedia(media.filter(m => m.active));
        const seen = new Set(); pr = [];
        prompts.filter(p => p.active).reverse().forEach(p => { const k = p.prompt || 'voice'; if (!seen.has(k)) { seen.add(k); pr.push(p); } });
        pr.reverse();
      } else {
        photos = dedupeMedia(media.filter(m => m.ms <= s.end)).slice(-6);
        const seen = new Set(); pr = [];
        prompts.filter(p => p.ms <= s.end).reverse().forEach(p => {
          if (pr.length >= 3 || junk(p)) return;
          const k = p.prompt || 'voice';
          if (!seen.has(k)) { seen.add(k); pr.push(p); }
        });
        pr.reverse();
      }
      return {
        start: s.start, end: s.end, current: last, photos, prompts: pr,
        newMedia: media.filter(m => m.ms >= s.start && m.ms <= s.end).length,
        newPrompts: prompts.filter(p => p.ms >= s.start && p.ms <= s.end).length
      };
    });
    const churn = {
      photosTotal: media.length, photosActive: media.filter(m => m.active).length,
      promptsTotal: prompts.length, promptsActive: prompts.filter(p => p.active).length,
      versions: versions.length
    };

    // ---- goalposts ----
    const num = v => { const x = parseFloat(v); return isFinite(x) ? x : null; };
    const lastMs = D.userHistory && D.userHistory.length ? D.userHistory[D.userHistory.length - 1].ms : 0;
    const hist = f => (D.fieldHistory ? D.fieldHistory(f) : []) || [];
    const ageFields = [];
    ['women', 'men', 'non_binary', ''].forEach(g => {
      ['min', 'max'].forEach(k => {
        const f = (g ? g + '_' : '') + 'age_pref_' + k;
        const h = hist(f).filter(x => num(x.value) != null);
        if (h.length) ageFields.push({ f, label: (g ? g.replace('_', '-') + ' ' : 'any ') + k, h, max: k === 'max', g });
      });
    });
    const dist = hist('max_distance').filter(x => num(x.value) != null);
    const intention = hist('dating_intention').filter(x => x.value);
    const gpref = hist('gender_preference').filter(x => x.value);
    // change events (skip first entry of each history = initial value)
    const raw = [];
    const addCh = (f, label, h, fmt) => h.forEach((x, i) => { if (i > 0) raw.push({ ms: x.ms, field: f, label, from: h[i - 1].value, to: x.value, fmt }); });
    ageFields.forEach(a => addCh(a.f, a.label + ' age', a.h));
    addCh('max_distance', 'max distance', dist);
    addCh('dating_intention', 'dating intention', intention);
    addCh('gender_preference', 'gender preference', gpref);
    raw.sort((a, b) => a.ms - b.ms);
    // group by local day
    const groups = [];
    raw.forEach(c => {
      const d = day(c.ms);
      const g = groups.length && groups[groups.length - 1].date === d ? groups[groups.length - 1] : null;
      if (g) g.items.push(c); else groups.push({ date: d, ms: c.ms, items: [c] });
    });
    const sw = D.swipes || [];
    groups.forEach(g => {
      let b = 0, bl = 0, a = 0, al = 0;
      sw.forEach(s => {
        if (s.ms >= g.ms - 14 * DAY && s.ms < g.ms) { b++; if (s.a !== 'S') bl++; }
        else if (s.ms >= g.ms && s.ms < g.ms + 14 * DAY) { a++; if (s.a !== 'S') al++; }
      });
      g.before = b; g.after = a;
      g.rb = b >= 10 ? bl / b : null; g.ra = a >= 10 ? al / a : null;
    });

    // ---- self-presentation ----
    const rowNow = D.userHistory && D.userHistory.length ? D.userHistory[D.userHistory.length - 1].row : {};
    const pres = [];
    const H = D.userHistory || [];
    const latest = k => { for (let i = H.length - 1; i >= 0; i--) { const x = H[i].row[k]; if (x != null && x !== '') return String(x); } return ''; };
    const keys = new Set();
    H.forEach(h => Object.keys(h.row).forEach(k => { if (/_displayed_on_profile$/.test(k)) keys.add(k); }));
    keys.forEach(k => {
      const base = k.replace(/_displayed_on_profile$/, '');
      let v = '';
      for (const c of [base, base + 's', base.replace(/_type$/, '_types')]) { v = latest(c); if (v) break; }
      v = v.trim();
      const filled = v !== '' && v !== '[]' && v !== '""';
      const shown = latest(k).toLowerCase() === 'true';
      pres.push({ field: base, filled, shown, value: v.replace(/^\[|\]$/g, '').replace(/"/g, '') });
    });
    pres.sort((a, b) => a.field.localeCompare(b.field));
    const res = { versions, churn, ageFields, dist, intention, gpref, groups, pres, lastMs, nChanges: raw.length };
    memo.set(D, res);
    return res;
  }

  // ---------- rendering helpers ----------
  function photoEl(D, m) {
    const d = document.createElement('div');
    d.className = 'pv-ph';
    if (!allowed('photos')) { d.textContent = m.isVideo ? 'video hidden' : 'photo hidden'; return d; }
    d.textContent = '…';
    if (D.fileURL && m.path) {
      D.fileURL(m.path).then(url => {
        if (!url || !allowed('photos') || !d.isConnected) return;
        const img = document.createElement('img');
        img.src = url; img.alt = ''; img.loading = 'lazy';
        d.textContent = ''; d.appendChild(img);
      }).catch(() => { d.textContent = 'n/a'; });
    } else d.textContent = 'n/a';
    return d;
  }
  function versionCard(D, v, idx) {
    const c = document.createElement('div');
    c.className = 'pv-ver' + (v.current ? ' cur' : '');
    const when = day(v.end);
    c.innerHTML = '<h4>v' + (idx + 1) + (v.current ? ' · now' : '') + '</h4><div class="pv-sub">' + when + '<br>+' + v.newMedia + ' photos, +' + v.newPrompts + ' answers' + '</div>';
    const g = document.createElement('div'); g.className = 'pv-grid';
    v.photos.forEach(m => g.appendChild(photoEl(D, m)));
    c.appendChild(g);
    v.prompts.forEach(p => {
      const r = document.createElement('div'); r.className = 'pv-pr';
      const q = p.prompt || 'Voice prompt';
      r.innerHTML = '<b>' + esc(q) + '</b>' + (p.audio && !p.answer ? '<i>voice answer</i>' : HA.privacy.html('prompts', p.answer || ''));
      c.appendChild(r);
    });
    return c;
  }
  function stepPoints(h, endMs) {
    const pts = [];
    h.forEach((x, i) => {
      if (i > 0) pts.push([x.ms, parseFloat(h[i - 1].value)]);
      pts.push([x.ms, parseFloat(x.value)]);
    });
    if (h.length && endMs > h[h.length - 1].ms) pts.push([endMs, parseFloat(h[h.length - 1].value)]);
    return pts;
  }
  function fieldLabel(f) { return f.replace(/_/g, ' '); }

  function render(root, D, ctx) {
    injectStyle();
    const P = compute(D);
    const ui = HA.ui, ch = HA.charts;

    // 1. versions
    {
      const v = P.versions, cur = v[v.length - 1];
      const body = ui.card(root, {
        title: 'Profile versions', wide: true,
        headline: v.length ? 'Your profile went through ' + v.length + ' versions; today it shows ' + cur.photos.length + ' photos and ' + cur.prompts.length + ' prompt answers.' : 'The export has no photo or prompt history.',
        note: 'A new version starts after a gap of more than 12 hours between edits. Older versions are an approximation: the export has no deletion log, so each is reconstructed as the last 6 photos uploaded and the last 3 non-trivial prompt answers up to then. The current version is exact (active flags).'
      });
      if (!v.length) { hiddenNote(body, 'no data'); }
      else {
        const line = document.createElement('div'); line.className = 'pv-line';
        v.forEach((x, i) => line.appendChild(versionCard(D, x, i)));
        body.appendChild(line);
      }
    }

    // 2. churn
    {
      const c = P.churn;
      const body = ui.card(root, {
        title: 'Churn',
        headline: 'You rebuilt your profile ' + c.versions + ' times and uploaded ' + c.photosTotal + ' photos to show ' + c.photosActive + '.',
        note: 'Rebuilds = editing sessions separated by more than 12 hours. "Active" means still on the profile at export time.'
      });
      ui.tiles(body, [
        { value: c.photosTotal, label: 'photos uploaded', sub: c.photosActive + ' on profile now' },
        { value: c.promptsTotal, label: 'prompt answers written', sub: c.promptsActive + ' active now' },
        { value: c.versions, label: 'editing sessions' },
        { value: c.photosTotal ? pct(1 - c.photosActive / c.photosTotal) : '–', label: 'of photos discarded' }
      ]);
    }

    // 3. goalposts: age window
    {
      const a = P.ageFields;
      const n = P.groups.length;
      const body = ui.card(root, {
        title: 'Moving the goalposts', wide: true,
        headline: n ? 'You changed your search settings on ' + n + ' different days (' + P.nChanges + ' individual changes).' : 'You never changed your search settings in the export period.',
        note: 'From the profile snapshots: age range wanted per gender group, maximum distance, dating intention, gender preference. A step line shows the value in force at each moment.'
      });
      if (a.length) {
        const holder = document.createElement('div'); body.appendChild(holder);
        const colors = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)'];
        const groups = Array.from(new Set(a.map(x => x.g)));
        ch.line(holder, {
          xType: 'time', yLabel: 'preferred age', yFmt: v => String(Math.round(v)),
          series: a.map(x => ({ name: (x.g || 'any') + (x.max ? ' max' : ' min'), points: stepPoints(x.h, P.lastMs), color: colors[groups.indexOf(x.g) % 4], dashed: x.max }))
        });
      }
      const sub = document.createElement('div'); sub.style.marginTop = '10px'; body.appendChild(sub);
      if (P.dist.length) {
        if (allowed('places')) {
          const h = document.createElement('div'); sub.appendChild(h);
          ch.line(h, { xType: 'time', yLabel: 'max distance', series: [{ name: 'max distance', points: stepPoints(P.dist, P.lastMs), color: 'var(--c5)' }] });
        } else hiddenNote(sub, 'places', 'Maximum distance changed ' + (P.dist.length - 1) + ' times.');
      }
      const rows = [];
      P.intention.forEach(x => rows.push({ date: day(x.ms), what: 'dating intention', v: x.value }));
      P.gpref.forEach(x => rows.push({ date: day(x.ms), what: 'gender preference', v: x.value }));
      rows.sort((x, y) => x.date < y.date ? -1 : 1);
      if (rows.length) table(sub, [{ key: 'date', label: 'Date' }, { key: 'what', label: 'Setting' }, { key: 'v', label: 'Became' }], rows);
    }

    // 4. effect on swiping
    {
      const g = P.groups.filter(x => x.rb != null && x.ra != null);
      const avg = g.length ? g.reduce((s, x) => s + (x.ra - x.rb), 0) / g.length : null;
      const body = ui.card(root, {
        title: 'Did loosening change your swiping?',
        headline: g.length ? 'After a settings change your like rate moved by ' + (avg >= 0 ? '+' : '') + (Math.round(avg * 1000) / 10) + ' points on average (' + g.length + ' changes with enough swipes).' : 'Not enough swipes around your settings changes to compare like rates.',
        note: 'Like rate = share of swipes that were likes or roses, in the 14 days before vs the 14 days after the day of change; at least 10 swipes needed on each side. Several changes on the same day are grouped. Observational, not causal.'
      });
      if (P.groups.length) {
        table(body, [
          { key: 'date', label: 'Date' }, { key: 'what', label: 'Changed', html: true },
          { key: 'b', label: 'Swipes before', n: true }, { key: 'rb', label: 'Like rate before', n: true },
          { key: 'a', label: 'Swipes after', n: true }, { key: 'ra', label: 'Like rate after', n: true }
        ], P.groups.map(x => ({
          date: x.date,
          what: esc(Array.from(new Set(x.items.map(i => i.label))).join(', ')) + ((x.items.some(i => i.field === 'max_distance') && !allowed('places')) ? ' (distance hidden)' : ''),
          b: x.before, rb: x.rb == null ? '–' : pct(x.rb), a: x.after, ra: x.ra == null ? '–' : pct(x.ra)
        })));
      }
    }

    // 5. self-presentation
    {
      const filled = P.pres.filter(x => x.filled), hid = filled.filter(x => !x.shown);
      const body = ui.card(root, {
        title: 'Self-presentation',
        headline: filled.length ? 'Of ' + filled.length + ' profile facts you filled in, you hid ' + hid.length + ' (' + pct(hid.length / filled.length) + ').' : 'No profile facts with visibility settings were found.',
        note: 'Goffman: the front stage is what you choose to show. Based on the *_displayed_on_profile flags in your latest snapshot. Field names are always shown; the values are identity-gated.'
      });
      if (P.pres.length) {
        table(body, [{ key: 'field', label: 'Field' }, { key: 'filled', label: 'Filled in' }, { key: 'shown', label: 'Shown on profile' }, { key: 'value', label: 'Value', html: true }],
          P.pres.map(x => ({ field: fieldLabel(x.field), filled: x.filled ? 'yes' : 'no', shown: x.shown ? 'shown' : 'hidden', value: x.filled ? HA.privacy.html('identity', x.value) : '' })));
      }
    }
  }

  HA.views.register({ id: 'profile', title: 'Your profile', order: 50, render });
})();

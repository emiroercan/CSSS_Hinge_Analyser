// Surveillance view: what Hinge keeps about you.
(function () {
  const HA = window.HA = window.HA || {};
  const memo = new WeakMap();
  const DAY = 86400000;
  const esc = s => HA.ui && HA.ui.esc ? HA.ui.esc(s) : String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const allowed = k => HA.privacy.allowed(k);
  const pct = x => (Math.round(x * 1000) / 10) + '%';
  const nf = n => Number(n).toLocaleString('en-US');
  const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  function injectStyle() {
    if (document.getElementById('sv-style')) return;
    const s = document.createElement('style');
    s.id = 'sv-style';
    s.textContent = `
.sv-hid{color:var(--muted,#999);font-style:italic;font-size:.9em;padding:8px 0}
.sv-t{border-collapse:collapse;width:100%;font-size:.85em}
.sv-t th,.sv-t td{text-align:left;vertical-align:top;padding:4px 8px;border-bottom:1px solid rgba(128,128,128,.25)}
.sv-t td.n,.sv-t th.n{text-align:right}
.sv-t tr.hl td{background:rgba(230,184,0,.18);font-weight:600}
.sv-list{margin:6px 0 0 18px;padding:0;line-height:1.5}
`;
    document.head.appendChild(s);
  }
  function hiddenNote(body, key, extra) {
    const d = document.createElement('div');
    d.className = 'sv-hid';
    d.textContent = 'Hidden by your privacy settings (' + key + ').' + (extra ? ' ' + extra : '');
    body.appendChild(d);
  }
  function table(body, cols, rows, opts) {
    const t = document.createElement('table');
    t.className = 'sv-t';
    t.innerHTML = '<thead><tr>' + cols.map(c => '<th class="' + (c.n ? 'n' : '') + '">' + esc(c.label) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr' + (r._hl ? ' class="hl"' : '') + '>' + cols.map(c => '<td class="' + (c.n ? 'n' : '') + '">' + (c.html ? r[c.key] : esc(r[c.key])) + '</td>').join('') + '</tr>').join('') + '</tbody>';
    body.appendChild(t);
  }
  function cleanList(v) { v = String(v == null ? '' : v).trim(); if (v === '[]') return '–'; if (v[0] === '[' && v[v.length - 1] === ']') return v.slice(1, -1).replace(/"\s*,\s*"/g, '"; "').replace(/^"|"$/g, ''); return v; }
  function maskIp(ip) {
    ip = String(ip || '');
    const i = Math.max(ip.lastIndexOf('.'), ip.lastIndexOf(':'));
    return i < 0 ? ip : ip.slice(0, i + 1) + 'x';
  }
  function weekStart(ms) {
    const d = new Date(ms); const wd = (d.getUTCDay() + 6) % 7;
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - wd);
  }

  function compute(D) {
    if (memo.has(D)) return memo.get(D);
    const reqs = D.requests || [];
    const calendar = {}, heat = WD.map(() => new Array(24).fill(0));
    reqs.forEach(r => { calendar[r.date] = (calendar[r.date] || 0) + 1; if (r.wd >= 0 && r.h >= 0) heat[r.wd][r.h]++; });
    const swipeDays = new Set((D.swipes || []).map(s => s.date));
    const activeDays = Object.keys(calendar);
    const noSwipe = activeDays.filter(d => !swipeDays.has(d)).length;
    // IPs
    const sorted = reqs.slice().sort((a, b) => a.ms - b.ms);
    const ipCount = new Map(); let changes = 0, prev = null; const perWeek = new Map();
    sorted.forEach(r => {
      ipCount.set(r.ip, (ipCount.get(r.ip) || 0) + 1);
      if (prev !== null && r.ip !== prev) { changes++; const w = weekStart(r.ms); perWeek.set(w, (perWeek.get(w) || 0) + 1); }
      prev = r.ip;
    });
    // paywall
    const pay = (D.consent || []).filter(c => /paywall/i.test(c.type || ''));
    const payMonth = {}; pay.forEach(p => payMonth[p.month] = (payMonth[p.month] || 0) + 1);
    const typeCount = {}; (D.consent || []).forEach(c => typeCount[c.type] = (typeCount[c.type] || 0) + 1);
    // swiping sessions (gap > 30 min)
    const sess = []; let cur = null;
    (D.swipes || []).forEach(s => {
      if (cur && s.ms - cur.end > 30 * 60e3) { sess.push(cur); cur = null; }
      if (!cur) cur = { start: s.ms, end: s.ms };
      cur.end = s.ms;
    });
    if (cur) sess.push(cur);
    const payMs = pay.map(p => p.ms).sort((a, b) => a - b);
    let sessWith = 0, payInSess = 0;
    sess.forEach(s => {
      const n = payMs.filter(t => t >= s.start - 60e3 && t <= s.end + 5 * 60e3).length;
      if (n) { sessWith++; payInSess += n; }
    });
    // snapshots
    const hist = D.userHistory || [], changed = {};
    for (let i = 1; i < hist.length; i++) {
      const a = hist[i - 1].row, b = hist[i].row;
      Object.keys(b).forEach(k => { if (k !== 'timestamp' && String(a[k] == null ? '' : a[k]) !== String(b[k] == null ? '' : b[k])) changed[k] = (changed[k] || 0) + 1; });
    }
    const topChanged = Object.keys(changed).map(k => ({ label: k.replace(/_/g, ' '), value: changed[k] })).sort((a, b) => b.value - a.value).slice(0, 12);
    const res = { reqs, calendar, heat, activeDays, noSwipe, swipeDays, ipCount, changes, perWeek, pay, payMonth, typeCount, sess, sessWith, payInSess, changed, topChanged };
    memo.set(D, res);
    return res;
  }

  function render(root, D, ctx) {
    injectStyle();
    const S = compute(D), ui = HA.ui, ch = HA.charts;
    const counts = D.counts || {};

    // 1. everything in the export
    {
      const keys = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
      const total = keys.reduce((s, k) => s + counts[k], 0);
      const selfie = keys.filter(k => /selfie/i.test(k)).reduce((s, k) => s + counts[k], 0);
      const body = ui.card(root, {
        title: 'Everything in your export', wide: true,
        headline: 'Hinge handed over ' + nf(total) + ' rows across ' + keys.length + ' tables.',
        note: 'One tile per table in the export. ' + (selfie ? 'Your selfie-verification records (' + selfie + ' rows, plus the stored selfie video/image) are in the export; this tool never displays them.' : 'No selfie-verification records found.')
      });
      ui.tiles(body, keys.map(k => ({ value: nf(counts[k]), label: k.replace(/_/g, ' ') })));
    }

    // 2. app activity
    {
      const n = S.reqs.length, days = S.activeDays.length;
      const body = ui.card(root, {
        title: 'App activity', wide: true,
        headline: n ? 'Hinge logged ' + nf(n) + ' requests from your phone on ' + days + ' days, and on ' + S.noSwipe + ' of them (' + pct(days ? S.noSwipe / days : 0) + ') you never swiped.' : 'No app request log in this export.',
        note: 'Each request is a network call the app made to Hinge (including background syncs), so some "active" days mean the app merely ran. Swipe days come from your likes, roses and skips. Times are in your local timezone.'
      });
      if (n) {
        const a = document.createElement('div'); body.appendChild(a);
        ch.calendar(a, { days: S.calendar });
        const b = document.createElement('div'); b.style.marginTop = '12px'; body.appendChild(b);
        ch.heat(b, { rows: WD, cols: Array.from({ length: 24 }, (_, i) => String(i)), values: S.heat });
      }
    }

    // 3. IP trail
    {
      const distinct = S.ipCount.size;
      const body = ui.card(root, {
        title: 'Your IP trail',
        headline: S.reqs.length ? 'Hinge saw ' + distinct + ' different IP addresses and watched your address change ' + nf(S.changes) + ' times.' : 'No IP log in this export.',
        note: 'Every request carries your IP address, which reveals your network and roughly where you were. Switches counted between consecutive requests. When shown, the last octet is masked.'
      });
      if (S.reqs.length) {
        const pts = Array.from(S.perWeek.keys()).sort((a, b) => a - b).map(w => [w, S.perWeek.get(w)]);
        if (pts.length > 1) {
          const h = document.createElement('div'); body.appendChild(h);
          ch.line(h, { xType: 'time', yLabel: 'IP switches per week', series: [{ name: 'IP switches', points: pts }] });
        }
        if (allowed('places')) {
          const rows = Array.from(S.ipCount.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10).map(e => ({ ip: maskIp(e[0]), n: nf(e[1]) }));
          table(body, [{ key: 'ip', label: 'Most used addresses (masked)' }, { key: 'n', label: 'Requests', n: true }], rows);
        } else hiddenNote(body, 'places', 'Addresses are not shown.');
      }
    }

    // 4. paywall
    {
      const n = S.pay.length;
      const body = ui.card(root, {
        title: 'Paywall',
        headline: n ? 'Hinge showed or logged a paywall action ' + nf(n) + ' times, touching ' + S.sessWith + ' of your ' + S.sess.length + ' swiping sessions.' : 'No paywall actions recorded.',
        note: 'From "records of consent history". A swiping session is a run of swipes with gaps under 30 minutes; a paywall counts if logged during it or within 5 minutes after.'
      });
      const months = Object.keys(S.payMonth).sort();
      if (months.length) { const h = document.createElement('div'); body.appendChild(h); ch.bar(h, { data: months.map(m => ({ label: m, value: S.payMonth[m] })) }); }
      const rows = Object.keys(S.typeCount).sort((a, b) => S.typeCount[b] - S.typeCount[a]).map(t => ({ t: t, n: nf(S.typeCount[t]) }));
      if (rows.length) table(body, [{ key: 't', label: 'Consent record type' }, { key: 'n', label: 'Records', n: true }], rows);
    }

    // 5. snapshots
    {
      const n = (D.userHistory || []).length;
      const body = ui.card(root, {
        title: 'Profile snapshots',
        headline: n ? 'Hinge saved ' + nf(n) + ' versions of your personal record.' : 'No profile snapshots in this export.',
        note: 'Every row of user data is a full copy of your record at that moment. Bars show how many times each field changed between consecutive snapshots (names only, never values).'
      });
      if (S.topChanged.length) { const h = document.createElement('div'); body.appendChild(h); ch.bar(h, { data: S.topChanged, horizontal: true }); }
    }

    // 6. CCPA
    {
      const rows = D.ccpa || [];
      const keys = rows.length ? Object.keys(rows[0]) : [];
      const parse = v => {
        v = String(v == null ? '' : v).trim();
        if (!v || v === '[]') return [];
        if (v[0] === '[') { try { const a = JSON.parse(v); if (Array.isArray(a)) return a.map(String).filter(Boolean); } catch (e) { /* fall through */ } }
        return [v];
      };
      const info = rows.map(r => ({ cat: String(r[keys[0]] || ''), cols: keys.slice(1).map(k => parse(r[k])) }));
      info.forEach(x => { x.empty = x.cols.every(c => !c.length); });
      const nEmpty = info.filter(x => x.empty).length, nProc = info.length - nEmpty;
      const find = re => info.find(x => re.test(x.cat));
      const geo = find(/geolocation/i), net = find(/internet (or|and) other electronic network/i), inf = find(/inference/i);
      const locRows = (D.userHistory || []).filter(h => ['latitude', 'longitude', 'hinge_location', 'location_area_1_long', 'location_country_short'].some(k => h.row[k] != null && h.row[k] !== '')).length;
      const body = ui.card(root, {
        title: 'CCPA disclosure', wide: true,
        headline: rows.length ? 'Hinge declares ' + nProc + ' categories of personal information as processed and ' + nEmpty + ' as not processed, yet your export holds location fields in ' + locRows + ' snapshots and ' + nf(S.reqs.length) + ' network requests.' : 'No CCPA report in this export.',
        note: 'The CCPA report lists, per category, the sources, purposes and third parties for the last 12 months. A category with nothing listed is one Hinge says it did not process. The inferences category is listed with no sources: they say they do not build that profile. Compare the empty rows with the export itself; this may reflect how the report was generated rather than anything else.'
      });
      if (rows.length) {
        const tie = [];
        if (geo && geo.empty) tie.push('The disclosure lists nothing for geolocation data, yet the export contains location fields in ' + locRows + ' profile snapshots (values never shown here).');
        if (net && net.empty) tie.push('The disclosure lists nothing for internet or other electronic network activity, yet the export contains ' + nf(S.reqs.length) + ' app requests with IP addresses.');
        if (inf && inf.empty) tie.push('Inferences about "psychological trends, predispositions, behavior, attitudes, intelligence, abilities" are declared with no sources; none appear in the export.');
        if (tie.length) {
          const ul = document.createElement('ul'); ul.className = 'sv-list';
          tie.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
          body.appendChild(ul);
        }
        const heads = ['Category', 'Sources', 'Purposes', 'Third parties'];
        const seen = new Map();
        const cell = (items, ci) => {
          if (!items.length) return '<span style="color:var(--muted,#999)">— none declared</span>';
          const sig = items.join('|');
          if (items.join(' ').length > 200) {
            const first = seen.get(sig);
            if (first) return '<i>same as ' + esc(first) + '</i>';
          }
          return '<ul class="sv-list" style="margin:0 0 0 14px">' + items.map(i => '<li>' + esc(i) + '</li>').join('') + '</ul>';
        };
        const t = document.createElement('table'); t.className = 'sv-t';
        let h = '<thead><tr>' + heads.map(x => '<th>' + esc(x) + '</th>').join('') + '</tr></thead><tbody>';
        info.forEach(x => {
          h += '<tr' + (/inference|geolocation|internet (or|and) other electronic|commercial information/i.test(x.cat) && x.empty ? ' class="hl"' : '') + '><td>' + esc(x.cat) + '</td>';
          x.cols.forEach((c, ci) => {
            const sig = c.join('|');
            let html;
            if (ci === 1 && c.join(' ').length > 200 && seen.has(sig)) html = '<i>same as "' + esc(seen.get(sig)) + '"</i>';
            else {
              html = cell(c, ci);
              if (ci === 1 && c.join(' ').length > 200) seen.set(sig, x.cat.split(/[ ,]/)[0]);
            }
            h += '<td>' + html + '</td>';
          });
          h += '</tr>';
        });
        t.innerHTML = h + '</tbody>';
        body.appendChild(t);
      }
    }

    // 7. what's missing
    {
      const body = ui.card(root, {
        title: "What's missing", wide: true,
        headline: 'The export holds only your side: no likes you received, no match list, and no desirability score.',
        note: 'Bruch & Newman (2018) measure desirability from the whole network of who contacts whom; it cannot be computed from one person\'s edges. Hinge has the full graph, you get one side of it.'
      });
      const ul = document.createElement('ul'); ul.className = 'sv-list';
      ['Likes and roses you received', 'Who you matched with, and when', 'Their messages to you (only yours are exported)', 'Your desirability or ranking score, and your position in anyone else\'s feed', 'Which profiles the recommendation algorithm chose to show you, and which it withheld']
        .forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
      body.appendChild(ul);
    }

    // 8. spending
    {
      const P = D.purchases || { subs: [], boosts: [], alacarte: [] };
      const subs = P.subs || [], nAll = subs.length + (P.boosts || []).length + (P.alacarte || []).length;
      const usd = subs.reduce((s, x) => s + (x.usd || 0), 0);
      const body = ui.card(root, {
        title: 'Spending',
        headline: allowed('money') ? (nAll ? 'You spent about $' + Math.round(usd) + ' on ' + subs.length + ' subscriptions (plus ' + ((P.boosts || []).length + (P.alacarte || []).length) + ' boosts and one-off purchases).' : 'You never paid Hinge.') : (nAll ? 'You made ' + nAll + ' purchases from Hinge.' : 'You never paid Hinge.'),
        note: 'Subscription prices converted to USD by Hinge ("usd_price"). Boosts and one-off purchases are counted but not priced here.'
      });
      if (!allowed('money')) { if (nAll) hiddenNote(body, 'money', 'Amounts and dates are not shown.'); }
      else if (subs.length) {
        table(body, [{ key: 'd', label: 'Started' }, { key: 'e', label: 'Ended' }, { key: 'p', label: 'Price', n: true }, { key: 'u', label: 'USD', n: true }],
          subs.map(s => ({ d: new Date(s.startMs || s.ms).toISOString().slice(0, 10), e: s.endMs ? new Date(s.endMs).toISOString().slice(0, 10) : '', p: s.price == null ? '–' : s.price + ' ' + (s.currency || ''), u: s.usd != null ? '$' + (Math.round(s.usd * 100) / 100) : '–' })));
      }
    }
  }

  HA.views.register({ id: 'surveillance', title: 'What Hinge keeps', order: 60, render });
})();

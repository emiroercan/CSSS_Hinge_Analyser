// HA.charts — hand-written SVG charts sized to the container width, coloured with CSS variables
// (--c1..--c6, --accent, --you, --muted, --fg, --grid, --surface). Each function replaces el's content.
//   bar, hist, line, heat, funnel, scatter, calendar, compare (see docs/CONTRACT.md); extras: donut, fmtNum
// Every mark has a <title> tooltip. Charts are static (re-render on resize / privacy change).
(function () {
  const HA = window.HA = window.HA || {};
  const NS = 'http://www.w3.org/2000/svg';
  const FONT = 16;      // base label size (px at 1:1) — readable on a projector
  const SMALL = 14;
  const hs = () => (HA.charts && HA.charts.heightScale) || 1;      // presenter mode makes charts taller
  const rs = () => Math.min(1.25, hs());

  // ---------- helpers ----------
  function mk(tag, attrs, parent, text) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function tip(node, s) { if (s != null && s !== '') mk('title', null, node, String(s)); return node; }
  function widthOf(el) {
    const w = el.getBoundingClientRect ? el.getBoundingClientRect().width : 0;
    return Math.max(280, Math.round(w || el.clientWidth || 720));
  }
  function svgIn(el, W, H, cls) {
    el.innerHTML = '';
    const s = mk('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', class: 'ha-chart ' + (cls || ''), role: 'img',
      preserveAspectRatio: 'xMidYMid meet', style: `max-height:${H}px` }, el);
    return s;
  }
  function empty(el, msg) { el.innerHTML = '<div class="chart-empty">' + (msg || 'No data') + '</div>'; }
  function fmtNum(v) {
    if (v == null || !isFinite(v)) return '–';
    const a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (a >= 1e4) return (v / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'k';
    if (a >= 100 || Number.isInteger(v)) return Math.round(v).toLocaleString('en-US');
    if (a >= 10) return v.toFixed(1).replace(/\.0$/, '');
    return (Math.round(v * 100) / 100).toString();
  }
  function niceStep(span, count) {
    const raw = span / Math.max(1, count);
    const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  function ticks(min, max, count) {
    if (!(max > min)) { max = min + 1; }
    const step = niceStep(max - min, count || 5);
    const out = [];
    const lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step; // cover [min, max]
    for (let v = lo; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
    return out;
  }
  function textW(s, size) { return String(s).length * (size || FONT) * 0.56; }
  function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  // right-aligned label wrapped to at most two lines inside maxW (px); never overflows to the left
  function wrapLabel(parent, x, yc, str, maxW, cls, size) {
    str = String(str == null ? '' : str);
    const per = Math.max(4, Math.floor(maxW / ((size || FONT) * 0.56)));
    let lines = [str];
    if (str.length > per) {
      const words = str.split(/\s+/); let a = '';
      let i = 0;
      for (; i < words.length; i++) { const t = a ? a + ' ' + words[i] : words[i]; if (t.length > per && a) break; a = t; }
      const rest = words.slice(i).join(' ');
      lines = rest ? [a, rest] : [a];
      lines = lines.map((l, k) => clip(l, per));
    }
    const t = mk('text', { x, y: yc + 5 - (lines.length - 1) * 9, 'text-anchor': 'end', class: cls }, parent);
    lines.forEach((l, k) => mk('tspan', { x, dy: k ? 18 : 0 }, t, l));
    return t;
  }
  const col = (c, fallback) => c ? (c.startsWith('--') ? `var(${c})` : c) : fallback;

  function yAxis(g, y, yt, x0, x1, fmt) {
    for (const v of yt) {
      const yy = y(v);
      mk('line', { x1: x0, x2: x1, y1: yy, y2: yy, class: 'grid' }, g);
      mk('text', { x: x0 - 8, y: yy + 5, 'text-anchor': 'end', class: 'tick' }, g, fmt(v));
    }
  }
  function axisLabel(svg, x, y, s, rotate) {
    if (!s) return;
    mk('text', { x, y, 'text-anchor': 'middle', class: 'axis-label', transform: rotate ? `rotate(-90 ${x} ${y})` : null }, svg, s);
  }

  // ---------- time ticks ----------
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function timeTicks(min, max, approx) {
    const span = max - min, day = 864e5;
    const out = [];
    const d0 = new Date(min);
    if (span > day * 60) {
      const months = span / (day * 30.4);
      const stepM = [1, 2, 3, 6, 12, 24].find((s) => months / s <= approx) || 24;
      let d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + 1, 1));
      while (d.getUTCMonth() % stepM !== 0 && stepM <= 12) d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
      for (; d.getTime() <= max; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + stepM, 1))) {
        const m = d.getUTCMonth();
        out.push([d.getTime(), m === 0 || out.length === 0 ? MON[m] + ' ' + d.getUTCFullYear() : MON[m]]);
      }
    } else if (span > day * 2) {
      const days = span / day;
      const stepD = [1, 2, 7, 14].find((s) => days / s <= approx) || 14;
      let d = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() + 1);
      for (; d <= max; d += stepD * day) { const x = new Date(d); out.push([d, x.getUTCDate() + ' ' + MON[x.getUTCMonth()]]); }
    } else {
      const hours = span / 36e5;
      const stepH = [1, 2, 3, 6, 12].find((s) => hours / s <= approx) || 12;
      let d = Math.ceil(min / 36e5 / stepH) * 36e5 * stepH;
      for (; d <= max; d += stepH * 36e5) { const x = new Date(d); out.push([d, String(x.getUTCHours()).padStart(2, '0') + ':00']); }
    }
    return out;
  }

  // ---------- bar ----------
  function bar(el, o) {
    const data = (o.data || []).filter((d) => d && d.value != null && isFinite(d.value));
    if (!data.length) return empty(el);
    const fmt = o.fmt || fmtNum;
    const W = widthOf(el);
    const maxV = o.max != null ? o.max : Math.max(0, ...data.map((d) => d.value));
    const minV = Math.min(0, ...data.map((d) => d.value));
    const colorOf = (d) => d.label === o.highlight ? 'var(--you)' : col(d.color, o.highlight != null ? 'var(--c1)' : 'var(--c1)');
    if (o.horizontal) {
      const rowH = (data.length > 14 ? 30 : 40) * rs() * (W < 520 ? 1.2 : 1);
      const labW = Math.min(W * (W < 520 ? 0.38 : 0.42), Math.max(...data.map((d) => textW(clip(d.label, 40), FONT))) + 12);
      const valW = Math.max(...data.map((d) => textW(fmt(d.value), FONT))) + 14;
      const H = data.length * rowH + 10;
      const svg = svgIn(el, W, H, 'bar h');
      const x0 = labW, x1 = W - valW;
      const x = (v) => x0 + ((v - minV) / ((maxV - minV) || 1)) * (x1 - x0);
      data.forEach((d, i) => {
        const y = 5 + i * rowH;
        const g = mk('g', { class: 'mark' + (d.label === o.highlight ? ' hl' : '') }, svg);
        tip(g, d.label + ': ' + fmt(d.value) + (d.note ? ' — ' + d.note : ''));
        mk('rect', { x: 0, y, width: W, height: rowH, class: 'hit' }, g);
        wrapLabel(g, x0 - 10, y + rowH / 2, d.label, labW - 12, 'label');
        const bw = Math.max(d.value === 0 ? 0 : 2, x(d.value) - x(0));
        mk('rect', { x: x(0), y: y + rowH * 0.18, width: bw, height: rowH * 0.64, rx: 4, style: `fill:${colorOf(d)}` }, g);
        mk('text', { x: x(0) + bw + 8, y: y + rowH / 2 + 5, class: 'value' }, g, fmt(d.value));
      });
      return;
    }
    const n = data.length;
    const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((W - 60) / Math.max(36, Math.max(...data.map((d) => textW(clip(d.label, 14), SMALL))) + 8)))));
    const H = Math.round((o.height || 300) * hs());
    const padL = 56, padR = 12, padT = 26, padB = 40;
    const svg = svgIn(el, W, H, 'bar v');
    const yt = ticks(minV, maxV, 4);
    const yMax = o.max != null ? o.max : yt[yt.length - 1];
    const y = (v) => padT + (1 - (v - minV) / ((yMax - minV) || 1)) * (H - padT - padB);
    yAxis(svg, y, yt.filter((v) => v <= yMax), padL, W - padR, fmt);
    const bandW = (W - padL - padR) / n;
    const gap = Math.min(bandW * 0.25, 12);
    const showVals = n <= 16;
    data.forEach((d, i) => {
      const x = padL + i * bandW;
      const g = mk('g', { class: 'mark' + (d.label === o.highlight ? ' hl' : '') }, svg);
      tip(g, d.label + ': ' + fmt(d.value) + (d.note ? ' — ' + d.note : ''));
      mk('rect', { x, y: padT, width: bandW, height: H - padT - padB, class: 'hit' }, g);
      const top = y(Math.max(0, d.value)), bot = y(Math.min(0, d.value));
      mk('rect', { x: x + gap / 2, y: top, width: Math.max(1, bandW - gap), height: Math.max(d.value ? 2 : 0, bot - top), rx: Math.min(4, bandW / 4), style: `fill:${colorOf(d)}` }, g);
      if (showVals) mk('text', { x: x + bandW / 2, y: top - 7, 'text-anchor': 'middle', class: 'value' }, g, fmt(d.value));
      if (i % labelEvery === 0) mk('text', { x: x + bandW / 2, y: H - padB + 22, 'text-anchor': 'middle', class: 'tick' }, g, clip(d.label, 14));
    });
    mk('line', { x1: padL, x2: W - padR, y1: y(0), y2: y(0), class: 'baseline' }, svg);
  }

  // ---------- hist ----------
  function hist(el, o) {
    let vals = (o.values || []).filter((v) => v != null && isFinite(v));
    if (o.log) vals = vals.filter((v) => v > 0);
    if (!vals.length) return empty(el);
    const fmt = o.fmt || fmtNum;
    let edges;
    if (Array.isArray(o.bins)) edges = o.bins.slice();
    else {
      const nb = o.bins || Math.min(30, Math.max(8, Math.ceil(Math.log2(vals.length) + 1) * 2));
      let lo = Math.min(...vals), hi = Math.max(...vals);
      if (hi === lo) hi = lo + 1;
      edges = [];
      if (o.log) {
        const a = Math.log10(lo), b = Math.log10(hi);
        for (let i = 0; i <= nb; i++) edges.push(Math.pow(10, a + ((b - a) * i) / nb));
      } else {
        const st = niceStep(hi - lo, nb);
        lo = Math.floor(lo / st) * st;
        for (let v = lo; v < hi + st * 0.999; v += st) edges.push(+v.toFixed(10));
        if (edges.length < 2) edges.push(lo + st);
      }
    }
    const nb = edges.length - 1;
    const counts = new Array(nb).fill(0);
    for (const v of vals) {
      if (v < edges[0] || v > edges[nb]) continue;
      let lo = 0, hi = nb - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (edges[m] <= v) lo = m; else hi = m - 1; }
      counts[lo]++;
    }
    const W = widthOf(el), H = Math.round((o.height || 320) * hs());
    const padL = 60, padR = 16, padT = o.markers && o.markers.length ? 44 : 18, padB = 58;
    const svg = svgIn(el, W, H, 'hist');
    const tx = o.log ? (v) => Math.log10(v) : (v) => v;
    const x0v = tx(edges[0]), x1v = tx(edges[nb]);
    const x = (v) => padL + ((tx(v) - x0v) / ((x1v - x0v) || 1)) * (W - padL - padR);
    const yt = ticks(0, Math.max(...counts), 4);
    const yMax = yt[yt.length - 1];
    const y = (v) => padT + (1 - v / (yMax || 1)) * (H - padT - padB);
    yAxis(svg, y, yt, padL, W - padR, fmtNum);
    counts.forEach((c, i) => {
      const xa = x(edges[i]), xb = x(edges[i + 1]);
      const g = mk('g', { class: 'mark' }, svg);
      tip(g, `${fmt(edges[i])} – ${fmt(edges[i + 1])}: ${c}`);
      mk('rect', { x: xa, y: padT, width: Math.max(1, xb - xa), height: H - padT - padB, class: 'hit' }, g);
      if (c) mk('rect', { x: xa + 1, y: y(c), width: Math.max(1, xb - xa - 2), height: Math.max(2, y(0) - y(c)), rx: Math.min(3, (xb - xa) / 4), style: 'fill:var(--c1)' }, g);
    });
    mk('line', { x1: padL, x2: W - padR, y1: y(0), y2: y(0), class: 'baseline' }, svg);
    // x ticks
    let xt;
    if (o.log) {
      xt = [];
      for (let p = Math.floor(Math.log10(edges[0])); p <= Math.ceil(Math.log10(edges[nb])); p++) {
        for (const m of [1, 3]) { const v = m * Math.pow(10, p); if (v >= edges[0] && v <= edges[nb]) xt.push(v); }
      }
      if (xt.length > 10) xt = xt.filter((v) => Math.abs(Math.log10(v) % 1) < 1e-9);
    } else xt = ticks(edges[0], edges[nb], Math.max(3, Math.floor((W - padL) / 110)));
    for (const v of xt) mk('text', { x: x(v), y: H - padB + 22, 'text-anchor': 'middle', class: 'tick' }, svg, fmt(v));
    axisLabel(svg, padL + (W - padL - padR) / 2, H - 10, o.xLabel);
    axisLabel(svg, 16, padT + (H - padT - padB) / 2, o.yLabel || 'count', true);
    markers(svg, o.markers, x, padT, H - padB, edges[0], edges[nb], W);
  }

  function markers(svg, list, x, top, bottom, lo, hi, W) {
    if (!list) return;
    let lastX = -1e9, row = 0;
    list.slice().sort((a, b) => a.x - b.x).forEach((m, i) => {
      if (m.x == null || m.x < lo || m.x > hi) return;
      const xx = x(m.x);
      const g = mk('g', { class: 'marker' + (m.you ? ' you' : '') }, svg);
      tip(g, m.label);
      mk('line', { x1: xx, x2: xx, y1: top - 4, y2: bottom, class: 'ref', style: m.color ? `stroke:${col(m.color)}` : null }, g);
      row = xx - lastX < textW(m.label || '', SMALL) + 10 ? 1 - row : 0;
      const anchor = xx > W - 140 ? 'end' : xx < 140 ? 'start' : 'middle';
      mk('text', { x: xx, y: top - 10 - row * 18, 'text-anchor': anchor, class: 'ref-label' }, g, m.label || '');
      lastX = xx;
    });
  }

  // ---------- line ----------
  function line(el, o) {
    const series = (o.series || []).map((s, i) => ({ ...s, points: (s.points || []).map((p) => [+p[0], p[1]]).filter((p) => isFinite(p[0]) && p[1] != null && isFinite(p[1])).sort((a, b) => a[0] - b[0]), i }))
      .filter((s) => s.points.length);
    if (!series.length) return empty(el);
    const W = widthOf(el), H = Math.round((o.height || 320) * hs());
    const multi = series.length > 1;
    // legend layout (wraps onto further rows on narrow screens)
    const legPos = []; let legRows = 1;
    if (multi) {
      let lx = 60, ry = 0;
      series.forEach((s) => {
        const w = 44 + textW(s.name || '', FONT);
        if (lx + w - 16 > W - 8 && lx > 60) { lx = 60; ry++; }
        legPos.push([lx, ry]); lx += w;
      });
      legRows = ry + 1;
    }
    const padL = 60, padR = 20, padT = multi ? 46 + (legRows - 1) * 26 : 20, padB = 58;
    const svg = svgIn(el, W, H, 'line');
    const xs = series.flatMap((s) => s.points.map((p) => p[0]));
    const ys = series.flatMap((s) => s.points.map((p) => p[1]));
    let xMin = Math.min(...xs), xMax = Math.max(...xs);
    if (xMin === xMax) { xMin -= 1; xMax += 1; }
    const yFmt = o.yFmt || fmtNum;
    const yt = ticks(o.yMin != null ? o.yMin : Math.min(0, ...ys), o.yMax != null ? o.yMax : Math.max(...ys), 4);
    const yLo = o.yMin != null ? o.yMin : yt[0], yHi = o.yMax != null ? o.yMax : yt[yt.length - 1];
    const x = (v) => padL + ((v - xMin) / (xMax - xMin)) * (W - padL - padR);
    const y = (v) => padT + (1 - (v - yLo) / ((yHi - yLo) || 1)) * (H - padT - padB);
    for (const b of o.band || []) {
      const a = Math.max(xMin, +b.x0), c = Math.min(xMax, +b.x1);
      if (!(c > a)) continue;
      const g = mk('g', { class: 'band' }, svg);
      tip(g, b.label);
      mk('rect', { x: x(a), y: padT, width: x(c) - x(a), height: H - padT - padB }, g);
      if (b.label) mk('text', { x: x(a) + 6, y: padT + 18, class: 'band-label' }, g, clip(b.label, Math.max(4, Math.floor((x(c) - x(a)) / 8))));
    }
    yAxis(svg, y, yt.filter((v) => v >= yLo && v <= yHi), padL, W - padR, yFmt);
    const xt = o.xType === 'time' ? timeTicks(xMin, xMax, Math.max(3, Math.floor((W - padL) / 100)))
      : ticks(xMin, xMax, Math.max(3, Math.floor((W - padL) / 100))).map((v) => [v, (o.xFmt || fmtNum)(v)]);
    for (const [v, s] of xt) if (v >= xMin && v <= xMax) mk('text', { x: x(v), y: H - padB + 22, 'text-anchor': 'middle', class: 'tick' }, svg, s);
    const xf = o.xType === 'time' ? (v) => HA.time ? HA.time.fmtDate(v) : new Date(v).toISOString().slice(0, 10) : (o.xFmt || fmtNum);
    series.forEach((s) => {
      const c = col(s.color, `var(--c${(s.i % 6) + 1})`);
      const d = s.points.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join('');
      mk('path', { d, class: 'series' + (s.dashed ? ' dashed' : ''), style: `stroke:${c}` }, svg);
      const dots = s.points.length <= 60;
      const g = mk('g', { class: 'pts' }, svg);
      s.points.forEach((p) => {
        const pg = mk('g', { class: 'mark' }, g);
        tip(pg, (s.name ? s.name + ' — ' : '') + xf(p[0]) + ': ' + yFmt(p[1]));
        mk('circle', { cx: x(p[0]), cy: y(p[1]), r: 10, class: 'hit' }, pg);
        if (dots) mk('circle', { cx: x(p[0]), cy: y(p[1]), r: 4, class: 'dot', style: `fill:${c}` }, pg);
      });
    });
    if (multi) {
      series.forEach((s, k) => {
        const lx = legPos[k][0], ly = legPos[k][1] * 26;
        const c = col(s.color, `var(--c${(s.i % 6) + 1})`);
        mk('line', { x1: lx, x2: lx + 22, y1: 18 + ly, y2: 18 + ly, class: 'series' + (s.dashed ? ' dashed' : ''), style: `stroke:${c}` }, svg);
        mk('text', { x: lx + 28, y: 23 + ly, class: 'legend' }, svg, s.name || '');
      });
    }
    axisLabel(svg, padL + (W - padL - padR) / 2, H - 10, o.xLabel);
    axisLabel(svg, 16, padT + (H - padT - padB) / 2, o.yLabel, true);
  }

  // ---------- heat ----------
  function heat(el, o) {
    const rows = o.rows || [], cols = o.cols || [], vals = o.values || [];
    if (!rows.length || !cols.length) return empty(el);
    const fmt = o.fmt || fmtNum;
    const W = widthOf(el);
    const labW = Math.min(W < 520 ? 90 : 160, Math.max(...rows.map((r) => textW(r, FONT))) + 22);
    const cw = (W - labW - 8) / cols.length;
    const ch = Math.max(W < 520 && rows.some((r) => String(r).length * FONT * 0.56 > labW - 12) ? 38 : 24, Math.min(44, cw * 1.1));
    const H = 32 + rows.length * ch + 6;
    const svg = svgIn(el, W, H, 'heat');
    let max = 0;
    for (const r of vals) for (const v of r || []) if (v > max) max = v;
    const every = Math.max(1, Math.ceil(textW(cols.map(String).reduce((a, b) => (b.length > a.length ? b : a), ''), SMALL) / (cw - 2)));
    cols.forEach((c, j) => { if (j % every === 0) mk('text', { x: labW + j * cw + cw / 2, y: 20, 'text-anchor': 'middle', class: 'tick' }, svg, c); });
    const showVals = cw >= 34 && ch >= 26;
    rows.forEach((r, i) => {
      const yy = 30 + i * ch;
      wrapLabel(svg, labW - 10, yy + ch / 2, r, labW - 12, 'label');
      cols.forEach((c, j) => {
        const v = (vals[i] || [])[j] || 0;
        const f = max ? v / max : 0;
        const g = mk('g', { class: 'mark' }, svg);
        tip(g, `${r} · ${c}: ${fmt(v)}`);
        const pct = v ? Math.round(12 + 88 * Math.sqrt(f)) : 0;
        mk('rect', { x: labW + j * cw + 1, y: yy + 1, width: Math.max(1, cw - 2), height: ch - 2, rx: 3,
          style: `fill:color-mix(in srgb, var(--accent) ${pct}%, var(--cell))` }, g);
        if (showVals && v) mk('text', { x: labW + j * cw + cw / 2, y: yy + ch / 2 + 5, 'text-anchor': 'middle', class: 'cell-val' + (f > 0.55 ? ' on' : '') }, g, fmt(v));
      });
    });
  }

  // ---------- funnel ----------
  function funnel(el, o) {
    const steps = (o.steps || []).filter((s) => s && s.value != null);
    if (!steps.length) return empty(el);
    const W = widthOf(el);
    const narrow = W < 520;
    const rowH = (narrow ? 78 : 64) * rs();
    const H = steps.length * rowH + 4;
    const svg = svgIn(el, W, H, 'funnel');
    const max = Math.max(...steps.map((s) => s.value)) || 1;
    const labW = narrow ? 0 : Math.min(W * 0.3, Math.max(...steps.map((s) => textW(s.label, FONT))) + 16);
    const area = narrow ? W - 100 : W - labW - 150;
    steps.forEach((s, i) => {
      const yy = i * rowH + 4;
      const w = Math.max(3, (s.value / max) * area);
      const g = mk('g', { class: 'mark' }, svg);
      const prev = i ? steps[i - 1].value : null;
      const pctPrev = prev ? (100 * s.value) / prev : null;
      tip(g, s.label + ': ' + fmtNum(s.value) + (pctPrev != null ? ` (${fmtPct(pctPrev)} of previous)` : '') + (s.note ? ' — ' + s.note : ''));
      const sub = pctPrev != null ? fmtPct(pctPrev) + ' of previous' : (s.note || '');
      const fill = `fill:${col(s.color, i === steps.length - 1 ? 'var(--accent)' : 'var(--c1)')}`;
      if (narrow) {
        mk('text', { x: 0, y: yy + 16, class: 'label' }, g, clip(s.label, Math.floor(W / 8.5)));
        mk('rect', { x: 0, y: yy + 24, width: w, height: rowH - 44, rx: 5, style: fill }, g);
        mk('text', { x: w + 8, y: yy + 24 + (rowH - 44) / 2 + 7, class: 'value big' }, g, fmtNum(s.value));
        if (sub) mk('text', { x: 0, y: yy + rowH - 6, class: 'sub' }, g, clip(sub, Math.floor(W / 7)));
        return;
      }
      mk('text', { x: labW - 12, y: yy + rowH / 2 + 2, 'text-anchor': 'end', class: 'label' }, g, clip(s.label, Math.floor((labW - 8) / 8.5)));
      mk('rect', { x: labW, y: yy + 6, width: w, height: rowH - 18, rx: 5, style: fill }, g);
      mk('text', { x: labW + w + 10, y: yy + rowH / 2 - 2, class: 'value big' }, g, fmtNum(s.value));
      if (sub) mk('text', { x: labW + w + 10, y: yy + rowH / 2 + 17, class: 'sub' }, g, clip(sub, 28));
    });
  }
  function fmtPct(p) { return (p >= 10 || p === 0 ? Math.round(p) : p >= 1 ? p.toFixed(1) : p.toFixed(2)) + '%'; }

  // ---------- scatter ----------
  function scatter(el, o) {
    const pts = (o.points || []).filter((p) => isFinite(p.x) && isFinite(p.y));
    if (!pts.length) return empty(el);
    const W = widthOf(el), H = Math.round((o.height || 360) * hs());
    const padL = 64, padR = 24, padT = 20, padB = 58;
    const svg = svgIn(el, W, H, 'scatter');
    const xFmt = o.xFmt || fmtNum, yFmt = o.yFmt || fmtNum;
    const xt = ticks(Math.min(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.x)), Math.max(3, Math.floor((W - padL) / 110)));
    const yt = ticks(Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.y)), 4);
    const xLo = xt[0], xHi = xt[xt.length - 1], yLo = yt[0], yHi = yt[yt.length - 1];
    const x = (v) => padL + ((v - xLo) / ((xHi - xLo) || 1)) * (W - padL - padR);
    const y = (v) => padT + (1 - (v - yLo) / ((yHi - yLo) || 1)) * (H - padT - padB);
    yAxis(svg, y, yt, padL, W - padR, yFmt);
    for (const v of xt) mk('text', { x: x(v), y: H - padB + 22, 'text-anchor': 'middle', class: 'tick' }, svg, xFmt(v));
    const r = pts.length > 500 ? 3 : 5;
    const sorted = pts.slice().sort((a, b) => (a.highlight ? 1 : 0) - (b.highlight ? 1 : 0));
    for (const p of sorted) {
      const g = mk('g', { class: 'mark' + (p.highlight ? ' hl' : '') }, svg);
      tip(g, (p.label ? p.label + ': ' : '') + xFmt(p.x) + ', ' + yFmt(p.y));
      mk('circle', { cx: x(p.x), cy: y(p.y), r: p.highlight ? 8 : r, class: 'dot', style: `fill:${p.highlight ? 'var(--you)' : col(p.color, 'var(--c1)')}` }, g);
      if (p.highlight && p.label) mk('text', { x: x(p.x) + 12, y: y(p.y) - 10, class: 'value' }, g, p.label);
    }
    axisLabel(svg, padL + (W - padL - padR) / 2, H - 10, o.xLabel);
    axisLabel(svg, 16, padT + (H - padT - padB) / 2, o.yLabel, true);
  }

  // ---------- calendar ----------
  function calendar(el, o) {
    const days = o.days || {};
    const keys = Object.keys(days).filter((k) => /^\d{4}-\d\d-\d\d$/.test(k)).sort();
    if (!keys.length) return empty(el);
    const fmt = o.fmt || fmtNum;
    const dayMs = (k) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
    const key = (ms) => new Date(ms).toISOString().slice(0, 10);
    const first = dayMs(keys[0]), last = dayMs(keys[keys.length - 1]);
    const max = Math.max(...keys.map((k) => days[k] || 0)) || 1;
    const y0 = new Date(first).getUTCFullYear(), y1 = new Date(last).getUTCFullYear();
    const years = [];
    for (let y = y0; y <= y1; y++) years.push(y);
    const W = widthOf(el);
    const labW = 44, yearGap = 30;
    const cell = Math.max(W < 520 ? 9 : 8, Math.min(22, (W - labW - 10) / 54));
    const Wc = Math.max(W, Math.ceil(labW + 54 * cell + 10));
    const blockH = cell * 7 + yearGap;
    const H = years.length * blockH + 10;
    const svg = svgIn(el, Wc, H, 'calendar');
    if (Wc > W) { svg.setAttribute('width', Wc); svg.style.maxWidth = 'none'; }
    years.forEach((yr, yi) => {
      const top = yi * blockH + 24;
      const start = Math.max(first, Date.UTC(yr, 0, 1)), end = Math.min(last, Date.UTC(yr, 11, 31));
      const jan1 = Date.UTC(yr, 0, 1);
      const jan1wd = (new Date(jan1).getUTCDay() + 6) % 7;
      mk('text', { x: 0, y: top - 8, class: 'label strong' }, svg, String(yr));
      ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].forEach((d, i) => { if (d) mk('text', { x: labW - 6, y: top + i * cell + cell * 0.75, 'text-anchor': 'end', class: 'tick small' }, svg, d); });
      for (let m = 0; m < 12; m++) {
        const ms = Date.UTC(yr, m, 1);
        const wk = Math.floor(((ms - jan1) / 864e5 + jan1wd) / 7);
        mk('text', { x: labW + wk * cell, y: top - 8, class: 'tick small' }, svg, MON[m]);
      }
      for (let ms = Date.UTC(yr, 0, 1); ms <= Date.UTC(yr, 11, 31); ms += 864e5) {
        const doy = Math.round((ms - jan1) / 864e5);
        const wd = (new Date(ms).getUTCDay() + 6) % 7;
        const wk = Math.floor((doy + jan1wd) / 7);
        const k = key(ms);
        const v = days[k] || 0;
        const inRange = ms >= start && ms <= end;
        const g = mk('g', { class: 'mark' }, svg);
        if (inRange) tip(g, `${k}: ${fmt(v)}`);
        const pct = v ? Math.round(18 + 82 * Math.sqrt(v / max)) : 0;
        mk('rect', { x: labW + wk * cell + 1, y: top + wd * cell + 1, width: cell - 2, height: cell - 2, rx: 2,
          style: inRange ? `fill:color-mix(in srgb, var(--accent) ${pct}%, var(--cell))` : 'fill:var(--cell);opacity:.35' }, g);
      }
    });
  }

  // ---------- compare (dumbbell rows: you vs reference) ----------
  function compare(el, o) {
    const rows = (o.rows || []).filter((r) => r && (isFinite(r.you) || isFinite(r.ref)));
    if (!rows.length) return empty(el);
    const W = widthOf(el);
    const rowH = 74 * rs();
    const H = rows.length * rowH + 30;
    const svg = svgIn(el, W, H, 'compare');
    const labW = Math.min(W * (W < 520 ? 0.3 : 0.34), Math.max(...rows.map((r) => textW(clip(r.label, 38), FONT))) + 20);
    const x0 = labW + (W < 520 ? 14 : 20), x1 = W - (W < 520 ? 24 : 40);
    // legend
    mk('circle', { cx: x0, cy: 12, r: 7, style: 'fill:var(--you)' }, svg);
    mk('text', { x: x0 + 14, y: 17, class: 'legend' }, svg, o.youLabel || 'You');
    mk('circle', { cx: x0 + 90, cy: 12, r: 7, class: 'ref-dot' }, svg);
    mk('text', { x: x0 + 104, y: 17, class: 'legend' }, svg, o.refLegend || 'Research');
    rows.forEach((r, i) => {
      const fmt = r.fmt || o.fmt || fmtNum;
      const yy = 30 + i * rowH + rowH / 2;
      const max = Math.max(isFinite(r.you) ? r.you : 0, isFinite(r.ref) ? r.ref : 0, r.max || 0) * 1.12 || 1;
      const x = (v) => x0 + (v / max) * (x1 - x0);
      const g = mk('g', { class: 'mark' }, svg);
      tip(g, `${r.label}: you ${fmt(r.you)} vs ${r.refLabel || 'reference'} ${fmt(r.ref)}`);
      mk('rect', { x: 0, y: yy - rowH / 2, width: W, height: rowH, class: 'hit' }, g);
      wrapLabel(g, labW, yy, r.label, labW - 4, 'label');
      mk('line', { x1: x0, x2: x1, y1: yy, y2: yy, class: 'track' }, g);
      if (isFinite(r.you) && isFinite(r.ref)) mk('line', { x1: x(r.ref), x2: x(r.you), y1: yy, y2: yy, class: 'span' }, g);
      if (isFinite(r.ref)) {
        mk('circle', { cx: x(r.ref), cy: yy, r: 8, class: 'ref-dot' }, g);
        mk('text', { x: x(r.ref), y: yy + 28, 'text-anchor': 'middle', class: 'sub' }, g, clip((r.refLabel ? r.refLabel + ' ' : '') + fmt(r.ref), 34));
      }
      if (isFinite(r.you)) {
        mk('circle', { cx: x(r.you), cy: yy, r: 10, style: 'fill:var(--you)' }, g);
        mk('text', { x: x(r.you), y: yy - 16, 'text-anchor': 'middle', class: 'value strong' }, g, fmt(r.you));
      }
    });
  }

  // ---------- donut (extra) ----------
  function donut(el, o) {
    const data = (o.data || []).filter((d) => d.value > 0);
    if (!data.length) return empty(el);
    const W = widthOf(el), H = Math.round((o.height || 260) * hs());
    const svg = svgIn(el, W, H, 'donut');
    const R = H / 2 - 10, r = R * 0.6, cx = Math.min(W / 3, R + 20), cy = H / 2;
    const total = data.reduce((a, d) => a + d.value, 0);
    let a0 = -Math.PI / 2;
    data.forEach((d, i) => {
      const a1 = a0 + (d.value / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rad, a) => [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
      const [x0, y0] = p(R, a0), [x1, y1] = p(R, a1 - 1e-6), [x2, y2] = p(r, a1 - 1e-6), [x3, y3] = p(r, a0);
      const g = mk('g', { class: 'mark' }, svg);
      tip(g, `${d.label}: ${fmtNum(d.value)} (${fmtPct((100 * d.value) / total)})`);
      mk('path', { d: `M${x0} ${y0}A${R} ${R} 0 ${large} 1 ${x1} ${y1}L${x2} ${y2}A${r} ${r} 0 ${large} 0 ${x3} ${y3}Z`, class: 'slice', style: `fill:${col(d.color, `var(--c${(i % 6) + 1})`)}` }, g);
      const ly = 30 + i * 30;
      mk('rect', { x: cx + R + 30, y: ly - 13, width: 16, height: 16, rx: 3, style: `fill:${col(d.color, `var(--c${(i % 6) + 1})`)}` }, svg);
      mk('text', { x: cx + R + 54, y: ly, class: 'legend' }, svg, `${d.label} — ${fmtPct((100 * d.value) / total)}`);
      a0 = a1;
    });
    if (o.center) mk('text', { x: cx, y: cy + 8, 'text-anchor': 'middle', class: 'value big' }, svg, o.center);
  }

  HA.charts = { bar, hist, line, heat, funnel, scatter, calendar, compare, donut, fmtNum, fmtPct, ticks };
})();

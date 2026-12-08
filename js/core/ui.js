// HA.views (registry) + HA.ui (cards, tiles, tables, small controls, media) + presenter mode.
//   HA.views.register({id, title, order, render(root, D, ctx)}); HA.views.list(); HA.views.get(id)
//   HA.ui.card(root, {title, headline, headlineHtml?, note?, noteHtml?, wide?, id?}) -> body element
//   HA.ui.tiles(el, [{value, label, sub?}]); HA.ui.table(el, {cols:[{key,label,fmt?,html?}], rows, maxRows?})
//   HA.ui.esc(str); HA.ui.toggle(el, {label, value, onChange}); HA.ui.select(el, {options, value, onChange, label?})
//   HA.ui.media(el, D, {path, kind?:'img'|'video'|'audio', privacyKey?:'photos', alt?}) — lazy, privacy-aware
//   HA.ui.ctx(D) -> ctx; HA.ui.renderView(root, view, D); HA.ui.present(on?) ; HA.ui.presenting()
(function () {
  const HA = window.HA = window.HA || {};

  // ---------- registry ----------
  const views = [];
  HA.views = {
    register(def) {
      if (!def || !def.id || typeof def.render !== 'function') { console.error('Bad view registration', def); return; }
      const i = views.findIndex((v) => v.id === def.id);
      if (i >= 0) views.splice(i, 1);
      views.push(Object.assign({ order: 100, title: def.id }, def));
      views.sort((a, b) => a.order - b.order);
      if (HA.views.onRegister) HA.views.onRegister(def);
    },
    list: () => views.slice(),
    get: (id) => views.find((v) => v.id === id) || null,
  };

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function el(tag, cls, parent, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }

  // ---------- ctx (memoised analysis) ----------
  const memo = new WeakMap();
  function compute(D, key, mod) {
    let m = memo.get(D);
    if (!m) memo.set(D, (m = {}));
    if (!(key in m)) {
      const M = HA[mod];
      try { m[key] = M && M.compute ? M.compute(D) : null; } catch (e) { console.error(mod + '.compute failed', e); m[key] = null; }
    }
    return m[key];
  }
  function ctx(D) {
    return {
      privacy: HA.privacy, charts: HA.charts, ui: HA.ui, D,
      get B() { return compute(D, 'B', 'behaviour'); },
      get N() { return compute(D, 'N', 'nlp'); },
      view: currentView,
    };
  }

  // ---------- skip-in-presenter prefs ----------
  const SKIP = 'ha.skip';
  let skip = {};
  try { skip = JSON.parse(localStorage.getItem(SKIP) || '{}') || {}; } catch (e) { skip = {}; }
  function setSkip(id, v) {
    if (v) skip[id] = 1; else delete skip[id];
    try { localStorage.setItem(SKIP, JSON.stringify(skip)); } catch (e) { /* ignore */ }
  }

  // ---------- cards ----------
  let currentView = null;
  const usedIds = new Map();
  function card(root, o) {
    o = o || {};
    const base = (currentView ? currentView.id : 'x') + ':' + (o.id || o.title || 'card');
    const n = (usedIds.get(base) || 0) + 1;
    usedIds.set(base, n);
    const id = n > 1 ? base + '#' + n : base;
    const sec = el('section', 'card' + (o.wide ? ' wide' : '') + (skip[id] ? ' skipped' : ''), root);
    sec.dataset.cardId = id;
    if (currentView) sec.dataset.view = currentView.id;
    const head = el('header', 'card-head', sec);
    el('div', 'card-title', head, esc(o.title || ''));
    const lab = el('label', 'skip-toggle', head);
    lab.title = 'Leave this card out of presenter mode';
    const cb = el('input', null, lab);
    cb.type = 'checkbox';
    cb.checked = !!skip[id];
    el('span', null, lab, 'skip in presenter');
    cb.addEventListener('change', () => { setSkip(id, cb.checked); sec.classList.toggle('skipped', cb.checked); });
    if (o.headlineHtml != null || o.headline != null) el('h3', 'headline', sec, o.headlineHtml != null ? o.headlineHtml : esc(o.headline));
    const body = el('div', 'card-body', sec);
    if (o.noteHtml != null || o.note) el('p', 'note', sec, o.noteHtml != null ? o.noteHtml : esc(o.note));
    return body;
  }

  function tiles(target, items) {
    const wrap = el('div', 'tiles', target);
    for (const t of items || []) {
      const d = el('div', 'tile', wrap);
      el('div', 'tile-value', d, t.valueHtml != null ? t.valueHtml : esc(t.value == null ? '–' : t.value));
      el('div', 'tile-label', d, esc(t.label || ''));
      if (t.sub != null && t.sub !== '') el('div', 'tile-sub', d, t.subHtml != null ? t.subHtml : esc(t.sub));
    }
    return wrap;
  }

  function table(target, o) {
    const cols = o.cols || [], rows = o.rows || [];
    const wrap = el('div', 'table-wrap', target);
    if (!rows.length) { el('div', 'chart-empty', wrap, 'No data'); return wrap; }
    const t = el('table', 'ha-table', wrap);
    const tr = el('tr', null, el('thead', null, t));
    for (const c of cols) el('th', c.num ? 'num' : null, tr, esc(c.label != null ? c.label : c.key));
    const tb = el('tbody', null, t);
    const max = o.maxRows || rows.length;
    for (const r of rows.slice(0, max)) {
      const row = el('tr', null, tb);
      for (const c of cols) {
        const v = r[c.key];
        // c.html: formatter returns trusted HTML (e.g. HA.privacy.html); otherwise text is escaped
        const s = c.html ? c.html(v, r) : esc(c.fmt ? c.fmt(v, r) : v == null ? '' : v);
        el('td', c.num || typeof v === 'number' ? 'num' : null, row, s);
      }
    }
    if (rows.length > max) el('div', 'table-more', wrap, '+ ' + (rows.length - max) + ' more rows');
    return wrap;
  }

  function toggle(target, o) {
    const lab = el('label', 'ha-toggle', target);
    const cb = el('input', null, lab);
    cb.type = 'checkbox';
    cb.checked = !!o.value;
    el('span', 'switch', lab);
    el('span', 'toggle-label', lab, esc(o.label || ''));
    cb.addEventListener('change', () => o.onChange && o.onChange(cb.checked));
    return cb;
  }
  function select(target, o) {
    const lab = el('label', 'ha-select', target);
    if (o.label) el('span', null, lab, esc(o.label));
    const s = el('select', null, lab);
    for (const op of o.options || []) {
      const opt = el('option', null, s, esc(op.label != null ? op.label : op.value));
      opt.value = op.value;
      if (String(op.value) === String(o.value)) opt.selected = true;
    }
    s.addEventListener('change', () => o.onChange && o.onChange(s.value));
    return s;
  }

  function media(target, D, o) {
    const key = o.privacyKey || 'photos';
    const kind = o.kind || (/\.(mp4|mov)$/i.test(o.path || '') ? 'video' : /\.(aac|m4a|mp3)$/i.test(o.path || '') ? 'audio' : 'img');
    const box = el('div', 'media-box ' + kind, target);
    if (!HA.privacy.allowed(key)) { el('div', 'media-hidden', box, kind === 'audio' ? '♪ hidden' : 'hidden'); return box; }
    if (!o.path || !D || !D.fileURL) { el('div', 'media-hidden', box, 'missing'); return box; }
    D.fileURL(o.path).then((url) => {
      if (!url) { el('div', 'media-hidden', box, 'missing'); return; }
      if (!HA.privacy.allowed(key)) return;
      let m;
      if (kind === 'video') { m = el('video', null, box); m.controls = true; m.preload = 'metadata'; m.playsInline = true; }
      else if (kind === 'audio') { m = el('audio', null, box); m.controls = true; m.preload = 'none'; }
      else { m = el('img', null, box); m.alt = o.alt || ''; m.loading = 'lazy'; }
      m.src = url;
    });
    return box;
  }

  function renderView(root, view, D) {
    currentView = view;
    usedIds.clear();
    root.innerHTML = '';
    try {
      view.render(root, D, ctx(D));
    } catch (e) {
      console.error('View ' + view.id + ' failed', e);
      const b = card(root, { title: view.title, headline: 'This section could not be drawn.', note: String(e && e.message || e) });
      b.classList.add('error');
    }
    currentView = null;
  }

  // ---------- presenter mode ----------
  let deck = null; // {overlay, stage, slides, i, D}
  function presenting() { return !!deck; }

  function buildDeck(keepIndex) {
    const D = HA.app && HA.app.D;
    if (!D) return;
    const prevId = deck && deck.slides[deck.i] ? deck.slides[deck.i].dataset.cardId : null;
    const stage = deck.stage;
    stage.innerHTML = '';
    if (HA.charts) HA.charts.heightScale = 1.45;
    document.documentElement.classList.add('presenting');
    for (const v of views) {
      const root = el('div', 'deck-view', stage);
      root.dataset.view = v.id;
      renderView(root, v, D);
    }
    if (HA.charts) HA.charts.heightScale = 1;
    deck.slides = [...stage.querySelectorAll('.card')].filter((c) => !c.classList.contains('skipped'));
    deck.slides.forEach((s) => s.classList.add('slide'));
    let i = 0;
    if (keepIndex && prevId) { const j = deck.slides.findIndex((s) => s.dataset.cardId === prevId); if (j >= 0) i = j; else i = Math.min(deck.i, deck.slides.length - 1); }
    else if (typeof keepIndex === 'number') i = keepIndex;
    show(Math.max(0, i));
  }

  function show(i) {
    if (!deck) return;
    const n = deck.slides.length;
    if (!n) { deck.counter.textContent = 'No cards to show'; return; }
    deck.i = Math.max(0, Math.min(n - 1, i));
    deck.slides.forEach((s, k) => s.classList.toggle('current', k === deck.i));
    const cur = deck.slides[deck.i];
    const v = HA.views.get(cur.dataset.view);
    deck.counter.textContent = (v ? v.title + ' · ' : '') + (deck.i + 1) + ' / ' + n;
    cur.scrollTop = 0;
  }

  function onKey(e) {
    if (!deck) return;
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === ' ' || k === 'PageDown' || k === 'Enter') { show(deck.i + 1); e.preventDefault(); }
    else if (k === 'ArrowLeft' || k === 'PageUp' || k === 'Backspace') { show(deck.i - 1); e.preventDefault(); }
    else if (k === 'Home') { show(0); e.preventDefault(); }
    else if (k === 'End') { show(deck.slides.length - 1); e.preventDefault(); }
    else if (k === 'Escape' || k === 'p' || k === 'P') { present(false); e.preventDefault(); e.stopPropagation(); }
  }

  let unsub = null, resizeT = null;
  function onResize() { clearTimeout(resizeT); resizeT = setTimeout(() => deck && buildDeck(true), 200); }

  function present(on, startAt) {
    if (on === undefined) on = !deck;
    if (on && !deck) {
      if (!HA.app || !HA.app.D) return;
      const overlay = el('div', 'presenter', document.body);
      const stage = el('div', 'stage', overlay);
      const bar = el('div', 'presenter-bar', overlay);
      const prev = el('button', 'pbtn', bar, '←'); prev.title = 'Previous (←)';
      const counter = el('span', 'counter', bar);
      const next = el('button', 'pbtn', bar, '→'); next.title = 'Next (→ / space)';
      const exit = el('button', 'pbtn', bar, 'Exit'); exit.title = 'Exit presenter (Esc)';
      prev.onclick = () => show(deck.i - 1);
      next.onclick = () => show(deck.i + 1);
      exit.onclick = () => present(false);
      stage.addEventListener('click', (e) => {
        if (e.target.closest('a,button,input,select,audio,video,label')) return;
        if (e.clientX > window.innerWidth * 0.5) show(deck.i + 1); else show(deck.i - 1);
      });
      let tx = null, ty = 0;
      stage.addEventListener('touchstart', (e) => { const t = e.touches[0]; tx = e.touches.length === 1 ? t.clientX : null; ty = t.clientY; }, { passive: true });
      stage.addEventListener('touchend', (e) => {
        if (tx == null) return;
        const t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty;
        tx = null;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) { show(deck.i + (dx < 0 ? 1 : -1)); e.preventDefault(); }
      });
      deck = { overlay, stage, counter, slides: [], i: 0 };
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', onResize);
      unsub = HA.privacy.onChange(() => buildDeck(true));
      buildDeck(typeof startAt === 'number' ? startAt : false);
      if (typeof startAt === 'string') { const j = deck.slides.findIndex((s) => s.dataset.view === startAt); if (j >= 0) show(j); }
    } else if (!on && deck) {
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      if (unsub) unsub();
      deck.overlay.remove();
      deck = null;
      document.documentElement.classList.remove('presenting');
      if (HA.app && HA.app.rerender) HA.app.rerender();
    }
  }

  HA.ui = { card, tiles, table, esc, el, toggle, select, media, ctx, renderView, present, presenting,
    skipped: (id) => !!skip[id], setSkip, resetMemo: (D) => memo.delete(D) };
})();

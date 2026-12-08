// App shell: landing page + drop zone, loading, nav between views, privacy panel, theme, presenter, dev URL params.
//   HA.app.D (current dataset), HA.app.rerender(), HA.app.show(viewId), HA.app.loadZip(file), HA.app.loadFiles(map),
//   HA.app.setLabels(json)  -> sets HA.labels and D.labels, recomputes analysis
(function () {
  const HA = window.HA = window.HA || {};
  const $ = (sel, root) => (root || document).querySelector(sel);
  const esc = (s) => HA.ui.esc(s);
  const params = new URLSearchParams(location.search);
  const isHttp = /^https?:$/.test(location.protocol);

  const app = HA.app = { D: null, view: null };

  // ---------- theme ----------
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('ha.theme', t); } catch (e) { /* ignore */ }
    const b = $('#theme-btn');
    if (b) b.textContent = t === 'dark' ? '☀ Light' : '☾ Dark';
  }
  let theme = 'dark';
  try { theme = params.get('theme') || localStorage.getItem('ha.theme') || 'dark'; } catch (e) { /* ignore */ }

  // ---------- shell ----------
  function shell() {
    document.body.innerHTML = `
<header class="topbar">
  <a class="brand" href="#" id="brand" title="Back to start">
    <span class="brand-mark">♥</span><span class="brand-name">CSSS Hinge Analyser</span>
  </a>
  <nav id="nav" class="nav" aria-label="Sections"></nav>
  <div class="top-actions">
    <button id="present-btn" class="btn ghost" hidden title="Presenter mode (P)">▶ Present</button>
    <button id="theme-btn" class="btn ghost" title="Switch theme"></button>
    <button id="privacy-btn" class="btn privacy-badge" title="Privacy settings"></button>
  </div>
</header>
<aside id="privacy-panel" class="privacy-panel" hidden aria-label="Privacy settings"></aside>
<main id="main">
  <section id="landing" class="landing">
    <div class="hero">
      <div class="kicker">BOUN Computational Social Science Society</div>
      <h1 class="pixel">CSSS Hinge Analyser</h1>
      <p class="subtitle">Calculating Love — BOUN Computational Social Science Society</p>
    </div>
    <div id="drop" class="drop" tabindex="0" role="button" aria-label="Drop your Hinge export here or choose a file">
      <div class="drop-icon">⇣</div>
      <div class="drop-title">Drop your Hinge export here</div>
      <div class="drop-sub">the <b>.zip</b> file, or the unzipped folder</div>
      <div class="drop-buttons">
        <button class="btn primary" id="pick-zip">Choose zip…</button>
        <button class="btn desktop-only" id="pick-folder">Choose folder…</button>
        <button class="btn" id="demo-btn">Try demo data</button>
      </div>
      <input type="file" id="file-zip" accept=".zip,application/zip,application/x-zip-compressed,application/octet-stream" hidden>
      <input type="file" id="file-folder" webkitdirectory directory multiple hidden>
      <p class="muted small mobile-only mobile-hint">On a phone: Hinge's email link downloads the zip to <b>Files</b> / <b>Downloads</b>. Tap <b>Choose zip…</b> and pick it from there (no need to unzip).</p>
      <div id="progress" class="progress" hidden><div class="bar"><span></span></div><div class="progress-label"></div></div>
      <div id="error" class="error" hidden></div>
    </div>
    <p class="local-note"><b>Nothing is uploaded.</b> Your export is read and analysed entirely inside this browser tab —
      no server, no tracking. Close the tab and it's gone.</p>
    <div class="howto">
      <h2>How to get your Hinge data</h2>
      <ol>
        <li>In the Hinge app open <b>Settings → Download My Data</b> and request it.</li>
        <li>It isn't instant: Hinge emails you a download link, usually within a day or two.</li>
        <li>Download the <b>.zip</b> from that email and drop it above (no need to unzip).</li>
      </ol>
      <p class="muted">Privacy toggles (top right) start on <b>Anonymous</b>: only aggregate numbers are shown until you
        switch things on. Handy if you're presenting on a projector.</p>
    </div>
    ${HA.qrSVG ? `<div class="qr-box desktop-only"><div class="qr">${HA.qrSVG}</div>
      <div><h2>Open it on your phone</h2><p class="muted">Scan to open this page, then pick your export zip.<br><b>${HA.ui && HA.ui.esc ? HA.ui.esc(HA.siteURL) : HA.siteURL}</b></p></div></div>` : ''}
  </section>
  <section id="app" class="app" hidden>
    <div id="view-root" class="view-root"></div>
  </section>
</main>
<footer class="footer">
  <span>CSSS Hinge Analyser · runs offline · your data never leaves this page</span>
  <span class="footer-actions">
    <button class="link" id="labels-btn" hidden>Load hand labels…</button>
    <input type="file" id="file-labels" accept=".json,application/json" hidden>
    <button class="link" id="close-btn" hidden>Load another export</button>
  </span>
</footer>`;
    setTheme(theme);
    try {
      const ua = navigator.userAgent || '';
      const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (ios || /Android/.test(ua) || (window.matchMedia && matchMedia('(pointer: coarse)').matches)) document.documentElement.classList.add('touch');
      if (ios) $('#file-zip').removeAttribute('accept');
    } catch (e) { /* ignore */ }

    $('#theme-btn').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    $('#privacy-btn').onclick = () => togglePanel();
    $('#present-btn').onclick = () => HA.ui.present(true);
    $('#brand').onclick = (e) => { e.preventDefault(); if (app.D) show(HA.views.list()[0] && HA.views.list()[0].id); };
    $('#close-btn').onclick = () => { if (HA.ui.presenting()) HA.ui.present(false); app.D = null; HA.labels = HA.labels || null; showLanding(); };
    $('#labels-btn').onclick = () => $('#file-labels').click();
    $('#file-labels').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try { setLabels(JSON.parse(await f.text())); } catch (err) { alert('Could not read labels: ' + err.message); }
      e.target.value = '';
    };

    const drop = $('#drop');
    $('#pick-zip').onclick = (e) => { e.stopPropagation(); $('#file-zip').click(); };
    $('#pick-folder').onclick = (e) => { e.stopPropagation(); $('#file-folder').click(); };
    drop.addEventListener('click', (e) => { if (e.target === drop || e.target.closest('.drop-title,.drop-icon,.drop-sub')) $('#file-zip').click(); });
    drop.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === drop) { e.preventDefault(); $('#file-zip').click(); } });
    $('#file-zip').onchange = (e) => { const f = e.target.files[0]; if (f) loadZip(f); e.target.value = ''; };
    $('#file-folder').onchange = (e) => {
      const map = {};
      for (const f of e.target.files) map[f.webkitRelativePath || f.name] = f;
      e.target.value = '';
      if (Object.keys(map).length) loadFiles(map);
    };
    const demoBtn = $('#demo-btn');
    if (!HA.demo || typeof HA.demo.files !== 'function') { demoBtn.disabled = true; demoBtn.title = 'Demo data not available in this build'; }
    demoBtn.onclick = (e) => { e.stopPropagation(); loadDemo(); };

    ['dragenter', 'dragover'].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); if (!app.D) drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => document.addEventListener(t, (e) => { e.preventDefault(); if (t === 'drop' || e.target === document.documentElement) drop.classList.remove('over'); }));
    document.addEventListener('drop', onDrop);

    document.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.key === 'p' || e.key === 'P') && app.D && !HA.ui.presenting()) { HA.ui.present(true, app.view || undefined); e.preventDefault(); }
      else if (e.key === 'Escape' && !$('#privacy-panel').hidden) togglePanel(false);
    });

    window.addEventListener('hashchange', () => {
      const id = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
      if (app.D && id && id !== app.view && HA.views.get(id)) show(id, true);
    });
    let rt = null, lastW = window.innerWidth;
    window.addEventListener('resize', () => {
      if (Math.abs(window.innerWidth - lastW) < 40) return;
      lastW = window.innerWidth;
      clearTimeout(rt);
      rt = setTimeout(() => { if (app.D && !HA.ui.presenting()) rerender(); }, 250);
    });

    renderPanel();
    updateBadge();
  }

  // ---------- privacy panel ----------
  function renderPanel() {
    const P = HA.privacy;
    const panel = $('#privacy-panel');
    const cur = P.presetName();
    const saved = P.saved();
    const showRestore = saved && P.KEYS.some((k) => !!saved[k] !== P.state[k]);
    panel.innerHTML = `
      <div class="panel-head"><h2>Privacy</h2><button class="btn ghost close" aria-label="Close">✕</button></div>
      <p class="muted small">What may appear on screen. Counts and charts are always shown; text, photos and details are
        masked unless switched on. Nothing is ever sent anywhere.</p>
      <div class="presets">${Object.keys(P.PRESETS).map((n) => `
        <button class="preset ${cur === n ? 'on' : ''}" data-preset="${n}" title="${esc(P.PRESETS[n].hint)}">
          <b>${esc(P.PRESETS[n].label)}</b><span>${esc(P.PRESETS[n].hint)}</span></button>`).join('')}
      </div>
      <div class="toggles">${P.KEYS.map((k) => `
        <label class="ha-toggle row" title="${esc(P.LABELS[k].hint)}">
          <input type="checkbox" data-key="${k}" ${P.state[k] ? 'checked' : ''}><span class="switch"></span>
          <span class="toggle-label"><b>${esc(P.LABELS[k].label)}</b><small>${esc(P.LABELS[k].hint)}</small></span>
        </label>`).join('')}
      </div>
      ${showRestore ? '<button class="link restore">Restore my last settings</button>' : ''}
      <p class="muted small">Every page load starts on <b>Anonymous</b>.</p>`;
    panel.querySelector('.close').onclick = () => togglePanel(false);
    panel.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => P.preset(b.dataset.preset); });
    panel.querySelectorAll('input[data-key]').forEach((cb) => { cb.onchange = () => P.set(cb.dataset.key, cb.checked); });
    const r = panel.querySelector('.restore');
    if (r) r.onclick = () => P.restore();
  }
  function togglePanel(on) {
    const panel = $('#privacy-panel');
    if (on === undefined) on = panel.hidden;
    panel.hidden = !on;
    $('#privacy-btn').classList.toggle('active', on);
  }
  function updateBadge() {
    const P = HA.privacy;
    const n = P.presetName();
    const shown = P.KEYS.filter((k) => P.state[k]).length;
    const label = n === 'custom' ? `Custom · ${shown}/${P.KEYS.length} shown` : P.PRESETS[n].label;
    const b = $('#privacy-btn');
    b.innerHTML = `<span class="lock">${n === 'private' ? '◉' : '◎'}</span> ${esc(label)}`;
    b.dataset.preset = n;
    document.documentElement.dataset.privacy = n;
  }

  // ---------- loading ----------
  function progress(frac, label) {
    const p = $('#progress');
    p.hidden = false;
    p.querySelector('.bar span').style.width = Math.round(Math.max(0.03, frac) * 100) + '%';
    p.querySelector('.progress-label').textContent = label || '';
  }
  function fail(err) {
    console.error(err);
    $('#progress').hidden = true;
    const box = $('#error');
    box.hidden = false;
    let msg = err && err.message ? err.message : String(err);
    if (/zip/i.test(msg) && !/Hinge/.test(msg)) msg += ' — is this the .zip file Hinge emailed you?';
    box.innerHTML = '<b>Could not read this export.</b> ' + esc(msg);
  }
  async function run(fn) {
    $('#error').hidden = true;
    progress(0, 'Starting…');
    await new Promise((r) => setTimeout(r, 0));
    try {
      const D = await fn((f, l) => progress(f, l));
      if (app.labels) D.labels = app.labels;
      app.D = D;
      $('#progress').hidden = true;
      enterApp();
      return D;
    } catch (e) { fail(e); return null; }
  }
  function loadZip(file) {
    if (file.name && !/\.zip$/i.test(file.name) && file.type && !/zip/.test(file.type)) {
      return fail(new Error('Please choose the .zip file (got “' + file.name + '”).'));
    }
    return run((onProgress) => HA.load.fromZip(file, { onProgress }));
  }
  function loadFiles(map) {
    const keys = Object.keys(map);
    if (keys.length === 1 && /\.zip$/i.test(keys[0])) return loadZip(map[keys[0]]);
    return run((onProgress) => HA.load.fromFiles(map, { onProgress }));
  }
  function loadDemo() {
    if (!HA.demo || !HA.demo.files) return fail(new Error('Demo data is not available.'));
    return run(async (onProgress) => HA.load.fromFiles(await HA.demo.files(), { onProgress }));
  }

  async function onDrop(e) {
    e.preventDefault();
    $('#drop').classList.remove('over');
    if (app.D) return; // ignore drops while viewing; use "Load another export"
    const dt = e.dataTransfer;
    if (!dt) return;
    const items = [...(dt.items || [])];
    const entries = items.map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
    if (entries.some((en) => en.isDirectory)) {
      try {
        progress(0, 'Reading folder…');
        const map = {};
        await Promise.all(entries.map((en) => walkEntry(en, '', map)));
        return loadFiles(map);
      } catch (err) { return fail(err); }
    }
    const files = [...(dt.files || [])];
    if (files.length === 1) return loadZip(files[0]);
    if (files.length > 1) { const map = {}; for (const f of files) map[f.name] = f; return loadFiles(map); }
  }
  function walkEntry(entry, base, map) {
    return new Promise((resolve, reject) => {
      if (entry.isFile) {
        entry.file((f) => { map[base + entry.name] = f; resolve(); }, reject);
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const all = [];
        const readBatch = () => reader.readEntries((batch) => {
          if (!batch.length) {
            Promise.all(all.map((c) => walkEntry(c, base + entry.name + '/', map))).then(resolve, reject);
          } else { all.push(...batch); readBatch(); }
        }, reject);
        readBatch();
      } else resolve();
    });
  }

  function setLabels(json) {
    app.labels = json;
    HA.labels = json;
    if (app.D) {
      app.D.labels = json;
      if (HA.ui.resetMemo) HA.ui.resetMemo(app.D);
      rerender();
    }
  }
  app.setLabels = setLabels;

  // ---------- views ----------
  function showLanding() {
    $('#landing').hidden = false;
    $('#app').hidden = true;
    $('#nav').innerHTML = '';
    $('#present-btn').hidden = true;
    $('#close-btn').hidden = true;
    $('#labels-btn').hidden = true;
    document.documentElement.classList.remove('loaded');
  }
  function renderNav() {
    const nav = $('#nav');
    nav.innerHTML = HA.views.list().map((v) => `<a href="#/${encodeURIComponent(v.id)}" data-view="${esc(v.id)}" class="${v.id === app.view ? 'on' : ''}">${esc(v.title)}</a>`).join('');
  }
  function enterApp() {
    $('#landing').hidden = true;
    $('#app').hidden = false;
    $('#present-btn').hidden = false;
    $('#close-btn').hidden = false;
    $('#labels-btn').hidden = false;
    document.documentElement.classList.add('loaded');
    const list = HA.views.list();
    const fromHash = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    const want = [params.get('view'), fromHash, app.view].find((id) => id && HA.views.get(id));
    show(want || (list[0] && list[0].id) || null);
    if (params.get('present') === '1') HA.ui.present(true, params.get('view') || undefined);
  }
  function show(id, fromHash) {
    app.view = id;
    renderNav();
    if (!fromHash && id && location.hash !== '#/' + id) history.replaceState(null, '', '#/' + encodeURIComponent(id));
    rerender();
    window.scrollTo(0, 0);
  }
  function rerender() {
    const root = $('#view-root');
    if (!root || !app.D) return;
    const v = app.view && HA.views.get(app.view);
    const y = window.scrollY;
    if (!v) {
      root.innerHTML = '<div class="card"><h3 class="headline">Your export is loaded.</h3><p class="note">No analysis sections are installed in this build.</p></div>';
      return;
    }
    root.className = 'view-root view-' + v.id;
    HA.ui.renderView(root, v, app.D);
    window.scrollTo(0, y);
  }
  app.rerender = rerender;
  app.show = show;
  app.loadZip = loadZip;
  app.loadFiles = loadFiles;

  HA.views.onRegister = () => { if (app.D) renderNav(); };

  HA.privacy.onChange(() => {
    updateBadge();
    renderPanel();
    if (app.D && !HA.ui.presenting()) rerender();
  });

  // ---------- boot ----------
  function boot() {
    shell();
    if (params.get('privacy') === 'open') togglePanel(true);
    const labelsUrl = isHttp && params.get('labels');
    const labelsP = labelsUrl ? fetch(labelsUrl).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setLabels(j); }).catch(() => {}) : Promise.resolve();
    if (isHttp && params.get('src')) {
      const src = params.get('src');
      labelsP.then(() => run(async (onProgress) => {
        onProgress(0.01, 'Fetching ' + src);
        const r = await fetch(src);
        if (!r.ok) throw new Error('Could not fetch ' + src + ' (' + r.status + ')');
        return HA.load.fromZip(await r.blob(), { onProgress });
      }));
    } else if (params.get('demo') === '1') {
      labelsP.then(loadDemo);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();

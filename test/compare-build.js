#!/usr/bin/env node
// Compares HA.hingeBuild(D, labels) with the first version's data.js (window.HINGE) and reports every difference by path.
//   node test/compare-build.js [zip] [labels.json] [data.js] [--all]
// Defaults: test/emir-export.zip, labels/emir-hand-labels.json, ~/Documents/hinge-export/app/data.js (read only).
// Explained differences are applied before comparing (and listed): media paths '../raw/x' -> 'x', `built`, new keys
// `labelSource` and `periods`. Numbers compare numerically (3.0 == 3); object key order is ignored, array order is not.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const pos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const showAll = process.argv.includes('--all');
const zipPath = pos[0] || path.join(ROOT, 'test/emir-export.zip');
const labelsPath = pos[1] || path.join(ROOT, 'labels/emir-hand-labels.json');
const dataPath = pos[2] || path.join(os.homedir(), 'Documents/hinge-export/app/data.js');

globalThis.window = globalThis;
for (const f of ['js/i18n.js'].concat(['unzip', 'csv', 'time', 'load'].map((n) => `js/core/${n}.js`), ['js/analysis/nlp.js', 'js/hinge-build.js'])) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f });
}
const HA = globalThis.HA;

function loadDataJs(p) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(p, 'utf8'), ctx);
  return JSON.parse(JSON.stringify(ctx.window.HINGE));
}

// explained differences, applied to a copy of data.js
function normalizeOld(O) {
  const fix = (s) => (typeof s === 'string' ? s.replace(/^\.\.\/raw\//, '') : s);
  for (const e of O.eras || []) {
    for (const p of e.photos) { p.img = fix(p.img); if (p.video) p.video = fix(p.video); }
    for (const p of e.prompts) if (p.audio) p.audio = fix(p.audio);
  }
  for (const m of O.matches || []) for (const x of m.msgs) if (x.a) x.a = fix(x.a);
  return O;
}

function diff(a, b, p, out) {
  if (typeof a === 'number' && typeof b === 'number') { if (a !== b) out.push([p, a, b]); return; }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    if (a !== b) out.push([p, a, b]);
    return;
  }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push([p, 'array?' + Array.isArray(a), 'array?' + Array.isArray(b)]); return; }
  if (Array.isArray(a)) {
    if (a.length !== b.length) out.push([p + '.length', a.length, b.length]);
    for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], p + '[' + i + ']', out);
    return;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (!(k in a)) out.push([p + '.' + k, '(missing)', b[k]]);
    else if (!(k in b)) out.push([p + '.' + k, a[k], '(missing)']);
    else diff(a[k], b[k], p + '.' + k, out);
  }
}

(async () => {
  const blob = fs.openAsBlob ? await fs.openAsBlob(zipPath) : new Blob([fs.readFileSync(zipPath)]);
  const D = await HA.load.fromZip(blob);
  const labels = JSON.parse(fs.readFileSync(labelsPath, 'utf8'));
  const H = JSON.parse(JSON.stringify(HA.hingeBuild(D, labels)));
  const O = normalizeOld(loadDataJs(dataPath));

  const explained = [
    ['built', O.built, H.built, 'build time in data.js; newest event in the export here'],
    ['labelSource', '(missing)', H.labelSource, 'new field'],
    ['periods', '(missing)', JSON.stringify(H.periods), 'new field (was a constant in the old index.html)'],
  ];
  delete O.built; delete H.built; delete H.labelSource;
  // the period labels are personal, so they are read from the first version's page instead of being repeated here
  const oldPage = fs.readFileSync(path.join(path.dirname(dataPath), 'index.html'), 'utf8');
  const oldPeriods = JSON.parse((oldPage.match(/const PERIODS = (\[\[.*?\]\]);/) || [])[1] || '[]');
  const periodsOk = JSON.stringify(H.periods) === JSON.stringify(oldPeriods);
  delete H.periods;

  const out = [];
  diff(O, H, 'H', out);
  // key-order check for the two Counter objects (the UI sorts them, so order is informational only)
  const orderNote = [];
  for (const k of ['consent', 'requestDays']) {
    if (JSON.stringify(Object.keys(O[k])) !== JSON.stringify(Object.keys(H[k]))) orderNote.push(k);
  }

  console.log('explained differences:');
  for (const [p, a, b, why] of explained) console.log(`  ${p}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}  (${why})`);
  console.log('  media paths: ../raw/<path> -> <path> (export-root-relative)');
  if (orderNote.length) console.log('  key order differs (values equal or listed below): ' + orderNote.join(', ') + ' — counted in time order, build.py counted in file order');
  console.log('periods equal to the old index.html constant: ' + periodsOk);
  console.log(`\nunexplained differences: ${out.length}`);
  for (const [p, a, b] of out.slice(0, showAll ? Infinity : 60)) {
    const s = (v) => { const j = JSON.stringify(v); return j && j.length > 120 ? j.slice(0, 117) + '...' : j; };
    console.log(`  ${p}: data.js=${s(a)}  H=${s(b)}`);
  }
  if (!showAll && out.length > 60) console.log(`  ... ${out.length - 60} more (--all)`);
  // stats on what was compared
  const nStamps = O.likes.length + O.skips.length + O.roses.length + O.blocks.length + O.comments.length +
    O.matches.reduce((s, m) => s + m.msgs.length, 0);
  console.log(`\ncompared: ${O.eras.length} eras, ${nStamps} event stamps (t, lt, h, wd, d, city), ${O.matches.length} matches, ` +
    `${O.comments.length} comments, ${O.repeats.length} repeat groups, ${Object.keys(O.requestDays).length} request days`);
  process.exitCode = out.length || !periodsOk ? 1 : 0;
})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(2); });

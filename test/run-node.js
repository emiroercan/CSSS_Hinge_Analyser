#!/usr/bin/env node
// Node harness: loads js/core (non-DOM) + js/analysis into this process with a minimal `window`, builds D and prints
// the JSON of an expression.
//   node test/run-node.js <zip-path | export-folder | --demo> [--eval '<js expression using HA and D>'] [--tz Europe/Istanbul]
//                         [--labels <labels.json>]   (exposed as `labels` to --eval; also loads js/hinge-build.js, js/extras.js
//                                                     is not loaded: it needs the DOM)
// The expression may return a Promise. Default: a summary of D's array lengths.
// Example: --labels labels/emir-hand-labels.json --eval 'HA.hingeBuild(D, labels).matches.length'
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
let input = null, expr = null, labelsPath = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--eval' || args[i] === '-e') expr = args[++i];
  else if (args[i] === '--tz') process.env.TZ = args[++i];
  else if (args[i] === '--labels') labelsPath = args[++i];
  else input = args[i];
}
if (!input) {
  console.error("usage: node test/run-node.js <zip | folder | --demo> [--eval '<expr>']");
  process.exit(2);
}

// minimal browser-ish globals
globalThis.window = globalThis;
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
if (!globalThis.location) globalThis.location = { search: '', protocol: 'file:', href: 'file:///' };

const CORE = ['unzip', 'csv', 'time', 'load', 'privacy', 'demo'];
const files = [path.join(ROOT, 'js/i18n.js')].concat(CORE.map((n) => path.join(ROOT, 'js/core', n + '.js')));
const analysisDir = path.join(ROOT, 'js/analysis');
if (fs.existsSync(analysisDir)) {
  for (const f of fs.readdirSync(analysisDir).sort()) if (f.endsWith('.js')) files.push(path.join(analysisDir, f));
}
files.push(path.join(ROOT, 'js/hinge-build.js'));
for (const f of files) {
  if (!fs.existsSync(f)) continue;
  try {
    vm.runInThisContext(fs.readFileSync(f, 'utf8'), { filename: f });
  } catch (e) {
    console.error('[run-node] error loading ' + path.relative(ROOT, f) + ': ' + (e.stack || e));
    process.exitCode = 1;
  }
}
const HA = globalThis.HA;

function walk(dir, base, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const rel = base ? base + '/' + ent.name : ent.name;
    if (ent.isDirectory()) walk(full, rel, out);
    else out[rel] = /\.(csv|json|txt)$/i.test(ent.name) ? new Uint8Array(fs.readFileSync(full)) : new Blob([fs.readFileSync(full)]);
  }
  return out;
}

function summary(D) {
  const len = (a) => (Array.isArray(a) ? a.length : a);
  return {
    format: D.format, tz: D.tz, hasMatchLinks: D.hasMatchLinks,
    likes: len(D.likes), roses: len(D.roses), sent: len(D.sent), skips: len(D.skips), blocks: len(D.blocks),
    swipes: len(D.swipes), comments: len(D.comments), chats: len(D.chats), messages: len(D.messages),
    textMessages: D.messages.filter((m) => !m.voice).length, voiceNotes: D.messages.filter((m) => m.voice).length,
    media: len(D.media), prompts: len(D.prompts), requests: len(D.requests), consent: len(D.consent),
    ccpa: len(D.ccpa), subs: len(D.purchases.subs), boosts: len(D.purchases.boosts), alacarte: len(D.purchases.alacarte),
    userHistory: len(D.userHistory), fileList: len(D.fileList), counts: D.counts,
    exportedAt: D.exportedAt,
  };
}

(async () => {
  const t0 = Date.now();
  let D;
  if (input === '--demo') {
    if (!HA.demo || !HA.demo.files) throw new Error('HA.demo.files() not available (js/core/demo.js missing?)');
    D = await HA.load.fromFiles(await HA.demo.files());
  } else if (fs.statSync(input).isDirectory()) {
    D = await HA.load.fromFiles(walk(input, '', {}));
  } else {
    const blob = fs.openAsBlob ? await fs.openAsBlob(input) : new Blob([fs.readFileSync(input)]);
    D = await HA.load.fromZip(blob);
  }
  globalThis.D = D;
  globalThis.labels = labelsPath ? JSON.parse(fs.readFileSync(labelsPath, 'utf8')) : null;
  const loadMs = Date.now() - t0;
  let out = expr ? await vm.runInThisContext('(async () => (' + expr + '))()') : summary(D);
  console.log(JSON.stringify(out, null, 2));
  if (!expr) console.error('[run-node] loaded in ' + loadMs + ' ms');
})().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});

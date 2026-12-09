#!/usr/bin/env node
// Robustness test for HA.hingeBuild on thin exports: hand-made minimal file maps through HA.load.fromFiles, plus odd
// inputs (no D, labels that match nothing, a v1 labels file without `ui`). Every case must build without throwing and
// keep the shape of window.HINGE.
//   node test/build-thin.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
globalThis.window = globalThis;
for (const f of ['unzip', 'csv', 'time', 'load'].map((n) => `js/core/${n}.js`).concat(['js/analysis/nlp.js', 'js/hinge-build.js'])) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f });
}
const HA = globalThis.HA;

const csv = (head, rows) => head + '\n' + rows.map((r) => r.join(',')).join('\n') + '\n';
const USER_HEAD = 'timestamp,first_name,timezone_id,location_area_1_long,birthday,schools,sexual_orientations_displayed_on_profile';
const CASES = {
  'only an empty likes table': { 'match_likes/match_likes.csv': 'timestamp,comment\n' },
  'likes without comments, no user rows': {
    'match_likes/match_likes.csv': csv('timestamp,comment', [['2026-01-02T10:00:00.000Z', ''], ['2026-01-02T10:01:00.000Z', '']]),
  },
  'one comment, no chats, no media': {
    'match_likes/match_likes.csv': csv('timestamp,comment', [['2026-01-02T10:00:00.000Z', '"merhaba, nasılsın?"']]),
    'user/user.csv': csv(USER_HEAD, [['2026-01-01T00:00:00.000Z', 'Ada', 'Europe/London', 'London', '2000-05-06', '"[""UCL""]"', 'true']]),
  },
  'chat only (voice note without its file), no likes': {
    'chat_message/chat_message.csv': csv('message,action,timestamp,match_id,has_quote', [['hi', 'sent', '2026-03-01T12:00:00.000Z', 'match_3', 'false']]),
    'chat_voice_note/chat_voice_note.csv': csv('file_url,timestamp,action,match_id,has_quote', [['https://x/y/z.aac', '2026-03-01T12:05:00.000Z', 'sent', 'match_3', 'false']]),
  },
  'like-back: commented like 2 min before first message': {
    'match_likes/match_likes.csv': csv('timestamp,comment', [['2026-03-01T11:58:00.000Z', 'nice photo'], ['2025-01-01T09:00:00.000Z', 'old one']]),
    'chat_message/chat_message.csv': csv('message,action,timestamp,match_id,has_quote', [['thanks', 'sent', '2026-03-01T12:00:00.000Z', 'match_1', 'false']]),
  },
  'media and prompts only': {
    'user_media/user_media.csv': csv('caption,location,photo_url,video_url,timestamp,active,file_name,prompt',
      [['', '', 'u', '', '2026-01-01T00:00:00.000Z', 'true', 'abc', ''], ['', '', 'u', '', '2026-02-01T00:00:00.000Z', 'false', 'def', '']]),
    'profile_prompt_answers/profile_prompt_answers.csv': csv('active,timestamp,answer,audio_url,prompt',
      [['true', '2026-01-01T00:00:01.000Z', 'a long enough answer', '', 'My simple pleasures'], ['true', '2026-02-01T00:00:00.000Z', '', 'https://a/b.aac', '']]),
  },
};

function checkShape(H) {
  const keys = ['built', 'signup', 'registration', 'name', 'eras', 'likes', 'skips', 'roses', 'blocks', 'matches', 'comments',
    'repeats', 'consent', 'requestDays', 'history', 'labelSource', 'periods'];
  for (const k of keys) if (!(k in H)) throw new Error('missing ' + k);
  for (const k of ['eras', 'likes', 'skips', 'roses', 'blocks', 'matches', 'comments', 'repeats', 'periods']) if (!Array.isArray(H[k])) throw new Error(k + ' not an array');
  for (const c of H.comments) for (const f of ['s', 'g', 'k', 'lang', 'tags', 'chat']) if (!(f in c)) throw new Error('comment without ' + f);
  for (const m of H.matches) if (!('lang' in m) || !('opener' in m)) throw new Error('match without lang/opener');
  JSON.stringify(H); // must serialise
}

(async () => {
  let fail = 0;
  const run = async (name, fn) => {
    try { const H = await fn(); checkShape(H); console.log('ok   ' + name + ' — ' + JSON.stringify({ eras: H.eras.length, likes: H.likes.length, matches: H.matches.length, comments: H.comments.length, periods: H.periods, opener: H.matches.map((m) => m.opener && m.opener.conf), src: H.labelSource })); }
    catch (e) { fail++; console.log('FAIL ' + name + ': ' + (e.stack || e)); }
  };
  for (const [name, files] of Object.entries(CASES)) await run(name, async () => HA.hingeBuild(await HA.load.fromFiles(files)));
  await run('no D at all', async () => HA.hingeBuild(undefined));
  await run('empty object D', async () => HA.hingeBuild({}));
  const D1 = await HA.load.fromFiles(CASES['like-back: commented like 2 min before first message']);
  await run('labels that match nothing', async () => HA.hingeBuild(D1, { items: [{ ms: 1, style: 'J' }], periods: [['x', '9999']] }));
  await run('v1 labels without ui/repeats/periods', async () => {
    const ms = D1.comments[1].ms;
    const H = HA.hingeBuild(D1, { items: [{ ms, style: 'C', target: 'P', topic: 'lo', lang: 'English', tags: ['flirty'], repeat: 'g', chat: 1, chatConf: 'sure' }], chatLang: { 1: 'English' } });
    if (H.labelSource !== 'hand' || H.comments[1].conf !== 'kesin' || H.matches[0].opener.idx !== 1) throw new Error('hand link not applied');
    return H;
  });
  console.log(fail ? fail + ' failed' : 'all passed');
  process.exitCode = fail ? 1 : 0;
})();

#!/usr/bin/env bash
# Screenshot the app headlessly.
#   test/shot.sh '<query params>' <out.png> [width height] [timeout_s]
#   e.g. test/shot.sh 'demo=1&view=swiping&preset=presenter' test/out/swiping.png 1600 1000
#        test/shot.sh 'src=test/emir-export.zip&view=chats' test/out/chats.png
# Serves the repo root with python http.server on a free port, drives headless Chrome over the DevTools protocol
# (real time, not virtual time — zip loading uses real async I/O), waits until the app is ready
# (html.loaded, an error box, or the landing page if no src/demo), then screenshots.
# Env: SHOT_FULL=1 captures the full scrollable page; SHOT_DUMP=1 also writes <out>.html (DOM);
#      SHOT_PAGE=dist/CSSS_Hinge_Analyser.html shoots another page; SHOT_MOBILE=1 emulates an iPhone (dpr 2, touch, Safari UA);
#      SHOT_EVAL='<js>' runs in the page before the shot (e.g. "HA.ui.present(true)"); SHOT_WAIT=ms extra settle (600).
# Console errors from the page are printed to stderr.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
Q="${1:-}"
OUT="${2:-$ROOT/test/out/shot.png}"
W="${3:-1600}"
H="${4:-1000}"
TIMEOUT="${5:-90}"
Q="${Q#\?}"
mkdir -p "$(dirname "$OUT")"
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
NODE="${NODE:-$(command -v node || echo "$HOME/.local/bin/node")}"
[ -x "$NODE" ] || NODE="$HOME/.local/bin/node"

free_port() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()'; }
PORT=$(free_port)
DPORT=$(free_port)
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SRV=$!
PROFILE=$(mktemp -d)
CHR=""
cleanup() {
  kill "$SRV" 2>/dev/null || true
  if [ -n "$CHR" ]; then kill "$CHR" 2>/dev/null || true; wait "$CHR" 2>/dev/null || true; fi
  rm -rf "$PROFILE" 2>/dev/null || { sleep 0.5; rm -rf "$PROFILE" 2>/dev/null || true; }
}
trap cleanup EXIT
for _ in $(seq 50); do
  python3 -c "import socket,sys; s=socket.socket(); sys.exit(s.connect_ex(('127.0.0.1',$PORT)))" && break
  sleep 0.1
done

URL="http://127.0.0.1:$PORT/${SHOT_PAGE:-index.html}${Q:+?$Q}"
CHROME="${CHROME:-/usr/bin/google-chrome}"
"$CHROME" --headless=new --disable-gpu --no-first-run --no-default-browser-check --hide-scrollbars \
  --user-data-dir="$PROFILE" --window-size="$W,$H" --remote-debugging-port="$DPORT" \
  --remote-allow-origins='*' about:blank >/dev/null 2>&1 &
CHR=$!

URL="$URL" OUT="$OUT" DPORT="$DPORT" W="$W" H="$H" TIMEOUT="$TIMEOUT" "$NODE" - <<'EOF'
const { URL: url, OUT: out, DPORT: port, W, H, TIMEOUT } = process.env;
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch (e) { /* not up yet */ }
    if (!target) await sleep(100);
  }
  if (!target) throw new Error('Chrome did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method === 'Runtime.exceptionThrown') console.error('[page exception]', msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    else if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning'))
      console.error('[console.' + msg.params.type + ']', msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error' && !/favicon/.test(msg.params.entry.url || ''))
      console.error('[log]', msg.params.entry.text, msg.params.entry.url || '');
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  const MOB = process.env.SHOT_MOBILE === '1';
  await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: MOB ? 2 : 1, mobile: MOB });
  if (MOB) { await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }); }
  await send('Page.navigate', { url });
  const needsData = /[?&](src|demo)=/.test(url);
  const t0 = Date.now();
  let state = '';
  while (Date.now() - t0 < TIMEOUT * 1000) {
    state = await evalJs(`(() => { if (document.readyState !== 'complete' || !window.HA || !HA.app) return 'boot';
      const err = document.querySelector('#error'); if (err && !err.hidden) return 'error: ' + err.textContent;
      if (document.documentElement.classList.contains('loaded')) return 'loaded';
      return ${needsData} ? 'loading ' + (document.querySelector('.progress-label')||{}).textContent : 'landing'; })()`) || 'boot';
    if (state === 'loaded' || state === 'landing' || state.startsWith('error')) break;
    await sleep(200);
  }
  if (!(state === 'loaded' || state === 'landing' || state.startsWith('error'))) console.error('[shot] timeout, state =', state);
  else if (state.startsWith('error')) console.error('[shot]', state);
  if (process.env.SHOT_EVAL) { const v = await evalJs(process.env.SHOT_EVAL); if (v !== undefined) console.error('[eval]', JSON.stringify(v)); }
  await sleep(+(process.env.SHOT_WAIT || 600));
  let params = { format: 'png' };
  if (process.env.SHOT_FULL === '1') {
    const m = await send('Page.getLayoutMetrics');
    const cs = m.result.cssContentSize || m.result.contentSize;
    params = { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: +W, height: Math.min(Math.ceil(cs.height), 7000), scale: 1 } };
  }
  const shot = await send('Page.captureScreenshot', params);
  fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  if (process.env.SHOT_DUMP === '1') fs.writeFileSync(out.replace(/\.png$/, '') + '.html', await evalJs('document.documentElement.outerHTML'));
  console.error('[shot] ' + state.slice(0, 80) + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  ws.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
EOF
echo "$OUT"

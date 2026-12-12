# Quiz server

`quiz_server.py` is the back end of `quiz.html`: one Python file, standard library only (no `pip install`), rooms in
memory plus a JSON snapshot on disk, so a restart in the middle of a quiz keeps the room, the players and their points.
The page on GitHub Pages talks to it over HTTPS at **`https://mutercimhane.net/quiz-api`** (the line in
[`../js/quiz-config.js`](../js/quiz-config.js)).

Your VPS already serves https://mutercimhane.net/ , so ports 80/443 belong to that web server. The plan does **not**
touch them: the quiz server listens only on `127.0.0.1:8787`, and you add **one** reverse-proxy rule to the existing
site so that `https://mutercimhane.net/quiz-api/…` is forwarded to it (with `/quiz-api` removed).

## 1. Install the service (5 minutes)

Copy the `server/` folder to the VPS and run the installer as root:

```sh
scp -r server root@mutercimhane.net:/root/quiz-server
ssh root@mutercimhane.net
cd /root/quiz-server
bash install.sh --dry-run      # optional: shows every step, changes nothing
bash install.sh
```

It (re)installs `quiz_server.py` to `/opt/quiz/`, creates a system user `quiz` (no login), and a systemd service
`quiz` that runs as that user on `127.0.0.1:8787` with its snapshot in `/var/lib/quiz/state.json`. It checks that port
8787 is free (or stops and tells you what uses it), checks `http://127.0.0.1:8787/api/health`, detects nginx / Apache /
Caddy on ports 80/443 and prints the rule to add. Running it again is safe (it updates the file and restarts the service).
It needs `python3` 3.8+ (installed with apt if missing) and systemd.

## 2. Add one rule to the existing site

Pick the block for your web server (the installer prints the right one). The rule goes inside the **HTTPS** server
block of mutercimhane.net. Always: back up the file, **test the config, then reload (not restart)**, so the live site
keeps running; if the test fails, nothing has changed yet.

**nginx** — in the `server { listen 443 ssl; server_name mutercimhane.net; … }` block (often in
`/etc/nginx/sites-enabled/…` or `/etc/nginx/conf.d/…`):

```nginx
location /quiz-api/ {
    proxy_pass http://127.0.0.1:8787/;      # the trailing "/" strips /quiz-api
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 30s;
    client_max_body_size 512k;
}
```
```sh
nginx -t && systemctl reload nginx
```

**Apache** — in the `<VirtualHost *:443>` of mutercimhane.net:

```apache
ProxyPass        /quiz-api/ http://127.0.0.1:8787/
ProxyPassReverse /quiz-api/ http://127.0.0.1:8787/
```
```sh
a2enmod proxy proxy_http && apachectl configtest && systemctl reload apache2
```

**Caddy** — in the `mutercimhane.net { … }` block of `/etc/caddy/Caddyfile`:

```caddy
handle_path /quiz-api/* {
    reverse_proxy 127.0.0.1:8787
}
```
```sh
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && systemctl reload caddy
```

If the prefix is accidentally passed through (e.g. nginx `proxy_pass` without the trailing `/`), it still works: the
server ignores a leading `/quiz-api` (`--prefix`).

**Test:** open <https://mutercimhane.net/quiz-api/api/health> in a browser. It must show `{"ok":true,…}`.
Then open the quiz page with `?host=1`: the editor says "✓ Quiz server reachable".

**Rollback:** delete the rule, run the same test command, reload. To remove the service as well:
`systemctl disable --now quiz && rm /etc/systemd/system/quiz.service && systemctl daemon-reload`.

## 3. The page's config line

[`../js/quiz-config.js`](../js/quiz-config.js) holds the server address (and the live reactions switch):

```js
window.QUIZ_API = "https://mutercimhane.net/quiz-api";
window.LIVE_REACTIONS = true;      // false = no emoji button, no floating emojis, no requests for them
```

Change it (and push) only if the address changes. For a one-off, add `?api=https://other.address` to the quiz link;
the QR code the host shows then carries it too. The page always calls `<that address>/api/…`.

## Updating the server

When the page asks for it (the quiz editor says "The quiz server is older than this page…"), or after pulling a new
version of this repository:

```sh
scp -r server root@mutercimhane.net:/root/quiz-server     # the new files, over the old copy
ssh root@mutercimhane.net 'cd /root/quiz-server && bash install.sh'
```

`install.sh` copies the new `quiz_server.py` to `/opt/quiz/` and restarts the service; the proxy rule does not change.
The restart takes about a second; phones and the host screen keep retrying and carry on by themselves.
Check <https://mutercimhane.net/quiz-api/api/health>: it must now say `"version":"1.4"`, with `"react"` and `"library"` in its `features` list.

A room that is running survives the update: the server writes every change to `/var/lib/quiz/state.json` and reads it
back when it starts. This also holds across the 1.0 → 1.1 update: a snapshot written by 1.0 in the middle of a question
was loaded by 1.1 in a test, with the same players, answers and totals, and the room was played to the end with the old
scoring. The other way round is not supported: do not go back to 1.0 while a room uses the new kinds of questions.

What 1.1 adds (and what the page checks for before it opens a room): lowest/highest scoring answers for number and
percent questions, anonymous questions, multiple choice with several correct answers, and questions with no correct
answer (polls). A 1.0 server still works with the new page for quizzes that use none of these.

**1.2 adds live reactions** (the emoji button on phones, the floating emojis on every page; see "Live reactions" in the
main README): `POST /api/react {emoji, cid}` accepts one of seven fixed emojis, once per phone (random id `cid`) every
10 seconds and at most 20 per second in all (no per-IP limit: the whole room shares one Wi-Fi), and
`POST /api/reactions {after}` gives the presenter's and everyone's pages the emojis of the last 15 seconds after a cursor
(only the emoji and a number, never the id). Reactions are kept in memory only, never in the snapshot. Updating to 1.2
is the same re-run of `install.sh` shown above; nothing else changes (same service, same proxy rule, the snapshot and
any running room are kept). With a 1.1 server the pages still work: the floats stay away silently and a phone that
taps an emoji is told once that reactions aren't available.

**1.3 adds shared quizzes** (several people editing one quiz; see "Shared quizzes" in the main README):
`POST /api/lib-list`, `lib-get {id, rev?}`, `lib-save {id?, rev?, name, data}` (409 `conflict` with the current copy if
someone else saved in between) and `lib-delete {id}`. They are kept in `/var/lib/quiz/quiz-library.json` (beside the
snapshot, mode 0600, never served), never expire, at most 500 quizzes of up to 256 KB each. There is no password: anyone
who can reach the API can list, change and delete them. Updating to 1.3 is the same re-run of `install.sh`; afterwards
<https://mutercimhane.net/quiz-api/api/health> says `"version":"1.3"` with `"library"` in `features`. With an older
server the quiz studio keeps quizzes in the browser and says why.

**1.4** adds who saved: `lib-save` takes `by` (the name typed in the quiz studio, up to 30 characters) and `lib-list` /
`lib-get` return it, so the studio's list shows "Ayşe · 5 min ago". Same re-run of `install.sh`; health then says
`"version":"1.4"`. A 1.3 server still works with the new page; it just shows no names.

## Day-to-day

```sh
systemctl status quiz                 # running?
journalctl -u quiz -n 50 --no-pager   # its log (start, stop, errors; not every request)
systemctl restart quiz                # safe mid-quiz: the room comes back from /var/lib/quiz/state.json
```

Limits (flags in `/etc/systemd/system/quiz.service`): `--max-players 60` per room, `--max-rooms 200`,
`--ttl-hours 12` (a room with no activity for that long is deleted). Nicknames up to 30 characters, text answers up to
80, a quiz up to 100 questions. Nothing but nicknames and answers is stored, and only until the room is closed or expires
(apart from shared quizzes, which stay until someone deletes them: back up `/var/lib/quiz/quiz-library.json` if they matter).
Anyone who knows the address can open a room (there is no login); a room is controlled only by the secret key its
creator's browser holds.

### Run it on a laptop instead (same Wi-Fi)

```sh
python3 server/quiz_server.py --host 0.0.0.0 --port 8787 --static .
```
Then everyone opens `http://<laptop's IP>:8787/quiz.html` (the host adds `?host=1`). Served this way, the page uses its
own address as the API automatically. Plain `http://` to a private address (192.168.x.x, 10.x.x.x) gets no Chrome
warning; the campus network must allow phones to reach each other (guest/eduroam networks often don't).

## Fallbacks

**(a) No web server on the box (bare IP, no domain).** `bash install.sh --bare-ip` (or `--bare-ip 203.0.113.10`)
additionally installs Caddy from its official apt repository and gets a Let's Encrypt certificate for the IP address
itself (6-day "shortlived" profile, renewed automatically), so the API is at `https://<ip>/api/health`. It first checks
that ports 80 and 443 are free and stops without changing anything if they are not. Needs Caddy 2.11 or newer (the
installer tries `caddy upgrade` if apt gives an older one) and ports 80 + 443 open in the provider's firewall.
Then set `window.QUIZ_API = "https://<ip>";`.

**(b) A domain you control, with no other site on it.** A whole-domain Caddyfile is the simplest:

```caddy
quiz.example.org {
    reverse_proxy 127.0.0.1:8787
}
```
(Caddy gets the certificate itself; point the domain's A record at the VPS first.) Config line:
`https://quiz.example.org`.

**(c) Cloudflare quick tunnel (no account, no open ports, for an emergency).** On the VPS or a laptop where the server runs:

```sh
curl -L -o cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
dpkg -i cloudflared.deb
cloudflared tunnel --url http://localhost:8787
```
It prints a `https://<random-words>.trycloudflare.com` address. Use it with `?api=https://<random-words>.trycloudflare.com`
on the host link (the QR code carries it to the players), or put it in the config line. The address changes every time
the tunnel starts and Cloudflare gives no uptime guarantee for quick tunnels: test it before the talk.

## What was and was not tested

Tested (in a Linux sandbox, not on the VPS): the server itself (40 simulated players, scoring, ranks, restarts, limits;
for 1.1 also hand-computed scores for bounds, several answers and polls, anonymity of the host's replies, and a 1.0
snapshot loaded by 1.1; for 1.2 the reactions whitelist, the 10 s cooldown, the global cap, bounded memory, and 40
phones + 45 polling pages running beside a 40-player quiz with exact results),
the page end to end in Chromium (same origin, cross origin, and behind a **real nginx with exactly the snippet above**,
with `/quiz-api` stripped), the installer's syntax, its `--dry-run` output in both modes, its "port 80 in use → stop"
check, the generated systemd unit (`systemd-analyze verify`), and the server running as an unprivileged user with the
snapshot written `0600`.

Not tested: the installer on a real Debian/Ubuntu VPS with systemd running; the Apache and Caddy snippets (written from
their documentation, not run); anything on https://mutercimhane.net itself (it was not reachable from the sandbox, so
which web server it runs is unknown); Let's Encrypt issuance for a bare IP and the Caddy version/`default_sni` behaviour
(cannot be tested without a public IP); the Cloudflare tunnel. Do the health-check URL above and one test round with
two phones on mobile data before the talk.

#!/usr/bin/env bash
# Install the quiz server (quiz_server.py) as a systemd service on a Debian/Ubuntu VPS.
#
#   sudo bash install.sh                      # the normal case: an existing web server (nginx/Apache/Caddy) owns ports 80/443.
#                                             # Installs ONLY the quiz service on 127.0.0.1:8787 and prints the one proxy rule
#                                             # to add to your site. Never touches ports 80/443 or your web server.
#   sudo bash install.sh --domain example.org # same, for another domain in the printed snippet / test URL
#   sudo bash install.sh --bare-ip [IP]       # fallback: NO web server on the box. Also installs Caddy with a Let's Encrypt
#                                             # certificate for the bare IP (6-day "shortlived" profile) -> https://IP/api/health
#   sudo bash install.sh --dry-run            # print what would be done, change nothing
#
# Safe to run again (idempotent): it updates the server file and restarts the service; your web server is left alone.
set -euo pipefail

PORT=8787
DOMAIN="mutercimhane.net"
PREFIX="/quiz-api"
APP_DIR=/opt/quiz
SVC=quiz
SVC_USER=quiz
BARE_IP=""
MODE=proxy
DRY=0
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --bare-ip) MODE=bareip; if [ $# -gt 1 ] && [[ "$2" =~ ^[0-9.]+$ ]]; then BARE_IP="$2"; shift; fi; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)"; exit 2 ;;
  esac
done

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
die()  { printf '\n\033[31mSTOP: %s\033[0m\n' "$*" >&2; exit 1; }
run()  { printf '    $ %s\n' "$*"; if [ "$DRY" = 0 ]; then "$@"; fi; }
write_file() {   # write_file <path> <mode>  (content on stdin); shows the file in dry-run
  local path="$1" mode="$2" tmp; tmp="$(mktemp)"; cat > "$tmp"
  if [ "$DRY" = 1 ]; then printf '    (would write %s:)\n' "$path"; sed 's/^/      | /' "$tmp"; rm -f "$tmp"; return; fi
  install -m "$mode" "$tmp" "$path"; rm -f "$tmp"; info "wrote $path"
}
listeners() {    # listeners <port>: what is listening on that TCP port (empty if nothing)
  if command -v ss >/dev/null; then ss -H -ltnp "sport = :$1" 2>/dev/null || true
  elif command -v lsof >/dev/null; then lsof -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | tail -n +2 || true
  else netstat -ltnp 2>/dev/null | awk -v p=":$1" '$4 ~ p"$"' || true; fi
}

[ "$(id -u)" = 0 ] || [ "$DRY" = 1 ] || die "run this as root: sudo bash $0 $*"
[ -f "$HERE/quiz_server.py" ] || die "quiz_server.py must be next to this script ($HERE)"
[[ "$PORT" =~ ^[0-9]+$ ]] || die "--port must be a number"

say "1/5  Checks"
command -v systemctl >/dev/null || die "systemd is needed (systemctl not found)"
if ! command -v python3 >/dev/null; then
  info "python3 is missing: installing it (standard library only, no pip packages)"
  run apt-get update -q
  run apt-get install -y -q python3
fi
command -v python3 >/dev/null && info "python3: $(python3 --version 2>&1)"
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' 2>/dev/null || [ "$DRY" = 1 ] || die "python3 3.8 or newer is needed"
L="$(listeners "$PORT")"
if [ -n "$L" ] && ! systemctl is-active --quiet "$SVC" 2>/dev/null; then
  die "port $PORT is already used by something else:
$L
Pick another port with --port 8788 (and use it in the proxy rule)."
fi
info "port $PORT: ${L:+used by the existing quiz service (will be restarted)}${L:-free}"

if [ "$MODE" = bareip ]; then
  # check BEFORE changing anything: the bare-IP mode needs ports 80 and 443 for itself
  for p in 80 443; do
    L="$(listeners $p)"
    if [ -n "$L" ] && ! echo "$L" | grep -qw caddy; then
      die "port $p is in use, so --bare-ip would break the existing site. Nothing was changed.
$L
Use the normal mode instead (no --bare-ip) and add the proxy rule to that web server."
    fi
  done
  if [ -z "$BARE_IP" ]; then
    BARE_IP="$(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1)"
  fi
  [[ "$BARE_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "could not find the public IPv4; pass it: --bare-ip 203.0.113.10"
  case "$BARE_IP" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*|127.*)
    die "$BARE_IP is a private address (the provider uses NAT). Pass the public one: --bare-ip <public IPv4>" ;;
  esac
  info "ports 80/443 free; public IPv4: $BARE_IP"
fi

say "2/5  Service user and files"
if id "$SVC_USER" >/dev/null 2>&1; then info "user '$SVC_USER' exists"
else run useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$SVC_USER"; fi
run install -d -m 755 "$APP_DIR"
run install -m 644 "$HERE/quiz_server.py" "$APP_DIR/quiz_server.py"

say "3/5  systemd service '$SVC' (127.0.0.1:$PORT, snapshot in /var/lib/$SVC)"
write_file "/etc/systemd/system/$SVC.service" 644 <<EOF
[Unit]
Description=Quiz server (Calculating Love)
After=network.target

[Service]
User=$SVC_USER
Group=$SVC_USER
ExecStart=$(command -v python3 || echo /usr/bin/python3) $APP_DIR/quiz_server.py --host 127.0.0.1 --port $PORT --data /var/lib/$SVC/state.json
StateDirectory=$SVC
StateDirectoryMode=0700
Restart=always
RestartSec=1
# hardening: the server only needs its state directory
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
LimitNOFILE=4096

[Install]
WantedBy=multi-user.target
EOF
run systemctl daemon-reload
run systemctl enable "$SVC"
run systemctl restart "$SVC"

say "4/5  Local health check"
if [ "$DRY" = 0 ]; then
  ok=0
  for _ in $(seq 1 20); do
    if python3 -c "import urllib.request,sys; sys.exit(0 if b'\"ok\":true' in urllib.request.urlopen('http://127.0.0.1:$PORT/api/health', timeout=2).read() else 1)" 2>/dev/null; then ok=1; break; fi
    sleep 0.5
  done
  [ "$ok" = 1 ] || die "the service did not answer. See: journalctl -u $SVC -n 50 --no-pager"
  info "OK: http://127.0.0.1:$PORT/api/health answers"
else info "(dry run: skipped)"; fi

if [ "$MODE" = proxy ]; then
  say "5/5  Add ONE rule to your existing web site (this script does not edit it)"
  web=""
  for p in 443 80; do
    L="$(listeners $p)"
    case "$L" in *nginx*) web=nginx ;; *apache2*|*httpd*) web=apache ;; *caddy*) web=caddy ;; esac
    [ -n "$web" ] && break
  done
  info "web server on 80/443: ${web:-not detected (all three snippets below)}"
  if [ -z "$web" ] || [ "$web" = nginx ]; then cat <<EOF

  --- nginx: inside the "server { ... server_name $DOMAIN; listen 443 ssl; ... }" block ---
    location $PREFIX/ {
        proxy_pass http://127.0.0.1:$PORT/;      # the trailing "/" strips $PREFIX
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_read_timeout 30s;
        client_max_body_size 512k;
    }
  then:   nginx -t && systemctl reload nginx
EOF
  fi
  if [ -z "$web" ] || [ "$web" = apache ]; then cat <<EOF

  --- Apache: inside the <VirtualHost *:443> of $DOMAIN ---
    ProxyPass        $PREFIX/ http://127.0.0.1:$PORT/
    ProxyPassReverse $PREFIX/ http://127.0.0.1:$PORT/
  then:   a2enmod proxy proxy_http && apachectl configtest && systemctl reload apache2
EOF
  fi
  if [ -z "$web" ] || [ "$web" = caddy ]; then cat <<EOF

  --- Caddy: inside the "$DOMAIN { ... }" block of /etc/caddy/Caddyfile ---
    handle_path $PREFIX/* {
        reverse_proxy 127.0.0.1:$PORT
    }
  then:   caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && systemctl reload caddy
EOF
  fi
  cat <<EOF

  Then open this in a browser (it must show {"ok":true,...}):
    https://$DOMAIN$PREFIX/api/health

  The site's js/quiz-config.js line must be:  window.QUIZ_API = "https://$DOMAIN$PREFIX";
  Rollback: delete the rule, test the config again, reload. To remove the quiz service too:
    systemctl disable --now $SVC && rm /etc/systemd/system/$SVC.service && systemctl daemon-reload
EOF
  exit 0
fi

say "5/5  Caddy with a Let's Encrypt certificate for $BARE_IP (bare-IP fallback)"
if ! command -v caddy >/dev/null; then
  info "installing Caddy from its official Debian/Ubuntu repository"
  run apt-get update -q
  run apt-get install -y -q debian-keyring debian-archive-keyring apt-transport-https curl gnupg
  if [ "$DRY" = 0 ]; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  else info "(would add the Caddy apt repository from dl.cloudsmith.io)"; fi
  run apt-get update -q
  run apt-get install -y -q caddy
fi
if [ "$DRY" = 0 ]; then
  v="$(caddy version | grep -oE 'v[0-9]+\.[0-9]+\.[0-9]+' | head -n1)"
  info "Caddy $v"
  python3 - "$v" <<'PY' || { echo "    Caddy is older than 2.11: IP certificates need a recent Caddy. Trying 'caddy upgrade'…"; caddy upgrade || true; }
import sys
v = tuple(int(x) for x in sys.argv[1].lstrip("v").split("."))
sys.exit(0 if v >= (2, 11, 0) else 1)
PY
fi
if [ -f /etc/caddy/Caddyfile ] && ! grep -q 'quiz bare-IP' /etc/caddy/Caddyfile; then
  run cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.before-quiz.$(date +%Y%m%d%H%M%S)"
fi
write_file /etc/caddy/Caddyfile 644 <<EOF
# quiz bare-IP config, written by install.sh. Clients do not send SNI for an IP address: default_sni picks this certificate.
{
	default_sni $BARE_IP
}

https://$BARE_IP {
	tls {
		issuer acme {
			profile shortlived
		}
	}
	reverse_proxy 127.0.0.1:$PORT
}
EOF
run caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
run systemctl enable caddy
if systemctl is-active --quiet caddy 2>/dev/null; then run systemctl reload caddy; else run systemctl restart caddy; fi
cat <<EOF

  The certificate is requested now (needs ports 80 and 443 open in the provider's firewall). Watch it with:
    journalctl -u caddy -f
  Then open (it must show {"ok":true,...}):
    https://$BARE_IP/api/health

  The site's js/quiz-config.js line must be:  window.QUIZ_API = "https://$BARE_IP";
  Rollback: restore /etc/caddy/Caddyfile.before-quiz.* (if any) or 'systemctl disable --now caddy'.
EOF

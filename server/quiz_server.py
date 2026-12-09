#!/usr/bin/env python3
"""Quiz server for the Calculating Love site (quiz.html). Python 3 standard library only.

    python3 quiz_server.py --port 8787                       # the API only (put Caddy in front for HTTPS)
    python3 quiz_server.py --port 8787 --static ..           # the API + the site's files from one origin

Rooms live in memory. Every change is also written (at most ~3 times a second) to a JSON snapshot
(--data), which is read back at start, so a restart in the middle of a quiz keeps the room, the players and
their points. The snapshot holds host keys and player tokens: it is written with mode 0600 and never served.

API: every call is a "simple" CORS request (GET, or POST with a text/plain JSON body, no custom headers), so
browsers send no preflight. Secrets travel in the body, never in the URL.

    GET  /api/health                                  {ok, rooms, version}
    POST /api/create   {quiz}                         {room, key, state}           host creates a room
    POST /api/host     {room, key, v}                 host state, or {v, same}     host poll
    POST /api/action   {room, key, action, ...}       host state                   start|reveal|board|next|end|kick|close
    POST /api/join     {room, name}                   {room, id, token, name}      player joins
    POST /api/poll     {room, id, token, v}           player state, or {v, same}   player poll
    POST /api/answer   {room, id, token, q, answer}   {ok, answer}                 player answers (until reveal)

Errors: HTTP 4xx with {"error": "<code>", "message": "<English text>"}.
The correct answers are only in the host's replies, and in a player's reply only after the host has revealed.
"""
import argparse
import hmac
import json
import math
import mimetypes
import os
import secrets
import signal
import sys
import threading
import time
import unicodedata
from fractions import Fraction
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

VERSION = "1.0"
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"   # no 0/O, 1/I/L
CODE_LEN = 5
NAME_MAX = 30
TEXT_ANSWER_MAX = 80
QUESTION_TEXT_MAX = 400
OPTION_MAX = 120
NOTE_MAX = 400
TITLE_MAX = 120
UNIT_MAX = 20
QUESTIONS_MAX = 100
ACCEPT_MAX = 20
CREATE_BODY_MAX = 256 * 1024
BODY_MAX = 8 * 1024
NUMBER_MAX = 1e12
TYPES = ("choice", "text", "number", "percent")
PHASES = ("lobby", "question", "reveal", "board", "final")
PERCENT_TOLERANCE = 25

CONF = {"prefix": "/quiz-api", "max_rooms": 200, "max_players": 60, "ttl": 12 * 3600, "data": None, "static": None, "verbose": False}
LOCK = threading.RLock()
ROOMS = {}
DIRTY = threading.Event()
STOP = threading.Event()


class Err(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


# ---------------------------------------------------------------- text and numbers

def clean_str(s, limit, what, allow_empty=False):
    """Trimmed one-line string, control characters removed, at most `limit` characters."""
    if s is None:
        s = ""
    if not isinstance(s, str):
        raise Err(400, "bad_input", f"{what} must be text")
    s = unicodedata.normalize("NFC", s)
    s = "".join(ch if ch in "\n\t" or unicodedata.category(ch)[0] != "C" else "" for ch in s)
    s = " ".join(s.split())
    if not s and not allow_empty:
        raise Err(400, "bad_input", f"{what} is empty")
    if len(s) > limit:
        raise Err(400, "bad_input", f"{what} is longer than {limit} characters")
    return s


def fold(s):
    """Text answer comparison key: NFC, Turkish and English case folding (I, İ, ı and i are all the same letter here),
    spaces trimmed and collapsed, punctuation at either end ignored."""
    s = unicodedata.normalize("NFC", str(s))
    s = s.replace("İ", "i").replace("I", "i").replace("ı", "i")
    s = unicodedata.normalize("NFC", s.casefold())
    s = " ".join(s.split())
    s = s.strip(" .,;:!?\"'“”‘’«»()[]")
    return " ".join(s.split())


def parse_number(x, what="number"):
    """A number from JSON (int/float) or from text typed with ',' or '.' as the decimal separator."""
    if isinstance(x, bool):
        raise Err(400, "bad_answer", f"{what} is not a number")
    if isinstance(x, (int, float)):
        v = float(x)
    elif isinstance(x, str):
        s = x.strip().replace("−", "-").replace("%", "").replace(" ", "").replace(" ", "").replace(" ", "")
        if s.count(",") + s.count(".") > 1 or not s:
            raise Err(400, "bad_answer", f"{what} is not a number (use one ',' or '.' for decimals)")
        s = s.replace(",", ".")
        try:
            v = float(s)
        except ValueError:
            raise Err(400, "bad_answer", f"{what} is not a number")
    else:
        raise Err(400, "bad_answer", f"{what} is not a number")
    if not math.isfinite(v) or abs(v) > NUMBER_MAX:
        raise Err(400, "bad_answer", f"{what} is out of range")
    if v == int(v) and abs(v) < 2 ** 53:
        return int(v)
    return v


def tolerance(q):
    if q.get("tolerance"):
        return q["tolerance"]
    if q["type"] == "percent":
        return PERCENT_TOLERANCE
    return abs(q["answer"]) / 2 if q["answer"] != 0 else 1


def closeness_points(guess, correct, tol):
    """round(1000 * max(0, 1 - |guess - correct| / tol)), with exact arithmetic and halves rounded up."""
    r = 1 - abs(Fraction(guess) - Fraction(correct)) / Fraction(tol)
    if r <= 0:
        return 0
    return math.floor(Fraction(1000) * r + Fraction(1, 2))


def score(q, answer):
    """(points, correct) for one answer. points is None for an open (unscored) text question."""
    t = q["type"]
    if t == "choice":
        ok = answer == q["correct"]
        return (1000 if ok else 0), ok
    if t == "text":
        if not q["accept"]:
            return None, None
        ok = fold(answer) in {fold(a) for a in q["accept"]}
        return (1000 if ok else 0), ok
    p = closeness_points(answer, q["answer"], tolerance(q))
    return p, answer == q["answer"]


def correct_display(q):
    t = q["type"]
    if t == "choice":
        return q["correct"]
    if t == "text":
        return q["accept"][0] if q["accept"] else None
    return q["answer"]


# ---------------------------------------------------------------- quiz validation

def validate_quiz(quiz):
    if not isinstance(quiz, dict):
        raise Err(400, "bad_quiz", "the quiz must be a JSON object")
    title = clean_str(quiz.get("title", ""), TITLE_MAX, "the title", allow_empty=True)
    qs = quiz.get("questions")
    if not isinstance(qs, list) or not qs:
        raise Err(400, "bad_quiz", "the quiz has no questions")
    if len(qs) > QUESTIONS_MAX:
        raise Err(400, "bad_quiz", f"at most {QUESTIONS_MAX} questions")
    out = []
    for i, q in enumerate(qs):
        n = f"question {i + 1}"
        try:
            if not isinstance(q, dict):
                raise Err(400, "bad_quiz", "is not an object")
            t = q.get("type")
            if t not in TYPES:
                raise Err(400, "bad_quiz", "type must be one of " + ", ".join(TYPES))
            r = {"type": t, "text": clean_str(q.get("text"), QUESTION_TEXT_MAX, "the question text"),
                 "note": clean_str(q.get("note", ""), NOTE_MAX, "the note", allow_empty=True)}
            if t == "choice":
                opts = q.get("options")
                if not isinstance(opts, list) or not 2 <= len(opts) <= 6:
                    raise Err(400, "bad_quiz", "needs 2 to 6 options")
                r["options"] = [clean_str(o, OPTION_MAX, f"option {j + 1}") for j, o in enumerate(opts)]
                c = q.get("correct")
                if isinstance(c, bool) or not isinstance(c, int) or not 0 <= c < len(opts):
                    raise Err(400, "bad_quiz", "mark which option is correct")
                r["correct"] = c
            elif t == "text":
                acc = q.get("accept", [])
                if isinstance(acc, str):
                    acc = acc.split("\n")
                if not isinstance(acc, list) or len(acc) > ACCEPT_MAX:
                    raise Err(400, "bad_quiz", f"accepted answers: a list of at most {ACCEPT_MAX}")
                acc = [clean_str(a, TEXT_ANSWER_MAX, "an accepted answer", allow_empty=True) for a in acc]
                r["accept"] = [a for a in acc if a]
            else:
                try:
                    a = parse_number(q.get("answer"), "the correct answer")
                except Err:
                    raise Err(400, "bad_quiz", "the correct answer must be a number")
                if t == "percent" and not 0 <= a <= 100:
                    raise Err(400, "bad_quiz", "the correct answer must be between 0 and 100")
                r["answer"] = a
                tol = q.get("tolerance")
                if tol not in (None, "", 0):
                    try:
                        tol = parse_number(tol, "the tolerance")
                    except Err:
                        raise Err(400, "bad_quiz", "the tolerance must be a number")
                    if tol <= 0:
                        raise Err(400, "bad_quiz", "the tolerance must be more than 0")
                    r["tolerance"] = tol
                if t == "number":
                    r["unit"] = clean_str(q.get("unit", ""), UNIT_MAX, "the unit", allow_empty=True)
            out.append(r)
        except Err as e:
            raise Err(400, "bad_quiz", f"{n}: {e.message}")
    return {"title": title, "questions": out}


# ---------------------------------------------------------------- rooms

def now():
    return time.time()


def new_code():
    for _ in range(1000):
        c = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LEN))
        if c not in ROOMS:
            return c
    raise Err(503, "rooms_full", "could not make a room code")


def get_room(code):
    code = str(code or "").strip().upper()
    r = ROOMS.get(code)
    if not r:
        raise Err(404, "room_not_found", "no room with this code (it may have ended)")
    return r


def check_host(r, key):
    if not isinstance(key, str) or not hmac.compare_digest(key, r["key"]):
        raise Err(403, "bad_key", "wrong host key")


def get_player(r, pid, token):
    pid = str(pid or "")
    if pid in r["kicked"]:
        raise Err(410, "kicked", "the host removed you from this quiz")
    p = r["players"].get(pid)
    if not p or not isinstance(token, str) or not hmac.compare_digest(token, p["token"]):
        raise Err(403, "bad_player", "unknown player (join again)")
    return p


def bump(r):
    r["v"] += 1
    r["touched"] = now()
    DIRTY.set()


def totals(r):
    t = {pid: 0 for pid in r["players"]}
    for qi in r["revealed"]:
        for pid, pts in r["points"].get(str(qi), {}).items():
            if pid in t and pts:
                t[pid] += pts
    return t


def ranking(r):
    """[(pid, total, rank)] best first; ties share a rank (1, 2, 2, 4)."""
    t = totals(r)
    order = sorted(t, key=lambda pid: (-t[pid], fold(r["players"][pid]["name"]), pid))
    out, last, rank = [], None, 0
    for i, pid in enumerate(order):
        if t[pid] != last:
            rank, last = i + 1, t[pid]
        out.append((pid, t[pid], rank))
    return out


def answer_stats(r, qi):
    q = r["quiz"]["questions"][qi]
    ans = r["answers"].get(str(qi), {})
    vals = [ans[pid] for pid in r["players"] if pid in ans]
    s = {"answered": len(vals)}
    if q["type"] == "choice":
        counts = [0] * len(q["options"])
        for a in vals:
            counts[a] += 1
        s["counts"] = counts
    elif q["type"] == "text":
        groups = {}
        acc = {fold(a) for a in q["accept"]}
        for a in vals:
            k = fold(a)
            g = groups.setdefault(k, {"text": a, "count": 0, "correct": (k in acc) if acc else None})
            g["count"] += 1
        s["groups"] = sorted(groups.values(), key=lambda g: (-g["count"], fold(g["text"])))
    else:
        s["guesses"] = sorted(vals)
        if vals:
            s["avg"] = sum(vals) / len(vals)
            m = sorted(vals)
            s["median"] = m[len(m) // 2] if len(m) % 2 else (m[len(m) // 2 - 1] + m[len(m) // 2]) / 2
    return s


def public_question(q, qi, count):
    """What a player may see while a question is open: never the answer, the accepted texts or the tolerance."""
    p = {"i": qi, "count": count, "type": q["type"], "text": q["text"]}
    if q["type"] == "choice":
        p["options"] = list(q["options"])
    if q["type"] == "number":
        p["unit"] = q.get("unit", "")
    if q["type"] == "text":
        p["open"] = not q["accept"]
    return p


def host_state(r):
    qs = r["quiz"]["questions"]
    qi, ph = r["qi"], r["phase"]
    rank = ranking(r)
    last = r["points"].get(str(qi), {}) if ph in ("reveal", "board") else {}
    cur = r["answers"].get(str(qi), {}) if ph in ("question", "reveal", "board") else {}
    players = [{"id": pid, "name": r["players"][pid]["name"], "total": tot, "rank": rk,
                "answered": pid in cur, "gained": last.get(pid)} for pid, tot, rk in rank]
    st = {"v": r["v"], "room": r["code"], "phase": ph, "qi": qi, "count": len(qs), "quiz": r["quiz"],
          "players": players, "maxPlayers": CONF["max_players"], "answered": sum(1 for pid in cur if pid in r["players"])}
    if ph in ("reveal", "board"):
        st["stats"] = answer_stats(r, qi)
        if qs[qi]["type"] in ("number", "percent"):
            st["tolerance"] = tolerance(qs[qi])
            ans = r["answers"].get(str(qi), {})
            st["closest"] = sorted(({"name": r["players"][pid]["name"], "guess": ans[pid], "gained": last.get(pid, 0)}
                                    for pid in ans if pid in r["players"]),
                                   key=lambda x: (-x["gained"], abs(x["guess"] - qs[qi]["answer"]), fold(x["name"])))[:5]
    return st


def player_state(r, pid):
    qs = r["quiz"]["questions"]
    qi, ph = r["qi"], r["phase"]
    me = r["players"][pid]
    rank = ranking(r)
    mine = next((x for x in rank if x[0] == pid), (pid, 0, len(rank)))
    tied = sum(1 for x in rank if x[2] == mine[2]) > 1
    st = {"v": r["v"], "room": r["code"], "phase": ph, "title": r["quiz"]["title"], "count": len(qs),
          "players": len(r["players"]),
          "me": {"id": pid, "name": me["name"], "total": mine[1], "rank": mine[2], "tied": tied, "of": len(rank)}}
    if ph in ("question", "reveal", "board"):
        q = qs[qi]
        st["question"] = public_question(q, qi, len(qs))
        a = r["answers"].get(str(qi), {}).get(pid)
        st["answer"] = a
        if ph in ("reveal", "board"):   # only now: the correct answer and this player's result
            pts = r["points"].get(str(qi), {}).get(pid)
            res = {"answered": a is not None, "points": pts if a is not None else (None if q["type"] == "text" and not q["accept"] else 0),
                   "correct": None, "answer": correct_display(q)}
            if a is not None and pts is not None:
                res["correct"] = score(q, a)[1]
            if q["type"] in ("number", "percent"):
                if a is not None:
                    res["diff"] = abs(a - q["answer"])
                s = answer_stats(r, qi)
                res["avg"] = s.get("avg")
            if q["type"] == "text" and not q["accept"]:
                res["open"] = True
            st["result"] = res
    if ph == "final":
        st["podium"] = [{"name": r["players"][p]["name"], "total": t, "rank": k} for p, t, k in rank if k <= 3][:10]
    return st


def do_create(body):
    quiz = validate_quiz(body.get("quiz"))
    with LOCK:
        expire_rooms()
        if len(ROOMS) >= CONF["max_rooms"]:
            raise Err(503, "rooms_full", "the server has too many open rooms; try again later")
        code = new_code()
        r = {"code": code, "key": secrets.token_urlsafe(18), "created": now(), "touched": now(), "v": 1,
             "quiz": quiz, "phase": "lobby", "qi": 0, "players": {}, "kicked": [], "answers": {}, "points": {},
             "revealed": [], "seq": 0}
        ROOMS[code] = r
        DIRTY.set()
        return {"room": code, "key": r["key"], "state": host_state(r)}


def do_host(body):
    with LOCK:
        r = get_room(body.get("room"))
        check_host(r, body.get("key"))
        r["touched"] = now()
        if body.get("v") == r["v"]:
            return {"v": r["v"], "same": True}
        return host_state(r)


def do_action(body):
    with LOCK:
        r = get_room(body.get("room"))
        check_host(r, body.get("key"))
        a = body.get("action")
        n = len(r["quiz"]["questions"])
        # double clicks / two host tabs: an action carries the phase and question it was meant for
        exp_ph, exp_qi = body.get("phase"), body.get("qi")
        stale = (exp_ph is not None and exp_ph != r["phase"]) or (exp_qi is not None and exp_qi != r["qi"])
        if a == "close":
            del ROOMS[r["code"]]
            DIRTY.set()
            return {"closed": True}
        if a == "kick":
            pid = str(body.get("player") or "")
            if pid in r["players"]:
                del r["players"][pid]
                r["kicked"].append(pid)
                for d in list(r["answers"].values()) + list(r["points"].values()):
                    d.pop(pid, None)
                bump(r)
            return host_state(r)
        if a not in ("start", "reveal", "board", "next", "end"):
            raise Err(400, "bad_action", "unknown action")
        if stale:
            return host_state(r)
        ph = r["phase"]
        if a == "start" and ph == "lobby":
            r["phase"], r["qi"] = "question", 0
        elif a == "reveal" and ph == "question":
            q = r["quiz"]["questions"][r["qi"]]
            pts = {}
            for pid, ans in r["answers"].get(str(r["qi"]), {}).items():
                if pid in r["players"]:
                    pts[pid] = score(q, ans)[0]
            r["points"][str(r["qi"])] = pts
            if r["qi"] not in r["revealed"]:
                r["revealed"].append(r["qi"])
            r["phase"] = "reveal"
        elif a == "board" and ph == "reveal":
            r["phase"] = "board"
        elif a == "next" and ph in ("reveal", "board"):
            if r["qi"] + 1 < n:
                r["qi"] += 1
                r["phase"] = "question"
            else:
                r["phase"] = "final"
        elif a == "end" and ph != "final":
            r["phase"] = "final"
        else:
            raise Err(409, "bad_phase", f"cannot {a} now (the room is at '{ph}')")
        bump(r)
        return host_state(r)


def do_join(body):
    with LOCK:
        r = get_room(body.get("room"))
        name = clean_str(body.get("name"), NAME_MAX, "the nickname")
        if r["phase"] == "final":
            raise Err(409, "quiz_over", "this quiz has already finished")
        if len(r["players"]) >= CONF["max_players"]:
            raise Err(409, "room_full", f"the room is full ({CONF['max_players']} players)")
        taken = {fold(p["name"]) for p in r["players"].values()}
        base, k = name, 2
        while fold(name) in taken:
            suffix = f" {k}"
            name = base[:NAME_MAX - len(suffix)] + suffix
            k += 1
        r["seq"] += 1
        pid = f"p{r['seq']}"
        r["players"][pid] = {"name": name, "token": secrets.token_urlsafe(12), "joined": now()}
        bump(r)
        return {"room": r["code"], "id": pid, "token": r["players"][pid]["token"], "name": name,
                "state": player_state(r, pid)}


def do_poll(body):
    with LOCK:
        r = get_room(body.get("room"))
        pid = str(body.get("id") or "")
        get_player(r, pid, body.get("token"))
        if body.get("v") == r["v"]:
            return {"v": r["v"], "same": True}
        return player_state(r, pid)


def do_answer(body):
    with LOCK:
        r = get_room(body.get("room"))
        pid = str(body.get("id") or "")
        get_player(r, pid, body.get("token"))
        if r["phase"] != "question" or body.get("q") != r["qi"]:
            raise Err(409, "not_open", "this question is closed")
        q = r["quiz"]["questions"][r["qi"]]
        a = body.get("answer")
        t = q["type"]
        if t == "choice":
            if isinstance(a, bool) or not isinstance(a, int) or not 0 <= a < len(q["options"]):
                raise Err(400, "bad_answer", "pick one of the options")
        elif t == "text":
            a = clean_str(a, TEXT_ANSWER_MAX, "the answer")
        else:
            a = parse_number(a, "the answer")
            if t == "percent" and not 0 <= a <= 100:
                raise Err(400, "bad_answer", "the answer must be between 0 and 100")
        d = r["answers"].setdefault(str(r["qi"]), {})
        if d.get(pid) != a or pid not in d:
            d[pid] = a
            bump(r)
        return {"ok": True, "q": r["qi"], "answer": a, "v": r["v"]}


def expire_rooms():
    cut = now() - CONF["ttl"]
    for c in [c for c, r in ROOMS.items() if r["touched"] < cut]:
        del ROOMS[c]
        DIRTY.set()


# ---------------------------------------------------------------- snapshot

def save_snapshot():
    path = CONF["data"]
    if not path:
        return
    with LOCK:
        data = json.dumps({"version": 1, "saved": now(), "rooms": ROOMS}, ensure_ascii=False, separators=(",", ":"))
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def load_snapshot():
    path = CONF["data"]
    if not path or not path.exists():
        return 0
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        rooms = data.get("rooms", {})
    except Exception as e:  # a broken snapshot must not stop the server
        log(f"could not read the snapshot {path}: {e}; starting empty")
        return 0
    for code, r in rooms.items():
        r["v"] = int(r.get("v", 1)) + 1000   # clients holding an old version number must see a change
        ROOMS[code] = r
    expire_rooms()
    return len(ROOMS)


def saver():
    while not STOP.is_set():
        DIRTY.wait(timeout=60)
        if STOP.is_set():
            break
        time.sleep(0.3)   # gather a burst of answers into one write
        with LOCK:
            expire_rooms()
        if DIRTY.is_set():
            DIRTY.clear()
            try:
                save_snapshot()
            except Exception as e:
                log(f"snapshot write failed: {e}")


def log(msg):
    sys.stderr.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
    sys.stderr.flush()


# ---------------------------------------------------------------- HTTP

ROUTES = {"create": do_create, "host": do_host, "action": do_action, "join": do_join, "poll": do_poll, "answer": do_answer}
CONFIG_JS = (b"// Served by quiz_server.py: the quiz API is on this same address.\n"
             b"window.QUIZ_API = \"\";\n")
STATIC_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg", ".ico": "image/x-icon", ".webp": "image/webp", ".md": "text/plain; charset=utf-8",
                ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "quiz_server/" + VERSION
    sys_version = ""
    timeout = 30

    def log_message(self, fmt, *args):
        if CONF["verbose"]:
            log("%s %s" % (self.address_string(), fmt % args))

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")

    def send_json(self, status, obj):
        data = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.get(head=False)

    def do_HEAD(self):
        self.get(head=True)

    def route_path(self):
        """The request path, with the reverse-proxy prefix (--prefix, default /quiz-api) removed if the proxy left it on."""
        path = urlsplit(self.path).path
        pre = CONF["prefix"]
        if pre and (path == pre or path.startswith(pre + "/")):
            path = path[len(pre):] or "/"
        return path

    def get(self, head):
        path = self.route_path()
        if path in ("/api/health", "/api/health/", "/health"):
            with LOCK:
                n = len(ROOMS)
            return self.send_json(200, {"ok": True, "service": "quiz", "version": VERSION, "rooms": n, "time": int(now())})
        if path.startswith("/api/"):
            return self.send_json(404, {"error": "not_found", "message": "unknown API path"})
        if not CONF["static"]:
            return self.send_json(404, {"error": "not_found",
                                        "message": "this is the quiz API; try /api/health (start with --static to serve the site)"})
        self.static(path, head)

    def static(self, path, head):
        root = CONF["static"]
        rel = unquote(path).lstrip("/")
        parts = [p for p in rel.split("/") if p]
        # no hidden files, no parent directories, never the server folder (the snapshot holds secrets)
        if any(p.startswith(".") or p == ".." for p in parts) or (parts and parts[0] == "server"):
            return self.send_json(404, {"error": "not_found", "message": "not found"})
        f = (root / "/".join(parts)).resolve() if parts else root
        try:
            f.relative_to(root)
        except ValueError:
            return self.send_json(404, {"error": "not_found", "message": "not found"})
        if f.is_dir():
            if path and not path.endswith("/"):
                self.send_response(301)
                self.send_header("Location", path + "/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            f = f / "index.html"
        if CONF["data"] and f == CONF["data"].resolve():
            return self.send_json(404, {"error": "not_found", "message": "not found"})
        if "/".join(parts) == "js/quiz-config.js":
            data = CONFIG_JS
        elif f.is_file():
            data = f.read_bytes()
        else:
            return self.send_json(404, {"error": "not_found", "message": "not found"})
        ctype = STATIC_TYPES.get(f.suffix.lower()) or mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def do_POST(self):
        path = self.route_path().rstrip("/")
        name = path[len("/api/"):] if path.startswith("/api/") else None
        fn = ROUTES.get(name)
        try:
            if not fn:
                raise Err(404, "not_found", "unknown API path")
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            limit = CREATE_BODY_MAX if name == "create" else BODY_MAX
            if length < 0 or length > limit:
                self.close_connection = True
                raise Err(413, "too_large", f"request body larger than {limit // 1024} KB")
            raw = self.rfile.read(length) if length else b""
            try:
                body = json.loads(raw.decode("utf-8")) if raw else {}
            except (UnicodeDecodeError, ValueError):
                raise Err(400, "bad_json", "the request body is not JSON")
            if not isinstance(body, dict):
                raise Err(400, "bad_json", "the request body must be a JSON object")
            out = fn(body)
            self.send_json(200, out)
        except Err as e:
            self.send_json(e.status, {"error": e.code, "message": e.message})
        except Exception as e:  # never kill the thread silently
            log(f"error on {self.path}: {e!r}")
            self.send_json(500, {"error": "server_error", "message": "internal error"})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256   # the default listen backlog (5) drops connections when 40 phones poll at once


def main(argv=None):
    ap = argparse.ArgumentParser(description="Quiz server for quiz.html (standard library only).")
    ap.add_argument("--host", default="127.0.0.1", help="address to listen on (default 127.0.0.1; 0.0.0.0 for the local network)")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--static", metavar="DIR", help="also serve the site's files from DIR (the repo folder)")
    ap.add_argument("--data", metavar="FILE", help="snapshot file (default: quiz-state.json beside this script)")
    ap.add_argument("--prefix", default="/quiz-api",
                    help="path prefix to ignore if a reverse proxy passes it on (default /quiz-api; '' for none)")
    ap.add_argument("--max-players", type=int, default=60)
    ap.add_argument("--max-rooms", type=int, default=200)
    ap.add_argument("--ttl-hours", type=float, default=12, help="a room is deleted after this many hours without activity")
    ap.add_argument("--verbose", action="store_true", help="log every request")
    a = ap.parse_args(argv)
    CONF.update(prefix=a.prefix.rstrip("/"), max_players=a.max_players, max_rooms=a.max_rooms, ttl=a.ttl_hours * 3600, verbose=a.verbose)
    CONF["data"] = Path(a.data).resolve() if a.data else Path(__file__).resolve().with_name("quiz-state.json")
    CONF["data"].parent.mkdir(parents=True, exist_ok=True)
    if a.static:
        CONF["static"] = Path(a.static).resolve()
        if not (CONF["static"] / "quiz.html").exists():
            log(f"warning: {CONF['static']} has no quiz.html")
    n = load_snapshot()
    srv = Server((a.host, a.port), Handler)
    t = threading.Thread(target=saver, daemon=True)
    t.start()

    def stop(*_):
        threading.Thread(target=srv.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    log(f"quiz server {VERSION} on http://{a.host}:{a.port}  (rooms restored: {n}, snapshot: {CONF['data']}"
        + (f", site: {CONF['static']}" if CONF["static"] else "") + ")")
    try:
        srv.serve_forever(poll_interval=0.5)
    finally:
        STOP.set()
        DIRTY.set()
        try:
            save_snapshot()
        except Exception as e:
            log(f"final snapshot failed: {e}")
        srv.server_close()
        log("stopped")


if __name__ == "__main__":
    main()

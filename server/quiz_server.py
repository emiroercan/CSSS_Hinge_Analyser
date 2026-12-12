#!/usr/bin/env python3
"""Quiz server for the Calculating Love site (quiz.html). Python 3 standard library only.

    python3 quiz_server.py --port 8787                       # the API only (put Caddy in front for HTTPS)
    python3 quiz_server.py --port 8787 --static ..           # the API + the site's files from one origin

Rooms live in memory. Every change is also written (at most ~3 times a second) to a JSON snapshot
(--data), which is read back at start, so a restart in the middle of a quiz keeps the room, the players and
their points. The snapshot holds host keys and player tokens: it is written with mode 0600 and never served.

API: every call is a "simple" CORS request (GET, or POST with a text/plain JSON body, no custom headers), so
browsers send no preflight. Secrets travel in the body, never in the URL.

    GET  /api/health                                  {ok, rooms, version, features}
    POST /api/create   {quiz}                         {room, key, state}           host creates a room
    POST /api/host     {room, key, v}                 host state, or {v, same}     host poll
    POST /api/action   {room, key, action, ...}       host state                   start|reveal|board|next|end|kick|close
    POST /api/join     {room, name}                   {room, id, token, name}      player joins
    POST /api/poll     {room, id, token, v}           player state, or {v, same}   player poll
    POST /api/answer   {room, id, token, q, answer}   {ok, answer}                 player answers (until reveal)
    POST /api/react    {emoji, cid}                   {ok, seq, wait}              live reaction from a phone (1.2)
    POST /api/reactions {after}                       {cursor, reactions:[{seq, emoji}]}   presenter screen poll (1.2)
    POST /api/lib-list  {}                            {quizzes:[{id, name, rev, updated, by, count}]}   shared quizzes (1.3)
    POST /api/lib-get   {id, rev?}                    {id, name, rev, updated, by, data}, or {rev, same}
    POST /api/lib-save  {id?, rev?, name, data, by?}  {id, name, rev, updated, by}; 409 "conflict" with the current copy
    POST /api/lib-delete {id}                         {ok}

Shared quizzes (1.3; 1.4 adds "by", the name typed in the editor, so the list shows who changed a quiz last) are the quiz editor's drafts, kept on the server so that several people edit the same quiz: every
change in an editor that is linked to a shared quiz is saved here within a second, and the other editors pick it up
within a few seconds. A save names the revision it was made from (rev); if someone else saved in between, the reply is
409 "conflict" with the current copy, and the editor merges (question by question) and saves again. There is no
password: anyone who can reach the API can list, change and delete shared quizzes (they hold quiz questions only). They
are kept in a second JSON file beside the snapshot (--library, default quiz-library.json), never expire, and are never
served as files.

Live reactions (1.2) are one global channel, separate from the rooms: only an emoji from REACT_EMOJI is accepted, one
per client id (cid, a random string the phone keeps) every REACT_COOLDOWN seconds, at most REACT_RATE per second in all.
They live in a small ring buffer in memory, are never written to the snapshot, and the presenter's screen only ever
receives the emoji and a sequence number (never the cid). No limit per IP address: a whole room shares one Wi-Fi.

Errors: HTTP 4xx with {"error": "<code>", "message": "<English text>"}.
The correct answers are only in the host's replies, and in a player's reply only after the host has revealed.
"""
import argparse
import collections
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

VERSION = "1.4"
# what this server can do beyond 1.0; quiz.html reads it from /api/health before it opens a room
FEATURES = ["bounds", "anonymous", "multi", "poll", "react", "library"]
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

LIB_MAX = 500                # shared quizzes at most
LIB_DATA_MAX = 256 * 1024    # one shared quiz's JSON at most (the same as a new room's quiz)
LIB_BODY_MAX = LIB_DATA_MAX + 8 * 1024
CONF = {"prefix": "/quiz-api", "max_rooms": 200, "max_players": 60, "ttl": 12 * 3600, "data": None, "library": None, "static": None,
        "verbose": False}
LOCK = threading.RLock()
ROOMS = {}
LIB = {}                     # id -> {id, name, rev, updated, data}; under LOCK
LIB_DIRTY = threading.Event()
DIRTY = threading.Event()
STOP = threading.Event()


class Err(Exception):
    def __init__(self, status, code, message, **extra):
        super().__init__(message)
        self.status, self.code, self.message, self.extra = status, code, message, extra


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
    """The symmetric tolerance: explicit, else 25 for a percent, else half the answer (1 when the answer is 0)."""
    if q.get("tolerance"):
        return q["tolerance"]
    if q["type"] == "percent":
        return PERCENT_TOLERANCE
    return abs(q["answer"]) / 2 if q["answer"] != 0 else 1


def band(q):
    """(lowest, highest) answer that still earns points: the bounds `low` / `high` when set, else answer -/+ tolerance."""
    lo, hi = q.get("low"), q.get("high")
    if lo is None or hi is None:
        t = tolerance(q)
        if lo is None:
            lo = q["answer"] - t
        if hi is None:
            hi = q["answer"] + t
    return lo, hi


def half_up(x):
    return math.floor(x + Fraction(1, 2))


def closeness_points(guess, correct, lo, hi):
    """1000 at the answer, falling linearly to 0 at `lo` (below) and at `hi` (above); 0 outside. Exact arithmetic,
    halves rounded up. With lo = correct - tol and hi = correct + tol this is round(1000 * max(0, 1 - |g - c| / tol))."""
    g, c = Fraction(guess), Fraction(correct)
    if g == c:
        return 1000
    edge = Fraction(lo) if g < c else Fraction(hi)
    r = (g - edge) / (c - edge)      # 1 at the answer, 0 at the bound, negative beyond it
    if r <= 0:
        return 0
    return half_up(1000 * r)


def scored(q):
    """False for a question without a correct answer (a poll, or an open text question): 0 points for everyone."""
    t = q["type"]
    if t == "choice":
        return bool(q.get("correct")) if q.get("multi") else q.get("correct") is not None
    if t == "text":
        return bool(q["accept"])
    return q.get("answer") is not None


def score(q, answer):
    """(points, correct) for one answer. (None, None) for an unscored question."""
    if not scored(q):
        return None, None
    t = q["type"]
    if t == "choice":
        if q.get("multi"):
            good = set(q["correct"])
            picks = set(answer)
            hits, wrong = len(picks & good), len(picks - good)
            return half_up(Fraction(1000 * max(0, hits - wrong), len(good))), picks == good
        ok = answer == q["correct"]
        return (1000 if ok else 0), ok
    if t == "text":
        ok = fold(answer) in {fold(a) for a in q["accept"]}
        return (1000 if ok else 0), ok
    lo, hi = band(q)
    return closeness_points(answer, q["answer"], lo, hi), answer == q["answer"]


def correct_display(q):
    if not scored(q):
        return None
    t = q["type"]
    if t == "choice":
        return list(q["correct"]) if q.get("multi") else q["correct"]
    if t == "text":
        return q["accept"][0]
    return q["answer"]


def features(q):
    """Features of a question that a 1.0 server did not have (the page checks /api/health for them)."""
    f = set()
    if q.get("anonymous"):
        f.add("anonymous")
    if q["type"] == "choice" and q.get("multi"):
        f.add("multi")
    if q["type"] != "text" and not scored(q):
        f.add("poll")
    if q.get("low") is not None or q.get("high") is not None:
        f.add("bounds")
    return f


# ---------------------------------------------------------------- quiz validation

def is_blank(x):
    return x is None or (isinstance(x, str) and not x.strip())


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
                 "note": clean_str(q.get("note", ""), NOTE_MAX, "the note", allow_empty=True),
                 "anonymous": q.get("anonymous") is True}
            if t == "choice":
                opts = q.get("options")
                if not isinstance(opts, list) or not 2 <= len(opts) <= 6:
                    raise Err(400, "bad_quiz", "needs 2 to 6 options")
                r["options"] = [clean_str(o, OPTION_MAX, f"option {j + 1}") for j, o in enumerate(opts)]
                c = q.get("correct")
                ok_idx = lambda x: not isinstance(x, bool) and isinstance(x, int) and 0 <= x < len(opts)
                if q.get("multi") is True:
                    r["multi"] = True
                    if c is None:
                        c = []
                    if ok_idx(c):
                        c = [c]
                    if not isinstance(c, list) or not all(ok_idx(x) for x in c) or len(set(c)) != len(c):
                        raise Err(400, "bad_quiz", "the correct options must be a list of option numbers (0 = the first)")
                    r["correct"] = sorted(c)          # [] = a poll
                else:
                    r["multi"] = False
                    if c is not None and not ok_idx(c):
                        raise Err(400, "bad_quiz", "mark which option is correct (or none, for a poll)")
                    r["correct"] = c                  # None = a poll
            elif t == "text":
                acc = q.get("accept", [])
                if acc is None:
                    acc = []
                if isinstance(acc, str):
                    acc = acc.split("\n")
                if not isinstance(acc, list) or len(acc) > ACCEPT_MAX:
                    raise Err(400, "bad_quiz", f"accepted answers: a list of at most {ACCEPT_MAX}")
                acc = [clean_str(a, TEXT_ANSWER_MAX, "an accepted answer", allow_empty=True) for a in acc]
                r["accept"] = [a for a in acc if a]
            else:
                if t == "number":
                    r["unit"] = clean_str(q.get("unit", ""), UNIT_MAX, "the unit", allow_empty=True)
                if is_blank(q.get("answer")):
                    r["answer"] = None                # a poll: bounds and tolerance do not apply
                else:
                    def num(key, what):
                        try:
                            return parse_number(q.get(key), what)
                        except Err:
                            raise Err(400, "bad_quiz", f"{what} must be a number")
                    a = num("answer", "the correct answer")
                    if t == "percent" and not 0 <= a <= 100:
                        raise Err(400, "bad_quiz", "the correct answer must be between 0 and 100")
                    r["answer"] = a
                    if not is_blank(q.get("tolerance")) and q.get("tolerance") != 0:
                        tol = num("tolerance", "the tolerance")
                        if tol <= 0:
                            raise Err(400, "bad_quiz", "the tolerance must be more than 0")
                        r["tolerance"] = tol
                    for key, what in (("low", "the lowest answer that scores"), ("high", "the highest answer that scores")):
                        if not is_blank(q.get(key)):
                            v = num(key, what)
                            if t == "percent" and not 0 <= v <= 100:
                                raise Err(400, "bad_quiz", f"{what} must be between 0 and 100")
                            if key == "low" and not v < a:
                                raise Err(400, "bad_quiz", f"{what} must be below the correct answer")
                            if key == "high" and not v > a:
                                raise Err(400, "bad_quiz", f"{what} must be above the correct answer")
                            r[key] = v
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
    """Aggregates only (no names): counts per option, grouped texts, or the sorted guesses with average and median."""
    q = r["quiz"]["questions"][qi]
    ans = r["answers"].get(str(qi), {})
    vals = [ans[pid] for pid in r["players"] if pid in ans]
    s = {"answered": len(vals)}
    if q["type"] == "choice":
        counts = [0] * len(q["options"])
        for a in vals:
            for x in (a if isinstance(a, list) else [a]):
                counts[x] += 1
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
    """What a player may see while a question is open: never the answer, the accepted texts, the tolerance or bounds."""
    p = {"i": qi, "count": count, "type": q["type"], "text": q["text"],
         "anonymous": bool(q.get("anonymous")), "poll": not scored(q)}
    if q["type"] == "choice":
        p["options"] = list(q["options"])
        p["multi"] = bool(q.get("multi"))
    if q["type"] == "number":
        p["unit"] = q.get("unit", "")
    if q["type"] == "text":
        p["open"] = not q["accept"]
    return p


def host_state(r):
    qs = r["quiz"]["questions"]
    qi, ph = r["qi"], r["phase"]
    q = qs[qi]
    anon = bool(q.get("anonymous")) and ph in ("reveal", "board")
    rank = ranking(r)
    # an anonymous question: no per-player points for it either (they would tell who answered what)
    last = r["points"].get(str(qi), {}) if ph in ("reveal", "board") and not anon else {}
    cur = r["answers"].get(str(qi), {}) if ph in ("question", "reveal", "board") else {}
    players = [{"id": pid, "name": r["players"][pid]["name"], "total": tot, "rank": rk,
                "answered": pid in cur, "gained": last.get(pid)} for pid, tot, rk in rank]
    st = {"v": r["v"], "room": r["code"], "phase": ph, "qi": qi, "count": len(qs), "quiz": r["quiz"],
          "players": players, "maxPlayers": CONF["max_players"], "answered": sum(1 for pid in cur if pid in r["players"]),
          "scored": scored(q)}
    if ph in ("reveal", "board"):
        st["stats"] = answer_stats(r, qi)
        if q["type"] in ("number", "percent") and scored(q):
            st["tolerance"] = tolerance(q)
            st["band"] = list(band(q))
            if not anon:
                ans = r["answers"].get(str(qi), {})
                st["closest"] = sorted(({"name": r["players"][pid]["name"], "guess": ans[pid], "gained": last.get(pid, 0)}
                                        for pid in ans if pid in r["players"]),
                                       key=lambda x: (-x["gained"], abs(x["guess"] - q["answer"]), fold(x["name"])))[:5]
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
            sc = scored(q)
            pts = r["points"].get(str(qi), {}).get(pid)
            res = {"answered": a is not None, "points": (pts if a is not None else 0) if sc else None,
                   "correct": None, "answer": correct_display(q)}
            if a is not None and sc:
                res["correct"] = score(q, a)[1]
            s = answer_stats(r, qi)    # aggregates only: never another player's answer
            res["count"] = s["answered"]
            if q["type"] in ("number", "percent"):
                if a is not None and sc:
                    res["diff"] = abs(a - q["answer"])
                res["avg"] = s.get("avg")
                res["median"] = s.get("median")
            if q["type"] == "choice":
                res["counts"] = s["counts"]
            if not sc:
                res["poll"] = True
                if q["type"] == "text":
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
        if t == "choice" and q.get("multi"):
            ok_idx = lambda x: not isinstance(x, bool) and isinstance(x, int) and 0 <= x < len(q["options"])
            if not isinstance(a, list) or not all(ok_idx(x) for x in a):
                raise Err(400, "bad_answer", "pick options from the list")
            a = sorted(set(a))                   # [] (nothing ticked) is allowed and scores 0
        elif t == "choice":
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


# ---------------------------------------------------------------- live reactions (1.2)
# The same seven emojis, in the same order, as REACT_EMOJI in js/live-react.js. Nothing else is ever accepted or sent out.
REACT_EMOJI = ("\U0001F339", "\U0001F483", "\U0001FAEA", "\U0001F98D", "\U0001F602", "\u2764\uFE0F", "\U0001F480")
REACT_COOLDOWN = 10      # seconds between two reactions from one cid
REACT_RATE = 20          # accepted reactions per second, all phones together; the rest get "busy"
REACT_WINDOW = 15        # seconds a reaction stays readable by the presenter's screen
REACT_KEEP = 300         # ring buffer size
REACT_READ_MAX = 60      # reactions per read at most (the newest)
REACT_CID_MAX = 5000     # hard bound of the cooldown table (normally <= REACT_RATE * REACT_COOLDOWN entries)
RLOCK = threading.Lock()  # not the rooms' LOCK: reactions never slow the quiz down
REACT = {"seq": int(time.time() * 1000),   # starts at the boot time in ms, so a cursor from before a restart is never ahead
         "buf": collections.deque(maxlen=REACT_KEEP), "recent": collections.deque(), "cids": {}, "pruned": 0.0}


def valid_cid(c):
    return isinstance(c, str) and 8 <= len(c) <= 64 and all(ch.isascii() and (ch.isalnum() or ch in "-_") for ch in c)


def do_react(body):
    emoji, cid = body.get("emoji"), body.get("cid")
    if not isinstance(emoji, str) or emoji not in REACT_EMOJI:
        raise Err(400, "bad_emoji", "this emoji is not one of the choices")
    if not valid_cid(cid):
        raise Err(400, "bad_input", "cid must be 8 to 64 letters, digits, '-' or '_'")
    t = time.monotonic()
    with RLOCK:
        cids = REACT["cids"]
        if t - REACT["pruned"] >= 1 or len(cids) >= REACT_CID_MAX:
            for k in [k for k, v in cids.items() if t - v >= REACT_COOLDOWN]:
                del cids[k]
            while len(cids) >= REACT_CID_MAX:          # cannot happen with REACT_RATE * REACT_COOLDOWN < REACT_CID_MAX
                del cids[next(iter(cids))]
            REACT["pruned"] = t
        last = cids.get(cid)
        if last is not None and t - last < REACT_COOLDOWN:
            wait = max(1, math.ceil(REACT_COOLDOWN - (t - last)))
            raise Err(429, "cooldown", f"one reaction every {REACT_COOLDOWN} seconds; wait {wait} s", wait=wait)
        recent = REACT["recent"]
        while recent and t - recent[0] >= 1:
            recent.popleft()
        if len(recent) >= REACT_RATE:
            raise Err(429, "busy", "too many reactions right now; try again in a moment", wait=1)
        recent.append(t)
        cids[cid] = t
        REACT["seq"] += 1
        REACT["buf"].append((REACT["seq"], t, emoji))
        return {"ok": True, "seq": REACT["seq"], "wait": REACT_COOLDOWN}


def do_reactions(body):
    """Reactions after the cursor `after` that are younger than REACT_WINDOW s. Without a cursor (or with one from the
    future, e.g. made up) only the current cursor comes back, so a screen that connects late replays no backlog."""
    after = body.get("after")
    t = time.monotonic()
    with RLOCK:
        seq = REACT["seq"]
        if isinstance(after, bool) or not isinstance(after, int) or after > seq or after < 0:
            return {"cursor": seq, "reactions": []}
        out = [{"seq": s, "emoji": e} for s, ts, e in REACT["buf"] if s > after and t - ts < REACT_WINDOW]
        return {"cursor": seq, "reactions": out[-REACT_READ_MAX:]}


# ---------------------------------------------------------------- shared quizzes (1.3)
LIB_ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"


def lib_id(x):
    x = str(x or "").strip()
    if not (4 <= len(x) <= 24) or not all(c.isascii() and (c.isalnum() or c in "-_") for c in x):
        raise Err(400, "bad_input", "id must be 4 to 24 letters, digits, '-' or '_'")
    return x


def lib_get_entry(x):
    e = LIB.get(lib_id(x))
    if not e:
        raise Err(404, "lib_not_found", "no shared quiz with this id (it may have been deleted)")
    return e


def lib_clean_data(data):
    """An editor draft: {title, questions:[…]}. Only its shape and size are checked here (a draft may be unfinished);
    the full checks run when a room is opened with it."""
    if not isinstance(data, dict) or not isinstance(data.get("questions"), list) or not isinstance(data.get("title", ""), str):
        raise Err(400, "bad_input", "data must be a quiz draft: {title, questions: [...]}")
    if len(data["questions"]) > QUESTIONS_MAX or not all(isinstance(q, dict) for q in data["questions"]):
        raise Err(400, "bad_input", f"at most {QUESTIONS_MAX} questions, each an object")
    if len(data.get("title", "")) > TITLE_MAX:
        raise Err(400, "bad_input", f"the title is longer than {TITLE_MAX} characters")
    if len(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) > LIB_DATA_MAX:
        raise Err(413, "too_large", f"the quiz is larger than {LIB_DATA_MAX // 1024} KB")
    return data


def lib_public(e, data=True):
    out = {"id": e["id"], "name": e["name"], "rev": e["rev"], "updated": e["updated"], "by": e.get("by", "")}
    if data:
        out["data"] = e["data"]
    else:
        out["count"] = len(e["data"].get("questions", []))
    return out


def do_lib_list(body):
    with LOCK:
        items = sorted(LIB.values(), key=lambda e: e["updated"], reverse=True)
        return {"quizzes": [lib_public(e, data=False) for e in items]}


def do_lib_get(body):
    with LOCK:
        e = lib_get_entry(body.get("id"))
        if body.get("rev") == e["rev"]:
            return {"rev": e["rev"], "same": True}
        return lib_public(e)


def do_lib_save(body):
    name = clean_str(body.get("name"), TITLE_MAX, "name")
    data = lib_clean_data(body.get("data"))
    by = clean_str(body.get("by"), NAME_MAX, "by", allow_empty=True)   # who saved (the editor's name, as typed there)
    with LOCK:
        if body.get("id") is None:
            if len(LIB) >= LIB_MAX:
                raise Err(503, "library_full", f"the server already keeps {LIB_MAX} shared quizzes; delete some first")
            for _ in range(1000):
                x = "".join(secrets.choice(LIB_ID_ALPHABET) for _ in range(8))
                if x not in LIB:
                    break
            e = LIB[x] = {"id": x, "name": name, "rev": 1, "updated": now(), "by": by, "created": now(), "created_by": by, "data": data}
        else:
            e = lib_get_entry(body.get("id"))
            if body.get("rev") != e["rev"]:
                raise Err(409, "conflict", "someone else saved this quiz in the meantime", current=lib_public(e))
            e.update(name=name, rev=e["rev"] + 1, updated=now(), by=by, data=data)
        LIB_DIRTY.set()
        DIRTY.set()
        return lib_public(e, data=False)


def do_lib_delete(body):
    with LOCK:
        e = lib_get_entry(body.get("id"))
        del LIB[e["id"]]
        LIB_DIRTY.set()
        DIRTY.set()
        return {"ok": True}


# ---------------------------------------------------------------- snapshot

def write_json(path, data, mode):
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def save_library():
    path = CONF["library"]
    if not path or not LIB_DIRTY.is_set():
        return
    with LOCK:
        LIB_DIRTY.clear()
        data = json.dumps({"version": 1, "saved": now(), "quizzes": LIB}, ensure_ascii=False, separators=(",", ":"))
    try:
        write_json(path, data, 0o600)
    except Exception:
        LIB_DIRTY.set()
        raise


def load_library():
    path = CONF["library"]
    if not path or not path.exists():
        return 0
    try:
        items = json.loads(path.read_text(encoding="utf-8")).get("quizzes", {})
    except Exception as e:  # a broken file must not stop the server; it is kept aside and not overwritten
        bad = path.with_name(path.name + ".broken-" + time.strftime("%Y%m%d-%H%M%S"))
        log(f"could not read the shared quizzes {path}: {e}; moved it to {bad} and starting empty")
        os.replace(path, bad)
        return 0
    for x, e in items.items():
        if isinstance(e, dict) and isinstance(e.get("data"), dict) and isinstance(e.get("rev"), int):
            LIB[x] = e
    return len(LIB)

def save_snapshot():
    path = CONF["data"]
    if not path:
        return
    with LOCK:
        data = json.dumps({"version": 1, "saved": now(), "rooms": ROOMS}, ensure_ascii=False, separators=(",", ":"))
    write_json(path, data, 0o600)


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
            try:
                save_library()
            except Exception as e:
                log(f"shared quizzes write failed: {e}")


def log(msg):
    sys.stderr.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
    sys.stderr.flush()


# ---------------------------------------------------------------- HTTP

ROUTES = {"create": do_create, "host": do_host, "action": do_action, "join": do_join, "poll": do_poll, "answer": do_answer,
          "react": do_react, "reactions": do_reactions,
          "lib-list": do_lib_list, "lib-get": do_lib_get, "lib-save": do_lib_save, "lib-delete": do_lib_delete}
CONFIG_JS = (b"// Served by quiz_server.py: the quiz API is on this same address.\n"
             b"window.QUIZ_API = \"\";\n")
STATIC_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
                ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg", ".ico": "image/x-icon", ".webp": "image/webp", ".md": "text/plain; charset=utf-8",
                ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2"}


def config_js(f):
    """The site's js/quiz-config.js with its QUIZ_API line set to "" (= this address); its other lines (such as
    LIVE_REACTIONS) are kept. Without the file: CONFIG_JS."""
    try:
        text = f.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return CONFIG_JS
    lines = ['window.QUIZ_API = "";' if line.startswith("window.QUIZ_API") else line for line in text.split("\n")]
    return CONFIG_JS.split(b"\n")[0] + b"\n" + "\n".join(lines).encode("utf-8")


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
            return self.send_json(200, {"ok": True, "service": "quiz", "version": VERSION, "features": FEATURES,
                                        "rooms": n, "time": int(now())})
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
            data = config_js(f)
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
            limit = CREATE_BODY_MAX if name == "create" else LIB_BODY_MAX if name == "lib-save" else BODY_MAX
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
            self.send_json(e.status, {"error": e.code, "message": e.message, **e.extra})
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
    ap.add_argument("--library", metavar="FILE", help="shared quizzes file (default: quiz-library.json beside the snapshot)")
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
    CONF["library"] = Path(a.library).resolve() if a.library else CONF["data"].with_name("quiz-library.json")
    if a.static:
        CONF["static"] = Path(a.static).resolve()
        if not (CONF["static"] / "quiz.html").exists():
            log(f"warning: {CONF['static']} has no quiz.html")
    n = load_snapshot()
    nl = load_library()
    srv = Server((a.host, a.port), Handler)
    t = threading.Thread(target=saver, daemon=True)
    t.start()

    def stop(*_):
        threading.Thread(target=srv.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    log(f"quiz server {VERSION} on http://{a.host}:{a.port}  (rooms restored: {n}, shared quizzes: {nl}, snapshot: {CONF['data']}"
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
        try:
            save_library()
        except Exception as e:
            log(f"final shared quizzes write failed: {e}")
        srv.server_close()
        log("stopped")


if __name__ == "__main__":
    main()

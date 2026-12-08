#!/usr/bin/env python3
"""Export Emir's hand labels of like/rose comments to labels/emir-hand-labels.json.

Usage: python3 -I tools/export_labels.py [hinge-export-dir]
Source: <dir>/tools/like_classes.py + <dir>/raw/match_likes, match_roses (read only).
The output contains Emir's own text prefixes (text40) and is gitignored.
"""
import csv, json, sys, importlib.util
from pathlib import Path
import datetime as dt

csv.field_size_limit(10**9)
SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "~/Documents/hinge-export").expanduser()
OUT = Path(__file__).resolve().parent.parent / "labels" / "emir-hand-labels.json"

spec = importlib.util.spec_from_file_location("like_classes", SRC / "tools" / "like_classes.py")
lc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lc)
LAB = lc.parse()


def rows(name):
    with open(SRC / "raw" / name / f"{name}.csv", newline="", encoding="utf-8") as f:
        return [r for r in csv.DictReader(f) if any(v for v in r.values())]


# same order as build.py: likes then roses with non-empty comment, stable-sorted by timestamp string
comments = sorted([r for r in rows("match_likes") if r["comment"].strip()] +
                  [r for r in rows("match_roses") if r["comment"].strip()],
                  key=lambda r: r["timestamp"])
assert len(comments) == len(LAB), (len(comments), len(LAB))

STYLE = {"J": "joke / tease", "Q": "question", "D": "date invite", "C": "compliment", "F": "fun fact",
         "S": "about me / relating", "O": "opinion / challenge / recommendation",
         "A": "straight answer to their prompt", "R": "short reaction"}
TARGET = {"P": "photo", "T": "prompt text", "U": "unclear"}
TOPIC = {"fd": "food & drink", "mu": "music", "ci": "Istanbul, cities & transit", "tr": "travel & abroad",
         "la": "languages", "sc": "school & work", "pc": "film, TV, books, games, internet",
         "lo": "looks & style", "da": "dating & relationships", "hi": "history",
         "po": "politics & society", "li": "everyday life & absurd"}
# the header comment lists "politics & society" without a code; check the codes actually used
used = {v["k"] for v in LAB.values()}
for k in used:
    if k not in TOPIC:
        TOPIC[k] = "politics & society"
TAG_EN = {
    "Kendiyle dalga / 'otistik' espri": "self-deprecating / 'autistic' humour",
    "Nerd bilgisi": "nerd trivia",
    "İstanbul / yerel gönderme": "Istanbul / local reference",
    "Türk pop kültürü & internet": "Turkish pop culture & internet",
    "Siyaset / kimlik göndermesi": "politics / identity reference",
    "Flörtöz": "flirty",
    "Absürt / sürreal": "absurd / surreal",
    "İroni / bilinçli cringe": "irony / deliberate cringe",
    "Frankofil": "francophile",
}
CONF = {"kesin": "sure", "olası": "likely", "muhtemel": "likely"}
LANG_EN = {"Turkish in Greek letters": "Greek-script Turkish",
           "Emoji, sound or song title": "Emoji / sound / song title",
           "TR + EN mixed": "Mixed"}

link_by_idx = {i: (n, CONF[c]) for n, (i, c, _why) in lc.CHAT_LINKS.items()}
rep_by_idx = {}
for name, idxs in lc.REPEATS.items():
    for i in idxs:
        rep_by_idx.setdefault(i, name)

items = []
for i, r in enumerate(comments):
    d = dt.datetime.fromisoformat(r["timestamp"].replace("Z", "+00:00"))
    ms = (d - dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)) // dt.timedelta(milliseconds=1)
    lab = LAB[i]
    lang = lc.LANG.get(i, "Turkish")
    n, conf = link_by_idx.get(i, (None, None))
    items.append({
        "ms": ms, "text40": r["comment"].strip()[:40], "style": lab["s"], "target": lab["g"], "topic": lab["k"],
        "lang": LANG_EN.get(lang, lang),
        "tags": [TAG_EN[t] for t, idx in lc.TAGS.items() if i in idx],
        "repeat": rep_by_idx.get(i), "chat": n, "chatConf": conf,
    })

out = {"source": "hand", "author": "Emir",
       "taxonomy": {"style": STYLE, "target": TARGET, "topic": {k: TOPIC[k] for k in sorted(used)}},
       "items": items,
       "chatLang": {str(n): l for n, l in lc.CONV_LANG.items()},
       "chatsStartedAfterCommentlessLike": list(lc.NO_COMMENT_LIKEBACK)}
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"{len(items)} items -> {OUT}")

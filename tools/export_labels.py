#!/usr/bin/env python3
"""Export Emir's hand labels of like/rose comments to labels/emir-hand-labels.json.

Usage: python3 -I tools/export_labels.py [hinge-export-dir]
Source: <dir>/tools/like_classes.py + <dir>/raw/match_likes, match_roses (read only).
The output contains Emir's own text prefixes (text40) and is gitignored.

Besides the English fields used by js/analysis/nlp.js (style, target, topic, lang, tags, repeat, chat, chatConf), every
item carries `ui` = the first version's Turkish values {lang, tags, conf ("kesin"/"olası"), why}, and the top level
carries `repeats` [{name, ms:[...]}] and `periods` [[label, endDateExclusive], ...], so that js/hinge-build.js can
rebuild the first version's data.js exactly. If labels/emir-hand-labels.i18n.json exists it is copied in as `i18n`
(English names for the hand-made tags and periods, used by the app's language toggle).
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
link_ui = {i: (c, why) for n, (i, c, why) in lc.CHAT_LINKS.items()}   # original Turkish confidence + reason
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
        # exactly what the first version (build.py -> data.js) shows: Turkish UI values
        "ui": {"lang": lang, "tags": [t for t, idx in lc.TAGS.items() if i in idx],
               "conf": link_ui[i][0] if i in link_ui else None, "why": link_ui[i][1] if i in link_ui else None},
    })

# periods of the "Tarzın zamanla" card: read from the constant in the first version's index.html
import json as _json, re as _re
_old_ui = (Path.home() / "Documents/hinge-export/app/index.html").read_text(encoding="utf-8")
PERIODS = _json.loads(_re.search(r"const PERIODS = (\[\[.*?\]\]);", _old_ui).group(1))

out = {"source": "hand", "author": "Emir", "version": 2,
       "taxonomy": {"style": STYLE, "target": TARGET, "topic": {k: TOPIC[k] for k in sorted(used)}},
       "items": items,
       "chatLang": {str(n): l for n, l in lc.CONV_LANG.items()},
       "chatsStartedAfterCommentlessLike": list(lc.NO_COMMENT_LIKEBACK),
       # hand-picked groups of reused lines, in like_classes.py order; members as like/rose timestamps (UTC epoch ms)
       "repeats": [{"name": name, "ms": [items[i]["ms"] for i in idxs]} for name, idxs in lc.REPEATS.items()],
       "periods": PERIODS}
# optional translations of the hand-made tag and period names, kept next to the output (also gitignored):
# labels/emir-hand-labels.i18n.json = {"en": {"<label as written above>": "<English>"}, "tr": {...}}; the app reads `i18n`.
I18N = OUT.with_suffix(".i18n.json")
if I18N.exists():
    out["i18n"] = json.loads(I18N.read_text(encoding="utf-8"))
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
print(f"{len(items)} items -> {OUT}")

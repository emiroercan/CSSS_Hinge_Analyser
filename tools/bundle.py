#!/usr/bin/env python3
"""Inline every <link rel="stylesheet" href> and <script src> of index.html into one self-contained HTML file.

Usage: python3 -I tools/bundle.py   ->  dist/Hinge_Analyser.html
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
html = (ROOT / "index.html").read_text(encoding="utf-8")


def css(m):
    return "<style>\n" + (ROOT / m.group(1)).read_text(encoding="utf-8") + "\n</style>"


def js(m):
    p = ROOT / m.group(1)
    if not p.exists():
        return ""
    # a literal "</script" inside the code would end the inline tag early
    code = p.read_text(encoding="utf-8").replace("</script", "<\\/script")
    return f"<script>/* {m.group(1)} */\n{code}\n</script>"


# blocks that only make sense on the website (e.g. present mode, which needs game.html beside it)
html = re.sub(r'<!-- nobundle\b.*?<!-- /nobundle -->\n?', '', html, flags=re.S)
# the website may call the event server (live reactions, js/live-react.js, loaded by site-nav.js); the offline file
# has neither, so it keeps the strict policy: connections to its own file only
html, n = re.subn(r"(connect-src 'self' blob: data:)[^\";]*", r"\1", html, count=1)
assert n == 1, "index.html: Content-Security-Policy connect-src not found"
html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', css, html)
html = re.sub(r'<script src="([^"]+)"></script>', js, html)
out = ROOT / "dist" / "Hinge_Analyser.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html, encoding="utf-8")
print(f"wrote {out} ({out.stat().st_size // 1024} KB)")

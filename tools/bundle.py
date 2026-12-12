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
# the website hosts its fonts itself (css/site.css, in a nobundle block); the offline file asks Google Fonts as before
GOOGLE = ('<link rel="preconnect" href="https://fonts.googleapis.com">\n<link href="https://fonts.googleapis.com/css2?family=Source+Serif+4:'
          'opsz,wght@8..60,400;8..60,600&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">\n')
html, n = re.subn(r'(<link rel="icon"[^\n]*\n)', lambda m: m.group(1) + GOOGLE, html, count=1)
assert n == 1, "index.html: icon link not found"
html, n = re.subn(r"style-src 'self' 'unsafe-inline'; font-src 'self' data:;",
                  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com data:;", html, count=1)
assert n == 1, "index.html: Content-Security-Policy style-src / font-src not found"
html = html.replace('<html lang="en" data-site-host data-i18n>', '<html lang="en">', 1)
html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', css, html)
html = re.sub(r'<script src="([^"]+)"></script>', js, html)
out = ROOT / "dist" / "Hinge_Analyser.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html, encoding="utf-8")
print(f"wrote {out} ({out.stat().st_size // 1024} KB)")

# CSSS Hinge Analyser

Analyse your own Hinge data export in the browser. Made for **"Calculating Love"**, BOUN Computational Social Science Society, 10 Dec 2026.

**Open:** https://emiroercan.github.io/CSSS_Hinge_Analyser/ — or download [`dist/CSSS_Hinge_Analyser.html`](dist/CSSS_Hinge_Analyser.html), a single offline file.

- Nothing is uploaded: the zip is read and analysed inside your browser tab.
- Get your data: Hinge app → Settings → Download My Data (arrives by email, not instant).
- Privacy toggles start on **Anonymous** (aggregates only); presenter mode with `P`.
- Swiping behaviour, decision times, funnels, language/NLP of your comments and messages, profile history, and what Hinge keeps about you, compared with Zhang & Yasseri (2016) and Bruch & Newman (2018).

Develop: plain scripts, no build step. `python3 -I tools/bundle.py` rebuilds the single-file version; see `docs/CONTRACT.md`.

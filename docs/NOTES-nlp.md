# NLP notes (js/analysis/nlp.js, js/views/language.js, js/views/texting.js)

All methods are rules, lexicons and counting, run in the browser. Each card's note says how its number was measured.

## Validation against Emir's 411 hand labels (2026-12-08)
| | agreement | Cohen's κ | majority baseline |
|---|---|---|---|
| style (9 classes) | 55% | 0.46 | 34% (always "joke") |
| topic (11 classes) | 67% | 0.61 | 28% |
| language | 90% | 0.77 | – |
| photo vs prompt | 85% | 0.55 | 75% |
| copy-paste clusters | precision 100%, recall 33% of hand "repeat" pairs (the hand groups also hold re-worded ideas) | | |

Rules were written as general patterns (Turkish and English, both proper and ASCII spelling), not one rule per sentence.
Two rules that hurt agreement were removed: an "-dır ending means opinion" rule and a weak-praise rule.
Long or unaddressed questions count as joke / tease (rule J1).

## Known weaknesses
- Style is ambiguous by nature. The worst confusions are joke vs about-me and joke vs question; "answer to prompt" vs "joke" can't be told apart without the prompt, and the export doesn't include it.
- Topic lexicons favour Istanbul and Turkish-student life. Other cities fall into "everyday life".
- Short comments (names, dishes, titles) get the language "Unclear".
- Bursts (≤ 2 min) overstate double-texting, because the other person's replies are not in the export.
- Linking comments to chats: the ≤ 10-min rule finds like-backs, so the comment did not cause the match. Hand links come from the labels file.
- Code-switching counts quoted English song and show titles as switches.

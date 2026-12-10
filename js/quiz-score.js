/* Quiz scoring in the browser, for the demo mode of quiz.html (#demo=…: one person plays alone, no server).
 * A line-by-line port of server/quiz_server.py: clean_str, fold, parse_number, validate_quiz, the answer checks of
 * do_answer, tolerance, band, closeness_points (exact rational arithmetic with BigInt, halves rounded up), scored,
 * score and correct_display. Same inputs give the same points as the live quiz. Keep the two in step: a change to the
 * scoring in quiz_server.py needs the same change here (check-quiz2/parity_test.py compares them).
 * Python's string rules are copied exactly where they differ from JavaScript's: str.split() whitespace, str.casefold()
 * (table FOLD below), len() in code points, float() syntax (underscores between digits, any Unicode decimal digit).
 * The two tables come from Python 3.13's unicodedata (Unicode 15.1):
 *   ZEROS: code points with decimal value 0 (each starts a run of ten digits)
 *   FOLD:  characters whose casefold() differs from lower(), besides the Cherokee ranges handled in code
 * Exposes window.HA.quizScore. No DOM, no network.
 */
(function () {
"use strict";
const HA = (typeof window !== "undefined") ? (window.HA = window.HA || {}) : {};

const LIM = {TEXT_ANSWER_MAX: 80, QUESTION_TEXT_MAX: 400, OPTION_MAX: 120, NOTE_MAX: 400, TITLE_MAX: 120, UNIT_MAX: 20,
  QUESTIONS_MAX: 100, ACCEPT_MAX: 20, CREATE_BODY_MAX: 256 * 1024, NUMBER_MAX: 1e12, PERCENT_TOLERANCE: 25};
const TYPES = ["choice", "text", "number", "percent"];

class QuizError extends Error {
  constructor(code, message){ super(message); this.code = code; }
}

/* ---------- Python string helpers ---------- */
// str.isspace() characters (str.split() and str.strip() without arguments)
const WS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const WS_RUN = new RegExp("[" + WS + "]+", "g"), WS_ENDS = new RegExp("^[" + WS + "]+|[" + WS + "]+$", "g");
const joinWords = s => s.split(WS_RUN).filter(Boolean).join(" ");      // " ".join(s.split())
const pyStrip = s => s.replace(WS_ENDS, "");                           // s.strip()
const cpLen = s => { let n = 0; for (const _ of s) n++; return n; };    // len(s): code points
function stripChars(s, chars){                                         // s.strip(chars), chars all in the BMP
  let a = 0, b = s.length;
  while (a < b && chars.indexOf(s[a]) >= 0) a++;
  while (b > a && chars.indexOf(s[b - 1]) >= 0) b--;
  return s.slice(a, b);
}
const CONTROL = /[^\P{C}\n\t]/gu;   // Unicode category C* (Cc, Cf, Cs, Co, Cn) except newline and tab

const FOLD = new Map("µμ|ßss|ŉʼn|ſs|ǰǰ|ͅι|ΐΐ|ΰΰ|ςσ|ϐβ|ϑθ|ϕφ|ϖπ|ϰκ|ϱρ|ϵε|ևեւ|ᲀв|ᲁд|ᲂо|ᲃс|ᲄт|ᲅт|ᲆъ|ᲇѣ|ᲈꙋ|ẖẖ|ẗẗ|ẘẘ|ẙẙ|ẚaʾ|ẛṡ|ẞss|ὐὐ|ὒὒ|ὔὔ|ὖὖ|ᾀἀι|ᾁἁι|ᾂἂι|ᾃἃι|ᾄἄι|ᾅἅι|ᾆἆι|ᾇἇι|ᾈἀι|ᾉἁι|ᾊἂι|ᾋἃι|ᾌἄι|ᾍἅι|ᾎἆι|ᾏἇι|ᾐἠι|ᾑἡι|ᾒἢι|ᾓἣι|ᾔἤι|ᾕἥι|ᾖἦι|ᾗἧι|ᾘἠι|ᾙἡι|ᾚἢι|ᾛἣι|ᾜἤι|ᾝἥι|ᾞἦι|ᾟἧι|ᾠὠι|ᾡὡι|ᾢὢι|ᾣὣι|ᾤὤι|ᾥὥι|ᾦὦι|ᾧὧι|ᾨὠι|ᾩὡι|ᾪὢι|ᾫὣι|ᾬὤι|ᾭὥι|ᾮὦι|ᾯὧι|ᾲὰι|ᾳαι|ᾴάι|ᾶᾶ|ᾷᾶι|ᾼαι|ιι|ῂὴι|ῃηι|ῄήι|ῆῆ|ῇῆι|ῌηι|ῒῒ|ΐΐ|ῖῖ|ῗῗ|ῢῢ|ΰΰ|ῤῤ|ῦῦ|ῧῧ|ῲὼι|ῳωι|ῴώι|ῶῶ|ῷῶι|ῼωι|ﬀff|ﬁfi|ﬂfl|ﬃffi|ﬄffl|ﬅst|ﬆst|ﬓմն|ﬔմե|ﬕմի|ﬖվն|ﬗմխ"
  .split("|").map(x => [x[0], x.slice(1)]));
function casefold(s){   // str.casefold(): full case folding, never contextual (unlike toLowerCase on a whole string)
  let out = "";
  for (const ch of s){
    const cp = ch.codePointAt(0);
    if (cp >= 0x13a0 && cp <= 0x13f5) out += ch;                                         // Cherokee capitals stay
    else if (cp >= 0xab70 && cp <= 0xabbf) out += String.fromCodePoint(cp - 0xab70 + 0x13a0);   // small -> capital
    else if (cp >= 0x13f8 && cp <= 0x13fd) out += String.fromCodePoint(cp - 8);
    else { const f = FOLD.get(ch); out += f != null ? f : ch.toLowerCase(); }
  }
  return out;
}

/* ---------- text ---------- */
function cleanStr(s, limit, what, allowEmpty){   // clean_str
  if (s == null) s = "";
  if (typeof s !== "string") throw new QuizError("bad_input", `${what} must be text`);
  s = s.normalize("NFC").replace(CONTROL, "");
  s = joinWords(s);
  if (!s && !allowEmpty) throw new QuizError("bad_input", `${what} is empty`);
  if (cpLen(s) > limit) throw new QuizError("bad_input", `${what} is longer than ${limit} characters`);
  return s;
}
const END_PUNCT = " .,;:!?\"'“”‘’«»()[]";
function fold(s){   // text answer comparison key: I, İ, ı and i are one letter; case, spaces and end punctuation ignored
  s = String(s).normalize("NFC");
  s = s.replace(/İ/g, "i").replace(/I/g, "i").replace(/ı/g, "i");
  s = casefold(s).normalize("NFC");
  s = joinWords(s);
  s = stripChars(s, END_PUNCT);
  return joinWords(s);
}

/* ---------- numbers ---------- */
const ZEROS = [0x30,0x660,0x6f0,0x7c0,0x966,0x9e6,0xa66,0xae6,0xb66,0xbe6,0xc66,0xce6,0xd66,0xde6,0xe50,0xed0,0xf20,0x1040,0x1090,0x17e0,0x1810,0x1946,0x19d0,0x1a80,0x1a90,0x1b50,0x1bb0,0x1c40,0x1c50,0xa620,0xa8d0,0xa900,0xa9d0,0xa9f0,0xaa50,0xabf0,0xff10,0x104a0,0x10d30,0x11066,0x110f0,0x11136,0x111d0,0x112f0,0x11450,0x114d0,0x11650,0x116c0,0x11730,0x118e0,0x11950,0x11c50,0x11d50,0x11da0,0x11f50,0x16a60,0x16ac0,0x16b50,0x1d7ce,0x1d7d8,0x1d7e2,0x1d7ec,0x1d7f6,0x1e140,0x1e2f0,0x1e4f0,0x1e950,0x1fbf0];
function asciiDigits(s){   // float() reads any Unicode decimal digit as its ASCII digit
  let out = "";
  for (const ch of s){
    const cp = ch.codePointAt(0);
    if (cp < 0x80){ out += ch; continue; }
    const z = ZEROS.find(z0 => cp >= z0 && cp < z0 + 10);
    out += z != null ? String(cp - z) : ch;
  }
  return out;
}
const D = "[0-9](?:_?[0-9])*";   // digits, single underscores between them (PEP 515)
const FLOAT_RE = new RegExp(`^[+-]?(?:(?:${D}(?:\\.(?:${D})?)?|\\.${D})(?:[eE][+-]?${D})?|inf|infinity|nan)$`, "i");
function pyFloat(s){   // float(str); null where Python raises ValueError
  s = pyStrip(asciiDigits(s));   // float() strips whitespace itself and reads Unicode digits
  if (!FLOAT_RE.test(s)) return null;
  const t = s.replace(/_/g, "").toLowerCase().replace(/^([+-]?)(inf|infinity)$/, "$1Infinity").replace(/^[+-]?nan$/, "NaN");
  return Number(t);
}
function parseNumber(x, what){   // parse_number
  what = what || "number";
  let v;
  if (typeof x === "boolean") throw new QuizError("bad_answer", `${what} is not a number`);
  if (typeof x === "number") v = x;
  else if (typeof x === "string"){
    let s = pyStrip(x).replace(/−/g, "-").replace(/%/g, "").replace(/ /g, "").replace(/ /g, "").replace(/ /g, "");
    if ((s.split(",").length - 1) + (s.split(".").length - 1) > 1 || !s) throw new QuizError("bad_answer", `${what} is not a number (use one ',' or '.' for decimals)`);
    s = s.replace(/,/g, ".");
    v = pyFloat(s);
    if (v == null) throw new QuizError("bad_answer", `${what} is not a number`);
  } else throw new QuizError("bad_answer", `${what} is not a number`);
  if (!isFinite(v) || Math.abs(v) > LIM.NUMBER_MAX) throw new QuizError("bad_answer", `${what} is out of range`);
  if (Number.isInteger(v)) return v + 0;   // int(v): no -0
  return v;
}

/* ---------- exact arithmetic: a JS number as a fraction of BigInts (Python's Fraction(float) is exact too) ---------- */
const F64 = new DataView(new ArrayBuffer(8));
function frac(x){
  if (Number.isInteger(x)) return [BigInt(x), 1n];
  F64.setFloat64(0, x);
  const hi = F64.getUint32(0), lo = F64.getUint32(4);
  const neg = hi >>> 31, exp = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (exp === 0) e = -1074; else { mant |= 1n << 52n; e = exp - 1075; }
  if (neg) mant = -mant;
  return e >= 0 ? [mant << BigInt(e), 1n] : [mant, 1n << BigInt(-e)];
}
const sub = (a, b) => [a[0] * b[1] - b[0] * a[1], a[1] * b[1]];

/* ---------- scoring (tolerance, band, half_up, closeness_points, scored, score, correct_display) ---------- */
function tolerance(q){
  if (q.tolerance) return q.tolerance;
  if (q.type === "percent") return LIM.PERCENT_TOLERANCE;
  return q.answer !== 0 ? Math.abs(q.answer) / 2 : 1;
}
function band(q){
  let lo = q.low != null ? q.low : null, hi = q.high != null ? q.high : null;
  if (lo == null || hi == null){
    const t = tolerance(q);
    if (lo == null) lo = q.answer - t;
    if (hi == null) hi = q.answer + t;
  }
  return [lo, hi];
}
function closenessPoints(guess, correct, lo, hi){
  if (guess === correct) return 1000;
  const g = frac(guess), c = frac(correct), edge = frac(guess < correct ? lo : hi);
  let [pn, pd] = sub(g, edge), [qn, qd] = sub(c, edge);
  if (qn === 0n) throw new Error("division by zero");   // as Python's Fraction: the answer equals its bound
  let P = pn * qd, Q = pd * qn;                           // r = P / Q
  if (Q < 0n){ P = -P; Q = -Q; }
  if (P <= 0n) return 0;
  return Number((2000n * P + Q) / (2n * Q));              // floor(1000 r + 1/2), P > 0
}
function scored(q){
  if (q.type === "choice") return q.multi ? !!(q.correct && q.correct.length) : q.correct != null;
  if (q.type === "text") return !!q.accept.length;
  return q.answer != null;
}
function score(q, answer){   // [points, correct], or [null, null] for a poll
  if (!scored(q)) return [null, null];
  if (q.type === "choice"){
    if (q.multi){
      const good = new Set(q.correct), picks = new Set(answer);
      let hits = 0, wrong = 0;
      picks.forEach(x => { if (good.has(x)) hits++; else wrong++; });
      const n = good.size, k = 1000 * Math.max(0, hits - wrong);
      const same = picks.size === good.size && [...picks].every(x => good.has(x));
      return [Math.floor((2 * k + n) / (2 * n)), same];   // half_up(k / n), exact for these small integers
    }
    const ok = answer === q.correct;
    return [ok ? 1000 : 0, ok];
  }
  if (q.type === "text"){
    const f = fold(answer), ok = q.accept.some(a => fold(a) === f);
    return [ok ? 1000 : 0, ok];
  }
  const [lo, hi] = band(q);
  return [closenessPoints(answer, q.answer, lo, hi), answer === q.answer];
}
function correctDisplay(q){
  if (!scored(q)) return null;
  if (q.type === "choice") return q.multi ? q.correct.slice() : q.correct;
  if (q.type === "text") return q.accept[0];
  return q.answer;
}

/* ---------- quiz validation (validate_quiz) ---------- */
const isObj = x => x != null && typeof x === "object" && !Array.isArray(x);
const isBlank = x => x == null || (typeof x === "string" && !pyStrip(x));
const isIdx = (x, n) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < n;
function validateQuiz(quiz){
  if (!isObj(quiz)) throw new QuizError("bad_quiz", "the quiz must be a JSON object");
  const title = cleanStr(quiz.title === undefined ? "" : quiz.title, LIM.TITLE_MAX, "the title", true);
  const qs = quiz.questions;
  if (!Array.isArray(qs) || !qs.length) throw new QuizError("bad_quiz", "the quiz has no questions");
  if (qs.length > LIM.QUESTIONS_MAX) throw new QuizError("bad_quiz", `at most ${LIM.QUESTIONS_MAX} questions`);
  const out = qs.map((q, i) => {
    try { return validateQuestion(q); }
    catch (e){ throw new QuizError("bad_quiz", `question ${i + 1}: ${e.message}`); }
  });
  return {title, questions: out};
}
function validateQuestion(q){
  const bad = m => new QuizError("bad_quiz", m);
  if (!isObj(q)) throw bad("is not an object");
  const t = q.type;
  if (!TYPES.includes(t)) throw bad("type must be one of " + TYPES.join(", "));
  const r = {type: t, text: cleanStr(q.text, LIM.QUESTION_TEXT_MAX, "the question text"),
    note: cleanStr(q.note === undefined ? "" : q.note, LIM.NOTE_MAX, "the note", true), anonymous: q.anonymous === true};
  if (t === "choice"){
    const opts = q.options;
    if (!Array.isArray(opts) || opts.length < 2 || opts.length > 6) throw bad("needs 2 to 6 options");
    r.options = opts.map((o, j) => cleanStr(o, LIM.OPTION_MAX, `option ${j + 1}`));
    let c = q.correct;
    if (q.multi === true){
      r.multi = true;
      if (c == null) c = [];
      if (isIdx(c, opts.length)) c = [c];
      if (!Array.isArray(c) || !c.every(x => isIdx(x, opts.length)) || new Set(c).size !== c.length)
        throw bad("the correct options must be a list of option numbers (0 = the first)");
      r.correct = c.slice().sort((a, b) => a - b);   // [] = a poll
    } else {
      r.multi = false;
      if (c != null && !isIdx(c, opts.length)) throw bad("mark which option is correct (or none, for a poll)");
      r.correct = c == null ? null : c;               // null = a poll
    }
  } else if (t === "text"){
    let acc = q.accept === undefined ? [] : q.accept;
    if (acc == null) acc = [];
    if (typeof acc === "string") acc = acc.split("\n");
    if (!Array.isArray(acc) || acc.length > LIM.ACCEPT_MAX) throw bad(`accepted answers: a list of at most ${LIM.ACCEPT_MAX}`);
    r.accept = acc.map(a => cleanStr(a, LIM.TEXT_ANSWER_MAX, "an accepted answer", true)).filter(Boolean);
  } else {
    if (t === "number") r.unit = cleanStr(q.unit === undefined ? "" : q.unit, LIM.UNIT_MAX, "the unit", true);
    if (isBlank(q.answer)) r.answer = null;          // a poll: bounds and tolerance do not apply
    else {
      const num = (key, what) => { try { return parseNumber(q[key], what); } catch (e){ throw bad(`${what} must be a number`); } };
      const a = num("answer", "the correct answer");
      if (t === "percent" && !(a >= 0 && a <= 100)) throw bad("the correct answer must be between 0 and 100");
      r.answer = a;
      if (!isBlank(q.tolerance) && q.tolerance !== 0 && q.tolerance !== false){   // Python: tolerance != 0 (False == 0)
        const tol = num("tolerance", "the tolerance");
        if (tol <= 0) throw bad("the tolerance must be more than 0");
        r.tolerance = tol;
      }
      for (const [key, what] of [["low", "the lowest answer that scores"], ["high", "the highest answer that scores"]]){
        if (isBlank(q[key])) continue;
        const v = num(key, what);
        if (t === "percent" && !(v >= 0 && v <= 100)) throw bad(`${what} must be between 0 and 100`);
        if (key === "low" && !(v < a)) throw bad(`${what} must be below the correct answer`);
        if (key === "high" && !(v > a)) throw bad(`${what} must be above the correct answer`);
        r[key] = v;
      }
    }
  }
  return r;
}

/* ---------- one answer, as do_answer checks and stores it ---------- */
function cleanAnswer(q, a){
  const t = q.type;
  if (t === "choice" && q.multi){
    if (!Array.isArray(a) || !a.every(x => isIdx(x, q.options.length))) throw new QuizError("bad_answer", "pick options from the list");
    return [...new Set(a)].sort((x, y) => x - y);
  }
  if (t === "choice"){
    if (!isIdx(a, q.options.length)) throw new QuizError("bad_answer", "pick one of the options");
    return a;
  }
  if (t === "text") return cleanStr(a, LIM.TEXT_ANSWER_MAX, "the answer");
  const v = parseNumber(a, "the answer");
  if (t === "percent" && !(v >= 0 && v <= 100)) throw new QuizError("bad_answer", "the answer must be between 0 and 100");
  return v;
}

HA.quizScore = {LIM, QuizError, cleanStr, fold, casefold, parseNumber, validateQuiz, cleanAnswer, tolerance, band, closenessPoints,
  scored, score, correctDisplay};
if (typeof module !== "undefined" && module.exports) module.exports = HA.quizScore;
})();

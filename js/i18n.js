/* HA i18n — English / Turkish. Loaded before every other script.
 *
 *   HA.lang                 'en' | 'tr'   (?lang= wins, then the saved choice, then the browser language)
 *   HA.L(en, tr)            the string for the current language. Call it at render time, never at module load.
 *   HA.fmt(n)               number with grouping:            3,909  |  3.909
 *   HA.num(x, d)            fixed decimals, no grouping:     15.3   |  15,3
 *   HA.pct(x, d)            x is already in percent units:   15.3%  |  %15,3     (null / NaN -> "–")
 *   HA.MON(), HA.DAYS()     month / weekday abbreviations (Monday first)
 *   HA.fdate('YYYY-MM-DD')  3 Aug 2024  |  3 Ağu 2024
 *   HA.ord(n)               1st, 2nd    |  1., 2.
 *   HA.names(kind)          {code: name} for kind 'style' | 'topic' | 'target'
 *   HA.dl(s)                translate a category label that sits in the data (language names, automatic tags,
 *                           confidence words, ...). Anything it does not know comes back unchanged.
 *   HA.dlAdd(key, en, tr)   register one more such label (key = the string as it sits in the data)
 *   HA.dlUser(map)          per-export translations from a labels file: {en:{label:text}, tr:{label:text}}
 *   HA.periodLabel(p)       label of an H.periods entry [label, end, englishLabel?]
 *   HA.setLang(l), HA.onLang(fn)
 *   HA.applyStatic(root?)   swap the static texts: [data-tr] holds the Turkish innerHTML, [data-tr-placeholder|title|aria-label]
 *                           the Turkish attribute value. The English original is remembered on first swap.
 */
(function () {
  const HA = window.HA = window.HA || {};
  const hasDoc = typeof document !== 'undefined';
  const store = { get() { try { return localStorage.getItem('ha-lang'); } catch (e) { return null; } }, set(v) { try { localStorage.setItem('ha-lang', v); } catch (e) {} } };
  const ok = (l) => l === 'en' || l === 'tr';

  let lang = null;
  try { lang = new URLSearchParams(location.search).get('lang'); } catch (e) {}
  if (!ok(lang)) lang = store.get();
  if (!ok(lang)) lang = /^tr\b/i.test((typeof navigator !== 'undefined' && navigator.language) || '') ? 'tr' : 'en';
  HA.lang = lang;
  const tr = () => HA.lang === 'tr';

  HA.L = (en, trText) => (tr() && trText != null ? trText : en);

  /* ---- numbers and dates ---- */
  HA.fmt = (n) => (+n || 0).toLocaleString(tr() ? 'tr-TR' : 'en-US');
  HA.num = (x, d) => { if (x == null || !isFinite(x)) return '–'; const s = (+x).toFixed(d == null ? 0 : d); return tr() ? s.replace('.', ',') : s; };
  HA.pct = (x, d) => { if (x == null || !isFinite(x)) return '–'; const s = HA.num(x, d); return tr() ? '%' + s : s + '%'; };
  const MON = { en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    tr: ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'] };
  const DAYS = { en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], tr: ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'] };
  HA.MON = () => MON[HA.lang];
  HA.DAYS = () => DAYS[HA.lang];
  HA.fdate = (d) => { if (!d) return ''; const p = String(d).slice(0, 10).split('-'); return (+p[2]) + ' ' + MON[HA.lang][p[1] - 1] + ' ' + p[0]; };
  HA.ord = (n) => { if (tr()) return n + '.'; const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

  /* ---- names of the label codes ---- */
  const NAMES = {
    style: { J: ['Joke / tease', 'Espri / takılma'], Q: ['Question', 'Soru'], S: ['About me', 'Kendinden bahsetme'],
      A: ['Answer to the prompt', "Prompt'a direkt cevap"], O: ['Opinion / claim / tip', 'Fikir / iddia / öneri'], C: ['Compliment', 'İltifat'],
      R: ['Short reaction', 'Kısa tepki'], D: ['Date invite', 'Date teklifi'], F: ['Fun fact', 'Fun fact'] },
    topic: { li: ['Everyday life & absurd', 'Gündelik hayat & absürt'], fd: ['Food & drink', 'Yemek & içki'],
      ci: ['Istanbul, city & transit', 'İstanbul, şehir & ulaşım'], mu: ['Music & concerts', 'Müzik & konser'],
      pc: ['Film, TV, games, internet', 'Film, dizi, oyun, internet'], lo: ['Looks & style', 'Görünüş & stil'], sc: ['School & work', 'Okul & iş'],
      la: ['Languages', 'Diller'], da: ['Dating & relationships', 'Dating & ilişkiler'], hi: ['History, politics & society', 'Tarih, siyaset & toplum'],
      tr: ['Travel & abroad', 'Seyahat & yurt dışı'] },
    target: { P: ['A photo', 'Fotoğrafa'], T: ['A prompt / text', "Prompt'a / yazıya"], U: ['Unclear', 'Belirsiz'] },
  };
  HA.names = (kind) => { const o = {}, src = NAMES[kind] || {}; for (const k in src) o[k] = src[k][tr() ? 1 : 0]; return o; };

  /* ---- category labels that sit in the data ---- */
  const DL = {
    // comment and chat languages (js/hinge-build.js writes the English names)
    'Turkish': ['Turkish', 'Türkçe'], 'English': ['English', 'İngilizce'], 'TR + EN mixed': ['TR + EN mixed', 'TR + EN karışık'],
    'Turkish in Greek letters': ['Turkish in Greek letters', 'Yunan harfleriyle Türkçe'],
    'Emoji, sound or song title': ['Emoji, sound or song title', 'Emoji, ses ya da şarkı adı'], 'Unclear': ['Unclear', 'Belirsiz'],
    'Other language': ['Other language', 'Başka dil'], 'Greek': ['Greek', 'Yunanca'], 'Spanish': ['Spanish', 'İspanyolca'], 'French': ['French', 'Fransızca'],
    'German': ['German', 'Almanca'], 'Italian': ['Italian', 'İtalyanca'], 'Portuguese': ['Portuguese', 'Portekizce'], 'Dutch': ['Dutch', 'Felemenkçe'],
    // automatic tags (js/hinge-build.js writes the Turkish names)
    'İstanbul / yerel gönderme': ['Istanbul / local reference', 'İstanbul / yerel gönderme'], 'Kahkaha (haha, 😂)': ['Laughter (haha, 😂)', 'Kahkaha (haha, 😂)'],
    'Emoji': ['Emoji', 'Emoji'], 'Soru işareti (?)': ['Question mark (?)', 'Soru işareti (?)'], 'Ünlem (!)': ['Exclamation mark (!)', 'Ünlem (!)'],
    'Türkçe karaktersiz yazım': ['Turkish without special letters', 'Türkçe karaktersiz yazım'],
    // how sure a like-to-chat match is
    'kesin': ['certain', 'kesin'], 'olası': ['possible', 'olası'],
  };
  let user = null;
  HA.dlAdd = (key, en, trText) => { DL[key] = [en, trText]; };
  HA.dlUser = (map) => { user = map && typeof map === 'object' ? map : null; };
  HA.dl = (s) => {
    if (s == null) return s;
    const u = user && user[HA.lang];
    if (u && Object.prototype.hasOwnProperty.call(u, s)) return u[s];
    return Object.prototype.hasOwnProperty.call(DL, s) ? DL[s][tr() ? 1 : 0] : s;
  };
  HA.periodLabel = (p) => (p ? HA.dl(!tr() && p[2] ? p[2] : p[0]) : '');

  /* ---- static page text ---- */
  const ATTRS = ['placeholder', 'title', 'aria-label'];
  HA.applyStatic = (root) => {
    if (!hasDoc) return;
    root = root || document;
    root.querySelectorAll('[data-tr]').forEach((e) => {
      if (e.dataset.en == null) e.dataset.en = e.innerHTML;
      const want = tr() ? e.dataset.tr : e.dataset.en;
      if (e.innerHTML !== want) e.innerHTML = want;
    });
    ATTRS.forEach((a) => root.querySelectorAll('[data-tr-' + a + ']').forEach((e) => {
      const keep = 'data-en-' + a;
      if (!e.hasAttribute(keep)) e.setAttribute(keep, e.getAttribute(a) || '');
      e.setAttribute(a, tr() ? e.getAttribute('data-tr-' + a) : e.getAttribute(keep));
    }));
    document.documentElement.lang = HA.lang;
    document.querySelectorAll('#lang [data-l]').forEach((s) => s.classList.toggle('on', s.dataset.l === HA.lang));
  };

  const subs = [];
  HA.onLang = (fn) => { subs.push(fn); };
  HA.setLang = (l) => {
    if (!ok(l) || l === HA.lang) return;
    HA.lang = l; store.set(l);
    HA.applyStatic();
    subs.forEach((fn) => { try { fn(l); } catch (e) { if (window.console) console.error(e); } });
  };

  if (hasDoc) {
    const b = document.getElementById('lang');
    if (b) b.addEventListener('click', () => HA.setLang(tr() ? 'en' : 'tr'));
    HA.applyStatic();
  }
})();

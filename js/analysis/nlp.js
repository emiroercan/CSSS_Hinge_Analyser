// HA.nlp — transparent, rule-based text analysis of like/rose comments and sent chat messages.
// No models, no network: lexicons, regular expressions, counting and a few classic statistics.
//
// HA.nlp.compute(D) -> N   (pure, deterministic; memoised by HA.ui.ctx). If D.labels (hand labels) is present,
//                           N.validation is filled, otherwise null. HA.nlp.validate(N, labels) can be called directly.
//
// N = {
//   empty: {comments:Boolean, messages:Boolean},
//   comments: [ {idx, ms, kind, month, text, chars, words, lang, ascii, style, styleRule, target, topic, topicHits:[stem],
//                q, excl, emoji:[e], laugh:[type], dt (s since previous swipe in session | null), chat (n|null),
//                link:'time'|'hand'|null, cluster (id|null)} ],
//   rate:   {likes, roses, sent, withComment, rate, likeRate, roseRate, byMonth:[{month, sent, comments, rate}]},
//   lang:   {comments:{counts:{lang:n}, n}, messages:{counts, n}, diacritics:{comments:{need, proper, dropped, rate}, messages:{…}}},
//   styles: {counts:{J:n…}, rules:[{id, style, label}]}, topics:{counts}, targets:{counts},
//   effort: {chars:[], words:[], medianChars, medianWords, meanChars, meanWords, sweet (share 40–60 chars),
//            decision:{points:[{x:chars, y:dt}], rho, p, n, medComment, medPlain, medSkip, nComment, nPlain, nSkip}},
//   reuse:  {clusters:[{id, size, members:[idx], rep, spanDays, first, last}], nInClusters, share, threshold},
//   punct:  {comments:{n, q, excl, emoji, laugh, qRate, exclRate, emojiRate, laughRate}, messages:{…}, paper:{q:.37, excl:.21}},
//   conversion: {nChats, nLinked, nLinkedComment, nLinkedPlain, plain:{n,k}, comment:{n,k}, byStyle:[row], byTopic:[row],
//                 byLang:[row], usedHand:Boolean}      row = {key, label, n, k, rate, lo, hi}
//   distinct: {commentsVsMessages:{a:[w], b:[w], aName, bName}, convertedVsNot:{…}|null}  w = {word, z, na, nb, docs}
//   laughter: {comments:{types:[{k,n}]}, messages:{types}}, emoji: {comments:[{e,n}], messages:[{e,n}]}
//   texting: see textingCompute() below,
//   validation: null | see validate(),
//   taxonomy: {style, topic, target, langs}
// }
(function () {
  const HA = window.HA = window.HA || {};

  // ------------------------------------------------------------------ taxonomy
  const STYLE = { J: 'joke / tease', Q: 'question', D: 'date invite', C: 'compliment', F: 'fun fact',
    S: 'about me / relating', O: 'opinion / challenge / recommendation', A: 'straight answer to their prompt', R: 'short reaction' };
  const STYLE_SHORT = { J: 'Joke / tease', Q: 'Question', D: 'Date invite', C: 'Compliment', F: 'Fun fact',
    S: 'About me', O: 'Opinion / rec.', A: 'Answer to prompt', R: 'Short reaction' };
  const TOPIC = { fd: 'food & drink', mu: 'music', ci: 'Istanbul, cities & transit', tr: 'travel & abroad', la: 'languages',
    sc: 'school & work', pc: 'film, TV, books, games, internet', lo: 'looks & style', da: 'dating & relationships',
    hi: 'history, politics & society', li: 'everyday life & absurd' };
  const TARGET = { P: 'photo', T: 'prompt text' };
  const LANGS = ['Turkish', 'ASCII Turkish', 'English', 'Mixed', 'Greek-script Turkish', 'Other language', 'Unclear', 'No words'];

  // ------------------------------------------------------------------ small helpers
  const W = (s) => s.trim().split(/\s+/).filter(Boolean);
  const set = (s) => new Set(W(s));
  const FOLDMAP = { 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'â': 'a', 'î': 'i', 'û': 'u', 'é': 'e', 'è': 'e', 'ê': 'e',
    'ë': 'e', 'à': 'a', 'á': 'a', 'ä': 'a', 'ã': 'a', 'ñ': 'n', 'ň': 'n', 'ó': 'o', 'ò': 'o', 'õ': 'o', 'í': 'i', 'ì': 'i', 'ï': 'i',
    'ú': 'u', 'ù': 'u', 'ß': 'ss', 'œ': 'oe', 'æ': 'ae', 'ø': 'o', 'å': 'a' };
  const TRCH = /[çğışöü]/;
  function lowerTR(s) { // Turkish-aware for mixed text: İ->i always; I->ı only inside words that are visibly Turkish
    s = String(s || '').normalize('NFC').replace(/İ/g, 'i').replace(/i̇/g, 'i');
    if (s.indexOf('I') < 0) return s.toLowerCase();
    return s.replace(/[\p{L}\p{M}]+/gu, (w) => {
      if (w.indexOf('I') < 0) return w.toLowerCase();
      const dotless = w.replace(/I/g, 'ı').toLowerCase();
      if (TRCH.test(w.replace(/I/g, '').toLowerCase()) || TR_FUNC.has(dotless)) return dotless;
      return w.toLowerCase();
    });
  }
  function fold(s) { // lower + strip diacritics ("ASCII form"): çok -> cok, İstanbul -> istanbul
    return lowerTR(s).replace(/[^\u0000-\u007f]/g, (c) => (FOLDMAP[c] != null ? FOLDMAP[c] : c)).replace(/[̀-ͯ]/g, '');
  }
  const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const countBy = (arr, f) => { const o = {}; for (const x of arr) { const k = f(x); o[k] = (o[k] || 0) + 1; } return o; };

  // ------------------------------------------------------------------ lexicons
  // Turkish function words / very frequent words (proper spelling; ASCII forms are derived by fold()).
  const TR_FUNC_LIST = `ve veya ya yani ama fakat ancak çünkü ki de da mi mı mu mü bir bu şu o bunlar şunlar onlar ben sen biz siz
    beni seni bizi sizi onu bana sana bize size ona benim senin bizim sizin onun bende sende bizde onda benden senden ondan bunu şunu
    buna bunun şunun burası burada burda orası orada orda şurası nerede nerde nereye nereden neresi ne neden niye nasıl hangi hangisi
    kim kimi kimse kaç çok daha az pek gibi için ile kadar sonra önce şimdi hiç hiçbir her şey herkes hep bazen artık zaten bile sadece
    yine tekrar hem biraz bi böyle öyle şöyle var yok değil evet hayır tamam peki bence sence sanki galiba belki herhalde aslında falan
    filan şey mesela tabi tabii acaba hadi haydi oha vay yaa abi abla lan kanka canım cnm selam slm merhaba naber nbr nasılsın
    teşekkürler teşekkür sağol sağolun iyi güzel kötü büyük küçük yeni eski olur oldu olmuş olarak olan olsun olsa olabilir olmak
    etmek yapmak diye dedi dedim demek demiş bilmiyorum biliyorum bilmem bilmiyom inanılmaz acayip baya bayağı epey harika tatlı
    komik misin mısın musun müsün miyim mıyım miydi mıydı muydu müydü midir mıdır mısınız misiniz değilim değil mi olmaz olmuyor
    yaptım yapıyorum yapıyom gidelim gel gelir geldi git gitti gör bak bakalım hadi şu an şuan şimdilik bugün yarın dün gece akşam
    sabah hafta yıl gün saat dakika zaman insan insanlar arkadaş arkadaşım kız erkek çocuk ev okul iş yer yol dünya hayat
    sevgili aşk hala hâlâ henüz neyse işte mesela demek tamamdır aynen kesinlikle cidden harbiden gerçekten resmen sırf
    birlikte beraber önemli lazım gerek gerekiyor istiyorum istiyorsun ister misin olur mu nasıl yani ayrıca hatta yoksa
    bende sende biri birisi birşey bişey bisey biyer bişi hepsi hepimiz kendi kendine kendini öbür diğer başka aynı tüm bütün
    hangisi kaçta nereli hayırdır naber`;
  const TR_FUNC = new Set();
  // Words that are ALSO common English (or other-language) words are not Turkish evidence on their own.
  const AMBIG = set('her on son an hem in at a man can say sen ben kim bile ya mi da de o is bi yer ki dun');
  // English function words (closed class) + a few high-frequency verbs: English *clause* evidence.
  const EN_FUNC = set(`the a an is are was were be been being am i i'm im i've ive i'd i'll you you're youre your yours u ur he she
    it it's its we we're our us they they're their them this that these those there here what where when why how who whom which
    whose do does did don't dont doesn't didn't can can't cant could couldn't will won't would wouldn't should shouldn't shall must
    have has had haven't hasn't not no yes and but or so if then than because as of to for with about from by into onto over under
    after before between through during without within up down out off again just also too very really only even still already
    ever never always sometimes maybe probably my me mine myself yourself his him hers its let's lets gonna wanna gotta kinda sorta
    some any all every each much many more most less such own same other another one ones something anything nothing everything
    someone anyone everyone like got get make know think want see go going went come tell say said look feel love need tho though
    isn't aren't wasn't weren't i'm`);
  // Larger English list: used only to stop English words from being read as Turkish (suffix / stem false positives).
  const EN_ALL = new Set([...EN_FUNC, ...W(`once gore similar popular regular solar polar dollar collar cellar killer roller dealer
    smaller bigger older later water letter better matter after other mother brother sister daughter garden golden hidden sudden often
    eaten written given taken broken spoken open seven eleven heaven even siren victim denim stadium medium podium premium maximum
    minimum museum album forum serum platinum mom dad bam slam scam team dream steam cream seam beam stream jam gym him whim film
    limit visit admit commit summit edit credit habit rabbit orbit spirit hobbit vibe vibes date dates dating first last best worst
    good great nice cool fine real true sure same mood fact facts valid indeed agreed amazing awesome perfect lovely pretty cute
    beautiful gorgeous stunning funny crazy weird random basic boring sweet hot iconic slay queen king energy aura outfit style
    look looks photo pic picture smile hair shirt scarf dress coffee tea beer wine food city metro train station music song band
    concert movie book game show series school work job office class exam life world people person guy guys girl girls man men women
    friend friends home house room day night week year time thing things way place places point side quest quests level levels
    trust must dust rust lust bust gust just cust adult result consult insult ever never river liver fever silver clever cover lover
    over under order border murder wonder ponder thunder number member remember december november october september winter
    summer dinner lunch brunch cake bake make take wake lake sake fake shake snake mistake data analyst art artist director gay
    straight trans bisexual queer sir dir stir fir fur blur sour four your tour pour hour our flour
    radar cedar sugar cigar vinegar calendar grammar seminar guitar bar car star far jar tar war scar liar pillar caterpillar
    lunar molecular particular spectacular muscular singular circular nuclear unclear clear dear fear gear hear near rear tear year
    sea pea tea flea idea area urea korea cornea india pizza pasta soda vodka sauna drama karma comma lama dilemma panorama banana
    salsa samba mamma mama papa nana omega alpha beta delta gamma zeta theta kappa lambda sigma`)]);
  for (const w of W(TR_FUNC_LIST)) { if (!AMBIG.has(w)) { TR_FUNC.add(w); TR_FUNC.add(fold(w)); } }
  for (const w of [...TR_FUNC]) if (EN_ALL.has(w)) TR_FUNC.delete(w);

  // Turkish content stems (≥4 letters, proper spelling). Matched as prefixes of folded tokens that are not English words.
  const TR_STEMS = W(`güzel değil değiş gerçek şehir arkadaş insan çocuk erkek kadın zaman yemek içmek kahve şarap bira rakı
    müzik şarkı konser kitap oyun fotoğraf resim sokak cadde deniz sahil vapur otobüs tren durak semt mahalle köpek kedi hayvan
    ders sınav üniversite okul hoca bölüm para hayat dünya ülke aile anne baba kardeş kuzen sevgili sevi sevme sevdi sevmiyorum
    biliyor bilmiyor bilir bilgi yapıyor yapmak yaptı yapalım yapar yapabil gidiyor gitmek gittim gidelim geliyor gelmek geldim
    görüyor görmek gördüm görüş bakıyor bakmak söyle düşün anla konuş okumak okuyor yazmak yazıyor dinle izle oyna yürü otur
    başla bitir tatlı komik harika mükemmel inanılmaz acayip berbat kötü kolay büyük küçük uzun kısa yüksek sıcak soğuk yeni
    eski herkes kimse birlikte beraber galiba sanırım herhalde maalesef keşke lütfen teşekkür şaka cidden gerçekten aslında
    sadece özellikle mesela yoksa bazen hemen tekrar şimdi sonra bugün yarın burası orası böyle öyle şöyle istiyor isterim
    istemiyorum olacak olmuş oluyor olabilir olsun olmaz olmalı ediyor etmek ettim hiçbir biraz bayağı epey kendi kendini
    hepsi bütün diğer başka nerede nereye nasıl neden niye hangi uygulama profil eşleş mesaj cevap soru sorun yorum yorgun
    akşam sabah öğle gece hafta ayrıca hatta zaten artık bile hâlâ henüz yalnız beğen çalış öğren öğrenci öğretmen hatırla
    unut sevgi mutlu üzgün kızgın korku korkunç heyecan merak düşük güçlü zayıf hızlı yavaş temiz kirli doğru yanlış`);
  const TR_STEMS_F = [...new Set(TR_STEMS.map(fold))].filter((s) => s.length >= 4).sort();
  const TR_STEMS_SET = new Set(TR_STEMS_F);

  // Turkish words whose correct spelling needs ç ğ ı ö ş ü — the lexicon for the "dropped Turkish letters" measure.
  const DIAC_WORDS = [...new Set([...W(TR_FUNC_LIST), ...TR_STEMS].filter((w) => TRCH.test(w)))];
  const DIAC_EXACT = new Map(); // folded -> proper, short words (<4 letters) exact only
  const DIAC_STEM = [];         // [folded, proper] prefix stems
  for (const w of DIAC_WORDS) {
    const f = fold(w);
    if (EN_ALL.has(f) || AMBIG.has(f)) continue;
    if (f.length < 4) DIAC_EXACT.set(f, w); else DIAC_STEM.push([f, w]);
  }
  DIAC_STEM.sort((a, b) => b[0].length - a[0].length);

  // Turkish morphology on folded tokens (≥5 letters, not an English word). Each regex is shown in the UI method note.
  const TR_SUFFIX = [
    [/(?:[iu]yo|[iu]yor)(?:r|m|z|n|sun|sunuz|um|uz|lar|du|dum|dun|muş|mus)?$/, '-iyor / -iyo (progressive)'],
    [/m[iu]s(?:t[iu][mkn]?|s[iu]n|[iu]m|[iu]z|l?[ae]r)?$/, '-mış / -miş (reported past)'],
    [/l[ae]r(?:[iu]n?|[iu]m[iu]z|[iu]n[iu]z|d[ae]n?|[ae]|[iu]|[iu]yle|d[iu]r|[iu]n[iu])$/, '-lar / -ler + case'],
    [/(?:d|t)[iu]r(?:lar|ler)?$/, '-dır / -dir (copula)'],
    [/(?:acak|ecek|icak|icek|ucak|ucek|aca[gkmz]|ece[gkmz]|ica[mkz]|ice[mkz])/, '-acak / -ecek (future)'],
    [/[^i][ae]bil(?:ir|iy|ecek|di|mek|se|ir[iu]m|iriz)/, '-abil / -ebil (ability)'],
    [/m[ae]k(?:ta|te|tan|ten)?$/, '-mak / -mek (infinitive)'],
    [/(?:y[ae]l[iu]m|[ae]l[iu]m)$/, '-elim / -alım (let us)'],
    [/s[iu]n[iu]z$/, '-sınız (2nd plural)'],
    [/(?:d|t)[iu][mkn](?:[iu]z)?$/, '-dım / -tık (past)'],
    [/(?:d|t)[ae]k[iu]$/, '-daki / -deki'],
    [/(?:s|y)?[ae](?:caz|cez|cam|cem)$/, 'colloquial future (-cez / -cam)'],
    [/(?:m|y)[ae]d[iu]m?$/, '-madı / -yedi'],
    [/(?:ken|iken)$/, '-ken (while)'],
  ];
  function trSuffix(f) {
    if (f.length < 5 || EN_ALL.has(f)) return null;
    for (const [re, name] of TR_SUFFIX) if (re.test(f)) return name;
    return null;
  }
  function trStem(f) {
    if (f.length < 4 || EN_ALL.has(f)) return null;
    if (TR_STEMS_SET.has(f)) return f;
    for (let L = Math.min(f.length, 12); L >= 4; L--) { const p = f.slice(0, L); if (TR_STEMS_SET.has(p)) return p; }
    return null;
  }
  // Turkish case suffix written after an apostrophe: İstanbul'da, Hinge'de, L'Impératrice'e
  const TR_APOS = set(`da de ta te dan den tan ten a e ya ye ı i u ü yı yi yu yü ın in un ün nın nin nun nün la le yla yle
    dır dir dur dür tır tir tur tür lar ler ları leri sı si su sü ki daki deki taki teki ım im um üm cı ci cu cü ydı ydi`);
  const EN_CONTR = set("s t re ll ve d m");
  const OTHER_STOP = { fr: set('le la les est et je tu vous une des du pas oui non mon ma très avec pour sur dans qui que c\'est merci bonjour'),
    es: set('el los las es y yo tú una por para pero muy hablas pienso que qué hola gracias bueno español'),
    de: set('ich und der die das nicht ist du ein eine mit auf auch bin hast danke'),
    el: set('και το να θα είναι ειναι με για που τι η ο οι τα της του των στο στη σε από απο εγώ εσύ μου σου δεν ελληνικά') };

  // ------------------------------------------------------------------ tokenizer
  const TOK_RE = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu;
  const EMOJI_RE = /\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*/gu;
  const EMOTICON_RE = /(?:^|\s)(?:[:;=8xX][-'^]?[)(DPpOo3\]\[\/\\|*]+|<3+|:'\()(?=\s|$|[.,!?])/g;
  function tokens(text) {
    const out = [];
    const low = lowerTR(text);
    let m;
    TOK_RE.lastIndex = 0;
    while ((m = TOK_RE.exec(low))) {
      let s = m[0], apos = null;
      const parts = s.split(/['’]/);
      if (parts.length > 1) {
        const tail = parts[parts.length - 1];
        if (EN_CONTR.has(tail) && parts.length === 2) s = parts[0] + "'" + tail;
        else { s = parts[0]; if (TR_APOS.has(tail) || TR_APOS.has(fold(tail))) apos = tail; }
      }
      out.push({ s, f: fold(s), apos, num: /^\p{N}+$/u.test(s), at: m.index });
    }
    return out;
  }

  // ------------------------------------------------------------------ laughter, emoji, punctuation
  const LAUGH_RULES = [
    ['haha', /^(?:a|e)?(?:h+[aeiı]+){2,}h*$/],
    ['keyboard smash', null],
    ['lol / lmao', /^(?:lo+l+|lmf?ao+|rofl|lul)$/],
    ['xd', /^x+d+$/],
    ['sjsj / ksks', /^(?:(?:sj)+s?|(?:js)+j?|(?:ks)+k?|(?:sk)+s?|(?:kd)+k?){2,}$/],
    ['jaja', /^(?:ja){2,}j?$/],
  ];
  function smash(f) { // "hahdhhsa", "hdhdhhshs", "asdfgh": home-row letters, few vowels
    if (f.length < 5 || !/^[asdfghjkl]+$/.test(f)) return false;
    const a = (f.match(/a/g) || []).length;
    const distinct = new Set(f).size;
    return distinct >= 3 && a / f.length <= 0.35 && /[hjs]/.test(f) && /[dsjk]/.test(f);
  }
  function laughType(f) {
    if (smash(f)) return 'keyboard smash';
    for (const [k, re] of LAUGH_RULES) if (re && re.test(f)) return k;
    return null;
  }
  const LAUGH_EMOJI = set('😂 🤣 😹 😆 😅 💀');
  function punctFeatures(text, toks) {
    const emoji = (text.match(EMOJI_RE) || []);
    const laugh = [];
    for (const t of toks) { const k = laughType(t.f); if (k) laugh.push(k); }
    for (const e of emoji) if (LAUGH_EMOJI.has(e)) laugh.push('😂 emoji');
    const emoticons = (text.match(EMOTICON_RE) || []).map((x) => x.trim());
    return { q: text.indexOf('?') >= 0 || text.indexOf('？') >= 0, excl: text.indexOf('!') >= 0, emoji: emoji.concat(emoticons), laugh };
  }

  // ------------------------------------------------------------------ language detection
  const GR_DI = [['ου', 'u'], ['ού', 'u'], ['μπ', 'b'], ['ντ', 'd'], ['γκ', 'g'], ['γγ', 'ng'], ['τζ', 'c'], ['τσ', 'ç'], ['αι', 'e'], ['ει', 'i'], ['οι', 'i']];
  const GR = { 'α': 'a', 'β': 'v', 'γ': 'g', 'δ': 'd', 'ε': 'e', 'ζ': 'z', 'η': 'i', 'θ': 'th', 'ι': 'i', 'κ': 'k', 'λ': 'l', 'μ': 'm', 'ν': 'n',
    'ξ': 'ks', 'ο': 'o', 'π': 'p', 'ρ': 'r', 'σ': 's', 'ς': 's', 'τ': 't', 'υ': 'ü', 'φ': 'f', 'χ': 'h', 'ψ': 'ps', 'ω': 'ö', 'ά': 'a', 'έ': 'e',
    'ή': 'i', 'ί': 'i', 'ό': 'o', 'ύ': 'ü', 'ώ': 'ö', 'ϊ': 'i', 'ϋ': 'ü', 'ΐ': 'i' };
  function greekToLatin(s) {
    let t = s.toLowerCase();
    t = t.replace(/γι(?=[αεηιοωυάέήίόύώ])/g, 'y').replace(/γι/g, 'yı');
    for (const [a, b] of GR_DI) t = t.split(a).join(b);
    return t.replace(/[Ͱ-Ͽ]/g, (c) => (GR[c] != null ? GR[c] : c));
  }
  function scoreLatin(text, toks) {
    toks = toks || tokens(text);
    let tr = 0, en = 0, wit = 0, properDiac = 0;
    const oth = { fr: 0, es: 0, de: 0 };
    const ev = [];
    for (const t of toks) {
      if (t.num || laughType(t.f)) { ev.push(null); continue; }
      const isEN = EN_FUNC.has(t.s) || /^[a-z]+'(?:s|t|re|ll|ve|d|m)$/.test(t.s) && EN_FUNC.has(t.s.split("'")[0]);
      let isTR = false, why = null;
      if (TRCH.test(t.s)) { isTR = true; why = 'letter'; }
      else if (!isEN && TR_FUNC.has(t.f)) { isTR = true; why = 'word'; }
      else if (!isEN && t.apos) { isTR = true; why = 'apostrophe suffix'; }
      else if (!isEN && trStem(t.f)) { isTR = true; why = 'stem'; }
      else if (!isEN && trSuffix(t.f)) { isTR = true; why = 'suffix'; }
      if (isTR && isEN) { ev.push(null); continue; }
      if (isTR) tr++; else if (isEN) en++;
      else for (const k in oth) if (OTHER_STOP[k].has(t.s)) oth[k]++;
      ev.push(isTR ? 'tr' : isEN ? 'en' : null);
      // diacritics witness: a Turkish word that needs special letters, written with or without them
      const d = diacWord(t);
      if (d === 'dropped') wit++; else if (d === 'proper') properDiac++;
    }
    const ok = Object.keys(oth).sort((a, b) => oth[b] - oth[a])[0];
    return { tr, en, other: oth[ok], otherLang: ok, wit, properDiac, ev };
  }
  function diacWord(t) {
    const f = t.f;
    if (f.length < 2 || EN_ALL.has(f)) return null;
    let proper = DIAC_EXACT.get(f);
    if (!proper && f.length >= 4) for (const [sf, sp] of DIAC_STEM) if (f.startsWith(sf)) { proper = sp; break; }
    if (!proper) return null;
    const head = t.s.slice(0, proper.length);
    return head === proper ? 'proper' : TRCH.test(t.s) ? 'proper' : 'dropped';
  }
  const HANDLE_RE = /https?:\/\/\S+|www\.\S+|(?:^|\s)@[\w.]+|\b[a-z0-9_]+(?:\.[a-z0-9_]+)+\b/gi;
  function detectLang(text, toks) {
    if (HANDLE_RE.test(text)) { HANDLE_RE.lastIndex = 0; text = text.replace(HANDLE_RE, ' '); toks = null; }
    HANDLE_RE.lastIndex = 0;
    const letters = (text.match(/\p{L}/gu) || []).length;
    if (!letters) return { lang: 'No words', tr: 0, en: 0 };
    const greek = (text.match(/[Ͱ-Ͽἀ-῿]/g) || []).length;
    if (greek / letters > 0.5) {
      const lat = greekToLatin(text);
      const r = scoreLatin(lat);
      const gw = W(text.toLowerCase().replace(/[^\p{L}\s]/gu, ' '));
      const grStop = gw.filter((w) => OTHER_STOP.el.has(w)).length;
      const isTr = r.tr >= 1 && r.tr > grStop;
      return { lang: isTr ? 'Greek-script Turkish' : 'Other language', otherLang: isTr ? null : 'el', translit: lat, tr: r.tr, en: 0 };
    }
    const nonLatin = (text.match(/[Ѐ-ӿ֐-ۿऀ-෿぀-ヿ一-鿿가-힯]/g) || []).length;
    if (nonLatin / letters > 0.5) return { lang: 'Other language', tr: 0, en: 0 };
    toks = toks || tokens(text);
    const r = scoreLatin(text, toks);
    const { tr, en, other } = r;
    let lang;
    if (tr + en + other === 0) {
      const words = toks.filter((t) => !t.num && !laughType(t.f));
      lang = words.length === 0 ? 'No words' : 'Unclear';
    } else if (other >= 2 && other > tr && other > en) lang = 'Other language';
    else if (tr && en) {
      const lo = Math.min(tr, en);
      if (lo >= 2 && lo / (tr + en) >= 0.3) lang = 'Mixed';
      else lang = tr > en ? 'Turkish' : en > tr ? 'English' : 'Mixed';
    } else lang = tr ? 'Turkish' : en ? 'English' : 'Other language';
    const ascii = lang === 'Turkish' && !TRCH.test(lowerTR(text)) && r.wit > 0;
    if (ascii) lang = 'ASCII Turkish';
    return { lang, tr, en, other, otherLang: lang === 'Other language' ? r.otherLang : null, wit: r.wit, properDiac: r.properDiac, ev: r.ev };
  }
  const isTurkishLang = (l) => l === 'Turkish' || l === 'ASCII Turkish' || l === 'Greek-script Turkish';

  // ------------------------------------------------------------------ style classifier (ordered rules)
  // Regexes run on the folded text (lower case, ç->c, ş->s, ı->i …) padded with spaces, so ASCII and proper spellings match alike.
  const RX = {
    greet: /^ *(?:selam+|slm|merhaba+|naber|nbr|hey+|heyy+|hi+|hello+|helo|selamlar|sa|mrb|yo) /,
    evalShort: / (?:riskli|rasyonel|same|mood|real|true|valid|facts|aynen|kesinlikle|harbiden|cidden|indeed|agreed|nice|wow|vay|yuh|ayy+|iconic|legend|efsane|harika|super|perfect|love it|cok iyi|bayildim|dream|nerd\w*|green flag|red flag|flag|get well|congrats|tebrik\w*|gecmis olsun|helal|bravo|valla|vallahi|aynisi|ben de|me too|mine too|so true|yes+|evet|tabi|okay|ok) /,
    invite: new RegExp([
      ' date[a-z]* ', ' dates? ', " let'?s ", ' wanna (?:go|grab|get|find|see|try|come|meet|hang|walk|explore|have|check|do) ',
      ' (?:we|u|you) (?:can|could|should) (?:go|grab|get|meet|have|try|walk|explore|check|hang) ', ' take (?:you|u) (?:to|out) ',
      ' join me ', ' come with ', " if (?:you're|youre|you are|ur|u r|you re) down ", ' (?:grab|get) (?:a |some )?(?:drink|coffee|beer|dinner|lunch|food) ',
      ' var m[iu]s[iu]n ', ' gel(?:sene|in)? ', ' gotur(?:ey|ebil)', ' [a-z]{2,}(?:ebiliriz|abiliriz) ', ' bulusa', ' gorusel[iu]m',
      ' [a-z]{2,}(?:[ae]l[iu]m|y[ae]l[iu]m)(?: m[iu])? ', ' [a-z]{2,}s[ae]k (?:var m[iu]s[iu]n|m[iu]|nasil|olur m[iu]) ',
      ' (?:birlikte|beraber) [a-z ]{0,40}(?:[ae]l[iu]m|s[ae]k|[iu]r m[iu]s[iu]n|ister m[iu]s[iu]n|gid|gel)',
    ].join('|')),
    inviteNot: / (?:bakal[iu]m|gorel[iu]m|diyel[iu]m|sayal[iu]m|unutmayal[iu]m|tartisal[iu]m|dating|date of|up to date|let'?s (?:debate|discuss|agree|see|be honest|say)) /,
    funfact: new RegExp([
      ' did (?:you|u) know ', ' fun ?-?fact', ' funfact', ' fact: ', ' biliyo(?:r)? m[iu](?:ydun|ydunuz|sun) ', ' bilgisi var m[iu]yd[iu] ',
      ' bilir misin ', ' ilginc bilgi', ' kelimesi ', ' (?:kelime|word) [a-z ]{0,30}(?:geliyor|comes from) ', ' comes from ', ' originally ',
      ' etymolog', ' etimoloji', ' anlamina gel', ' demekmis ', ' turns out ', ' meger ',
    ].join('|')),
    complStrong: new RegExp([
      ' vibe', ' vibes ', ' energy ', ' enerji', ' aura', ' slay', ' cute', ' pretty ', ' beautiful', ' gorgeous', ' stunning', ' lovely ',
      ' love(?:d)? (?:your|ur|the|this) ', ' iconic ', ' queen ', ' kralice', ' girlboss', ' princess', ' prenses', ' benden ald',
      ' bayildim ', ' asik oldum', ' dustuk', ' yakis', ' tatlisin', ' tatlilig', ' en tatli', ' en iyi foto', ' en guzel foto', ' (?:en|ilk) (?:iyi|guzel|komik|tatli|havali|hot) (?:foto|fotograf)',
      ' best (?:photo|pic|picture)', ' hot ', ' >>+', ' harikasin', ' muhtesem', ' mukemmelsin', ' efsanesin', ' outfit', ' tarzin',
      ' stilin', ' bomba (?:bir|gibi)', ' sahika', ' cok iyi olmus', ' cok guzel olmus', ' gulusun', ' your smile', ' gozlerin', ' your eyes',
    ].join('|')),
    complWeak: / (?:guzel|harika|amazing|awesome|cool|nice|great|perfect|sanat|art|asik|love|mukemmel|super|efsane|guzellik|cok iyi) /,
    whTR: / (?:ne|neden|niye|nasil|nerede|nerde|nereden|nereye|neresi|hangi|hangisi|kim|kimi|kac|nedir|ne zaman|neyi|neyle|kimle) /,
    qParticle: / m[iu](?:s[iu]n|y[iu]m|yd[iu]|yd[iu]n|d[iu]r|s[iu]n[iu]z|y[iu]z|yd[iu]k)? /,
    whEN: /(?:^|[.!?,] *| )(?:what|whats|what's|where|how|why|who|which|when|do (?:you|u)|did (?:you|u)|are (?:you|u)|have (?:you|u)|can (?:you|u)|would (?:you|u)|will (?:you|u)|is (?:it|that|this|there)|was (?:it|that)|were (?:you|u)|you ever|ever (?:been|tried)) /,
    opinion: new RegExp([
      ' bence(?! (?:bi|bir) (?:tane|sey))', ' sence de ', ' i think ', ' imo ', ' imho ', ' i bet ', ' bet (?:you|u) ', ' change my mind',
      ' overrated', ' underrated', ' opinion', ' unpopular', ' hot take', ' should ', ' shouldn', ' must ', ' better than ', ' worse than ',
      ' the best ', ' the worst ', ' en iyi(?:si)? ', ' en kotu', ' en guzel ', ' tavsiye', ' onerir', ' oner(?:im|iyorum) ', ' bi bak',
      ' bir bak', ' bak(?:abilirsin|malisin) ', ' dinle(?:melisin|yin|)? ', ' izle(?:melisin)? ', ' kesinlikle ', ' olmali ',
      ' gecer ', ' yaklasamaz', ' degil mi', ' daha iyi', ' recommend', ' worth ', ' you have to ', ' (?:i|u|you) (?:prefer|agree|disagree) ',
      ' gercek(?:tir)? $', ' dunyanin en ', ' the most ', ' en buyuk ',
    ].join('|')),
    meTR: / (?:ben|bende|benim|beni|bana|benden|bizim|biz|bize|bizde|ben de|kendim) /,
    meEN: / (?:i|i'm|im|i've|ive|i'd|i'll|my|me|mine|myself|we|our|us|we're) /,
    youTR: / (?:sen|seni|sana|senin|sende|senden|siz|size|sizin|sence) /,
    youEN: / (?:you|your|you're|youre|u|ur|yours|yourself|ya) /,
  };
  const ME_VERB = /^[a-z]{2,}(?:[iu]?yor(?:um|uz)|[iu]yom|[iu]yoz|(?:d|t)[iu][mk]|m[iu]st[iu][mk]|[aeiu]r[iu]m|[ae]bil[iu]r[iu]m|[ae]c[ae]g[iu]m|[iu]cem|[iu]cam|[ae]m[ae]d[iu]m)$/;
  const YOU_VERB = /^[a-z]{2,}(?:[iu]?yo(?:r)?s[iu]n|m[iu]s[iu]n|(?:d|t)[iu]n|[ae]bil[iu]rs[iu]n|[ae]c[ae]ks[iu]n|[iu]cen|s[iu]n[iu]z)$/;
  const PHOTO = / (?:foto\w*|fotograf\w*|photo\w*|pic|pics|picture\w*|selfie|pose|poz\w*|outfit|kiyafet\w*|gomle\w*|shirt|tshirt|etek\w*|scarf|atki\w*|sac\w*|hair|gulus\w*|smile|look|bakis\w*|burasi|burda|burada|here|this place|neresi|ayna\w*|mirror|kamera\w*|camera|arkada\w*|behind (?:you|u)|background|elindeki|in your hand|wearing|giy\w*|kostum\w*|tablo\w*|grafiti|graffiti|this pic|the pic|in this) /;

  function features(text, toks, lang) {
    const f = ' ' + fold(text).replace(/[“”"«»]/g, ' ').replace(/[^a-z0-9'?!>%:. \n-]/g, ' ').replace(/[.,]/g, ' . ').replace(/([?!:])/g, ' $1 ').replace(/\s+/g, ' ').trim() + ' ';
    const p = punctFeatures(text, toks);
    const words = toks.length;
    const folds = toks.map((t) => t.f);
    const meVerb = folds.some((w) => !EN_ALL.has(w) && ME_VERB.test(w));
    const youVerb = folds.some((w) => !EN_ALL.has(w) && YOU_VERB.test(w));
    const letters = (text.match(/\p{L}/gu) || []).length;
    return {
      text, f, words, chars: [...text].length, letters, lang,
      q: p.q, excl: p.excl, emoji: p.emoji, laugh: p.laugh,
      elong: /(\p{L})\1{2,}/u.test(text),
      me: RX.meTR.test(f) || RX.meEN.test(f) || meVerb,
      you: RX.youTR.test(f) || RX.youEN.test(f) || youVerb,
      question: p.q || RX.qParticle.test(f) || RX.whTR.test(f) && youVerb || / (?:hangisi|hangi|nedir|neresi|nerede|nerde|kimdi|ne)\s*[.]*\s*$/.test(f),
      wh: RX.whTR.test(f) || RX.whEN.test(f),
    };
  }

  // Ordered rules: the first rule that matches decides. `label` is what the UI shows.
  const STYLE_RULES = [
    { id: 'R1', style: 'R', label: 'No letters at all, or ≤ 2 words that are a greeting, laughter, an emoji or a stretched word ("SLAAYYY")',
      test: (x) => x.letters === 0 || x.words <= 2 && (RX.greet.test(x.f) || x.laugh.length > 0 || x.emoji.length > 0 || x.elong) },
    { id: 'R2', style: 'R', label: 'Starts with a greeting and has ≤ 4 words ("selam", "hey there")',
      test: (x) => x.words <= 4 && RX.greet.test(x.f) },
    { id: 'D1', style: 'D', label: 'Invitation pattern: "date", "let\'s", "wanna go/grab", "take you to", Turkish "-elim / -alım", "-sak … mı", "var mısın", "götüreyim", "birlikte … gidelim"',
      test: (x) => RX.invite.test(x.f) && !RX.inviteNot.test(x.f) },
    { id: 'F1', style: 'F', label: 'Fun-fact marker: "did you know", "fun fact", "biliyor muydun", "… kelimesi … geliyor", "comes from", "etymology"',
      test: (x) => RX.funfact.test(x.f) },
    { id: 'C1', style: 'C', label: 'Strong compliment word: vibe / energy / aura / slay / cute / gorgeous / "loved your" / tatlısın / yakışmış / "beni benden aldı" / "en iyi foto" / >>>',
      test: (x) => RX.complStrong.test(x.f) },
    { id: 'R3', style: 'R', label: '≤ 6 words, no question, and an evaluative reaction word ("riskli", "same", "aynen", "indeed", "green flag") or laughter/emoji/stretched letters',
      test: (x) => x.words <= 6 && !x.question && (RX.evalShort.test(x.f) || x.laugh.length > 0 || x.emoji.length > 0 && x.words <= 3 || x.elong) },
    { id: 'Q1', style: 'Q', label: 'A question ("?" or Turkish mı/mi/mu/mü particle) that addresses them (you/sen/-sın) or uses a question word, and ≤ 14 words',
      test: (x) => x.question && (x.you || x.wh) && x.words <= 14 },
    { id: 'Q2', style: 'Q', label: 'A short question (≤ 6 words) of any kind',
      test: (x) => x.question && x.words <= 6 },
    { id: 'O1', style: 'O', label: 'Opinion / recommendation marker: bence, I think, I bet, should, change my mind, overrated, "the best", "en iyi", tavsiye, öneririm, "bi bak", dinle',
      test: (x) => RX.opinion.test(x.f) && !x.question },
    { id: 'S1', style: 'S', label: 'Talks about self: I / my / ben / benim / bizim or a 1st-person verb (-yorum, -dım), without addressing them',
      test: (x) => x.me && !x.you && !x.question },
    { id: 'J1', style: 'J', label: 'Any remaining question (long, or not addressed to them): usually rhetorical, counted as joke / tease',
      test: (x) => x.question },
    { id: 'A1', style: 'A', label: '≤ 5 words, no question, no I/you: a bare answer such as a name, a dish, a title',
      test: (x) => x.words <= 5 && !x.me && !x.you },
    { id: 'J0', style: 'J', label: 'Everything else (default): a joke, tease or playful remark', test: () => true },
  ];
  function classifyStyle(text, toks, lang) {
    toks = toks || tokens(text);
    const x = features(text, toks, lang);
    for (const r of STYLE_RULES) if (r.test(x)) return { style: r.style, rule: r.id, x };
    return { style: 'J', rule: 'J0', x };
  }
  function classifyTarget(x, style) {
    if (style === 'C') return 'P';
    return PHOTO.test(x.f) ? 'P' : 'T';
  }

  // ------------------------------------------------------------------ topic lexicons (folded stems; "=" means exact word)
  const TOPIC_LEX = {
    fd: `yemek yemeg yiyel yedi yiyor kahve coffee cafe kafe espresso latte americano amerikano matcha cay= caylar tea= bira beer
      sarap wine raki= rakı kokteyl cocktail martini aperol spritz tekila tequila vodka viski whisk sut= sutu milk pasta= pastane cake
      kek= tatli= dessert sandvic sandwich burger bigmac mcdonald pizza doner kebap kebab kofte lahmacun borek ibor simit humus hummus
      tursu pickle sogan domates yumurta egg= eggs steak biftek pirzola rizotto risotto somon salmon midye pirinc rice ekmek bread
      sourdough bakery firin waffle kruvasan croissant cikolata chocolate dondurma ice= peynir cheese zeytin olive restoran restaurant
      lokanta meyhane taverna menu tarif recipe cook pisir mutfak kitchen food lezzet delicious tasty hungry kahvalti breakfast brunch
      dinner lunch algida starbuck birafab fici freddo limonata lemonade juice meze salgam ayran kahlua blanc icecek drink icki
      atistir snack fast= tuz= seker sugar baharat spice aci= vegan vejetaryen vegetarian`,
    mu: `muzik music sarki song konser concert gig band grup= grubu album playlist spotify dinle listen rock punk metal jazz caz
      techno tekno shoegaze synthwave darkwave postpunk indie pop= rap= hiphop dj= plak vinyl vinil gitar guitar davul drum baterist
      piyano piano singer sarkici solist vocal festival sahne stage beste compose melodi nota album= kpop opera senfoni symphony
      orkestra orchestra klasik= sound= ses= radyo radio`,
    ci: `istanbul ist= sehir sehri city cities metro marmaray metrobus otobus bus= tram train tren station istasyon durak vapur ferry
      feribot kadikoy besiktas taksim sishane galata karakoy uskudar levent sariyer cihangir nisantasi atasehir bagcilar kagithane
      celiktepe beyoglu fatih eminonu bogaz bosphorus semt mahalle neighborhood neighbourhood sokak street cadde avenue mimar
      architect bina building urban sehircilik harita map= maps ankara izmir konya isparta belediye trafik traffic walkable yurume
      yurud yuruy moda= bebek= kuzguncuk balat beykoz kilyos besiktas mecidiyekoy maslak sisli bakirkoy yenikapi aksaray avcilar`,
    tr: `travel seyahat tatil holiday vacation abroad yurtdisi yurt= erasmus paris avrupa europe lisbon lizbon berlin roma rome
      london londra amsterdam bruksel brussels belcika belgium netherlands hollanda japon japan misir egypt selanik thessaloniki
      atina athens yunanistan greece italya italy ispanya spain barselona barcelona mexico meksika airport havalimani havaalani ucak
      flight plane pasaport passport vize visa turist tourist otel hotel hostel country ulke ulkesi gezmek gezdim trip backpack
      interrail kuzey= guney= amerika america new= york almanya germany fransa france portekiz portugal viyana vienna prag prague
      budapeste budapest antalya bodrum kapadokya`,
    la: `dil= dili dilci diller language lingu ingilizce english fransizca french ispanyolca spanish almanca german italyanca
      yunanca greek rusca russian japonca arapca arabic esperanto ladino osmanlica latince kelime etymolog etimoloji speak aksan
      accent duolingo duo= ceviri translat grammar gramer fluent akici dutch flemenkce oui bonjour merci hola konusuyor konusabil`,
    sc: `okul school universite university uni= kampus campus ders class= lecture sinav exam midterm final= odev homework assignment
      bolum major hoca professor prof= ogrenci student mezun graduat lise high= kutuphane library boun bogazici odtu metu itu gsu
      msgsu bilgi= job= work= working calis sirket company office ofis patron boss coworker meslek kariyer career linkedin intern
      staj maas salary cv= analyst muhendis muh= engineer doktor chemistry kimya biyoloji biology research arastirma bilim science
      scientist akademi phd master tez= thesis isyeri is= isim=`,
    pc: `film movie cinema sinema dizi series sitcom netflix anime episode sezon season kitap book roman= novel yazar author fiction
      oyun game gaming minecraft wordle geoguess katan catan playstation steam internet reddit tumblr twitter instagram tiktok
      reels youtube meme shitpost skibidi sigma rizz influencer podcast chatgpt karakter character cizgi cartoon disney pixar marvel
      manga webtoon spotify= letterboxd goodreads siir poem poetry tiyatro theatre theater`,
    lo: `outfit kiyafet gomlek shirt tshirt etek skirt elbise dress ceket jacket kazak sweater scarf atki sapka hat= gozluk glasses
      sac= saci saclar hair makyaj makeup style stil tarz fashion thrift vintage aesthetic estetik giyin wear gotik gothic goth blonde
      sarisin esmer brunette tote canta ayakkabi shoes sneaker tattoo dovme piercing kostum costume look= looks overshirt`,
    da: `date dating hinge tinder bumble app= uygulama match eslesme eslest sevgili boyfriend girlfriend partner iliski relationship
      situationship flort aski= kiss single bekar crush flag toxic toksik ghost threesome sex seks gay lesbian queer cis= het= nonbinary
      binary erkekler kadinlar men= women performative masculine feminen bio= profil profile ilk= ex= evlen marry married wedding dugun`,
    hi: `tarih history historical tarihi osmanli ottoman imparator empire sultan kral king prens prince war savas devrim revolution
      soviet sovyet komunizm communism komunist sosyalizm sosyalist kapitalizm capitalism politika politics siyaset siyasi secim
      election voter akp chp emep parti= eylem protest miting rights feminizm feminist din= dini religion musevi jewish yahudi
      musluman muslim alevi hristiyan christian namaz muhafazakar seculer secular laik milliyetci nationalis irkci racis goc
      migrant multeci refugee toplum society sosyoloji sociology ekonomi economy enflasyon inflation churchill ataturk ideoloji
      antisemit kimlik identity homofob homophob lgbt spqr roma= yuzyil century antik ancient`,
  };
  const TOPIC_KEYS = Object.keys(TOPIC_LEX);
  const TOPIC_STEMS = {};
  for (const k of TOPIC_KEYS) TOPIC_STEMS[k] = W(TOPIC_LEX[k]).map((s) => (s.endsWith('=') ? { s: s.slice(0, -1), exact: true } : { s, exact: s.length < 4 }));
  // phrases on the folded text (multi-word cues)
  const TOPIC_PHRASE = { fd: / ice cream | fried ice /, sc: / high school /, tr: / new york | kuzey avrupa /, da: / red flag | green flag | first date | ilk date /, pc: / buz devri | rick and morty /, ci: / mimari gezi /, la: / oui oui | mon ami / };
  function classifyTopic(toks, ftext) {
    const score = {}, hits = [];
    for (const t of toks) {
      if (t.num || t.f.length < 2) continue;
      for (const k of TOPIC_KEYS) {
        for (const st of TOPIC_STEMS[k]) {
          if (st.exact ? t.f === st.s : t.f.startsWith(st.s)) { score[k] = (score[k] || 0) + 1; hits.push(t.f); break; }
        }
      }
    }
    for (const k in TOPIC_PHRASE) if (TOPIC_PHRASE[k].test(ftext)) { score[k] = (score[k] || 0) + 1.5; hits.push(k + ' phrase'); }
    let best = 'li', bs = 0;
    for (const k of TOPIC_KEYS) if ((score[k] || 0) > bs) { bs = score[k]; best = k; }
    return { topic: best, hits, score };
  }

  // ------------------------------------------------------------------ statistics
  function wilson(k, n, z) {
    z = z || 1.96;
    if (!n) return { rate: null, lo: null, hi: null };
    const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), r = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return { rate: p, lo: Math.max(0, (c - r) / d), hi: Math.min(1, (c + r) / d) };
  }
  function ranks(a) {
    const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const r = new Array(a.length);
    for (let i = 0; i < idx.length;) {
      let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  }
  function pearson(x, y) {
    const n = x.length; if (n < 3) return null;
    const mx = mean(x), my = mean(y);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
  }
  function normCdf(z) { // Abramowitz-Stegun
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = 0.3989423 * Math.exp(-z * z / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }
  function spearman(x, y) {
    const n = x.length;
    const rho = pearson(ranks(x), ranks(y));
    if (rho == null) return { rho: null, p: null, n };
    const t = rho * Math.sqrt((n - 2) / Math.max(1e-12, 1 - rho * rho));
    return { rho, p: 2 * (1 - normCdf(Math.abs(t))), n }; // normal approximation of the t statistic (fine for n > 30)
  }
  function kappa(pairs, keys) {
    const n = pairs.length; if (!n) return { acc: null, kappa: null, n: 0 };
    let agree = 0; const ra = {}, rb = {};
    for (const [a, b] of pairs) { if (a === b) agree++; ra[a] = (ra[a] || 0) + 1; rb[b] = (rb[b] || 0) + 1; }
    const po = agree / n;
    let pe = 0; for (const k of keys) pe += ((ra[k] || 0) / n) * ((rb[k] || 0) / n);
    return { acc: po, kappa: pe < 1 ? (po - pe) / (1 - pe) : null, n, agree };
  }

  // Weighted log-odds ratio with informative Dirichlet prior (Monroe, Colaresi & Quinn 2008), prior = pooled counts.
  const STOP = new Set([...TR_FUNC, ...EN_FUNC, ...W(`bi bu o da de ki mi mu ne ya ve the a an to of and in is it i u ur im ok okay ama cok
    gibi icin daha var yok degil sey bir en her biraz baya bence zaten simdi sonra ben sen biz siz onu bunu bana sana beni seni
    olan olarak oldu olur olsun diye dedi dedim tho lol also too just like got get yes no not one two yüzden şu`).map(fold)]);
  function docCounts(docs) { // docs: [String] -> {counts: Map(f->n), df: Map(f->ndocs), surface: Map(f->Map(s->n)), total}
    const counts = new Map(), df = new Map(), surface = new Map();
    let total = 0;
    for (const d of docs) {
      const seen = new Set();
      for (const t of tokens(d)) {
        if (t.num || t.f.length < 2) continue;
        let key = t.f;
        if (laughType(key)) key = '(laughter)';
        else if (STOP.has(key) || /^\d/.test(key)) continue;
        counts.set(key, (counts.get(key) || 0) + 1); total++;
        if (!seen.has(key)) { seen.add(key); df.set(key, (df.get(key) || 0) + 1); }
        let sm = surface.get(key); if (!sm) surface.set(key, (sm = new Map()));
        const s = key === '(laughter)' ? key : t.s; sm.set(s, (sm.get(s) || 0) + 1);
      }
    }
    return { counts, df, surface, total };
  }
  function logOdds(docsA, docsB, o) {
    o = o || {};
    const A = docCounts(docsA), B = docCounts(docsB);
    if (!A.total || !B.total) return { a: [], b: [] };
    const pooled = new Map(); for (const m of [A.counts, B.counts]) for (const [w, c] of m) pooled.set(w, (pooled.get(w) || 0) + c);
    const ptot = A.total + B.total, a0 = o.a0 || Math.min(ptot, 500);
    const rows = [];
    for (const [w, c] of pooled) {
      const docs = (A.df.get(w) || 0) + (B.df.get(w) || 0);
      if (c < (o.minCount || 3) || docs < 2) continue;
      const aw = a0 * c / ptot, ya = A.counts.get(w) || 0, yb = B.counts.get(w) || 0;
      const d = Math.log((ya + aw) / (A.total + a0 - ya - aw)) - Math.log((yb + aw) / (B.total + a0 - yb - aw));
      const z = d / Math.sqrt(1 / (ya + aw) + 1 / (yb + aw));
      const sm = new Map(); for (const S of [A, B]) { const m = S.surface.get(w); if (m) for (const [s, n] of m) sm.set(s, (sm.get(s) || 0) + n); }
      const word = [...sm.entries()].sort((x, y) => y[1] - x[1])[0][0];
      rows.push({ word, key: w, z, na: ya, nb: yb, docs, docsA: A.df.get(w) || 0, docsB: B.df.get(w) || 0 });
    }
    const k = o.k || 15;
    return {
      a: rows.filter((r) => r.z > 1.0).sort((x, y) => y.z - x.z).slice(0, k),
      b: rows.filter((r) => r.z < -1.0).sort((x, y) => x.z - y.z).slice(0, k),
      totalA: A.total, totalB: B.total,
    };
  }

  // ------------------------------------------------------------------ near-duplicate clustering
  function normForDup(s) { return fold(s).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function trigrams(s) {
    const t = ' ' + s + ' ', out = new Set();
    for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
    return out;
  }
  function clusterDup(texts, threshold) {
    const n = texts.length, parent = texts.map((_, i) => i);
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const norm = texts.map(normForDup), grams = norm.map(trigrams), sizes = grams.map((g) => g.size);
    const order = texts.map((_, i) => i).filter((i) => norm[i].length >= 8).sort((a, b) => sizes[a] - sizes[b]);
    const limit = Math.min(order.length, 6000);
    for (let x = 0; x < limit; x++) {
      const i = order[x];
      for (let y = x + 1; y < limit; y++) {
        const j = order[y];
        if (sizes[i] < threshold * sizes[j]) break; // Jaccard ≤ |small|/|large|
        let inter = 0; for (const g of grams[i]) if (grams[j].has(g)) inter++;
        const jac = inter / (sizes[i] + sizes[j] - inter);
        if (jac >= threshold) { const a = find(i), b = find(j); if (a !== b) parent[a] = b; }
      }
    }
    const groups = new Map();
    for (let i = 0; i < n; i++) { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); }
    return [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
  }

  // ------------------------------------------------------------------ handoff (moving off the app)
  const HANDOFF = [
    ['Instagram', /\b(?:insta\w*|ig|igden|instagram\w*)\b/],
    ['WhatsApp / phone', /\b(?:whatsapp\w*|wp|wpden|wapp|numara\w*|number|phone|tel|telefon\w*|telegram\w*|signal)\b/],
    ['Snapchat / other', /\b(?:snap\w*|discord\w*|twitter\w*|tiktok\w*)\b/],
  ];
  function handoffKind(text) {
    const digits = (text.replace(/[\s\-().]/g, '').match(/\+?\d{10,13}/) || [])[0];
    if (digits) return 'phone number';
    if (/(?:^|\s)@[a-z0-9_.]{3,}/i.test(text)) return '@handle';
    const f = fold(text);
    for (const [k, re] of HANDOFF) if (re.test(f)) return k;
    return null;
  }

  // ------------------------------------------------------------------ comments
  function commentsCompute(D, N) {
    const sent = D.sent || [], comments = D.comments || [], swipes = D.swipes || [];
    // decision time: gap to the previous swipe in the same session (session breaks at 10-min gaps; <0.5 s ignored)
    const dtByMs = new Map();
    const dts = { L: [], R: [], S: [], C: [] };
    for (let i = 1; i < swipes.length; i++) {
      const g = (swipes[i].ms - swipes[i - 1].ms) / 1000;
      if (g > 600 || g < 0.5) continue;
      const s = swipes[i];
      if (s.a !== 'S') dtByMs.set(s.ms + ':' + (s.comment || ''), g);
      if (s.a === 'S') dts.S.push(g); else if ((s.comment || '').trim()) dts.C.push(g); else dts.L.push(g);
    }
    const out = [];
    for (let i = 0; i < comments.length; i++) {
      const c = comments[i], text = String(c.comment || '').trim();
      const toks = tokens(text);
      const L = detectLang(text, toks);
      const st = classifyStyle(text, toks, L.lang);
      const tp = classifyTopic(toks, st.x.f);
      out.push({
        idx: c.idx != null ? c.idx : i, ms: c.ms, kind: c.kind || 'like', month: c.month, date: c.date, text,
        chars: [...text].length, words: toks.length, lang: L.lang, ascii: L.lang === 'ASCII Turkish', wit: L.wit || 0, properDiac: L.properDiac || 0,
        style: st.style, styleRule: st.rule, target: classifyTarget(st.x, st.style), topic: tp.topic, topicHits: tp.hits,
        q: st.x.q, qLike: st.x.question, excl: st.x.excl, emoji: st.x.emoji, laugh: st.x.laugh,
        dt: dtByMs.has(c.ms + ':' + (c.comment || '')) ? dtByMs.get(c.ms + ':' + (c.comment || '')) : null,
        chat: null, link: null, cluster: null,
      });
    }
    N.comments = out;

    // rate
    const likes = (D.likes || []).length, roses = (D.roses || []).length;
    const byM = new Map();
    for (const s of sent) { const m = s.month; if (!byM.has(m)) byM.set(m, { month: m, sent: 0, comments: 0 }); const o = byM.get(m); o.sent++; if ((s.comment || '').trim()) o.comments++; }
    const byMonth = [...byM.values()].sort((a, b) => (a.month < b.month ? -1 : 1)).map((o) => Object.assign(o, { rate: o.sent ? o.comments / o.sent : null }));
    const lc = (D.likes || []).filter((x) => (x.comment || '').trim()).length, rc = (D.roses || []).filter((x) => (x.comment || '').trim()).length;
    N.rate = { likes, roses, sent: sent.length, withComment: out.length, rate: sent.length ? out.length / sent.length : null,
      likeRate: likes ? lc / likes : null, roseRate: roses ? rc / roses : null, byMonth };

    // effort
    const chars = out.map((c) => c.chars), words = out.map((c) => c.words);
    const pts = out.filter((c) => c.dt != null).map((c) => ({ x: c.chars, y: c.dt, idx: c.idx }));
    const sp = spearman(pts.map((p) => p.x), pts.map((p) => p.y));
    N.effort = { chars, words, medianChars: median(chars), medianWords: median(words), meanChars: mean(chars), meanWords: mean(words),
      sweet: out.length ? out.filter((c) => c.chars >= 40 && c.chars <= 60).length / out.length : null,
      decision: { points: pts, rho: sp.rho, p: sp.p, n: sp.n, medComment: median(dts.C), medPlain: median(dts.L), medSkip: median(dts.S),
        nComment: dts.C.length, nPlain: dts.L.length, nSkip: dts.S.length } };

    // reuse
    const thr = 0.5;
    const groups = clusterDup(out.map((c) => c.text), thr);
    const clusters = groups.map((g, k) => {
      g.sort((a, b) => out[a].ms - out[b].ms);
      for (const i of g) out[i].cluster = k;
      return { id: k, size: g.length, members: g.map((i) => out[i].idx), rep: out[g[0]].text,
        first: out[g[0]].ms, last: out[g[g.length - 1]].ms, spanDays: (out[g[g.length - 1]].ms - out[g[0]].ms) / 86400000 };
    });
    const inC = clusters.reduce((s, c) => s + c.size, 0);
    N.reuse = { clusters, nInClusters: inC, share: out.length ? inC / out.length : null, threshold: thr, nLines: clusters.length };

    // counts
    N.styles = { counts: countBy(out, (c) => c.style), rules: STYLE_RULES.map((r) => ({ id: r.id, style: r.style, label: r.label })),
      byRule: countBy(out, (c) => c.styleRule) };
    N.topics = { counts: countBy(out, (c) => c.topic) };
    N.targets = { counts: countBy(out, (c) => c.target) };
  }

  // link chats to likes: first message ≤ 10 min after a like (likely a like-back), plus hand links
  function linkChats(D, N) {
    const sent = D.sent || [], chats = D.chats || [];
    const byIdx = new Map(N.comments.map((c) => [c.idx, c]));
    const commentByMs = new Map(N.comments.map((c) => [c.ms, c]));
    const links = []; // {chat, likeMs, commented, how}
    for (const ch of chats) {
      if (!ch.msgs || !ch.msgs.length) continue;
      const f = ch.msgs[0].ms;
      let best = null;
      for (let i = sent.length - 1; i >= 0; i--) { const s = sent[i]; if (s.ms > f) continue; if (f - s.ms > 600000) break; best = s; break; }
      if (best) {
        const c = commentByMs.get(best.ms);
        links.push({ chat: ch.n, likeMs: best.ms, commented: !!c, how: 'time', gap: (f - best.ms) / 1000 });
        if (c && c.chat == null) { c.chat = ch.n; c.link = 'time'; }
      }
    }
    let usedHand = false;
    const L = D.labels;
    if (L && Array.isArray(L.items)) {
      const byMs = new Map(N.comments.map((c) => [c.ms, c]));
      for (const it of L.items) {
        if (it.chat == null) continue;
        const c = byMs.get(it.ms); if (!c) continue;
        usedHand = true;
        if (c.chat == null) { c.chat = it.chat; c.link = 'hand'; }
      }
    }
    // conversion tables
    const row = (key, label, arr) => { const k = arr.filter((c) => c.chat != null).length; return Object.assign({ key, label, n: arr.length, k }, wilson(k, arr.length)); };
    const C = N.comments;
    const nComLinkTime = links.filter((l) => l.commented).length;
    const plainLikes = sent.filter((s) => !(s.comment || '').trim());
    const plainLinked = links.filter((l) => !l.commented).length;
    N.conversion = {
      nChats: chats.length, nLinkedTime: links.length, nLinkedComment: C.filter((c) => c.chat != null).length,
      nLinkedCommentTime: nComLinkTime, nLinkedHand: C.filter((c) => c.link === 'hand').length, usedHand,
      comment: row('comment', 'with comment', C), plain: Object.assign({ key: 'plain', label: 'no comment', n: plainLikes.length, k: plainLinked }, wilson(plainLinked, plainLikes.length)),
      byStyle: Object.keys(STYLE).map((k) => row(k, STYLE_SHORT[k], C.filter((c) => c.style === k))).filter((r) => r.n),
      byTopic: Object.keys(TOPIC).map((k) => row(k, TOPIC[k], C.filter((c) => c.topic === k))).filter((r) => r.n),
      byLang: LANGS.map((k) => row(k, k, C.filter((c) => c.lang === k))).filter((r) => r.n),
      byTarget: Object.keys(TARGET).map((k) => row(k, TARGET[k], C.filter((c) => c.target === k))).filter((r) => r.n),
      links,
    };
    void byIdx;
  }

  function punctSummary(items) {
    const n = items.length;
    const r = (k) => (n ? items.filter(k).length / n : null);
    return { n, q: items.filter((x) => x.q).length, qLike: items.filter((x) => x.qLike).length, qLikeRate: r((x) => x.qLike), excl: items.filter((x) => x.excl).length,
      emoji: items.filter((x) => x.emoji.length).length, laugh: items.filter((x) => x.laugh.length).length,
      qRate: r((x) => x.q), exclRate: r((x) => x.excl), emojiRate: r((x) => x.emoji.length), laughRate: r((x) => x.laugh.length) };
  }
  function vocab(items) {
    const lt = {}, em = {};
    for (const x of items) { for (const l of x.laugh) lt[l] = (lt[l] || 0) + 1; for (const e of x.emoji) em[e] = (em[e] || 0) + 1; }
    return { types: Object.entries(lt).map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n),
      emoji: Object.entries(em).map(([e, n]) => ({ e, n })).sort((a, b) => b.n - a.n).slice(0, 20) };
  }
  function diacSummary(items) {
    let proper = 0, dropped = 0;
    for (const x of items) { proper += x.properDiac || 0; dropped += x.wit || 0; }
    const need = proper + dropped;
    return { need, proper, dropped, rate: need ? dropped / need : null };
  }

  // ------------------------------------------------------------------ texting (sent messages only)
  // T = { nMsgs, nText, nEmpty, nChats, words, chars, medianWords, meanWords, medianChars, perChat:[n], medianPerChat, meanPerChat,
  //       questions:{…punct}, bursts:{sizes, hist:[{label,value}], nTurns, multiShare, meanSize, maxSize},
  //       decay:{byPos:[{label,n,mean,median}], byDay:[…]}, lang:{counts, chats:[{chat,dominant,counts,switches}], nSwitchChats,
  //       nBilingual, examples:[{chat, from, to, before, after, ms}]}, last:{n, nDead, lastQ, lastQRate, overallQRate, lastMultiRate, ci},
  //       handoff:{items:[{chat,pos,total,rel,kind,ms,text}], nChats, medianPos, medianRel, lastShare, eligible},
  //       vocab, chats:[{chat, n, medianWords, lang, switched, handoff, lastQ, first, last, days}], distinct:{earlyLate}, quote }
  function textingCompute(D, N) {
    const chats = (D.chats || []).filter((c) => c.msgs && c.msgs.length);
    const all = [];
    const chatRows = [];
    let lastAll = 0;
    for (const ch of chats) for (const m of ch.msgs) if (m.ms > lastAll) lastAll = m.ms;
    let exportEnd = lastAll;
    for (const k of ['swipes', 'requests']) { const a = D[k]; if (a && a.length) exportEnd = Math.max(exportEnd, a[a.length - 1].ms); }
    for (const ch of chats) {
      const msgs = [];
      ch.msgs.forEach((m, i) => {
        const text = String(m.text || '').trim();
        const toks = tokens(text);
        const L = text ? detectLang(text, toks) : { lang: 'No words' };
        const p = punctFeatures(text, toks);
        const o = { chat: ch.n, pos: i + 1, ms: m.ms, text, empty: !text, voice: !!m.voice, quote: !!m.quote,
          words: toks.length, chars: [...text].length, lang: L.lang, wit: L.wit || 0, properDiac: L.properDiac || 0,
          q: p.q, qLike: text ? features(text, toks, L.lang).question : false, excl: p.excl, emoji: p.emoji, laugh: p.laugh, day: Math.floor((m.ms - ch.msgs[0].ms) / 86400000), handoff: text ? handoffKind(text) : null };
        msgs.push(o); all.push(o);
      });
      chatRows.push({ ch, msgs });
    }
    const text = all.filter((m) => !m.empty);
    const words = text.map((m) => m.words), chars = text.map((m) => m.chars);
    const perChat = chatRows.map((r) => r.msgs.length);
    const T = { nMsgs: all.length, nText: text.length, nEmpty: all.length - text.length, nVoice: all.filter((m) => m.voice).length,
      nQuote: all.filter((m) => m.quote).length, nChats: chatRows.length, words, chars, medianWords: median(words), meanWords: mean(words),
      medianChars: median(chars), perChat, medianPerChat: median(perChat), meanPerChat: mean(perChat),
      singleShare: perChat.length ? perChat.filter((n) => n === 1).length / perChat.length : null };
    T.questions = punctSummary(text);
    T.vocab = vocab(text);
    T.diacritics = diacSummary(text);

    // bursts: consecutive messages ≤ 2 min apart in one chat = one turn
    const sizes = [];
    const turnsByChat = new Map();
    for (const { ch, msgs } of chatRows) {
      const turns = [];
      let cur = [msgs[0]];
      for (let i = 1; i < msgs.length; i++) {
        if (msgs[i].ms - msgs[i - 1].ms <= 120000) cur.push(msgs[i]); else { turns.push(cur); cur = [msgs[i]]; }
      }
      turns.push(cur);
      turnsByChat.set(ch.n, turns);
      for (const t of turns) sizes.push(t.length);
    }
    const hb = [1, 2, 3, 4, 5].map((k) => ({ label: k === 5 ? '5+' : String(k), value: sizes.filter((s) => (k === 5 ? s >= 5 : s === k)).length }));
    T.bursts = { sizes, hist: hb, nTurns: sizes.length, multiShare: sizes.length ? sizes.filter((s) => s > 1).length / sizes.length : null,
      meanSize: mean(sizes), maxSize: sizes.length ? Math.max(...sizes) : null,
      msgsInMulti: sizes.length ? sizes.filter((s) => s > 1).reduce((a, b) => a + b, 0) / Math.max(1, sizes.reduce((a, b) => a + b, 0)) : null };

    // effort decay
    const bucket = (arr, defs) => defs.map(([label, f]) => { const xs = arr.filter(f).map((m) => m.words); return { label, n: xs.length, mean: mean(xs), median: median(xs) }; });
    T.decay = {
      byPos: bucket(text, [['1st', (m) => m.pos === 1], ['2nd–5th', (m) => m.pos >= 2 && m.pos <= 5], ['6th–20th', (m) => m.pos >= 6 && m.pos <= 20], ['21st+', (m) => m.pos >= 21]]),
      byDay: bucket(text, [['day 1', (m) => m.day === 0], ['day 2', (m) => m.day === 1], ['days 3–7', (m) => m.day >= 2 && m.day <= 6], ['after a week', (m) => m.day >= 7]]),
    };
    const ppts = text.map((m) => m.pos), pw = text.map((m) => m.words);
    T.decay.spearman = spearman(ppts, pw);

    // languages & code-switching
    const langOf = (l) => (isTurkishLang(l) ? 'TR' : l === 'English' ? 'EN' : l === 'Mixed' ? 'MIX' : null);
    T.lang = { counts: countBy(text, (m) => m.lang), chats: [], nSwitchChats: 0, nBilingual: 0, examples: [], nSwitches: 0 };
    for (const { ch, msgs } of chatRows) {
      const cl = {};
      let prev = null, sw = 0;
      for (const m of msgs) {
        const k = langOf(m.lang); if (!k) continue;
        cl[k] = (cl[k] || 0) + 1;
        if (k === 'MIX') continue;
        if (prev && prev.k !== k) {
          sw++;
          if (T.lang.examples.length < 40) T.lang.examples.push({ chat: ch.n, from: prev.k, to: k, before: prev.m.text, after: m.text, ms: m.ms, pos: m.pos });
        }
        prev = { k, m };
      }
      const dom = Object.keys(cl).sort((a, b) => cl[b] - cl[a])[0] || null;
      const bil = (cl.TR || 0) >= 2 && (cl.EN || 0) >= 2;
      T.lang.chats.push({ chat: ch.n, dominant: dom, counts: cl, switches: sw, bilingual: bil });
      if (sw) T.lang.nSwitchChats++;
      if (bil) T.lang.nBilingual++;
      T.lang.nSwitches += sw;
    }
    T.lang.chatsByDominant = countBy(T.lang.chats.filter((c) => c.dominant), (c) => c.dominant);

    // last words: was your last message a question? (chats quiet for 14+ days before the export end)
    const dead = chatRows.filter((r) => exportEnd - r.msgs[r.msgs.length - 1].ms > 14 * 86400000);
    const lastQ = dead.filter((r) => r.msgs[r.msgs.length - 1].q).length;
    const lastQL = dead.filter((r) => r.msgs[r.msgs.length - 1].qLike).length;
    const lastTurnMulti = dead.filter((r) => { const t = turnsByChat.get(r.ch.n); return t[t.length - 1].length > 1; }).length;
    const nonLast = text.filter((m) => { const r = chatRows.find((x) => x.ch.n === m.chat); return m.pos !== r.msgs.length; });
    T.last = { nDead: dead.length, lastQ, ...wilson(lastQ, dead.length), overallQRate: nonLast.length ? nonLast.filter((m) => m.q).length / nonLast.length : null,
      lastQLike: lastQL, lastQLikeRate: dead.length ? lastQL / dead.length : null, overallQLikeRate: nonLast.length ? nonLast.filter((m) => m.qLike).length / nonLast.length : null,
      lastMulti: lastTurnMulti, lastMultiRate: dead.length ? lastTurnMulti / dead.length : null, multiShare: T.bursts.multiShare,
      exportEnd, nShort: dead.filter((r) => r.msgs.length <= 2).length };

    // handoff
    const hand = [];
    for (const { ch, msgs } of chatRows) {
      const m = msgs.find((x) => x.handoff);
      if (m) hand.push({ chat: ch.n, pos: m.pos, total: msgs.length, rel: msgs.length > 1 ? (m.pos - 1) / (msgs.length - 1) : 1, kind: m.handoff, ms: m.ms, text: m.text, fromEnd: msgs.length - m.pos });
    }
    const elig = chatRows.filter((r) => r.msgs.length >= 4).length;
    T.handoff = { items: hand, nChats: hand.length, eligible: elig, share: chatRows.length ? hand.length / chatRows.length : null,
      shareEligible: elig ? hand.filter((h) => h.total >= 4).length / elig : null,
      medianPos: median(hand.map((h) => h.pos)), medianRel: median(hand.map((h) => h.rel)),
      lastShare: hand.length ? hand.filter((h) => h.fromEnd <= 2).length / hand.length : null, kinds: countBy(hand, (h) => h.kind) };

    T.chats = chatRows.map(({ ch, msgs }) => {
      const tx = msgs.filter((m) => !m.empty);
      const lc = T.lang.chats.find((c) => c.chat === ch.n);
      const h = hand.find((x) => x.chat === ch.n);
      return { chat: ch.n, n: msgs.length, medianWords: median(tx.map((m) => m.words)), lang: lc && lc.dominant, switches: lc ? lc.switches : 0,
        handoff: h ? h.pos : null, lastQ: msgs[msgs.length - 1].q, first: msgs[0].ms, last: msgs[msgs.length - 1].ms,
        days: (msgs[msgs.length - 1].ms - msgs[0].ms) / 86400000, dead: exportEnd - msgs[msgs.length - 1].ms > 14 * 86400000,
        bursts: (turnsByChat.get(ch.n) || []).length };
    });

    // distinctive words early (first 5 of yours) vs late (from 6th on)
    const early = text.filter((m) => m.pos <= 5).map((m) => m.text), late = text.filter((m) => m.pos > 5).map((m) => m.text);
    T.distinct = { earlyLate: Object.assign(logOdds(early, late, { k: 12 }), { aName: 'first 5 messages', bName: 'later messages', nA: early.length, nB: late.length,
      docsA: early, docsB: late }) };
    T.all = text;
    N.texting = T;
  }

  // ------------------------------------------------------------------ validation against hand labels
  function normLang(s) {
    s = String(s || '').toLowerCase();
    if (/greek/.test(s) && /turk/.test(s)) return 'Greek-script Turkish';
    if (/mix|\+/.test(s)) return 'Mixed';
    if (/emoji|sound|song/.test(s)) return 'No words';
    if (/^turk/.test(s)) return 'Turkish';
    if (/^english/.test(s)) return 'English';
    return 'Other language';
  }
  function confusion(pairs, keys) {
    const m = keys.map(() => keys.map(() => 0));
    for (const [h, a] of pairs) { const i = keys.indexOf(h), j = keys.indexOf(a); if (i >= 0 && j >= 0) m[i][j]++; }
    return m;
  }
  function perClass(pairs, keys) {
    return keys.map((k) => {
      const tp = pairs.filter(([h, a]) => h === k && a === k).length;
      const nh = pairs.filter(([h]) => h === k).length, na = pairs.filter(([, a]) => a === k).length;
      return { k, nHand: nh, nAuto: na, tp, precision: na ? tp / na : null, recall: nh ? tp / nh : null };
    });
  }
  function validate(N, labels) {
    if (!labels || !Array.isArray(labels.items) || !N || !N.comments) return null;
    const byMs = new Map(N.comments.map((c) => [c.ms, c]));
    const matched = [];
    for (const it of labels.items) { const c = byMs.get(it.ms); if (c) matched.push({ it, c }); }
    if (!matched.length) return { n: 0, nItems: labels.items.length };
    const SK = Object.keys(STYLE), TK = Object.keys(TOPIC);
    const sp = matched.filter((m) => m.it.style).map((m) => [m.it.style, m.c.style]);
    const tp = matched.filter((m) => m.it.topic).map((m) => [m.it.topic, m.c.topic]);
    const gp = matched.filter((m) => m.it.target === 'P' || m.it.target === 'T').map((m) => [m.it.target, m.c.target]);
    const lp = matched.filter((m) => m.it.lang).map((m) => [normLang(m.it.lang), m.c.lang === 'ASCII Turkish' ? 'Turkish' : m.c.lang]);
    const LK = ['Turkish', 'English', 'Mixed', 'Greek-script Turkish', 'Other language', 'Unclear', 'No words'];
    // majority-class baseline: what you would get by always guessing the most common hand label
    const base = (pairs) => { const c = countBy(pairs, (p) => p[0]); const top = Object.keys(c).sort((a, b) => c[b] - c[a])[0]; return { label: top, acc: pairs.length ? c[top] / pairs.length : null }; };
    const dis = matched.filter((m) => m.it.style && m.it.style !== m.c.style).map((m) => ({ idx: m.c.idx, text: m.c.text, hand: m.it.style, auto: m.c.style, rule: m.c.styleRule, topicHand: m.it.topic, topicAuto: m.c.topic }));
    // repeats: hand "repeat" groups vs automatic clusters (pairwise)
    let rep = null;
    const groups = matched.filter((m) => m.it.repeat);
    if (groups.length) {
      let tpP = 0, fn = 0, fp = 0;
      for (let i = 0; i < matched.length; i++) for (let j = i + 1; j < matched.length; j++) {
        const hs = matched[i].it.repeat && matched[i].it.repeat === matched[j].it.repeat;
        const as = matched[i].c.cluster != null && matched[i].c.cluster === matched[j].c.cluster;
        if (hs && as) tpP++; else if (hs) fn++; else if (as) fp++;
      }
      rep = { pairsHand: tpP + fn, pairsAuto: tpP + fp, pairsBoth: tpP, recall: tpP + fn ? tpP / (tpP + fn) : null, precision: tpP + fp ? tpP / (tpP + fp) : null };
    }
    return {
      n: matched.length, nItems: labels.items.length, author: labels.author || null,
      style: Object.assign(kappa(sp, SK), { keys: SK, matrix: confusion(sp, SK), perClass: perClass(sp, SK), baseline: base(sp) }),
      topic: Object.assign(kappa(tp, TK), { keys: TK, matrix: confusion(tp, TK), perClass: perClass(tp, TK), baseline: base(tp) }),
      target: Object.assign(kappa(gp, ['P', 'T']), { keys: ['P', 'T'], matrix: confusion(gp, ['P', 'T']), baseline: base(gp) }),
      lang: Object.assign(kappa(lp, LK), { keys: LK, matrix: confusion(lp, LK), perClass: perClass(lp, LK), baseline: base(lp) }),
      disagreements: dis, repeats: rep,
      handStyle: Object.fromEntries(matched.map((m) => [m.c.idx, m.it.style])),
      topConfusions: Object.entries(countBy(dis, (d) => d.hand + '>' + d.auto)).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => ({ hand: k[0], auto: k[2], n })),
    };
  }

  // ------------------------------------------------------------------ main
  function compute(D) {
    D = D || {};
    const N = { taxonomy: { style: STYLE, styleShort: STYLE_SHORT, topic: TOPIC, target: TARGET, langs: LANGS } };
    commentsCompute(D, N);
    linkChats(D, N);
    textingCompute(D, N);
    const C = N.comments, T = N.texting;
    N.empty = { comments: C.length === 0, messages: T.nText === 0 };
    N.lang = { comments: { counts: countBy(C, (c) => c.lang), n: C.length }, messages: { counts: T.lang.counts, n: T.nText },
      diacritics: { comments: diacSummary(C), messages: T.diacritics } };
    N.punct = { comments: punctSummary(C), messages: T.questions, paper: { q: 0.37, excl: 0.21 } };
    const vc = vocab(C);
    N.laughter = { comments: { types: vc.types }, messages: { types: T.vocab.types } };
    N.emoji = { comments: vc.emoji, messages: T.vocab.emoji };
    // distinctive words
    const cv = logOdds(C.map((c) => c.text), T.all.map((m) => m.text), { k: 15 });
    N.distinct = { commentsVsMessages: Object.assign(cv, { aName: 'like comments', bName: 'chat messages', docsA: C.map((c) => c.text), docsB: T.all.map((m) => m.text) }) };
    const conv = C.filter((c) => c.chat != null);
    N.distinct.convertedVsNot = conv.length >= 8 ? Object.assign(logOdds(conv.map((c) => c.text), C.filter((c) => c.chat == null).map((c) => c.text), { k: 10, minCount: 2 }),
      { aName: 'comments that became chats', bName: 'the rest', docsA: conv.map((c) => c.text), docsB: C.filter((c) => c.chat == null).map((c) => c.text) }) : null;
    N.validation = D.labels ? validate(N, D.labels) : null;
    return N;
  }

  HA.nlp = {
    compute, validate,
    // exposed for tests and for the method notes in the views
    tokens, fold, lowerTR, detectLang, classifyStyle, classifyTopic, laughType, handoffKind, greekToLatin, logOdds, spearman, wilson, kappa,
    clusterDup, STYLE, STYLE_SHORT, TOPIC, TARGET, LANGS, STYLE_RULES, TR_SUFFIX: TR_SUFFIX.map((s) => s[1]), TOPIC_LEX,
    lexiconSizes: () => ({ trFunc: TR_FUNC.size, trStems: TR_STEMS_F.length, enFunc: EN_FUNC.size, diacritic: DIAC_EXACT.size + DIAC_STEM.length,
      topics: Object.fromEntries(TOPIC_KEYS.map((k) => [k, TOPIC_STEMS[k].length])) }),
  };
})();

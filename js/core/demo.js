/* HA.demo — synthetic Hinge export for demos and tests. Deterministic (seeded). Person: "Demo", 21, student, Istanbul.
   HA.demo.files() -> { 'match_likes/match_likes.csv': String, ..., 'user_media/<id>.jpg': Uint8Array }
   Every value is invented; no real people, emails, phone numbers or public IPs (10.x, 198.51.100.x, 203.0.113.x). */
(function () {
  const HA = window.HA = window.HA || {};

  // ---------- random helpers ----------
  function rng(seed) { let a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  let R = rng(20261210);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
  const pick = a => a[Math.floor(R() * a.length)];
  const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
  const lognorm = (med, s) => Math.exp(Math.log(med) + s * gauss());
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const wpick = w => { let x = R() * w.reduce((s, v) => s + v, 0); for (let i = 0; i < w.length; i++) { x -= w[i]; if (x < 0) return i; } return w.length - 1; };

  const H = 3600e3, D = 86400e3, TZ = 3 * H;                       // Europe/Istanbul = UTC+3 all year since 2016
  const START = Date.UTC(2025, 9, 6), DAYS = 365;
  const iso = ms => new Date(ms).toISOString();
  const jit = ms => R() < 0.35 ? Math.floor(ms / 1000) * 1000 : Math.round(ms);  // real exports mix .000 and real ms
  function csv(header, rows) {
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    return [header.map(q).join(',')].concat(rows.map(r => header.map(h => q(Array.isArray(r) ? r[header.indexOf(h)] : r[h])).join(','))).join('\n') + '\n';
  }

  // ---------- comment templates (Turkish with and without diacritics, English, mixed) ----------
  const TR = [
    "Bu fotoğraftaki kedi senden daha çok poz veriyor, rekabet var burada", "En iyi simit nerede? Cevabın tüm kaderimizi belirleyecek", "Kadıköy mü Beşiktaş mı, dürüst ol",
    "Bu kahve yerini tahmin edebilirim, Moda mı?", "Evde çay demlemeyi bilmeyen biriyle konuşamam, sen biliyorsun değil mi?", "Pazar günü Karaköy'de kahve içelim mi?",
    "Gülüşün çok güzel, bunu söylemeden geçemedim", "Bu kitabı ben de bitiremedim, spoiler vermeden söyle sonu nasıl", "Vapurda martıya simit vermek suç mu sence?",
    "Metrobüste ayakta uyuyabilen biriyim, kendi rekorum 14 durak", "Ders çalışacağım diye kütüphaneye gidip sadece kahve içenlerdenim", "Seninle Çiçek Pasajı'nda bira içmeye varım",
    "Hangi şarkıyı repeat'e aldın bu hafta? Benimki hâlâ aynı", "Fotoğraftaki yer neresi? Bayıldım", "Tavuk döner mi et döner mi? Bu bir ilişki testi",
    "Bu kadar iyi film zevki olan biri nasıl single kalır, anlamadım", "Sınav haftasında bile Hinge açıyorsam bil ki ciddiyim", "Sence Boğaz'da yürümek romantik mi yoksa sadece soğuk mu?",
    "Çay mı kahve mi? Cevap vermezsen unmatch", "Bu saçlarla Instagram'da fenomen olmamışsın, şaşırdım", "Kedim seni onayladı, sıra bende",
    "Üsküdar'dan Kuzguncuk'a yürüyelim, yolda lokum yeriz", "En sevdiğin Türk filmi hangisi? Benimki Eşkıya", "Bisikletle Heybeliada turu yapalım mı bir gün?",
    "Sabah 8 dersine gitmek için hayatımın aşkından vazgeçerim, sen?", "Bu playlist'i bana da gönder lütfen", "Kuru fasulye pilav ayrı bir ibadet, aynı fikirde miyiz?",
    "Tiyatroya gitmeyi seviyorsan haftaya bir oyun var, haberin olsun", "Matematik mühendisliği mi okuyorsun? Bana integral anlat da uyuyayım", "Seni ders çıkışı Beyazıt'ta bir çaya bekliyorum",
    "Yağmurda şemsiyesiz yürüyen birini görmek güzel, aynı mahalledeniz herhalde", "Bu kadar iyi gülümseyen biri nasıl bu kadar ciddi poz verir",
    // ASCII Turkish (no diacritics)
    "Bu fotograf cok guzel, nerede cekildi?", "Cay mi kahve mi, bu cok onemli bir soru", "Hafta sonu bir kahve icmeye ne dersin?", "Kedinin adi ne? Ciddi soruyorum",
    "Sinav haftasi bitince bira icelim mi", "Sence Kadikoy'de en iyi dondurma nerede?", "Gulusun cok sirin, bunu soylemem lazimdi", "Ben de erik tursusu severim, ortak noktamiz bulundu",
    "Muzik zevkin cok iyi, hangi konserdeydin?", "Istanbul'da hangi semtte yasiyorsun? Ben Kurtulus'ta", "Bu kitabi bitiremedim ama kapagi cok guzel",
    "Kahvalti sever misin? Cunku Cihangir'de bir yer biliyorum", "Seninle sahilde yuruyup simit yemek istiyorum, sade ve net", "Fotograftaki kopek cok tatli, adi ne?",
    "Ayni bolumde okusak kesin ders calisirdik, ya da calismazdik", "Bugun hava cok guzel, sen de dis tarafta misin?", "Dolmus mu metrobus mu, yoksa yurumek mi?",
    "Sana bir tavsiye: Moda'da gun batimi izle, sonra bana tesekkur et", "Cok iyi bir mizah anlayisin var gibi, yanilmiyorum degil mi?",
  ];
  const EN = [
    "That's a great photo, where was it taken?", "Tea or coffee? Your answer decides everything", "Be honest: Kadikoy or Besiktas?", "I would travel to your neighbourhood just for that bakery",
    "Rooftop in Karakoy this weekend? I'm buying the first round", "Your cat looks like it runs the household", "Seriously, what is the best simit in the city?", "I need a book recommendation and you look like you have taste",
    "Two truths and a lie, you go first", "Unpopular opinion: Monday lectures should be illegal", "You seem like someone who actually returns library books on time", "Favourite film of all time, no overthinking",
    "That smile is dangerous, just saying", "Would you rather ride the ferry at sunset or eat dinner there? Trick question, both", "I can parallel park and make decent pasta, what are your hidden skills?",
    "If we match I'll let you pick the playlist, that's how serious I am", "Your prompt made me laugh out loud in the library, thanks for that", "What's the last concert you went to?",
    "Okay but what is your go-to karaoke song", "Coffee, a walk by the Bosphorus, and bad puns. Interested?", "I was told I'm funny, I need a second opinion", "Do you prefer mountains or the sea? There's a right answer",
    "I have strong opinions about pineapple on pizza, let's debate", "You look like you give great restaurant recommendations", "How do you feel about spontaneous trips to the Princes' Islands?",
    "We both like indie films, that's already a good start", "My roommate says I'm unbearable before 10 am, are you a morning person?", "That jacket is a statement, I respect it",
    "Describe your perfect Sunday in five words", "Are you also stuck in the exam-season loop? Send help", "Sharing a good playlist is the new love letter",
    "Hello from the other side of the bridge", "Your travel photos made me want to book a flight right now", "Plot twist: I'm better at board games than I look",
    "Cheers to quitting the group projects, ever", "I'd like to know the story behind the third photo", "This is the part where I say something witty. Consider it said",
  ];
  const MX = [
    "Bu photo'yu nerede çektin? Location'ı çok sevdim", "Sen coffee person mısın yoksa tea mi? Be honest", "Hafta sonu bir brunch yapalım mı? Moda'da güzel bir yer biliyorum",
    "Finallerden sonra beer içelim, deal mı?", "Your cat is cute ama benim köpeğim daha tatlı, kanıt göndereyim mi", "Çok iyi bir taste'in var, playlist'ini merak ettim",
    "Okuduğun kitaplar bayağı iyi, favourite hangisi?", "Bu hafta çok yoğunum ama sana yazmaya vaktim var, interested?", "Kadıköy'de en iyi coffee shop neresi, not Starbucks lütfen",
    "Matcha mı filter coffee mi? Bu debate'i bitirelim", "Ders çıkışı bir walk yapalım mı, Bosphorus'ta", "Seni güldürmeye çalışıyorum, bu bir joke değil challenge",
  ];
  const FAV = [TR[1], TR[5], TR[18], EN[1], EN[4], EN[8], MX[1], TR[33], TR[10], EN[19]];   // reused near-verbatim → copy-paste clusters
  const CHAT_TR = ["selam, nasılsın?", "iyiyim sen nasılsın, günün nasıl geçti?", "haha çok doğru", "ben de öyle düşünüyorum", "akşam ne yapıyorsun?", "sınavlar yüzünden çok yorgunum", "hangi bölümde okuyorsun?",
    "ya çok güldüm", "bir ara görüşelim mi?", "cumartesi müsait misin?", "Kadıköy'de bir yer biliyorum, sever misin?", "tamam o zaman, saat kaçta?", "iyi geceler, yarın konuşuruz", "bu hafta çok yoğun geçti",
    "kediyi göster bakalım", "bence de, ama biraz abartıyorsun", "hmm olabilir, düşünmem lazım", "nerelisin aslında?", "ben Ankara'danım, sen?", "ne dinliyorsun bu sıralar?", "vapurda mıyım diye bakıyorum",
    "şaka yapıyorum tabii :)", "çay mı kahve mi?", "yarın dersten sonra çıkabiliriz", "numaranı verir misin, burası çok yavaş", "tamam yazdım, bakarsın", "çok teşekkürler, çok iyi oldu", "haha evet aynen", "gerçekten mi, inanamadım!",
    "film önerin var mı?", "bende de aynısı oldu geçen hafta", "okul çıkışı müsaitim", "akşama bir şey yapalım mı?", "yağmur yağıyor ama çıkarım", "sen de gelsene", "yok yok sorun değil", "neyse görüşürüz o zaman"];
  const CHAT_EN = ["hey, how's it going?", "pretty good, you?", "haha that's so true", "what are you studying again?", "i love that place!", "wanna grab a coffee this week?", "sounds good, what time?",
    "sorry, was in class all day", "no worries!", "what kind of music are you into?", "that's hilarious", "i might be late, ferry delays", "have you seen that new film?", "let's do saturday", "good night!", "ok i'm outside"];
  const OPENERS = ["selam! ", "hey, ", "merhaba, ", "haha ", ""];

  // ---------- timeline helpers ----------
  const dayW = d => { const wd = (new Date(START + d * D).getUTCDay() + 6) % 7; return [1, 1, 1, 1.1, 1.5, 1.8, 1.6][wd] * (1 + 0.5 * Math.sin(d / 22)); };
  const HOUR_W = [3, 2, 1, 0.4, 0.2, 0.1, 0.1, 0.3, 0.6, 1, 1, 1, 1.3, 1.5, 1.3, 1, 1, 1.2, 1.5, 2, 3, 4.5, 5, 4.5];
  const likeRate = ms => { const m = (ms - START) / D / 30; return Math.min(0.3, Math.max(0.05, 0.15 + 0.05 * Math.sin(m * 0.9 + 1) - 0.004 * m)); };

  function build() {
    R = rng(20261210);
    const f = {};
    // ---- sessions & swipes ----
    const dayIdx = []; const W = []; for (let d = 0; d < DAYS; d++) W.push(dayW(d));
    const chosen = new Set(); while (chosen.size < 250) chosen.add(wpick(W));
    const sessions = [...chosen].sort((a, b) => a - b).map(d => START + d * D + ((wpick(HOUR_W) + R()) * H) - TZ);
    const likes = [], roses = [], skips = [], sent = [], sessionStarts = [];
    for (const s0 of sessions) {
      sessionStarts.push(s0);
      const n = Math.max(1, Math.min(150, Math.round(lognorm(10, 1.1))));
      const mood = lognorm(1, 0.35); let t = s0;
      for (let i = 0; i < n; i++) {
        if (R() < Math.min(0.6, likeRate(t) * mood)) {
          const withC = R() < 0.6, isRose = withC && R() < 0.03;
          t += 1000 * lognorm(withC ? 50 : 15, withC ? 0.55 : 0.6);
          const pool = [TR, TR, EN, MX];
          const c = withC ? (R() < 0.22 ? pick(FAV) : pick(pool[wpick([5, 1, 3, 1])])) : '';
          const ev = [jit(t), c]; (isRose ? roses : likes).push(ev); sent.push({ ms: ev[0], row: ev });
        } else { t += 1000 * lognorm(7, 0.65); skips.push([jit(t), '']); }
      }
    }
    sent.sort((a, b) => a.ms - b.ms);
    const byTime = a => a.sort((x, y) => x[0] - y[0]).map(r => [iso(r[0]), r[1]]);
    f['match_likes/match_likes.csv'] = csv(['timestamp', 'comment'], byTime(likes));
    f['match_roses/match_roses.csv'] = csv(['timestamp', 'comment'], byTime(roses));
    f['match_skips/match_skips.csv'] = csv(['timestamp', 'comment'], byTime(skips));

    // ---- chats (message counts are heavy-tailed on purpose) ----
    const counts = shuffle([1, 1, 1, 1, 2, 2, 2, 3, 3, 4, 5, 5, 6, 7, 8, 9, 11, 13, 14, 17, 20, 24, 29, 33, 41, 52, 63, 78, 3, 2]);
    const last = START + DAYS * D - 5 * D;
    const cand = sent.filter(x => x.ms < last - 10 * D); const used = new Set(); const chats = [];
    counts.forEach(cnt => {
      let k; do { k = Math.floor(R() * cand.length); } while (used.has(k)); used.add(k);
      const like = cand[k]; let t = like.ms + (R() < 0.33 ? 1000 * ri(25, 600) : H * lognorm(5, 1.0));
      const tr = R() < 0.8, msgs = [];
      for (let i = 0; i < cnt; i++) {
        if (i) t += R() < 0.72 ? 1000 * lognorm(45, 0.8) : Math.min(3 * D, H * lognorm(3, 1.2));
        const bank = tr ? CHAT_TR : CHAT_EN;
        const text = i === 0 ? pick(OPENERS) + pick(bank) : pick(bank) + (R() < 0.15 ? ' ' + pick(['😂', ':)', '!!', '..']) : '');
        msgs.push({ ms: jit(t), text, quote: R() < 0.04 });
      }
      chats.push({ first: msgs[0].ms, msgs });
    });
    chats.sort((a, b) => a.first - b.first);
    const mrows = [], voice = [];
    chats.forEach((c, i) => {
      c.msgs.forEach(m => mrows.push([m.text, 'sent', iso(m.ms), 'match_' + (i + 1), m.quote ? 'true' : 'false']));
      if (c.msgs.length > 20 && i % 2) voice.push(['https://media.example.invalid/video/authenticated/vn' + i + '.aac', iso(c.msgs[3].ms + 5000), 'sent', 'match_' + (i + 1), 'false']);
    });
    f['chat_message/chat_message.csv'] = csv(['message', 'action', 'timestamp', 'match_id', 'has_quote'], mrows);
    f['chat_voice_note/chat_voice_note.csv'] = csv(['file_url', 'timestamp', 'action', 'match_id', 'has_quote'], voice);
    const blocks = chats.filter((c, i) => i % 6 === 4).map(c => [iso(c.msgs[c.msgs.length - 1].ms + H * lognorm(30, 0.9)), '']);
    f['match_blocks/match_blocks.csv'] = csv(['timestamp', 'comment'], blocks);

    // ---- user snapshots ----
    const UH = "age,age_pref_max,age_pref_min,age_dealbreaker,app_language,app_version,apple_id,birthday,children,children_displayed_on_profile,children_preference,children_dealbreaker,date_preference,dating_intention_displayed_on_profile,dating_intention,device_model,device_model_code,device_platform,device_region,drinking_displayed_on_profile,drinking_preference,drinking_dealbreaker,drugs,drugs_displayed_on_profile,drugs_preference,drugs_dealbreaker,education_attained,education_attained_preference,education_attained_dealbreaker,email,email_verified,ethnicities,ethnicity_displayed_on_profile,ethnicity_preference,ethnicity_dealbreaker,family_plans,family_plans_displayed_on_profile,family_plans_preference,family_plans_dealbreaker,fbid,first_name,gender,gender_identity,gender_identity_displayed_on_profile,gender_preference,google_id,height,height_pref_max,height_pref_min,height_dealbreaker,hinge_location,hometown,hometown_displayed_on_profile,job_title,job_title_displayed_on_profile,last_name,latitude,location_area_1_long,location_area_1_short,location_area_2,location_country_short,longitude,marijuana,marijuana_displayed_on_profile,marijuana_preference,marijuana_dealbreaker,max_distance,max_distance_dealbreaker,men_age_pref_max,men_age_pref_min,men_age_dealbreaker,men_height_pref_max,men_height_pref_min,men_height_dealbreaker,metro_area,non_binary_age_pref_max,non_binary_age_pref_min,non_binary_age_dealbreaker,non_binary_height_pref_max,non_binary_height_pref_min,non_binary_height_dealbreaker,os_version,phone_number,politics,politics_displayed_on_profile,politics_preference,politics_dealbreaker,postal_code,pronouns,pronouns_displayed_on_profile,timestamp,relationship_type_displayed_on_profile,relationship_type_explanation,relationship_types_preference,relationship_types_dealbreaker,religion_displayed_on_profile,religion_preference,religion_dealbreaker,religions,schools,schools_displayed_on_profile,sexual_orientations,sexual_orientations_displayed_on_profile,signup_timestamp,smoking,smoking_displayed_on_profile,smoking_preference,smoking_dealbreaker,sms_id,timezone_id,vaccination_status,vaccination_status_displayed_on_profile,virtual_date_preference,women_age_pref_max,women_age_pref_min,women_age_dealbreaker,women_height_pref_max,women_height_pref_min,women_height_dealbreaker,workplaces,workplaces_displayed_on_profile".split(',');
    const signup = START - 20 * D;
    const st = { age_pref_min: 20, age_pref_max: 30, max_distance: 50, app_version: '9.51.0', os_version: '18.2', job_title: 'Student', dating_intention: 'Life partner', drinking: 'Sometimes', smoking: 'No', politics: 'Moderate', religions: '["Agnostic"]', height: 168, disp: 'true' };
    const snaps = [signup]; for (let i = 0; i < 39; i++) snaps.push(START + Math.floor(R() * DAYS * D)); snaps.sort((a, b) => a - b);
    const urows = snaps.map((ms, i) => {
      if (i && R() < 0.35) st.max_distance = pick([25, 40, 50, 80, 100]);
      if (i && R() < 0.25) { st.age_pref_min = pick([18, 19, 20, 21, 22]); st.age_pref_max = pick([26, 28, 30, 32, 35]); }
      if (i && R() < 0.2) st.dating_intention = pick(['Life partner', 'Long-term relationship', 'Long-term, open to short', 'Figuring out my dating goals']);
      if (i && R() < 0.15) st.job_title = pick(['Student', 'Student', 'Barista', 'Research assistant', 'Intern']);
      if (i && R() < 0.2) st.disp = pick(['true', 'false']);
      if (i && R() < 0.25) st.app_version = '9.' + (51 + Math.floor(i / 4)) + '.' + ri(0, 3);
      if (i && R() < 0.1) st.os_version = '18.' + ri(2, 6);
      const born = Date.UTC(2005, 0, 10), age = Math.floor((ms - born) / (365.25 * D));
      const o = {
        age, age_pref_min: st.age_pref_min, age_pref_max: st.age_pref_max, age_dealbreaker: 'false', app_language: 'en', app_version: st.app_version, birthday: '2005-01-10',
        children_displayed_on_profile: st.disp, dating_intention: st.dating_intention, dating_intention_displayed_on_profile: st.disp, device_model: 'iPhone 14', device_platform: 'iOS', device_region: 'TR',
        drinking: st.drinking, drinking_displayed_on_profile: st.disp, education_attained: 'Undergraduate', first_name: 'Demo', gender: 'female', gender_identity: 'Woman', gender_identity_displayed_on_profile: 'true',
        gender_preference: 'Men', height: st.height, height_pref_min: 92, height_pref_max: 214, hinge_location: 'Kadıköy, İstanbul', hometown: 'Ankara', hometown_displayed_on_profile: 'true', job_title: st.job_title,
        job_title_displayed_on_profile: st.disp, latitude: '41.0', longitude: '29.0', location_area_1_long: 'Istanbul', location_area_1_short: 'IST', location_country_short: 'TR', max_distance: st.max_distance,
        max_distance_dealbreaker: 'false', men_age_pref_min: st.age_pref_min, men_age_pref_max: st.age_pref_max, women_age_pref_min: st.age_pref_min, women_age_pref_max: st.age_pref_max, metro_area: 'Istanbul',
        os_version: st.os_version, politics: st.politics, politics_displayed_on_profile: st.disp, religions: st.religions, religion_displayed_on_profile: st.disp, schools: '["Demo University"]',
        schools_displayed_on_profile: st.disp, smoking: st.smoking, smoking_displayed_on_profile: st.disp, timestamp: iso(ms), signup_timestamp: iso(signup), timezone_id: 'Europe/Istanbul',
        drinking_preference: '["Open to All"]', smoking_preference: '["Open to All"]', education_attained_displayed_on_profile: '',
      };
      return UH.map(h => o[h] == null ? '' : o[h]);
    });
    f['user/user.csv'] = csv(UH, urows);

    // ---- media, prompts ----
    const ids = [], mrow = [];
    for (let i = 0; i < 9; i++) { let id = ''; for (let j = 0; j < 20; j++) id += 'abcdefghijklmnopqrstuvwxyz0123456789'[ri(0, 35)]; ids.push(id);
      mrow.push([i === 3 ? 'Sunday ferry' : '', i === 5 ? 'Istanbul' : '', 'https://media.example.invalid/image/upload/' + id, '', iso(signup + i * 3 * D + ri(0, 5) * H), i < 6 ? 'true' : 'false', id, i === 1 ? 'Me in the wild' : '']); }
    f['user_media/user_media.csv'] = csv(['caption', 'location', 'photo_url', 'video_url', 'timestamp', 'active', 'file_name', 'prompt'], mrow);
    f['__jpg'] = ids.slice(0, 7);                                  // ids that get real (tiny) image bytes; the rest stay absent
    const PR = [["A perfect Sunday", ["ferry, simit, one chapter", "ferry, simit and a long book", "ferry, simit and zero plans"]], ["The way to win me over is", ["a good playlist", "bring snacks and bad puns"]],
      ["I'm weirdly attracted to", ["people who read the menu out loud"]], ["Typical Sunday", ["sleeping in, then pretending to study"]], ["My simple pleasures", ["tea on a balcony", "tea on a balcony, rain optional"]],
      ["Together, we could", ["get lost in Balat", "get lost in Balat on purpose", "find the best lahmacun in Kadıköy"]], ["Dating me is like", ["a group project where I do the slides"]], ["I go crazy for", ["old Turkish pop on vinyl"]]];
    const prows = []; PR.forEach(([p, vs], i) => vs.forEach((a, j) => prows.push([j === vs.length - 1 ? 'true' : 'false', iso(signup + (i * 9 + j * 40 + ri(0, 5)) * D / 2), a, '', p])));
    f['profile_prompt_answers/profile_prompt_answers.csv'] = csv(['active', 'timestamp', 'answer', 'audio_url', 'prompt'], prows);
    ['profile_prompt_polls:active,timestamp,options,prompt', 'profile_video_prompts:active,video_url,photo_url,timestamp,prompt', 'friends_take:video_and_voice_url,text_content,photo_url,active,timestamp,file_name,endorser_relationship,endorser_name,prompt',
      'harm_reports:timestamp,detail,reason', 'backstory_updates:timestamp,backstory_content', 'conversation_starters:timestamp,tip'].forEach(s => { const [n, h] = s.split(':'); f[n + '/' + n + '.csv'] = csv(h.split(','), []); });

    // ---- network log: ~5k requests over ~150 days ----
    const rq = [], actDays = shuffle([...Array(DAYS).keys()]).slice(0, 150).sort((a, b) => a - b);
    actDays.forEach(d => {
      const nb = ri(2, 4);
      for (let b = 0; b < nb; b++) {
        const home = R() < 0.55, ip = home ? '10.20.30.' + (4 + (d > 200 ? 1 : 0)) : R() < 0.7 ? '198.51.100.' + ri(2, 40) : '203.0.113.' + ri(2, 30);
        const port = ri(40000, 65000), t0 = START + d * D + (wpick(HOUR_W) + R()) * H - TZ, k = ri(6, 18);
        for (let i = 0; i < k; i++) rq.push([ip, port, iso(jit(t0 + i * 1000 * lognorm(6, 0.9)))]);
      }
    });
    f['app_http_requests/app_http_requests.csv'] = csv(['ip', 'port', 'timestamp'], rq);

    // ---- consent, boilerplate, purchases ----
    const cr = [];
    const addC = (type, n, spread) => { for (let i = 0; i < n; i++) cr.push([iso(spread ? START + R() * DAYS * D : pick(sessionStarts) - 1000 * ri(5, 90)), type]); };
    addC('Paywall Action', 100, false); addC('Photo Access Permission Status', 40, true); addC('User Sign In', 8, true); addC('Location OptIn Updated', 3, true);
    addC('Push Notification Settings', 3, true); addC('Device Level Push Opt In Status Updated', 4, true); addC('Block People You Know', 2, true); addC('Export Requested', 1, true);
    f['records_of_consent_history/records_of_consent_history.csv'] = csv(['timestamp', 'type'], cr);
    const CCPA_T=["From you (for example through your use of our services such as when you created a profile)", "[\"performing services, including maintaining or servicing accounts, providing customer service, processing or fulfilling orders and transactions, verifying customer information, processing payments, providing advertising or marketing services, providing analytics services, or providing similar services\",\"detecting security incidents, protecting against malicious, deceptive, fraudulent, or illegal activity, and prosecuting those responsible for that activity\",\"debugging to identify and repair errors that impair existing intended functionality\",\"undertaking internal research for technological development and demonstration\",\"Making activities to verify or maintain the quality or safety of a service or device that is owned, manufactured, manufactured for, or controlled by us, and to improve, upgrade, or enhance the service or device that is owned, manufactured, manufactured for, or controlled by us\"]", "[\"Other vendors who assist us in relation to the business or commercial purposes laid out in this document.\"]", "[\"Other users as part of the general operation of the service\",\"Other vendors who assist us in relation to the business or commercial purposes laid out in this document.\"]", "", "[]"];
    const CCPA_R=[["Identifiers such as a real name, alias, postal address, unique personal identifier (such as a device identifier; cookies, beacons, pixel tags, mobile ad identifiers and similar technology; customer number, unique pseudonym, or user alias; telephone number and other forms of persistent or probabilistic identifiers), online identifier, Internet Protocol address, email address, account name, Social Security number, driver’s license number, passport number, and other similar identifiers", 0, 1, 2], ["Education information", 0, 1, 2], ["Characteristics of protected classifications under California or federal law, such as race, color, national origin, religion, age, sex, gender, gender identity, gender expression, sexual orientation, marital status, medical condition, ancestry, genetic information, disability, citizenship status, and military and veteran status", 0, 1, 3], ["Professional or employment-related information", 0, 1, 2], ["Commercial information, including records of personal property, products or services purchased, obtained, or considered, and other purchasing or consuming histories or tendencies", 4, 5, 5], ["Audio, electronic, visual, thermal, olfactory, and similar information", 0, 1, 3], ["Biometric information", 0, 1, 2], ["Inferences drawn from any of the information identified above to create a profile about you reflecting your preferences, characteristics, psychological trends, predispositions, behavior, attitudes, intelligence, abilities, and aptitudes", 4, 5, 5], ["Geolocation data", 4, 5, 5], ["Signature, physical characteristics or description, state identification card number, insurance policy number, education, bank account number, credit card number, debit card number, and other financial information, medical information, and health insurance information", 0, 1, 3], ["Internet and other electronic network activity information, including, but not limited to, browsing history, search history, and information regarding your interaction with websites, applications or advertisements", 4, 5, 5]];
    f['ccpa_report/ccpa_report.csv'] = csv(['categories_of_personal_information', 'categories_of_sources_from_which_personal_information_was_collected', 'business_or_commercial_purposes_for_which_the_personal_information_was_collected', 'categories_of_third_parties_to_which_the_information_was_disclosed_for_a_business_purpose'], CCPA_R.map(r => r.map((v, i) => i ? CCPA_T[v] : v)));
    const sub = START + 120 * D + 14 * H;
    f['store_subscription_purchases/store_subscription_purchases.csv'] = csv(['timestamp', 'start_timestamp', 'end_timestamp', 'cancel_reason', 'currency', 'price_shown', 'prorated_charge', 'usd_price', 'usd_prorated_charge', 'is_discounted'],
      [[iso(sub), iso(sub), iso(sub + 30 * D), '', 'TRY', '1899.99', '', '44.2', '', 'true'], [iso(sub + 30 * D - 5 * H), iso(sub), iso(sub + 30 * D), '', 'TRY', '', '', '', '', 'false']]);
    f['store_boost_purchases/store_boost_purchases.csv'] = csv(['timestamp', 'used_timestamp'], [[iso(sub + 2 * D), iso(sub + 3 * D)]]);
    f['store_a_la_carte_purchases/store_a_la_carte_purchases.csv'] = csv(['timestamp', 'usd_price', 'currency', 'price_shown', 'product_name'], []);
    f['registration/registration.csv'] = csv(['timestamp', 'authentication_source'], [[iso(signup), 'SMS']]);
    f['email_notification_preferences/email_notification_preferences.csv'] = csv(['active', 'setting', 'timestamp'], ['Promotions', 'Announcements', 'Tips'].map(s => ['true', s, iso(signup)]));
    f['selfie_verification_record/selfie_verification_record.csv'] = csv(['timestamp'], [[iso(signup + D)]]);
    f['selfie_verification_record_of_consent/selfie_verification_record_of_consent.csv'] = csv(['timestamp'], [[iso(signup + D)]]);
    f['selfie_verification_image/selfie_verification_image.csv'] = csv(['timestamp', 'image_bytes'], [[iso(signup + D), '']]);
    return f;
  }

  const JPG = ['/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCeiiikdx//2Q==', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/2wBDARUXFx4aHjshITt8U0ZTfHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHx8fHz/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwBaKKK7TkP/2Q=='];
  function b64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

  HA.demo = {
    files() {
      const f = build(); const ids = f.__jpg; delete f.__jpg;
      ids.forEach((id, i) => { f['user_media/' + id + '.jpg'] = b64(JPG[i % 2]); });
      return f;
    },
  };
})();

// HA.time — event stamps in local time + small stats helpers.
//   HA.time.ev(iso|ms|Date, tz?) -> Ev {t, ms, tz, date, h, min, wd (Mon=0), month} or null if unparseable
//   tz resolution when tz is not given: HA.time.setResolver(fn(ms)->tz) (set by HA.load from user.csv timezone history),
//   else the browser timezone.
//   HA.time.local(ms, tz) -> {y, mo, d, h, min, wd}   (UTC offset cached per tz per 15 min)
//   HA.time.fmtDate(ms, {time?:bool, tz?}) -> '4 Jul 2026' | '4 Jul 2026, 19:24'
//   HA.time.fmtDuration(seconds) -> '8 s' | '3.2 min' | '5 h' | '2.1 days'
//   HA.time.median/quantile/mean(arr), HA.time.browserTz
(function () {
  const HA = window.HA = window.HA || {};

  let browserTz = 'UTC';
  try { browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { /* ignore */ }

  const fmtCache = new Map();
  function fmtFor(tz) {
    let f = fmtCache.get(tz);
    if (!f) {
      try {
        f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric',
          day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
      } catch (e) {
        f = fmtFor('UTC');
      }
      fmtCache.set(tz, f);
    }
    return f;
  }

  // offset (ms) of tz at instant ms, cached per 15-minute bucket
  const offCache = new Map();
  function offsetAt(tz, ms) {
    const bucket = Math.floor(ms / 900000);
    const key = tz + '|' + bucket;
    let off = offCache.get(key);
    if (off === undefined) {
      const at = bucket * 900000;
      const p = {};
      for (const part of fmtFor(tz).formatToParts(new Date(at))) p[part.type] = part.value;
      const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
      off = asUtc - at;
      if (offCache.size > 200000) offCache.clear();
      offCache.set(key, off);
    }
    return off;
  }

  function local(ms, tz) {
    const d = new Date(ms + offsetAt(tz || browserTz, ms));
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(),
      min: d.getUTCMinutes(), wd: (d.getUTCDay() + 6) % 7 };
  }

  let resolver = null;
  function setResolver(fn) { resolver = fn; }
  function tzAt(ms) { return (resolver && resolver(ms)) || browserTz; }

  const pad = (n) => (n < 10 ? '0' : '') + n;

  function toMs(x) {
    if (x == null || x === '') return NaN;
    if (typeof x === 'number') return x;
    if (x instanceof Date) return x.getTime();
    let s = String(x).trim();
    // tolerate '2026-07-04 16:24:30' (assume UTC)
    if (/^\d{4}-\d\d-\d\d \d/.test(s)) s = s.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? '' : 'Z');
    return Date.parse(s);
  }

  function ev(x, tz) {
    const ms = toMs(x);
    if (!isFinite(ms)) return null;
    const z = tz || tzAt(ms);
    const l = local(ms, z);
    const month = l.y + '-' + pad(l.mo);
    return { t: new Date(ms), ms, tz: z, date: month + '-' + pad(l.d), h: l.h, min: l.min, wd: l.wd, month };
  }

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(ms, opts) {
    if (ms instanceof Date) ms = ms.getTime();
    if (!isFinite(ms)) return '';
    const tz = (opts && opts.tz) || tzAt(ms);
    const l = local(ms, tz);
    let s = l.d + ' ' + MON[l.mo - 1] + ' ' + l.y;
    if (opts && opts.time) s += ', ' + pad(l.h) + ':' + pad(l.min);
    return s;
  }
  function fmtMonth(ym) { // 'YYYY-MM' -> 'Jul 2026'
    const [y, m] = String(ym).split('-');
    return MON[+m - 1] + ' ' + y;
  }

  function num1(x) {
    const r = Math.round(x * 10) / 10;
    return (r >= 10 ? Math.round(r) : r).toString();
  }
  function fmtDuration(sec) {
    if (sec == null || !isFinite(sec)) return '–';
    const a = Math.abs(sec);
    if (a < 60) return Math.round(sec) + ' s';
    if (a < 3600) return num1(sec / 60) + ' min';
    if (a < 86400 * 2) return num1(sec / 3600) + ' h';
    if (a < 86400 * 365) return num1(sec / 86400) + ' days';
    return num1(sec / 86400 / 365.25) + ' years';
  }

  function sorted(arr) { return arr.filter((x) => x != null && isFinite(x)).sort((a, b) => a - b); }
  function quantile(arr, q) {
    const s = sorted(arr);
    if (!s.length) return null;
    const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  function median(arr) { return quantile(arr, 0.5); }
  function mean(arr) {
    const s = arr.filter((x) => x != null && isFinite(x));
    return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
  }

  HA.time = { ev, local, offsetAt, setResolver, tzAt, toMs, fmtDate, fmtMonth, fmtDuration, median, quantile, mean,
    browserTz, WEEKDAYS: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], MONTHS: MON };
})();

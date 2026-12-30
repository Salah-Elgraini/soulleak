// From the desktop app (src/renderer/soul-year.js), with small changes for the phone.
// Soul Playback, the year: totals added up from the monthly records each time (nothing yearly is ever saved, so it
// can't drift from exports, imports or sync), the time ranking Month and Year share, and the 9:16 share card.
(function () {
  'use strict';

  const num = (x) => Math.max(0, Number(x) || 0);
  const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;
  const monthName = (i, month = 'long') => new Date(2000, i, 1).toLocaleDateString('en-US', { month });

  // Listening time decides. Plays only break an exact tie, then the name.
  function byTime(a, b) {
    return (num(b.secondsListened) - num(a.secondsListened)) || (num(b.playCount) - num(a.playCount))
      || String(a.title || a.name || '').localeCompare(String(b.title || b.name || ''));
  }

  function rollup(rows, year) {
    const out = { year: String(year), totalSeconds: 0, monthSeconds: Array(12).fill(0), tracks: {}, artists: {}, seeded: false };
    const mine = rows.filter((b) => b && String(b.month).startsWith(`${year}-`) && MONTH_KEY.test(b.month))
      .sort((a, b) => (a.month < b.month ? -1 : 1)); // oldest first, so the newest filled-in detail is the one that stays
    const add = (into, key, item, fields) => {
      if (!item) return;
      const cur = into[key] || (into[key] = { playCount: 0, secondsListened: 0 });
      cur.playCount += num(item.playCount);
      cur.secondsListened += num(item.secondsListened);
      fields.forEach((f) => {
        const v = item[f];
        const blank = !v || (typeof v === 'string' && (!v.trim() || v === 'Untitled' || v === 'Unknown artist'));
        if (!blank || cur[f] === undefined) cur[f] = v || '';
      });
    };
    mine.forEach((b) => {
      const s = num(b.totalSeconds);
      out.totalSeconds += s;
      out.monthSeconds[Number(b.month.slice(5)) - 1] += s;
      out.seeded = out.seeded || !!b.seeded;
      // Song ids are case-sensitive (YouTube), so only the spaces around them are dropped. Artist keys are lower case.
      Object.entries(b.tracks || {}).forEach(([k, t]) => add(out.tracks, k.trim(), t, ['id', 'title', 'artist', 'artwork', 'sourceUrl', 'platform', 'track']));
      Object.entries(b.artists || {}).forEach(([k, a]) => add(out.artists, k.trim().toLowerCase(), a, ['name', 'artwork']));
    });
    return out;
  }

  // Years with listening in them, newest first.
  function years(rows) {
    const set = new Set();
    rows.forEach((b) => { const m = b && MONTH_KEY.exec(b.month); if (m && num(b.totalSeconds) > 0) set.add(m[1]); });
    return [...set].sort().reverse();
  }

  // "4h 18m", "42 min", "< 1 min"
  function hm(sec) {
    const s = num(sec);
    if (!s) return '0 min';
    if (s < 60) return '< 1 min';
    const m = Math.floor(s / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
  }

  // The year's total: "142.5 h", never rounded up.
  const hours = (sec) => (num(sec) < 3600 ? hm(sec) : `${(Math.floor(num(sec) / 360) / 10).toFixed(1)} h`);

  function peak(y) {
    const top = Math.max(...y.monthSeconds);
    return top > 0 ? y.monthSeconds.indexOf(top) : -1;
  }

  function span(y) {
    const on = y.monthSeconds.map((s, i) => (s > 0 ? i : -1)).filter((i) => i >= 0);
    if (on.length === 12) return `All 12 months of ${y.year}`;
    const last = on[on.length - 1];
    const which = on.length === 1 ? monthName(on[0])
      : last - on[0] === on.length - 1 ? `${monthName(on[0])} to ${monthName(last)}`
        : on.map((i) => monthName(i, 'short')).join(', ');
    return `Based on ${on.length} tracked ${on.length === 1 ? 'month' : 'months'} in ${y.year} (${which})`;
  }

  const api = { rollup, years, byTime, hm, hours, peak, span, monthName, card };
  if (typeof module !== 'undefined') { module.exports = api; return; }
  window.SoulYear = api;

  // ---------- 9:16 share card ----------

  function loadArt(url) {
    if (!/^(https:|data:image\/)/i.test(url || '')) return Promise.resolve(null);
    return new Promise((resolve) => {
      const im = new Image();
      const timer = setTimeout(() => resolve(null), 6000);
      im.crossOrigin = 'anonymous'; // refused by the server: onerror and a plain tile, never a canvas that can't be saved
      im.onload = () => { clearTimeout(timer); resolve(im); };
      im.onerror = () => { clearTimeout(timer); resolve(null); };
      im.src = url;
    });
  }

  // songs / artists: the ranked lists on the page. Resolves to a 1080 x 1920 PNG blob.
  async function card(y, songs, artists) {
    const W = 1080, H = 1920, L = 84, R = W - 84;
    const css = getComputedStyle(document.documentElement);
    const display = css.getPropertyValue('--display').trim() || 'sans-serif';
    const text = css.getPropertyValue('--font').trim() || 'sans-serif';
    await Promise.all([document.fonts.load(`700 40px ${display}`), document.fonts.load(`600 40px ${text}`), document.fonts.load(`500 40px ${text}`)]).catch(() => {});
    await document.fonts.ready;
    songs = songs.slice(0, 5);
    artists = artists.slice(0, 3);
    const logo = new Promise((r) => { const im = new Image(); im.onload = () => r(im); im.onerror = () => r(null); im.src = 'assets/icon.png'; });
    const [mark, ...covers] = await Promise.all([logo, ...[...songs, ...artists].map((x) => loadArt(x.artwork))]);

    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const VIOLET = '#8b5cf6', WHITE = '#ffffff', SOFT = 'rgba(233,229,245,0.72)', LINE = 'rgba(233,229,245,0.12)';
    const put = (s, x, yy, font, color, max, align = 'left') => {
      g.font = font;
      g.fillStyle = color;
      g.textAlign = align;
      let out = String(s);
      if (max && g.measureText(out).width > max) {
        const chars = [...out];
        while (chars.length && g.measureText(`${chars.join('').trimEnd()}…`).width > max) chars.pop();
        out = `${chars.join('').trimEnd()}…`;
      }
      g.fillText(out, x, yy);
      return g.measureText(out).width;
    };
    const rule = (yy) => { g.fillStyle = LINE; g.fillRect(L, yy, R - L, 2); };
    const tile = (im, name, x, yy, size, round) => {
      g.save();
      g.beginPath();
      g.roundRect(x, yy, size, size, round ? size / 2 : 10);
      g.clip();
      g.fillStyle = '#1d1930';
      g.fillRect(x, yy, size, size);
      if (im && im.width && im.height) {
        const k = Math.max(size / im.width, size / im.height);
        g.drawImage(im, x + (size - im.width * k) / 2, yy + (size - im.height * k) / 2, im.width * k, im.height * k);
      } else put(([...String(name || '').trim()][0] || '·').toUpperCase(), x + size / 2, yy + size * 0.64, `700 ${size * 0.42}px ${display}`, '#c4b5fd', 0, 'center');
      g.restore();
    };

    g.fillStyle = '#050409';
    g.fillRect(0, 0, W, H);
    const light = g.createRadialGradient(W, 0, 0, W, 0, 1000);
    light.addColorStop(0, 'rgba(109,40,217,0.42)');
    light.addColorStop(1, 'rgba(109,40,217,0)');
    g.fillStyle = light;
    g.fillRect(0, 0, W, 1000);

    if (mark) { g.save(); g.beginPath(); g.roundRect(L - 4, 94, 56, 56, 14); g.clip(); g.drawImage(mark, L - 4, 94, 56, 56); g.restore(); }
    put('Soulleak', mark ? L + 66 : L, 138, `700 44px ${display}`, WHITE);
    put(y.year, R, 138, `700 44px ${display}`, WHITE, 0, 'right');
    put(hours(y.totalSeconds), L - 8, 412, `700 200px ${display}`, WHITE, R - L);
    put(`listened in ${y.year}`, L, 480, `600 42px ${text}`, WHITE);
    put(span(y) + (y.seeded ? ', partly estimated' : ''), L, 532, `500 28px ${text}`, SOFT, R - L);

    put('Top songs', L, 650, `700 40px ${display}`, WHITE);
    songs.forEach((t, i) => {
      const yy = 688 + i * 124;
      tile(covers[i], t.title, L, yy, 92);
      const w = put(hm(t.secondsListened), R, yy + 58, `600 34px ${text}`, WHITE, 0, 'right');
      put(t.title, L + 120, yy + 42, `600 34px ${text}`, WHITE, R - L - 120 - w - 32);
      put(t.artist, L + 120, yy + 78, `500 26px ${text}`, SOFT, R - L - 120 - w - 32);
    });

    put('Top artists', L, 1382, `700 40px ${display}`, WHITE);
    artists.forEach((a, i) => {
      const yy = 1414 + i * 88;
      tile(covers[songs.length + i], a.name, L, yy, 68, true);
      const w = put(hm(a.secondsListened), R, yy + 45, `600 34px ${text}`, WHITE, 0, 'right');
      put(a.name, L + 96, yy + 45, `600 34px ${text}`, WHITE, R - L - 96 - w - 32);
    });

    rule(1694);
    const top = peak(y);
    const base = 1836;
    y.monthSeconds.forEach((s, i) => {
      const h = s > 0 ? Math.max(8, 100 * (s / y.monthSeconds[top])) : 4;
      g.fillStyle = i === top ? VIOLET : (s > 0 ? 'rgba(196,181,253,0.5)' : LINE);
      g.beginPath();
      g.roundRect(L + i * 38, base - h, 26, h, Math.min(6, h / 2));
      g.fill();
    });
    if (top >= 0) {
      put('Peak month', R, 1768, `500 28px ${text}`, SOFT, 0, 'right');
      put(`${monthName(top)}, ${hm(y.monthSeconds[top])}`, R, 1816, `600 36px ${text}`, WHITE, 420, 'right');
    }
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    if (!blob) throw new Error('The image could not be made.');
    return blob;
  }
})();

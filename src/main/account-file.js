// What goes into an exported account (.rfacc). Anyone can open that file, so logins and keys stay out of it.
const PRIVATE_KEY = /api_?key|api_?secret|lastfm_sk/i;

// socks5://user:pass@host:1080 -> socks5://host:1080. The last "@" counts: a password may contain one.
const withoutLogin = (url) => String(url || '').replace(/^([a-z0-9+.-]+:\/\/)?.*@/i, '$1');

function shareable(storage) {
  const out = Object.fromEntries(Object.entries(storage || {}).filter(([k]) => !PRIVATE_KEY.test(k)));
  if (out.riff_proxy_list !== undefined) {
    try {
      out.riff_proxy_list = JSON.stringify(JSON.parse(out.riff_proxy_list).map((p) => ({ ...p, url: withoutLogin(p.url) })));
    } catch (_) { delete out.riff_proxy_list; }
  }
  return out;
}

module.exports = { shareable };

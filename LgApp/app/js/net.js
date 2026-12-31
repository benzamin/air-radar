/* HTTP with fallbacks. 1) straight from the TV, 2) the small helper service packed with the app,
   3) the optional PC relay. Whichever works for a host is remembered. */
(function () {
  'use strict';
  const SERVICE = 'luna://com.airradar.tv.service/fetch', works = {};
  const b64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const Bridge = window.WebOSServiceBridge || window.PalmServiceBridge;
  const timeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

  async function direct(url, o) {
    const r = await fetch(url, { method: o.method || 'GET', headers: o.headers, body: o.body, cache: o.cache || 'no-store' });
    const h = {}; r.headers.forEach((v, k) => { h[k.toLowerCase()] = v; });
    return { status: r.status, headers: h, bytes: new Uint8Array(await r.arrayBuffer()) };
  }
  function luna(url, o) {
    if (!Bridge) return Promise.reject(new Error('no bridge'));
    return new Promise((ok, no) => {
      const b = new Bridge();
      b.onservicecallback = m => { let r; try { r = JSON.parse(m); } catch (e) { return no(e); }
        r.returnValue === false || r.status == null ? no(new Error(r.errorText || 'service')) : ok({ status: r.status, headers: r.headers || {}, bytes: b64(r.body || '') }); };
      b.call(SERVICE, JSON.stringify({ url, method: o.method, headers: o.headers, body: o.body }));
    });
  }
  async function relay(url, o) {
    const base = /^http/.test(location.protocol) ? '' : (window.APP_CONFIG.relay || '').replace(/\/$/, '');
    if (!base && !/^http/.test(location.protocol)) throw new Error('no relay');
    const r = await fetch(base + '/fetch', { method: 'POST', body: JSON.stringify({ url, method: o.method, headers: o.headers, body: o.body }) });
    if (!r.ok) throw new Error('relay ' + r.status);
    const j = await r.json(); return { status: j.status, headers: j.headers || {}, bytes: b64(j.body || '') };
  }
  const ways = { direct, luna, relay };

  window.Net = {
    way: host => works[host],
    async get(url, o) {
      o = o || {}; const host = new URL(url).host;
      const order = ['direct', 'luna', 'relay'].sort((a, b) => (b === works[host]) - (a === works[host]));
      let err;
      for (const w of order) {
        try {
          const r = await timeout(ways[w](url, o), o.timeout || 12000); works[host] = w;
          r.text = () => new TextDecoder().decode(r.bytes); r.json = () => JSON.parse(r.text()); return r;
        } catch (e) { if (w === 'direct' || !err) err = e; }
      }
      throw err;
    }
  };
})();

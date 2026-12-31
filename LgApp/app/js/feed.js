/* Live positions: OpenSky, falling back to adsb.fi when OpenSky is unavailable. */
(function () {
  'use strict';
  const TOKEN = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
  let token = null, tokenEnd = 0, blockedUntil = 0;
  const cred = () => { const c = window.OPENSKY_CREDENTIALS || {}; const id = c.clientId || c.client_id, s = c.clientSecret || c.client_secret; return id && s ? { id, s } : null; };
  const status = { source: '', remaining: null, error: '', loginFailed: false };

  async function auth() {
    const c = cred(); if (!c) return null;
    if (token && Date.now() < tokenEnd) return token;
    const r = await Net.get(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials&client_id=' + encodeURIComponent(c.id) + '&client_secret=' + encodeURIComponent(c.s) });
    if (r.status !== 200) { status.loginFailed = r.status === 400 || r.status === 401; throw new Error('OpenSky sign-in failed (' + r.status + ')'); }
    const j = r.json(); token = j.access_token; tokenEnd = Date.now() + (j.expires_in - 60) * 1000; status.loginFailed = false; return token;
  }
  async function openSky(ap, nm) {
    const b = Core.bbox(ap, nm), f = x => x.toFixed(3);
    const url = 'https://opensky-network.org/api/states/all?lamin=' + f(b.s) + '&lomin=' + f(b.w) + '&lamax=' + f(b.n) + '&lomax=' + f(b.e);
    for (let i = 0; i < 2; i++) {
      let t = null; try { t = await auth(); } catch (e) { if (!status.loginFailed) throw e; }
      const r = await Net.get(url, t ? { headers: { Authorization: 'Bearer ' + t } } : {});
      if (r.status === 401 && t && i === 0) { token = null; continue; }
      if (r.headers['x-rate-limit-remaining'] != null) status.remaining = +r.headers['x-rate-limit-remaining'];
      if (r.status === 429) {
        const s = +r.headers['x-rate-limit-retry-after-seconds'] || 600;
        blockedUntil = Date.now() + Math.min(s, 3600) * 1000; throw new Error('OpenSky daily limit reached');
      }
      if (r.status !== 200) throw new Error('OpenSky ' + r.status);
      return Core.fromOpenSky(r.json(), Date.now());
    }
  }
  async function adsbFi(ap, nm) {
    const r = await Net.get('https://opendata.adsb.fi/api/v3/lat/' + ap.lat + '/lon/' + ap.lon + '/dist/' + nm);
    if (r.status !== 200) throw new Error('adsb.fi ' + r.status);
    return Core.fromAdsbFi(r.json(), Date.now());
  }
  window.Feed = {
    status,
    hasAccount: () => !!cred() && !status.loginFailed,
    pace: () => status.source === 'adsb.fi' ? 10000 : Core.pollMs(Feed.hasAccount(), status.remaining),
    async poll(ap, nm) {
      if (Date.now() >= blockedUntil) {
        try { const l = await openSky(ap, nm); status.source = 'OpenSky'; status.error = ''; return l; }
        catch (e) { status.error = String(e.message || e); if (blockedUntil < Date.now()) blockedUntil = Date.now() + 30000; }
      }
      const l = await adsbFi(ap, nm); status.source = 'adsb.fi'; return l;
    }
  };
})();

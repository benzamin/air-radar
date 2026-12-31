/* Local aircraft + route database. Files are fetched when first needed, kept on the TV (IndexedDB),
   and refreshed after launch once they are older than REFRESH_DAYS. Old data stays usable offline. */
(function () {
  'use strict';
  const DAY = 864e5, REFRESH_DAYS = 7;
  const RAW = 'https://raw.githubusercontent.com/';
  const mem = new Map(), busy = new Set(), retryAt = new Map(); let db = null, changed = () => {};
  const status = { files: 0, updated: 0, updating: false, error: '' };

  const open = () => new Promise(ok => {
    try {
      const r = indexedDB.open('airradar', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => ok(r.result); r.onerror = () => ok(null);
    } catch (e) { ok(null); }
  });
  function put(k, v) { mem.set(k, v); try { if (db) db.transaction('files', 'readwrite').objectStore('files').put(v, k); } catch (e) { /* memory only */ } }
  function loadAll() {
    return new Promise(ok => {
      if (!db) return ok();
      const c = db.transaction('files').objectStore('files').openCursor();
      c.onsuccess = () => { const x = c.result; if (!x) return ok(); mem.set(x.key, x.value); x.continue(); };
      c.onerror = () => ok();
    });
  }
  function url(k) {
    const id = k.slice(2);
    return k[0] === 'r' ? RAW + 'vradarserver/standing-data/main/routes/schema-01/' + id[0] + '/' + id + '-all.csv'
                        : RAW + 'wiedehopf/tar1090-db/master/db/' + id + '.js';
  }
  async function unzip(u8) {
    if (u8[0] !== 0x1f || u8[1] !== 0x8b) return new TextDecoder().decode(u8);
    return new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  }
  async function download(k) {
    if (busy.has(k) || (retryAt.get(k) || 0) > Date.now()) return false;
    busy.add(k);
    try {
      const r = await Net.get(url(k), { timeout: 30000 });
      if (r.status === 404) put(k, { t: Date.now(), v: null });
      else if (r.status === 200) put(k, { t: Date.now(), v: k[0] === 'r' ? Core.parseRoutes(r.text()) : JSON.parse(await unzip(r.bytes)) });
      else throw new Error('HTTP ' + r.status);
      status.error = ''; count(); changed(); return true;
    } catch (e) { status.error = String(e.message || e); retryAt.set(k, Date.now() + 60000); return false; }
    finally { busy.delete(k); }
  }
  function count() { status.files = mem.size; let t = 0; mem.forEach(x => { t = Math.max(t, x.t); }); status.updated = t; }
  const need = k => { const x = mem.get(k); if (x) return x.v; download(k); return undefined; };

  window.Store = {
    status, REFRESH_DAYS,
    async init(onChange) { changed = onChange; db = await open(); await loadAll(); count(); },
    route(cs) {
      if (!/^[A-Z]{3}[0-9][0-9A-Z]*$/.test(cs)) return null;
      const t = need('r/' + cs.slice(0, 3)); return t && t[cs] ? t[cs].split('-') : null;
    },
    aircraft(hex) {
      if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
      const r = Core.shardFind(hex, k => need('a/' + k));
      return r.hit ? { reg: r.hit[0], type: r.hit[1], model: Core.prettyModel(r.hit[3]) } : null;
    },
    async refresh(force) {
      if (status.updating) return; status.updating = true;
      const old = [...mem].filter(([, x]) => force || Date.now() - x.t > REFRESH_DAYS * DAY).map(([k]) => k);
      for (const k of old) { await download(k); await new Promise(r => setTimeout(r, 400)); }
      status.updating = false;
    }
  };
})();

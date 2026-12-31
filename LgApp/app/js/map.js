/* Map pictures, drawn once per airport and range. 100 and 50 NM use the bundled offline map.
   25, 10 and 5 NM add streets, water and place names from OpenFreeMap; without internet they
   fall back to the bundled map. */
(function () {
  'use strict';
  const Q = 500, D = Math.PI / 180, loaded = {}, waiting = {};
  window.MAPCELL = (k, d) => { loaded[k] = d; };
  // cells are 10 x 10 degrees, stored in files of 30 x 30 degrees
  const load = k => { const f = k.split('_').map(v => Math.floor(v / 30) * 30).join('_'); return waiting[f] || (waiting[f] = new Promise(ok => {
    const s = document.createElement('script'); s.src = 'data/map/' + f + '.js'; s.onload = s.onerror = ok; document.head.appendChild(s);
  })); };

  /* ---- OpenFreeMap vector tiles ---- */
  let template = null;
  async function tileUrl() {
    if (template) return template;
    const r = await Net.get('https://tiles.openfreemap.org/planet'); if (r.status !== 200) throw new Error('map ' + r.status);
    return (template = r.json().tiles[0]);
  }
  const X = (lon, z) => (lon + 180) / 360 * 2 ** z, Y = (lat, z) => (1 - Math.asinh(Math.tan(lat * D)) / Math.PI) / 2 * 2 ** z;
  async function tiles(ap, reachX, reachY, z) {
    const bx = Core.bbox(ap, reachX), by = Core.bbox(ap, reachY), n = 2 ** z, want = [], out = [], t = await tileUrl();
    for (let x = Math.floor(X(bx.w, z)); x <= X(bx.e, z); x++) for (let y = Math.max(0, Math.floor(Y(by.n, z))); y <= Math.min(n - 1, Y(by.s, z)); y++) want.push([x, y]);
    if (want.length > 40) throw new Error('too many tiles');
    const work = async () => { for (let w; (w = want.shift());) {
      const r = await Net.get(t.replace('{z}', z).replace('{x}', ((w[0] % n) + n) % n).replace('{y}', w[1]), { cache: 'default', timeout: 20000 });
      if (r.status === 200 && r.bytes.length) out.push({ x: w[0], y: w[1], n, t: readTile(r.bytes) }); else if (r.status !== 204 && r.status !== 404 && r.status !== 200) throw new Error('map ' + r.status);
    } };
    await Promise.all([work(), work(), work(), work()]); return out;
  }
  const latin = s => s && /^[\u0000-\u024f\u1e00-\u1eff\u2010-\u2019]+$/.test(s);
  const nameOf = p => [p['name:latin'], p.name_en, p.name_int, p.name].find(latin);

  /* Covers the whole screen, so the map runs on past the radar circle. pxNm = pixels per NM. */
  window.MapArt = {
    async draw(ap, nm, pxNm, W, H) {
      let near = null; if (nm <= 25) { try { near = await tiles(ap, W / 2 / pxNm, H / 2 / pxNm, nm === 25 ? 9 : nm === 10 ? 11 : 12); } catch (e) { console.warn('detail map', e); } }
      const reach = Math.hypot(W, H) / 2 / pxNm, b = Core.bbox(ap, reach), keys = [];
      for (let x = Math.floor(b.w / 10) * 10; x <= b.e; x += 10) for (let y = Math.floor(b.s / 10) * 10; y <= b.n; y += 10) {
        const k = ((x + 540) % 360 - 180) + '_' + y; if (MAPINDEX.indexOf(k) >= 0 && keys.indexOf(k) < 0) keys.push(k);
      }
      await Promise.all(keys.map(load));
      const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
      const pt = (lon, lat) => { const p = Core.toXY(ap, lat, lon); return [W / 2 + p.x * pxNm, H / 2 - p.y * pxNm]; };
      const line = a => { let x = 0, y = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; const p = pt(x / Q, y / Q); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); } };
      const poly = (k, fill) => { g.fillStyle = fill; keys.forEach(n => (loaded[n] && loaded[n][k] || []).forEach(rings => { g.beginPath(); rings.forEach(r => { line(r); g.closePath(); }); g.fill('evenodd'); })); };
      const lines = (k, st, w, dash) => { g.strokeStyle = st; g.lineWidth = w; g.setLineDash(dash || []); g.beginPath(); keys.forEach(n => (loaded[n] && loaded[n][k] || []).forEach(line)); g.stroke(); g.setLineDash([]); };
      g.lineJoin = 'round'; g.lineCap = 'round';
      const cities = [], WATER = '#05202a', LAND = '#0a1312';
      g.fillStyle = near ? LAND : WATER; g.fillRect(0, 0, W, H);
      if (near) detail(g, near, pt, cities, nm, WATER);
      else { poly('land', LAND); poly('urban', '#182826'); poly('lakes', WATER); lines('adm1', '#1a322f', 1.2); lines('rivers', '#12485a', 2.2); }
      lines('border', '#47706a', 1.8, [12, 6]);
      runways(g, ap, nm, pxNm, pt);
      if (!near || !cities.length) keys.forEach(n => (loaded[n] && loaded[n].cities || []).forEach(q => cities.push([q[0], q[1], q[2], q[3]])));
      cities.sort((a, z) => z[3] - a[3]);
      const used = [[W / 2 - 34, H / 2 - 34, 68, 68]], names = {}; let n = 0; const most = { 100: 34, 50: 26, 25: 24, 10: 22, 5: 20 }[nm];
      g.font = '18px B612'; g.textBaseline = 'middle';
      for (const q of cities) {
        const p = Array.isArray(q[1]) ? q[1] : pt(q[1], q[2]); if (names[q[0]] || p[0] < 30 || p[0] > W - 30 || p[1] < 30 || p[1] > H - 30) continue;
        const w = g.measureText(q[0]).width, r = [p[0] - 12, p[1] - 26, w + 40, 52];
        if (used.some(u => r[0] < u[0] + u[2] && u[0] < r[0] + r[2] && r[1] < u[1] + u[3] && u[1] < r[1] + r[3])) continue;
        names[q[0]] = 1; used.push(r); g.fillStyle = '#5d7d79'; g.beginPath(); g.arc(p[0], p[1], 2.6, 0, 7); g.fill();
        g.lineWidth = 4; g.strokeStyle = 'rgba(6,14,13,.8)'; g.strokeText(q[0], p[0] + 10, p[1]); g.fillStyle = '#66827e'; g.fillText(q[0], p[0] + 10, p[1]);
        if (++n >= most) break;
      }
      return { img: c, rough: nm <= 25 && !near, osm: !!near };
    }
  };

  /* Real runways, plus a faint dashed centreline out to 5 NM so approaches are easy to follow. */
  function runways(g, ap, nm, pxNm, pt) {
    ap.runways.forEach(r => {
      const a = pt(r[0], r[1]), z = pt(r[2], r[3]), L = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1, ux = (z[0] - a[0]) / L, uy = (z[1] - a[1]) / L;
      if (nm <= 25) { const e = 5 * pxNm; g.strokeStyle = 'rgba(150,190,184,.3)'; g.lineWidth = 1.5; g.setLineDash([10, 12]); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(a[0] - ux * e, a[1] - uy * e); g.moveTo(z[0], z[1]); g.lineTo(z[0] + ux * e, z[1] + uy * e); g.stroke(); g.setLineDash([]); }
      g.strokeStyle = '#a9c4c0'; g.lineWidth = nm <= 5 ? 6 : nm <= 10 ? 4 : 3; g.lineCap = 'butt'; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(z[0], z[1]); g.stroke(); g.lineCap = 'round';
    });
  }

  function detail(g, set, pt, cities, nm, WATER) {
    const each = (layer, keep, draw) => set.forEach(o => { const L = o.t.layers[layer]; if (!L) return;
      const E = L.extent, at = p => { const y = (o.y + p.y / E) / o.n; return pt((o.x + p.x / E) / o.n * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / D); };
      g.save(); g.beginPath();                          // clip to the tile: neighbours overlap at the edges
      [[0, 0], [1, 0], [1, 1], [0, 1]].forEach((q, i) => { const p = at({ x: q[0] * E, y: q[1] * E }); const px = p[0] + (q[0] ? .5 : -.5), py = p[1] + (q[1] ? .5 : -.5); i ? g.lineTo(px, py) : g.moveTo(px, py); }); g.clip();
      for (let i = 0; i < L.length; i++) { const f = L.feature(i); if (keep(f.properties, f.type)) draw(f, at); }
      g.restore(); });
    const path = (f, at, close) => { g.beginPath(); f.loadGeometry().forEach(r => { r.forEach((p, i) => { const q = at(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); if (close) g.closePath(); }); };
    const fill = c => (f, at) => { path(f, at, true); g.fillStyle = c; g.fill('evenodd'); };
    const stroke = (c, w) => (f, at) => { path(f, at); g.strokeStyle = c; g.lineWidth = w; g.stroke(); };
    each('landuse', p => /residential|suburb|quarter|neighbourhood|commercial|industrial|retail/.test(p.class), fill('#101d1b'));
    each('water', (p, t) => t === 3, fill(WATER));
    each('waterway', p => p.class === 'river' || (nm <= 10 && p.class === 'canal'), stroke('#0c3442', 1.6));
    const k = nm <= 5 ? 1.5 : nm <= 10 ? 1.15 : .9;
    if (nm <= 10) each('transportation', p => p.class === 'secondary' || (nm <= 5 && p.class === 'tertiary'), stroke('#16302c', 1.3 * k));
    each('transportation', p => p.class === 'primary', stroke('#1c3b37', 1.7 * k));
    each('transportation', p => p.class === 'motorway' || p.class === 'trunk', stroke('#26504a', 2.3 * k));
    each('aeroway', (p, t) => t === 3 && /aerodrome|apron/.test(p.class), fill('rgba(95,140,132,.16)'));
    if (nm <= 10) each('aeroway', (p, t) => t === 2 && p.class === 'taxiway', stroke('#35544f', 1.4));
    const weight = { city: 5e6, town: 5e5, suburb: 2e5, quarter: 6e4, village: 5e4, neighbourhood: 2e4 };
    each('place', (p, t) => t === 1 && weight[p.class] && (nm < 25 || /city|town/.test(p.class)), (f, at) => {
      const s = nameOf(f.properties); if (!s || s.length > 26) return; const E = f.extent;
      const p = f.loadGeometry()[0][0]; if (p.x < 0 || p.y < 0 || p.x >= E || p.y >= E) return;
      cities.push([s, at(p), null, weight[f.properties.class] / (1 + (f.properties.rank || 9))]);
    });
  }
})();

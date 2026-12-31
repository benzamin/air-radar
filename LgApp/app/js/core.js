/* Pure logic: geometry, aircraft tracking, arrival detection, panel rotation. No DOM. */
(function (root) {
  'use strict';
  const D = Math.PI / 180, R_NM = 3440.065;
  const RULES = {
    finalHeightFt: 3000, finalDistNm: 10, landingHeightFt: 1000, focusNm: 5, focusKeepNm: 5.4,
    rotateMs: 10000, landedHoldMs: 10000, dropMs: 60000, lostMs: 20000,
    predictMs: 40000, blendMs: 2500, queueSize: 8
  };

  function distBrg(lat1, lon1, lat2, lon2) {
    const a = lat1 * D, b = lat2 * D, dl = (lon2 - lon1) * D;
    const h = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(dl / 2) ** 2;
    const y = Math.sin(dl) * Math.cos(b), x = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dl);
    return { d: 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h))), b: (Math.atan2(y, x) / D + 360) % 360 };
  }
  /* East/north offset in NM from the centre (azimuthal equidistant). */
  function toXY(c, lat, lon) {
    const p = distBrg(c.lat, c.lon, lat, lon);
    return { x: p.d * Math.sin(p.b * D), y: p.d * Math.cos(p.b * D) };
  }
  const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

  function bbox(c, nm) {
    const dLat = nm / 60, dLon = nm / 60 / Math.max(0.1, Math.cos(c.lat * D));
    return { s: c.lat - dLat, n: c.lat + dLat, w: c.lon - dLon, e: c.lon + dLon };
  }

  /* ---- feed formats -> common records ---- */
  function fromOpenSky(json, now) {
    return (json.states || []).filter(s => s[5] != null && s[6] != null).map(s => ({
      hex: s[0], cs: (s[1] || '').trim(), lon: s[5], lat: s[6],
      alt: (s[7] != null ? s[7] : s[13]) == null ? null : (s[7] != null ? s[7] : s[13]) * 3.28084,
      ground: !!s[8], gs: s[9] == null ? null : s[9] * 1.943844, trk: s[10],
      vs: s[11] == null ? null : s[11] * 196.8504,
      fix: now - Math.max(0, json.time - (s[3] || s[4])) * 1000
    }));
  }
  function fromAdsbFi(json, now) {
    return (json.ac || json.aircraft || []).filter(a => a.lat != null && a.lon != null).map(a => ({
      hex: a.hex, cs: (a.flight || '').trim(), lat: a.lat, lon: a.lon,
      alt: typeof a.alt_baro === 'number' ? a.alt_baro : (a.alt_geom == null ? null : a.alt_geom),
      ground: a.alt_baro === 'ground', gs: a.gs == null ? null : a.gs, trk: a.track == null ? null : a.track,
      vs: a.baro_rate != null ? a.baro_rate : (a.geom_rate == null ? null : a.geom_rate),
      type: a.t, reg: a.r, fix: now - (a.seen_pos || 0) * 1000
    }));
  }

  /* ---- what is this plane doing, relative to the airport? ---- */
  function motion(p, ap) {
    const g = distBrg(p.lat, p.lon, ap.lat, ap.lon);
    const height = p.alt == null ? null : Math.max(0, p.alt - ap.elev);
    return { dist: g.d, height, toward: p.trk == null ? 180 : angDiff(p.trk, g.b) };
  }
  function classify(p, ap, route, prev) {
    const m = motion(p, ap), vs = p.vs || 0, h = m.height == null ? 99999 : m.height;
    const landingLike = h < 3000 && m.dist < 10 && vs < -100 && (m.toward < 45 || m.dist < 2);
    if (route && route.length > 1) {
      const last = route[route.length - 1] === ap.icao, first = route[0] === ap.icao;
      const via = route.slice(1, -1).indexOf(ap.icao) >= 0;
      if (last && !first) return { kind: 'arrival', sure: true };
      if (first && !last) return { kind: 'departure', sure: true };
      if (via || (first && last)) return { kind: m.toward < 90 ? 'arrival' : 'departure', sure: true };
      return landingLike ? { kind: 'arrival', sure: false } : { kind: 'overflight', sure: true };
    }
    if (landingLike) return { kind: 'arrival', sure: false };
    if (h < 4000 && vs > 400 && m.dist < 4 && !(prev && prev.kind === 'arrival')) return { kind: 'departure', sure: false };
    if (m.toward < 25 && vs < -300 && h < 25000) return { kind: 'arrival', sure: false };
    if (h < 20000 && vs > 300 && m.toward > 90) return { kind: 'departure', sure: false };
    if (prev && prev.kind !== 'unknown' && !(prev.kind === 'arrival' && vs > 1000)) return prev;
    return { kind: 'unknown', sure: false };
  }

  class Tracker {
    constructor(airport) { this.ap = airport; this.planes = new Map(); this.sel = null; this.selAt = 0; this.shown = new Map(); }

    ingest(list, now, routeOf) {
      for (const r of list) {
        let p = this.planes.get(r.hex);
        if (p && r.fix <= p.fix + 200) { p.route = routeOf(r.cs || p.cs) || p.route; this._class(p, now); continue; }
        if (!p) {
          if (r.ground) continue;                       // parked/taxiing aircraft and airport vehicles
          p = { hex: r.hex, trail: [], ox: 0, oy: 0, oAt: 0, born: now };
          this.planes.set(r.hex, p);
        } else {
          const before = this.position(p, now);
          const vsKeep = p.vs, trkKeep = p.trk, gsKeep = p.gs, altKeep = p.alt;
          if (r.vs == null) r.vs = vsKeep; if (r.trk == null) r.trk = trkKeep;
          if (r.gs == null) r.gs = gsKeep; if (r.alt == null) r.alt = altKeep;
          p._from = before;
        }
        Object.assign(p, r, { cs: r.cs || p.cs || '', type: r.type || p.type, reg: r.reg || p.reg });
        if (p._from) {                                   // glide out the jump instead of snapping
          const q = this._predict(p, now);
          p.ox = p._from.lat - q.lat; p.oy = p._from.lon - q.lon; p.oAt = now; p._from = null;
          if (Math.abs(p.ox) > 0.15 || Math.abs(p.oy) > 0.15) p.ox = p.oy = 0;
        }
        p.trail.push([p.lat, p.lon]); if (p.trail.length > 40) p.trail.shift();
        p.route = routeOf(p.cs) || null;
        this._class(p, now);
      }
      this.expire(now);
    }

    _class(p, now) {
      const c = classify(p, this.ap, p.route, p.cls), m = motion(p, this.ap), vs = p.vs || 0;
      p.cls = c; p.height = m.height;
      if (p.ground) {
        if (p.phase === 'final' || p.phase === 'landing') { p.phase = 'landed'; p.endAt = now; }
        else if (p.phase !== 'landed' && p.phase !== 'lost') p.phase = 'ground';
        return;
      }
      if (p.phase === 'landed') return;
      const h = m.height == null ? 99999 : m.height;
      const was = p.phase === 'final' || p.phase === 'landing' || p.phase === 'lost';
      const start = c.kind === 'arrival' && h < RULES.finalHeightFt && m.dist <= RULES.finalDistNm &&
        (vs < -100 || h < RULES.landingHeightFt && vs < 100) && (m.dist < 2 || m.toward < 45);
      const keep = was && vs < 500 && h < RULES.finalHeightFt + 500 && m.dist < RULES.finalDistNm + 2;
      p.phase = (start || keep) ? (h < RULES.landingHeightFt ? 'landing' : 'final') : 'air';
    }

    expire(now) {
      for (const [k, p] of this.planes) {
        const age = now - p.fix;
        if ((p.phase === 'final' || p.phase === 'landing') && age > RULES.lostMs && (p.height || 0) < 1500) { p.phase = 'lost'; p.endAt = now; }
        const ended = (p.phase === 'landed' || p.phase === 'lost') && now - p.endAt > RULES.landedHoldMs;
        if (ended || p.phase === 'ground' || age > RULES.dropMs) { this.planes.delete(k); this.shown.delete(k); }
      }
    }

    _predict(p, now) {
      const t = Math.min(RULES.predictMs, Math.max(0, now - p.fix)) / 3600000;
      if (p.gs == null || p.trk == null || p.ground || p.phase === 'lost') return { lat: p.lat, lon: p.lon };
      const d = p.gs * t / 60;
      return { lat: p.lat + d * Math.cos(p.trk * D), lon: p.lon + d * Math.sin(p.trk * D) / Math.cos(p.lat * D) };
    }
    position(p, now) {
      const q = this._predict(p, now), k = Math.max(0, 1 - (now - p.oAt) / RULES.blendMs), e = k * k * (3 - 2 * k);
      return { lat: q.lat + p.ox * e, lon: q.lon + p.oy * e };
    }
    live(p, now) {
      const q = this.position(p, now), g = distBrg(q.lat, q.lon, this.ap.lat, this.ap.lon);
      return { lat: q.lat, lon: q.lon, dist: g.d, eta: p.gs > 60 ? g.d / p.gs * 60 : null };
    }

    /* Planes for the panel: nearest arrivals; if there are none, the nearest other traffic. */
    /* Focus = one plane fills the panel and the view zooms in. Landings always beat take-offs. */
    queue(now, rangeNm, showOthers) {
      const all = [];
      for (const p of this.planes.values()) {
        const d = this.live(p, now).dist;
        if (d <= rangeNm) all.push({ p, d });
      }
      all.sort((a, b) => a.d - b.d);
      const arr = all.filter(o => o.p.cls.kind === 'arrival');
      const use = arr.length ? arr : (showOthers === false ? [] : all);
      return use.slice(0, RULES.queueSize).map(o => o.p);
    }
    focus(now) {
      const done = p => p.phase === 'landed' || p.phase === 'lost';
      const landing = p => p.phase === 'final' || p.phase === 'landing';
      const leaving = p => p.phase === 'air' && p.cls.kind === 'departure' && p.height != null && p.height < 15000 && (p.vs || 0) > -300;
      const cur = this.planes.get(this.sel);
      if (cur && done(cur)) return cur;                 // hold the "landed" message briefly
      for (const want of [landing, leaving]) {
        let best = null, bd = 1e9, curD = 1e9;
        for (const p of this.planes.values()) {
          if (!want(p)) continue;
          const d = this.live(p, now).dist, held = p === cur && this.locked;
          if (d > (held ? RULES.focusKeepNm : RULES.focusNm)) continue;
          if (p === cur) curD = d;
          if (d < bd) { bd = d; best = p; }
        }
        if (best) return this.locked && curD - bd < 1 ? cur : best;
      }
      return null;
    }
    select(now, rangeNm, showOthers) {
      const lock = this.focus(now);
      if (lock) { if (this.sel !== lock.hex) this._pick(lock, now); this.locked = true; return lock; }
      const q = this.queue(now, rangeNm, showOthers), cur = this.planes.get(this.sel);
      const wasLocked = this.locked; this.locked = false;
      if (cur && q.indexOf(cur) >= 0 && !wasLocked && now - this.selAt < RULES.rotateMs) return cur;
      if (!q.length) { this.sel = null; return null; }
      const seen = p => this.shown.get(p.hex) || 0;     // longest-unseen first = fair round robin
      let next = null;
      for (const p of q) if ((p !== cur || q.length === 1) && (!next || seen(p) < seen(next))) next = p;
      this._pick(next, now); return next;
    }
    step(now, dir, rangeNm, showOthers) {
      const q = this.queue(now, rangeNm, showOthers); if (!q.length) return;
      const i = q.findIndex(p => p.hex === this.sel);
      this._pick(q[(i + dir + q.length) % q.length], now);
    }
    _pick(p, now) { this.sel = p.hex; this.selAt = now; this.shown.set(p.hex, now); }
  }

  const RANGES = [100, 50, 25, 10, 5];
  const ringStep = r => r > 72 ? 25 : r > 32 ? 10 : r > 15 ? 5 : r > 7 ? 2 : 1;

  /* ---- polling pace: keep inside the daily credit allowance ---- */
  function pollMs(hasAccount, remaining) {
    if (!hasAccount) return 15000;
    if (remaining == null || remaining > 400) return 5000;
    return remaining > 100 ? 15000 : 60000;
  }

  /* ---- tar1090-db shard lookup ---- */
  function shardFind(hex, getShard) {                  // getShard(key) -> object | null | undefined(not loaded)
    hex = hex.toUpperCase();
    for (let n = 1; n < 6; n++) {
      const key = hex.slice(0, n), s = getShard(key);
      if (s === undefined) return { need: key };
      if (!s) return { hit: null };
      const rec = s[hex.slice(n)]; if (rec) return { hit: rec };
      if (!s.children || s.children.indexOf(hex.slice(0, n + 1)) < 0) return { hit: null };
    }
    return { hit: null };
  }
  function parseRoutes(csv) {
    const o = {};
    csv.split(/\r?\n/).slice(1).forEach(l => { const c = l.split(','); if (c.length >= 5) o[c[0]] = c[4]; });
    return o;
  }
  function prettyModel(s) {
    return (s || '').toLowerCase().replace(/[a-z]+/g, (w, i, t) => {
      const code = /\d/.test(t[i - 1] || '') || /\d/.test(t[i + w.length] || '') || (w.length < 3 && w !== 'de') || /^(atr|bae|dhc|erj|crj)$/.test(w);
      return code ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1);
    }).replace(/^Airbus A-/, 'Airbus A').replace(/^(ATR)[- ]+(ATR)?[- ]*/, 'ATR ');
  }

  const api = { RULES, RANGES, ringStep, distBrg, toXY, angDiff, bbox, fromOpenSky, fromAdsbFi, motion, classify, Tracker, pollMs, shardFind, parseRoutes, prettyModel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof window !== 'undefined' ? window : this);

/* Radar canvas: map, rings, sweep, planes, labels. */
(function () {
  'use strict';
  const W = 1920, H = 1080, R = 492, PAD = 40, D = Math.PI / 180;
  const AMB = [212, 146, 42], SEL = 'rgb(' + AMB + ')', amb = a => 'rgba(' + AMB + ',' + a + ')', TEAL = [95, 224, 207];
  const cv = document.getElementById('radar'), g = cv.getContext('2d');
  let maps = {}, mapKey = '', range = 100, from = 100, to = 100, zoomAt = -1e9, zoomMs = 1600, retry = 0, cx = 640;
  const PLANE = [[0,-15],[2,-11],[2.2,-4],[14,4],[14,7],[2.2,3],[1.7,10],[6,13.5],[6,15.5],[0,14],[-6,15.5],[-6,13.5],[-1.7,10],[-2.2,3],[-14,7],[-14,4],[-2.2,-4],[-2,-11]];
  const HEAVY = /^(A3[03458]|B7[4678]|B77|IL9|MD11|A124|C17)/, SMALL = /^(AT[4-7]|DH8|C[0-9]{3}|P|BE|L410|E1[1-4])/;
  const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);

  const sweep = document.createElement('canvas'); sweep.width = sweep.height = R * 2;
  (() => { const s = sweep.getContext('2d'); s.translate(R, R);
    for (let i = 0; i < 160; i++) { const a = -Math.PI / 2 - i * 0.4 * D; s.fillStyle = 'rgba(60,200,180,' + (0.17 * Math.pow(1 - i / 160, 2)).toFixed(4) + ')'; s.beginPath(); s.moveTo(0, 0); s.arc(0, 0, R, a - 0.42 * D, a); s.fill(); } })();

  window.View = {
    R, range: () => range,
    async setAirport(ap) {
      const run = ap.icao + '/' + Date.now(); mapKey = run; maps = {}; clearTimeout(retry);
      const make = async list => {
        for (const nm of list) { const m = await MapArt.draw(ap, nm, R / nm, W + PAD * 2 + 560, H + PAD * 2); if (mapKey !== run) return; maps[nm] = m; }
        const rough = Core.RANGES.filter(nm => maps[nm].rough); if (rough.length) retry = setTimeout(() => make(rough), 120000);
      };
      const first = Core.RANGES.indexOf(to) >= 0 ? to : 100; await make([first].concat(Core.RANGES.filter(x => x !== first)));
    },
    zoom(nm, now) { if (nm !== to) { from = range; to = nm; zoomAt = now; zoomMs = 1200 + 500 * Math.abs(Math.log2(from / to)); } },
    osm: () => { const m = maps[Core.RANGES.slice().reverse().find(r => r >= range * 0.98)]; return !!(m && m.osm); },
    layout(flip) { cx = flip ? W - 640 : 640; },

    draw(now, tr, sel, opt) {
      const k = ease((now - zoomAt) / zoomMs); range = Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * k);
      const px = R / range, cy = H / 2;
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      g.translate(opt.sx, opt.sy);
      const put = (nm, a) => { const m = maps[nm] && maps[nm].img; if (!m || a <= 0) return; const s = nm / range; g.globalAlpha = a; g.drawImage(m, cx - m.width * s / 2, cy - m.height * s / 2, m.width * s, m.height * s); g.globalAlpha = 1; };
      const have = Core.RANGES.filter(r => maps[r]), wide = have.filter(r => r >= range - .01).pop(), close = have.find(r => r < range - .01);
      if (wide) put(wide, 1); if (close) put(close, wide ? Math.max(0, Math.min(1, (close / range - .72) / .26)) : 1);
      // fade the map away outside the radar circle
      const v = g.createRadialGradient(cx, cy, R, cx, cy, R + 330); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(.12, 'rgba(0,0,0,.5)'); v.addColorStop(1, 'rgba(0,0,0,.96)');
      g.fillStyle = v; g.fillRect(-PAD, -PAD, W + PAD * 2, H + PAD * 2);

      // rings
      g.lineWidth = 1.5; g.font = '17px B612M'; g.textBaseline = 'middle'; g.textAlign = 'center';
      const stepNm = Core.ringStep(range);
      for (let r = stepNm; r < range * .97; r += stepNm) { g.strokeStyle = 'rgba(95,224,207,.15)'; g.beginPath(); g.arc(cx, cy, r * px, 0, 7); g.stroke(); g.fillStyle = 'rgba(150,185,180,.55)'; g.fillText(r, cx, cy + r * px - 13); }
      g.strokeStyle = 'rgba(95,224,207,.38)'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke();
      for (let a = 0; a < 360; a += 10) { const l = a % 30 ? 7 : 14, s = Math.sin(a * D), c = Math.cos(a * D); g.beginPath(); g.moveTo(cx + R * s, cy - R * c); g.lineTo(cx + (R - l) * s, cy - (R - l) * c); g.stroke(); }
      g.fillStyle = 'rgba(170,200,196,.7)'; g.font = '700 20px B612';
      [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]].forEach(q => g.fillText(q[0], cx + q[1] * (R - 32), cy + q[2] * (R - 32)));
      // sweep
      const ang = (now / 8000 % 1) * 360; g.save(); g.translate(cx, cy); g.rotate(ang * D); g.drawImage(sweep, -R, -R); g.restore();
      // airport
      g.strokeStyle = 'rgba(220,240,236,.8)'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, 13, 0, 7); g.stroke();
      if (!tr) return;

      const pos = (lat, lon) => { const p = Core.toXY(tr.ap, lat, lon); return [cx + p.x * px, cy - p.y * px, Math.hypot(p.x, p.y)]; };
      const list = [];
      for (const p of tr.planes.values()) {
        if (!opt.others && p.cls.kind !== 'arrival' && p !== sel) continue;
        const q = tr.position(p, now), xy = pos(q.lat, q.lon); if (xy[2] > range * (p === sel ? 1.04 : 0.995)) continue;
        list.push({ p, x: xy[0], y: xy[1], brg: (Math.atan2(xy[0] - cx, cy - xy[1]) / D + 360) % 360 });
      }
      list.sort((a, b) => (a.p === sel) - (b.p === sel) || (a.p.cls.kind === 'arrival') - (b.p.cls.kind === 'arrival'));
      g.save(); g.beginPath(); g.arc(cx, cy, R, 0, 7); g.clip();
      for (const o of list) {
        const p = o.p, on = p === sel, arr = p.cls.kind === 'arrival';
        const glow = Math.max(0, 1 - ((ang - o.brg + 360) % 360) / 150), a = arr ? .82 + .18 * glow : .5 + .2 * glow;
        o.col = on ? SEL : 'rgba(' + TEAL + ',' + a.toFixed(2) + ')'; o.on = on; o.arr = arr; if (opt.focus && !on) o.col = 'rgba(' + TEAL + ',' + (arr ? .5 : .3) + ')';
        if (p.trail.length > 1) { g.strokeStyle = on ? amb(.5) : 'rgba(' + TEAL + ',' + (arr ? .26 : .12) + ')'; g.lineWidth = on ? 2.5 : 1.6; g.beginPath(); p.trail.forEach((t, i) => { const q = pos(t[0], t[1]); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.lineTo(o.x, o.y); g.stroke(); }
        if (on && arr) { g.strokeStyle = amb(.4); g.lineWidth = 1.6; g.setLineDash([6, 9]); g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(cx, cy); g.stroke(); g.setLineDash([]); }
      }
      g.restore();
      for (const o of list) {
        const t = o.p.type || '', s = (o.on ? 1.25 : 1) * (HEAVY.test(t) ? 1.2 : SMALL.test(t) ? .85 : 1);
        g.save(); g.translate(o.x, o.y);
        if (o.on) { g.strokeStyle = SEL; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, 29 + 2.5 * Math.sin(now / 350), 0, 7); g.stroke(); }
        g.rotate((o.p.trk || 0) * D); g.scale(s, s); g.beginPath(); PLANE.forEach((q, i) => i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])); g.closePath();
        g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.8)'; g.stroke(); g.fillStyle = o.col; g.fill(); g.restore();
      }
      labels(list);
    }
  };

  /* Callsigns: try spots around the plane, keep the previous spot if it still fits so labels don't hop about. */
  const SPOTS = [[1, 0], [-1, 0], [1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1], [0, 1]];
  function labels(list) {
    const used = list.map(o => { const r = o.on ? 32 : 15; return { o, b: [o.x - r, o.y - r, 2 * r, 2 * r] }; });
    used.push({ o: null, b: [cx - 16, H / 2 - 16, 32, 32] });
    const hit = (b, o) => used.reduce((n, u) => n + (u.o !== o && b[0] < u.b[0] + u.b[2] && u.b[0] < b[0] + b[2] && b[1] < u.b[1] + u.b[3] && u.b[1] < b[1] + b[3] ? 1 : 0), 0);
    g.textBaseline = 'middle'; g.textAlign = 'left';
    for (const o of list.slice().reverse()) {
      const s = o.p.cs || o.p.reg || o.p.hex.toUpperCase(), h = o.on ? 26 : 22; g.font = (o.on ? '700 23px' : '19px') + ' B612M';
      const w = g.measureText(s).width, gap = o.on ? 36 : 20; let best = null;
      const prev = o.p._spot; const tries = []; for (const far of [1, 2.1]) SPOTS.forEach((q, i) => tries.push([q, far, i + (far > 1 ? 8 : 0)]));
      if (prev != null) tries.sort((a, b) => (b[2] === prev) - (a[2] === prev));
      for (const [q, far, id] of tries) {
        const x = o.x + q[0] * gap * far + (q[0] < 0 ? -w : q[0] === 0 ? -w / 2 : 0), y = o.y + q[1] * (q[0] ? 17 : gap + 4) * far;
        const b = [x - 2, y - h / 2, w + 4, h], n = hit(b, o); if (!best || n < best.n) best = { n, x, y, b, id, far }; if (!n) break;
      }
      o.p._spot = best.id; used.push({ o, b: best.b });
      if (best.far > 1) { g.strokeStyle = 'rgba(' + TEAL + ',.3)'; g.lineWidth = 1; g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(Math.max(best.x, Math.min(o.x, best.x + w)), best.y); g.stroke(); }
      g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(s, best.x, best.y); g.fillStyle = o.col; g.fillText(s, best.x, best.y);
    }
  }
})();

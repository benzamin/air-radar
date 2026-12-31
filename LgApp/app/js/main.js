(function () {
  'use strict';
  const $ = id => document.getElementById(id), stage = $('stage');
  const DEF = { airport: APP_CONFIG.airport, range: 100, autoZoom: true, others: true, hours: 2, demo: false };
  let S = Object.assign({}, DEF); try { Object.assign(S, JSON.parse(localStorage.getItem('airradar') || '{}')); } catch (e) { /* defaults */ }
  if (/[?&]demo/.test(location.search)) S.demo = true;
  const save = () => { try { localStorage.setItem('airradar', JSON.stringify(S)); } catch (e) { /* not kept */ } };
  const toAp = a => ({ icao: a[0], iata: a[1], name: a[2], city: a[3] || a[2], country: a[4], lat: a[5], lon: a[6], elev: a[7], runways: a[8], tz: a[9] });
  const RANGE = 100;                                     // one request always covers 100 NM; closer ranges are zooms
  if (Core.RANGES.indexOf(S.range) < 0) S.range = 100;
  let ap, tr, pollTimer, gen = 0, started = Date.now(), asleep = false, lastOk = 0, sel = null, zoomedUntil = 0, sx = 0, sy = 0, flip = false;

  /* ---------- data ---------- */
  const routeOf = cs => S.demo ? (Demo.info[cs] || {}).route : Store.route(cs || '');
  function details(p) {
    if (S.demo) return Demo.info[p.cs] || {};
    const a = Store.aircraft(p.hex) || {}; return { type: a.type || p.type, reg: a.reg || p.reg, model: a.model || p.type };
  }
  function setAirport(code) {
    const a = AIRPORTS.find(x => x[0] === code) || AIRPORTS.find(x => x[0] === 'VGHS');
    ap = toAp(a); S.airport = ap.icao; save(); restart(); View.setAirport(ap);
    $('apCode').textContent = ap.iata; $('apName').textContent = ap.city;
  }
  function restart() { gen++; tr = new Core.Tracker(ap); sel = null; lastOk = 0; clearTimeout(pollTimer); poll(); }
  async function poll() {
    const mine = gen, t = Date.now(); if (asleep || document.hidden) return;
    try {
      const l = await (S.demo ? Demo.poll(ap) : Feed.poll(ap, RANGE)); if (mine !== gen) return;
      const now = Date.now(); tr.ingest(l.filter(p => Core.distBrg(p.lat, p.lon, ap.lat, ap.lon).d <= RANGE + 3), now, routeOf); lastOk = now;
      for (const p of tr.planes.values()) { const d = details(p); p.type = d.type || p.type; p.reg = d.reg || p.reg; }
    } catch (e) { if (mine !== gen) return; console.warn('poll', e); }
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, Math.max(500, (S.demo ? 5000 : Feed.pace()) - (Date.now() - t)));
  }

  /* ---------- panel ---------- */
  const place = c => { const x = PLACES[c]; return x ? { code: x[0], city: x[1].replace(/\s*\(.*/, '') } : { code: c, city: '' }; };
  const n = (x, step) => x == null ? '–' : (Math.round(x / step) * step).toLocaleString('en-US');
  const TAG = { final: 'Final approach', landing: 'LANDING', landed: 'LANDED', lost: 'Likely landed' };
  function tagOf(p) {
    if (TAG[p.phase]) return TAG[p.phase];
    const k = p.cls.kind;
    if (k === 'arrival') return p.cls.sure ? 'Arriving at ' + ap.iata : 'Probable ' + ap.iata + ' arrival';
    if (k === 'departure' && tr.locked) return 'Taking off from ' + ap.iata;
    if (k === 'departure') return (p.cls.sure ? 'Departed ' : 'Probably departed ') + ap.iata;
    return k === 'overflight' ? 'Passing over' : 'Route unknown';
  }
  const set = (id, v) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
  /* Time at the selected airport. The city is named only when it differs from the TV's own time. */
  let fmt = null, fmtTz = '';
  function clock(now) {
    if (fmtTz !== ap.tz) { fmtTz = ap.tz; const o = { hour: 'numeric', minute: '2-digit', hour12: true }; try { fmt = new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: ap.tz }, o)); } catch (e) { fmt = new Intl.DateTimeFormat('en-US', o); } }
    const p = {}; fmt.formatToParts(now).forEach(x => { p[x.type] = x.value; });
    const d = new Date(now), h = d.getHours(), here = (h % 12 || 12) === +p.hour && d.getMinutes() === +p.minute && (h < 12 ? 'AM' : 'PM') === p.dayPeriod;
    return { time: p.hour + ':' + p.minute, ampm: p.dayPeriod, zone: here ? '' : 'Time in ' + ap.city.replace(/\s*\(.*/, '') };
  }
  function panel(now) {
    const c = clock(now); set('time', c.time); set('ampm', c.ampm); set('zone', c.zone);
    $('card').hidden = !sel;
    if (sel) {
      const p = sel, i = details(p), L = tr.live(p, now), al = AIRLINES[(p.cs || '').slice(0, 3)], r = p.route, arr = p.cls.kind === 'arrival';
      set('tag', tagOf(p)); set('cs', p.cs || p.reg || p.hex.toUpperCase());
      set('airline', S.demo ? 'Demo flight' : al && /^[A-Z]{3}\d/.test(p.cs) ? al[0] : p.reg || 'Unknown operator');
      const a = r ? place(r[0]) : { code: '???', city: 'Unknown' }, z = r ? place(r[r.length - 1]) : arr ? { code: ap.iata + '?', city: 'Probable' } : { code: '???', city: 'Unknown' };
      set('from', a.code); set('fromCity', a.city); set('to', z.code); set('toCity', z.city);
      set('model', [i.model || 'Aircraft type unknown', i.reg].filter(Boolean).join('  ·  '));
      set('alt', n(p.alt, 25)); set('trend', p.vs > 200 ? '▲' : p.vs < -200 ? '▼' : ''); set('spd', n(p.gs, 1)); set('dst', L.dist.toFixed(L.dist < 10 ? 1 : 0));
      const showEta = arr && L.eta != null && p.phase !== 'landed' && p.phase !== 'lost'; $('etaL').parentNode.style.visibility = showEta ? '' : 'hidden';
      set('eta', showEta ? (L.eta < 1 ? '<1' : '~' + Math.round(L.eta)) : '');
      $('bar').firstElementChild.style.transform = 'scaleX(' + (tr.locked ? 1 : Math.max(0, 1 - (now - tr.selAt) / Core.RULES.rotateMs)).toFixed(3) + ')';
    }
    const q = tr.queue(now, S.range, S.others), anyArr = q.some(p => p.cls.kind === 'arrival');
    const stale = now - lastOk > 45000;
    set('empty', !lastOk ? (Feed.status.error && now - started > 15000 ? 'Can’t get flight data right now. Trying again.' : 'Looking for aircraft…')
      : stale ? 'Flight data stopped ' + Math.round((now - lastOk) / 60000 + .5) + ' min ago. Trying again.' : q.length ? '' : S.others ? 'No aircraft within ' + S.range + ' NM.' : 'No arrivals within ' + S.range + ' NM.');
    set('nextT', q.length ? (anyArr ? 'Arrivals, nearest first' : 'No arrivals. Nearest aircraft') : '');
    const at = q.indexOf(sel), five = at < 5 ? q.slice(0, 5) : q.slice(0, 4).concat(sel); // keep the shown plane in the list
    const rows = five.map(p => { const L = tr.live(p, now), r = p.route, o = r ? place(r[0]) : null; return [p === sel, p.cs || p.reg || p.hex, o ? o.city || o.code : details(p).model || '', Math.round(L.dist) + ' NM']; });
    const html = JSON.stringify(rows); if (html !== panel.last) {
      panel.last = html; const ol = $('list'); ol.textContent = '';
      rows.forEach(r => { const li = document.createElement('li'); if (r[0]) li.className = 'on'; ['b', 'span', 'em'].forEach((t, i) => { const e = document.createElement(t); e.textContent = r[i + 1]; li.appendChild(e); }); ol.appendChild(li); });
    }
    set('foot', (S.demo ? 'DEMO. These flights are not real' : (Feed.status.source || 'Connecting') + (Feed.status.source && !Feed.hasAccount() ? ' (no account)' : '')) + '  ·  ' + Math.round(View.range()) + ' NM' + (View.osm() ? '  ·  © OpenMapTiles © OpenStreetMap' : ''));
  }

  /* ---------- frame loop (30 fps) ---------- */
  let last = 0, lastPanel = 0;
  function frame() {
    requestAnimationFrame(frame); const now = Date.now(); if (asleep || document.hidden || now - last < 31) return; last = now;
    if (now - lastPanel > 200) {
      lastPanel = now; tr.expire(now); sel = tr.select(now, S.range, S.others);
      if (S.autoZoom && tr.locked) zoomedUntil = now + 500;
      View.zoom(now < zoomedUntil ? 5 : S.range, now); panel(now);
      // burn-in care: drift a few pixels every minute, swap sides every 15 minutes
      const m = Math.floor(now / 60000); sx = Math.round(10 * Math.sin(m * 1.3)); sy = Math.round(10 * Math.cos(m * 0.9));
      $('panel').style.transform = $('foot').style.transform = 'translate(' + sx + 'px,' + sy + 'px)';
      const f = Math.floor((now - started) / 900000) % 2 === 1; if (f !== flip) { flip = f; stage.style.opacity = 0; setTimeout(() => { stage.classList.toggle('flip', f); View.layout(f); stage.style.opacity = 1; }, 1200); }
      if (S.hours && now - started > S.hours * 3600000) sleep();
    }
    View.draw(now, tr, sel, { sx, sy, others: S.others, focus: tr.locked });
  }

  /* ---------- rest: black screen, no requests; LG's own screensaver/power-off takes over ---------- */
  function sleep() { asleep = true; $('sleep').hidden = false; closeSettings(); clearTimeout(pollTimer); Saver.release(); }
  function wake() { started = Date.now(); if (asleep) { asleep = false; $('sleep').hidden = true; restart(); Saver.hold(); } }

  /* Ask webOS to hold its own screensaver while the radar is showing (same call Kodi uses).
     If the TV refuses, LG's normal limit for this kind of app applies. */
  const Saver = {
    state: 'not on a TV', b: null,
    hold() {
      const B = window.WebOSServiceBridge || window.PalmServiceBridge; if (!B || this.b) return;
      const call = (u, p, f) => { const b = new B(); b.onservicecallback = f || (() => {}); b.call(u, JSON.stringify(p)); return b; };
      const base = 'luna://com.webos.service.tvpower/power/', id = 'com.airradar.tv'; this.state = 'asking';
      this.b = call(base + 'registerScreenSaverRequest', { subscribe: true, clientName: id }, m => {
        let r = {}; try { r = JSON.parse(m); } catch (e) { return; }
        if (r.returnValue === false) { this.state = 'refused by TV (' + (r.errorText || r.errorCode) + ')'; this.b = null; return; }
        this.state = 'held';
        if (r.timestamp && !asleep) call(base + 'responseScreenSaverRequest', { clientName: id, ack: false, timestamp: r.timestamp });
      });
    },
    release() { if (this.b && this.b.cancel) this.b.cancel(); this.b = null; this.state = 'released'; }
  };

  /* ---------- settings ---------- */
  let row = 0, hit = 0, hits = [], finding = false, note = '';
  const yes = b => b ? 'On' : 'Off', cyc = (a, v, d) => a[(a.indexOf(v) + d + a.length) % a.length];
  const ROWS = [
    ['Airport', () => ap.iata + ', ' + ap.city, () => openFind()],
    ['Range', () => S.range + ' NM', d => { S.range = cyc(Core.RANGES, S.range, d); }],
    ['Zoom to 5 NM for landings and take-offs', () => yes(S.autoZoom), () => { S.autoZoom = !S.autoZoom; zoomedUntil = 0; }],
    ['Show departures and flyovers', () => yes(S.others), () => { S.others = !S.others; }],
    ['Go dark after', () => S.hours + (S.hours === 1 ? ' hour' : ' hours'), d => { S.hours = cyc([1, 2, 3, 4], S.hours, d); }],
    ['Demo flights', () => yes(S.demo), () => { S.demo = !S.demo; restart(); }],
    ['Update aircraft and route data', () => note || (Store.status.updating ? 'Updating…' : 'Update now'), () => { note = ''; Store.refresh(true).then(() => { note = Store.status.error ? 'Couldn’t update. Try later' : 'Updated'; drawRows(); }); }]
  ];
  function drawRows() {
    const ul = $('rows'); ul.textContent = '';
    ROWS.forEach((r, i) => { const li = document.createElement('li'); li.className = i === row ? 'on' : ''; li.append(r[0]); const s = document.createElement('span'); s.textContent = r[1](); li.append(s); li.onclick = () => { row = i; act(1); }; ul.append(li); });
    const st = Store.status, f = Feed.status;
    $('info').textContent = [
      'Flight data: ' + (S.demo ? 'demo' : (f.source || 'none yet') + (f.remaining != null ? ', ' + f.remaining.toLocaleString() + ' OpenSky credits left today' : '')),
      !S.demo && f.error ? 'Last problem: ' + f.error : '',
      'OpenSky account: ' + (f.loginFailed ? 'sign-in failed, check credentials' : Feed.hasAccount() ? 'set up' : 'not set up'),
      'Saved data: ' + st.files + ' files, last updated ' + (st.updated ? new Date(st.updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never') + '. Refreshes every ' + Store.REFRESH_DAYS + ' days',
      'LG screensaver: ' + Saver.state].filter(Boolean).join('\n');
  }
  function openSettings() { row = 0; note = ''; $('settings').hidden = false; $('rows').hidden = false; $('info').hidden = false; drawRows(); }
  function closeSettings() { closeFind(); $('settings').hidden = true; }
  function act(d) { ROWS[row][2](d); save(); if (!finding) drawRows(); }
  function openFind() { finding = true; $('rows').hidden = $('info').hidden = true; $('find').hidden = false; $('q').value = ''; search(); $('q').focus(); }
  function closeFind() { finding = false; $('q').blur(); $('find').hidden = true; $('rows').hidden = $('info').hidden = false; }
  function search() {
    const q = $('q').value.trim().toLowerCase(); hit = 0;
    hits = !q ? AIRPORTS.filter(a => a[0] === ap.icao) : AIRPORTS.map(a => {
      const [icao, iata, name, city] = a.slice(0, 4).map(x => (x || '').toLowerCase());
      return [iata === q ? 0 : icao === q ? 1 : city.startsWith(q) ? 2 : name.startsWith(q) ? 3 : city.includes(q) || name.includes(q) ? 4 : 9, a];
    }).filter(x => x[0] < 9).sort((x, y) => x[0] - y[0]).slice(0, 7).map(x => x[1]);
    drawHits();
  }
  function drawHits() {
    const ul = $('hits'); ul.textContent = '';
    hits.forEach((a, i) => { const li = document.createElement('li'); li.className = i === hit ? 'on' : ''; li.append(a[1] + '  ' + a[2]); const s = document.createElement('span'); s.textContent = [a[3], a[4]].filter(Boolean).join(', '); li.append(s); li.onclick = () => { hit = i; pick(); }; ul.append(li); });
    if (!hits.length) { const li = document.createElement('li'); li.textContent = 'No airport found'; ul.append(li); }
  }
  function pick() { if (hits[hit]) { setAirport(hits[hit][0]); closeFind(); drawRows(); } }
  $('q').addEventListener('input', search);

  /* ---------- remote control ---------- */
  function exit() { Saver.release(); if (window.webOSSystem && webOSSystem.platformBack) webOSSystem.platformBack(); else if (window.PalmSystem && PalmSystem.platformBack) PalmSystem.platformBack(); else window.close(); }
  addEventListener('keydown', e => {
    const k = e.keyCode, back = k === 461 || k === 27; if (asleep) { wake(); e.preventDefault(); return; }
    started = flip ? Date.now() - 900000 : Date.now(); // any key restarts the "go dark" timer (offset keeps the current layout side)
    if (!$('settings').hidden) {
      if (finding) {
        if (back) { closeFind(); drawRows(); } else if (k === 40 || k === 38) { if (hits.length) hit = (hit + (k === 40 ? 1 : -1) + hits.length) % hits.length; drawHits(); } else if (k === 13) pick(); else return;
      } else if (back) closeSettings(); else if (k === 40 || k === 38) { row = (row + (k === 40 ? 1 : -1) + ROWS.length) % ROWS.length; drawRows(); }
      else if (k === 13 || k === 39) act(1); else if (k === 37) { if (row > 0 && row < 6) act(-1); } else return;
    } else if (back) exit(); else if (k === 13) openSettings();
    else if (k === 37 || k === 39) { const i = Core.RANGES.indexOf(S.range) + (k === 37 ? -1 : 1); if (Core.RANGES[i]) S.range = Core.RANGES[i]; save(); }
    else if (k === 38 || k === 40) tr.step(Date.now(), k === 40 ? 1 : -1, S.range, S.others); else return;
    e.preventDefault();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearTimeout(pollTimer); Saver.release(); } else { started = Date.now(); if (asleep) wake(); else { restart(); Saver.hold(); } } });
  document.addEventListener('webOSRelaunch', () => wake());

  /* ---------- start ---------- */
  Promise.all([document.fonts.load('19px B612'), document.fonts.load('19px B612M'), document.fonts.load('700 19px B612M'), document.fonts.load('700 19px B612')]).catch(() => {}).then(async () => {
    await Store.init(() => {
      if (S.demo || !tr) return; const now = Date.now();
      for (const p of tr.planes.values()) { const d = details(p); p.type = d.type || p.type; p.reg = d.reg || p.reg; p.route = Store.route(p.cs) || p.route; tr._class(p, now); }
      if (!$('settings').hidden && !finding) drawRows();
    });
    setAirport(S.airport); Saver.hold(); requestAnimationFrame(frame);
    setTimeout(() => Store.refresh(), 20000); setInterval(() => { if (!asleep) Store.refresh(); }, 6 * 3600000);
    window.__radar = { get tr() { return tr; }, get S() { return S; }, sleep, wake, Saver };
  });
})();

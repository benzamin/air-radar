/* Made-up traffic for checking the look without internet. Always labelled DEMO on screen. */
(function () {
  'use strict';
  const P = [ // callsign, type, reg, model, route, bearing from airport, start NM, alt ft, kt, role
    ['DEMO101','B738','S2-DM1','Boeing 737-800','VGEG-VGHS',152,11.5,3400,165,'arr'],
    ['DEMO214','AT76','S2-DM2','ATR 72-600','VGSY-VGHS',48,34,9000,240,'arr'],
    ['DEMO307','A320','A6-DM3','Airbus A320','OMSJ-VGHS',262,57,16000,380,'arr'],
    ['DEMO452','B789','S2-DM4','Boeing 787-9','OEJN-VGHS',285,88,29000,450,'arr'],
    ['DEMO533','A333','9M-DM5','Airbus A330-300','WMKK-VGHS',165,76,24000,430,'arr'],
    ['DEMO618','DH8D','S2-DM6','De Havilland Dash 8 Q400','VGCB-VGHS',150,48,12000,270,'arr'],
    ['DEMO720','B738','S2-DM7','Boeing 737-800','VGHS-OOMS',318,0.8,400,190,'dep'],
    ['DEMO805','B77W','A7-DM8','Boeing 777-300ER','OTHH-VHHH',300,80,37000,500,'over'],
    ['DEMO911','A359','B-DM9','Airbus A350-900','VIDP-RKSI',310,60,39000,510,'over'],
    ['DEMO946','B763','B-DM10','Boeing 767-300F','VIDP-ZHEC',230,85,35000,495,'over']];
  const D = Math.PI / 180; let t0 = 0;
  window.Demo = {
    info: {},
    poll(ap) {
      const now = Date.now(); if (!t0) t0 = now;
      return Promise.resolve(P.map((p, i) => {
        const [cs, type, reg, model, route, brg, d0, a0, kt, role] = p, sec = (now - t0) / 1000;
        let d, trk, alt, vs, gs = kt, x, y;
        if (role === 'arr') {
          const loop = d0 / kt * 3600 + 40, s = sec % loop; d = Math.max(0, d0 - kt * s / 3600);
          alt = Math.max(0, a0 * d / d0); vs = -a0 / (d0 / kt * 60); trk = (brg + 180) % 360; x = d * Math.sin(brg * D); y = d * Math.cos(brg * D);
          if (d === 0) { gs = 0; vs = 0; }
        } else {
          trk = role === 'dep' ? brg : 98; const s = sec % 1300, m = kt * s / 3600;
          x = d0 * Math.sin(brg * D) + m * Math.sin(trk * D); y = d0 * Math.cos(brg * D) + m * Math.cos(trk * D);
          alt = role === 'dep' ? Math.min(34000, a0 + s * 30) : a0; vs = role === 'dep' && alt < 34000 ? 1800 : 0; d = 1;
        }
        const own = route.replace(/VGHS/g, ap.icao).split('-');
        Demo.info[cs] = { type, reg, model, route: own };
        return { hex: 'demo' + i, cs, lat: ap.lat + y / 60, lon: ap.lon + x / 60 / Math.cos(ap.lat * D), alt: alt + ap.elev, ground: d === 0, gs, trk, vs, type, reg, fix: now };
      }));
    }
  };
})();

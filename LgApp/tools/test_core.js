const C = require('../app/js/core.js'), assert = require('assert');
const dac = { icao: 'VGHS', lat: 23.8433, lon: 90.3978, elev: 30 };
const at = (brg, nm, o) => { const r = Math.PI/180; return Object.assign({ hex: 'a', cs: 'ABC1', lat: dac.lat + nm*Math.cos(brg*r)/60, lon: dac.lon + nm*Math.sin(brg*r)/60/Math.cos(dac.lat*r), alt: 10000, gs: 300, trk: (brg+180)%360, vs: -1000, ground: false, fix: 0 }, o); };
const t = (n, f) => { f(); console.log('ok  ' + n); };
const none = () => null, inb = () => ['OMSJ','VGHS'];
t('distance/bearing', () => { const g = C.distBrg(dac.lat, dac.lon, dac.lat+1, dac.lon); assert(Math.abs(g.d-60.04)<.1 && g.b<.01); });
t('route decides arrival / departure / overflight', () => {
  assert.equal(C.classify(at(90,60), dac, ['OMSJ','VGHS']).kind, 'arrival');
  assert.equal(C.classify(at(90,60), dac, ['VGHS','OMSJ']).kind, 'departure');
  assert.equal(C.classify(at(90,60,{alt:37000,vs:0}), dac, ['VIDP','RKSI']).kind, 'overflight'); });
t('no route: descending towards airport is only "probable"', () => { const c = C.classify(at(90,40), dac, null); assert.deepEqual(c, { kind:'arrival', sure:false }); });
t('no route: cruising past is unknown', () => assert.equal(C.classify(at(90,40,{alt:37000,vs:0}), dac, null).kind, 'unknown'));
t('final needs <3000 ft and <=10 NM and descending', () => {
  for (const [o, nm, want] of [[{alt:2900},9,'final'],[{alt:3200},9,'air'],[{alt:2900},11,'air'],[{alt:900},2.5,'landing'],[{alt:2900,vs:800},9,'air']]) {
    const k = new C.Tracker(dac); k.ingest([at(150,nm,o)], 0, inb); assert.equal(k.planes.get('a').phase, want, JSON.stringify(o)+nm); } });
t('rotation visits every arrival every 10 s, then repeats', () => {
  const k = new C.Tracker(dac), l = [1,2,3,4].map(i => at(i*80, 20+i*10, { hex:'h'+i, fix: 0 })); k.ingest(l, 0, inb);
  const seen = []; for (let s=1;s<=80;s++){ l.forEach(p=>{p.fix=s*1000}); k.ingest(l.map(p=>({...p})), s*1000, inb); const p=k.select(s*1000,100); if (seen[seen.length-1]!==p.hex) seen.push(p.hex);} 
  assert.equal(seen.length, 8); assert.equal(new Set(seen.slice(0,4)).size, 4); assert.deepEqual(seen.slice(0,4), seen.slice(4)); });
t('focus starts at 5 NM, closest landing first, then landed message, then next', () => {
  const k = new C.Tracker(dac); const f=(d,t,o)=>at(150,d,Object.assign({hex:'far',alt:d*300,gs:0,fix:t},o)), o=t=>at(10,60,{hex:'other',gs:0,fix:t});
  k.ingest([f(8,0),o(0)],0,inb); k.select(0,100); assert.equal(k.locked,false); assert.equal(k.planes.get('far').phase,'final');
  k.ingest([f(6,5000),at(150,4,{hex:'near',alt:1300,gs:0,fix:5000}),o(5000)],5000,inb); assert.equal(k.select(5000,100).hex,'near'); assert.equal(k.locked,true); assert.equal(k.select(19000,100).hex,'near');
  k.ingest([f(4.5,20000),at(150,0,{hex:'near',alt:30,ground:true,gs:0,fix:20000}),o(20000)],20000,inb); assert.equal(k.select(20000,100).phase,'landed');
  k.ingest([f(4,31000),o(31000)],31000,inb); assert.equal(k.select(31000,100).hex,'far'); });
t('take-off is focused to 5 NM, but any landing inside 5 NM takes over at once', () => {
  const k=new C.Tracker(dac), dep=(d,t)=>at(320,d,{hex:'dep',cs:'DEP1',alt:800+d*900,trk:320,vs:1800,gs:0,fix:t}), arr=(d,t)=>at(150,d,{hex:'arr',alt:d*300,gs:0,fix:t}), r=cs=>cs==='DEP1'?['VGHS','OMSJ']:['OMSJ','VGHS'];
  k.ingest([dep(1,0),arr(9,0)],0,r); assert.equal(k.select(0,100).hex,'dep'); k.ingest([dep(3,5000),arr(7,5000)],5000,r); assert.equal(k.select(25000,100).hex,'dep');
  k.ingest([dep(4,26000),arr(4.9,26000)],26000,r); assert.equal(k.select(28600,100).hex,'arr'); }); // 2.6 s: after the glide
t('take-off focus ends past 5 NM', () => { const k=new C.Tracker(dac),dep=(d,t)=>at(320,d,{hex:'dep',alt:800+d*900,trk:320,vs:1800,gs:0,fix:t}),r=()=>['VGHS','OMSJ']; k.ingest([dep(4,0)],0,r); k.select(0,100); assert.equal(k.locked,true); k.ingest([dep(6,9000)],9000,r); k.select(11600,100); assert.equal(k.locked,false); });
t('take-off without a known route is recognised; high flyover is not focused', () => { const k=new C.Tracker(dac); k.ingest([at(320,.4,{alt:400,trk:140,vs:1500})],0,none); k.select(0,100); assert.equal(k.locked,true); const m=new C.Tracker(dac); m.ingest([at(320,2,{alt:37000,trk:100,vs:0})],0,()=>['VIDP','ZHEC']); m.select(0,100); assert.equal(m.locked,false); });
t('signal lost near runway -> lost, not landed', () => { const k=new C.Tracker(dac); k.ingest([at(150,2,{alt:700})],0,inb); k.select(0,100); k.expire(21000); assert.equal(k.select(21000,100).phase,'lost'); k.expire(32000); assert.equal(k.planes.size,0); });
t('go-around releases the lock', () => { const k=new C.Tracker(dac); k.ingest([at(150,2,{alt:700})],0,inb); k.ingest([at(150,1.5,{alt:900,vs:1500,fix:5000})],5000,inb); assert.equal(k.planes.get('a').phase,'air'); });
t('planes glide: no jump at a new fix', () => { const k=new C.Tracker(dac); k.ingest([at(90,30)],0,inb); const p=k.planes.get('a'); const x=k.position(p,4999); k.ingest([at(90,29.4,{fix:5000})],5000,inb); const y=k.position(p,5000); assert(C.distBrg(x.lat,x.lon,y.lat,y.lon).d<.02); });
t('ground traffic and vehicles ignored', () => { const k=new C.Tracker(dac); k.ingest([at(0,0,{ground:true})],0,none); assert.equal(k.planes.size,0); });
t('credit pacing', () => assert.deepEqual([C.pollMs(true,4000),C.pollMs(true,300),C.pollMs(true,50),C.pollMs(false)],[5000,15000,60000,15000]));
t('OpenSky units', () => { const p=C.fromOpenSky({time:100,states:[['7020a5','BBC608  ','x',98,99,90,23,1000,false,100,180,-5,null,1100,null,false,0]]},1e6)[0]; assert(Math.abs(p.alt-3280.8)<1&&Math.abs(p.gs-194.4)<.1&&Math.abs(p.vs+984)<1&&p.cs==='BBC608'&&p.fix===998000); });
t('nested aircraft shards', () => { const s={A:{children:['A1']},A1:{'2345':['N1','B738','00','BOEING 737-800']}}; assert.equal(C.shardFind('a12345',k=>s[k]).hit[0],'N1'); assert.equal(C.shardFind('a12345',()=>undefined).need,'A'); });
t('model names', () => { for (const s of ['BOEING 737-400','ATR-72-600','ATR ATR-72-212A','AIRBUS A-330-300','DE HAVILLAND CANADA DHC-8-400']) console.log('      '+s+' -> '+C.prettyModel(s)); });

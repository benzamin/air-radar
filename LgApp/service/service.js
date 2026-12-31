/* Runs on the TV. Only used when the TV's browser engine blocks a direct request (CORS). ES5: old Node on TVs. */
var Service = require('webos-service'), https = require('https'), url = require('url');
var service = new Service('com.airradar.tv.service');
var HOSTS = ['opensky-network.org', 'auth.opensky-network.org', 'opendata.adsb.fi', 'raw.githubusercontent.com', 'tiles.openfreemap.org'];

service.register('fetch', function (msg) {
  var p = msg.payload, u = url.parse(p.url || ''), done = false;
  function fail(t) { if (!done) { done = true; msg.respond({ returnValue: false, errorText: String(t) }); } }
  if (u.protocol !== 'https:' || HOSTS.indexOf(u.hostname) < 0) return fail('host not allowed');
  var headers = {}; Object.keys(p.headers || {}).forEach(function (k) { headers[k] = p.headers[k]; });
  headers['User-Agent'] = 'AirRadarTV/1.0'; headers['Accept-Encoding'] = 'identity';
  if (p.body) headers['Content-Length'] = Buffer.byteLength(p.body);
  var req = https.request({ hostname: u.hostname, path: u.path, method: p.method || 'GET', headers: headers }, function (res) {
    var parts = []; res.on('data', function (d) { parts.push(d); });
    res.on('end', function () { if (!done) { done = true; msg.respond({ returnValue: true, status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString('base64') }); } });
    res.on('error', fail);
  });
  req.setTimeout(15000, function () { req.destroy ? req.destroy() : req.abort(); fail('timeout'); });
  req.on('error', fail); if (p.body) req.write(p.body); req.end();
});

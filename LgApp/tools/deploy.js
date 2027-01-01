// Builds Air Radar and installs it on the TV. Started by deploy.sh (Mac/Linux) or deploy.bat (Windows).
'use strict';
const fs = require('fs'), path = require('path'), readline = require('readline'), { spawnSync } = require('child_process');
const LG = path.join(__dirname, '..'), ROOT = path.join(LG, '..'), DEV = 'airradar', APP = 'com.airradar.tv';
const say = console.log, stop = m => { console.error('\n' + m); process.exit(1); };
if (+process.versions.node.split('.')[0] < 20) stop('Node.js 20 or newer is needed (you have ' + process.versions.node + '). Get it from https://nodejs.org');

const buildOnly = process.argv.includes('--build-only');
const cli = name => path.join(LG, 'node_modules', '@webos-tools', 'cli', 'bin', 'ares-' + name + '.js');
function ares(name, args, quiet) {
  return spawnSync(process.execPath, [cli(name), ...args], { cwd: LG, encoding: 'utf8', stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
}
const must = (r, m) => { if (r.status !== 0) stop(m + (r.stderr ? '\n' + r.stderr.trim() : '')); return r; };
const ask = q => new Promise(ok => { const r = readline.createInterface({ input: process.stdin, output: process.stdout }); r.on('close', () => ok('')); r.question(q, a => { ok(a.trim()); r.close(); }); });

/* The credentials file downloaded from OpenSky, next to the LgApp folder. Its contents are never printed. */
function credentials() {
  const found = fs.readdirSync(ROOT).filter(f => /credentials.*\.json$/i.test(f)).map(f => path.join(ROOT, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
  const out = path.join(LG, 'app', 'credentials.js');
  if (!found) {
    say(fs.existsSync(out) ? 'OpenSky account: using the one from your last build' : 'OpenSky account: none. No credentials.json next to the LgApp folder, so flight data will be limited');
    return;
  }
  let c = {}; try { c = JSON.parse(fs.readFileSync(found, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { stop('"' + path.basename(found) + '" is not a valid JSON file. Download it from OpenSky again.'); }
  const clientId = c.clientId || c.client_id, clientSecret = c.clientSecret || c.client_secret;
  if (!clientId || !clientSecret) stop('"' + path.basename(found) + '" has no clientId and clientSecret. Download it from OpenSky again.');
  fs.writeFileSync(out, 'window.OPENSKY_CREDENTIALS=' + JSON.stringify({ clientId, clientSecret }) + ';');
  say('OpenSky account: included, from "' + path.basename(found) + '"');
}

(async () => {
  let ip = process.argv.slice(2).find(a => !a.startsWith('-'));
  if (!ip && !buildOnly) ip = await ask('TV IP address (for example 192.168.1.50): ');
  if (!buildOnly && !/^(\d{1,3}\.){3}\d{1,3}$/.test(ip || '')) stop('That is not an IP address. It looks like 192.168.1.50.');
  if (!fs.existsSync(cli('package'))) {
    say('Getting LG\'s developer tools (first time only)...');
    must(spawnSync('npm install --no-fund --no-audit', { cwd: LG, shell: true, stdio: 'inherit' }), 'Could not download LG\'s developer tools. Check your internet connection.');
  }
  credentials();
  const version = JSON.parse(fs.readFileSync(path.join(LG, 'app', 'appinfo.json'), 'utf8')).version;
  const ipk = path.join('build', APP + '_' + version + '_all.ipk');
  fs.mkdirSync(path.join(LG, 'build'), { recursive: true });
  must(ares('package', ['--no-minify', 'app', 'service', '-o', 'build'], true), 'Could not build the app.');
  say('Built version ' + version);
  if (buildOnly) return say('The app file is LgApp/' + ipk.split(path.sep).join('/') + '. It contains your OpenSky key, so don\'t share it.');

  const info = JSON.stringify({ host: ip, port: 9922, username: 'prisoner' });
  const known = new RegExp('^' + DEV + '\\b', 'm').test(ares('setup-device', ['--list'], true).stdout || '');
  must(ares('setup-device', [known ? '--modify' : '--add', DEV, '--info', info], true), 'Could not save the TV\'s address.');
  if (ares('install', ['--device', DEV, '--list'], true).status !== 0) {
    say('\nConnecting to the TV for the first time. Type the 6-character passphrase shown in the TV\'s Developer Mode app (capitals matter).');
    must(ares('novacom', ['--device', DEV, '--getkey']), 'Could not connect to the TV at ' + ip + '. Check that the TV is on, the IP address is right, both are on the same network, and Key Server is ON.');
  }
  say('Installing...');
  must(ares('install', ['--device', DEV, ipk]), 'The TV did not accept the app. Open Developer Mode on the TV, check that Dev Mode Status and Key Server are ON, and try again.');
  ares('launch', ['--device', DEV, APP]);

  // Lets the companion renew the 1,000-hour developer session.
  // LG's tool prints its own messages too, so keep only the line that is a token.
  const t = (ares('novacom', ['--device', DEV, '--run', 'cat /var/luna/preferences/devmode_enabled'], true).stdout || '')
    .split(/\r?\n/).map(l => l.trim()).filter(l => /^[0-9A-Za-z]{32,}$/.test(l)).pop();
  if (t) {
    for (const d of ['windows', 'mac']) { const p = path.join(ROOT, 'Backend', d); if (fs.existsSync(p)) fs.writeFileSync(path.join(p, 'devmode-token.txt'), t, { mode: 0o600 }); }
    say('Saved the developer session token for the companion app.');
  }
  say('\nDone. Air Radar should be on your TV.');
})();

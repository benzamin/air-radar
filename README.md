# Air Radar for LG TVs

A live flight radar for LG webOS TVs. Your airport sits in the middle, and you watch planes land and take off.

**[Website](https://benzamin.github.io/air-radar/)** | **[Install guide](https://benzamin.github.io/air-radar/how-to.html)** | **[Feedback](https://benzamin.github.io/air-radar/feedback.html)**

![Air Radar showing demo flights around Dhaka airport](docs/images/radar-100nm.webp)

- Shows one plane at a time in the panel: airline, route, aircraft, altitude, speed and minutes to landing
- Zooms in by itself for landings and take-offs within 5 nautical miles
- Works for 3,244 airports, with a choice of 100, 50, 25, 10 or 5 nautical miles
- Can open by itself when the TV is idle, using an optional companion app for Windows or Mac

Tested on an LG C3. Other LG TVs from 2022 onwards will probably work. [Tell me if you try one](https://benzamin.github.io/air-radar/feedback.html).

## What you need

- An LG webOS TV, and a Mac or Windows PC on the same network
- [Node.js](https://nodejs.org) 20 or newer
- A free [OpenSky](https://opensky-network.org) account, for flight data
- A free [LG developer](https://webostv.developer.lge.com) account, for Developer Mode

> **Check OpenSky's terms first.** Its standard licence covers non-profit research and education, and live products or services need written permission. Read the [terms of use](https://opensky-network.org/about/terms-of-use) to see whether they fit how you'll use it.

## Install it on your TV

### 1. Download the project

[Download the ZIP](https://github.com/benzamin/air-radar/archive/refs/heads/main.zip) and unpack it, or:

```
git clone https://github.com/benzamin/air-radar.git
```

### 2. Get your OpenSky key

1. Create an OpenSky account and sign in.
2. Open your [account page](https://opensky-network.org/my-opensky/account) and create an API client.
3. Download the credentials file (`credentials.json`).
4. Put it next to the `LgApp` folder:

```
air-radar-main/
  credentials.json   (your key)
  deploy.sh
  deploy.bat
  LgApp/
  Backend/
```

The key gets packed into the app on your TV. Never share `credentials.json`, `LgApp/app/credentials.js` or the `.ipk` file. Git ignores all three.

### 3. Turn on Developer Mode

1. On the TV, install **Developer Mode** from the app store and sign in with your LG developer account.
2. Turn on **Dev Mode Status**. The TV restarts.
3. Open the app again and turn on **Key Server**. Leave it open, because you need the 6-character passphrase.

### 4. Find the TV's IP address

On the TV: **Settings > All Settings > General > Network**, then your connection's advanced settings. Menu names vary a little. The address looks like `192.168.1.50`.

### 5. Install

**Mac** (Terminal, in the project folder):

```
bash deploy.sh 192.168.1.50
```

**Windows**: double-click `deploy.bat` and type the address, or use Command Prompt:

```
deploy.bat 192.168.1.50
```

The first time, type the passphrase shown on the TV. Capitals matter.

To update later, download the new version, add your `credentials.json`, and run the same command.

## Remote control

| Button | What it does |
|---|---|
| OK | Settings: airport, range, zoom, timer, demo flights |
| Left / Right | Wider / closer |
| Up / Down | Previous / next plane |
| Back | Close settings, or the app |

## Open it automatically (optional)

LG doesn't let apps replace its screensaver. The companion in `Backend` runs on a computer that stays on, and opens Air Radar after 5 minutes on the TV's home screen. It never interrupts an app, HDMI or live TV. It also renews the TV's 1,000-hour developer session every 3 days.

Install the TV app first, because that saves the `devmode-token.txt` file the companion needs. Also set your router to always give the TV the same IP address.

### Windows

1. Copy `Backend\windows` somewhere permanent, such as `C:\AirRadar`.
2. Right-click `install.bat` and choose **Run as administrator**.
3. Type the TV's address and accept the request on the TV.

It starts with Windows, even if nobody signs in. `uninstall.bat` removes it.

### Mac

```
cd Backend/mac
bash install.sh 192.168.1.50
```

Accept the request on the TV. If macOS asks about devices on your local network, choose Allow. It runs while you're signed in and the Mac is awake. `bash uninstall.sh` removes it.

### Settings and log

`config.json` and `companion.log` are in `C:\AirRadar` (or wherever you copied the folder) on Windows, and in `~/Library/Application Support/AirRadar` on a Mac.

- `idle_minutes`: how long to wait before opening the radar. Restart the computer after changing it.
- `home_apps`: what counts as the home screen. If the log shows your home screen under another name, add that name here.

## Preview on your computer

Mac (use `radar-companion-intel` on older Intel Macs):

```
chmod +x Backend/mac/radar-companion-*
Backend/mac/radar-companion-arm64 -app LgApp/app preview
```

Windows:

```
Backend\windows\radar-companion.exe -app LgApp\app preview
```

Then open http://localhost:8787/?demo for demo flights, or http://localhost:8787 for live ones.

If macOS can't verify the program, run `xattr -d com.apple.quarantine Backend/mac/radar-companion-*` first. It isn't signed by Apple.

## For developers

| Folder | What's inside |
|---|---|
| `LgApp/app` | The TV app: plain HTML, CSS and JavaScript |
| `LgApp/service` | A small helper on the TV, used if a direct request is blocked |
| `LgApp/tools` | Installer, data builder and tests |
| `Backend` | The companion, written in Go |
| `docs` | The website |

- Tests: `node LgApp/tools/test_core.js`, and `go test .` in `Backend`
- Build the app without installing: `bash deploy.sh --build-only`
- Build the companion: `go build -o windows/radar-companion.exe .` in `Backend`, with `GOOS=windows GOARCH=amd64`

## Data and credits

Positions come from the [OpenSky Network](https://opensky-network.org), with [adsb.fi](https://adsb.fi) as backup (personal, non-commercial use only). See [THIRD-PARTY.md](THIRD-PARTY.md) for everything else.

Made by [Benzamin Basher](http://benzam.in), [RedGreen Studio](https://redgreen.studio). [MIT licence](LICENSE). Not affiliated with LG Electronics, OpenSky or Flightradar24. Not for navigation or safety use.

## Troubleshooting

**The installer can't connect to the TV.** Check the IP address and that both devices are on the same network. Key Server must be on, and it often turns itself off after a restart.

**The screen says "no account".** Your OpenSky key wasn't included. Put `credentials.json` next to `LgApp` and install again.

**The companion says `403 Pairing rejected: blacklisted certificate detected`.** Recent LG firmware blocks a certificate that older copies of the companion used. Download the latest version, replace `radar-companion.exe` (Windows) or the `Backend/mac` folder (Mac), and run the companion's installer again.

**The log says `LG refused: ERR_005 Check user session`.** LG doesn't recognise the token used to renew Developer Mode. Usual causes are a token saved by an older copy of the installer, signing in to Developer Mode again, or using the same LG account on a second TV. To fix it:

1. Download the latest version and run `deploy.sh` or `deploy.bat` again. This saves a new `devmode-token.txt`.
2. On Windows, copy it from `Backend\windows` to your companion folder. On a Mac, run `bash install.sh` in `Backend/mac` again.
3. On Windows, check it with `radar-companion.exe renew`. It should say "Developer session renewed to 1,000 hours."

**The radar doesn't open by itself.** The TV must be on its home screen for 5 minutes, not in an app or on HDMI. Look at `companion.log`: if the home screen appears under a name other than `com.webos.app.home`, add that name to `home_apps` in `config.json` and restart the computer.

**The app disappeared from the TV.** Developer Mode expired, which removes apps installed this way. Turn it on again and reinstall.

Still stuck? [Send me the message you see](https://benzamin.github.io/air-radar/feedback.html).

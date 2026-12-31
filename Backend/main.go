// Air Radar companion. Watches the TV over Wi-Fi and opens the radar after the TV has been idle
// on its home screen. Also: optional API relay, browser preview, and developer-session renewal.
package main

import (
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

//go:embed pairing.json
var pairing []byte

const appID = "com.airradar.tv"

type Config struct {
	TV          string   `json:"tv_ip"`
	IdleMinutes float64  `json:"idle_minutes"`
	HomeApps    []string `json:"home_apps"`
	ClientKey   string   `json:"client_key"`
	CertPin     string   `json:"tv_certificate"`
	Relay       string   `json:"relay_listen"`
}

var dir, cfgPath string

func load() (*Config, error) {
	c := &Config{IdleMinutes: 5, HomeApps: []string{"com.webos.app.home"}}
	b, err := os.ReadFile(cfgPath)
	if errors.Is(err, os.ErrNotExist) {
		return c, save(c)
	} else if err != nil {
		return nil, err
	}
	return c, json.Unmarshal(bytes.TrimPrefix(b, []byte("\xef\xbb\xbf")), c)
}
func save(c *Config) error {
	b, _ := json.MarshalIndent(c, "", "  ")
	return os.WriteFile(cfgPath, b, 0o600)
}

// ---------- TV connection ----------

type M = map[string]any
type TV struct {
	ws *websocket.Conn
	mu sync.Mutex
	n  int
}

func (t *TV) send(id, typ, uri string, payload any) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	m := M{"id": id, "type": typ, "payload": payload}
	if uri != "" {
		m["uri"] = uri
	}
	t.ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
	return t.ws.WriteJSON(m)
}

// dial connects and registers. TVs use a self-signed certificate, so the first one seen is remembered and must match later.
func dial(c *Config, wait time.Duration) (*TV, error) {
	seen := ""
	d := websocket.Dialer{HandshakeTimeout: 6 * time.Second, TLSClientConfig: &tls.Config{InsecureSkipVerify: true,
		VerifyConnection: func(s tls.ConnectionState) error {
			h := sha256.Sum256(s.PeerCertificates[0].Raw)
			seen = hex.EncodeToString(h[:])
			if c.CertPin != "" && c.CertPin != seen {
				return errors.New("this is not the TV that was paired (certificate changed). If you reset the TV, run: pair")
			}
			return nil
		}}}
	ws, _, err := d.Dial("wss://"+c.TV+":3001", nil)
	if err != nil {
		return nil, err
	}
	t := &TV{ws: ws}
	var reg M
	json.Unmarshal(pairing, &reg)
	if c.ClientKey != "" {
		reg["client-key"] = c.ClientKey
	}
	if err := t.send("register", "register", "", reg); err != nil {
		ws.Close()
		return nil, err
	}
	ws.SetReadDeadline(time.Now().Add(wait))
	for {
		var m struct {
			Type, Error string
			Payload     M
		}
		if err := ws.ReadJSON(&m); err != nil {
			ws.Close()
			return nil, fmt.Errorf("the TV did not accept the connection: %w", err)
		}
		if m.Type == "error" {
			ws.Close()
			return nil, errors.New("TV: " + m.Error)
		}
		if m.Type == "registered" {
			k, _ := m.Payload["client-key"].(string)
			if (k != "" && k != c.ClientKey) || c.CertPin == "" {
				if k != "" {
					c.ClientKey = k
				}
				c.CertPin = seen
				if err := save(c); err != nil {
					log.Println("could not save config:", err)
				}
			}
			return t, nil
		}
	}
}

// ---------- idle rule ----------

// Idle decides when to open the radar. Only the home screen counts: never another app, HDMI or live TV.
type Idle struct {
	home  map[string]bool
	limit time.Duration
	app   string
	power string
	since time.Time // start of the current home-screen stretch; zero = not idle
	fired bool
}

func (s *Idle) update(now time.Time) {
	on := s.power == "" || s.power == "Active" || s.power == "Screen Saver"
	if !on || !s.home[s.app] {
		s.since, s.fired = time.Time{}, false
	} else if s.since.IsZero() {
		s.since = now
	}
}
func (s *Idle) setApp(a string, now time.Time) {
	if a == "com.webos.app.screensaver" { // LG's screensaver sits on top; what was underneath still counts
		return
	}
	if a != s.app {
		s.app, s.since, s.fired = a, time.Time{}, false
	}
	s.update(now)
}
func (s *Idle) setPower(p string, now time.Time) { s.power = p; s.update(now) }
func (s *Idle) due(now time.Time) bool {
	return !s.since.IsZero() && !s.fired && now.Sub(s.since) >= s.limit
}

func watch(c *Config) error {
	t, err := dial(c, 10*time.Second)
	if err != nil {
		return err
	}
	defer t.ws.Close()
	log.Println("connected to the TV")
	t.send("app", "subscribe", "ssap://com.webos.applicationManager/getForegroundAppInfo", M{"subscribe": true})
	t.send("power", "subscribe", "ssap://com.webos.service.tvpower/power/getPowerState", M{"subscribe": true})
	idle := &Idle{home: map[string]bool{}, limit: time.Duration(c.IdleMinutes * float64(time.Minute)), app: "?"}
	for _, a := range c.HomeApps {
		idle.home[a] = true
	}
	type msg struct {
		ID, Type, Error string
		Payload         M
	}
	in, fail, stop := make(chan msg), make(chan error, 1), make(chan struct{})
	defer close(stop)
	const quiet = 45 * time.Second
	t.ws.SetReadDeadline(time.Now().Add(quiet))
	t.ws.SetPongHandler(func(string) error { return t.ws.SetReadDeadline(time.Now().Add(quiet)) })
	go func() {
		for {
			var m msg
			if err := t.ws.ReadJSON(&m); err != nil {
				fail <- err
				return
			}
			select {
			case in <- m:
			case <-stop:
				return
			}
		}
	}()
	tick, ping := time.NewTicker(5*time.Second), time.NewTicker(15*time.Second)
	defer tick.Stop()
	defer ping.Stop()
	for {
		select {
		case err := <-fail:
			return err
		case <-ping.C:
			t.mu.Lock()
			err := t.ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second))
			t.mu.Unlock()
			if err != nil {
				return err
			}
		case m := <-in:
			switch {
			case m.Type == "error":
				log.Printf("TV refused %q: %s", m.ID, m.Error)
			case m.ID == "app":
				a, _ := m.Payload["appId"].(string)
				if a != idle.app {
					log.Printf("on screen: %q", a)
				}
				idle.setApp(a, time.Now())
			case m.ID == "power":
				p, _ := m.Payload["state"].(string)
				if p != idle.power {
					log.Printf("power: %q", p)
				}
				idle.setPower(p, time.Now())
			}
		case <-tick.C:
			if idle.due(time.Now()) {
				idle.fired = true
				log.Println("TV idle on the home screen: opening the radar")
				if err := t.send("launch", "request", "ssap://com.webos.applicationManager/launch", M{"id": appID}); err != nil {
					return err
				}
			}
		}
	}
}

// ---------- API relay and preview ----------

var allowed = map[string]bool{"opensky-network.org": true, "auth.opensky-network.org": true, "opendata.adsb.fi": true, "raw.githubusercontent.com": true}

func relay(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	if r.Method != "POST" {
		http.Error(w, "POST only", 405)
		return
	}
	var q struct {
		URL, Method, Body string
		Headers           map[string]string
	}
	if json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&q) != nil {
		http.Error(w, "bad request", 400)
		return
	}
	u, err := url.Parse(q.URL)
	if err != nil || u.Scheme != "https" || !allowed[u.Host] {
		http.Error(w, "host not allowed", 403)
		return
	}
	if q.Method == "" {
		q.Method = "GET"
	}
	req, err := http.NewRequest(q.Method, q.URL, strings.NewReader(q.Body))
	if err != nil {
		http.Error(w, "bad request", 400)
		return
	}
	for k, v := range q.Headers {
		req.Header.Set(k, v)
	}
	req.Header.Set("User-Agent", "AirRadarTV/1.0")
	res, err := (&http.Client{Timeout: 20 * time.Second}).Do(req)
	if err != nil {
		http.Error(w, "upstream failed", 502)
		return
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, 20<<20))
	if err != nil {
		http.Error(w, "upstream failed", 502)
		return
	}
	h := M{}
	for k := range res.Header {
		h[strings.ToLower(k)] = res.Header.Get(k)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(M{"status": res.StatusCode, "headers": h, "body": b})
}

// ---------- developer session ----------

const renewURL = "https://developer.lge.com/secure/ResetDevModeSession.dev"

func renew(base string) error {
	b, err := os.ReadFile(filepath.Join(dir, "devmode-token.txt"))
	if err != nil {
		return errors.New("no devmode-token.txt; run deploy.sh or deploy.bat with the TV on, then install the companion again")
	}
	res, err := (&http.Client{Timeout: 20 * time.Second}).Get(base + "?sessionToken=" + url.QueryEscape(strings.TrimSpace(string(b))))
	if err != nil {
		return errors.New("could not reach LG") // the full error would contain the token
	}
	defer res.Body.Close()
	var r struct{ Result, ErrorCode, ErrorMsg string }
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(&r); err != nil {
		return fmt.Errorf("unexpected answer from LG (HTTP %d)", res.StatusCode)
	}
	if r.Result != "success" {
		return fmt.Errorf("LG refused: %s %s", r.ErrorCode, r.ErrorMsg)
	}
	return nil
}

func main() {
	exe, _ := os.Executable()
	d := flag.String("dir", filepath.Dir(exe), "folder with config.json")
	app := flag.String("app", "../LgApp/app", "app folder for preview")
	flag.Parse()
	dir, cfgPath = *d, filepath.Join(*d, "config.json")
	c, err := load()
	if err != nil {
		log.Fatal("config.json: ", err)
	}
	switch cmd := flag.Arg(0); cmd {
	case "preview": // this computer only: the folder may contain your OpenSky credentials
		http.HandleFunc("/fetch", relay)
		http.Handle("/", http.FileServer(http.Dir(*app)))
		fmt.Println("Open http://localhost:8787  (Ctrl+C to stop)")
		log.Fatal(http.ListenAndServe("127.0.0.1:8787", nil))
	case "pair":
		if flag.Arg(1) != "" {
			c.TV = flag.Arg(1)
		}
		if c.TV == "" {
			log.Fatal("usage: radar-companion pair <TV IP address>")
		}
		c.ClientKey, c.CertPin = "", ""
		fmt.Println("Look at the TV and choose Accept (60 seconds)...")
		t, err := dial(c, 60*time.Second)
		if err != nil {
			log.Fatal(err)
		}
		t.ws.Close()
		if err := save(c); err != nil {
			log.Fatal(err)
		}
		fmt.Println("Paired.")
	case "launch":
		t, err := dial(c, 10*time.Second)
		if err != nil {
			log.Fatal(err)
		}
		t.send("1", "request", "ssap://com.webos.applicationManager/launch", M{"id": appID})
		time.Sleep(time.Second)
		t.ws.Close()
	case "renew":
		if err := renew(renewURL); err != nil {
			log.Fatal(err)
		}
		fmt.Println("Developer session renewed to 1,000 hours.")
	case "", "run":
		p := filepath.Join(dir, "companion.log")
		if st, err := os.Stat(p); err == nil && st.Size() > 1<<20 {
			os.Rename(p, p+".old")
		}
		if f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
			log.SetOutput(io.MultiWriter(f, os.Stderr))
		}
		if c.TV == "" || c.ClientKey == "" {
			log.Fatal("not paired yet. Run: radar-companion pair <TV IP address>")
		}
		if c.Relay != "" {
			mux := http.NewServeMux()
			mux.HandleFunc("/fetch", relay)
			go func() { log.Println("relay:", http.ListenAndServe(c.Relay, mux)) }()
		}
		go func() {
			for {
				if err := renew(renewURL); err != nil {
					log.Println("developer session:", err)
					time.Sleep(12 * time.Hour)
				} else {
					log.Println("developer session renewed")
					time.Sleep(3 * 24 * time.Hour)
				}
			}
		}()
		last := ""
		for {
			if err := watch(c); err != nil && err.Error() != last {
				last = err.Error()
				log.Println("TV not connected (probably off), will keep trying:", last)
			}
			time.Sleep(15 * time.Second)
		}
	default:
		fmt.Println("commands: pair <ip> | run | launch | renew | preview")
	}
}

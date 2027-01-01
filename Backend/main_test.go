package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestIdleRule(t *testing.T) {
	t0 := time.Unix(0, 0)
	at := func(m int) time.Time { return t0.Add(time.Duration(m) * time.Minute) }
	n := func() *Idle { return &Idle{home: map[string]bool{"home": true}, limit: 5 * time.Minute, app: "?"} }
	s := n()
	s.setApp("home", at(0))
	if s.due(at(4)) || !s.due(at(5)) {
		t.Fatal("home screen should fire at 5 min")
	}
	s = n()
	s.setApp("youtube", at(0))
	s.setApp("com.webos.app.screensaver", at(3))
	if s.due(at(60)) {
		t.Fatal("paused YouTube must not fire, even under LG's screensaver")
	}
	s = n()
	s.setApp("home", at(0))
	s.setPower("Screen Saver", at(2))
	s.setApp("com.webos.app.screensaver", at(2))
	if !s.due(at(5)) {
		t.Fatal("LG screensaver over home should still count")
	}
	s = n()
	s.setApp("home", at(0))
	s.setPower("Active Standby", at(1))
	if s.due(at(90)) {
		t.Fatal("must never wake a TV that is off")
	}
	s.setPower("Active", at(100))
	if s.due(at(104)) || !s.due(at(105)) {
		t.Fatal("timer restarts after power on")
	}
}

func fakeTV(t *testing.T, app string, got chan M) (*httptest.Server, string) {
	up := websocket.Upgrader{}
	l := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		for {
			var m M
			if c.ReadJSON(&m) != nil {
				return
			}
			switch m["id"] {
			case "register":
				mf := m["payload"].(M)["manifest"].(M)
				if mf["signed"] != nil || mf["signatures"] != nil { // what current LG firmware does
					c.WriteJSON(M{"id": "register", "type": "error", "error": "403 Pairing rejected: blacklisted certificate detected"})
					continue
				}
				c.WriteJSON(M{"id": "register", "type": "response", "payload": M{"pairingType": "PROMPT"}})
				c.WriteJSON(M{"id": "register", "type": "registered", "payload": M{"client-key": "k1"}})
			case "app":
				c.WriteJSON(M{"id": "app", "type": "response", "payload": M{"appId": app}})
			case "launch":
				got <- m
			}
		}
	}))
	return l, ""
}

func TestPairAndLaunchAgainstFakeTV(t *testing.T) {
	got := make(chan M, 1)
	s, _ := fakeTV(t, "com.webos.app.home", got)
	ln, err := listen("127.0.0.1:3001")
	if err != nil {
		t.Skip("port 3001 busy")
	}
	s.Listener = ln
	s.StartTLS()
	defer s.Close()
	dir = t.TempDir()
	cfgPath = filepath.Join(dir, "config.json")
	c := &Config{TV: "127.0.0.1", IdleMinutes: 0.05, HomeApps: []string{"com.webos.app.home"}}
	tv, err := dial(c, 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	tv.ws.Close()
	b, _ := os.ReadFile(cfgPath)
	if c.ClientKey != "k1" || c.CertPin == "" || !strings.Contains(string(b), "k1") {
		t.Fatal("pairing was not saved")
	}
	go watch(c)
	select {
	case m := <-got:
		if m["payload"].(M)["id"] != appID {
			t.Fatal(m)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("radar was not launched")
	}
	bad := *c
	bad.CertPin = "00"
	if _, err := dial(&bad, time.Second); err == nil {
		t.Fatal("a different device must be rejected")
	}
}

func TestRelayAllowlist(t *testing.T) {
	for _, u := range []string{"http://opensky-network.org/", "https://evil.example/", "https://192.168.0.1/", "https://opensky-network.org.evil.example/"} {
		w := httptest.NewRecorder()
		relay(w, httptest.NewRequest("POST", "/fetch", strings.NewReader(`{"url":"`+u+`"}`)))
		if w.Code != 403 {
			t.Fatal(u, w.Code)
		}
	}
}

func TestRenew(t *testing.T) {
	dir = t.TempDir()
	os.WriteFile(filepath.Join(dir, "devmode-token.txt"), []byte("abc\n"), 0o600)
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("sessionToken") != "abc" {
			w.Write([]byte(`{"result":"fail"}`))
			return
		}
		w.Write([]byte(`{"result":"success","errorCode":"200","errorMsg":"GNL"}`))
	}))
	defer s.Close()
	if err := renew(s.URL); err != nil {
		t.Fatal(err)
	}
}

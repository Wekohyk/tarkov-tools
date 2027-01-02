package app

import (
	"encoding/json"
	"strings"
	"tarkov-toolbox/internal/db"
	"testing"
)

func TestAccountHTTP(t *testing.T) {
	h := start(t, "")
	const credentials = `{"username":"Alice","password":"secret","deviceName":"Mac"}`
	h.do("POST", "/api/auth/claim-legacy", "", 401)
	h.do("PUT", "/api/auth/password", "{}", 401)
	h.do("DELETE", "/api/auth/sessions/id", "", 401)
	h.do("PUT", "/api/memo", `{"content":"guest"}`, 204)
	h.do("POST", "/api/auth/register", `{"username":"alice","password":"secret","deviceName":null}`, 400)
	reg := h.do("POST", "/api/auth/register", credentials, 200)
	cookie := reg.Result().Cookies()[0]
	if cookie.Name != "toolbox_user" || cookie.Path != "/api/" || !cookie.HttpOnly || cookie.MaxAge != 2592000 || !strings.Contains(cookie.String(), "SameSite=Strict") {
		t.Fatal(cookie.Name)
	}
	first := cookie.Name + "=" + cookie.Value
	h.do("POST", "/api/auth/register", credentials, 409)
	h.do("POST", "/api/auth/account-login", strings.Replace(credentials, "secret", "wrong!", 1), 401)
	h.do("POST", "/api/auth/claim-legacy", "", 204, "Cookie", first)
	if !strings.Contains(h.do("GET", "/api/state", "", 200, "Cookie", first).Body.String(), "guest") {
		t.Fatal("claim")
	}
	login := h.do("POST", "/api/auth/account-login", credentials, 200)
	second := "toolbox_user=" + login.Result().Cookies()[0].Value
	var me struct {
		Sessions      []db.DeviceSession
		Authenticated bool
		Current       string `json:"currentSessionId"`
	}
	if err := json.Unmarshal(h.do("GET", "/api/auth/me", "", 200, "Cookie", second).Body.Bytes(), &me); err != nil || !me.Authenticated || len(me.Sessions) != 2 {
		t.Fatal(me, err)
	}
	h.do("DELETE", "/api/auth/sessions/missing", "", 404, "Cookie", first)
	h.do("DELETE", "/api/auth/sessions/"+me.Current, "", 204, "Cookie", first)
	h.do("POST", "/api/auth/claim-legacy", "", 401, "Cookie", second)
	login = h.do("POST", "/api/auth/account-login", credentials, 200)
	second = "toolbox_user=" + login.Result().Cookies()[0].Value
	h.do("PUT", "/api/auth/password", `{"currentPassword":"wrong","newPassword":"newsecret"}`, 401, "Cookie", first)
	h.do("PUT", "/api/auth/password", `{"currentPassword":"secret","newPassword":"newsecret"}`, 204, "Cookie", first)
	for _, c := range []string{second, "toolbox_user=stale"} {
		if !strings.Contains(h.do("GET", "/api/config", "", 200, "Cookie", c).Body.String(), `"authenticated":false`) {
			t.Fatal("stale session")
		}
	}
	for _, bad := range []string{`{"lastActivity":{"at":1,"taskId":""}}`, `{"lastPage":null,"mode":"regular"}`, `{"recentRecords":null}`, `{"lastActivity":{"at":1,"other":2}}`} {
		h.do("PUT", "/api/settings", bad, 400)
	}
	for _, c := range []string{first, ""} {
		h.do("PUT", "/api/settings", `{"lastPage":"tasks"}`, 204, "Cookie", c, "X-Settings-Revision", "abcdefabcdefabcdefabcdef:1")
		if !strings.Contains(h.do("GET", "/api/state", "", 200, "Cookie", c).Body.String(), `"lastPage":"tasks"`) {
			t.Fatal("settings order")
		}
	}
	h.do("POST", "/api/auth/account-logout", "", 204, "Cookie", first)
	h.do("POST", "/api/auth/claim-legacy", "", 401, "Cookie", first)
	start(t, "gate").do("POST", "/api/auth/register", credentials, 401)
}

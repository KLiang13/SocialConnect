package identity

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAnonymousCSRFEndpoint(t *testing.T) {
	tokens, err := NewTokens(bytes.Repeat([]byte{3}, 32))
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	RegisterCSRF(mux, nil, tokens, "https://social.example")
	for _, tc := range []struct {
		origin string
		status int
	}{
		{"", 200},
		{"https://social.example", 200},
		{"https://external.example", 403},
		{"null", 403},
	} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/csrf", nil)
		req.Header.Set("Origin", tc.origin)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != tc.status || rec.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("origin %q returned %d", tc.origin, rec.Code)
		}
		cookies := rec.Result().Cookies()
		if tc.status != 200 {
			if len(cookies) != 0 {
				t.Fatal("untrusted origin received a cookie")
			}
			continue
		}
		var body struct{ Data struct{ Token string } }
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if len(cookies) != 1 || cookies[0].Name != "sc_csrf" || !cookies[0].Secure ||
			!tokens.ValidCSRF(cookies[0].Value, body.Data.Token, "", time.Now()) {
			t.Fatal("expected a matching valid secure cookie")
		}
	}
}

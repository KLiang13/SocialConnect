package httpx

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHealth(t *testing.T) {
	ok := func(context.Context) error { return nil }
	fail := func(context.Context) error { return errors.New("synthetic private detail") }
	cases := []struct {
		name, path string
		probes     map[string]Probe
		code       int
		status     string
	}{
		{"liveness", "/healthz", nil, 200, "ok"},
		{"missing readiness", "/readyz", nil, 503, "unavailable"},
		{"all healthy", "/readyz", map[string]Probe{"postgres": ok, "redis": ok, "minio": ok, "outbox": ok}, 200, "ok"},
		{"failed dependency", "/readyz", map[string]Probe{"postgres": ok, "redis": fail, "minio": ok, "outbox": ok}, 503, "unavailable"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mux := http.NewServeMux()
			Health{Probes: tc.probes}.Register(mux)
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, tc.path, nil))
			var body healthBody
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if w.Code != tc.code || body.Status != tc.status || w.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("unexpected status %d / %s", w.Code, w.Body.String())
			}
			if tc.path == "/readyz" && len(body.Components) != len(required) {
				t.Fatal("missing dependency state")
			}
		})
	}
}

// Package httpx contains transport infrastructure; it must not own business policy.
package httpx

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

// Probe must check the actual dependency, not configuration or cached success.
type Probe func(context.Context) error

type Health struct{ Probes map[string]Probe }

// Required components include workers; add more checks as P0 is completed.
var required = []string{"postgres", "redis", "minio", "outbox"}

type healthBody struct {
	Status     string            `json:"status"`
	Components map[string]string `json:"components,omitempty"`
}

func writeHealth(w http.ResponseWriter, status int, body healthBody) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (h Health) Live(w http.ResponseWriter, r *http.Request) {
	writeHealth(w, http.StatusOK, healthBody{Status: "ok"})
}

func (h Health) Ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	state := healthBody{Status: "ok", Components: map[string]string{}}
	// No dependency can be silently skipped. Probe implementations must honor ctx.
	for _, name := range required {
		p := h.Probes[name]
		if p == nil || p(ctx) != nil || ctx.Err() != nil {
			state.Components[name] = "unavailable"
			state.Status = "unavailable"
		} else {
			state.Components[name] = "ok"
		}
	}
	code := http.StatusOK
	if state.Status != "ok" {
		code = http.StatusServiceUnavailable
	}
	writeHealth(w, code, state)
}

func (h Health) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /healthz", h.Live)
	mux.HandleFunc("GET /readyz", h.Ready)
}

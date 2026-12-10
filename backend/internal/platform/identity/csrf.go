package identity

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func RegisterCSRF(mux *http.ServeMux, db *pgxpool.Pool, tokens Tokens, origin string) {
	secure := strings.HasPrefix(origin, "https://")
	mux.HandleFunc("GET /api/v1/auth/csrf", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if requested := r.Header.Get("Origin"); (requested != "" && requested != origin) || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			writeError(w, 403, "CSRF_INVALID", "Nguồn yêu cầu không hợp lệ")
			return
		}
		if len(r.URL.Query()) != 0 {
			writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
			return
		}

		var sessionID string
		if cookie, err := r.Cookie("sc_session"); err == nil {
			digest, err := tokens.SessionDigest(cookie.Value)
			if err == nil {
				err = db.QueryRow(r.Context(), `SELECT s.id::text FROM sessions s JOIN users u ON u.id=s.user_id
					WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.status='active'`, digest).Scan(&sessionID)
				if err != nil && !errors.Is(err, pgx.ErrNoRows) {
					writeError(w, 503, "DEPENDENCY_UNAVAILABLE", "Dịch vụ tạm thời không khả dụng")
					return
				}
			}
			if sessionID == "" {
				http.SetCookie(w, &http.Cookie{Name: "sc_session", Path: "/", HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode, MaxAge: -1})
			}
		}
		token, err := tokens.IssueCSRF(sessionID, time.Now())
		if err != nil {
			writeError(w, 500, "INTERNAL_ERROR", "Không thể xử lý yêu cầu")
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "sc_csrf", Value: token, Path: "/", Secure: secure, SameSite: http.SameSiteLaxMode, MaxAge: int(csrfLifetime.Seconds())})
		_ = json.NewEncoder(w).Encode(map[string]map[string]string{"data": {"token": token}})
	})
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]map[string]string{
		"error": {"code": code, "message": message, "requestId": uuid.NewString()},
	})
}

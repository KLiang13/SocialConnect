package identity

import (
	"crypto/hmac"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type sessionView struct {
	ID         string    `json:"id"`
	Device     string    `json:"deviceLabel"`
	CreatedAt  time.Time `json:"createdAt"`
	LastSeenAt time.Time `json:"lastSeenAt"`
	ExpiresAt  time.Time `json:"expiresAt"`
	IsCurrent  bool      `json:"isCurrent"`
}

type sessionPage struct {
	ID     string    `json:"id"`
	Before time.Time `json:"before"`
	AsOf   time.Time `json:"asOf"`
	Limit  int       `json:"limit"`
}

func (a accounts) encodePage(user string, cursor sessionPage) string {
	payload, _ := json.Marshal(cursor)
	return encoding.EncodeToString(payload) + "." + encoding.EncodeToString(a.tokens.digest("session-page-v1", []byte(user), payload))
}

func (a accounts) decodePage(value, user string, limit int, now time.Time) (sessionPage, bool) {
	var cursor sessionPage
	body, sig, ok := strings.Cut(value, ".")
	if !ok || len(value) > 2048 {
		return cursor, false
	}
	payload, e1 := encoding.Strict().DecodeString(body)
	signature, e2 := encoding.Strict().DecodeString(sig)
	if e1 != nil || e2 != nil || !hmac.Equal(signature, a.tokens.digest("session-page-v1", []byte(user), payload)) ||
		json.Unmarshal(payload, &cursor) != nil {
		return cursor, false
	}
	_, err := uuid.Parse(cursor.ID)
	return cursor, err == nil && cursor.Limit == limit && !cursor.Before.After(cursor.AsOf) &&
		!cursor.AsOf.After(now) && now.Sub(cursor.AsOf) < time.Hour
}

func (a accounts) listSessions(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	query := r.URL.Query()
	for key, values := range query {
		if (key != "cursor" && key != "limit") || len(values) != 1 || values[0] == "" {
			writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
			return
		}
	}
	limit := 20
	if query.Has("limit") {
		var err error
		limit, err = strconv.Atoi(query.Get("limit"))
		if err != nil || limit < 1 || limit > 50 {
			writeError(w, 400, "INVALID_REQUEST", "Giới hạn không hợp lệ")
			return
		}
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	var user, current string
	var now time.Time
	err = tx.QueryRow(ctx, "SELECT u.id::text,s.id::text,now()"+activeSession, a.sessionDigest(r)).Scan(&user, &current, &now)
	if errors.Is(err, pgx.ErrNoRows) {
		a.clearCookies(w)
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	page := sessionPage{AsOf: now, Limit: limit}
	var before, cursorID any
	if query.Has("cursor") {
		var valid bool
		page, valid = a.decodePage(query.Get("cursor"), user, limit, now)
		if !valid {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		before, cursorID = page.Before, page.ID
	}
	rows, err := tx.Query(ctx, `SELECT id::text, device_label, created_at, last_seen_at, expires_at, id=$2
		FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now()
		AND created_at <= $3 AND ($4::timestamptz IS NULL OR (created_at,id)<($4,$5::uuid))
		ORDER BY created_at DESC, id DESC LIMIT $6`, user, current, page.AsOf, before, cursorID, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	items := make([]sessionView, 0, limit+1)
	for rows.Next() {
		var s sessionView
		if err := rows.Scan(&s.ID, &s.Device, &s.CreatedAt, &s.LastSeenAt, &s.ExpiresAt, &s.IsCurrent); err != nil {
			rows.Close()
			unavailable(w)
			return
		}
		items = append(items, s)
	}
	if rows.Err() != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(items) > limit {
		items = items[:limit]
		last := items[len(items)-1]
		page.ID, page.Before = last.ID, last.CreatedAt
		token := a.encodePage(user, page)
		next = &token
	}
	w.WriteHeader(200)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": items, "page": map[string]any{"nextCursor": next, "hasMore": next != nil}})
}

func (a accounts) revokeSession(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	target, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã phiên không hợp lệ")
		return
	}
	if !a.checkCSRF(w, r) {
		return
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	if guard(ctx, tx, true) != nil {
		unavailable(w)
		return
	}
	var user, current string
	err = tx.QueryRow(ctx, "SELECT u.id::text,s.id::text"+activeSession, a.sessionDigest(r)).Scan(&user, &current)
	if errors.Is(err, pgx.ErrNoRows) {
		a.clearCookies(w)
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if _, err = tx.Exec(ctx, "UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL", user, target); err != nil ||
		tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	if target.String() == current {
		a.clearCookies(w)
	}
	w.WriteHeader(http.StatusNoContent)
}

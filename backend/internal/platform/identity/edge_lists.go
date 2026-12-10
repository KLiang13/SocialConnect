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

type userSummary struct {
	ID           string   `json:"id"`
	Username     string   `json:"username"`
	DisplayName  string   `json:"displayName"`
	Avatar       *string  `json:"avatarMediaId"`
	Relationship relation `json:"relationship"`
}

type edgePage struct {
	ID    string    `json:"id"`
	Rank  int       `json:"rank"`
	AsOf  time.Time `json:"asOf"`
	Limit int       `json:"limit"`
}

const edgeResult = `SELECT id::text, username, display_name, avatar_media_id::text, state, following, rank, requested_at FROM (`

func (a accounts) registerEdgeLists(mux *http.ServeMux) {
	for route, kind := range map[string]string{
		"GET /api/v1/users/{id}/friends":  "friends",
		"GET /api/v1/friends/requests":    "requests",
		"GET /api/v1/friends/suggestions": "suggestions",
		"GET /api/v1/blocks":              "blocks",
	} {
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) { a.edgeList(w, r, kind) })
	}
}

func (a accounts) edgeList(w http.ResponseWriter, r *http.Request, kind string) {
	prepare(w)
	query := r.URL.Query()
	for key, values := range query {
		if (key != "limit" && key != "cursor" && (key != "direction" || kind != "requests")) ||
			len(values) != 1 || values[0] == "" {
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
	direction := query.Get("direction")
	if direction == "" {
		direction = "incoming"
	}
	if direction != "incoming" && direction != "outgoing" {
		writeError(w, 400, "INVALID_REQUEST", "Hướng lời mời không hợp lệ")
		return
	}
	var target uuid.UUID
	if kind == "friends" {
		id, err := uuid.Parse(r.PathValue("id"))
		if err != nil {
			writeError(w, 400, "INVALID_REQUEST", "Mã hồ sơ không hợp lệ")
			return
		}
		target = id
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	var viewer uuid.UUID
	var now time.Time
	err = tx.QueryRow(ctx, "SELECT u.id,now()"+activeSession, a.sessionDigest(r)).Scan(&viewer, &now)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if kind == "friends" && target != viewer {
		var permitted bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users u CROSS JOIN (SELECT $1::uuid id) v
			JOIN friendships f ON f.user_low=least(v.id,$2::uuid) AND f.user_high=greatest(v.id,$2::uuid)
			WHERE u.id=$2 AND f.status='accepted' AND `+profileVisible+`)`, viewer, target).Scan(&permitted)
		if err != nil {
			unavailable(w)
			return
		}
		if !permitted {
			writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy danh sách bạn bè")
			return
		}
	}
	scope := []byte(viewer.String() + ":" + kind + ":" + target.String() + ":" + direction)
	page := edgePage{AsOf: now, Limit: limit}
	var after any
	if query.Has("cursor") {
		raw := query.Get("cursor")
		encoded, signed, ok := strings.Cut(raw, ".")
		body, e1 := encoding.Strict().DecodeString(encoded)
		sig, e2 := encoding.Strict().DecodeString(signed)
		if !ok || len(raw) > 2048 || e1 != nil || e2 != nil ||
			!hmac.Equal(sig, a.tokens.digest("edge-page-v1", scope, body)) || json.Unmarshal(body, &page) != nil ||
			page.Limit != limit || page.AsOf.After(now) || now.Sub(page.AsOf) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		id, err := uuid.Parse(page.ID)
		if err != nil {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		after = id
	}
	// Rank is only used for suggestions. Other lists use a stable UUID keyset.
	var source string
	var args []any
	common := `SELECT u.id,u.username,u.display_name,u.avatar_media_id,
		CASE WHEN u.id=v.id THEN 'self' WHEN own.status='accepted' THEN 'friend'
		WHEN own.requested_by=v.id THEN 'outgoing' WHEN own.requested_by=u.id THEN 'incoming' ELSE 'none' END AS state,
		EXISTS(SELECT 1 FROM follows WHERE follower_id=v.id AND followed_id=u.id) AS following,`
	join := ` FROM users u CROSS JOIN (SELECT $1::uuid AS id) v
		LEFT JOIN friendships own ON own.user_low=least(u.id,v.id) AND own.user_high=greatest(u.id,v.id) `
	switch kind {
	case "blocks":
		source = `SELECT u.id,u.username,u.display_name,NULL::uuid AS avatar_media_id,'' AS state,false AS following,
			0 AS rank,b.created_at AS requested_at FROM blocks b JOIN users u ON u.id=b.blocked_id
			WHERE b.blocker_id=$1 AND b.created_at<=$2`
		args = []any{viewer, page.AsOf}
	case "friends":
		source = common + "0 AS rank, f.requested_at" + join + `JOIN friendships f ON
			f.user_low=least(u.id,$3::uuid) AND f.user_high=greatest(u.id,$3::uuid)
			WHERE u.id<>$3 AND f.status='accepted' AND f.accepted_at<=$2 AND ` + profileVisible
		args = []any{viewer, page.AsOf, target}
	case "requests":
		source = common + "0 AS rank, own.requested_at" + join + `WHERE u.id<>v.id AND own.status='pending'
			AND own.requested_at<=$2 AND (($3::text='incoming' AND own.requested_by=u.id)
				OR ($3::text='outgoing' AND own.requested_by=v.id)) AND ` + profileVisible
		args = []any{viewer, page.AsOf, direction}
	case "suggestions":
		source = common + `(SELECT count(*)::int FROM friendships first
			JOIN users mutual ON mutual.id=CASE WHEN first.user_low=v.id THEN first.user_high ELSE first.user_low END
			JOIN friendships second ON second.user_low=least(mutual.id,u.id) AND second.user_high=greatest(mutual.id,u.id)
			WHERE (first.user_low=v.id OR first.user_high=v.id) AND first.status='accepted' AND second.status='accepted'
				AND mutual.status='active' AND NOT EXISTS(SELECT 1 FROM blocks b
					WHERE (b.blocker_id=mutual.id AND b.blocked_id IN(v.id,u.id))
						OR (b.blocked_id=mutual.id AND b.blocker_id IN(v.id,u.id)))) AS rank,
			u.created_at AS requested_at` + join + `WHERE u.id<>v.id AND own.user_low IS NULL AND u.created_at<=$2 AND ` + profileVisible
		args = []any{viewer, page.AsOf}
	}
	n := strconv.Itoa(len(args) + 1)
	rank := strconv.Itoa(len(args) + 2)
	last := strconv.Itoa(len(args) + 3)
	stmt := edgeResult + source + ") results WHERE ($" + n + "::uuid IS NULL OR rank<$" + rank +
		" OR (rank=$" + rank + " AND id>$" + n + "::uuid)) ORDER BY rank DESC,id ASC LIMIT $" + last
	rows, err := tx.Query(ctx, stmt, append(args, after, page.Rank, limit+1)...)
	if err != nil {
		unavailable(w)
		return
	}
	items := make([]any, 0, limit+1)
	var marker edgePage
	for rows.Next() {
		var u userSummary
		var rank int
		var date time.Time
		if err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.Relationship.State, &u.Relationship.Following, &rank, &date); err != nil {
			rows.Close()
			unavailable(w)
			return
		}
		if kind == "blocks" {
			items = append(items, map[string]string{"id": u.ID, "username": u.Username, "displayName": u.DisplayName})
		} else if kind == "requests" {
			items = append(items, map[string]any{"peer": u, "direction": direction, "requestedAt": date})
		} else {
			items = append(items, u)
		}
		if len(items) == limit {
			marker = edgePage{ID: u.ID, Rank: rank, AsOf: page.AsOf, Limit: limit}
		}
	}
	if rows.Err() != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(items) > limit {
		items = items[:limit]
		payload, _ := json.Marshal(marker)
		value := encoding.EncodeToString(payload) + "." + encoding.EncodeToString(a.tokens.digest("edge-page-v1", scope, payload))
		next = &value
	}
	w.WriteHeader(200)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": items, "page": map[string]any{"nextCursor": next, "hasMore": next != nil}})
}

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

func (a accounts) postList(w http.ResponseWriter, r *http.Request, saved bool) {
	prepare(w)
	q := r.URL.Query()
	for key, values := range q {
		if (key != "cursor" && key != "limit") || len(values) != 1 || values[0] == "" {
			writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
			return
		}
	}
	limit := 20
	if q.Has("limit") {
		var err error
		limit, err = strconv.Atoi(q.Get("limit"))
		if err != nil || limit < 1 || limit > 50 {
			writeError(w, 400, "INVALID_REQUEST", "Giới hạn không hợp lệ")
			return
		}
	}
	var owner uuid.UUID
	if !saved {
		var err error
		owner, err = uuid.Parse(r.PathValue("id"))
		if err != nil {
			writeError(w, 400, "INVALID_REQUEST", "Mã hồ sơ không hợp lệ")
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
	viewer, ok := loadViewer(w, r, tx, a.sessionDigest(r))
	if !ok {
		return
	}
	if !saved {
		var visible bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM users u CROSS JOIN (SELECT $1::uuid id) v WHERE u.id=$2 AND "+profileVisible+")", viewer, owner).Scan(&visible)
		if err != nil {
			unavailable(w)
			return
		}
		if !visible {
			writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy hồ sơ")
			return
		}
	}
	var now time.Time
	if tx.QueryRow(ctx, "SELECT now()").Scan(&now) != nil {
		unavailable(w)
		return
	}
	scope := []byte(viewer.String() + ":" + owner.String() + ":" + strconv.FormatBool(saved))
	page := sessionPage{AsOf: now, Limit: limit}
	var before, after any
	if q.Has("cursor") {
		raw := q.Get("cursor")
		encoded, signed, ok := strings.Cut(raw, ".")
		body, e1 := encoding.Strict().DecodeString(encoded)
		sig, e2 := encoding.Strict().DecodeString(signed)
		if !ok || len(raw) > 2048 || e1 != nil || e2 != nil ||
			!hmac.Equal(sig, a.tokens.digest("post-page-v1", scope, body)) || json.Unmarshal(body, &page) != nil ||
			page.Limit != limit || page.AsOf.After(now) || page.Before.After(page.AsOf) || now.Sub(page.AsOf) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		id, err := uuid.Parse(page.ID)
		if err != nil {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		after, before = id, page.Before
	}
	created, join, condition := "p.created_at", "", "p.author_user_id=$6 AND p.page_id IS NULL AND p.group_id IS NULL AND "
	args := []any{viewer, page.AsOf, before, after, limit + 1}
	if saved {
		created, join, condition = "book.created_at", "JOIN saved_posts book ON book.post_id=p.id AND book.user_id=v.id ", ""
	} else {
		args = append(args, owner)
	}
	statement := "SELECT p.id," + created + " FROM posts p CROSS JOIN (SELECT $1::uuid id) v " + join +
		"WHERE " + condition + created + "<=$2 AND ($3::timestamptz IS NULL OR (" + created +
		",p.id)<($3,$4::uuid)) AND " + postVisible("p", "v") + " ORDER BY " + created + " DESC,p.id DESC LIMIT $5"
	rows, err := tx.Query(ctx, statement, args...)
	if err != nil {
		unavailable(w)
		return
	}
	type result struct {
		id   uuid.UUID
		date time.Time
	}
	results := make([]result, 0, limit+1)
	for rows.Next() {
		var item result
		if rows.Scan(&item.id, &item.date) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		results = append(results, item)
	}
	if rows.Err() != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(results) > limit {
		results = results[:limit]
		tail := results[len(results)-1]
		page.ID, page.Before = tail.id.String(), tail.date
		payload, _ := json.Marshal(page)
		token := encoding.EncodeToString(payload) + "." + encoding.EncodeToString(a.tokens.digest("post-page-v1", scope, payload))
		next = &token
	}
	items := make([]json.RawMessage, 0, len(results))
	for _, item := range results {
		body, err := postDetail(ctx, tx, viewer, item.id)
		if err != nil {
			unavailable(w)
			return
		}
		items = append(items, body)
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(200)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"data": items, "page": map[string]any{"nextCursor": next, "hasMore": next != nil},
	})
}

func (a accounts) changeBookmark(w http.ResponseWriter, r *http.Request, remove bool) {
	prepare(w)
	post, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã bài viết không hợp lệ")
		return
	}
	if !a.checkCSRF(w, r) {
		return
	}
	ctx := r.Context()
	digest := a.sessionDigest(r)
	viewer, ok := loadViewer(w, r, a.db, digest)
	if !ok || !a.rateWithLimit(w, r, "write", time.Minute, 60, viewer.String()) {
		return
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	if guard(ctx, tx, false) != nil {
		unavailable(w)
		return
	}
	viewer, ok = loadViewer(w, r, tx, digest)
	if !ok {
		return
	}
	if remove {
		_, err = tx.Exec(ctx, "DELETE FROM saved_posts WHERE user_id=$1 AND post_id=$2", viewer, post)
	} else {
		var exists bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM posts p CROSS JOIN (SELECT $1::uuid id) v WHERE p.id=$2 AND "+postVisible("p", "v")+")", viewer, post).Scan(&exists)
		if err == nil && !exists {
			err = pgx.ErrNoRows
		}
		if err == nil {
			_, err = tx.Exec(ctx, "INSERT INTO saved_posts(user_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING", viewer, post)
		}
	}
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bài viết")
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(204)
}

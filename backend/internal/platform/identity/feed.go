package identity

import (
	"context"
	"crypto/hmac"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

const feedCandidates = `(
	(p.group_id IS NULL AND p.page_id IS NULL AND (
		p.author_user_id=v.id OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=v.id AND f.followed_id=p.author_user_id)))
	OR (p.group_id IS NOT NULL AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=p.group_id AND gm.user_id=v.id AND gm.state='active'))
	OR (p.page_id IS NOT NULL AND EXISTS(SELECT 1 FROM page_followers pf WHERE pf.page_id=p.page_id AND pf.user_id=v.id))
)`

func (a accounts) registerDiscovery(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/feed", func(w http.ResponseWriter, r *http.Request) { a.discover(w, r, false) })
	mux.HandleFunc("GET /api/v1/search", func(w http.ResponseWriter, r *http.Request) { a.discover(w, r, true) })
}

type discovery struct {
	mode, term string
	cursor     string
	limit      int
	search     bool
}

func parseDiscovery(r *http.Request, search bool) (discovery, bool) {
	q := r.URL.Query()
	for key, values := range q {
		if len(values) != 1 || values[0] == "" || (key != "cursor" && key != "limit" &&
			(!search || (key != "q" && key != "type")) && (search || key != "mode")) {
			return discovery{}, false
		}
	}
	d := discovery{limit: 20, cursor: q.Get("cursor"), search: search}
	if len(d.cursor) > 2048 {
		return d, false
	}
	if q.Has("limit") {
		limit, err := strconv.Atoi(q.Get("limit"))
		if err != nil || limit < 1 || limit > 50 {
			return d, false
		}
		d.limit = limit
	}
	if search {
		d.term = strings.TrimSpace(q.Get("q"))
		if n := utf8.RuneCountInString(d.term); n < 2 || n > 80 {
			return d, false
		}
		d.mode = q.Get("type")
		if d.mode == "" {
			d.mode = "user"
		}
		return d, d.mode == "user" || d.mode == "post" || d.mode == "group" || d.mode == "page"
	}
	d.mode = q.Get("mode")
	if d.mode == "" {
		d.mode = "ranked"
	}
	return d, d.mode == "ranked" || d.mode == "latest"
}

func pageResponse(w http.ResponseWriter, items []json.RawMessage, next *string) {
	_ = json.NewEncoder(w).Encode(map[string]any{"data": items, "page": map[string]any{"nextCursor": next, "hasMore": next != nil}})
}

func (a accounts) discover(w http.ResponseWriter, r *http.Request, search bool) {
	prepare(w)
	d, ok := parseDiscovery(r, search)
	if !ok {
		writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	r = r.WithContext(ctx)
	digest := a.sessionDigest(r)
	if search {
		viewer, ok := loadViewer(w, r, a.db, digest)
		if !ok || !a.rateWithLimit(w, r, "search", time.Minute, 30, viewer.String()) {
			return
		}
	}
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		unavailable(w)
		return
	}
	defer tx.Rollback(ctx)
	// EXPLAIN showed that JIT compilation dominates these bounded list queries.
	if _, err := tx.Exec(ctx, "SET LOCAL jit = off"); err != nil {
		unavailable(w)
		return
	}
	viewer, ok := loadViewer(w, r, tx, digest)
	if !ok {
		return
	}
	if !search && d.mode == "latest" {
		a.latest(w, ctx, tx, viewer, d)
		return
	}
	scope := []byte(viewer.String() + ":" + strconv.FormatBool(search) + ":" + d.mode + ":" + d.term)
	a.snapshotPage(w, ctx, tx, viewer, d, scope)
}

func (a accounts) signDiscovery(domain string, scope []byte, value any) string {
	data, _ := json.Marshal(value)
	return encoding.EncodeToString(data) + "." + encoding.EncodeToString(a.tokens.digest(domain, scope, data))
}
func (a accounts) parseDiscoveryCursor(domain string, scope []byte, raw string, target any) bool {
	left, right, ok := strings.Cut(raw, ".")
	data, e1 := encoding.Strict().DecodeString(left)
	sig, e2 := encoding.Strict().DecodeString(right)
	return ok && e1 == nil && e2 == nil && hmac.Equal(sig, a.tokens.digest(domain, scope, data)) && json.Unmarshal(data, target) == nil
}

func (a accounts) latest(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer uuid.UUID, d discovery) {
	var now time.Time
	if tx.QueryRow(ctx, "SELECT now()").Scan(&now) != nil {
		unavailable(w)
		return
	}
	scope := []byte(viewer.String())
	page := sessionPage{AsOf: now, Limit: d.limit}
	var before, after any
	if d.cursor != "" {
		valid := a.parseDiscoveryCursor("latest-feed", scope, d.cursor, &page)
		id, err := uuid.Parse(page.ID)
		if !valid || err != nil || page.Limit != d.limit || page.AsOf.After(now) || page.Before.After(page.AsOf) || now.Sub(page.AsOf) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		before, after = page.Before, id
	}
	rows, err := tx.Query(ctx, `SELECT p.id,p.created_at FROM posts p CROSS JOIN (SELECT $1::uuid id) v
		WHERE p.created_at<=$2 AND ($3::timestamptz IS NULL OR (p.created_at,p.id)<($3,$4::uuid)) AND `+
		feedCandidates+" AND "+postVisible("p", "v")+" ORDER BY p.created_at DESC,p.id DESC LIMIT $5", viewer, page.AsOf, before, after, d.limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	type entry struct {
		id uuid.UUID
		at time.Time
	}
	entries := make([]entry, 0, d.limit+1)
	for rows.Next() {
		var e entry
		if rows.Scan(&e.id, &e.at) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		entries = append(entries, e)
	}
	if rows.Err() != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(entries) > d.limit {
		entries = entries[:d.limit]
		last := entries[len(entries)-1]
		page.ID, page.Before = last.id.String(), last.at
		value := a.signDiscovery("latest-feed", scope, page)
		next = &value
	}
	ids := make([]uuid.UUID, 0, len(entries))
	for _, e := range entries {
		ids = append(ids, e.id)
	}
	bodies, err := discoveryPosts(ctx, tx, viewer, ids, d)
	if err != nil || len(bodies) != len(entries) {
		unavailable(w)
		return
	}
	items := make([]json.RawMessage, 0, len(entries))
	for _, id := range ids {
		items = append(items, bodies[id])
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	pageResponse(w, items, next)
}

type snapshotCursor struct {
	ID     uuid.UUID `json:"id"`
	Offset int       `json:"offset"`
	Limit  int       `json:"limit"`
}

func (a accounts) snapshotPage(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer uuid.UUID, d discovery, scope []byte) {
	if a.redis == nil {
		unavailable(w)
		return
	}
	page := snapshotCursor{ID: uuid.New(), Limit: d.limit}
	var ids []uuid.UUID
	if d.cursor != "" {
		if !a.parseDiscoveryCursor("snapshot-v1", scope, d.cursor, &page) || page.ID == uuid.Nil ||
			page.Offset < 1 || page.Offset > 500 || page.Limit != d.limit {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		body, err := a.redis.Get(ctx, "sc:snapshot:"+page.ID.String()).Bytes()
		if errors.Is(err, redis.Nil) {
			writeError(w, 410, "CURSOR_EXPIRED", "Hãy tải lại kết quả")
			return
		}
		if err != nil || json.Unmarshal(body, &ids) != nil || len(ids) > 500 || page.Offset > len(ids) {
			unavailable(w)
			return
		}
	} else {
		var err error
		if d.search {
			ids, err = searchIDs(ctx, tx, viewer, d.mode, d.term)
		} else {
			ids, err = rankedIDs(ctx, tx, viewer)
		}
		if err != nil {
			unavailable(w)
			return
		}
		if len(ids) > d.limit {
			body, _ := json.Marshal(ids)
			if a.redis.Set(ctx, "sc:snapshot:"+page.ID.String(), body, 10*time.Minute).Err() != nil {
				unavailable(w)
				return
			}
		} else if a.redis.Ping(ctx).Err() != nil {
			// Ranked feed and search have the same outage behavior even without a next page.
			unavailable(w)
			return
		}
	}
	items := make([]json.RawMessage, 0, d.limit)
	stop := page.Offset
	for stop < len(ids) && len(items) < d.limit {
		if !d.search || d.mode == "post" {
			end := min(len(ids), stop+d.limit-len(items))
			batch := ids[stop:end]
			bodies, err := discoveryPosts(ctx, tx, viewer, batch, d)
			if err != nil {
				unavailable(w)
				return
			}
			for _, id := range batch {
				if body, ok := bodies[id]; ok {
					if d.search {
						body, err = json.Marshal(map[string]any{"kind": "post", "item": body})
						if err != nil {
							unavailable(w)
							return
						}
					}
					items = append(items, body)
				}
			}
			stop = end
			continue
		}
		body, err := searchItem(ctx, tx, viewer, ids[stop], d.mode, d.term)
		stop++
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			unavailable(w)
			return
		}
		items = append(items, body)
	}
	var next *string
	if stop < len(ids) {
		page.Offset = stop
		value := a.signDiscovery("snapshot-v1", scope, page)
		next = &value
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	pageResponse(w, items, next)
}

func discoveryPosts(ctx context.Context, tx pgx.Tx, viewer uuid.UUID, ids []uuid.UUID, d discovery) (map[uuid.UUID]json.RawMessage, error) {
	items := make(map[uuid.UUID]json.RawMessage, len(ids))
	if len(ids) == 0 {
		return items, nil
	}
	statement := "SELECT p.id," + postDetailFields(false) + " AND p.id=ANY($2::uuid[])"
	args := []any{viewer, ids}
	if d.search {
		query := searchSQL("post")
		statement += " AND " + strings.ReplaceAll(query.match, "$2", "$3")
		args = append(args, d.term)
	} else {
		statement += " AND " + feedCandidates
	}
	rows, err := tx.Query(ctx, statement, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id uuid.UUID
		var body json.RawMessage
		if err := rows.Scan(&id, &body); err != nil {
			return nil, err
		}
		items[id] = body
	}
	return items, rows.Err()
}

func collectIDs(rows pgx.Rows, err error) ([]uuid.UUID, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make([]uuid.UUID, 0, 500)
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func rankedIDs(ctx context.Context, tx pgx.Tx, viewer uuid.UUID) ([]uuid.UUID, error) {
	sql := `WITH eligible AS (
		SELECT p.* FROM posts p CROSS JOIN (SELECT $1::uuid id) v
		WHERE p.created_at BETWEEN now()-interval '14 days' AND now() AND ` + feedCandidates + " AND " + postVisible("p", "v") + `
		ORDER BY p.created_at DESC,p.id DESC LIMIT 500
	) SELECT p.id FROM eligible p CROSS JOIN (SELECT $1::uuid id) v ORDER BY round(1000*(
		100/(1+extract(epoch FROM (now()-p.created_at))/86400)
		+ CASE WHEN p.group_id IS NULL AND p.page_id IS NULL AND EXISTS(SELECT 1 FROM friendships f
			WHERE f.status='accepted' AND f.user_low=least(p.author_user_id,v.id) AND f.user_high=greatest(p.author_user_id,v.id)) THEN 30 ELSE 0 END
		+ CASE WHEN p.group_id IS NULL AND p.page_id IS NULL AND EXISTS(SELECT 1 FROM follows f
			WHERE f.follower_id=v.id AND f.followed_id=p.author_user_id) THEN 10 ELSE 0 END
		+ CASE WHEN p.group_id IS NOT NULL OR p.page_id IS NOT NULL THEN 8 ELSE 0 END
		+4*ln(1+least(10000,(SELECT count(*) FROM post_reactions r JOIN users u ON u.id=r.user_id WHERE r.post_id=p.id AND ` +
		profileVisible + `)))
		+6*ln(1+least(10000,(SELECT count(*) FROM comments c WHERE c.post_id=p.id AND c.deleted_at IS NULL AND ` +
		commentVisible("c") + `)))
	)) DESC,p.created_at DESC,p.id DESC`
	return collectIDs(tx.Query(ctx, sql, viewer))
}

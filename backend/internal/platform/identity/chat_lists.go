package identity

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func listLimit(w http.ResponseWriter, r *http.Request, fallback, maximum int, extra ...string) (int, bool) {
	q := r.URL.Query()
	allowed := map[string]bool{"limit": true, "cursor": true}
	for _, key := range extra {
		allowed[key] = true
	}
	for key, values := range q {
		if !allowed[key] || len(values) != 1 || values[0] == "" || len(values[0]) > 2048 {
			writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
			return 0, false
		}
	}
	if !q.Has("limit") {
		return fallback, true
	}
	n, err := strconv.Atoi(q.Get("limit"))
	if err != nil || n < 1 || n > maximum {
		writeError(w, 400, "INVALID_REQUEST", "Giới hạn không hợp lệ")
		return 0, false
	}
	return n, true
}

func (a accounts) chatList(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	limit, ok := listLimit(w, r, 20, 50)
	if !ok {
		return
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
	var now time.Time
	if tx.QueryRow(ctx, "SELECT now()").Scan(&now) != nil {
		unavailable(w)
		return
	}
	scope := []byte(viewer.String())
	page := sessionPage{AsOf: now, Limit: limit}
	var before, after any
	if cursor := r.URL.Query().Get("cursor"); cursor != "" {
		valid := a.parseDiscoveryCursor("chat-list-v1", scope, cursor, &page)
		id, err := uuid.Parse(page.ID)
		if !valid || err != nil || page.Limit != limit || page.AsOf.After(now) || page.Before.After(page.AsOf) || now.Sub(page.AsOf) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		before, after = page.Before, id
	}
	last := "coalesce(latest.created_at,c.created_at)"
	rows, err := tx.Query(ctx, "SELECT c.id,"+last+" FROM "+chatViewer+visibleLatest()+
		"WHERE "+chatVisible+" AND "+last+"<=$2 AND ($3::timestamptz IS NULL OR ("+last+",c.id)<($3,$4::uuid)) "+
		"ORDER BY "+last+" DESC,c.id DESC LIMIT $5", viewer, page.AsOf, before, after, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	type row struct {
		id uuid.UUID
		at time.Time
	}
	ids := make([]row, 0, limit+1)
	for rows.Next() {
		var item row
		if rows.Scan(&item.id, &item.at) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		ids = append(ids, item)
	}
	if rows.Err() != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(ids) > limit {
		ids = ids[:limit]
		item := ids[limit-1]
		page.ID, page.Before = item.id.String(), item.at
		value := a.signDiscovery("chat-list-v1", scope, page)
		next = &value
	}
	items := make([]json.RawMessage, 0, len(ids))
	for _, id := range ids {
		body, err := chatDetail(ctx, tx, viewer, id.id)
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
	pageResponse(w, items, next)
}

type messageCursor struct {
	Seq   int64     `json:"seq"`
	At    time.Time `json:"at"`
	Limit int       `json:"limit"`
}

func (a accounts) listMessages(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := chatID(w, r)
	if !ok {
		return
	}
	limit, ok := listLimit(w, r, 30, 100, "afterSeq")
	if !ok {
		return
	}
	query := r.URL.Query()
	forward := query.Has("afterSeq")
	var after int64
	if forward {
		after, ok = parseChatSeq(query.Get("afterSeq"), true)
		if !ok {
			writeError(w, 400, "INVALID_REQUEST", "Vị trí tin nhắn không hợp lệ")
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
	var visible bool
	var now time.Time
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+chatViewer+" WHERE c.id=$2 AND "+chatVisible+"),now()", viewer, id).Scan(&visible, &now)
	if err != nil {
		unavailable(w)
		return
	}
	if !visible {
		chatAbsent(w)
		return
	}
	scope := []byte(viewer.String() + ":" + id.String() + ":" + strconv.FormatBool(forward) + ":" + strconv.FormatInt(after, 10))
	page := messageCursor{Seq: after, At: now, Limit: limit}
	if raw := query.Get("cursor"); raw != "" {
		if !a.parseDiscoveryCursor("messages-v1", scope, raw, &page) || page.Limit != limit || page.Seq < 1 ||
			page.At.After(now) || now.Sub(page.At) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
	}
	direction, compare := "DESC", "($3::bigint=0 OR m.seq<$3)"
	if forward {
		direction, compare = "ASC", "m.seq>$3"
	}
	rows, err := tx.Query(ctx, "SELECT m.seq FROM "+chatViewer+" JOIN messages m ON m.conversation_id=c.id "+
		"WHERE c.id=$2 AND "+compare+" AND m.created_at<=$4 AND "+chatMessageVisible("m")+" ORDER BY m.seq "+direction+" LIMIT $5",
		viewer, id, page.Seq, page.At, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	seqs := make([]int64, 0, limit+1)
	for rows.Next() {
		var seq int64
		if rows.Scan(&seq) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		seqs = append(seqs, seq)
	}
	if rows.Err() != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(seqs) > limit {
		seqs = seqs[:limit]
		page.Seq = seqs[limit-1]
		value := a.signDiscovery("messages-v1", scope, page)
		next = &value
	}
	results := make([]json.RawMessage, 0, len(seqs))
	for _, seq := range seqs {
		row, err := chatMessage(ctx, tx, viewer, id, seq)
		if err != nil {
			unavailable(w)
			return
		}
		results = append(results, row)
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	pageResponse(w, results, next)
}

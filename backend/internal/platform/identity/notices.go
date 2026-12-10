package identity

import (
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const noticeFrom = `notifications n JOIN users v ON v.id=n.recipient_id AND v.status='active'
	JOIN users u ON u.id=n.actor_id LEFT JOIN posts p ON p.id=n.post_id`

func noticeVisible() string {
	return profileVisible + ` AND (
		(n.kind IN ('friend_request','friend_accept') AND EXISTS(SELECT 1 FROM friendships f
			WHERE f.user_low=least(u.id,v.id) AND f.user_high=greatest(u.id,v.id)
			AND f.occurrence_id=n.source_occurrence_id
			AND ((n.kind='friend_request' AND f.status='pending' AND f.requested_by=u.id)
				OR (n.kind='friend_accept' AND f.status='accepted' AND f.requested_by=v.id))))
		OR (p.id IS NOT NULL AND ` + postVisible("p", "v") + ` AND (
			(n.kind='post_reaction' AND EXISTS(SELECT 1 FROM post_reactions r
				WHERE r.post_id=p.id AND r.user_id=u.id AND r.occurrence_id=n.source_occurrence_id)
				AND v.id=coalesce((SELECT owner_id FROM pages WHERE id=p.page_id),p.author_user_id))
			OR (n.kind IN ('post_comment','comment_reply') AND EXISTS (SELECT 1 FROM comments c
				WHERE c.id=n.comment_id AND c.id=n.source_occurrence_id AND c.post_id=p.id AND c.author_id=u.id
				AND c.deleted_at IS NULL AND ` + commentVisible("c") + ` AND (
					(n.kind='post_comment' AND c.parent_comment_id IS NULL AND v.id=coalesce((SELECT owner_id FROM pages WHERE id=p.page_id),p.author_user_id))
					OR (n.kind='comment_reply' AND EXISTS(SELECT 1 FROM comments root WHERE root.id=c.parent_comment_id AND root.author_id=v.id)))))
			OR (n.kind='post_share' AND p.original_post_id IS NOT NULL AND p.id=n.source_occurrence_id AND p.author_user_id=u.id
				AND EXISTS(SELECT 1 FROM posts original WHERE original.id=p.original_post_id
					AND v.id=coalesce((SELECT owner_id FROM pages WHERE id=original.page_id),original.author_user_id)))
		))
		OR (n.kind IN ('group_request','group_approve') AND EXISTS(SELECT 1 FROM social_groups g
			JOIN group_members m ON m.group_id=g.id AND m.occurrence_id=n.source_occurrence_id
			JOIN group_members manager ON manager.group_id=g.id AND manager.state='active' AND manager.role IN ('admin','moderator')
			WHERE g.id=n.group_id AND g.archived_at IS NULL AND g.moderation_hidden_at IS NULL AND (
				(n.kind='group_request' AND m.user_id=u.id AND m.state='pending' AND manager.user_id=v.id)
				OR (n.kind='group_approve' AND m.user_id=v.id AND m.state='active' AND manager.user_id=u.id))))
	)`
}

func (a accounts) registerNotices(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/notifications", func(w http.ResponseWriter, r *http.Request) { a.readNotices(w, r, false) })
	mux.HandleFunc("GET /api/v1/notifications/unread-count", func(w http.ResponseWriter, r *http.Request) { a.readNotices(w, r, true) })
	mux.HandleFunc("PUT /api/v1/notifications/{id}/read", func(w http.ResponseWriter, r *http.Request) { a.markNotices(w, r, false) })
	mux.HandleFunc("PUT /api/v1/notifications/read-all", func(w http.ResponseWriter, r *http.Request) { a.markNotices(w, r, true) })
}

func (a accounts) readNotices(w http.ResponseWriter, r *http.Request, count bool) {
	prepare(w)
	q := r.URL.Query()
	for key, values := range q {
		if count || (key != "cursor" && key != "limit" && key != "unread") || len(values) != 1 || values[0] == "" {
			writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
			return
		}
	}
	unread := count || q.Get("unread") == "true"
	if q.Has("unread") && !unread && q.Get("unread") != "false" {
		writeError(w, 400, "INVALID_REQUEST", "Bộ lọc không hợp lệ")
		return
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
	base := " FROM " + noticeFrom + " WHERE v.id=$1 AND " + noticeVisible()
	if unread {
		base += " AND n.read_at IS NULL"
	}
	if count {
		var total int64
		if tx.QueryRow(ctx, "SELECT count(*)"+base, viewer).Scan(&total) != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		data(w, 200, map[string]int64{"count": total})
		return
	}
	var now time.Time
	if tx.QueryRow(ctx, "SELECT now()").Scan(&now) != nil {
		unavailable(w)
		return
	}
	scope := []byte(viewer.String() + ":" + strconv.FormatBool(unread))
	page := sessionPage{AsOf: now, Limit: limit}
	var before, after any
	if q.Has("cursor") {
		raw := q.Get("cursor")
		if len(raw) > 2048 || !a.parseDiscoveryCursor("notices-v1", scope, raw, &page) ||
			page.Limit != limit || page.AsOf.After(now) || page.Before.After(page.AsOf) || now.Sub(page.AsOf) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		id, err := uuid.Parse(page.ID)
		if err != nil {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		before, after = page.Before, id
	}
	rows, err := tx.Query(ctx, `SELECT n.id,n.created_at,jsonb_build_object(
		'id',n.id,'kind',n.kind,'actor',jsonb_build_object('id',u.id,'username',u.username,
			'displayName',u.display_name,'avatarMediaId',u.avatar_media_id),
		'postId',n.post_id,'commentId',n.comment_id,'groupId',n.group_id,'createdAt',n.created_at,'readAt',n.read_at,
		'link',CASE WHEN n.post_id IS NOT NULL THEN '/posts/'||n.post_id::text
			WHEN n.group_id IS NOT NULL THEN '/groups/'||n.group_id::text ELSE '/friends' END
	)`+base+" AND n.created_at<=$2 AND ($3::timestamptz IS NULL OR (n.created_at,n.id)<($3,$4::uuid)) "+
		"ORDER BY n.created_at DESC,n.id DESC LIMIT $5", viewer, page.AsOf, before, after, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	items := make([]json.RawMessage, 0, limit+1)
	for rows.Next() {
		var id uuid.UUID
		var at time.Time
		var value json.RawMessage
		if rows.Scan(&id, &at, &value) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		items = append(items, value)
		if len(items) == limit {
			page.ID, page.Before = id.String(), at
		}
	}
	if rows.Err() != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(items) > limit {
		items = items[:limit]
		value := a.signDiscovery("notices-v1", scope, page)
		next = &value
	}
	pageResponse(w, items, next)
}

func (a accounts) markNotices(w http.ResponseWriter, r *http.Request, all bool) {
	prepare(w)
	var id uuid.UUID
	if !all {
		var err error
		id, err = uuid.Parse(r.PathValue("id"))
		if err != nil {
			writeError(w, 400, "INVALID_REQUEST", "Mã thông báo không hợp lệ")
			return
		}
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
	if all {
		_, err = tx.Exec(ctx, "UPDATE notifications SET read_at=now() WHERE id IN (SELECT n.id FROM "+noticeFrom+
			" WHERE v.id=$1 AND n.read_at IS NULL AND "+noticeVisible()+")", viewer)
	} else {
		_, err = tx.Exec(ctx, "UPDATE notifications SET read_at=now() WHERE recipient_id=$1 AND id=$2 AND read_at IS NULL", viewer, id)
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(204)
}

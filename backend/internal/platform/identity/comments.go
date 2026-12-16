package identity

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const interactionAllowed = `(p.group_id IS NULL OR EXISTS (SELECT 1 FROM group_members gm
	WHERE gm.group_id=p.group_id AND gm.user_id=v.id AND gm.state='active'))`

func commentAuthorVisible(c string) string {
	return `EXISTS(SELECT 1 FROM users u WHERE u.id=` + c + ".author_id AND " + profileVisible + ")"
}

func commentBaseVisible(c string) string {
	return c + ".moderation_hidden_at IS NULL AND " + c + ".group_hidden_at IS NULL AND " + commentAuthorVisible(c)
}

func commentReplyCount(c string) string {
	return `(SELECT count(*) FROM comments reply WHERE reply.parent_comment_id=` + c +
		".id AND reply.deleted_at IS NULL AND " + commentBaseVisible("reply") + ")"
}

func commentVisible(c string) string {
	return commentBaseVisible(c) + " AND ((" + c + ".parent_comment_id IS NULL AND (" + c +
		".deleted_at IS NULL OR " + commentReplyCount(c) + " > 0)) OR (" + c + `.deleted_at IS NULL AND EXISTS (
			SELECT 1 FROM comments root WHERE root.id=` + c + ".parent_comment_id AND " + commentBaseVisible("root") + ")))"
}

func commentDetail(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID) (json.RawMessage, error) {
	var body json.RawMessage
	err := tx.QueryRow(ctx, `SELECT jsonb_build_object(
		'id',c.id,'postId',c.post_id,'parentCommentId',c.parent_comment_id,
		'author',CASE WHEN c.deleted_at IS NULL THEN (SELECT jsonb_build_object('id',u.id,'username',u.username,
			'displayName',u.display_name,'avatarMediaId',u.avatar_media_id) FROM users u WHERE u.id=c.author_id) END,
		'body',CASE WHEN c.deleted_at IS NULL THEN c.body END,'deleted',c.deleted_at IS NOT NULL,
		'version',c.version,'createdAt',c.created_at,'updatedAt',c.updated_at,
		'reactionCounts',jsonb_build_object('like',0,'love',0,'care',0,'haha',0,'wow',0,'sad',0,'angry',0) ||
			COALESCE((SELECT jsonb_object_agg(kind,total) FROM (
				SELECT r.kind,count(*) total FROM comment_reactions r JOIN users u ON u.id=r.user_id
				WHERE r.comment_id=c.id AND c.deleted_at IS NULL AND `+profileVisible+` GROUP BY r.kind) grouped),'{}'::jsonb),
		'myReaction',CASE WHEN c.deleted_at IS NULL THEN (SELECT kind FROM comment_reactions WHERE comment_id=c.id AND user_id=v.id) END,
		'replyCount',`+commentReplyCount("c")+`, 'groupHidden', false,
		'permissions',jsonb_build_object(
			'canEdit',c.deleted_at IS NULL AND c.author_id=v.id AND `+interactionAllowed+`,
			'canDelete',c.deleted_at IS NULL AND c.author_id=v.id,
			'canReact',c.deleted_at IS NULL AND `+interactionAllowed+`,
			'canReply',c.deleted_at IS NULL AND c.parent_comment_id IS NULL AND `+interactionAllowed+`,
			'canReport',c.deleted_at IS NULL,
			'canModerate',EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=p.group_id
				AND gm.user_id=v.id AND gm.state='active' AND gm.role IN ('admin','moderator')))
	) FROM comments c JOIN posts p ON p.id=c.post_id CROSS JOIN (SELECT $1::uuid id) v
	WHERE c.id=$2 AND `+postVisible("p", "v")+" AND "+commentVisible("c"), viewer, id).Scan(&body)
	return body, err
}

func moderationCommentVisible(alias string) string {
	return alias + ".deleted_at IS NULL AND " + alias + ".moderation_hidden_at IS NULL"
}

func moderationCommentDetail(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID) (json.RawMessage, error) {
	var body json.RawMessage
	err := tx.QueryRow(ctx, `SELECT jsonb_build_object(
		'id',c.id,'postId',c.post_id,'parentCommentId',c.parent_comment_id,
		'author',jsonb_build_object('id',u.id,'username',u.username,'displayName',u.display_name,'avatarMediaId',NULL),
		'body',c.body,'deleted',false,'version',c.version,'createdAt',c.created_at,'updatedAt',c.updated_at,
		'reactionCounts',jsonb_build_object('like',0,'love',0,'care',0,'haha',0,'wow',0,'sad',0,'angry',0),
		'myReaction',NULL,'groupHidden',c.group_hidden_at IS NOT NULL,
		'replyCount',(SELECT count(*) FROM comments reply WHERE reply.parent_comment_id=c.id AND `+moderationCommentVisible("reply")+`),
		'permissions',jsonb_build_object('canEdit',false,'canDelete',false,'canReact',false,'canReply',false,
			'canReport',false,'canModerate',true))
		FROM comments c JOIN users u ON u.id=c.author_id JOIN posts p ON p.id=c.post_id
		CROSS JOIN (SELECT $1::uuid id) v WHERE c.id=$2 AND `+moderationCommentVisible("c")+
		" AND "+moderationPostVisible("p", "v"), viewer, id).Scan(&body)
	return body, err
}

func (a accounts) commentList(w http.ResponseWriter, r *http.Request, replies bool) {
	prepare(w)
	target, err := uuid.Parse(r.PathValue("id"))
	query := r.URL.Query()
	for key, vals := range query {
		if (key != "limit" && key != "cursor" && key != "moderation") || len(vals) != 1 || vals[0] == "" {
			writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
			return
		}
	}
	if err != nil || (query.Get("moderation") != "" && query.Get("moderation") != "false" && query.Get("moderation") != "true") {
		writeError(w, 400, "INVALID_REQUEST", "Yêu cầu không hợp lệ")
		return
	}
	moderation := query.Get("moderation") == "true"
	limit := 20
	if query.Has("limit") {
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
	viewer, ok := loadViewer(w, r, tx, a.sessionDigest(r))
	if !ok {
		return
	}
	parentCheck := ""
	commentPolicy, postPolicy := commentVisible, postVisible
	if moderation {
		commentPolicy, postPolicy = moderationCommentVisible, moderationPostVisible
	}
	if replies {
		parentCheck = " JOIN comments c ON c.post_id=p.id AND c.id=$2 AND c.parent_comment_id IS NULL AND " + commentPolicy("c")
	}
	targetCheck := "p.id=$2 AND "
	if replies {
		targetCheck = ""
	}
	var visible bool
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM posts p CROSS JOIN (SELECT $1::uuid id) v"+parentCheck+
		" WHERE "+targetCheck+postPolicy("p", "v")+")", viewer, target).Scan(&visible)
	if err != nil {
		unavailable(w)
		return
	}
	if !visible {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy nội dung")
		return
	}
	var now time.Time
	if tx.QueryRow(ctx, "SELECT now()").Scan(&now) != nil {
		unavailable(w)
		return
	}
	scope := []byte(viewer.String() + ":" + target.String() + ":" + strconv.FormatBool(replies))
	if moderation {
		scope = append(scope, ":moderation"...)
	}
	page := sessionPage{AsOf: now, Limit: limit}
	var after, afterID any
	if query.Has("cursor") {
		raw := query.Get("cursor")
		left, right, ok := strings.Cut(raw, ".")
		body, e1 := encoding.Strict().DecodeString(left)
		sig, e2 := encoding.Strict().DecodeString(right)
		if !ok || len(raw) > 2048 || e1 != nil || e2 != nil || !hmac.Equal(sig, a.tokens.digest("comment-page-v1", scope, body)) ||
			json.Unmarshal(body, &page) != nil || page.AsOf.After(now) || page.Before.After(page.AsOf) ||
			now.Sub(page.AsOf) >= time.Hour || page.Limit != limit {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		id, err := uuid.Parse(page.ID)
		if err != nil {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		after, afterID = page.Before, id
	}
	where := "c.post_id=$2 AND c.parent_comment_id IS NULL"
	if replies {
		where = "c.parent_comment_id=$2"
	}
	rows, err := tx.Query(ctx, `SELECT c.id,c.created_at FROM comments c CROSS JOIN (SELECT $1::uuid id) v
		WHERE `+where+` AND c.created_at<=$3 AND ($4::timestamptz IS NULL OR (c.created_at,c.id)>($4,$5::uuid))
		AND `+commentPolicy("c")+" ORDER BY c.created_at,c.id LIMIT $6", viewer, target, page.AsOf, after, afterID, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	type entry struct {
		id uuid.UUID
		at time.Time
	}
	entries := make([]entry, 0, limit+1)
	for rows.Next() {
		var entry entry
		if rows.Scan(&entry.id, &entry.at) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		entries = append(entries, entry)
	}
	if rows.Err() != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(entries) > limit {
		entries = entries[:limit]
		last := entries[limit-1]
		page.ID, page.Before = last.id.String(), last.at
		body, _ := json.Marshal(page)
		value := encoding.EncodeToString(body) + "." + encoding.EncodeToString(a.tokens.digest("comment-page-v1", scope, body))
		next = &value
	}
	items := make([]json.RawMessage, 0, len(entries))
	detail := commentDetail
	if moderation {
		detail = moderationCommentDetail
	}
	for _, entry := range entries {
		body, err := detail(ctx, tx, viewer, entry.id)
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
	_ = json.NewEncoder(w).Encode(map[string]any{"data": items, "page": map[string]any{"nextCursor": next, "hasMore": next != nil}})
}

type commentInput struct {
	Body   string     `json:"body"`
	Parent *uuid.UUID `json:"parentCommentId"`
}

func commentLedger(ctx context.Context, tx pgx.Tx, viewer uuid.UUID, operation string, key uuid.UUID, hash [32]byte) (uuid.UUID, bool, error) {
	lockHash := sha256.Sum256([]byte("sc:ledger:" + viewer.String() + ":" + operation + ":" + key.String()))
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(binary.BigEndian.Uint64(lockHash[:8]))); err != nil {
		return uuid.Nil, false, err
	}
	var id uuid.UUID
	var stored []byte
	err := tx.QueryRow(ctx, `SELECT result_id,request_hash FROM idempotency_keys
		WHERE actor_id=$1 AND operation=$2 AND key=$3 AND expires_at>now()`, viewer, operation, key).Scan(&id, &stored)
	if err == nil {
		return id, subtle.ConstantTimeCompare(stored, hash[:]) != 1, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, false, err
	}
	_, err = tx.Exec(ctx, `DELETE FROM idempotency_keys WHERE actor_id=$1 AND operation=$2 AND key=$3 AND expires_at<=now()`, viewer, operation, key)
	return uuid.Nil, false, err
}

func (a accounts) createComment(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	post, err := uuid.Parse(r.PathValue("id"))
	key, keyErr := uuid.Parse(r.Header.Get("Idempotency-Key"))
	if err != nil || keyErr != nil || key == uuid.Nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã bài viết hoặc mã yêu cầu không hợp lệ")
		return
	}
	var input commentInput
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Body = strings.TrimSpace(input.Body)
	if input.Body == "" || utf8.RuneCountInString(input.Body) > 2000 || (input.Parent != nil && *input.Parent == uuid.Nil) {
		writeError(w, 422, "VALIDATION_ERROR", "Nội dung bình luận không hợp lệ")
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
	const operation = "POST /api/v1/posts/{id}/comments"
	canonical, _ := json.Marshal(input)
	hash := sha256.Sum256(append([]byte("POST /api/v1/posts/"+post.String()+"/comments\n"), canonical...))
	id, conflict, err := commentLedger(ctx, tx, viewer, operation, key, hash)
	if err != nil {
		unavailable(w)
		return
	}
	if conflict {
		writeError(w, 409, "IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được sử dụng")
		return
	}
	var recipient uuid.UUID
	var interact bool
	err = tx.QueryRow(ctx, `SELECT coalesce(page.owner_id,p.author_user_id),`+interactionAllowed+
		` FROM posts p LEFT JOIN pages page ON page.id=p.page_id CROSS JOIN (SELECT $1::uuid id) v WHERE p.id=$2 AND `+
		postVisible("p", "v")+" FOR UPDATE OF p", viewer, post).Scan(&recipient, &interact)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bài viết")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !interact {
		writeError(w, 403, "FORBIDDEN", "Bạn không thể bình luận")
		return
	}
	if id != uuid.Nil {
		var live bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM comments WHERE id=$1 AND post_id=$2 AND deleted_at IS NULL)", id, post).Scan(&live)
		if err != nil {
			unavailable(w)
			return
		}
		if !live {
			writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bình luận")
			return
		}
		respondComment(w, ctx, tx, viewer, id, 200)
		return
	}
	kind := "post_comment"
	if input.Parent != nil {
		err = tx.QueryRow(ctx, `SELECT c.author_id FROM comments c CROSS JOIN (SELECT $1::uuid id) v
			WHERE c.id=$2 AND c.post_id=$3 AND c.parent_comment_id IS NULL AND c.deleted_at IS NULL AND `+
			commentBaseVisible("c")+" FOR UPDATE OF c", viewer, *input.Parent, post).Scan(&recipient)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bình luận gốc")
			return
		}
		if err != nil {
			unavailable(w)
			return
		}
		kind = "comment_reply"
	}
	err = tx.QueryRow(ctx, `INSERT INTO comments(post_id,author_id,parent_comment_id,body)
		VALUES($1,$2,$3,$4) RETURNING id`, post, viewer, input.Parent, input.Body).Scan(&id)
	if err != nil {
		unavailable(w)
		return
	}
	if _, err := tx.Exec(ctx, `INSERT INTO idempotency_keys(actor_id,operation,key,request_hash,result_id,expires_at)
		VALUES($1,$2,$3,$4,$5,now()+interval '7 days')`, viewer, operation, key, hash[:], id); err != nil {
		unavailable(w)
		return
	}
	if recipient != viewer && contentNotice(ctx, tx, viewer, recipient, kind, post, &id, id) != nil {
		unavailable(w)
		return
	}
	respondComment(w, ctx, tx, viewer, id, 201)
}

func respondComment(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, status int) {
	body, err := commentDetail(ctx, tx, viewer, id)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bình luận")
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, status, body)
}

func (a accounts) editComment(w http.ResponseWriter, r *http.Request, deleting bool) {
	prepare(w)
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã bình luận không hợp lệ")
		return
	}
	if !a.checkCSRF(w, r) {
		return
	}
	var input struct {
		Body    string `json:"body"`
		Version int    `json:"version"`
	}
	if !deleting {
		if !decodeBody(w, r, &input) {
			return
		}
		input.Body = strings.TrimSpace(input.Body)
		if input.Version < 1 || input.Body == "" || utf8.RuneCountInString(input.Body) > 2000 {
			writeError(w, 422, "VALIDATION_ERROR", "Nội dung bình luận không hợp lệ")
			return
		}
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
	if guard(ctx, tx, true) != nil {
		unavailable(w)
		return
	}
	viewer, ok = loadViewer(w, r, tx, digest)
	if !ok {
		return
	}
	if deleting {
		_, err = tx.Exec(ctx, "UPDATE comments SET deleted_at=now(),updated_at=now() WHERE id=$1 AND author_id=$2 AND deleted_at IS NULL", id, viewer)
		if err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		w.WriteHeader(204)
		return
	}
	var author uuid.UUID
	var version int
	var interact bool
	err = tx.QueryRow(ctx, `SELECT c.author_id,c.version,`+interactionAllowed+` FROM comments c JOIN posts p ON p.id=c.post_id
		CROSS JOIN (SELECT $1::uuid id) v WHERE c.id=$2 AND c.deleted_at IS NULL AND `+postVisible("p", "v")+
		" AND "+commentVisible("c")+" FOR UPDATE OF p,c", viewer, id).Scan(&author, &version, &interact)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bình luận")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if author != viewer || !interact {
		writeError(w, 403, "FORBIDDEN", "Không thể chỉnh sửa bình luận này")
		return
	}
	if input.Version != version {
		versionConflict(w, version)
		return
	}
	if _, err := tx.Exec(ctx, "UPDATE comments SET body=$2,version=version+1,updated_at=now() WHERE id=$1", id, input.Body); err != nil {
		unavailable(w)
		return
	}
	respondComment(w, ctx, tx, viewer, id, 200)
}

func versionConflict(w http.ResponseWriter, version int) {
	w.WriteHeader(409)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{
		"code": "VERSION_CONFLICT", "message": "Nội dung đã thay đổi", "requestId": uuid.NewString(), "currentVersion": version,
	}})
}

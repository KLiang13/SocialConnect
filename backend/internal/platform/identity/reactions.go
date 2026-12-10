package identity

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (a accounts) registerComments(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/posts/{id}/comments", func(w http.ResponseWriter, r *http.Request) { a.commentList(w, r, false) })
	mux.HandleFunc("GET /api/v1/comments/{id}/replies", func(w http.ResponseWriter, r *http.Request) { a.commentList(w, r, true) })
	mux.HandleFunc("POST /api/v1/posts/{id}/comments", a.createComment)
	mux.HandleFunc("PATCH /api/v1/comments/{id}", func(w http.ResponseWriter, r *http.Request) { a.editComment(w, r, false) })
	mux.HandleFunc("DELETE /api/v1/comments/{id}", func(w http.ResponseWriter, r *http.Request) { a.editComment(w, r, true) })
	for pattern, comment := range map[string]bool{"/api/v1/posts/{id}/reaction": false, "/api/v1/comments/{id}/reaction": true} {
		mux.HandleFunc("PUT "+pattern, func(w http.ResponseWriter, r *http.Request) { a.react(w, r, comment, false) })
		mux.HandleFunc("DELETE "+pattern, func(w http.ResponseWriter, r *http.Request) { a.react(w, r, comment, true) })
	}
}

func (a accounts) react(w http.ResponseWriter, r *http.Request, comment, remove bool) {
	prepare(w)
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã nội dung không hợp lệ")
		return
	}
	if !a.checkCSRF(w, r) {
		return
	}
	var input struct {
		Kind string `json:"kind"`
	}
	if !remove {
		if !decodeBody(w, r, &input) {
			return
		}
		switch input.Kind {
		case "like", "love", "care", "haha", "wow", "sad", "angry":
		default:
			writeError(w, 422, "VALIDATION_ERROR", "Cảm xúc không hợp lệ")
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
	if guard(ctx, tx, false) != nil {
		unavailable(w)
		return
	}
	viewer, ok = loadViewer(w, r, tx, digest)
	if !ok {
		return
	}
	var recipient uuid.UUID
	var interact bool
	if comment {
		err = tx.QueryRow(ctx, `SELECT c.author_id,`+interactionAllowed+` FROM posts p JOIN comments c ON c.post_id=p.id
			CROSS JOIN (SELECT $1::uuid id) v WHERE c.id=$2 AND c.deleted_at IS NULL AND `+
			postVisible("p", "v")+" AND "+commentVisible("c")+" FOR UPDATE OF p,c", viewer, id).Scan(&recipient, &interact)
	} else {
		err = tx.QueryRow(ctx, `SELECT coalesce(page.owner_id,p.author_user_id),`+interactionAllowed+
			` FROM posts p LEFT JOIN pages page ON p.page_id=page.id CROSS JOIN (SELECT $1::uuid id) v
			WHERE p.id=$2 AND `+postVisible("p", "v")+" FOR UPDATE OF p", viewer, id).Scan(&recipient, &interact)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy nội dung")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !interact {
		writeError(w, 403, "FORBIDDEN", "Không thể tương tác với nội dung này")
		return
	}
	switch {
	case comment && remove:
		_, err = tx.Exec(ctx, "DELETE FROM comment_reactions WHERE comment_id=$1 AND user_id=$2", id, viewer)
	case comment:
		_, err = tx.Exec(ctx, `INSERT INTO comment_reactions(comment_id,user_id,kind) VALUES($1,$2,$3)
			ON CONFLICT(comment_id,user_id) DO UPDATE SET kind=excluded.kind,updated_at=now()
			WHERE comment_reactions.kind<>excluded.kind`, id, viewer, input.Kind)
	case remove:
		_, err = tx.Exec(ctx, "DELETE FROM post_reactions WHERE post_id=$1 AND user_id=$2", id, viewer)
	default:
		var occurrence uuid.UUID
		err = tx.QueryRow(ctx, `INSERT INTO post_reactions(post_id,user_id,kind) VALUES($1,$2,$3)
			ON CONFLICT(post_id,user_id) DO NOTHING RETURNING occurrence_id`, id, viewer, input.Kind).Scan(&occurrence)
		if errors.Is(err, pgx.ErrNoRows) {
			_, err = tx.Exec(ctx, "UPDATE post_reactions SET kind=$3,updated_at=now() WHERE post_id=$1 AND user_id=$2 AND kind<>$3", id, viewer, input.Kind)
		} else if err == nil && recipient != viewer {
			err = contentNotice(ctx, tx, viewer, recipient, "post_reaction", id, nil, occurrence)
		}
	}
	if err != nil {
		unavailable(w)
		return
	}
	if comment {
		respondComment(w, ctx, tx, viewer, id, 200)
		return
	}
	body, err := postDetail(ctx, tx, viewer, id)
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, body)
}

func contentNotice(ctx context.Context, tx pgx.Tx, actor, recipient uuid.UUID, kind string, post uuid.UUID, comment *uuid.UUID, occurrence uuid.UUID) error {
	_, err := tx.Exec(ctx, `WITH notice AS (
		INSERT INTO notifications(recipient_id,actor_id,kind,post_id,comment_id,event_key,source_occurrence_id)
		SELECT u.id,$2,$3,$4,$5,$3||':'||$6::uuid::text,$6 FROM users u WHERE u.id=$1 AND u.status='active'
		ON CONFLICT(event_key) DO NOTHING RETURNING id
	)
	INSERT INTO outbox_events(recipient_id,kind,payload)
	SELECT $1,'notification.changed',jsonb_build_object('notificationId',id::text) FROM notice`, recipient, actor, kind, post, comment, occurrence)
	return err
}

// ContentNoticeVisible reuses the inbox policy before the outbox can publish.
func ContentNoticeVisible(ctx context.Context, tx pgx.Tx, id uuid.UUID, recipient string) (bool, error) {
	var visible bool
	err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+noticeFrom+
		" WHERE n.id=$1 AND v.id=$2 AND "+noticeVisible()+")", id, recipient).Scan(&visible)
	return visible, err
}

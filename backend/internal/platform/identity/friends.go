package identity

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (a accounts) registerFriends(mux *http.ServeMux) {
	for route, action := range map[string]string{
		"POST /api/v1/friends/requests/{peerId}":   "request",
		"DELETE /api/v1/friends/requests/{peerId}": "cancel",
		"PUT /api/v1/friends/{peerId}":             "accept",
		"DELETE /api/v1/friends/{peerId}":          "remove",
	} {
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) { a.friend(w, r, action) })
	}
}

func (a accounts) friend(w http.ResponseWriter, r *http.Request, action string) {
	prepare(w)
	peer, err := uuid.Parse(r.PathValue("peerId"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã người dùng không hợp lệ")
		return
	}
	if !a.checkCSRF(w, r) {
		return
	}
	ctx := r.Context()
	digest := a.sessionDigest(r)
	var actor uuid.UUID
	unauthorized := func() { a.clearCookies(w); writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập") }
	err = a.db.QueryRow(ctx, "SELECT u.id"+activeSession, digest).Scan(&actor)
	if errors.Is(err, pgx.ErrNoRows) {
		unauthorized()
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if actor == peer {
		writeError(w, 422, "VALIDATION_ERROR", "Không thể thao tác với chính mình")
		return
	}
	key, limit, window := "write", 60, time.Minute
	if action == "request" {
		key, limit, window = "friend-request", 20, time.Hour
	}
	if !a.rateWithLimit(w, r, key, window, limit, actor.String()) {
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
	err = tx.QueryRow(ctx, "SELECT u.id"+activeSession, digest).Scan(&actor)
	if errors.Is(err, pgx.ErrNoRows) {
		unauthorized()
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if _, err := tx.Exec(ctx, "SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE", actor, peer); err != nil {
		unavailable(w)
		return
	}
	pair := "user_low=least($1::uuid,$2::uuid) AND user_high=greatest($1::uuid,$2::uuid)"
	if action == "cancel" || action == "remove" {
		if action == "cancel" {
			_, err = tx.Exec(ctx, "DELETE FROM friendships WHERE status='pending' AND "+pair, actor, peer)
		} else {
			var removed bool
			err = tx.QueryRow(ctx, "WITH deleted AS (DELETE FROM friendships WHERE status='accepted' AND "+pair+" RETURNING 1) SELECT EXISTS(SELECT 1 FROM deleted)", actor, peer).Scan(&removed)
			if err == nil && removed {
				_, err = tx.Exec(ctx, "DELETE FROM follows WHERE (follower_id=$1 AND followed_id=$2) OR (follower_id=$2 AND followed_id=$1)", actor, peer)
			}
		}
		if err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		w.WriteHeader(204)
		return
	}
	var u userSummary
	err = tx.QueryRow(ctx, `SELECT u.id::text,u.username,u.display_name,u.avatar_media_id::text,
		EXISTS(SELECT 1 FROM follows WHERE follower_id=v.id AND followed_id=u.id)
		FROM users u CROSS JOIN (SELECT $1::uuid id) v WHERE u.id=$2 AND `+profileVisible, actor, peer).
		Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.Relationship.Following)
	hidden := func() {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy người dùng hoặc lời mời")
	}
	if errors.Is(err, pgx.ErrNoRows) {
		hidden()
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	var state string
	var initiator uuid.UUID
	var when time.Time
	err = tx.QueryRow(ctx, "SELECT status,requested_by,requested_at FROM friendships WHERE "+pair, actor, peer).Scan(&state, &initiator, &when)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		unavailable(w)
		return
	}
	var occurrence uuid.UUID
	var notice string
	status := 200
	if action == "request" {
		switch {
		case state == "accepted":
			writeError(w, 409, "CONFLICT", "Hai tài khoản đã là bạn bè")
			return
		case state == "pending" && initiator != actor:
			writeError(w, 409, "INCOMING_REQUEST_EXISTS", "Bạn đã nhận lời mời từ người dùng này")
			return
		case state == "":
			err = tx.QueryRow(ctx, `INSERT INTO friendships(user_low,user_high,requested_by,status)
				VALUES(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),$1,'pending')
				RETURNING requested_at,occurrence_id`, actor, peer).Scan(&when, &occurrence)
			notice, status = "friend_request", 201
		}
		u.Relationship.State = "outgoing"
	} else {
		switch {
		case state == "":
			hidden()
			return
		case state == "pending" && initiator == actor:
			writeError(w, 403, "FORBIDDEN", "Chỉ người nhận có thể chấp nhận lời mời")
			return
		case state == "pending":
			err = tx.QueryRow(ctx, `UPDATE friendships SET status='accepted',accepted_at=now(),occurrence_id=gen_random_uuid()
				WHERE `+pair+" RETURNING occurrence_id", actor, peer).Scan(&occurrence)
			if err == nil {
				_, err = tx.Exec(ctx, "INSERT INTO follows(follower_id,followed_id) VALUES($1,$2),($2,$1) ON CONFLICT DO NOTHING", actor, peer)
			}
			u.Relationship.Following = true
			notice = "friend_accept"
		}
		u.Relationship.State = "friend"
	}
	if err != nil || (notice != "" && friendNotice(ctx, tx, actor, peer, notice, occurrence) != nil) || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	if action == "request" {
		data(w, status, map[string]any{"peer": u, "direction": "outgoing", "requestedAt": when})
		return
	}
	data(w, status, u)
}

func friendNotice(ctx context.Context, tx pgx.Tx, actor, peer uuid.UUID, kind string, occurrence uuid.UUID) error {
	_, err := tx.Exec(ctx, `WITH notice AS (
		INSERT INTO notifications(recipient_id,actor_id,kind,event_key,source_occurrence_id)
		VALUES($1,$2,$3,$3||':'||$4::uuid::text,$4) ON CONFLICT(event_key) DO NOTHING RETURNING id
	)
	INSERT INTO outbox_events(recipient_id,kind,payload)
	SELECT $1,'notification.changed',jsonb_build_object('notificationId',id::text) FROM notice`, peer, actor, kind, occurrence)
	return err
}

package identity

import (
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type edgeAction int

const (
	addFollow edgeAction = iota
	removeFollow
	addBlock
	removeBlock
)

func (a accounts) registerEdges(mux *http.ServeMux) {
	for route, action := range map[string]edgeAction{
		"PUT /api/v1/follows/{peerId}": addFollow, "DELETE /api/v1/follows/{peerId}": removeFollow,
		"PUT /api/v1/blocks/{peerId}": addBlock, "DELETE /api/v1/blocks/{peerId}": removeBlock,
	} {
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) { a.changeEdge(w, r, action) })
	}
}

func (a accounts) changeEdge(w http.ResponseWriter, r *http.Request, action edgeAction) {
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
	err = a.db.QueryRow(ctx, "SELECT u.id"+activeSession, digest).Scan(&actor)
	unauthorized := func() { a.clearCookies(w); writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập") }
	if errors.Is(err, pgx.ErrNoRows) {
		unauthorized()
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if peer == actor {
		writeError(w, 422, "VALIDATION_ERROR", "Không thể thao tác với chính mình")
		return
	}
	if !a.rateWithLimit(w, r, "write", time.Minute, 60, actor.String()) {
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
	if action == addBlock || action == addFollow {
		var exists bool
		condition := "u.status='active'"
		if action == addFollow {
			condition = profileVisible
		}
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users u CROSS JOIN (SELECT $1::uuid AS id) v WHERE u.id=$2 AND `+condition+`)`, actor, peer).Scan(&exists)
		if err != nil {
			unavailable(w)
			return
		}
		if !exists {
			writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy hồ sơ")
			return
		}
	}
	switch action {
	case addFollow:
		_, err = tx.Exec(ctx, "INSERT INTO follows(follower_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING", actor, peer)
	case removeFollow:
		_, err = tx.Exec(ctx, "DELETE FROM follows WHERE follower_id=$1 AND followed_id=$2", actor, peer)
	case addBlock:
		_, err = tx.Exec(ctx, "INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING", actor, peer)
		if err == nil {
			_, err = tx.Exec(ctx, "DELETE FROM friendships WHERE user_low=least($1::uuid,$2::uuid) AND user_high=greatest($1::uuid,$2::uuid)", actor, peer)
		}
		if err == nil {
			_, err = tx.Exec(ctx, "DELETE FROM follows WHERE (follower_id=$1 AND followed_id=$2) OR (follower_id=$2 AND followed_id=$1)", actor, peer)
		}
	case removeBlock:
		_, err = tx.Exec(ctx, "DELETE FROM blocks WHERE blocker_id=$1 AND blocked_id=$2", actor, peer)
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

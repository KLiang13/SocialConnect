package identity

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (a accounts) registerGroupMods(mux *http.ServeMux) {
	for route, action := range map[string]string{
		"PUT /api/v1/groups/{id}/requests/{userId}":    "approve",
		"DELETE /api/v1/groups/{id}/requests/{userId}": "decline",
		"PATCH /api/v1/groups/{id}/members/{userId}":   "role",
		"DELETE /api/v1/groups/{id}/members/{userId}":  "remove",
		"PUT /api/v1/groups/{id}/bans/{userId}":        "ban",
		"DELETE /api/v1/groups/{id}/bans/{userId}":     "unban",
	} {
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) { a.manageGroup(w, r, action) })
	}
	for route, comment := range map[string]bool{"/api/v1/groups/{id}/posts/{postId}/hide": false, "/api/v1/groups/{id}/comments/{commentId}/hide": true} {
		mux.HandleFunc("PUT "+route, func(w http.ResponseWriter, r *http.Request) { a.hideGroupContent(w, r, comment, false) })
		mux.HandleFunc("DELETE "+route, func(w http.ResponseWriter, r *http.Request) { a.hideGroupContent(w, r, comment, true) })
	}
}

func groupActor(ctx context.Context, tx pgx.Tx, viewer, group uuid.UUID) (uuid.UUID, bool, bool, error) {
	var owner uuid.UUID
	var admin, manager bool
	err := tx.QueryRow(ctx, "SELECT g.owner_id,"+groupAdmin+","+groupManager+" FROM "+groupFrom+
		" WHERE g.id=$2 AND "+groupVisible+" FOR UPDATE OF g", viewer, group).Scan(&owner, &admin, &manager)
	return owner, admin, manager, err
}

func (a accounts) manageGroup(w http.ResponseWriter, r *http.Request, action string) {
	prepare(w)
	group, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	target, ok := uuidPath(w, r, "userId")
	if !ok || !a.checkCSRF(w, r) {
		return
	}
	var input struct {
		Role string `json:"role"`
	}
	if action == "role" {
		if !decodeBody(w, r, &input) {
			return
		}
		if input.Role != "member" && input.Role != "moderator" && input.Role != "admin" {
			writeError(w, 422, "VALIDATION_ERROR", "Vai trò không hợp lệ")
			return
		}
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	owner, admin, manager, err := groupActor(ctx, tx, viewer, group)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !manager || target == owner || target == viewer || (action == "role" && !admin) {
		forbidden(w)
		return
	}
	var state, role, status string
	err = tx.QueryRow(ctx, `SELECT m.state,m.role,u.status FROM group_members m JOIN users u ON u.id=m.user_id
		WHERE m.group_id=$1 AND m.user_id=$2 FOR UPDATE OF m`, group, target).Scan(&state, &role, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		if action == "unban" || action == "decline" || action == "remove" {
			if tx.Commit(ctx) != nil {
				unavailable(w)
				return
			}
			w.WriteHeader(204)
			return
		}
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	switch action {
	case "approve":
		if status != "active" || state == "banned" {
			forbidden(w)
			return
		}
		if state == "pending" {
			var occurrence uuid.UUID
			err = tx.QueryRow(ctx, `UPDATE group_members SET state='active',joined_at=now(),occurrence_id=gen_random_uuid()
				WHERE group_id=$1 AND user_id=$2 RETURNING occurrence_id`, group, target).Scan(&occurrence)
			if err == nil {
				err = groupNotice(ctx, tx, group, viewer, target, "group_approve", occurrence)
			}
		}
	case "decline":
		_, err = tx.Exec(ctx, "DELETE FROM group_members WHERE group_id=$1 AND user_id=$2 AND state='pending'", group, target)
	case "role":
		if state != "active" || status != "active" {
			conflictAction(w)
			return
		}
		_, err = tx.Exec(ctx, "UPDATE group_members SET role=$3 WHERE group_id=$1 AND user_id=$2", group, target, input.Role)
	case "remove", "ban":
		if !admin && role != "member" {
			forbidden(w)
			return
		}
		if action == "remove" {
			_, err = tx.Exec(ctx, "DELETE FROM group_members WHERE group_id=$1 AND user_id=$2 AND state='active'", group, target)
		} else if state != "banned" {
			if state != "active" {
				conflictAction(w)
				return
			}
			_, err = tx.Exec(ctx, `UPDATE group_members SET state='banned',role='member',joined_at=NULL,occurrence_id=gen_random_uuid()
				WHERE group_id=$1 AND user_id=$2`, group, target)
		}
	case "unban":
		_, err = tx.Exec(ctx, "DELETE FROM group_members WHERE group_id=$1 AND user_id=$2 AND state='banned'", group, target)
	}
	if err != nil {
		unavailable(w)
		return
	}
	if action != "approve" && action != "role" {
		if tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		w.WriteHeader(204)
		return
	}
	var body json.RawMessage
	err = tx.QueryRow(ctx, `SELECT jsonb_build_object('user',`+chatSummaryUser("u")+`,'role',m.role,'state',m.state,
		'joinedAt',m.joined_at,'permissions',jsonb_build_object('canRemove',($3 OR m.role='member'),
			'canChangeRole',$3::boolean,'canApprove',false,'canBan',($3 OR m.role='member'),'canUnban',false))
		FROM group_members m JOIN users u ON u.id=m.user_id WHERE group_id=$1 AND user_id=$2`, group, target, admin).Scan(&body)
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, body)
}

func (a accounts) hideGroupContent(w http.ResponseWriter, r *http.Request, comment, restore bool) {
	prepare(w)
	group, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	param := "postId"
	if comment {
		param = "commentId"
	}
	target, ok := uuidPath(w, r, param)
	if !ok || !a.checkCSRF(w, r) {
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	_, _, manager, err := groupActor(ctx, tx, viewer, group)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !manager {
		forbidden(w)
		return
	}
	var tag interface{ RowsAffected() int64 }
	if comment {
		tag, err = tx.Exec(ctx, `UPDATE comments c SET group_hidden_at=CASE WHEN $3 THEN NULL ELSE coalesce(c.group_hidden_at,now()) END
			FROM posts p WHERE p.id=c.post_id AND p.group_id=$1 AND c.id=$2 AND p.deleted_at IS NULL
			AND p.moderation_hidden_at IS NULL AND c.deleted_at IS NULL AND c.moderation_hidden_at IS NULL`, group, target, restore)
	} else {
		tag, err = tx.Exec(ctx, `UPDATE posts p SET group_hidden_at=CASE WHEN $3 THEN NULL ELSE coalesce(p.group_hidden_at,now()) END
			WHERE p.group_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND p.moderation_hidden_at IS NULL`, group, target, restore)
	}
	if err != nil {
		unavailable(w)
		return
	}
	if tag.RowsAffected() != 1 {
		hiddenResource(w)
		return
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(204)
}

func (m *mediaService) groupMedia(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	group, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	asset, ok := uuidPath(w, r, "mediaId")
	if !ok {
		return
	}
	ctx := r.Context()
	tx, viewer, ok := m.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	var key, contentType string
	var size int64
	err := tx.QueryRow(ctx, `SELECT a.object_key,a.mime_type,a.bytes FROM `+groupFrom+
		` JOIN posts p ON p.group_id=g.id JOIN post_media pm ON pm.post_id=p.id JOIN media_assets a ON a.id=pm.media_id
		WHERE g.id=$2 AND a.id=$3 AND `+groupVisible+" AND "+groupManager+
		" AND p.deleted_at IS NULL AND p.moderation_hidden_at IS NULL AND a.deleted_at IS NULL AND a.detached_at IS NULL",
		viewer, group, asset).Scan(&key, &contentType, &size)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	m.stream(w, r, key, contentType, size)
}

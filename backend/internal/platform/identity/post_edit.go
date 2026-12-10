package identity

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type postPatch struct {
	Version  int     `json:"version"`
	Body     *string `json:"body"`
	Audience *string `json:"audience"`
}

func (a accounts) editPost(w http.ResponseWriter, r *http.Request, deleting bool) {
	prepare(w)
	post, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã bài viết không hợp lệ")
		return
	}
	if !a.checkCSRF(w, r) {
		return
	}
	var patch postPatch
	if !deleting {
		if !decodeBody(w, r, &patch) {
			return
		}
		if patch.Body != nil {
			*patch.Body = strings.TrimSpace(*patch.Body)
		}
		if patch.Version < 1 || (patch.Body == nil && patch.Audience == nil) ||
			(patch.Body != nil && utf8.RuneCountInString(*patch.Body) > 5000) ||
			(patch.Audience != nil && *patch.Audience != "public" && *patch.Audience != "friends" && *patch.Audience != "only_me") {
			writeError(w, 422, "VALIDATION_ERROR", "Thông tin chỉnh sửa không hợp lệ")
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
		// Own cleanup remains available even after the author loses read access.
		_, err := tx.Exec(ctx, `UPDATE posts SET deleted_at=now(),updated_at=now()
			WHERE id=$1 AND deleted_at IS NULL AND (
				(page_id IS NULL AND author_user_id=$2) OR (page_id IS NOT NULL AND EXISTS(
					SELECT 1 FROM pages page JOIN page_members m ON m.page_id=page.id
					WHERE page.id=posts.page_id AND m.user_id=$2 AND page.archived_at IS NULL AND page.moderation_hidden_at IS NULL)))`, post, viewer)
		if err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		w.WriteHeader(204)
		return
	}
	var author uuid.UUID
	var group, page, original *string
	var version int
	var hasAssets, allowed bool
	err = tx.QueryRow(ctx, `SELECT p.author_user_id,p.group_id::text,p.page_id::text,p.original_post_id::text,p.version,
			EXISTS(SELECT 1 FROM post_media WHERE post_id=p.id),
			CASE WHEN p.page_id IS NOT NULL THEN EXISTS(SELECT 1 FROM page_members m WHERE m.page_id=p.page_id AND m.user_id=v.id)
			WHEN p.group_id IS NOT NULL THEN p.author_user_id=v.id AND EXISTS(
				SELECT 1 FROM group_members m WHERE m.group_id=p.group_id AND m.user_id=v.id AND m.state='active')
			ELSE p.author_user_id=v.id END
		FROM posts p CROSS JOIN (SELECT $1::uuid id) v WHERE p.id=$2 AND `+postVisible("p", "v")+
		" FOR UPDATE OF p", viewer, post).Scan(&author, &group, &page, &original, &version, &hasAssets, &allowed)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bài viết")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !allowed {
		writeError(w, 403, "FORBIDDEN", "Không thể chỉnh sửa bài viết này")
		return
	}
	if version != patch.Version {
		w.WriteHeader(409)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]any{
			"code": "VERSION_CONFLICT", "message": "Bài viết đã thay đổi", "requestId": uuid.NewString(), "currentVersion": version,
		}})
		return
	}
	if ((group != nil || page != nil) && patch.Audience != nil) || (original != nil && patch.Audience != nil && *patch.Audience == "only_me") ||
		(original == nil && !hasAssets && patch.Body != nil && *patch.Body == "") {
		writeError(w, 422, "VALIDATION_ERROR", "Thông tin chỉnh sửa không hợp lệ")
		return
	}
	_, err = tx.Exec(ctx, `UPDATE posts SET body=coalesce($2,body),audience=coalesce($3,audience),
		version=version+1,updated_at=now() WHERE id=$1`, post, patch.Body, patch.Audience)
	if err != nil {
		unavailable(w)
		return
	}
	body, err := postDetail(ctx, tx, viewer, post)
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, body)
}

package identity

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const pageFrom = `pages p CROSS JOIN (SELECT $1::uuid id) v LEFT JOIN page_members mine ON mine.page_id=p.id AND mine.user_id=v.id`
const pageVisible = `p.archived_at IS NULL AND p.moderation_hidden_at IS NULL`
const pageAdmin = `coalesce(mine.role='admin',false)`

func (a accounts) registerPages(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/pages", a.pages)
	mux.HandleFunc("POST /api/v1/pages", a.createPage)
	mux.HandleFunc("GET /api/v1/pages/{id}", a.getPage)
	mux.HandleFunc("PATCH /api/v1/pages/{id}", func(w http.ResponseWriter, r *http.Request) { a.changePage(w, r, "edit") })
	mux.HandleFunc("DELETE /api/v1/pages/{id}", func(w http.ResponseWriter, r *http.Request) { a.changePage(w, r, "archive") })
	mux.HandleFunc("PUT /api/v1/pages/{id}/follow", func(w http.ResponseWriter, r *http.Request) { a.changePage(w, r, "follow") })
	mux.HandleFunc("DELETE /api/v1/pages/{id}/follow", func(w http.ResponseWriter, r *http.Request) { a.changePage(w, r, "unfollow") })
	mux.HandleFunc("GET /api/v1/pages/{id}/members", a.pageMembers)
	mux.HandleFunc("POST /api/v1/pages/{id}/members", func(w http.ResponseWriter, r *http.Request) { a.managePage(w, r, "add") })
	mux.HandleFunc("PATCH /api/v1/pages/{id}/members/{userId}", func(w http.ResponseWriter, r *http.Request) { a.managePage(w, r, "role") })
	mux.HandleFunc("DELETE /api/v1/pages/{id}/members/{userId}", func(w http.ResponseWriter, r *http.Request) { a.managePage(w, r, "remove") })
	mux.HandleFunc("GET /api/v1/pages/{id}/posts", func(w http.ResponseWriter, r *http.Request) { a.groupPosts(w, r, true) })
}

func pageJSON(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID) (json.RawMessage, error) {
	var body json.RawMessage
	err := tx.QueryRow(ctx, `SELECT jsonb_build_object('id',p.id,'slug',p.slug,'name',p.name,'description',p.description,'createdAt',p.created_at,
		'myRole',mine.role,'following',EXISTS(SELECT 1 FROM page_followers f WHERE f.page_id=p.id AND f.user_id=v.id),
		'followerCount',(SELECT count(*) FROM page_followers f JOIN users u ON u.id=f.user_id WHERE f.page_id=p.id AND `+profileVisible+`),
		'permissions',jsonb_build_object('canFollow',true,'canPublish',mine.role IS NOT NULL,
			'canManageMembers',`+pageAdmin+`,'canEdit',`+pageAdmin+`,'canArchive',p.owner_id=v.id,'canReport',true))
		FROM `+pageFrom+" WHERE p.id=$2 AND "+pageVisible, viewer, id).Scan(&body)
	return body, err
}

func respondPage(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, status int) {
	body, err := pageJSON(ctx, tx, viewer, id)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, status, body)
}

func (a accounts) getPage(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	respondPage(w, ctx, tx, viewer, id, 200)
}

func (a accounts) pages(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	limit, ok := listLimit(w, r, 20, 50, "mine")
	if !ok {
		return
	}
	mine := false
	if raw := r.URL.Query().Get("mine"); raw != "" {
		if raw != "true" && raw != "false" {
			writeError(w, 400, "INVALID_REQUEST", "Bộ lọc không hợp lệ")
			return
		}
		mine = raw == "true"
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	scope := []byte(viewer.String() + ":" + strconv.FormatBool(mine))
	page, before, after, ok := a.cursorRead(w, r, tx, "page-list-v1", scope, limit)
	if !ok {
		return
	}
	rows, err := tx.Query(ctx, "SELECT p.id,p.created_at FROM "+pageFrom+" WHERE "+pageVisible+
		" AND (NOT $6::boolean OR mine.role IS NOT NULL) AND p.created_at<=$2 AND ($3::timestamptz IS NULL OR (p.created_at,p.id)<($3,$4::uuid)) "+
		"ORDER BY p.created_at DESC,p.id DESC LIMIT $5", viewer, page.AsOf, before, after, limit+1, mine)
	if err != nil {
		unavailable(w)
		return
	}
	found, err := communityRows(rows)
	if err != nil {
		unavailable(w)
		return
	}
	found, next := a.communityCursor(found, page, limit, "page-list-v1", scope)
	items := make([]json.RawMessage, 0, len(found))
	for _, row := range found {
		var body json.RawMessage
		err := tx.QueryRow(ctx, "SELECT jsonb_build_object('id',p.id,'slug',p.slug,'name',p.name) FROM "+pageFrom+
			" WHERE p.id=$2 AND "+pageVisible, viewer, row.id).Scan(&body)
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

func (a accounts) createPage(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	key, ok := requestKey(w, r)
	if !ok {
		return
	}
	var input struct {
		Slug        string `json:"slug"`
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if !slugPattern.MatchString(input.Slug) || !validCommunity(input.Name, input.Description) {
		writeError(w, 422, "VALIDATION_ERROR", "Thông tin trang không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	const operation = "POST /api/v1/pages"
	body, _ := json.Marshal(input)
	hash := sha256.Sum256(append([]byte(operation+"\n"), body...))
	id, conflict, err := commentLedger(ctx, tx, viewer, operation, key, hash)
	if err != nil {
		unavailable(w)
		return
	}
	if conflict {
		writeError(w, 409, "IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được sử dụng")
		return
	}
	if id != uuid.Nil {
		respondPage(w, ctx, tx, viewer, id, 200)
		return
	}
	err = tx.QueryRow(ctx, "INSERT INTO pages(owner_id,slug,name,description) VALUES($1,$2,$3,$4) RETURNING id", viewer, input.Slug, input.Name, input.Description).Scan(&id)
	if err != nil {
		communityError(w, err)
		return
	}
	_, err = tx.Exec(ctx, "INSERT INTO page_members(page_id,user_id,role) VALUES($1,$2,'admin')", id, viewer)
	if err != nil || storeLedger(ctx, tx, viewer, operation, key, hash, id) != nil {
		unavailable(w)
		return
	}
	respondPage(w, ctx, tx, viewer, id, 201)
}

func (a accounts) changePage(w http.ResponseWriter, r *http.Request, action string) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok || !a.checkCSRF(w, r) {
		return
	}
	var patch communityPatch
	if action == "edit" && !readCommunityPatch(w, r, &patch) {
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	var owner, admin bool
	err := tx.QueryRow(ctx, "SELECT p.owner_id=v.id,"+pageAdmin+" FROM "+pageFrom+" WHERE p.id=$2 AND "+pageVisible+
		" FOR UPDATE OF p", viewer, id).Scan(&owner, &admin)
	if errors.Is(err, pgx.ErrNoRows) {
		if action == "unfollow" {
			if _, err = tx.Exec(ctx, "DELETE FROM page_followers WHERE page_id=$1 AND user_id=$2", id, viewer); err != nil || tx.Commit(ctx) != nil {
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
	if (action == "edit" && !admin) || (action == "archive" && !owner) {
		forbidden(w)
		return
	}
	switch action {
	case "edit":
		_, err = tx.Exec(ctx, "UPDATE pages SET name=coalesce($2,name),description=coalesce($3,description),updated_at=now() WHERE id=$1", id, patch.Name, patch.Description)
	case "archive":
		_, err = tx.Exec(ctx, "UPDATE pages SET archived_at=now(),updated_at=now() WHERE id=$1", id)
	case "follow":
		_, err = tx.Exec(ctx, "INSERT INTO page_followers(page_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING", id, viewer)
	case "unfollow":
		_, err = tx.Exec(ctx, "DELETE FROM page_followers WHERE page_id=$1 AND user_id=$2", id, viewer)
	}
	if err != nil {
		unavailable(w)
		return
	}
	if action == "edit" {
		respondPage(w, ctx, tx, viewer, id, 200)
		return
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(204)
}

const pageMemberJSON = `jsonb_build_object('user',` + `jsonb_build_object('id',u.id,'username',u.username,'displayName',u.display_name,'avatarMediaId',u.avatar_media_id),
	'role',m.role,'state',NULL,'joinedAt',m.created_at,'permissions',jsonb_build_object('canRemove',u.id<>p.owner_id,
	'canChangeRole',u.id<>p.owner_id,'canApprove',false,'canBan',false,'canUnban',false))`

func (a accounts) pageMembers(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	limit, ok := listLimit(w, r, 20, 50)
	if !ok {
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	var admin bool
	err := tx.QueryRow(ctx, "SELECT "+pageAdmin+" FROM "+pageFrom+" WHERE p.id=$2 AND "+pageVisible, viewer, id).Scan(&admin)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !admin {
		forbidden(w)
		return
	}
	scope := []byte(viewer.String() + ":" + id.String())
	page, before, after, ok := a.cursorRead(w, r, tx, "page-members-v1", scope, limit)
	if !ok {
		return
	}
	rows, err := tx.Query(ctx, "SELECT u.id,m.created_at,"+pageMemberJSON+" FROM "+pageFrom+
		" JOIN page_members m ON m.page_id=p.id JOIN users u ON u.id=m.user_id WHERE p.id=$2 AND "+profileVisible+
		" AND m.created_at<=$3 AND ($4::timestamptz IS NULL OR (m.created_at,u.id)<($4,$5::uuid)) "+
		"ORDER BY m.created_at DESC,u.id DESC LIMIT $6", viewer, id, page.AsOf, before, after, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	a.communityJSON(w, r, tx, rows, page, limit, "page-members-v1", scope)
}

func (a accounts) managePage(w http.ResponseWriter, r *http.Request, action string) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok || !a.checkCSRF(w, r) {
		return
	}
	var target, key uuid.UUID
	var role string
	if action == "add" {
		key, ok = requestKey(w, r)
		if !ok {
			return
		}
		var input struct {
			User uuid.UUID `json:"userId"`
			Role string    `json:"role"`
		}
		if !decodeBody(w, r, &input) {
			return
		}
		target, role = input.User, input.Role
	} else {
		target, ok = uuidPath(w, r, "userId")
		if !ok {
			return
		}
		if action == "role" {
			var input struct {
				Role string `json:"role"`
			}
			if !decodeBody(w, r, &input) {
				return
			}
			role = input.Role
		}
	}
	if target == uuid.Nil || (action != "remove" && role != "admin" && role != "editor") {
		writeError(w, 422, "VALIDATION_ERROR", "Thành viên hoặc vai trò không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	const operation = "POST /api/v1/pages/{id}/members"
	hash := sha256.Sum256([]byte("POST /api/v1/pages/" + id.String() + "/members\n" + target.String() + ":" + role))
	var replay uuid.UUID
	if action == "add" {
		var conflict bool
		var err error
		replay, conflict, err = commentLedger(ctx, tx, viewer, operation, key, hash)
		if err != nil {
			unavailable(w)
			return
		}
		if conflict {
			writeError(w, 409, "IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được sử dụng")
			return
		}
	}
	var owner uuid.UUID
	var admin bool
	err := tx.QueryRow(ctx, "SELECT p.owner_id,"+pageAdmin+" FROM "+pageFrom+" WHERE p.id=$2 AND "+pageVisible+" FOR UPDATE OF p", viewer, id).Scan(&owner, &admin)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !admin || target == owner {
		forbidden(w)
		return
	}
	if action == "remove" {
		if _, err = tx.Exec(ctx, "DELETE FROM page_members WHERE page_id=$1 AND user_id=$2", id, target); err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		w.WriteHeader(204)
		return
	}
	var eligible bool
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM users u CROSS JOIN (SELECT $1::uuid id) v WHERE u.id=$2 AND "+profileVisible+")", viewer, target).Scan(&eligible)
	if err != nil {
		unavailable(w)
		return
	}
	if !eligible {
		hiddenResource(w)
		return
	}
	if action == "add" && replay == uuid.Nil {
		tag, err := tx.Exec(ctx, "INSERT INTO page_members(page_id,user_id,role) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", id, target, role)
		if err != nil {
			unavailable(w)
			return
		}
		if tag.RowsAffected() == 0 {
			conflictAction(w)
			return
		}
		if storeLedger(ctx, tx, viewer, operation, key, hash, target) != nil {
			unavailable(w)
			return
		}
	} else if action == "role" {
		if _, err = tx.Exec(ctx, "UPDATE page_members SET role=$3 WHERE page_id=$1 AND user_id=$2", id, target, role); err != nil {
			unavailable(w)
			return
		}
	}
	var body json.RawMessage
	err = tx.QueryRow(ctx, "SELECT "+pageMemberJSON+" FROM page_members m JOIN pages p ON p.id=m.page_id JOIN users u ON u.id=m.user_id WHERE p.id=$1 AND u.id=$2", id, target).Scan(&body)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, body)
}

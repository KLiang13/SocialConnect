package identity

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const groupFrom = `social_groups g CROSS JOIN (SELECT $1::uuid id) v
	LEFT JOIN group_members mine ON mine.group_id=g.id AND mine.user_id=v.id`
const groupVisible = `g.archived_at IS NULL AND g.moderation_hidden_at IS NULL AND mine.state IS DISTINCT FROM 'banned'`
const groupActive = `coalesce(mine.state='active',false)`
const groupAdmin = `coalesce(mine.state='active' AND mine.role='admin',false)`
const groupManager = `coalesce(mine.state='active' AND mine.role IN ('admin','moderator'),false)`
const groupCanReadPosts = `(g.visibility='public' OR ` + groupActive + `)`
const groupSummary = `jsonb_build_object('id',g.id,'slug',g.slug,'name',g.name,'visibility',g.visibility,
		'myRole',CASE WHEN mine.state='active' THEN mine.role END,'membershipState',mine.state)`

var slugPattern = regexp.MustCompile(`^[a-z0-9_-]{3,50}$`)

func groupDetail(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID) (json.RawMessage, error) {
	var body json.RawMessage
	err := tx.QueryRow(ctx, `SELECT `+groupSummary+` || jsonb_build_object(
		'description',g.description,'createdAt',g.created_at,'permissions',jsonb_build_object(
			'canJoin',mine.state IS NULL,'canLeave',mine.state IS NOT NULL AND v.id<>g.owner_id,'canPost',`+groupActive+`,
			'canManageMembers',`+groupManager+`,'canManageRoles',`+groupAdmin+`,'canModerate',`+groupManager+`,
			'canEdit',`+groupAdmin+`,'canArchive',v.id=g.owner_id,'canReport',true))
		|| CASE WHEN `+groupActive+` THEN jsonb_build_object('memberCount',(SELECT count(*) FROM group_members gm JOIN users u ON u.id=gm.user_id
			WHERE gm.group_id=g.id AND gm.state='active' AND `+profileVisible+`)) ELSE '{}'::jsonb END
		FROM `+groupFrom+" WHERE g.id=$2 AND "+groupVisible, viewer, id).Scan(&body)
	return body, err
}

func (a accounts) registerGroups(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/groups", a.groups)
	mux.HandleFunc("POST /api/v1/groups", a.createGroup)
	mux.HandleFunc("GET /api/v1/groups/{id}", a.getGroup)
	mux.HandleFunc("PATCH /api/v1/groups/{id}", func(w http.ResponseWriter, r *http.Request) { a.editGroup(w, r, false) })
	mux.HandleFunc("DELETE /api/v1/groups/{id}", func(w http.ResponseWriter, r *http.Request) { a.editGroup(w, r, true) })
	mux.HandleFunc("PUT /api/v1/groups/{id}/membership", func(w http.ResponseWriter, r *http.Request) { a.groupMembership(w, r, false) })
	mux.HandleFunc("DELETE /api/v1/groups/{id}/membership", func(w http.ResponseWriter, r *http.Request) { a.groupMembership(w, r, true) })
	mux.HandleFunc("GET /api/v1/groups/{id}/members", a.groupMembers)
	mux.HandleFunc("GET /api/v1/groups/{id}/posts", func(w http.ResponseWriter, r *http.Request) { a.groupPosts(w, r, false) })
}

func uuidPath(w http.ResponseWriter, r *http.Request, key string) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue(key))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã không hợp lệ")
		return uuid.Nil, false
	}
	return id, true
}

func hiddenResource(w http.ResponseWriter) {
	writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy nội dung")
}
func forbidden(w http.ResponseWriter) {
	writeError(w, 403, "FORBIDDEN", "Không có quyền thực hiện thao tác này")
}
func conflictAction(w http.ResponseWriter) {
	writeError(w, 409, "CONFLICT", "Trạng thái hiện tại không cho phép thao tác")
}

func (a accounts) getGroup(w http.ResponseWriter, r *http.Request) {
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
	respondGroup(w, ctx, tx, viewer, id, 200)
}

func (a accounts) beginRead(w http.ResponseWriter, r *http.Request) (pgx.Tx, uuid.UUID, bool) {
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		unavailable(w)
		return nil, uuid.Nil, false
	}
	viewer, ok := loadViewer(w, r, tx, a.sessionDigest(r))
	if !ok {
		_ = tx.Rollback(ctx)
		return nil, uuid.Nil, false
	}
	return tx, viewer, true
}

func (a accounts) beginWrite(w http.ResponseWriter, r *http.Request, exclusive bool) (pgx.Tx, uuid.UUID, bool) {
	ctx := r.Context()
	digest := a.sessionDigest(r)
	viewer, ok := loadViewer(w, r, a.db, digest)
	if !ok || !a.rateWithLimit(w, r, "write", time.Minute, 60, viewer.String()) {
		return nil, uuid.Nil, false
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		unavailable(w)
		return nil, uuid.Nil, false
	}
	if guard(ctx, tx, exclusive) != nil {
		_ = tx.Rollback(ctx)
		unavailable(w)
		return nil, uuid.Nil, false
	}
	viewer, ok = loadViewer(w, r, tx, digest)
	if !ok {
		_ = tx.Rollback(ctx)
		return nil, uuid.Nil, false
	}
	return tx, viewer, true
}

func respondGroup(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, status int) {
	body, err := groupDetail(ctx, tx, viewer, id)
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

func (a accounts) createGroup(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	key, ok := requestKey(w, r)
	if !ok {
		return
	}
	var input struct {
		Slug        string `json:"slug"`
		Name        string `json:"name"`
		Description string `json:"description"`
		Visibility  string `json:"visibility"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if !slugPattern.MatchString(input.Slug) || !validCommunity(input.Name, input.Description) ||
		(input.Visibility != "public" && input.Visibility != "private") {
		writeError(w, 422, "VALIDATION_ERROR", "Thông tin nhóm không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	const operation = "POST /api/v1/groups"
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
		respondGroup(w, ctx, tx, viewer, id, 200)
		return
	}
	err = tx.QueryRow(ctx, `INSERT INTO social_groups(owner_id,slug,name,description,visibility)
		VALUES($1,$2,$3,$4,$5) RETURNING id`, viewer, input.Slug, input.Name, input.Description, input.Visibility).Scan(&id)
	if err != nil {
		communityError(w, err)
		return
	}
	_, err = tx.Exec(ctx, "INSERT INTO group_members(group_id,user_id,role,state,joined_at) VALUES($1,$2,'admin','active',now())", id, viewer)
	if err != nil || storeLedger(ctx, tx, viewer, operation, key, hash, id) != nil {
		unavailable(w)
		return
	}
	respondGroup(w, ctx, tx, viewer, id, 201)
}

func communityError(w http.ResponseWriter, err error) {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		writeError(w, 409, "CONFLICT", "Tên đường dẫn đã tồn tại")
		return
	}
	unavailable(w)
}

func validCommunity(name, description string) bool {
	n := utf8.RuneCountInString(name)
	return n >= 3 && n <= 100 && utf8.RuneCountInString(description) <= 2000
}

type communityPatch struct {
	Name        *string `json:"name"`
	Description *string `json:"description"`
}

func readCommunityPatch(w http.ResponseWriter, r *http.Request, patch *communityPatch) bool {
	if !decodeBody(w, r, patch) {
		return false
	}
	if patch.Name != nil {
		*patch.Name = strings.TrimSpace(*patch.Name)
	}
	if (patch.Name == nil && patch.Description == nil) || (patch.Name != nil && !validCommunity(*patch.Name, "")) ||
		(patch.Description != nil && utf8.RuneCountInString(*patch.Description) > 2000) {
		writeError(w, 422, "VALIDATION_ERROR", "Thông tin chỉnh sửa không hợp lệ")
		return false
	}
	return true
}

func (a accounts) editGroup(w http.ResponseWriter, r *http.Request, deleting bool) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok || !a.checkCSRF(w, r) {
		return
	}
	var patch communityPatch
	if !deleting && !readCommunityPatch(w, r, &patch) {
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	var owner, admin bool
	err := tx.QueryRow(ctx, "SELECT g.owner_id=v.id,"+groupAdmin+" FROM "+groupFrom+" WHERE g.id=$2 AND "+groupVisible+" FOR UPDATE OF g", viewer, id).Scan(&owner, &admin)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if (deleting && !owner) || (!deleting && !admin) {
		forbidden(w)
		return
	}
	if deleting {
		_, err = tx.Exec(ctx, "UPDATE social_groups SET archived_at=now(),updated_at=now() WHERE id=$1", id)
		if err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		w.WriteHeader(204)
		return
	}
	_, err = tx.Exec(ctx, "UPDATE social_groups SET name=coalesce($2,name),description=coalesce($3,description),updated_at=now() WHERE id=$1", id, patch.Name, patch.Description)
	if err != nil {
		unavailable(w)
		return
	}
	respondGroup(w, ctx, tx, viewer, id, 200)
}

func (a accounts) groupMembership(w http.ResponseWriter, r *http.Request, leaving bool) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok || !a.checkCSRF(w, r) {
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, true)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	var owner bool
	var visibility string
	var current *string
	err := tx.QueryRow(ctx, "SELECT g.owner_id=v.id,g.visibility,mine.state FROM "+groupFrom+
		" WHERE g.id=$2 AND "+groupVisible+" FOR UPDATE OF g", viewer, id).Scan(&owner, &visibility, &current)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if leaving {
		if owner {
			forbidden(w)
			return
		}
		_, err = tx.Exec(ctx, "DELETE FROM group_members WHERE group_id=$1 AND user_id=$2 AND state IN ('active','pending')", id, viewer)
		if err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		w.WriteHeader(204)
		return
	}
	if current == nil {
		state := "active"
		if visibility == "private" {
			state = "pending"
		}
		var occurrence uuid.UUID
		err = tx.QueryRow(ctx, `INSERT INTO group_members(group_id,user_id,state,joined_at)
			VALUES($1,$2,$3,CASE WHEN $3='active' THEN now() END) RETURNING occurrence_id`, id, viewer, state).Scan(&occurrence)
		if err != nil {
			unavailable(w)
			return
		}
		if state == "pending" && groupNotice(ctx, tx, id, viewer, uuid.Nil, "group_request", occurrence) != nil {
			unavailable(w)
			return
		}
	}
	respondGroup(w, ctx, tx, viewer, id, 200)
}

func groupNotice(ctx context.Context, tx pgx.Tx, group, actor, recipient uuid.UUID, kind string, occurrence uuid.UUID) error {
	_, err := tx.Exec(ctx, `WITH targets AS (
		SELECT m.user_id id FROM group_members m JOIN users u ON u.id=m.user_id AND u.status='active'
		WHERE $3='group_request' AND m.group_id=$1 AND m.state='active' AND m.role IN ('admin','moderator')
		UNION ALL SELECT $4::uuid WHERE $3='group_approve'
	), notice AS (
		INSERT INTO notifications(recipient_id,actor_id,kind,group_id,event_key,source_occurrence_id)
		SELECT targets.id,$2,$3,$1,$3||':'||$5::uuid::text||':'||targets.id::text,$5 FROM targets WHERE targets.id<>$2
		AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=targets.id AND b.blocked_id=$2)
			OR (b.blocker_id=$2 AND b.blocked_id=targets.id))
		ON CONFLICT(event_key) DO NOTHING RETURNING id,recipient_id
	) INSERT INTO outbox_events(recipient_id,kind,payload)
		SELECT recipient_id,'notification.changed',jsonb_build_object('notificationId',id::text) FROM notice`, group, actor, kind, recipient, occurrence)
	return err
}

type communityPage struct {
	id uuid.UUID
	at time.Time
}

func (a accounts) cursorRead(w http.ResponseWriter, r *http.Request, tx pgx.Tx, domain string, scope []byte, limit int) (sessionPage, any, any, bool) {
	var now time.Time
	if tx.QueryRow(r.Context(), "SELECT now()").Scan(&now) != nil {
		unavailable(w)
		return sessionPage{}, nil, nil, false
	}
	page := sessionPage{AsOf: now, Limit: limit}
	if raw := r.URL.Query().Get("cursor"); raw != "" {
		valid := a.parseDiscoveryCursor(domain, scope, raw, &page)
		id, err := uuid.Parse(page.ID)
		if !valid || err != nil || page.Limit != limit || page.AsOf.After(now) || page.Before.After(page.AsOf) || now.Sub(page.AsOf) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return page, nil, nil, false
		}
		return page, page.Before, id, true
	}
	return page, nil, nil, true
}

func (a accounts) groups(w http.ResponseWriter, r *http.Request) {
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
	page, before, after, ok := a.cursorRead(w, r, tx, "group-list-v1", scope, limit)
	if !ok {
		return
	}
	rows, err := tx.Query(ctx, "SELECT g.id,g.created_at FROM "+groupFrom+" WHERE "+groupVisible+
		" AND (NOT $6::boolean OR "+groupActive+") AND g.created_at<=$2 AND ($3::timestamptz IS NULL OR (g.created_at,g.id)<($3,$4::uuid)) "+
		"ORDER BY g.created_at DESC,g.id DESC LIMIT $5", viewer, page.AsOf, before, after, limit+1, mine)
	if err != nil {
		unavailable(w)
		return
	}
	found, err := communityRows(rows)
	if err != nil {
		unavailable(w)
		return
	}
	found, next := a.communityCursor(found, page, limit, "group-list-v1", scope)
	items := make([]json.RawMessage, 0, len(found))
	for _, item := range found {
		var body json.RawMessage
		err := tx.QueryRow(ctx, "SELECT "+groupSummary+" FROM "+groupFrom+" WHERE g.id=$2 AND "+groupVisible, viewer, item.id).Scan(&body)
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

func communityRows(rows pgx.Rows) ([]communityPage, error) {
	defer rows.Close()
	found := make([]communityPage, 0)
	for rows.Next() {
		var row communityPage
		if err := rows.Scan(&row.id, &row.at); err != nil {
			return nil, err
		}
		found = append(found, row)
	}
	return found, rows.Err()
}
func (a accounts) communityCursor(found []communityPage, page sessionPage, limit int, domain string, scope []byte) ([]communityPage, *string) {
	if len(found) <= limit {
		return found, nil
	}
	found = found[:limit]
	last := found[limit-1]
	page.ID, page.Before = last.id.String(), last.at
	token := a.signDiscovery(domain, scope, page)
	return found, &token
}

func (a accounts) groupMembers(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	limit, ok := listLimit(w, r, 20, 50, "state")
	if !ok {
		return
	}
	state := r.URL.Query().Get("state")
	if state == "" {
		state = "active"
	}
	if state != "active" && state != "pending" && state != "banned" {
		writeError(w, 400, "INVALID_REQUEST", "Trạng thái không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	var member, manager bool
	err := tx.QueryRow(ctx, "SELECT "+groupActive+","+groupManager+" FROM "+groupFrom+" WHERE g.id=$2 AND "+groupVisible, viewer, id).Scan(&member, &manager)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !member || (state != "active" && !manager) {
		forbidden(w)
		return
	}
	scope := []byte(viewer.String() + ":" + id.String() + ":" + state)
	page, before, after, ok := a.cursorRead(w, r, tx, "group-members-v1", scope, limit)
	if !ok {
		return
	}
	rows, err := tx.Query(ctx, `SELECT u.id,m.created_at,jsonb_build_object('user',`+chatSummaryUser("u")+`,'role',m.role,'state',m.state,
		'joinedAt',m.joined_at,'permissions',jsonb_build_object(
			'canRemove',u.id<>g.owner_id AND m.state='active' AND (`+groupAdmin+` OR (`+groupManager+` AND m.role='member')),
			'canChangeRole',u.id<>g.owner_id AND m.state='active' AND `+groupAdmin+`,
			'canApprove',m.state='pending' AND `+groupManager+`,
			'canBan',u.id<>g.owner_id AND m.state='active' AND (`+groupAdmin+` OR (`+groupManager+` AND m.role='member')),
			'canUnban',m.state='banned' AND `+groupManager+`))
		FROM `+groupFrom+` JOIN group_members m ON m.group_id=g.id JOIN users u ON u.id=m.user_id
		WHERE g.id=$2 AND m.state=$3 AND `+profileVisible+
		" AND m.created_at<=$4 AND ($5::timestamptz IS NULL OR (m.created_at,u.id)<($5,$6::uuid)) ORDER BY m.created_at DESC,u.id DESC LIMIT $7",
		viewer, id, state, page.AsOf, before, after, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	a.communityJSON(w, r, tx, rows, page, limit, "group-members-v1", scope)
}

func (a accounts) communityJSON(w http.ResponseWriter, r *http.Request, tx pgx.Tx, rows pgx.Rows, page sessionPage, limit int, domain string, scope []byte) {
	items := make([]json.RawMessage, 0, limit+1)
	var marker communityPage
	for rows.Next() {
		var row communityPage
		var body json.RawMessage
		if rows.Scan(&row.id, &row.at, &body) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		items = append(items, body)
		if len(items) == limit {
			marker = row
		}
	}
	if rows.Err() != nil || tx.Commit(r.Context()) != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(items) > limit {
		items = items[:limit]
		page.ID, page.Before = marker.id.String(), marker.at
		value := a.signDiscovery(domain, scope, page)
		next = &value
	}
	pageResponse(w, items, next)
}

func (a accounts) groupPosts(w http.ResponseWriter, r *http.Request, pageMode bool) {
	prepare(w)
	id, ok := uuidPath(w, r, "id")
	if !ok {
		return
	}
	limit, ok := listLimit(w, r, 20, 50, "moderation")
	if !ok {
		return
	}
	moderation := r.URL.Query().Get("moderation") == "true"
	if raw := r.URL.Query().Get("moderation"); raw != "" && raw != "false" && (raw != "true" || pageMode) {
		writeError(w, 400, "INVALID_REQUEST", "Chế độ hiển thị không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	var allowed bool
	var err error
	if pageMode {
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM pages WHERE id=$1 AND archived_at IS NULL AND moderation_hidden_at IS NULL)", id).Scan(&allowed)
	} else {
		access := groupCanReadPosts
		if moderation {
			access = groupManager
		}
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+groupFrom+" WHERE g.id=$2 AND "+groupVisible+" AND "+access+")", viewer, id).Scan(&allowed)
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !allowed {
		hiddenResource(w)
		return
	}
	scope := []byte(viewer.String() + ":" + id.String() + ":" + strconv.FormatBool(pageMode) + ":" + strconv.FormatBool(moderation))
	page, before, after, ok := a.cursorRead(w, r, tx, "community-posts-v1", scope, limit)
	if !ok {
		return
	}
	column := "p.group_id"
	if pageMode {
		column = "p.page_id"
	}
	visible := postVisible("p", "v")
	if moderation {
		visible = moderationPostVisible("p", "v")
	}
	rows, err := tx.Query(ctx, `SELECT p.id,p.created_at FROM posts p CROSS JOIN (SELECT $1::uuid id) v
		WHERE `+column+"=$2 AND "+visible+` AND p.created_at<=$3
		AND ($4::timestamptz IS NULL OR (p.created_at,p.id)<($4,$5::uuid)) ORDER BY p.created_at DESC,p.id DESC LIMIT $6`, viewer, id, page.AsOf, before, after, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	found, err := communityRows(rows)
	if err != nil {
		unavailable(w)
		return
	}
	found, next := a.communityCursor(found, page, limit, "community-posts-v1", scope)
	items := make([]json.RawMessage, 0, len(found))
	for _, row := range found {
		body, err := postDetailMode(ctx, tx, viewer, row.id, moderation)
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

package identity

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const reportKind = `CASE WHEN r.target_user_id IS NOT NULL THEN 'user' WHEN r.target_post_id IS NOT NULL THEN 'post'
	WHEN r.target_comment_id IS NOT NULL THEN 'comment' WHEN r.target_story_id IS NOT NULL THEN 'story'
	WHEN r.target_group_id IS NOT NULL THEN 'group' WHEN r.target_page_id IS NOT NULL THEN 'page' ELSE 'message' END`
const reportTarget = `coalesce(r.target_user_id,r.target_post_id,r.target_comment_id,r.target_story_id,r.target_group_id,r.target_page_id,r.target_message_id)`
const reportJSON = `jsonb_build_object('id',r.id,'targetKind',` + reportKind + `,'targetId',` + reportTarget + `,
	'reason',r.reason,'details',r.details,'status',r.status,'createdAt',r.created_at,'closedAt',r.closed_at)`

var targetTables = map[string]string{"user": "users", "post": "posts", "comment": "comments", "story": "stories", "group": "social_groups", "page": "pages", "message": "messages"}

func captureTarget(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, kind string) (json.RawMessage, []uuid.UUID, error) {
	var stmt string
	assets := "'[]'::jsonb"
	view := " CROSS JOIN (SELECT $1::uuid id) v "
	header := "jsonb_build_object('kind',$3::text,'id',"
	switch kind {
	case "user":
		stmt = header + `u.id,'displayName',u.display_name,'username',u.username,'bio',u.bio,'createdAt',u.created_at)
			,'[]'::jsonb FROM users u` + view + "WHERE u.id=$2 AND " + profileVisible
	case "post":
		assets = `coalesce((SELECT jsonb_agg(pm.media_id) FROM post_media pm JOIN media_assets a ON a.id=pm.media_id
			WHERE pm.post_id=p.id AND a.deleted_at IS NULL AND a.detached_at IS NULL),'[]'::jsonb)`
		stmt = header + `p.id,'body',p.body,'version',p.version,'createdAt',p.created_at),` + assets +
			" FROM posts p" + view + "WHERE p.id=$2 AND " + postVisible("p", "v")
	case "comment":
		stmt = header + `c.id,'body',c.body,'version',c.version,'createdAt',c.created_at),'[]'::jsonb
			FROM comments c JOIN posts p ON p.id=c.post_id` + view + "WHERE c.id=$2 AND c.deleted_at IS NULL AND " +
			postVisible("p", "v") + " AND " + commentVisible("c")
	case "story":
		stmt = header + `s.id,'body',s.body,'createdAt',s.created_at),CASE WHEN s.media_id IS NULL THEN '[]'::jsonb ELSE
			jsonb_build_array(s.media_id) END FROM ` + storyFrom + " WHERE s.id=$2 AND " + storyVisible
	case "group":
		stmt = header + `g.id,'name',g.name,'description',g.description,'createdAt',g.created_at),'[]'::jsonb FROM ` +
			groupFrom + " WHERE g.id=$2 AND " + groupVisible
	case "page":
		stmt = header + `p.id,'name',p.name,'description',p.description,'createdAt',p.created_at),'[]'::jsonb FROM ` +
			pageFrom + " WHERE p.id=$2 AND " + pageVisible
	case "message":
		stmt = header + `m.id,'body',m.body,'createdAt',m.created_at),CASE WHEN m.media_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(m.media_id) END
			FROM ` + chatViewer + " JOIN messages m ON m.conversation_id=c.id WHERE m.id=$2 AND " + chatVisible + " AND " + chatMessageVisible("m")
	default:
		return nil, nil, pgx.ErrNoRows
	}
	var snapshot json.RawMessage
	var media []uuid.UUID
	err := tx.QueryRow(ctx, "SELECT "+stmt, viewer, id, kind).Scan(&snapshot, &media)
	return snapshot, media, err
}

func (a accounts) registerReports(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/reports", a.createReport)
	mux.HandleFunc("GET /api/v1/reports/mine", func(w http.ResponseWriter, r *http.Request) { a.reportList(w, r, false) })
	mux.HandleFunc("GET /api/v1/admin/reports", func(w http.ResponseWriter, r *http.Request) { a.reportList(w, r, true) })
	mux.HandleFunc("GET /api/v1/admin/reports/{id}", a.getAdminReport)
	mux.HandleFunc("POST /api/v1/admin/reports/{id}/resolve", func(w http.ResponseWriter, r *http.Request) { a.moderate(w, r, false) })
	mux.HandleFunc("POST /api/v1/admin/reports/{id}/restore", func(w http.ResponseWriter, r *http.Request) { a.moderate(w, r, true) })
}

func (a accounts) createReport(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	key, ok := requestKey(w, r)
	if !ok {
		return
	}
	var input struct {
		Kind    string    `json:"targetKind"`
		ID      uuid.UUID `json:"targetId"`
		Reason  string    `json:"reason"`
		Details string    `json:"details"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	if targetTables[input.Kind] == "" || input.ID == uuid.Nil || utf8.RuneCountInString(input.Details) > 1000 ||
		(input.Reason != "spam" && input.Reason != "harassment" && input.Reason != "hate" && input.Reason != "violence" && input.Reason != "other") {
		writeError(w, 422, "VALIDATION_ERROR", "Báo cáo không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginWrite(w, r, false)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	const operation = "POST /api/v1/reports"
	encoded, _ := json.Marshal(input)
	hash := sha256.Sum256(append([]byte(operation+"\n"), encoded...))
	id, conflict, err := commentLedger(ctx, tx, viewer, operation, key, hash)
	if err != nil {
		unavailable(w)
		return
	}
	if conflict {
		writeError(w, 409, "IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được sử dụng")
		return
	}
	snapshot, assets, err := captureTarget(ctx, tx, viewer, input.ID, input.Kind)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	status := 200
	if id == uuid.Nil {
		status = 201
		if _, err = tx.Exec(ctx, "SELECT id FROM media_assets WHERE id=ANY($1) AND deleted_at IS NULL ORDER BY id FOR UPDATE", assets); err != nil {
			unavailable(w)
			return
		}
		// The column suffix comes from a closed allowlist above.
		err = tx.QueryRow(ctx, "INSERT INTO reports(reporter_id,target_"+input.Kind+"_id,reason,details,target_snapshot) VALUES($1,$2,$3,$4,$5) RETURNING id",
			viewer, input.ID, input.Reason, input.Details, snapshot).Scan(&id)
		if err != nil {
			communityError(w, err)
			return
		}
		_, err = tx.Exec(ctx, `INSERT INTO report_media(report_id,media_id) SELECT $1,id FROM media_assets
			WHERE id=ANY($2) AND deleted_at IS NULL`, id, assets)
		if err != nil || storeLedger(ctx, tx, viewer, operation, key, hash, id) != nil {
			unavailable(w)
			return
		}
	}
	var result json.RawMessage
	err = tx.QueryRow(ctx, "SELECT "+reportJSON+" FROM reports r WHERE r.id=$1 AND r.reporter_id=$2", id, viewer).Scan(&result)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, status, result)
}

func requireAdmin(w http.ResponseWriter, r *http.Request, tx pgx.Tx, viewer uuid.UUID) bool {
	var admin bool
	err := tx.QueryRow(r.Context(), "SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND role='admin' AND status='active')", viewer).Scan(&admin)
	if err != nil {
		unavailable(w)
		return false
	}
	if !admin {
		forbidden(w)
		return false
	}
	return true
}

func (a accounts) reportList(w http.ResponseWriter, r *http.Request, admin bool) {
	prepare(w)
	extra := []string{}
	if admin {
		extra = append(extra, "status")
	}
	limit, ok := listLimit(w, r, 20, 50, extra...)
	if !ok {
		return
	}
	status := r.URL.Query().Get("status")
	if admin && status == "" {
		status = "open"
	}
	if admin && status != "open" && status != "resolved" && status != "dismissed" {
		writeError(w, 400, "INVALID_REQUEST", "Trạng thái không hợp lệ")
		return
	}
	ctx := r.Context()
	tx, viewer, ok := a.beginRead(w, r)
	if !ok {
		return
	}
	defer tx.Rollback(ctx)
	if admin && !requireAdmin(w, r, tx, viewer) {
		return
	}
	scope := []byte(viewer.String() + ":" + status)
	page, before, after, ok := a.cursorRead(w, r, tx, "reports-v1", scope, limit)
	if !ok {
		return
	}
	where := "r.reporter_id=$1"
	var arg any = viewer
	if admin {
		where = "r.status=$1"
		arg = status
	}
	rows, err := tx.Query(ctx, "SELECT r.id,r.created_at,"+reportJSON+" FROM reports r WHERE "+where+
		" AND r.created_at<=$2 AND ($3::timestamptz IS NULL OR (r.created_at,r.id)<($3,$4::uuid)) ORDER BY r.created_at DESC,r.id DESC LIMIT $5",
		arg, page.AsOf, before, after, limit+1)
	if err != nil {
		unavailable(w)
		return
	}
	a.communityJSON(w, r, tx, rows, page, limit, "reports-v1", scope)
}

const activeEvidence = `(r.status='open' OR r.closed_at>now()-interval '90 days')`

func (m *mediaService) reportEvidence(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	report, ok := uuidPath(w, r, "id")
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
	if !requireAdmin(w, r, tx, viewer) {
		return
	}
	var key, mime string
	var size int64
	err := tx.QueryRow(ctx, `SELECT a.object_key,a.mime_type,a.bytes FROM reports r JOIN report_media hold ON hold.report_id=r.id
		JOIN media_assets a ON a.id=hold.media_id WHERE r.id=$1 AND a.id=$2 AND a.deleted_at IS NULL AND `+activeEvidence, report, asset).Scan(&key, &mime, &size)
	if errors.Is(err, pgx.ErrNoRows) {
		hiddenResource(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	m.stream(w, r, key, mime, size)
}

package identity

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const storyVisible = `s.deleted_at IS NULL AND s.moderation_hidden_at IS NULL AND s.expires_at>now() AND (` +
	profileVisible + `) AND (s.author_id=v.id OR s.audience='public' OR (s.audience='friends' AND EXISTS(
		SELECT 1 FROM friendships f WHERE f.status='accepted'
			AND f.user_low=least(s.author_id,v.id) AND f.user_high=greatest(s.author_id,v.id))))`

const storyCandidate = `(s.author_id=v.id OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=v.id AND f.followed_id=s.author_id)
	OR EXISTS(SELECT 1 FROM friendships f WHERE f.status='accepted'
		AND f.user_low=least(s.author_id,v.id) AND f.user_high=greatest(s.author_id,v.id)))`

const storyFrom = `stories s JOIN users u ON u.id=s.author_id CROSS JOIN (SELECT $1::uuid id) v`

func storyDetail(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID) (json.RawMessage, error) {
	var data json.RawMessage
	err := tx.QueryRow(ctx, `SELECT jsonb_build_object('id',s.id,'author',`+chatSummaryUser("u")+`,
		'body',s.body,'audience',s.audience,'createdAt',s.created_at,'expiresAt',s.expires_at,
		'viewed',(s.author_id=v.id OR EXISTS(SELECT 1 FROM story_views seen WHERE seen.story_id=s.id AND seen.viewer_id=v.id)),
		'media',(SELECT jsonb_build_object('id',a.id,'purpose',a.purpose,'mimeType',a.mime_type,
			'bytes',a.bytes,'width',a.width,'height',a.height,'url','/api/v1/media/'||a.id::text)
			FROM media_assets a WHERE a.id=s.media_id AND a.deleted_at IS NULL AND a.detached_at IS NULL))
		|| CASE WHEN s.author_id=v.id THEN jsonb_build_object('viewCount',(
			SELECT count(*) FROM story_views seen JOIN users u ON u.id=seen.viewer_id
			WHERE seen.story_id=s.id AND `+profileVisible+`)) ELSE '{}'::jsonb END
		FROM `+storyFrom+" WHERE s.id=$2 AND "+storyVisible, viewer, id).Scan(&data)
	return data, err
}

func (a accounts) registerStories(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/stories/tray", func(w http.ResponseWriter, r *http.Request) { a.storyList(w, r, false) })
	mux.HandleFunc("GET /api/v1/stories/{id}/viewers", func(w http.ResponseWriter, r *http.Request) { a.storyList(w, r, true) })
	mux.HandleFunc("POST /api/v1/stories", a.createStory)
	mux.HandleFunc("GET /api/v1/stories/{id}", a.getStory)
	mux.HandleFunc("PUT /api/v1/stories/{id}/view", func(w http.ResponseWriter, r *http.Request) { a.changeStory(w, r, false) })
	mux.HandleFunc("DELETE /api/v1/stories/{id}", func(w http.ResponseWriter, r *http.Request) { a.changeStory(w, r, true) })
}

func storyID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã tin không hợp lệ")
		return uuid.Nil, false
	}
	return id, true
}
func storyMissing(w http.ResponseWriter) {
	writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy tin")
}

func (a accounts) respondStory(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, status int) {
	body, err := storyDetail(ctx, tx, viewer, id)
	if errors.Is(err, pgx.ErrNoRows) {
		storyMissing(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, status, body)
}

func (a accounts) getStory(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := storyID(w, r)
	if !ok {
		return
	}
	if r.URL.RawQuery != "" {
		writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
		return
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
	a.respondStory(w, ctx, tx, viewer, id, 200)
}

func (a accounts) createStory(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	key, ok := requestKey(w, r)
	if !ok {
		return
	}
	var input struct {
		Body     string     `json:"body"`
		Media    *uuid.UUID `json:"mediaId"`
		Audience string     `json:"audience"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Body = strings.TrimSpace(input.Body)
	if utf8.RuneCountInString(input.Body) > 500 || (input.Body == "" && input.Media == nil) ||
		(input.Audience != "public" && input.Audience != "friends" && input.Audience != "only_me") {
		writeError(w, 422, "VALIDATION_ERROR", "Nội dung hoặc đối tượng xem không hợp lệ")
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
	const operation = "POST /api/v1/stories"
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
		a.respondStory(w, ctx, tx, viewer, id, 200)
		return
	}
	if _, err = tx.Exec(ctx, "SELECT id FROM users WHERE id=$1 FOR UPDATE", viewer); err != nil {
		unavailable(w)
		return
	}
	if input.Media != nil {
		tag, err := tx.Exec(ctx, `UPDATE media_assets SET attached_at=now() WHERE id=$1 AND owner_id=$2 AND purpose='story'
			AND attached_at IS NULL AND deleted_at IS NULL AND created_at>now()-interval '24 hours'`, *input.Media, viewer)
		if err != nil {
			unavailable(w)
			return
		}
		if tag.RowsAffected() != 1 {
			writeError(w, 422, "VALIDATION_ERROR", "Tệp đính kèm không hợp lệ")
			return
		}
	}
	err = tx.QueryRow(ctx, `INSERT INTO stories(author_id,body,media_id,audience,expires_at)
		VALUES($1,$2,$3,$4,now()+interval '24 hours') RETURNING id`, viewer, input.Body, input.Media, input.Audience).Scan(&id)
	if err != nil || storeLedger(ctx, tx, viewer, operation, key, hash, id) != nil {
		unavailable(w)
		return
	}
	a.respondStory(w, ctx, tx, viewer, id, 201)
}

func (a accounts) changeStory(w http.ResponseWriter, r *http.Request, deleting bool) {
	prepare(w)
	id, ok := storyID(w, r)
	if !ok || !a.checkCSRF(w, r) {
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
	if guard(ctx, tx, deleting) != nil {
		unavailable(w)
		return
	}
	viewer, ok = loadViewer(w, r, tx, digest)
	if !ok {
		return
	}
	if deleting {
		_, err = tx.Exec(ctx, "UPDATE stories SET deleted_at=now() WHERE id=$1 AND author_id=$2 AND deleted_at IS NULL", id, viewer)
	} else {
		var author uuid.UUID
		err = tx.QueryRow(ctx, "SELECT s.author_id FROM "+storyFrom+" WHERE s.id=$2 AND "+storyVisible+" FOR SHARE OF s", viewer, id).Scan(&author)
		if errors.Is(err, pgx.ErrNoRows) {
			storyMissing(w)
			return
		}
		if err == nil && author != viewer {
			_, err = tx.Exec(ctx, "INSERT INTO story_views(story_id,viewer_id) VALUES($1,$2) ON CONFLICT DO NOTHING", id, viewer)
		}
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(204)
}

func (a accounts) storyList(w http.ResponseWriter, r *http.Request, viewers bool) {
	prepare(w)
	limit, ok := listLimit(w, r, 20, 50)
	if !ok {
		return
	}
	var story uuid.UUID
	if viewers {
		story, ok = storyID(w, r)
		if !ok {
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
	if viewers {
		var owned bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+storyFrom+" WHERE s.id=$2 AND s.author_id=v.id AND "+storyVisible+")", viewer, story).Scan(&owned)
		if err != nil {
			unavailable(w)
			return
		}
		if !owned {
			storyMissing(w)
			return
		}
	}
	var now time.Time
	if tx.QueryRow(ctx, "SELECT now()").Scan(&now) != nil {
		unavailable(w)
		return
	}
	scope := []byte(viewer.String() + ":" + story.String())
	page := sessionPage{AsOf: now, Limit: limit}
	var before, after any
	if raw := r.URL.Query().Get("cursor"); raw != "" {
		valid := a.parseDiscoveryCursor("story-list-v1", scope, raw, &page)
		id, err := uuid.Parse(page.ID)
		if !valid || err != nil || page.Limit != limit || page.AsOf.After(now) || page.Before.After(page.AsOf) || now.Sub(page.AsOf) >= time.Hour {
			writeError(w, 400, "INVALID_CURSOR", "Con trỏ không hợp lệ")
			return
		}
		before, after = page.Before, id
	}
	var rows pgx.Rows
	if viewers {
		rows, err = tx.Query(ctx, "SELECT u.id,seen.viewed_at,"+chatSummaryUser("u")+
			" FROM story_views seen JOIN users u ON u.id=seen.viewer_id CROSS JOIN (SELECT $1::uuid id) v"+
			" WHERE seen.story_id=$6 AND "+profileVisible+` AND seen.viewed_at<=$2
				AND ($3::timestamptz IS NULL OR (seen.viewed_at,u.id)<($3,$4::uuid))
				ORDER BY seen.viewed_at DESC,u.id DESC LIMIT $5`, viewer, page.AsOf, before, after, limit+1, story)
	} else {
		rows, err = tx.Query(ctx, `SELECT owner,latest,actor FROM (
			SELECT s.author_id owner,max(s.created_at) latest,`+chatSummaryUser("u")+" actor FROM "+storyFrom+
			" WHERE s.created_at<=$2 AND "+storyVisible+" AND "+storyCandidate+
			" GROUP BY s.author_id,u.id) bucket WHERE ($3::timestamptz IS NULL OR (latest,owner)<($3,$4::uuid)) "+
			"ORDER BY latest DESC,owner DESC LIMIT $5", viewer, page.AsOf, before, after, limit+1)
	}
	if err != nil {
		unavailable(w)
		return
	}
	type item struct {
		id   uuid.UUID
		at   time.Time
		body json.RawMessage
	}
	found := make([]item, 0, limit+1)
	for rows.Next() {
		var row item
		if rows.Scan(&row.id, &row.at, &row.body) != nil {
			rows.Close()
			unavailable(w)
			return
		}
		found = append(found, row)
	}
	if rows.Err() != nil {
		unavailable(w)
		return
	}
	var next *string
	if len(found) > limit {
		found = found[:limit]
		last := found[limit-1]
		page.ID, page.Before = last.id.String(), last.at
		value := a.signDiscovery("story-list-v1", scope, page)
		next = &value
	}
	items := make([]json.RawMessage, 0, len(found))
	for _, entry := range found {
		if viewers {
			items = append(items, entry.body)
			continue
		}
		stories, err := collectIDs(tx.Query(ctx, "SELECT s.id FROM "+storyFrom+
			" WHERE s.author_id=$2 AND s.created_at<=$3 AND "+storyVisible+" ORDER BY s.created_at ASC,s.id ASC", viewer, entry.id, page.AsOf))
		if err != nil {
			unavailable(w)
			return
		}
		subset := make([]json.RawMessage, 0, len(stories))
		allViewed := true
		for _, id := range stories {
			body, err := storyDetail(ctx, tx, viewer, id)
			if err != nil {
				unavailable(w)
				return
			}
			subset = append(subset, body)
			var status struct {
				Viewed bool `json:"viewed"`
			}
			if json.Unmarshal(body, &status) != nil {
				unavailable(w)
				return
			}
			allViewed = allViewed && status.Viewed
		}
		body, _ := json.Marshal(map[string]any{"owner": entry.body, "stories": subset, "allViewed": allViewed})
		items = append(items, body)
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	pageResponse(w, items, next)
}

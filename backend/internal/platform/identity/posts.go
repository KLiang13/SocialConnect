package identity

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func postActor(p string) string {
	return `CASE WHEN ` + p + `.page_id IS NOT NULL THEN (
		SELECT jsonb_build_object('kind','page','page',jsonb_build_object('id',page.id,'slug',page.slug,'name',page.name))
		FROM pages page WHERE page.id=` + p + `.page_id
	) ELSE (
		SELECT jsonb_build_object('kind','user','user',jsonb_build_object('id',u.id,'username',u.username,
			'displayName',u.display_name,'avatarMediaId',u.avatar_media_id))
		FROM users u WHERE u.id=` + p + `.author_user_id
	) END`
}

func postAssets(p string) string {
	return postAssetsURL(p, "'/api/v1/media/'")
}

func postAssetsURL(p, prefix string) string {
	return `COALESCE((SELECT jsonb_agg(jsonb_build_object('id',a.id,'purpose',a.purpose,'mimeType',a.mime_type,
		'bytes',a.bytes,'width',a.width,'height',a.height,'url',` + prefix + `||a.id::text) ORDER BY pm.position)
		FROM post_media pm JOIN media_assets a ON a.id=pm.media_id WHERE pm.post_id=` + p + `.id
		AND a.deleted_at IS NULL AND a.detached_at IS NULL), '[]'::jsonb)`
}

func postDetail(ctx context.Context, tx pgx.Tx, viewer, post uuid.UUID) (json.RawMessage, error) {
	return postDetailMode(ctx, tx, viewer, post, false)
}

func postDetailMode(ctx context.Context, tx pgx.Tx, viewer, post uuid.UUID, moderation bool) (json.RawMessage, error) {
	var body json.RawMessage
	err := tx.QueryRow(ctx, "SELECT "+postDetailFields(moderation)+" AND p.id=$2", viewer, post).Scan(&body)
	return body, err
}

// postDetailFields shares the exact detail projection and live visibility with list reads.
func postDetailFields(moderation bool) string {
	visible := postVisible("p", "v")
	assets := postAssets("p")
	if moderation {
		visible = moderationPostVisible("p", "v")
		assets = postAssetsURL("p", "'/api/v1/groups/'||p.group_id::text||'/moderation/media/'")
	}

	return `jsonb_build_object(
		'id',p.id,'actor',` + postActor("p") + `,
		'group',(SELECT jsonb_build_object('id',g.id,'name',g.name,'slug',g.slug,'visibility',g.visibility,
			'membershipState',gm.state,'myRole',CASE WHEN gm.state='active' THEN gm.role END) FROM social_groups g WHERE g.id=p.group_id),
		'body',p.body,'audience',p.audience,'media',` + assets + `,
		'original',(SELECT jsonb_build_object('id',o.id,'actor',` + postActor("o") + `,
			'bodyExcerpt',left(o.body,500),'media',` + postAssets("o") + `,'createdAt',o.created_at) FROM posts o WHERE o.id=p.original_post_id),
		'version',p.version,'createdAt',p.created_at,'updatedAt',p.updated_at,
		'reactionCounts',jsonb_build_object('like',0,'love',0,'care',0,'haha',0,'wow',0,'sad',0,'angry',0) ||
			COALESCE((SELECT jsonb_object_agg(kind,total) FROM (
				SELECT r.kind,count(*) total FROM post_reactions r JOIN users u ON u.id=r.user_id
				WHERE r.post_id=p.id AND ` + profileVisible + ` GROUP BY r.kind) grouped),'{}'::jsonb),
		'myReaction',(SELECT kind FROM post_reactions WHERE post_id=p.id AND user_id=v.id),
		'commentCount',(SELECT count(*) FROM comments c JOIN users u ON u.id=c.author_id
			WHERE c.post_id=p.id AND c.deleted_at IS NULL AND c.moderation_hidden_at IS NULL AND c.group_hidden_at IS NULL
			AND ` + profileVisible + ` AND (c.parent_comment_id IS NULL OR EXISTS (
				SELECT 1 FROM comments root JOIN users u ON u.id=root.author_id WHERE root.id=c.parent_comment_id
				AND root.moderation_hidden_at IS NULL AND root.group_hidden_at IS NULL AND ` + profileVisible + `))),
		'shareCount',(SELECT count(*) FROM posts share WHERE share.original_post_id=p.id AND ` + postVisible("share", "v") + `),
		'saved',EXISTS(SELECT 1 FROM saved_posts WHERE post_id=p.id AND user_id=v.id),
		'groupHidden',p.group_hidden_at IS NOT NULL,'permissions',jsonb_build_object(
			'canEdit',(CASE WHEN p.page_id IS NOT NULL THEN editor.user_id IS NOT NULL
				WHEN p.group_id IS NOT NULL THEN p.author_user_id=v.id AND gm.state='active'
				ELSE p.author_user_id=v.id END) IS TRUE,
			'canDelete',(CASE WHEN p.page_id IS NOT NULL THEN editor.user_id IS NOT NULL ELSE p.author_user_id=v.id END) IS TRUE,
			'canReact',(p.group_id IS NULL OR gm.state='active') IS TRUE,
			'canComment',(p.group_id IS NULL OR gm.state='active') IS TRUE,
			'canShare',p.group_id IS NULL AND p.original_post_id IS NULL AND p.audience<>'only_me',
			'canSave',true,'canReport',true,'canModerate',(gm.state='active' AND gm.role IN ('admin','moderator')) IS TRUE)
	) FROM posts p CROSS JOIN (SELECT $1::uuid id) v
	LEFT JOIN group_members gm ON gm.group_id=p.group_id AND gm.user_id=v.id
	LEFT JOIN page_members editor ON editor.page_id=p.page_id AND editor.user_id=v.id
	WHERE ` + visible
}

func (a accounts) showPost(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	post, err := uuid.Parse(r.PathValue("id"))
	if err != nil || r.URL.RawQuery != "" {
		writeError(w, 400, "INVALID_REQUEST", "Mã bài viết không hợp lệ")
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
	body, err := postDetail(ctx, tx, viewer, post)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bài viết")
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, body)
}

type rowQuery interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func loadViewer(w http.ResponseWriter, r *http.Request, conn rowQuery, digest []byte) (uuid.UUID, bool) {
	var viewer uuid.UUID
	err := conn.QueryRow(r.Context(), "SELECT u.id"+activeSession, digest).Scan(&viewer)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return viewer, false
	}
	if err != nil {
		unavailable(w)
		return viewer, false
	}
	return viewer, true
}

type newPost struct {
	Body     string      `json:"body"`
	Audience string      `json:"audience"`
	Media    []uuid.UUID `json:"mediaIds"`
	Group    *uuid.UUID  `json:"groupId"`
	Page     *uuid.UUID  `json:"pageId"`
	Original *uuid.UUID  `json:"originalPostId"`
}

func (a accounts) newPost(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	var input newPost
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	key, err := uuid.Parse(r.Header.Get("Idempotency-Key"))
	if err != nil || key == uuid.Nil {
		writeError(w, 400, "INVALID_REQUEST", "Thiếu mã yêu cầu hợp lệ")
		return
	}
	if (input.Group != nil && (input.Page != nil || input.Original != nil || input.Audience != "group")) ||
		(input.Page != nil && (input.Original != nil || input.Audience != "public")) || (input.Group == nil && input.Audience == "group") {
		writeError(w, 422, "VALIDATION_ERROR", "Ngữ cảnh đăng bài không hợp lệ")
		return
	}
	input.Body = strings.TrimSpace(input.Body)
	if (input.Audience != "public" && input.Audience != "friends" && input.Audience != "only_me" && input.Audience != "group") ||
		utf8.RuneCountInString(input.Body) > 5000 || len(input.Media) > 9 || (input.Body == "" && len(input.Media) == 0 && input.Original == nil) ||
		(input.Original != nil && (input.Audience == "only_me" || len(input.Media) != 0 || *input.Original == uuid.Nil)) {
		writeError(w, 422, "VALIDATION_ERROR", "Nội dung hoặc đối tượng xem không hợp lệ")
		return
	}
	mediaIDs := make([]uuid.UUID, 0, len(input.Media))
	for _, id := range input.Media {
		if id == uuid.Nil || slices.Contains(mediaIDs, id) {
			writeError(w, 422, "VALIDATION_ERROR", "Tệp đính kèm trùng hoặc không hợp lệ")
			return
		}
		mediaIDs = append(mediaIDs, id)
	}
	input.Media = mediaIDs
	canonical, _ := json.Marshal(input)
	digest := a.sessionDigest(r)
	viewer, ok := loadViewer(w, r, a.db, digest)
	if !ok || !a.rateWithLimit(w, r, "write", time.Minute, 60, viewer.String()) {
		return
	}
	ctx := r.Context()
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
	const operation = "POST /api/v1/posts"
	requestHash := sha256.Sum256(append([]byte(operation+"\n"), canonical...))
	lockHash := sha256.Sum256([]byte("sc:ledger:" + viewer.String() + ":" + operation + ":" + key.String()))
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", int64(binary.BigEndian.Uint64(lockHash[:8]))); err != nil {
		unavailable(w)
		return
	}
	if input.Group != nil {
		var mayPost bool
		err = tx.QueryRow(ctx, "SELECT "+groupActive+" FROM "+groupFrom+" WHERE g.id=$2 AND "+groupVisible+" FOR SHARE OF g", viewer, *input.Group).Scan(&mayPost)
		if errors.Is(err, pgx.ErrNoRows) {
			hiddenResource(w)
			return
		}
		if err != nil {
			unavailable(w)
			return
		}
		if !mayPost {
			forbidden(w)
			return
		}
	}
	if input.Page != nil {
		var mayPost bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pages p JOIN page_members m ON m.page_id=p.id
			WHERE p.id=$2 AND m.user_id=$1 AND p.archived_at IS NULL AND p.moderation_hidden_at IS NULL)`, viewer, *input.Page).Scan(&mayPost)
		if err != nil {
			unavailable(w)
			return
		}
		if !mayPost {
			forbidden(w)
			return
		}
	}
	var post uuid.UUID
	var stored []byte
	err = tx.QueryRow(ctx, `SELECT result_id,request_hash FROM idempotency_keys
		WHERE actor_id=$1 AND operation=$2 AND key=$3 AND expires_at>now()`, viewer, operation, key).Scan(&post, &stored)
	if err == nil {
		if subtle.ConstantTimeCompare(stored, requestHash[:]) != 1 {
			writeError(w, 409, "IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được sử dụng")
			return
		}
		body, err := postDetail(ctx, tx, viewer, post)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bài viết")
			return
		}
		if err != nil || tx.Commit(ctx) != nil {
			unavailable(w)
			return
		}
		data(w, 200, body)
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		unavailable(w)
		return
	}
	if _, err = tx.Exec(ctx, `DELETE FROM idempotency_keys WHERE actor_id=$1 AND operation=$2 AND key=$3 AND expires_at<=now()`, viewer, operation, key); err != nil {
		unavailable(w)
		return
	}
	if _, err = tx.Exec(ctx, "SELECT id FROM users WHERE id=$1 FOR UPDATE", viewer); err != nil {
		unavailable(w)
		return
	}
	var recipient uuid.UUID
	if input.Original != nil {
		err = tx.QueryRow(ctx, `SELECT coalesce(page.owner_id,p.author_user_id) FROM posts p LEFT JOIN pages page ON page.id=p.page_id
			CROSS JOIN (SELECT $1::uuid id) v WHERE p.id=$2 AND p.group_id IS NULL AND p.original_post_id IS NULL
			AND p.audience<>'only_me' AND `+postVisible("p", "v")+" FOR SHARE OF p", viewer, *input.Original).Scan(&recipient)
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy bài viết gốc")
			return
		}
		if err != nil {
			unavailable(w)
			return
		}
	}
	err = tx.QueryRow(ctx, `INSERT INTO posts(author_user_id,body,audience,original_post_id,group_id,page_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, viewer, input.Body, input.Audience, input.Original, input.Group, input.Page).Scan(&post)
	if err != nil {
		unavailable(w)
		return
	}
	if len(mediaIDs) > 0 {
		rows, err := tx.Query(ctx, `SELECT id,mime_type FROM media_assets WHERE id=ANY($1) AND owner_id=$2 AND purpose='post'
			AND attached_at IS NULL AND deleted_at IS NULL AND created_at>now()-interval '24 hours'
			ORDER BY id FOR UPDATE`, mediaIDs, viewer)
		if err != nil {
			unavailable(w)
			return
		}
		count, videos := 0, 0
		for rows.Next() {
			var id uuid.UUID
			var mime string
			if err := rows.Scan(&id, &mime); err != nil {
				rows.Close()
				unavailable(w)
				return
			}
			count++
			if strings.HasPrefix(mime, "video/") {
				videos++
			}
		}
		if rows.Err() != nil {
			unavailable(w)
			return
		}
		if count != len(mediaIDs) || (videos > 0 && count != 1) {
			writeError(w, 422, "VALIDATION_ERROR", "Tệp không thể gắn hoặc không đúng định dạng")
			return
		}
		if _, err = tx.Exec(ctx, `INSERT INTO post_media(post_id,media_id,position)
			SELECT $1,id,(ord-1)::smallint FROM unnest($2::uuid[]) WITH ORDINALITY AS files(id,ord)`, post, mediaIDs); err != nil {
			unavailable(w)
			return
		}
		if _, err = tx.Exec(ctx, "UPDATE media_assets SET attached_at=now() WHERE id=ANY($1)", mediaIDs); err != nil {
			unavailable(w)
			return
		}
	}
	if input.Original != nil && recipient != viewer {
		var mayRead bool
		err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM posts p JOIN users v ON v.id=$1 AND v.status='active'
			WHERE p.id=$2 AND `+postVisible("p", "v")+")", recipient, post).Scan(&mayRead)
		if err != nil || (mayRead && contentNotice(ctx, tx, viewer, recipient, "post_share", post, nil, post) != nil) {
			unavailable(w)
			return
		}
	}
	if _, err = tx.Exec(ctx, `INSERT INTO idempotency_keys(actor_id,operation,key,request_hash,result_id,expires_at)
		VALUES($1,$2,$3,$4,$5,now()+interval '7 days')`, viewer, operation, key, requestHash[:], post); err != nil {
		unavailable(w)
		return
	}
	body, err := postDetail(ctx, tx, viewer, post)
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 201, body)
}

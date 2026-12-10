package identity

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (a accounts) registerChat(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/conversations", a.chatList)
	mux.HandleFunc("POST /api/v1/conversations/direct", a.createDirect)
	mux.HandleFunc("GET /api/v1/conversations/{id}", func(w http.ResponseWriter, r *http.Request) { a.readChat(w, r, false) })
	mux.HandleFunc("GET /api/v1/conversations/{id}/receipts", func(w http.ResponseWriter, r *http.Request) { a.readChat(w, r, true) })
	mux.HandleFunc("GET /api/v1/conversations/{id}/messages", a.listMessages)
	mux.HandleFunc("POST /api/v1/conversations/{id}/messages", a.sendMessage)
	mux.HandleFunc("PUT /api/v1/conversations/{id}/read", a.markChat)
}

func chatAbsent(w http.ResponseWriter) {
	writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy cuộc trò chuyện hoặc tin nhắn")
}
func chatID(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã cuộc trò chuyện không hợp lệ")
		return uuid.Nil, false
	}
	return id, true
}

func (a accounts) createDirect(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	var input struct {
		Peer uuid.UUID `json:"peerId"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	ctx := r.Context()
	digest := a.sessionDigest(r)
	viewer, ok := loadViewer(w, r, a.db, digest)
	if !ok {
		return
	}
	if input.Peer == uuid.Nil || input.Peer == viewer {
		writeError(w, 422, "VALIDATION_ERROR", "Người nhận không hợp lệ")
		return
	}
	if !a.rateWithLimit(w, r, "write", time.Minute, 60, viewer.String()) {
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
	if _, err = tx.Exec(ctx, "SELECT id FROM users WHERE id IN ($1,$2) ORDER BY id FOR UPDATE", viewer, input.Peer); err != nil {
		unavailable(w)
		return
	}
	var eligible bool
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users u CROSS JOIN (SELECT $1::uuid id) v
		JOIN friendships f ON f.user_low=least(v.id,$2::uuid) AND f.user_high=greatest(v.id,$2::uuid)
		WHERE u.id=$2 AND f.status='accepted' AND `+profileVisible+")", viewer, input.Peer).Scan(&eligible)
	if err != nil {
		unavailable(w)
		return
	}
	if !eligible {
		writeError(w, 403, "FORBIDDEN", "Chỉ có thể mở cuộc trò chuyện mới với bạn bè")
		return
	}
	var id uuid.UUID
	status := 201
	err = tx.QueryRow(ctx, `INSERT INTO conversations(kind,direct_low,direct_high,created_by)
		VALUES('direct',least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),$1)
		ON CONFLICT (direct_low,direct_high) WHERE kind='direct' DO NOTHING RETURNING id`, viewer, input.Peer).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		status = 200
		err = tx.QueryRow(ctx, `SELECT id FROM conversations WHERE kind='direct' AND direct_low=least($1::uuid,$2::uuid)
			AND direct_high=greatest($1::uuid,$2::uuid)`, viewer, input.Peer).Scan(&id)
	} else if err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq,last_read_seq)
			VALUES($1,$2,'member',1,0),($1,$3,'member',1,0)`, id, viewer, input.Peer)
	}
	if err != nil {
		unavailable(w)
		return
	}
	a.respondChat(w, ctx, tx, viewer, id, status)
}

func (a accounts) respondChat(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, status int) {
	body, err := chatDetail(ctx, tx, viewer, id)
	if errors.Is(err, pgx.ErrNoRows) {
		chatAbsent(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, status, body)
}

func parseChatSeq(raw string, allowZero bool) (int64, bool) {
	value, err := strconv.ParseInt(raw, 10, 64)
	return value, err == nil && (value > 0 || (allowZero && value == 0)) && strconv.FormatInt(value, 10) == raw
}

type sendInput struct {
	Client uuid.UUID  `json:"clientMessageId"`
	Body   string     `json:"body"`
	Media  *uuid.UUID `json:"mediaId"`
	Reply  *string    `json:"replyToSeq"`
}

func (a accounts) sendMessage(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := chatID(w, r)
	if !ok {
		return
	}
	var input sendInput
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Body = strings.TrimSpace(input.Body)
	var reply *int64
	if input.Reply != nil {
		value, ok := parseChatSeq(*input.Reply, false)
		if !ok {
			writeError(w, 422, "VALIDATION_ERROR", "Tin nhắn được trả lời không hợp lệ")
			return
		}
		reply = &value
	}
	if input.Client == uuid.Nil || utf8.RuneCountInString(input.Body) > 4000 || (input.Body == "" && input.Media == nil) ||
		(input.Media != nil && *input.Media == uuid.Nil) {
		writeError(w, 422, "VALIDATION_ERROR", "Tin nhắn không hợp lệ")
		return
	}
	ctx := r.Context()
	digest := a.sessionDigest(r)
	viewer, ok := loadViewer(w, r, a.db, digest)
	if !ok || !a.rateWithLimit(w, r, "chat", time.Minute, 60, viewer.String()) {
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
	var next int64
	var allowed bool
	err = tx.QueryRow(ctx, "SELECT c.next_seq,"+chatCanSend+" FROM "+chatViewer+" WHERE c.id=$2 AND "+chatVisible+" FOR UPDATE OF c", viewer, id).Scan(&next, &allowed)
	if errors.Is(err, pgx.ErrNoRows) {
		chatAbsent(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !allowed {
		writeError(w, 403, "FORBIDDEN", "Không thể gửi tin nhắn trong cuộc trò chuyện này")
		return
	}
	var seq int64
	var equal bool
	err = tx.QueryRow(ctx, `SELECT m.seq,(body=$4 AND media_id IS NOT DISTINCT FROM $5 AND reply_to_seq IS NOT DISTINCT FROM $6)
		FROM messages m WHERE conversation_id=$1 AND sender_id=$2 AND client_message_id=$3`,
		id, viewer, input.Client, input.Body, input.Media, reply).Scan(&seq, &equal)
	if err == nil {
		if !equal {
			writeError(w, 409, "IDEMPOTENCY_CONFLICT", "Mã tin nhắn đã được sử dụng")
			return
		}
		a.respondMessage(w, ctx, tx, viewer, id, seq, 200)
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		unavailable(w)
		return
	}
	if reply != nil {
		var visible bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+chatViewer+" JOIN messages m ON m.conversation_id=c.id "+
			"WHERE c.id=$2 AND m.seq=$3 AND "+chatMessageVisible("m")+")", viewer, id, *reply).Scan(&visible)
		if err != nil {
			unavailable(w)
			return
		}
		if !visible {
			writeError(w, 422, "VALIDATION_ERROR", "Tin nhắn được trả lời không khả dụng")
			return
		}
	}
	if input.Media != nil {
		tag, err := tx.Exec(ctx, `UPDATE media_assets SET attached_at=now() WHERE id=$1 AND owner_id=$2 AND purpose='message'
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
	if _, err = tx.Exec(ctx, `INSERT INTO messages(conversation_id,seq,sender_id,client_message_id,body,media_id,reply_to_seq)
		VALUES($1,$2,$3,$4,$5,$6,$7)`, id, next, viewer, input.Client, input.Body, input.Media, reply); err != nil {
		unavailable(w)
		return
	}
	if _, err = tx.Exec(ctx, "UPDATE conversations SET next_seq=next_seq+1 WHERE id=$1", id); err != nil {
		unavailable(w)
		return
	}
	if err = chatEvent(ctx, tx, id, viewer, "message.created", next); err != nil {
		unavailable(w)
		return
	}
	a.respondMessage(w, ctx, tx, viewer, id, next, 201)
}

func (a accounts) respondMessage(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, seq int64, status int) {
	body, err := chatMessage(ctx, tx, viewer, id, seq)
	if errors.Is(err, pgx.ErrNoRows) {
		chatAbsent(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, status, body)
}

func chatEvent(ctx context.Context, tx pgx.Tx, id, actor uuid.UUID, kind string, seq int64) error {
	_, err := tx.Exec(ctx, `INSERT INTO outbox_events(recipient_id,kind,payload)
		SELECT m.user_id,$3,jsonb_build_object('conversationId',$1::uuid::text,'seq',$4::bigint::text,'actorId',$2::uuid::text)
		FROM conversation_members m JOIN users u ON u.id=m.user_id AND u.status='active'
		WHERE m.conversation_id=$1 AND m.user_id<>$2 AND m.left_at IS NULL
			AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=m.user_id AND b.blocked_id=$2) OR (b.blocked_id=m.user_id AND b.blocker_id=$2))`, id, actor, kind, seq)
	return err
}

func (a accounts) markChat(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	id, ok := chatID(w, r)
	if !ok {
		return
	}
	var input struct {
		Seq string `json:"seq"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	seq, ok := parseChatSeq(input.Seq, true)
	if !ok {
		writeError(w, 422, "VALIDATION_ERROR", "Vị trí đọc không hợp lệ")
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
	var prior int64
	err = tx.QueryRow(ctx, "SELECT mine.last_read_seq FROM "+chatViewer+" WHERE c.id=$2 AND "+chatVisible+" FOR UPDATE OF c,mine", viewer, id).Scan(&prior)
	if errors.Is(err, pgx.ErrNoRows) {
		chatAbsent(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if seq > prior {
		var visible bool
		err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+chatViewer+" JOIN messages m ON m.conversation_id=c.id "+
			"WHERE c.id=$2 AND m.seq=$3 AND "+chatMessageVisible("m")+")", viewer, id, seq).Scan(&visible)
		if err != nil {
			unavailable(w)
			return
		}
		if !visible {
			writeError(w, 422, "VALIDATION_ERROR", "Vị trí đọc không thuộc tin nhắn hiển thị")
			return
		}
		if _, err = tx.Exec(ctx, "UPDATE conversation_members SET last_read_seq=$3 WHERE conversation_id=$1 AND user_id=$2", id, viewer, seq); err != nil {
			unavailable(w)
			return
		}
		if err = chatEvent(ctx, tx, id, viewer, "receipt.changed", seq); err != nil {
			unavailable(w)
			return
		}
	}
	a.respondChat(w, ctx, tx, viewer, id, 200)
}

func (a accounts) readChat(w http.ResponseWriter, r *http.Request, receipts bool) {
	prepare(w)
	id, ok := chatID(w, r)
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
	if !receipts {
		a.respondChat(w, ctx, tx, viewer, id, 200)
		return
	}
	var result json.RawMessage
	err = tx.QueryRow(ctx, `SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('userId',u.id,'seq',seen.seq::text) ORDER BY u.id)
		FROM conversation_members member JOIN users u ON u.id=member.user_id
		JOIN LATERAL (SELECT m.seq FROM messages m WHERE m.conversation_id=c.id
			AND m.seq BETWEEN greatest(member.joined_seq,mine.joined_seq) AND member.last_read_seq
			AND `+chatMessageVisible("m")+` AND NOT EXISTS(SELECT 1 FROM blocks b
				WHERE (b.blocker_id=m.sender_id AND b.blocked_id=member.user_id) OR (b.blocked_id=m.sender_id AND b.blocker_id=member.user_id))
			ORDER BY m.seq DESC LIMIT 1) seen ON true
		WHERE member.conversation_id=c.id AND member.left_at IS NULL AND member.user_id<>v.id AND `+profileVisible+`),'[]'::jsonb)
		FROM `+chatViewer+" WHERE c.id=$2 AND "+chatVisible, viewer, id).Scan(&result)
	if errors.Is(err, pgx.ErrNoRows) {
		chatAbsent(w)
		return
	}
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, result)
}

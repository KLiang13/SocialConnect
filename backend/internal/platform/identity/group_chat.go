package identity

import (
	"context"
	"crypto/sha256"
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

func (a accounts) registerGroupChat(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/conversations/group", a.createGroupChat)
	mux.HandleFunc("POST /api/v1/conversations/{id}/members", func(w http.ResponseWriter, r *http.Request) { a.changeGroupChat(w, r, "add") })
	mux.HandleFunc("PATCH /api/v1/conversations/{id}/members/{userId}", func(w http.ResponseWriter, r *http.Request) { a.changeGroupChat(w, r, "role") })
	mux.HandleFunc("DELETE /api/v1/conversations/{id}/members/{userId}", func(w http.ResponseWriter, r *http.Request) { a.changeGroupChat(w, r, "remove") })
}

func requestKey(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	key, err := uuid.Parse(r.Header.Get("Idempotency-Key"))
	if err != nil || key == uuid.Nil {
		writeError(w, 400, "INVALID_REQUEST", "Mã yêu cầu không hợp lệ")
		return key, false
	}
	return key, true
}

func storeLedger(ctx context.Context, tx pgx.Tx, viewer uuid.UUID, op string, key uuid.UUID, hash [32]byte, result uuid.UUID) error {
	_, err := tx.Exec(ctx, `INSERT INTO idempotency_keys(actor_id,operation,key,request_hash,result_id,expires_at)
		VALUES($1,$2,$3,$4,$5,now()+interval '7 days')`, viewer, op, key, hash[:], result)
	return err
}

func (a accounts) createGroupChat(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	key, ok := requestKey(w, r)
	if !ok {
		return
	}
	var input struct {
		Title   string      `json:"title"`
		Members []uuid.UUID `json:"memberIds"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Title = strings.TrimSpace(input.Title)
	if input.Title == "" || utf8.RuneCountInString(input.Title) > 100 || len(input.Members) < 2 || len(input.Members) > 19 {
		writeError(w, 422, "VALIDATION_ERROR", "Tên hoặc danh sách thành viên không hợp lệ")
		return
	}
	slices.SortFunc(input.Members, func(a, b uuid.UUID) int { return strings.Compare(a.String(), b.String()) })
	if len(slices.Compact(slices.Clone(input.Members))) != len(input.Members) || slices.Contains(input.Members, uuid.Nil) {
		writeError(w, 422, "VALIDATION_ERROR", "Thành viên bị trùng hoặc không hợp lệ")
		return
	}
	ctx := r.Context()
	digest := a.sessionDigest(r)
	viewer, ok := loadViewer(w, r, a.db, digest)
	if !ok || !a.rateWithLimit(w, r, "write", time.Minute, 60, viewer.String()) {
		return
	}
	if slices.Contains(input.Members, viewer) {
		writeError(w, 422, "VALIDATION_ERROR", "Không thêm chính mình")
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
	const operation = "POST /api/v1/conversations/group"
	body, _ := json.Marshal(input)
	hash := sha256.Sum256(append([]byte(operation+"\n"), body...))
	existing, conflict, err := commentLedger(ctx, tx, viewer, operation, key, hash)
	if err != nil {
		unavailable(w)
		return
	}
	if conflict {
		writeError(w, 409, "IDEMPOTENCY_CONFLICT", "Mã yêu cầu đã được sử dụng")
		return
	}
	members := append(slices.Clone(input.Members), viewer)
	var eligible bool
	err = tx.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM users WHERE id=ANY($2) AND status='active')=cardinality($2::uuid[])
		AND NOT EXISTS(SELECT 1 FROM unnest($3::uuid[]) peer(id) WHERE NOT EXISTS(
			SELECT 1 FROM friendships f WHERE f.status='accepted' AND f.user_low=least($1::uuid,peer.id) AND f.user_high=greatest($1::uuid,peer.id)))
		AND NOT EXISTS(SELECT 1 FROM blocks b WHERE b.blocker_id=ANY($2) AND b.blocked_id=ANY($2))`, viewer, members, input.Members).Scan(&eligible)
	if err != nil {
		unavailable(w)
		return
	}
	if !eligible {
		writeError(w, 403, "FORBIDDEN", "Không thể thêm một hoặc nhiều thành viên")
		return
	}
	if existing != uuid.Nil {
		a.respondChat(w, ctx, tx, viewer, existing, 200)
		return
	}
	var id uuid.UUID
	err = tx.QueryRow(ctx, "INSERT INTO conversations(kind,title,created_by) VALUES('group',$1,$2) RETURNING id", input.Title, viewer).Scan(&id)
	if err != nil {
		unavailable(w)
		return
	}
	_, err = tx.Exec(ctx, `INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq,last_read_seq)
		SELECT $1,id,CASE WHEN id=$2 THEN 'admin' ELSE 'member' END,1,0 FROM unnest($3::uuid[]) member(id)`, id, viewer, members)
	if err != nil || storeLedger(ctx, tx, viewer, operation, key, hash, id) != nil {
		unavailable(w)
		return
	}
	if chatEvent(ctx, tx, id, viewer, "conversation.changed", 0) != nil {
		unavailable(w)
		return
	}
	a.respondChat(w, ctx, tx, viewer, id, 201)
}

func (a accounts) changeGroupChat(w http.ResponseWriter, r *http.Request, action string) {
	prepare(w)
	id, ok := chatID(w, r)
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
		}
		if !decodeBody(w, r, &input) {
			return
		}
		target = input.User
	} else {
		parsed, err := uuid.Parse(r.PathValue("userId"))
		if err != nil {
			writeError(w, 400, "INVALID_REQUEST", "Mã thành viên không hợp lệ")
			return
		}
		target = parsed
		if action == "role" {
			var input struct {
				Role string `json:"role"`
			}
			if !decodeBody(w, r, &input) {
				return
			}
			role = input.Role
			if role != "admin" && role != "member" {
				writeError(w, 422, "VALIDATION_ERROR", "Vai trò không hợp lệ")
				return
			}
		}
	}
	if target == uuid.Nil {
		writeError(w, 422, "VALIDATION_ERROR", "Thành viên không hợp lệ")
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
	if guard(ctx, tx, true) != nil {
		unavailable(w)
		return
	}
	viewer, ok = loadViewer(w, r, tx, digest)
	if !ok {
		return
	}
	const operation = "POST /api/v1/conversations/{id}/members"
	hash := sha256.Sum256([]byte("POST /api/v1/conversations/" + id.String() + "/members\n" + target.String()))
	var replay uuid.UUID
	if action == "add" {
		var conflict bool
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
	var kind, myRole string
	var next int64
	err = tx.QueryRow(ctx, "SELECT c.kind,mine.role,c.next_seq FROM "+chatViewer+" WHERE c.id=$2 AND "+chatVisible+" FOR UPDATE OF c", viewer, id).Scan(&kind, &myRole, &next)
	if errors.Is(err, pgx.ErrNoRows) {
		chatAbsent(w)
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if kind != "group" || (myRole != "admin" && (action != "remove" || target != viewer)) {
		writeError(w, 403, "FORBIDDEN", "Không thể quản lý thành viên")
		return
	}
	var total, admins int
	if tx.QueryRow(ctx, `SELECT count(*),count(*) FILTER(WHERE role='admin') FROM conversation_members
		WHERE conversation_id=$1 AND left_at IS NULL`, id).Scan(&total, &admins) != nil {
		unavailable(w)
		return
	}
	var current string
	err = tx.QueryRow(ctx, "SELECT role FROM conversation_members WHERE conversation_id=$1 AND user_id=$2 AND left_at IS NULL", id, target).Scan(&current)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		unavailable(w)
		return
	}
	if action == "add" {
		if target == viewer {
			writeError(w, 422, "VALIDATION_ERROR", "Không thêm chính mình")
			return
		}
		var eligible bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users u JOIN friendships f
			ON f.user_low=least($2::uuid,u.id) AND f.user_high=greatest($2::uuid,u.id) AND f.status='accepted'
			WHERE u.id=$3 AND u.status='active' AND NOT EXISTS(SELECT 1 FROM conversation_members member
				JOIN blocks b ON (b.blocker_id=member.user_id AND b.blocked_id=u.id) OR (b.blocked_id=member.user_id AND b.blocker_id=u.id)
				WHERE member.conversation_id=$1 AND member.left_at IS NULL))`, id, viewer, target).Scan(&eligible)
		if err != nil {
			unavailable(w)
			return
		}
		if !eligible {
			writeError(w, 403, "FORBIDDEN", "Không thể thêm thành viên này")
			return
		}
		if replay != uuid.Nil {
			if current == "" {
				chatAbsent(w)
				return
			}
			a.respondChat(w, ctx, tx, viewer, id, 200)
			return
		}
		if current == "" {
			if total >= 20 {
				writeError(w, 409, "CONFLICT", "Đã đạt giới hạn thành viên")
				return
			}
			_, err = tx.Exec(ctx, `INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq,last_read_seq)
				VALUES($1,$2,'member',$3::bigint,$3::bigint-1) ON CONFLICT(conversation_id,user_id) DO UPDATE
				SET role='member',joined_seq=excluded.joined_seq,last_read_seq=excluded.last_read_seq,joined_at=now(),left_at=NULL`, id, target, next)
			if err != nil || chatEvent(ctx, tx, id, viewer, "conversation.changed", 0) != nil {
				unavailable(w)
				return
			}
		}
		if storeLedger(ctx, tx, viewer, operation, key, hash, target) != nil {
			unavailable(w)
			return
		}
		a.respondChat(w, ctx, tx, viewer, id, 200)
		return
	}
	if action == "role" {
		if current == "" {
			chatAbsent(w)
			return
		}
		if current == "admin" && role == "member" && admins == 1 {
			writeError(w, 409, "CONFLICT", "Nhóm cần ít nhất một quản trị viên")
			return
		}
		if _, err = tx.Exec(ctx, "UPDATE conversation_members SET role=$3 WHERE conversation_id=$1 AND user_id=$2", id, target, role); err != nil ||
			chatEvent(ctx, tx, id, viewer, "conversation.changed", 0) != nil {
			unavailable(w)
			return
		}
		a.respondChat(w, ctx, tx, viewer, id, 200)
		return
	}
	if current != "" {
		if current == "admin" && admins == 1 && total > 1 {
			writeError(w, 409, "CONFLICT", "Hãy chỉ định quản trị viên khác trước")
			return
		}
		if _, err = tx.Exec(ctx, "UPDATE conversation_members SET left_at=now() WHERE conversation_id=$1 AND user_id=$2", id, target); err != nil {
			unavailable(w)
			return
		}
		if total == 1 {
			if _, err = tx.Exec(ctx, "UPDATE conversations SET archived_at=now() WHERE id=$1", id); err != nil {
				unavailable(w)
				return
			}
		} else if chatEvent(ctx, tx, id, viewer, "conversation.changed", 0) != nil {
			unavailable(w)
			return
		}
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	w.WriteHeader(204)
}

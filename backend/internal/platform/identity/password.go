package identity

import (
	"errors"
	"net/http"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

func (a accounts) changePassword(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	var input struct {
		Old string `json:"oldPassword"`
		New string `json:"newPassword"`
	}
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	digest := a.sessionDigest(r)
	unauthorized := func() {
		a.clearCookies(w)
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
	}
	if digest == nil {
		unauthorized()
		return
	}
	newSize, oldSize := utf8.RuneCountInString(input.New), utf8.RuneCountInString(input.Old)
	if newSize < 12 || newSize > 128 || oldSize < 1 || oldSize > 128 {
		writeError(w, 422, "VALIDATION_ERROR", "Thông tin mật khẩu không hợp lệ")
		return
	}
	ctx := r.Context()
	var id, hash string
	err := a.db.QueryRow(ctx, "SELECT u.id::text, u.password_hash"+activeSession, digest).Scan(&id, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		unauthorized()
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !a.rate(w, r, "password", 15*time.Minute, id) {
		return
	}
	if !verifyPassword(input.Old, hash) {
		writeError(w, 401, "INVALID_CREDENTIALS", "Mật khẩu hiện tại không đúng")
		return
	}
	replacement, err := hashPassword(input.New)
	if err != nil {
		unavailable(w)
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
	var currentHash string
	err = tx.QueryRow(ctx, "SELECT u.password_hash"+activeSession, digest).Scan(&currentHash)
	if errors.Is(err, pgx.ErrNoRows) {
		unauthorized()
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if currentHash != hash {
		writeError(w, 409, "CONFLICT", "Mật khẩu đã thay đổi")
		return
	}
	if _, err := tx.Exec(ctx, "UPDATE users SET password_hash=$1, updated_at=now() WHERE id=$2", replacement, id); err != nil {
		unavailable(w)
		return
	}
	if _, err := tx.Exec(ctx, "UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", id); err != nil {
		unavailable(w)
		return
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	a.clearCookies(w)
	w.WriteHeader(http.StatusNoContent)
}

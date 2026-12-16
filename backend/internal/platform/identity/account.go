package identity

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/argon2"
)

type accounts struct {
	db         *pgxpool.Pool
	redis      *redis.Client
	tokens     Tokens
	origin     string
	secure     bool
	trustProxy bool
}

type credentialsInput struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type signupInput struct {
	credentialsInput
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
}

type self struct {
	ID            string    `json:"id"`
	Username      string    `json:"username"`
	DisplayName   string    `json:"displayName"`
	AvatarMediaID *string   `json:"avatarMediaId"`
	Bio           string    `json:"bio"`
	City          string    `json:"city"`
	CoverMediaID  *string   `json:"coverMediaId"`
	CreatedAt     time.Time `json:"createdAt"`
	Email         string    `json:"email"`
	Role          string    `json:"role"`
	Status        string    `json:"status"`
}

const selfFields = `u.id::text, u.username, u.display_name, u.avatar_media_id::text, u.bio,
	u.city, u.cover_media_id::text, u.created_at, u.email, u.role, u.status`

func scanSelf(row pgx.Row, extra ...any) (self, error) {
	var u self
	fields := []any{&u.ID, &u.Username, &u.DisplayName, &u.AvatarMediaID, &u.Bio,
		&u.City, &u.CoverMediaID, &u.CreatedAt, &u.Email, &u.Role, &u.Status}
	err := row.Scan(append(fields, extra...)...)
	return u, err
}

func RegisterAccounts(mux *http.ServeMux, db *pgxpool.Pool, limiter *redis.Client, tokens Tokens, origin string, trustProxy bool, store *minio.Client, bucket string) {
	a := accounts{db: db, redis: limiter, tokens: tokens, origin: origin, secure: strings.HasPrefix(origin, "https://"), trustProxy: trustProxy}
	m := &mediaService{accounts: a, store: store, bucket: bucket, inflight: make(map[string]int)}
	a.registerEdges(mux)
	a.registerEdgeLists(mux)
	a.registerFriends(mux)
	a.registerComments(mux)
	a.registerDiscovery(mux)
	a.registerNotices(mux)
	a.registerChat(mux)
	a.registerGroupChat(mux)
	a.registerStories(mux)
	a.registerGroups(mux)
	a.registerGroupMods(mux)
	a.registerPages(mux)
	a.registerReports(mux)
	mux.HandleFunc("GET /api/v1/admin/reports/{id}/media/{mediaId}", m.reportEvidence)
	mux.HandleFunc("GET /api/v1/groups/{id}/moderation/media/{mediaId}", m.groupMedia)
	mux.HandleFunc("POST /api/v1/posts", a.newPost)
	mux.HandleFunc("GET /api/v1/posts/{id}", a.showPost)
	mux.HandleFunc("GET /api/v1/users/{id}/posts", func(w http.ResponseWriter, r *http.Request) { a.postList(w, r, false) })
	mux.HandleFunc("GET /api/v1/saved", func(w http.ResponseWriter, r *http.Request) { a.postList(w, r, true) })
	mux.HandleFunc("PUT /api/v1/posts/{id}/save", func(w http.ResponseWriter, r *http.Request) { a.changeBookmark(w, r, false) })
	mux.HandleFunc("DELETE /api/v1/posts/{id}/save", func(w http.ResponseWriter, r *http.Request) { a.changeBookmark(w, r, true) })
	mux.HandleFunc("PATCH /api/v1/posts/{id}", func(w http.ResponseWriter, r *http.Request) { a.editPost(w, r, false) })
	mux.HandleFunc("DELETE /api/v1/posts/{id}", func(w http.ResponseWriter, r *http.Request) { a.editPost(w, r, true) })
	mux.HandleFunc("POST /api/v1/media", m.upload)
	mux.HandleFunc("GET /api/v1/media/{id}", m.read)
	mux.HandleFunc("POST /api/v1/auth/signup", a.signup)
	mux.HandleFunc("POST /api/v1/auth/login", a.login)
	mux.HandleFunc("GET /api/v1/me", a.me)
	mux.HandleFunc("PATCH /api/v1/me", a.patchProfile)
	mux.HandleFunc("GET /api/v1/users/lookup", func(w http.ResponseWriter, r *http.Request) { a.publicProfile(w, r, true) })
	mux.HandleFunc("GET /api/v1/users/{id}", func(w http.ResponseWriter, r *http.Request) { a.publicProfile(w, r, false) })
	mux.HandleFunc("GET /api/v1/auth/sessions", a.listSessions)
	mux.HandleFunc("DELETE /api/v1/auth/sessions/{id}", a.revokeSession)
	mux.HandleFunc("POST /api/v1/auth/password", a.changePassword)
	mux.HandleFunc("POST /api/v1/auth/logout", func(w http.ResponseWriter, r *http.Request) { a.logout(w, r, false) })
	mux.HandleFunc("POST /api/v1/auth/logout-all", func(w http.ResponseWriter, r *http.Request) { a.logout(w, r, true) })
}

func prepare(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
}

func unavailable(w http.ResponseWriter) {
	writeError(w, 503, "DEPENDENCY_UNAVAILABLE", "Dịch vụ tạm thời không khả dụng")
}

func data(w http.ResponseWriter, status int, payload any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": payload})
}

func decodeBody(w http.ResponseWriter, r *http.Request, target any) bool {
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" {
		writeError(w, 415, "UNSUPPORTED_MEDIA", "Yêu cầu dữ liệu JSON")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	err = dec.Decode(target)
	if err == nil {
		err = dec.Decode(new(any))
		if errors.Is(err, io.EOF) {
			return true
		}
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeError(w, 413, "FILE_TOO_LARGE", "Dữ liệu vượt quá giới hạn")
	} else {
		writeError(w, 400, "INVALID_REQUEST", "Dữ liệu JSON không hợp lệ")
	}
	return false
}

func (a accounts) sessionDigest(r *http.Request) []byte {
	cookie, err := r.Cookie("sc_session")
	if err != nil {
		return nil
	}
	digest, _ := a.tokens.SessionDigest(cookie.Value)
	return digest
}

const activeSession = ` FROM sessions s JOIN users u ON u.id=s.user_id
	WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.status='active'`

func (a accounts) checkCSRF(w http.ResponseWriter, r *http.Request) bool {
	cookie, err := r.Cookie("sc_csrf")
	if r.Header.Get("Origin") != a.origin || err != nil {
		writeError(w, 403, "CSRF_INVALID", "Yêu cầu chưa được xác thực")
		return false
	}
	var scope string
	if token := a.sessionDigest(r); token != nil {
		err := a.db.QueryRow(r.Context(), "SELECT s.id::text"+activeSession, token).Scan(&scope)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			unavailable(w)
			return false
		}
	}
	if !a.tokens.ValidCSRF(cookie.Value, r.Header.Get("X-CSRF-Token"), scope, time.Now()) {
		writeError(w, 403, "CSRF_INVALID", "Yêu cầu chưa được xác thực")
		return false
	}
	return true
}

func (a accounts) rate(w http.ResponseWriter, r *http.Request, action string, window time.Duration, identities ...string) bool {
	return a.rateWithLimit(w, r, action, window, 5, identities...)
}

func (a accounts) rateWithLimit(w http.ResponseWriter, r *http.Request, action string, window time.Duration, limit int, identities ...string) bool {
	if a.redis == nil {
		unavailable(w)
		return false
	}
	keys := make([]string, 0, len(identities))
	for _, id := range identities {
		keys = append(keys, "sc:rate:"+action+":"+encoding.EncodeToString(a.tokens.digest("rate", nil, []byte(id))))
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	result, err := a.redis.Eval(ctx, `
		for _, key in ipairs(KEYS) do
			if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[2]) then return redis.call('TTL', key) end
		end
		for _, key in ipairs(KEYS) do
			if redis.call('INCR', key) == 1 then redis.call('EXPIRE', key, ARGV[1]) end
		end
		return -1`, keys, int(window.Seconds()), limit).Int()
	if err != nil {
		unavailable(w)
		return false
	}
	if result >= 0 {
		w.Header().Set("Retry-After", fmt.Sprint(max(1, result)))
		writeError(w, 429, "RATE_LIMITED", "Hãy thử lại sau")
		return false
	}
	return true
}

func (a accounts) clientIP(r *http.Request) string {
	if value := r.Header.Get("X-SocialConnect-Client-IP"); a.trustProxy && net.ParseIP(value) != nil {
		return value
	}
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	return host
}

func normalizeEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

func validCredentials(input credentialsInput) bool {
	address, err := mail.ParseAddress(input.Email)
	size := utf8.RuneCountInString(input.Password)
	return err == nil && address.Address == input.Email && len(input.Email) <= 254 && size >= 12 && size <= 128
}

var usernamePattern = regexp.MustCompile(`^[a-z0-9_]{3,30}$`)

const passwordPrefix = "$argon2id$v=19$m=65536,t=3,p=1$"

func derive(password string, salt []byte) []byte {
	return argon2.IDKey([]byte(password), salt, 3, 65536, 1, 32)
}

func hashPassword(password string) (string, error) {
	salt := make([]byte, 32)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	return passwordPrefix + base64.RawStdEncoding.EncodeToString(salt) + "$" +
		base64.RawStdEncoding.EncodeToString(derive(password, salt)), nil
}

func verifyPassword(password, hash string) bool {
	salt, expected := make([]byte, 32), make([]byte, 32)
	valid := false
	if rest, ok := strings.CutPrefix(hash, passwordPrefix); ok {
		s, h, split := strings.Cut(rest, "$")
		candidateSalt, e1 := base64.RawStdEncoding.DecodeString(s)
		candidateHash, e2 := base64.RawStdEncoding.DecodeString(h)
		if split && e1 == nil && e2 == nil && len(candidateSalt) == 32 && len(candidateHash) == 32 {
			salt, expected, valid = candidateSalt, candidateHash, true
		}
	}
	match := subtle.ConstantTimeCompare(derive(password, salt), expected)
	return valid && match == 1
}

func guard(ctx context.Context, tx pgx.Tx, exclusive bool) error {
	if _, err := tx.Exec(ctx, "SET LOCAL lock_timeout = '2s'; SET LOCAL statement_timeout = '5s'"); err != nil {
		return err
	}
	if exclusive {
		_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(742601,1) /* request policy guard */")
		return err
	}
	_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(742601,1) /* request policy guard */")
	return err
}

func (a accounts) startSession(w http.ResponseWriter, ctx context.Context, tx pgx.Tx, u self, status int) {
	raw, digest, err := a.tokens.NewSession()
	if err != nil {
		unavailable(w)
		return
	}
	var sessionID string
	err = tx.QueryRow(ctx, `INSERT INTO sessions(user_id,token_hash,expires_at)
		VALUES($1,$2,now()+interval '7 days') RETURNING id::text`, u.ID, digest).Scan(&sessionID)
	if err != nil {
		unavailable(w)
		return
	}
	csrf, err := a.tokens.IssueCSRF(sessionID, time.Now())
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: "sc_session", Value: raw, Path: "/", HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode, MaxAge: 7 * 86400})
	http.SetCookie(w, &http.Cookie{Name: "sc_csrf", Value: csrf, Path: "/", Secure: a.secure, SameSite: http.SameSiteLaxMode, MaxAge: int(csrfLifetime.Seconds())})
	data(w, status, u)
}

func (a accounts) signup(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	var input signupInput
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Email = normalizeEmail(input.Email)
	input.Username = strings.ToLower(strings.TrimSpace(input.Username))
	input.DisplayName = strings.TrimSpace(input.DisplayName)
	if !validCredentials(input.credentialsInput) || !usernamePattern.MatchString(input.Username) ||
		input.DisplayName == "" || utf8.RuneCountInString(input.DisplayName) > 80 {
		writeError(w, 422, "VALIDATION_ERROR", "Thông tin đăng ký không hợp lệ")
		return
	}
	if !a.rate(w, r, "signup", time.Hour, a.clientIP(r)) {
		return
	}
	hash, err := hashPassword(input.Password)
	if err != nil {
		unavailable(w)
		return
	}
	ctx := r.Context()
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
	u, err := scanSelf(tx.QueryRow(ctx, `INSERT INTO users AS u (email,username,display_name,password_hash)
		VALUES($1,$2,$3,$4) RETURNING `+selfFields, input.Email, input.Username, input.DisplayName, hash))
	if err != nil {
		var constraint *pgconn.PgError
		if errors.As(err, &constraint) && constraint.Code == "23505" {
			writeError(w, 409, "CONFLICT", "Email hoặc tên người dùng đã tồn tại")
		} else {
			unavailable(w)
		}
		return
	}
	a.startSession(w, ctx, tx, u, 201)
}

func (a accounts) login(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	var input credentialsInput
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &input) {
		return
	}
	input.Email = normalizeEmail(input.Email)
	invalid := func() { writeError(w, 401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng") }
	if !validCredentials(input) {
		invalid()
		return
	}
	refund, ok := a.reserveLoginAttempt(w, r, input.Email)
	if !ok {
		return
	}
	failedCredentials := false
	defer func() {
		if !failedCredentials {
			refund()
		}
	}()
	ctx := r.Context()
	var hash string
	err := a.db.QueryRow(ctx, "SELECT password_hash FROM users WHERE email=$1", input.Email).Scan(&hash)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		unavailable(w)
		return
	}
	if !verifyPassword(input.Password, hash) {
		failedCredentials = true
		invalid()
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
	u, err := scanSelf(tx.QueryRow(ctx, "SELECT "+selfFields+" FROM users u WHERE u.email=$1 AND u.password_hash=$2 AND u.status='active'", input.Email, hash))
	if errors.Is(err, pgx.ErrNoRows) {
		failedCredentials = true
		invalid()
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	a.startSession(w, ctx, tx, u, 200)
}

func (a accounts) me(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	if r.URL.RawQuery != "" {
		writeError(w, 400, "INVALID_REQUEST", "Tham số không hợp lệ")
		return
	}
	digest := a.sessionDigest(r)
	if digest != nil {
		u, err := scanSelf(a.db.QueryRow(r.Context(), "SELECT "+selfFields+activeSession, digest))
		if err == nil {
			data(w, 200, u)
			return
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			unavailable(w)
			return
		}
	}
	http.SetCookie(w, &http.Cookie{Name: "sc_session", Path: "/", HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteLaxMode, MaxAge: -1})
	writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
}

func (a accounts) logout(w http.ResponseWriter, r *http.Request, all bool) {
	prepare(w)
	if !a.checkCSRF(w, r) {
		return
	}
	ctx := r.Context()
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
	var sessionID, userID string
	if digest := a.sessionDigest(r); digest != nil {
		err = tx.QueryRow(ctx, "SELECT s.id::text, s.user_id::text"+activeSession, digest).Scan(&sessionID, &userID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			unavailable(w)
			return
		}
	}
	if all && sessionID == "" {
		a.clearCookies(w)
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if sessionID != "" {
		if all {
			_, err = tx.Exec(ctx, "UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", userID)
		} else {
			_, err = tx.Exec(ctx, "UPDATE sessions SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL", sessionID)
		}
		if err != nil {
			unavailable(w)
			return
		}
	}
	if tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	a.clearCookies(w)
	w.WriteHeader(http.StatusNoContent)
}

func (a accounts) clearCookies(w http.ResponseWriter) {
	for _, name := range []string{"sc_session", "sc_csrf"} {
		http.SetCookie(w, &http.Cookie{Name: name, Path: "/", HttpOnly: name == "sc_session",
			Secure: a.secure, SameSite: http.SameSiteLaxMode, MaxAge: -1})
	}
}

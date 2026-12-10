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

// profileVisible is shared by profile and profile-owned media reads. The
// aliases denote the active viewer and the owner of the profile.
const profileVisible = `u.status='active' AND NOT EXISTS(SELECT 1 FROM blocks b
	WHERE (b.blocker_id=v.id AND b.blocked_id=u.id) OR (b.blocker_id=u.id AND b.blocked_id=v.id))`

const viewerCTE = `WITH viewer AS (SELECT u.id` + activeSession + `)`

type profile struct {
	ID            string    `json:"id"`
	Username      string    `json:"username"`
	DisplayName   string    `json:"displayName"`
	AvatarMediaID *string   `json:"avatarMediaId"`
	Bio           string    `json:"bio"`
	City          string    `json:"city"`
	CoverMediaID  *string   `json:"coverMediaId"`
	CreatedAt     time.Time `json:"createdAt"`
	Relationship  relation  `json:"relationship"`
}

type relation struct {
	State     string `json:"state"`
	Following bool   `json:"following"`
}

func (a accounts) publicProfile(w http.ResponseWriter, r *http.Request, lookup bool) {
	prepare(w)
	var id, username any
	if lookup {
		query := r.URL.Query()
		names := query["username"]
		if len(query) != 1 || len(names) != 1 || !usernamePattern.MatchString(names[0]) {
			writeError(w, 400, "INVALID_REQUEST", "Tên người dùng không hợp lệ")
			return
		}
		username = names[0]
	} else {
		value, err := uuid.Parse(r.PathValue("id"))
		if err != nil || r.URL.RawQuery != "" {
			writeError(w, 400, "INVALID_REQUEST", "Mã người dùng không hợp lệ")
			return
		}
		id = value
	}
	var p profile
	var authenticated bool
	var found *string
	err := a.db.QueryRow(r.Context(), viewerCTE+`
	SELECT v.id IS NOT NULL, p.id, COALESCE(p.username,''), COALESCE(p.display_name,''), p.avatar_media_id,
		COALESCE(p.bio,''), COALESCE(p.city,''), p.cover_media_id, COALESCE(p.created_at,now()),
		COALESCE(p.relationship,''), COALESCE(p.following,false)
	FROM (VALUES (1)) AS seed(n) LEFT JOIN viewer v ON true
	LEFT JOIN LATERAL (
		SELECT u.id::text,u.username,u.display_name,u.avatar_media_id::text,u.bio,u.city,
			u.cover_media_id::text,u.created_at,
			CASE WHEN v.id=u.id THEN 'self' WHEN f.status='accepted' THEN 'friend'
				WHEN f.requested_by=v.id THEN 'outgoing' WHEN f.requested_by=u.id THEN 'incoming'
				ELSE 'none' END AS relationship,
			EXISTS(SELECT 1 FROM follows WHERE follower_id=v.id AND followed_id=u.id) AS following
		FROM users u LEFT JOIN friendships f ON f.user_low=least(v.id,u.id) AND f.user_high=greatest(v.id,u.id)
		WHERE v.id IS NOT NULL AND (u.id=$2::uuid OR u.username=$3::text) AND `+profileVisible+`
	) p ON true`, a.sessionDigest(r), id, username).
		Scan(&authenticated, &found, &p.Username, &p.DisplayName, &p.AvatarMediaID, &p.Bio, &p.City,
			&p.CoverMediaID, &p.CreatedAt, &p.Relationship.State, &p.Relationship.Following)
	if err != nil {
		unavailable(w)
		return
	}
	if !authenticated {
		a.clearCookies(w)
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if found == nil {
		writeError(w, 404, "RESOURCE_NOT_FOUND", "Không tìm thấy hồ sơ")
		return
	}
	p.ID = *found
	data(w, 200, p)
}

type profilePatch struct {
	name, bio, city *string
	avatar, cover   mediaPatch
}

type mediaPatch struct {
	set bool
	id  *string
}

func (p *profilePatch) parse(raw map[string]json.RawMessage) bool {
	if len(raw) == 0 {
		return false
	}
	for key, value := range raw {
		switch key {
		case "displayName", "bio", "city":
			var field *string
			if json.Unmarshal(value, &field) != nil || field == nil {
				return false
			}
			switch key {
			case "displayName":
				*field = strings.TrimSpace(*field)
				if *field == "" || utf8.RuneCountInString(*field) > 80 {
					return false
				}
				p.name = field
			case "bio":
				if utf8.RuneCountInString(*field) > 500 {
					return false
				}
				p.bio = field
			case "city":
				if utf8.RuneCountInString(*field) > 100 {
					return false
				}
				p.city = field
			}
		case "avatarMediaId", "coverMediaId":
			var id *string
			if json.Unmarshal(value, &id) != nil {
				return false
			}
			if id != nil {
				parsed, err := uuid.Parse(*id)
				if err != nil {
					return false
				}
				*id = parsed.String()
			}
			target := &p.avatar
			if key == "coverMediaId" {
				target = &p.cover
			}
			*target = mediaPatch{set: true, id: id}
		default:
			return false
		}
	}
	return true
}

func (a accounts) patchProfile(w http.ResponseWriter, r *http.Request) {
	prepare(w)
	var raw map[string]json.RawMessage
	if !a.checkCSRF(w, r) || !decodeBody(w, r, &raw) {
		return
	}
	var patch profilePatch
	if !patch.parse(raw) {
		writeError(w, 422, "VALIDATION_ERROR", "Thông tin hồ sơ không hợp lệ")
		return
	}
	ctx := r.Context()
	digest := a.sessionDigest(r)
	var owner string
	err := a.db.QueryRow(ctx, "SELECT u.id::text"+activeSession, digest).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	if !a.rateWithLimit(w, r, "write", time.Minute, 60, owner) {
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
	var currentAvatar, currentCover *string
	err = tx.QueryRow(ctx, "SELECT u.avatar_media_id::text, u.cover_media_id::text"+activeSession+" FOR UPDATE OF u",
		digest).Scan(&currentAvatar, &currentCover)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
		return
	}
	if err != nil {
		unavailable(w)
		return
	}
	ids := make([]string, 0, 4)
	for _, id := range []*string{currentAvatar, currentCover, patch.avatar.id, patch.cover.id} {
		if id != nil {
			ids = append(ids, *id)
		}
	}
	if len(ids) != 0 {
		if _, err = tx.Exec(ctx, `SELECT id FROM media_assets WHERE id::text = ANY($1) ORDER BY id FOR UPDATE`, ids); err != nil {
			unavailable(w)
			return
		}
	}
	for _, binding := range []struct {
		patch   mediaPatch
		current *string
		purpose string
	}{{patch.avatar, currentAvatar, "avatar"}, {patch.cover, currentCover, "cover"}} {
		if !binding.patch.set || (binding.current != nil && binding.patch.id != nil && *binding.current == *binding.patch.id) {
			continue
		}
		if binding.patch.id != nil {
			tag, err := tx.Exec(ctx, `UPDATE media_assets SET attached_at=now() WHERE id=$1 AND owner_id=$2 AND purpose=$3
				AND attached_at IS NULL AND deleted_at IS NULL AND created_at>now()-interval '24 hours'`, *binding.patch.id, owner, binding.purpose)
			if err != nil {
				unavailable(w)
				return
			}
			if tag.RowsAffected() != 1 {
				writeError(w, 422, "VALIDATION_ERROR", "Ảnh không thể gắn vào hồ sơ")
				return
			}
		}
		if binding.current != nil {
			if _, err := tx.Exec(ctx, "UPDATE media_assets SET detached_at=now() WHERE id=$1", *binding.current); err != nil {
				unavailable(w)
				return
			}
		}
	}
	u, err := scanSelf(tx.QueryRow(ctx, `UPDATE users AS u SET display_name=COALESCE($2,display_name),
		bio=COALESCE($3,bio),city=COALESCE($4,city), avatar_media_id=CASE WHEN $5 THEN $6::uuid ELSE avatar_media_id END,
		cover_media_id=CASE WHEN $7 THEN $8::uuid ELSE cover_media_id END, updated_at=now()
		WHERE id=$1 RETURNING `+selfFields, owner, patch.name, patch.bio, patch.city,
		patch.avatar.set, patch.avatar.id, patch.cover.set, patch.cover.id))
	if err != nil || tx.Commit(ctx) != nil {
		unavailable(w)
		return
	}
	data(w, 200, u)
}

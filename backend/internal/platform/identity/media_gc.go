package identity

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
)

// Eligibility uses physical references, including hidden objects which can be restored.
// Report references are retained until the retention job removes their evidence holds.
const mediaGCEligible = `
		NOT EXISTS(SELECT 1 FROM report_media hold WHERE hold.media_id=a.id)
		AND NOT EXISTS(SELECT 1 FROM users u WHERE u.avatar_media_id=a.id OR u.cover_media_id=a.id)
		AND NOT EXISTS(SELECT 1 FROM messages m WHERE m.media_id=a.id)
		AND NOT EXISTS(
			SELECT 1 FROM post_media pm JOIN posts p ON p.id=pm.post_id
			WHERE pm.media_id=a.id AND (p.deleted_at IS NULL OR p.deleted_at>=now()-interval '7 days'))
		AND NOT EXISTS(
			SELECT 1 FROM stories s WHERE s.media_id=a.id
			AND least(s.expires_at,s.deleted_at)>=now()-interval '7 days')
		AND CASE
			WHEN a.attached_at IS NULL THEN a.created_at<now()-interval '24 hours'
				AND NOT EXISTS(SELECT 1 FROM post_media pm WHERE pm.media_id=a.id)
				AND NOT EXISTS(SELECT 1 FROM stories s WHERE s.media_id=a.id)
			WHEN a.detached_at IS NOT NULL THEN a.detached_at<now()-interval '7 days'
			ELSE EXISTS(SELECT 1 FROM post_media pm WHERE pm.media_id=a.id)
				OR EXISTS(SELECT 1 FROM stories s WHERE s.media_id=a.id)
		END
`

// gcMedia claims one asset. A failing object deletion leaves the tombstone for retry.
func (m *mediaService) gcMedia(ctx context.Context, id uuid.UUID) (bool, error) {
	key, claimed, err := m.claimMedia(ctx, id)
	if err != nil || !claimed {
		return false, err
	}
	return true, m.gcRemove(ctx, key)
}

func (m *mediaService) claimMedia(ctx context.Context, id uuid.UUID) (string, bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	tx, err := m.db.Begin(ctx)
	if err != nil {
		return "", false, err
	}
	defer tx.Rollback(ctx)
	if err := guard(ctx, tx, true); err != nil {
		return "", false, err
	}

	var key string
	var tombstoned bool
	err = tx.QueryRow(ctx, "SELECT object_key,deleted_at IS NOT NULL FROM media_assets WHERE id=$1 FOR UPDATE", id).Scan(&key, &tombstoned)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	var eligible bool
	err = tx.QueryRow(ctx, "SELECT "+mediaGCEligible+" FROM media_assets a WHERE a.id=$1", id).Scan(&eligible)
	if err != nil || !eligible {
		return "", false, err
	}
	if !tombstoned {
		if _, err := tx.Exec(ctx, "UPDATE media_assets SET deleted_at=clock_timestamp() WHERE id=$1", id); err != nil {
			return "", false, err
		}
	}
	// An uncertain commit never authorizes object removal. A later run rechecks the row.
	if err := tx.Commit(ctx); err != nil {
		return "", false, err
	}
	return key, true, nil
}

func (m *mediaService) gcRemove(ctx context.Context, key string) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	err := m.store.RemoveObject(ctx, m.bucket, key, minio.RemoveObjectOptions{})
	if isMissingGCObject(err) {
		return nil
	}
	return err
}

func isMissingGCObject(err error) bool {
	switch minio.ToErrorResponse(err).Code {
	case "NoSuchKey", "NoSuchObject":
		return true
	default:
		return false
	}
}

const mediaGCPageSize = 32

type mediaGCCandidate struct {
	id       uuid.UUID
	eligible bool
}

// RunMediaGC reclaims eligible objects in the configured dedicated bucket until
// canceled. Retry state is the committed tombstone, so restart needs no queue.
func RunMediaGC(ctx context.Context, db *pgxpool.Pool, store *minio.Client, bucket string, logger *slog.Logger) {
	m := mediaService{accounts: accounts{db: db}, store: store, bucket: bucket}
	var after *uuid.UUID
	for ctx.Err() == nil {
		page, err := m.gcPage(ctx, after)
		delay := time.Second
		switch {
		case err != nil:
			logger.WarnContext(ctx, "media GC scan failed")
			delay = 15 * time.Second
		case len(page) == 0:
			after = nil
			delay = 10 * time.Minute
		default:
			for _, candidate := range page {
				if ctx.Err() != nil {
					return
				}
				if candidate.eligible {
					if _, err := m.gcMedia(ctx, candidate.id); err != nil {
						logger.WarnContext(ctx, "media GC claim or removal failed")
					}
				}
			}
			last := page[len(page)-1].id
			after = &last
		}
		timer := time.NewTimer(delay)
		select {
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
			return
		}
	}
}

func (m *mediaService) gcPage(ctx context.Context, after *uuid.UUID) ([]mediaGCCandidate, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	predicate := ""
	args := []any{mediaGCPageSize}
	if after != nil {
		predicate = " WHERE id>$2"
		args = append(args, *after)
	}
	// Bound the ID range before evaluating reference and hold checks.
	rows, err := m.db.Query(ctx, `
		WITH batch AS MATERIALIZED (
			SELECT id,created_at,attached_at,detached_at FROM media_assets
			`+predicate+` ORDER BY id LIMIT $1
		)
		SELECT a.id,`+mediaGCEligible+` FROM batch a ORDER BY a.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	page := make([]mediaGCCandidate, 0, mediaGCPageSize)
	for rows.Next() {
		var candidate mediaGCCandidate
		if err := rows.Scan(&candidate.id, &candidate.eligible); err != nil {
			return nil, err
		}
		page = append(page, candidate)
	}
	return page, rows.Err()
}

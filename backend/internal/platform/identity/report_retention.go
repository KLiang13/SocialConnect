package identity

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// RunEvidenceRetention clears expired evidence without changing report status or audit history.
func RunEvidenceRetention(ctx context.Context, db *pgxpool.Pool) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for ctx.Err() == nil {
		if err := expireReportEvidence(ctx, db); err != nil && ctx.Err() == nil {
			slog.Warn("report evidence retention failed")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func expireReportEvidence(ctx context.Context, db *pgxpool.Pool) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := guard(ctx, tx, true); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		WITH expired AS (
			SELECT r.id FROM reports r
			WHERE r.closed_at <= now()-interval '90 days'
			AND (r.target_snapshot IS NOT NULL OR EXISTS (
				SELECT 1 FROM report_media hold WHERE hold.report_id=r.id
			))
			ORDER BY r.closed_at,r.id LIMIT 50
		), redacted AS (
			UPDATE reports r SET target_snapshot=NULL
			FROM expired WHERE r.id=expired.id RETURNING r.id
		)
		DELETE FROM report_media hold USING redacted WHERE hold.report_id=redacted.id
	`)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

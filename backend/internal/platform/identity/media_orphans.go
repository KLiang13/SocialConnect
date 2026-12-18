package identity

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
)

const orphanPageSize = 32

// RunOrphanSweep scans the private media bucket for old object keys absent from PostgreSQL.
func RunOrphanSweep(ctx context.Context, db *pgxpool.Pool, store *minio.Client, bucket string) {
	svc := mediaService{accounts: accounts{db: db}, store: store, bucket: bucket}
	timer := time.NewTimer(30 * time.Second)
	defer timer.Stop()
	var cursor string
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		next, err := svc.sweepOrphanPage(ctx, cursor, time.Now().Add(-48*time.Hour))
		cursor = next
		wait := 30 * time.Second
		if err != nil {
			if ctx.Err() == nil {
				slog.Warn("orphan media sweep failed")
			}
			wait = time.Minute
		} else {
			if cursor == "" {
				wait = time.Hour
			}
		}
		timer.Reset(wait)
	}
}

func (m *mediaService) sweepOrphanPage(ctx context.Context, cursor string, cutoff time.Time) (string, error) {
	listCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	list := m.store.ListObjects(listCtx, m.bucket, minio.ListObjectsOptions{
		Recursive: true, StartAfter: cursor, MaxKeys: orphanPageSize,
	})
	objects := make([]minio.ObjectInfo, 0, orphanPageSize)
	var listErr error
	for item := range list {
		if len(objects) == orphanPageSize || listErr != nil {
			continue
		}
		if item.Err != nil {
			listErr = item.Err
			cancel()
			continue
		}
		objects = append(objects, item)
		if len(objects) == orphanPageSize {
			cancel()
		}
	}
	if listErr != nil {
		return cursor, listErr
	}
	var failed error
	for _, item := range objects {
		if item.LastModified.Before(cutoff) {
			failed = errors.Join(failed, m.removeOrphan(ctx, item.Key, cutoff))
		}
	}
	if len(objects) < orphanPageSize {
		return "", failed
	}
	return objects[len(objects)-1].Key, failed
}

func (m *mediaService) removeOrphan(ctx context.Context, key string, cutoff time.Time) error {
	id, err := uuid.Parse(key)
	if err != nil || id.String() != key {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	obj, err := m.store.StatObject(ctx, m.bucket, key, minio.StatObjectOptions{})
	if isMissingGCObject(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if obj.LastModified.IsZero() || !obj.LastModified.Before(cutoff) {
		return nil
	}
	tx, err := m.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := guard(ctx, tx, true); err != nil {
		return err
	}
	var registered bool
	err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM media_assets WHERE object_key=$1)", key).Scan(&registered)
	if err != nil || registered {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return m.gcRemove(ctx, key)
}

//go:build integration

package identity

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/minio/minio-go/v7"
)

func checkMediaOrphans(t *testing.T, ctx context.Context, svc *mediaService, owner uuid.UUID) {
	dangling, registered, foreign := uuid.NewString(), uuid.NewString(), "manual-fixture-object"
	for _, key := range []string{dangling, registered, foreign} {
		if _, err := svc.store.PutObject(ctx, svc.bucket, key, strings.NewReader("x"), 1, minio.PutObjectOptions{}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			deadline, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if err := svc.store.RemoveObject(deadline, svc.bucket, key, minio.RemoveObjectOptions{}); err != nil {
				t.Error(err)
			}
		})
	}
	_, err := svc.db.Exec(ctx, `INSERT INTO media_assets(owner_id,object_key,purpose,mime_type,bytes)
		VALUES($1,$2,'post','image/png',1)`, owner, registered)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := svc.sweepOrphanPage(ctx, "", time.Now().Add(-48*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.store.StatObject(ctx, svc.bucket, dangling, minio.StatObjectOptions{}); err != nil {
		t.Fatalf("recent object disappeared: %v", err)
	}

	// Advancing the test clock leaves real object metadata and bytes intact.
	cutoff := time.Now().Add(49 * time.Hour).Add(-48 * time.Hour)
	if _, err := svc.sweepOrphanPage(ctx, "", cutoff); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.store.StatObject(ctx, svc.bucket, dangling, minio.StatObjectOptions{}); !isMissingGCObject(err) {
		t.Fatalf("old unregistered object still exists: %v", err)
	}
	for _, key := range []string{registered, foreign} {
		if _, err := svc.store.StatObject(ctx, svc.bucket, key, minio.StatObjectOptions{}); err != nil {
			t.Fatalf("protected object disappeared: %v", err)
		}
	}
}

//go:build integration

package identity

import (
	"context"
	"log/slog"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

func TestMediaGCPostgresAndMinIO(t *testing.T) {
	if os.Getenv("SOCIALCONNECT_TEST_DISPOSABLE") != "1" {
		t.Fatal("requires explicitly disposable PostgreSQL and MinIO")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	db, err := pgxpool.New(ctx, os.Getenv("SOCIALCONNECT_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal("test PostgreSQL configuration failed")
	}
	defer db.Close()
	store, err := minio.New(os.Getenv("SOCIALCONNECT_TEST_MINIO_ENDPOINT"), &minio.Options{
		Creds: credentials.NewStaticV4(os.Getenv("SOCIALCONNECT_TEST_MINIO_USER"), os.Getenv("SOCIALCONNECT_TEST_MINIO_PASSWORD"), ""),
	})
	if err != nil {
		t.Fatal("test MinIO configuration failed")
	}
	bucket := "sc-gc-test-" + uuid.NewString()
	if err := store.MakeBucket(ctx, bucket, minio.MakeBucketOptions{}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 10*time.Second)
		defer stop()
		if err := store.RemoveBucket(cleanup, bucket); err != nil {
			t.Error(err)
		}
	})
	run := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner := uuid.New()
	username := "gc_" + strings.ReplaceAll(owner.String(), "-", "")[:24]
	run("INSERT INTO users(id,email,username,password_hash,display_name) VALUES($1,$2,$3,'fixture','GC fixture')", owner, username+"@example.invalid", username)
	gc := mediaService{accounts: accounts{db: db}, store: store, bucket: bucket}
	for _, test := range []struct {
		name                              string
		age                               time.Duration
		parent, hidden, held, wantDeleted bool
		failDelete                        bool
	}{
		{name: "fresh draft", age: time.Hour},
		{name: "stale draft", age: 25 * time.Hour, wantDeleted: true},
		{name: "retry after storage denied deletion", age: 25 * time.Hour, wantDeleted: true, failDelete: true},
		{name: "hidden post", age: 9 * 24 * time.Hour, parent: true, hidden: true},
		{name: "deleted post", age: 9 * 24 * time.Hour, parent: true, wantDeleted: true},
		{name: "held deleted post", age: 9 * 24 * time.Hour, parent: true, held: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			id, key := uuid.New(), uuid.NewString()
			if _, err := store.PutObject(ctx, bucket, key, strings.NewReader("x"), 1, minio.PutObjectOptions{}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
				defer stop()
				if err := store.RemoveObject(cleanup, bucket, key, minio.RemoveObjectOptions{}); err != nil {
					t.Error(err)
				}
			})
			created := time.Now().Add(-test.age)
			var attached *time.Time
			if test.parent {
				attached = &created
			}
			run("INSERT INTO media_assets(id,owner_id,object_key,purpose,mime_type,bytes,created_at,attached_at) VALUES($1,$2,$3,'post','image/png',1,$4,$5)",
				id, owner, key, created, attached)
			if test.parent {
				post := uuid.New()
				var deletedAt, hiddenAt *time.Time
				changed := created.Add(time.Hour)
				if test.hidden {
					hiddenAt = &changed
				} else {
					deletedAt = &changed
				}
				run("INSERT INTO posts(id,author_user_id,audience,deleted_at,moderation_hidden_at) VALUES($1,$2,'public',$3,$4)",
					post, owner, deletedAt, hiddenAt)
				run("INSERT INTO post_media(post_id,media_id,position) VALUES($1,$2,0)", post, id)
				if test.held {
					report := uuid.New()
					run("INSERT INTO reports(id,reporter_id,target_post_id,reason) VALUES($1,$2,$3,'spam')", report, owner, post)
					run("INSERT INTO report_media(report_id,media_id) VALUES($1,$2)", report, id)
				}
			}
			if test.failDelete {
				refused, err := minio.New(os.Getenv("SOCIALCONNECT_TEST_MINIO_ENDPOINT"), &minio.Options{
					Creds: credentials.NewStaticV4("invalid-fixture-key", "invalid-fixture-password", ""),
				})
				if err != nil {
					t.Fatal(err)
				}
				first := mediaService{accounts: accounts{db: db}, store: refused, bucket: bucket}
				claimed, err := first.gcMedia(ctx, id)
				if !claimed || err == nil {
					t.Fatalf("expected tombstone followed by rejected DELETE, claimed=%v, err=%v", claimed, err)
				}
				var tombstoned bool
				if err := db.QueryRow(ctx, "SELECT deleted_at IS NOT NULL FROM media_assets WHERE id=$1", id).Scan(&tombstoned); err != nil || !tombstoned {
					t.Fatalf("expected durable tombstone after rejected DELETE, tombstoned=%v, err=%v", tombstoned, err)
				}
				if _, err := store.StatObject(ctx, bucket, key, minio.StatObjectOptions{}); err != nil {
					t.Fatalf("object should remain until the retry: %v", err)
				}
			}
			candidates, err := gc.gcPage(ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, candidate := range candidates {
				if candidate.id == id {
					found = true
					if candidate.eligible != test.wantDeleted {
						t.Fatalf("GC scan eligibility=%v, want %v", candidate.eligible, test.wantDeleted)
					}
				}
			}
			if !found {
				t.Fatal("GC scan did not visit the fixture")
			}
			for attempt := 0; attempt < 2; attempt++ {
				deleted, err := gc.gcMedia(ctx, id)
				if err != nil || deleted != test.wantDeleted {
					t.Fatalf("GC attempt %d: deleted=%v, err=%v", attempt, deleted, err)
				}
			}
			var tombstone bool
			if err := db.QueryRow(ctx, "SELECT deleted_at IS NOT NULL FROM media_assets WHERE id=$1", id).Scan(&tombstone); err != nil || tombstone != test.wantDeleted {
				t.Fatalf("tombstone=%v, err=%v", tombstone, err)
			}
			_, err = store.StatObject(ctx, bucket, key, minio.StatObjectOptions{})
			if (test.wantDeleted && !isMissingGCObject(err)) || (!test.wantDeleted && err != nil) {
				t.Fatalf("unexpected object state: %v", err)
			}
		})
	}

	t.Run("orphan sweep honors age and registered keys", func(t *testing.T) {
		checkMediaOrphans(t, ctx, &gc, owner)
	})

	t.Run("attach wins against GC claim", func(t *testing.T) {
		id, key, post := uuid.New(), uuid.NewString(), uuid.New()
		if _, err := store.PutObject(ctx, bucket, key, strings.NewReader("x"), 1, minio.PutObjectOptions{}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = store.RemoveObject(context.Background(), bucket, key, minio.RemoveObjectOptions{}) })
		run("INSERT INTO media_assets(id,owner_id,object_key,purpose,mime_type,bytes,created_at) VALUES($1,$2,$3,'post','image/png',1,now()-interval '25 hours')", id, owner, key)
		tx, err := db.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		if err := guard(ctx, tx, false); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, "SELECT id FROM media_assets WHERE id=$1 FOR UPDATE", id); err != nil {
			t.Fatal(err)
		}
		started := make(chan struct{})
		type result struct {
			claimed bool
			err     error
		}
		done := make(chan result, 1)
		go func() { close(started); claimed, err := gc.gcMedia(ctx, id); done <- result{claimed, err} }()
		<-started
		blocked := false
		for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
			var waiting int
			if err := db.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity
				WHERE wait_event_type='Lock' AND query LIKE '%request policy guard%'`).Scan(&waiting); err != nil {
				t.Fatal(err)
			}
			if waiting > 0 {
				blocked = true
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		if !blocked {
			t.Fatal("GC never reached the policy guard barrier")
		}
		if _, err := tx.Exec(ctx, "INSERT INTO posts(id,author_user_id,audience) VALUES($1,$2,'public')", post, owner); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, "INSERT INTO post_media(post_id,media_id,position) VALUES($1,$2,0)", post, id); err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec(ctx, "UPDATE media_assets SET attached_at=now() WHERE id=$1 AND deleted_at IS NULL", id); err != nil {
			t.Fatal(err)
		}
		if err := tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		select {
		case outcome := <-done:
			if outcome.err != nil || outcome.claimed {
				t.Fatalf("GC claimed attached media: %+v", outcome)
			}
		case <-time.After(10 * time.Second):
			t.Fatal("GC did not finish after attach commit")
		}
		if _, err := store.StatObject(ctx, bucket, key, minio.StatObjectOptions{}); err != nil {
			t.Fatal("attached object was removed", err)
		}
	})

	t.Run("GC claim wins and tombstone survives restart", func(t *testing.T) {
		id, key := uuid.New(), uuid.NewString()
		if _, err := store.PutObject(ctx, bucket, key, strings.NewReader("x"), 1, minio.PutObjectOptions{}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = store.RemoveObject(context.Background(), bucket, key, minio.RemoveObjectOptions{}) })
		run("INSERT INTO media_assets(id,owner_id,object_key,purpose,mime_type,bytes,created_at) VALUES($1,$2,$3,'post','image/png',1,now()-interval '25 hours')", id, owner, key)
		claimedKey, claimed, err := gc.claimMedia(ctx, id)
		if err != nil || !claimed || claimedKey != key {
			t.Fatalf("claim failed: claimed=%v err=%v", claimed, err)
		}
		// A crash here leaves a committed tombstone and the MinIO object.
		if _, err := store.StatObject(ctx, bucket, key, minio.StatObjectOptions{}); err != nil {
			t.Fatal(err)
		}
		tag, err := db.Exec(ctx, "UPDATE media_assets SET attached_at=now() WHERE id=$1 AND deleted_at IS NULL", id)
		if err != nil || tag.RowsAffected() != 0 {
			t.Fatalf("attach after tombstone: rows=%d err=%v", tag.RowsAffected(), err)
		}
		restarted := mediaService{accounts: accounts{db: db}, store: store, bucket: bucket}
		for attempt := 0; attempt < 2; attempt++ {
			if done, err := restarted.gcMedia(ctx, id); err != nil || !done {
				t.Fatalf("restart attempt %d: done=%v err=%v", attempt, done, err)
			}
		}
		if _, err := store.StatObject(ctx, bucket, key, minio.StatObjectOptions{}); !isMissingGCObject(err) {
			t.Fatalf("tombstoned object survived restart: %v", err)
		}
	})

	t.Run("report retention preserves metadata and audit", func(t *testing.T) {
		post, asset := uuid.New(), uuid.New()
		run("INSERT INTO posts(id,author_user_id,audience) VALUES($1,$2,'public')", post, owner)
		run("INSERT INTO media_assets(id,owner_id,object_key,purpose,mime_type,bytes) VALUES($1,$2,$3,'post','image/png',1)",
			asset, owner, uuid.NewString())
		expired, recent, open := uuid.New(), uuid.New(), uuid.New()
		run(`INSERT INTO reports(id,reporter_id,target_post_id,reason,status,created_at,closed_at,target_snapshot) VALUES
			($1,$4,$5,'spam','resolved',now()-interval '120 days',now()-interval '91 days','{"body":"expired"}'),
			($2,$4,$5,'spam','resolved',now()-interval '120 days',now()-interval '20 days','{"body":"recent"}'),
			($3,$4,$5,'spam','open',now()-interval '120 days',NULL,'{"body":"open"}')`, expired, recent, open, owner, post)
		for _, report := range []uuid.UUID{expired, recent, open} {
			run("INSERT INTO report_media(report_id,media_id) VALUES($1,$2)", report, asset)
		}
		run("INSERT INTO moderation_actions(report_id,admin_id,action,reason) VALUES($1,$2,'resolve','fixture')", expired, owner)
		for attempt := 0; attempt < 2; attempt++ {
			if err := expireReportEvidence(ctx, db); err != nil {
				t.Fatal(err)
			}
		}
		for _, report := range []uuid.UUID{expired, recent, open} {
			var hasSnapshot, held bool
			err := db.QueryRow(ctx, `SELECT target_snapshot IS NOT NULL,
				EXISTS(SELECT 1 FROM report_media WHERE report_id=reports.id) FROM reports WHERE id=$1`, report).Scan(&hasSnapshot, &held)
			if shouldRetain := report != expired; err != nil || hasSnapshot != shouldRetain || held != shouldRetain {
				t.Fatalf("unexpected snapshot or hold for %s: snapshot=%v hold=%v err=%v", report, hasSnapshot, held, err)
			}
		}
		var retained bool
		err := db.QueryRow(ctx, `SELECT status='resolved' AND closed_at IS NOT NULL
			AND EXISTS(SELECT 1 FROM moderation_actions WHERE report_id=reports.id)
			FROM reports WHERE id=$1`, expired).Scan(&retained)
		if err != nil || !retained {
			t.Fatalf("expired report metadata or audit was lost: %v", err)
		}
	})

	t.Run("runtime worker reclaims stale draft and stops", func(t *testing.T) {
		id, key := uuid.New(), uuid.NewString()
		if _, err := store.PutObject(ctx, bucket, key, strings.NewReader("x"), 1, minio.PutObjectOptions{}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if err := store.RemoveObject(cleanup, bucket, key, minio.RemoveObjectOptions{}); err != nil {
				t.Error(err)
			}
		})
		run(`INSERT INTO media_assets(id,owner_id,object_key,purpose,mime_type,bytes,created_at)
			VALUES($1,$2,$3,'post','image/png',1,now()-interval '25 hours')`, id, owner, key)

		workerCtx, stop := context.WithCancel(ctx)
		done := make(chan struct{})
		go func() {
			defer close(done)
			RunMediaGC(workerCtx, db, store, bucket, slog.Default())
		}()
		defer func() {
			stop()
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Error("media worker did not stop")
			}
		}()
		for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); {
			var tombstoned bool
			err := db.QueryRow(ctx, "SELECT deleted_at IS NOT NULL FROM media_assets WHERE id=$1", id).Scan(&tombstoned)
			if err != nil {
				t.Fatal(err)
			}
			if tombstoned {
				if _, err := store.StatObject(ctx, bucket, key, minio.StatObjectOptions{}); isMissingGCObject(err) {
					return
				}
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatal("media worker did not mark and remove the stale draft")
	})
}

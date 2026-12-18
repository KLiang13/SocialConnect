// Package deps connects the server to its foundation services.
package deps

import (
	"context"
	"errors"
	"net"
	"net/url"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"github.com/redis/go-redis/v9"
	"socialconnect/internal/platform/httpx"
)

// Open registers live probes. Unconfigured services remain unavailable.
func Open(ctx context.Context) (map[string]httpx.Probe, func()) {
	probes := make(map[string]httpx.Probe)
	closeRedis := func() {}
	if dsn := os.Getenv("DATABASE_URL"); dsn != "" {
		probes["postgres"] = func(ctx context.Context) error {
			conn, err := pgx.Connect(ctx, dsn)
			if err != nil {
				return err
			}
			defer conn.Close(ctx)
			var applied bool
			err = conn.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM sc_schema_migrations WHERE version = 1)").Scan(&applied)
			if err == nil && !applied {
				return errors.New("baseline migration is missing")
			}
			return err
		}
	}
	if raw := os.Getenv("REDIS_URL"); raw != "" {
		if opts, err := redis.ParseURL(raw); err == nil {
			opts.ContextTimeoutEnabled = true
			opts.MaxRetries = -1
			client := redis.NewClient(opts)
			closeRedis = func() { _ = client.Close() }
			probes["redis"] = func(ctx context.Context) error { return client.Ping(ctx).Err() }
		}
	}
	store, bucket := MediaStore()
	if store != nil {
		probes["minio"] = func(ctx context.Context) error { return privateBucket(ctx, store, bucket) }
		go initializeBucket(ctx, store, bucket)
	}
	return probes, closeRedis
}

func MediaStore() (*minio.Client, string) {
	endpoint, err := url.Parse(os.Getenv("MINIO_ENDPOINT"))
	bucket := os.Getenv("MINIO_BUCKET")
	key, secret := os.Getenv("MINIO_ACCESS_KEY"), os.Getenv("MINIO_SECRET_KEY")
	if err != nil || endpoint.Host == "" || (endpoint.Scheme != "http" && endpoint.Scheme != "https") || bucket == "" || key == "" || secret == "" {
		return nil, bucket
	}
	secure := endpoint.Scheme == "https"
	transport, err := minio.DefaultTransport(secure)
	if err != nil {
		return nil, bucket
	}
	// Fail promptly when storage is down without limiting the duration of
	// a healthy transfer. The upload handler owns the overall body deadline.
	transport.DialContext = (&net.Dialer{Timeout: 2 * time.Second, KeepAlive: 30 * time.Second}).DialContext
	transport.TLSHandshakeTimeout = 2 * time.Second
	transport.ResponseHeaderTimeout = 3 * time.Second
	client, err := minio.New(endpoint.Host, &minio.Options{
		Creds: credentials.NewStaticV4(key, secret, ""), Secure: secure,
		Transport: transport, MaxRetries: 2,
	})
	if err != nil {
		return nil, bucket
	}
	return client, bucket
}

func initializeBucket(ctx context.Context, client *minio.Client, bucket string) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		attempt, cancel := context.WithTimeout(ctx, 2*time.Second)
		exists, err := client.BucketExists(attempt, bucket)
		if err == nil && !exists {
			err = client.MakeBucket(attempt, bucket, minio.MakeBucketOptions{})
		}
		cancel()
		if err == nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func privateBucket(ctx context.Context, client *minio.Client, bucket string) error {
	policy, err := client.GetBucketPolicy(ctx, bucket)
	if err != nil {
		return err
	}
	if policy != "" {
		return errors.New("expected a bucket without an anonymous access policy")
	}
	return nil
}

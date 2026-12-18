package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"

	"socialconnect/internal/platform/deps"
	"socialconnect/internal/platform/httpx"
	"socialconnect/internal/platform/identity"
	"socialconnect/internal/platform/outbox"
)

func main() {
	mux := http.NewServeMux()
	hub := outbox.NewHub()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	probes, closeDependencies := deps.Open(ctx)
	defer closeDependencies()
	if dsn := os.Getenv("DATABASE_URL"); dsn != "" {
		if pool, err := pgxpool.New(ctx, dsn); err == nil {
			defer pool.Close()
			tokens, tokenErr := identity.NewTokens([]byte(os.Getenv("SESSION_HMAC_KEY")))
			if origin := os.Getenv("PUBLIC_ORIGIN"); tokenErr == nil && origin != "" {
				identity.RegisterCSRF(mux, pool, tokens, origin)
				var limiter *redis.Client
				if redisURL := os.Getenv("REDIS_URL"); redisURL != "" {
					if options, err := redis.ParseURL(redisURL); err == nil {
						options.ContextTimeoutEnabled = true
						options.MaxRetries = -1
						limiter = redis.NewClient(options)
						defer limiter.Close()
					}
				}
				identity.RegisterRealtime(mux, pool, limiter, tokens, origin, hub)
				store, bucket := deps.MediaStore()
				identity.RegisterAccounts(mux, pool, limiter, tokens, origin, os.Getenv("TRUST_CADDY_CLIENT_IP") == "true", store, bucket)
				if store != nil {
					mediaDone := make(chan struct{}, 2)
					go func() {
						defer func() { mediaDone <- struct{}{} }()
						identity.RunMediaGC(ctx, pool, store, bucket, slog.Default())
					}()
					go func() {
						defer func() { mediaDone <- struct{}{} }()
						identity.RunOrphanSweep(ctx, pool, store, bucket)
					}()
					defer func() {
						stop()
						<-mediaDone
						<-mediaDone
					}()
				}
			}
			worker := outbox.New(pool, hub.Dispatcher(identity.ContentNoticeVisible, identity.ChatEventVisible))
			workerDone := make(chan struct{})
			retentionDone := make(chan struct{})
			go func() {
				defer close(workerDone)
				worker.Run(ctx)
			}()
			go func() {
				defer close(retentionDone)
				identity.RunEvidenceRetention(ctx, pool)
			}()
			defer func() {
				stop()
				<-workerDone
				<-retentionDone
			}()
			probes["outbox"] = worker.Ready
		}
	}
	httpx.Health{Probes: probes}.Register(mux)
	addr := os.Getenv("LISTEN_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8080"
	}
	srv := &http.Server{Addr: addr, Handler: identity.PolicyInvalidations(mux, hub), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 1 << 20}
	errCh := make(chan error, 1)
	go func() { slog.Info("starter listening", "addr", addr); errCh <- srv.ListenAndServe() }()
	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server failed")
			os.Exit(1)
		}
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdown); err != nil {
			slog.Error("shutdown failed")
			os.Exit(1)
		}
	}
}

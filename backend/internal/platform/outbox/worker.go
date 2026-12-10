// Package outbox polls durable delivery intents and exposes worker health.
package outbox

import (
	"context"
	"errors"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Message struct {
	ID, Recipient, Kind string
	Payload             []byte
}

// Dispatch must authorize the source and recipient before publishing to the
// local hub. It must not perform external network I/O under the worker lock.
type Dispatch func(context.Context, pgx.Tx, Message) error

type Worker struct {
	db       *pgxpool.Pool
	dispatch Dispatch
	lastOK   atomic.Int64
}

func New(db *pgxpool.Pool, dispatch Dispatch) *Worker {
	return &Worker{db: db, dispatch: dispatch}
}

func (w *Worker) Run(ctx context.Context) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for ctx.Err() == nil {
		poll, cancel := context.WithTimeout(ctx, 3*time.Second)
		err := w.poll(poll)
		cancel()
		if err == nil {
			w.lastOK.Store(time.Now().UnixNano())
		} else {
			w.lastOK.Store(0)
		}
		select {
		case <-ticker.C:
		case <-ctx.Done():
			return
		}
	}
}

func (w *Worker) Ready(ctx context.Context) error {
	last := w.lastOK.Load()
	if last == 0 || time.Since(time.Unix(0, last)) > 4*time.Second {
		return errors.New("outbox worker is not polling")
	}
	var blocked bool
	err := w.db.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM outbox_events WHERE delivered_at IS NULL
		AND (attempts >= 10 OR created_at < now() - interval '60 seconds')
	)`).Scan(&blocked)
	if err == nil && blocked {
		return errors.New("outbox backlog is unhealthy")
	}
	return err
}

func (w *Worker) poll(ctx context.Context) error {
	tx, err := w.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock_shared(742601,1)"); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT e.id::text, e.recipient_id::text, e.kind, e.payload, u.status
		FROM outbox_events e JOIN users u ON u.id = e.recipient_id
		WHERE e.delivered_at IS NULL AND e.attempts < 10 AND e.available_at <= now()
		ORDER BY e.available_at, e.created_at, e.id LIMIT 16 FOR UPDATE OF e SKIP LOCKED`)
	if err != nil {
		return err
	}
	type entry struct {
		message Message
		status  string
	}
	var batch []entry
	for rows.Next() {
		var item entry
		m := &item.message
		if err := rows.Scan(&m.ID, &m.Recipient, &m.Kind, &m.Payload, &item.status); err != nil {
			rows.Close()
			return err
		}
		batch = append(batch, item)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, item := range batch {
		err := w.complete(ctx, tx, item.message, item.status)
		if err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (w *Worker) complete(ctx context.Context, tx pgx.Tx, msg Message, status string) error {
	if status != "active" || (w.dispatch != nil && w.dispatch(ctx, tx, msg) == nil) {
		_, err := tx.Exec(ctx, "UPDATE outbox_events SET delivered_at = now(), last_error = NULL WHERE id = $1", msg.ID)
		return err
	}
	// With no registered event handler, preserve the event for retry and operator review.
	_, err := tx.Exec(ctx, `UPDATE outbox_events
		SET attempts = attempts + 1, last_error = 'dispatch_unavailable',
		available_at = now() + least(60, 1 << least(attempts, 6)) * interval '1 second'
		WHERE id = $1`, msg.ID)
	return err
}

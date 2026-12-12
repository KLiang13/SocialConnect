package identity

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"socialconnect/internal/platform/outbox"
)

func RegisterRealtime(mux *http.ServeMux, db *pgxpool.Pool, cache *redis.Client, tokens Tokens, origin string, hub *outbox.Hub) {
	mux.HandleFunc("GET /ws", func(w http.ResponseWriter, r *http.Request) {
		prepare(w)
		if r.URL.RawQuery != "" {
			writeError(w, 400, "INVALID_REQUEST", "Yêu cầu không hợp lệ")
			return
		}
		if r.Header.Get("Origin") != origin {
			writeError(w, 403, "FORBIDDEN", "Nguồn yêu cầu không hợp lệ")
			return
		}
		cookie, err := r.Cookie("sc_session")
		if err != nil {
			writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
			return
		}
		digest, err := tokens.SessionDigest(cookie.Value)
		if err != nil {
			writeError(w, 401, "AUTH_REQUIRED", "Cần đăng nhập")
			return
		}
		viewer, ok := loadViewer(w, r, db, digest)
		if !ok {
			return
		}
		events, unsubscribe, ok := hub.Subscribe(viewer.String())
		if !ok {
			w.Header().Set("Retry-After", "25")
			writeError(w, 429, "RATE_LIMITED", "Có quá nhiều kết nối")
			return
		}
		defer unsubscribe()
		upgrader := websocket.Upgrader{HandshakeTimeout: 5 * time.Second, CheckOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == origin }}
		socket, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer socket.Close()
		socket.SetReadLimit(4096)
		_ = socket.SetReadDeadline(time.Now().Add(60 * time.Second))
		socket.SetPongHandler(func(string) error { return socket.SetReadDeadline(time.Now().Add(60 * time.Second)) })
		closed := make(chan struct{})
		commands := make(chan liveCommand, 8)
		go func() {
			defer close(closed)
			for {
				kind, data, err := socket.ReadMessage()
				if err != nil {
					return
				}
				if kind == websocket.TextMessage {
					if command, ok := parseLiveCommand(data); ok {
						select {
						case commands <- command:
						default:
							return
						}
					}
				}
			}
		}()
		write := func(kind, id string, payload any) error {
			_ = socket.SetWriteDeadline(time.Now().Add(3 * time.Second))
			return socket.WriteJSON(map[string]any{"type": kind, "eventId": id, "at": time.Now().UTC(), "data": payload})
		}
		valid := func(ctx context.Context) bool {
			var current uuid.UUID
			return db.QueryRow(ctx, "SELECT u.id"+activeSession, digest).Scan(&current) == nil && current == viewer
		}
		if write("ready", uuid.NewString(), map[string]string{}) != nil {
			return
		}
		heartbeat := time.NewTicker(25 * time.Second)
		defer heartbeat.Stop()
		presenceTick := time.NewTicker(5 * time.Second)
		defer presenceTick.Stop()
		var watched []uuid.UUID
		sentPresence := make(map[uuid.UUID]bool)
		touchPresence(r.Context(), cache, viewer)
		sendPresence := func() bool {
			if len(watched) == 0 || cache == nil {
				return true
			}
			ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			current := visiblePresence(ctx, db, cache, digest, watched)
			for id, online := range current {
				if old, exists := sentPresence[id]; !exists || old != online {
					if write("presence.changed", uuid.NewString(), map[string]any{"userId": id, "online": online}) != nil {
						return false
					}
				}
			}
			sentPresence = current
			return true
		}
		for {
			select {
			case <-closed:
				return
			case <-r.Context().Done():
				return
			case command := <-commands:
				ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
				ok := valid(ctx)
				if ok && command.kind == "typing.set" {
					publishTyping(ctx, db, cache, hub, digest, viewer, command)
				}
				cancel()
				if !ok {
					_ = write("session.revoked", uuid.NewString(), map[string]string{})
					return
				}
				if command.kind == "presence.subscribe" {
					watched, sentPresence = command.users, make(map[uuid.UUID]bool)
					if !sendPresence() {
						return
					}
				}
			case <-presenceTick.C:
				if !sendPresence() {
					return
				}
			case <-heartbeat.C:
				ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
				ok := valid(ctx)
				cancel()
				if !ok {
					_ = write("session.revoked", uuid.NewString(), map[string]string{})
					return
				}
				touchPresence(r.Context(), cache, viewer)
				if socket.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
					return
				}
			case event, ok := <-events:
				if !ok {
					return
				}
				ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
				ok = valid(ctx)
				if !ok {
					cancel()
					_ = write("session.revoked", uuid.NewString(), map[string]string{})
					return
				}
				payload := map[string]string{}
				if event.Type == "typing.changed" {
					update := liveTyping(ctx, db, cache, digest, event.Raw)
					cancel()
					if update != nil && write(event.Type, event.EventID, update) != nil {
						return
					}
					continue
				}
				if event.Type == "access.changed" {
					// The client must rebuild its subscriptions from freshly authorized data.
					watched, sentPresence = nil, make(map[uuid.UUID]bool)
				}
				if event.Type == "notification.changed" {
					id, err := uuid.Parse(event.NotificationID)
					if err != nil {
						cancel()
						continue
					}
					allowed, err := liveNotice(ctx, db, digest, id)
					if err != nil || !allowed {
						cancel()
						continue
					}
					payload["notificationId"] = id.String()
				} else if event.Type == "message.created" || event.Type == "receipt.changed" || event.Type == "conversation.changed" {
					tx, err := db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
					if err != nil {
						cancel()
						continue
					}
					fields, visible, err := ChatEventVisible(ctx, tx, event.Type, viewer.String(), event.Raw)
					_ = tx.Rollback(ctx)
					if err != nil || !visible {
						cancel()
						continue
					}
					payload = fields
				}
				cancel()
				if write(event.Type, event.EventID, payload) != nil {
					return
				}
			}
		}
	})
}

func liveNotice(ctx context.Context, db *pgxpool.Pool, digest []byte, id uuid.UUID) (bool, error) {
	var ok bool
	err := db.QueryRow(ctx, viewerCTE+" SELECT EXISTS(SELECT 1 FROM "+noticeFrom+
		" JOIN viewer ON viewer.id=v.id WHERE n.id=$2 AND "+noticeVisible()+")", digest, id).Scan(&ok)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return ok, err
}

// PolicyInvalidations wraps only operations whose successful commit changes access.
func PolicyInvalidations(next http.Handler, hub *outbox.Hub) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !changesAccess(r.Method, r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		result := &responseStatus{ResponseWriter: w}
		next.ServeHTTP(result, r)
		if result.code >= 200 && result.code < 300 {
			hub.AccessChanged()
		}
	})
}

type responseStatus struct {
	http.ResponseWriter
	code int
}

func (w *responseStatus) WriteHeader(code int) {
	if w.code == 0 {
		w.code = code
		w.ResponseWriter.WriteHeader(code)
	}
}
func (w *responseStatus) Write(body []byte) (int, error) {
	if w.code == 0 {
		w.WriteHeader(200)
	}
	return w.ResponseWriter.Write(body)
}

func changesAccess(method, path string) bool {
	if method == "GET" || method == "HEAD" {
		return false
	}
	path = strings.TrimPrefix(path, "/api/v1")
	if strings.HasPrefix(path, "/admin/reports/") || strings.HasPrefix(path, "/groups/") || strings.HasPrefix(path, "/pages/") {
		return true
	}
	if strings.HasPrefix(path, "/friends/") || strings.HasPrefix(path, "/blocks/") || strings.HasPrefix(path, "/follows/") {
		return true
	}
	if strings.HasPrefix(path, "/auth/logout") || path == "/auth/password" || strings.HasPrefix(path, "/auth/sessions/") {
		return true
	}
	if strings.HasPrefix(path, "/stories/") && method == "DELETE" {
		return true
	}
	if strings.HasPrefix(path, "/conversations/") && strings.Contains(path, "/members") {
		return true
	}
	if path == "/me" && method == "PATCH" {
		return true
	}
	return (strings.HasPrefix(path, "/posts/") && strings.Count(path, "/") == 2 && (method == "PATCH" || method == "DELETE")) ||
		(strings.HasPrefix(path, "/comments/") && strings.Count(path, "/") == 2 && method == "DELETE")
}

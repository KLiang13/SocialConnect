package outbox

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Hub carries privacy-checked invalidations to local consumers. Notification
// records remain in PostgreSQL when no consumer is connected.
type Hub struct {
	mu              sync.Mutex
	subscribers     map[string]map[chan Event]struct{}
	accessScheduled bool
}

type Event struct {
	Type           string
	EventID        string
	NotificationID string
	Raw            []byte
	Data           map[string]string
}

func NewHub() *Hub {
	return &Hub{subscribers: make(map[string]map[chan Event]struct{})}
}

func (h *Hub) Subscribe(recipient string) (<-chan Event, func(), bool) {
	queue := make(chan Event, 32)
	h.mu.Lock()
	if len(h.subscribers[recipient]) >= 5 {
		h.mu.Unlock()
		return nil, nil, false
	}
	if h.subscribers[recipient] == nil {
		h.subscribers[recipient] = make(map[chan Event]struct{})
	}
	h.subscribers[recipient][queue] = struct{}{}
	h.mu.Unlock()
	return queue, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if _, ok := h.subscribers[recipient][queue]; ok {
			delete(h.subscribers[recipient], queue)
			close(queue)
			if len(h.subscribers[recipient]) == 0 {
				delete(h.subscribers, recipient)
			}
		}
	}, true
}

func (h *Hub) publish(recipient string, event Event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for queue := range h.subscribers[recipient] {
		select {
		case queue <- event:
		default:
			delete(h.subscribers[recipient], queue)
			close(queue)
		}
	}
	if len(h.subscribers[recipient]) == 0 {
		delete(h.subscribers, recipient)
	}
}

// Typing queues an ephemeral event. The socket rechecks authorization before emission.
func (h *Hub) Typing(recipient string, raw []byte) {
	h.publish(recipient, Event{Type: "typing.changed", EventID: uuid.NewString(), Raw: raw})
}

type ContentPolicy func(context.Context, pgx.Tx, uuid.UUID, string) (bool, error)

type ChatPolicy func(context.Context, pgx.Tx, string, string, []byte) (map[string]string, bool, error)

func (h *Hub) Dispatcher(content ContentPolicy, chat ChatPolicy) Dispatch {
	return func(ctx context.Context, tx pgx.Tx, msg Message) error {
		if chat != nil && (msg.Kind == "message.created" || msg.Kind == "receipt.changed" || msg.Kind == "conversation.changed") {
			data, visible, err := chat(ctx, tx, msg.Kind, msg.Recipient, msg.Payload)
			if err == nil && visible {
				h.publish(msg.Recipient, Event{Type: msg.Kind, EventID: msg.ID, Raw: msg.Payload, Data: data})
			}
			return err
		}
		return h.dispatch(ctx, tx, msg, content)
	}
}

func (h *Hub) dispatch(ctx context.Context, tx pgx.Tx, msg Message, content ContentPolicy) error {
	if msg.Kind != "notification.changed" {
		return errors.New("unsupported event")
	}
	var payload struct {
		NotificationID string `json:"notificationId"`
	}
	if json.Unmarshal(msg.Payload, &payload) != nil {
		return errors.New("bad event payload")
	}
	nid, err := uuid.Parse(payload.NotificationID)
	if err != nil {
		return errors.New("bad notification id")
	}
	var visible bool
	var kind string
	err = tx.QueryRow(ctx, `SELECT n.kind, EXISTS(SELECT 1 FROM friendships f
		JOIN users a ON a.id=n.actor_id AND a.status='active'
		WHERE f.user_low=least(n.actor_id,n.recipient_id) AND f.user_high=greatest(n.actor_id,n.recipient_id)
		AND f.occurrence_id=n.source_occurrence_id
		AND ((n.kind='friend_request' AND f.status='pending' AND f.requested_by=n.actor_id)
			OR (n.kind='friend_accept' AND f.status='accepted' AND f.requested_by=n.recipient_id))
		AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=n.actor_id AND b.blocked_id=n.recipient_id)
			OR (b.blocker_id=n.recipient_id AND b.blocked_id=n.actor_id)))
		FROM notifications n WHERE n.id=$1 AND n.recipient_id=$2`, nid, msg.Recipient).Scan(&kind, &visible)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil // The exact source no longer exists.
	}
	if err != nil {
		return err
	}
	if kind != "friend_request" && kind != "friend_accept" {
		if content == nil {
			return errors.New("notification kind not registered")
		}
		visible, err = content(ctx, tx, nid, msg.Recipient)
		if err != nil {
			return err
		}
	}
	if visible {
		h.publish(msg.Recipient, Event{Type: "notification.changed", EventID: msg.ID, NotificationID: nid.String()})
	}
	return nil
}

// AccessChanged coalesces policy invalidation without identifying a target.
func (h *Hub) AccessChanged() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.accessScheduled {
		return
	}
	h.accessScheduled = true
	time.AfterFunc(250*time.Millisecond, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.accessScheduled = false
		event := Event{Type: "access.changed", EventID: uuid.NewString()}
		for user, queues := range h.subscribers {
			for queue := range queues {
				select {
				case queue <- event:
				default:
					delete(queues, queue)
					close(queue)
				}
			}
			if len(queues) == 0 {
				delete(h.subscribers, user)
			}
		}
	})
}

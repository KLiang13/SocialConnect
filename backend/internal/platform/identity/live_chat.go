package identity

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"socialconnect/internal/platform/outbox"
)

type liveCommand struct {
	kind   string
	chat   uuid.UUID
	typing bool
	users  []uuid.UUID
}

type typingUpdate struct {
	Chat   uuid.UUID `json:"conversationId"`
	User   uuid.UUID `json:"userId"`
	Typing bool      `json:"typing"`
}

func parseLiveCommand(raw []byte) (liveCommand, bool) {
	var envelope struct {
		Type string                     `json:"type"`
		Data map[string]json.RawMessage `json:"data"`
	}
	if json.Unmarshal(raw, &envelope) != nil {
		return liveCommand{}, false
	}
	command := liveCommand{kind: envelope.Type}
	switch envelope.Type {
	case "typing.set":
		var typing *bool
		if len(envelope.Data) != 2 ||
			json.Unmarshal(envelope.Data["conversationId"], &command.chat) != nil || command.chat == uuid.Nil ||
			json.Unmarshal(envelope.Data["typing"], &typing) != nil || typing == nil {
			return liveCommand{}, false
		}
		command.typing = *typing
	case "presence.subscribe":
		if len(envelope.Data) != 1 || json.Unmarshal(envelope.Data["userIds"], &command.users) != nil ||
			command.users == nil || len(command.users) > 100 {
			return liveCommand{}, false
		}
		seen := make(map[uuid.UUID]bool, len(command.users))
		for _, id := range command.users {
			if id == uuid.Nil || seen[id] {
				return liveCommand{}, false
			}
			seen[id] = true
		}
	default:
		return liveCommand{}, false
	}
	return command, true
}

func touchPresence(parent context.Context, cache *redis.Client, viewer uuid.UUID) {
	if cache == nil {
		return
	}
	ctx, cancel := context.WithTimeout(parent, time.Second)
	defer cancel()
	_ = cache.Set(ctx, "sc:online:"+viewer.String(), "1", 60*time.Second).Err()
}

func visiblePresence(ctx context.Context, db *pgxpool.Pool, cache *redis.Client, digest []byte, watched []uuid.UUID) map[uuid.UUID]bool {
	rows, err := db.Query(ctx, viewerCTE+` SELECT u.id FROM viewer v CROSS JOIN users u
	WHERE u.id=ANY($2::uuid[]) AND u.id<>v.id AND `+profileVisible+` AND (
		EXISTS(SELECT 1 FROM friendships f WHERE f.user_low=least(v.id,u.id)
			AND f.user_high=greatest(v.id,u.id) AND f.status='accepted')
		OR EXISTS(SELECT 1 FROM conversation_members own
			JOIN conversations c ON c.id=own.conversation_id AND c.archived_at IS NULL
			JOIN conversation_members peer ON peer.conversation_id=c.id AND peer.user_id=u.id AND peer.left_at IS NULL
			WHERE own.user_id=v.id AND own.left_at IS NULL AND (c.kind='group' OR
			(c.direct_low=least(v.id,u.id) AND c.direct_high=greatest(v.id,u.id))))
	)`, digest, watched)
	if err != nil {
		return nil
	}
	users, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil || len(users) == 0 {
		return nil
	}
	keys := make([]string, len(users))
	for i, user := range users {
		keys[i] = "sc:online:" + user.String()
	}
	values, err := cache.MGet(ctx, keys...).Result()
	if err != nil {
		return nil
	}
	result := make(map[uuid.UUID]bool, len(users))
	for i, user := range users {
		result[user] = values[i] != nil
	}
	return result
}

func typingKey(chat, user uuid.UUID) string {
	return "sc:typing:" + chat.String() + ":" + user.String()
}

func publishTyping(ctx context.Context, db *pgxpool.Pool, cache *redis.Client, hub *outbox.Hub, digest []byte, actor uuid.UUID, command liveCommand) {
	if cache == nil {
		return
	}
	ok, err := cache.SetNX(ctx, "sc:typing-rate:"+actor.String(), "1", time.Second).Result()
	if err != nil || !ok {
		return
	}
	rows, err := db.Query(ctx, viewerCTE+` SELECT peer.user_id FROM `+chatViewerWithSession+`
	JOIN conversation_members peer ON peer.conversation_id=c.id AND peer.left_at IS NULL AND peer.user_id<>v.id
	JOIN users u ON u.id=peer.user_id WHERE c.id=$2 AND `+chatVisible+` AND `+chatCanSend+` AND `+profileVisible, digest, command.chat)
	if err != nil {
		return
	}
	recipients, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil || len(recipients) == 0 {
		return
	}
	if err := cache.Set(ctx, typingKey(command.chat, actor), command.typing, 5*time.Second).Err(); err != nil {
		return
	}
	payload, err := json.Marshal(typingUpdate{Chat: command.chat, User: actor, Typing: command.typing})
	if err != nil {
		return
	}
	for _, id := range recipients {
		hub.Typing(id.String(), payload)
	}
}

const chatViewerWithSession = `conversations c CROSS JOIN viewer v
	JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=v.id AND mine.left_at IS NULL`

func liveTyping(ctx context.Context, db *pgxpool.Pool, cache *redis.Client, digest []byte, raw []byte) *typingUpdate {
	var update typingUpdate
	if cache == nil || json.Unmarshal(raw, &update) != nil {
		return nil
	}
	value, err := cache.Get(ctx, typingKey(update.Chat, update.User)).Bool()
	if err != nil || value != update.Typing {
		return nil
	}
	var allowed bool
	err = db.QueryRow(ctx, viewerCTE+` SELECT EXISTS(SELECT 1 FROM `+chatViewerWithSession+`
	JOIN conversation_members peer ON peer.conversation_id=c.id AND peer.user_id=$3 AND peer.left_at IS NULL
	JOIN users u ON u.id=peer.user_id WHERE c.id=$2 AND `+chatVisible+` AND `+chatCanSend+` AND `+profileVisible+`)`,
		digest, update.Chat, update.User).Scan(&allowed)
	if err != nil || !allowed {
		return nil
	}
	return &update
}

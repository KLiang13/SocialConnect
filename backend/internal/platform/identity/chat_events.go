package identity

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type chatPayload struct {
	Conversation uuid.UUID `json:"conversationId"`
	Seq          string    `json:"seq"`
	Actor        uuid.UUID `json:"actorId"`
}

func ChatEventVisible(ctx context.Context, tx pgx.Tx, kind, recipient string, raw []byte) (map[string]string, bool, error) {
	var p chatPayload
	if json.Unmarshal(raw, &p) != nil || p.Conversation == uuid.Nil {
		return nil, false, nil
	}
	var visible bool
	switch kind {
	case "conversation.changed":
		err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+chatViewer+" JOIN users recipient ON recipient.id=v.id AND recipient.status='active' WHERE c.id=$2 AND "+chatVisible+")", recipient, p.Conversation).Scan(&visible)
		return map[string]string{"conversationId": p.Conversation.String()}, visible, err
	case "message.created":
		seq, ok := parseChatSeq(p.Seq, false)
		if !ok {
			return nil, false, nil
		}
		err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+chatViewer+" JOIN messages m ON m.conversation_id=c.id JOIN users current ON current.id=v.id AND current.status='active'"+
			" WHERE c.id=$2 AND m.seq=$3 AND "+chatVisible+" AND "+chatMessageVisible("m")+")", recipient, p.Conversation, seq).Scan(&visible)
		return map[string]string{"conversationId": p.Conversation.String(), "seq": p.Seq}, visible, err
	case "receipt.changed":
		err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+chatViewer+
			" JOIN users current ON current.id=v.id AND current.status='active' JOIN conversation_members peer ON peer.conversation_id=c.id AND peer.user_id=$3 AND peer.left_at IS NULL JOIN users u ON u.id=peer.user_id"+
			" WHERE c.id=$2 AND "+chatVisible+" AND "+profileVisible+")", recipient, p.Conversation, p.Actor).Scan(&visible)
		return map[string]string{"conversationId": p.Conversation.String()}, visible, err
	default:
		return nil, false, nil
	}
}

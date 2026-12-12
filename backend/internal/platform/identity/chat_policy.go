package identity

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const chatViewer = `conversations c CROSS JOIN (SELECT $1::uuid id) v
	JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=v.id AND mine.left_at IS NULL`

const chatVisible = `c.archived_at IS NULL AND (c.kind='group' OR (
	v.id IN (c.direct_low,c.direct_high)
	AND (SELECT count(*) FROM conversation_members m JOIN users u ON u.id=m.user_id AND u.status='active'
		WHERE m.conversation_id=c.id AND m.left_at IS NULL AND m.user_id IN (c.direct_low,c.direct_high))=2
	AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=c.direct_low AND b.blocked_id=c.direct_high)
		OR (b.blocker_id=c.direct_high AND b.blocked_id=c.direct_low))
))`

const chatCanSend = `(c.kind='group' OR EXISTS(SELECT 1 FROM friendships f
	WHERE f.user_low=c.direct_low AND f.user_high=c.direct_high AND f.status='accepted'))`

func chatMessageVisible(m string) string {
	return m + ".seq>=mine.joined_seq AND " + m + `.moderation_hidden_at IS NULL
		AND EXISTS(SELECT 1 FROM users u WHERE u.id=` + m + ".sender_id AND " + profileVisible + ")"
}

func chatSummaryUser(alias string) string {
	return "jsonb_build_object('id'," + alias + ".id,'username'," + alias + ".username,'displayName'," +
		alias + ".display_name,'avatarMediaId'," + alias + ".avatar_media_id)"
}

func chatPreview(m string) string {
	return "jsonb_build_object('id'," + m + ".id,'seq'," + m + ".seq::text,'sender', (SELECT " + chatSummaryUser("sender") +
		" FROM users sender WHERE sender.id=" + m + ".sender_id),'bodyExcerpt',left(" + m + ".body,500),'hasMedia'," +
		m + ".media_id IS NOT NULL,'createdAt'," + m + ".created_at)"
}

func visibleLatest() string {
	return " LEFT JOIN LATERAL (SELECT m.* FROM messages m WHERE m.conversation_id=c.id AND " + chatMessageVisible("m") +
		" ORDER BY m.seq DESC LIMIT 1) latest ON true "
}

const chatAdminCount = `(SELECT count(*) FROM conversation_members admins
	WHERE admins.conversation_id=c.id AND admins.left_at IS NULL AND admins.role='admin')`

const chatMemberCount = `(SELECT count(*) FROM conversation_members active
	WHERE active.conversation_id=c.id AND active.left_at IS NULL)`

func chatDetail(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID) (json.RawMessage, error) {
	var body json.RawMessage
	sql := `SELECT jsonb_build_object(
		'id',c.id,'kind',c.kind,'title',c.title,
		'members',COALESCE((SELECT jsonb_agg(jsonb_build_object('user',` + chatSummaryUser("u") + `,'role',m.role,
			'permissions',jsonb_build_object(
				'canRemove',c.kind='group' AND mine.role='admin' AND u.id<>v.id AND (m.role<>'admin' OR ` + chatAdminCount + `>1),
				'canChangeRole',c.kind='group' AND mine.role='admin' AND (m.role<>'admin' OR ` + chatAdminCount + `>1))) ORDER BY m.joined_at,u.id)
			FROM conversation_members m JOIN users u ON u.id=m.user_id
			WHERE m.conversation_id=c.id AND m.left_at IS NULL AND ` + profileVisible + `),'[]'::jsonb),
		'myRole',mine.role,'unreadCount',(SELECT count(*) FROM messages m WHERE m.conversation_id=c.id
			AND m.sender_id<>v.id AND m.seq>mine.last_read_seq AND ` + chatMessageVisible("m") + `),
		'lastMessage',CASE WHEN latest.id IS NOT NULL THEN ` + chatPreview("latest") + ` END,
		'canSend',` + chatCanSend + `,
		'canAddMembers',c.kind='group' AND mine.role='admin' AND ` + chatMemberCount + `<20,
		'canLeave',c.kind='group' AND (mine.role<>'admin' OR ` + chatAdminCount + `>1 OR ` + chatMemberCount + `=1),
		'lastReadSeq',mine.last_read_seq::text,'updatedAt',coalesce(latest.created_at,c.created_at)
	) FROM ` + chatViewer + visibleLatest() + "WHERE c.id=$2 AND " + chatVisible
	err := tx.QueryRow(ctx, sql, viewer, id).Scan(&body)
	return body, err
}

func chatMessage(ctx context.Context, tx pgx.Tx, viewer, conversation uuid.UUID, seq int64) (json.RawMessage, error) {
	var body json.RawMessage
	sql := `SELECT jsonb_build_object('id',m.id,'conversationId',c.id,'seq',m.seq::text,'sender',` + chatSummaryUser("u") + `,
		'body',m.body,'media',(SELECT jsonb_build_object('id',a.id,'purpose',a.purpose,'mimeType',a.mime_type,
			'bytes',a.bytes,'width',a.width,'height',a.height,'url','/api/v1/media/'||a.id::text)
			FROM media_assets a WHERE a.id=m.media_id AND a.deleted_at IS NULL AND a.detached_at IS NULL),
		'replyTo',(SELECT ` + chatPreview("reply") + ` FROM messages reply WHERE reply.conversation_id=c.id
			AND reply.seq=m.reply_to_seq AND ` + chatMessageVisible("reply") + `),
		'createdAt',m.created_at,'clientMessageId',m.client_message_id)
		FROM ` + chatViewer + ` JOIN messages m ON m.conversation_id=c.id JOIN users u ON u.id=m.sender_id
		WHERE c.id=$2 AND m.seq=$3 AND ` + chatVisible + " AND " + chatMessageVisible("m")
	err := tx.QueryRow(ctx, sql, viewer, conversation, seq).Scan(&body)
	return body, err
}

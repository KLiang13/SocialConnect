package identity

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type searchQuery struct{ source, id, time, match, rank, item string }

func searchSQL(kind string) searchQuery {
	switch kind {
	case "post":
		return searchQuery{"posts p", "p.id", "p.created_at", "strpos(lower(p.body),lower($2))>0 AND " + postVisible("p", "v"),
			"similarity(lower(p.body),lower($2))", ""}
	case "group":
		return searchQuery{"social_groups g LEFT JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=$1", "g.id", "g.created_at",
			"strpos(lower(g.name),lower($2))>0 AND g.archived_at IS NULL AND g.moderation_hidden_at IS NULL AND gm.state IS DISTINCT FROM 'banned'",
			"similarity(lower(g.name),lower($2))",
			"jsonb_build_object('id',g.id,'slug',g.slug,'name',g.name,'visibility',g.visibility,'membershipState',gm.state,'myRole',CASE WHEN gm.state='active' THEN gm.role END)"}
	case "page":
		return searchQuery{"pages page", "page.id", "page.created_at", "strpos(lower(page.name),lower($2))>0 AND page.archived_at IS NULL AND page.moderation_hidden_at IS NULL",
			"similarity(lower(page.name),lower($2))", "jsonb_build_object('id',page.id,'slug',page.slug,'name',page.name)"}
	default:
		return searchQuery{"users u", "u.id", "u.created_at", "(strpos(lower(u.username),lower($2))>0 OR strpos(lower(u.display_name),lower($2))>0) AND " + profileVisible,
			"greatest(similarity(lower(u.username),lower($2)),similarity(lower(u.display_name),lower($2)))",
			"jsonb_build_object('id',u.id,'username',u.username,'displayName',u.display_name,'avatarMediaId',u.avatar_media_id)"}
	}
}

func searchIDs(ctx context.Context, tx pgx.Tx, viewer uuid.UUID, kind, term string) ([]uuid.UUID, error) {
	q := searchSQL(kind)
	sql := "SELECT id FROM (SELECT " + q.id + " id,round((" + q.rank + ")::numeric*1000000) score FROM " + q.source +
		" CROSS JOIN (SELECT $1::uuid id) v WHERE " + q.match + " ORDER BY " + q.time + " DESC," + q.id +
		" DESC LIMIT 500) eligible ORDER BY score DESC,id ASC"
	return collectIDs(tx.Query(ctx, sql, viewer, term))
}

func searchItem(ctx context.Context, tx pgx.Tx, viewer, id uuid.UUID, kind, term string) (json.RawMessage, error) {
	q := searchSQL(kind)
	item := q.item
	if kind == "post" {
		item = "'null'::jsonb"
	}
	var body json.RawMessage
	err := tx.QueryRow(ctx, "SELECT "+item+" FROM "+q.source+" CROSS JOIN (SELECT $1::uuid id) v WHERE "+q.id+
		"=$3 AND "+q.match, viewer, term, id).Scan(&body)
	if err != nil {
		return nil, err
	}
	if kind == "post" {
		body, err = postDetail(ctx, tx, viewer, id)
		if err != nil {
			return nil, err
		}
	}
	return json.Marshal(map[string]any{"kind": kind, "item": body})
}

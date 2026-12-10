package identity

import "strings"

// postAudience is the ordinary visibility check for a single post. Inputs are
// trusted aliases chosen by server queries, never a value from an HTTP request.
func postAudience(post, viewer string) string {
	predicate := `
		@p.deleted_at IS NULL AND @p.moderation_hidden_at IS NULL AND (
			(@p.page_id IS NOT NULL AND EXISTS (SELECT 1 FROM pages page
				WHERE page.id=@p.page_id AND page.archived_at IS NULL AND page.moderation_hidden_at IS NULL))
			OR (@p.page_id IS NULL
				AND EXISTS (SELECT 1 FROM users author WHERE author.id=@p.author_user_id AND author.status='active')
				AND NOT EXISTS (SELECT 1 FROM blocks blocked
					WHERE (blocked.blocker_id=@p.author_user_id AND blocked.blocked_id=@v.id)
						OR (blocked.blocker_id=@v.id AND blocked.blocked_id=@p.author_user_id))
				AND (
					(@p.group_id IS NULL AND (
						@p.author_user_id=@v.id OR @p.audience='public' OR (@p.audience='friends' AND EXISTS (
							SELECT 1 FROM friendships friend WHERE friend.status='accepted'
								AND friend.user_low=least(@p.author_user_id,@v.id)
								AND friend.user_high=greatest(@p.author_user_id,@v.id)))))
					OR (@p.group_id IS NOT NULL AND @p.group_hidden_at IS NULL AND EXISTS (
						SELECT 1 FROM social_groups g LEFT JOIN group_members membership
							ON membership.group_id=g.id AND membership.user_id=@v.id
						WHERE g.id=@p.group_id AND g.archived_at IS NULL AND g.moderation_hidden_at IS NULL
							AND membership.state IS DISTINCT FROM 'banned'
							AND (g.visibility='public' OR membership.state='active')))
				)
			)
		)`
	return strings.NewReplacer("@p", post, "@v", viewer).Replace(predicate)
}

// postVisible extends ordinary visibility to shares. The original must still
// be shareable (including when its author is the viewer) and independently
// visible. This predicate is reused before any paging or media streaming.
func postVisible(post, viewer string) string {
	return postAudience(post, viewer) + " AND (" + post + `.original_post_id IS NULL OR EXISTS (
		SELECT 1 FROM posts source
		WHERE source.id=` + post + `.original_post_id AND source.original_post_id IS NULL
			AND source.group_id IS NULL AND source.audience<>'only_me' AND ` + postAudience("source", viewer) + "))"
}

// moderationPostVisible permits only current managers to review group-hidden
// content in the same group. System-hidden or deleted items remain unavailable.
func moderationPostVisible(p, v string) string {
	return p + ".deleted_at IS NULL AND " + p + ".moderation_hidden_at IS NULL AND EXISTS(SELECT 1 FROM social_groups g " +
		"JOIN group_members gm ON gm.group_id=g.id WHERE g.id=" + p + ".group_id AND gm.user_id=" + v +
		".id AND gm.state='active' AND gm.role IN ('admin','moderator') AND g.archived_at IS NULL AND g.moderation_hidden_at IS NULL)"
}

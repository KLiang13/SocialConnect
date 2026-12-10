-- Generated from contracts/schema.sql. Do not edit independently.
-- SocialConnect PostgreSQL design baseline. Apply only to a new database.
-- Codex must convert to versioned migration(s), execute against real PostgreSQL,
-- verify indexes, and add transaction/integration tests for cross-row invariants.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE CHECK(email=lower(btrim(email)) AND length(email)<=254),
 username text NOT NULL UNIQUE CHECK(username ~ '^[a-z0-9_]{3,30}$'), password_hash text NOT NULL,
 display_name text NOT NULL CHECK(length(display_name)<=80 AND length(btrim(display_name))>=1), bio text NOT NULL DEFAULT '' CHECK(length(bio)<=500), city text NOT NULL DEFAULT '' CHECK(length(city)<=100),
 role text NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')), status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
 avatar_media_id uuid, cover_media_id uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), token_hash bytea NOT NULL UNIQUE CHECK(octet_length(token_hash)=32),
 device_label text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, revoked_at timestamptz, CHECK(expires_at>created_at), CHECK(last_seen_at>=created_at), CHECK(revoked_at IS NULL OR revoked_at>=created_at)
);
CREATE INDEX sessions_user_active_idx ON sessions(user_id,expires_at) WHERE revoked_at IS NULL;
CREATE TABLE media_assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id), object_key text NOT NULL UNIQUE,
 purpose text NOT NULL CHECK(purpose IN ('avatar','cover','post','story','message')),
 mime_type text NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp','video/mp4','video/webm')),
 bytes bigint NOT NULL CHECK(bytes>0 AND bytes<=52428800), width integer CHECK(width>0), height integer CHECK(height>0),
 created_at timestamptz NOT NULL DEFAULT now(), attached_at timestamptz, detached_at timestamptz, deleted_at timestamptz,
 CHECK(attached_at IS NULL OR attached_at>=created_at),
 CHECK(detached_at IS NULL OR (attached_at IS NOT NULL AND detached_at>=attached_at)),
 CHECK(mime_type NOT LIKE 'image/%' OR bytes<=10485760), CHECK(purpose NOT IN ('avatar','cover') OR mime_type LIKE 'image/%')
);
ALTER TABLE users ADD CONSTRAINT user_avatar_fk FOREIGN KEY(avatar_media_id) REFERENCES media_assets(id);
ALTER TABLE users ADD CONSTRAINT user_cover_fk FOREIGN KEY(cover_media_id) REFERENCES media_assets(id);
CREATE UNIQUE INDEX users_avatar_unique ON users(avatar_media_id) WHERE avatar_media_id IS NOT NULL;
CREATE UNIQUE INDEX users_cover_unique ON users(cover_media_id) WHERE cover_media_id IS NOT NULL;
CREATE INDEX media_gc_idx ON media_assets(created_at) WHERE deleted_at IS NULL;
CREATE TABLE friendships (
 user_low uuid NOT NULL REFERENCES users(id), user_high uuid NOT NULL REFERENCES users(id), requested_by uuid NOT NULL REFERENCES users(id),
 status text NOT NULL CHECK(status IN ('pending','accepted')), occurrence_id uuid NOT NULL DEFAULT gen_random_uuid(), requested_at timestamptz NOT NULL DEFAULT now(), accepted_at timestamptz,
 PRIMARY KEY(user_low,user_high), CHECK(user_low<user_high), CHECK(requested_by IN (user_low,user_high)),
 CHECK((status='accepted')=(accepted_at IS NOT NULL)), CHECK(accepted_at IS NULL OR accepted_at>=requested_at)
);
CREATE INDEX friendships_high_idx ON friendships(user_high,status,user_low);
CREATE INDEX friendships_low_idx ON friendships(user_low,status,user_high);
CREATE TABLE follows (
 follower_id uuid NOT NULL REFERENCES users(id), followed_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(follower_id,followed_id), CHECK(follower_id<>followed_id)
);
CREATE INDEX follows_reverse_idx ON follows(followed_id,follower_id);
CREATE TABLE blocks (
 blocker_id uuid NOT NULL REFERENCES users(id), blocked_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(blocker_id,blocked_id), CHECK(blocker_id<>blocked_id)
);
CREATE INDEX blocks_reverse_idx ON blocks(blocked_id,blocker_id);
CREATE TABLE social_groups (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id), slug text NOT NULL UNIQUE CHECK(slug ~ '^[a-z0-9_-]{3,50}$'),
 name text NOT NULL CHECK(length(name)<=100 AND length(btrim(name))>=3), description text NOT NULL DEFAULT '' CHECK(length(description)<=2000),
 visibility text NOT NULL CHECK(visibility IN ('public','private')), archived_at timestamptz, moderation_hidden_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE group_members (
 group_id uuid NOT NULL REFERENCES social_groups(id), user_id uuid NOT NULL REFERENCES users(id),
 role text NOT NULL DEFAULT 'member' CHECK(role IN ('member','moderator','admin')),
 state text NOT NULL CHECK(state IN ('pending','active','banned')), occurrence_id uuid NOT NULL DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(), joined_at timestamptz,
 PRIMARY KEY(group_id,user_id), CHECK(state='active' OR role='member'), CHECK((state='active')=(joined_at IS NOT NULL)), CHECK(joined_at IS NULL OR joined_at>=created_at)
);
CREATE INDEX group_members_user_idx ON group_members(user_id,state,group_id);
CREATE INDEX group_members_state_idx ON group_members(group_id,state,created_at);
CREATE TABLE pages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id), slug text NOT NULL UNIQUE CHECK(slug ~ '^[a-z0-9_-]{3,50}$'),
 name text NOT NULL CHECK(length(name)<=100 AND length(btrim(name))>=3), description text NOT NULL DEFAULT '' CHECK(length(description)<=2000),
 archived_at timestamptz, moderation_hidden_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE page_members (
 page_id uuid NOT NULL REFERENCES pages(id), user_id uuid NOT NULL REFERENCES users(id), role text NOT NULL CHECK(role IN ('admin','editor')),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(page_id,user_id)
);
CREATE INDEX page_members_user_idx ON page_members(user_id,page_id);
CREATE TABLE page_followers (
 page_id uuid NOT NULL REFERENCES pages(id), user_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(page_id,user_id)
);
CREATE INDEX page_followers_user_idx ON page_followers(user_id,page_id);
CREATE TABLE posts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author_user_id uuid NOT NULL REFERENCES users(id),
 group_id uuid REFERENCES social_groups(id), page_id uuid REFERENCES pages(id), original_post_id uuid REFERENCES posts(id),
 body text NOT NULL DEFAULT '' CHECK(length(body)<=5000), audience text NOT NULL CHECK(audience IN ('public','friends','only_me','group')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 deleted_at timestamptz, moderation_hidden_at timestamptz, group_hidden_at timestamptz,
 CHECK(num_nonnulls(group_id,page_id)<=1), CHECK((group_id IS NOT NULL)=(audience='group')),
 CHECK(page_id IS NULL OR audience='public'), CHECK(group_hidden_at IS NULL OR group_id IS NOT NULL), CHECK(updated_at>=created_at), CHECK(original_post_id IS NULL OR (original_post_id<>id AND group_id IS NULL AND page_id IS NULL AND audience<>'only_me'))
);
CREATE INDEX posts_personal_idx ON posts(author_user_id,created_at DESC,id DESC) WHERE group_id IS NULL AND page_id IS NULL AND deleted_at IS NULL AND moderation_hidden_at IS NULL;
CREATE INDEX posts_group_idx ON posts(group_id,created_at DESC,id DESC) WHERE group_id IS NOT NULL AND deleted_at IS NULL AND moderation_hidden_at IS NULL AND group_hidden_at IS NULL;
CREATE INDEX posts_page_idx ON posts(page_id,created_at DESC,id DESC) WHERE page_id IS NOT NULL AND deleted_at IS NULL AND moderation_hidden_at IS NULL;
CREATE INDEX posts_original_idx ON posts(original_post_id) WHERE original_post_id IS NOT NULL;
CREATE INDEX posts_latest_idx ON posts(created_at DESC,id DESC) WHERE deleted_at IS NULL AND moderation_hidden_at IS NULL;
CREATE TABLE post_media (
 post_id uuid NOT NULL REFERENCES posts(id), media_id uuid NOT NULL UNIQUE REFERENCES media_assets(id), position smallint NOT NULL CHECK(position BETWEEN 0 AND 8),
 PRIMARY KEY(post_id,position)
);
CREATE TABLE comments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), post_id uuid NOT NULL REFERENCES posts(id), author_id uuid NOT NULL REFERENCES users(id),
 parent_comment_id uuid, body text NOT NULL CHECK(length(body)<=2000 AND length(btrim(body))>=1), version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz, moderation_hidden_at timestamptz, group_hidden_at timestamptz,
 UNIQUE(post_id,id), FOREIGN KEY(post_id,parent_comment_id) REFERENCES comments(post_id,id), CHECK(parent_comment_id IS NULL OR parent_comment_id<>id), CHECK(updated_at>=created_at)
);
CREATE INDEX comments_post_parent_idx ON comments(post_id,parent_comment_id,created_at,id);
CREATE TABLE post_reactions (
 occurrence_id uuid NOT NULL DEFAULT gen_random_uuid(), post_id uuid NOT NULL REFERENCES posts(id), user_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('like','love','care','haha','wow','sad','angry')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(post_id,user_id)
);
CREATE TABLE comment_reactions (
 comment_id uuid NOT NULL REFERENCES comments(id), user_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('like','love','care','haha','wow','sad','angry')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(comment_id,user_id)
);
CREATE TABLE saved_posts (
 user_id uuid NOT NULL REFERENCES users(id), post_id uuid NOT NULL REFERENCES posts(id), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(user_id,post_id)
);
CREATE INDEX saved_posts_cursor_idx ON saved_posts(user_id,created_at DESC,post_id DESC);
CREATE INDEX post_reactions_user_idx ON post_reactions(user_id,post_id);
CREATE INDEX comment_reactions_user_idx ON comment_reactions(user_id,comment_id);
CREATE TABLE stories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), author_id uuid NOT NULL REFERENCES users(id), body text NOT NULL DEFAULT '' CHECK(length(body)<=500),
 media_id uuid UNIQUE REFERENCES media_assets(id), audience text NOT NULL CHECK(audience IN ('public','friends','only_me')),
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, deleted_at timestamptz, moderation_hidden_at timestamptz,
 CHECK(expires_at=created_at+interval '24 hours'), CHECK(length(btrim(body))>0 OR media_id IS NOT NULL)
);
CREATE INDEX stories_author_idx ON stories(author_id,expires_at,created_at DESC) WHERE deleted_at IS NULL AND moderation_hidden_at IS NULL;
CREATE TABLE story_views (
 story_id uuid NOT NULL REFERENCES stories(id), viewer_id uuid NOT NULL REFERENCES users(id), viewed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(story_id,viewer_id)
);
CREATE INDEX story_views_cursor_idx ON story_views(story_id,viewed_at,viewer_id);
CREATE TABLE conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL CHECK(kind IN ('direct','group')), title text CHECK(length(title)<=100 AND length(btrim(title))>=1),
 direct_low uuid REFERENCES users(id), direct_high uuid REFERENCES users(id), created_by uuid NOT NULL REFERENCES users(id),
 next_seq bigint NOT NULL DEFAULT 1 CHECK(next_seq>0), created_at timestamptz NOT NULL DEFAULT now(), archived_at timestamptz,
 CHECK((kind='direct' AND direct_low IS NOT NULL AND direct_high IS NOT NULL AND direct_low<direct_high AND title IS NULL) OR (kind='group' AND direct_low IS NULL AND direct_high IS NULL AND title IS NOT NULL))
);
CREATE UNIQUE INDEX conversations_direct_idx ON conversations(direct_low,direct_high) WHERE kind='direct';
CREATE TABLE conversation_members (
 conversation_id uuid NOT NULL REFERENCES conversations(id), user_id uuid NOT NULL REFERENCES users(id), role text NOT NULL CHECK(role IN ('member','admin')),
 joined_seq bigint NOT NULL CHECK(joined_seq>=1), last_read_seq bigint NOT NULL CHECK(last_read_seq>=0 AND last_read_seq>=joined_seq-1),
 joined_at timestamptz NOT NULL DEFAULT now(), left_at timestamptz, PRIMARY KEY(conversation_id,user_id), CHECK(left_at IS NULL OR left_at>=joined_at)
);
CREATE INDEX conversation_members_user_idx ON conversation_members(user_id,conversation_id) WHERE left_at IS NULL;
CREATE TABLE messages (
 conversation_id uuid NOT NULL REFERENCES conversations(id), seq bigint NOT NULL CHECK(seq>0), id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 sender_id uuid NOT NULL REFERENCES users(id), client_message_id uuid NOT NULL, body text NOT NULL DEFAULT '' CHECK(length(body)<=4000),
 media_id uuid UNIQUE REFERENCES media_assets(id), reply_to_seq bigint, created_at timestamptz NOT NULL DEFAULT now(), moderation_hidden_at timestamptz,
 PRIMARY KEY(conversation_id,seq), UNIQUE(conversation_id,sender_id,client_message_id),
 FOREIGN KEY(conversation_id,sender_id) REFERENCES conversation_members(conversation_id,user_id), FOREIGN KEY(conversation_id,reply_to_seq) REFERENCES messages(conversation_id,seq),
 CHECK(reply_to_seq IS NULL OR (reply_to_seq>0 AND reply_to_seq<seq)), CHECK(length(btrim(body))>0 OR media_id IS NOT NULL)
);
CREATE INDEX messages_sender_idx ON messages(conversation_id,sender_id,seq);
CREATE TABLE notifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient_id uuid NOT NULL REFERENCES users(id), actor_id uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('friend_request','friend_accept','post_reaction','post_comment','comment_reply','post_share','group_request','group_approve')),
 post_id uuid REFERENCES posts(id), comment_id uuid REFERENCES comments(id), group_id uuid REFERENCES social_groups(id),
 event_key text NOT NULL UNIQUE, source_occurrence_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
 CHECK(read_at IS NULL OR read_at>=created_at), FOREIGN KEY(post_id,comment_id) REFERENCES comments(post_id,id),
 CHECK(recipient_id<>actor_id),
 CHECK((kind IN ('friend_request','friend_accept') AND num_nonnulls(post_id,comment_id,group_id)=0) OR
       (kind IN ('post_reaction','post_share') AND post_id IS NOT NULL AND comment_id IS NULL AND group_id IS NULL) OR
       (kind IN ('post_comment','comment_reply') AND post_id IS NOT NULL AND comment_id IS NOT NULL AND group_id IS NULL) OR
       (kind IN ('group_request','group_approve') AND group_id IS NOT NULL AND post_id IS NULL AND comment_id IS NULL))
);
CREATE INDEX notifications_comment_idx ON notifications(comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX notifications_recipient_idx ON notifications(recipient_id,created_at DESC,id DESC);
CREATE INDEX notifications_unread_idx ON notifications(recipient_id,created_at DESC) WHERE read_at IS NULL;
CREATE TABLE reports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), reporter_id uuid NOT NULL REFERENCES users(id),
 target_user_id uuid REFERENCES users(id), target_post_id uuid REFERENCES posts(id), target_comment_id uuid REFERENCES comments(id),
 target_story_id uuid REFERENCES stories(id), target_group_id uuid REFERENCES social_groups(id), target_page_id uuid REFERENCES pages(id), target_message_id uuid REFERENCES messages(id),
 reason text NOT NULL CHECK(reason IN ('spam','harassment','hate','violence','other')), details text NOT NULL DEFAULT '' CHECK(length(details)<=1000),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')), created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
 target_snapshot jsonb CHECK(target_snapshot IS NULL OR (jsonb_typeof(target_snapshot)='object' AND octet_length(target_snapshot::text)<=65536)),
 CHECK(closed_at IS NULL OR closed_at>=created_at),
 CHECK(num_nonnulls(target_user_id,target_post_id,target_comment_id,target_story_id,target_group_id,target_page_id,target_message_id)=1), CHECK((status='open')=(closed_at IS NULL))
);
CREATE UNIQUE INDEX reports_open_user_idx ON reports(reporter_id,target_user_id) WHERE status='open' AND target_user_id IS NOT NULL;
CREATE UNIQUE INDEX reports_open_post_idx ON reports(reporter_id,target_post_id) WHERE status='open' AND target_post_id IS NOT NULL;
CREATE UNIQUE INDEX reports_open_comment_idx ON reports(reporter_id,target_comment_id) WHERE status='open' AND target_comment_id IS NOT NULL;
CREATE UNIQUE INDEX reports_open_story_idx ON reports(reporter_id,target_story_id) WHERE status='open' AND target_story_id IS NOT NULL;
CREATE UNIQUE INDEX reports_open_group_idx ON reports(reporter_id,target_group_id) WHERE status='open' AND target_group_id IS NOT NULL;
CREATE UNIQUE INDEX reports_open_page_idx ON reports(reporter_id,target_page_id) WHERE status='open' AND target_page_id IS NOT NULL;
CREATE UNIQUE INDEX reports_open_message_idx ON reports(reporter_id,target_message_id) WHERE status='open' AND target_message_id IS NOT NULL;
CREATE INDEX reports_queue_idx ON reports(status,created_at,id);
CREATE TABLE report_media (
 report_id uuid NOT NULL REFERENCES reports(id), media_id uuid NOT NULL REFERENCES media_assets(id),
 PRIMARY KEY(report_id,media_id)
);
CREATE INDEX report_media_asset_idx ON report_media(media_id,report_id);
CREATE TABLE idempotency_keys (
 actor_id uuid NOT NULL REFERENCES users(id), operation text NOT NULL CHECK(length(operation) BETWEEN 1 AND 120),
 key uuid NOT NULL, request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32), result_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 PRIMARY KEY(actor_id,operation,key), CHECK(expires_at>created_at)
);
CREATE INDEX idempotency_expiry_idx ON idempotency_keys(expires_at);
CREATE TABLE moderation_actions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action_seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE, report_id uuid NOT NULL REFERENCES reports(id), admin_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL CHECK(action IN ('dismiss','resolve','hide','suspend','restore')),
 reason text NOT NULL CHECK(length(reason)<=1000 AND length(btrim(reason))>=1), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX moderation_actions_report_idx ON moderation_actions(report_id,created_at,id);
CREATE TABLE outbox_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), recipient_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL,
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'), created_at timestamptz NOT NULL DEFAULT now(),
 available_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz, attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0), last_error text
);
CREATE INDEX outbox_pending_idx ON outbox_events(available_at,created_at,id) WHERE delivered_at IS NULL;
CREATE INDEX users_name_trgm_idx ON users USING gin (lower(display_name) gin_trgm_ops);
CREATE INDEX users_username_trgm_idx ON users USING gin (username gin_trgm_ops);
CREATE INDEX posts_body_trgm_idx ON posts USING gin (lower(body) gin_trgm_ops) WHERE deleted_at IS NULL AND moderation_hidden_at IS NULL;
CREATE INDEX groups_name_trgm_idx ON social_groups USING gin (lower(name) gin_trgm_ops);
CREATE INDEX pages_name_trgm_idx ON pages USING gin (lower(name) gin_trgm_ops);


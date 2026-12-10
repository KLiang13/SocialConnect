-- Execute after schema.sql ONLY on disposable fresh PostgreSQL. Rolls back all fixtures.
-- psql -v ON_ERROR_STOP=1 -f contracts/schema.sql -f contracts/schema-smoke.sql
BEGIN;
SET LOCAL timezone = 'UTC';
DO $$
DECLARE a uuid; b uuid; c uuid; p uuid; p2 uuid; cm uuid; convo uuid; m uuid; r uuid; asset uuid;
BEGIN
 INSERT INTO users(email,username,password_hash,display_name) VALUES('smoke_a@example.test','smoke_a','test-only','A') RETURNING id INTO a;
 INSERT INTO users(email,username,password_hash,display_name) VALUES('smoke_b@example.test','smoke_b','test-only','B') RETURNING id INTO b;
 INSERT INTO users(email,username,password_hash,display_name) VALUES('smoke_c@example.test','smoke_c','test-only','C') RETURNING id INTO c;
 BEGIN INSERT INTO users(email,username,password_hash,display_name) VALUES('smoke_a@example.test','smoke_other','test-only','X'); RAISE EXCEPTION 'duplicate email accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO follows(follower_id,followed_id) VALUES(a,a); RAISE EXCEPTION 'self-follow accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO friendships(user_low,user_high,requested_by,status) VALUES(LEAST(a,b),GREATEST(a,b),a,'pending');
 BEGIN INSERT INTO friendships(user_low,user_high,requested_by,status) VALUES(LEAST(a,b),GREATEST(a,b),b,'pending'); RAISE EXCEPTION 'duplicate pair accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO friendships(user_low,user_high,requested_by,status) VALUES(LEAST(a,c),GREATEST(a,c),b,'pending'); RAISE EXCEPTION 'invalid requester accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO posts(author_user_id,body,audience) VALUES(a,'test','public') RETURNING id INTO p;
 INSERT INTO posts(author_user_id,body,audience) VALUES(a,'test2','public') RETURNING id INTO p2;
 INSERT INTO comments(post_id,author_id,body) VALUES(p,a,'root') RETURNING id INTO cm;
 BEGIN INSERT INTO comments(post_id,author_id,parent_comment_id,body) VALUES(p2,b,cm,'bad'); RAISE EXCEPTION 'cross-post parent accepted'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 INSERT INTO post_reactions(post_id,user_id,kind) VALUES(p,b,'like');
 BEGIN INSERT INTO post_reactions(post_id,user_id,kind) VALUES(p,b,'love'); RAISE EXCEPTION 'duplicate reaction accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN INSERT INTO stories(author_id,body,audience,created_at,expires_at) VALUES(a,'bad','public',now(),now()+interval '25 hours'); RAISE EXCEPTION 'invalid story expiry accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO conversations(kind,direct_low,direct_high,created_by) VALUES('direct',LEAST(a,b),GREATEST(a,b),a) RETURNING id INTO convo;
 INSERT INTO conversation_members(conversation_id,user_id,role,joined_seq,last_read_seq) VALUES(convo,a,'member',1,0),(convo,b,'member',1,0);
 INSERT INTO messages(conversation_id,seq,sender_id,client_message_id,body) VALUES(convo,1,a,gen_random_uuid(),'test') RETURNING id INTO m;
 UPDATE conversations SET next_seq=2 WHERE id=convo;
 BEGIN INSERT INTO messages(conversation_id,seq,sender_id,client_message_id,body) VALUES(convo,2,c,gen_random_uuid(),'bad'); RAISE EXCEPTION 'nonmember sender accepted'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN INSERT INTO reports(reporter_id,target_post_id,target_message_id,reason) VALUES(b,p,m,'spam'); RAISE EXCEPTION 'multiple targets accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO reports(reporter_id,target_post_id,reason,target_snapshot) VALUES(b,p,'spam','{"body":"test"}') RETURNING id INTO r;
 BEGIN INSERT INTO reports(reporter_id,target_post_id,reason) VALUES(b,p,'spam'); RAISE EXCEPTION 'duplicate open report accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 INSERT INTO media_assets(owner_id,object_key,purpose,mime_type,bytes) VALUES(a,'smoke-private-test','post','image/png',10) RETURNING id INTO asset;
 INSERT INTO report_media(report_id,media_id) VALUES(r,asset);
 BEGIN INSERT INTO report_media(report_id,media_id) VALUES(r,asset); RAISE EXCEPTION 'duplicate hold accepted'; EXCEPTION WHEN unique_violation THEN NULL; END;
 INSERT INTO idempotency_keys(actor_id,operation,key,request_hash,result_id,expires_at) VALUES(a,'POST /posts',gen_random_uuid(),decode(repeat('00',32),'hex'),p,now()+interval '7 days');
 BEGIN INSERT INTO idempotency_keys(actor_id,operation,key,request_hash,result_id,expires_at) VALUES(a,'POST /posts',gen_random_uuid(),decode('00','hex'),p,now()+interval '7 days'); RAISE EXCEPTION 'bad hash accepted'; EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN INSERT INTO notifications(recipient_id,actor_id,kind,post_id,comment_id,event_key,source_occurrence_id) VALUES(a,b,'post_comment',p2,cm,'smoke',cm); RAISE EXCEPTION 'cross-post notification accepted'; EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 RAISE NOTICE 'PASS baseline FK/UNIQUE/CHECK smoke; service invariants still need real integration tests';
END; $$;
ROLLBACK;

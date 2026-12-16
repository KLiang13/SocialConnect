BEGIN;
INSERT INTO users (username,email,display_name,password_hash)
SELECT 'sc_bench_fixture_'||i, 'sc_bench_fixture_'||i||'@example.invalid', 'Benchmark fixture '||i, 'disabled-fixture-login'
FROM generate_series(1,495) AS i;
CREATE TEMP TABLE benchmark_users ON COMMIT DROP AS
SELECT id, username, row_number() OVER (ORDER BY username) AS n
FROM users WHERE username ~ '^sc_bench_(fixture_[0-9]+|live_[0-4])$';
CREATE TEMP TABLE benchmark_posts ON COMMIT DROP AS
SELECT i, gen_random_uuid() AS id FROM generate_series(1,10000) AS i;
INSERT INTO posts (id,author_user_id,body,audience,created_at,updated_at)
SELECT p.id,u.id,'Benchmark fixture post '||p.i,'public',now()-p.i*interval '1 second',now()
FROM benchmark_posts p JOIN benchmark_users u ON u.n=1+((p.i-1)%500);
INSERT INTO post_reactions (post_id,user_id,kind)
SELECT p.id,u.id,'like' FROM benchmark_posts p CROSS JOIN generate_series(1,3) AS k
JOIN benchmark_users u ON u.n=1+((p.i+k-1)%500);
INSERT INTO follows (follower_id,followed_id)
SELECT a.id,b.id FROM benchmark_users a CROSS JOIN benchmark_users b
WHERE a.username LIKE 'sc_bench_live_%' AND a.id<>b.id;
INSERT INTO conversations (id,kind,title,created_by,next_seq)
SELECT '77b40000-0000-4000-8000-000000000001','group','Benchmark chat',id,101
FROM benchmark_users WHERE username='sc_bench_live_0';
INSERT INTO conversation_members (conversation_id,user_id,role,joined_seq,last_read_seq)
SELECT '77b40000-0000-4000-8000-000000000001',id,
       CASE WHEN username='sc_bench_live_0' THEN 'admin' ELSE 'member' END,1,0
FROM benchmark_users WHERE username LIKE 'sc_bench_live_%';
INSERT INTO messages (conversation_id,seq,sender_id,client_message_id,body)
SELECT '77b40000-0000-4000-8000-000000000001',i,id,gen_random_uuid(),'Benchmark message '||i
FROM benchmark_users CROSS JOIN generate_series(1,100) AS i WHERE username='sc_bench_live_0';
DO $$
BEGIN
  IF (SELECT count(*) FROM benchmark_users)<>500
     OR (SELECT count(*) FROM posts p JOIN benchmark_posts b USING(id))<>10000
     OR (SELECT count(*) FROM post_reactions r JOIN benchmark_posts b ON b.id=r.post_id)<>30000
  THEN RAISE EXCEPTION 'Unexpected benchmark fixture counts'; END IF;
END $$;
COMMIT;
ANALYZE;
SELECT version() AS postgres_version,
       (SELECT count(*) FROM users WHERE username ~ '^sc_bench_(fixture_[0-9]+|live_[0-4])$') AS fixture_users,
       (SELECT count(*) FROM posts WHERE body LIKE 'Benchmark fixture post %') AS fixture_posts,
       (SELECT count(*) FROM post_reactions r JOIN posts p ON p.id=r.post_id WHERE p.body LIKE 'Benchmark fixture post %') AS fixture_reactions;

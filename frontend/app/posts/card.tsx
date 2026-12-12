import Link from 'next/link';

export type Post = {
  id: string;
  actor: { kind: 'user'; user: { displayName: string; username: string } } | { kind: 'page'; page: { id: string; name: string } };
  body: string;
  audience: string;
  media: { id: string; mimeType: string; url: string }[];
  version: number;
  myReaction: string | null;
  reactionCounts: Record<string, number>;
  original: { id: string; bodyExcerpt: string; actor: Post['actor'] } | null;
  saved: boolean;
  permissions: { canEdit: boolean; canDelete: boolean; canSave: boolean; canReact: boolean; canComment: boolean; canShare: boolean; canReport: boolean };
};

export default function PostCard({ post }: { post: Post }) {
  return <article>
    <h2>{post.actor.kind === 'user'
      ? <Link href={'/u/' + post.actor.user.username}>{post.actor.user.displayName}</Link>
      : <Link href={'/pages/' + encodeURIComponent(post.actor.page.id)}>{post.actor.page.name}</Link>}</h2>
    {post.body && <p className="post-body">{post.body}</p>}
    {post.original && <blockquote>
      <Link href={'/posts/' + post.original.id}>{post.original.actor.kind === 'user'
        ? post.original.actor.user.displayName : post.original.actor.page.name}</Link>
      <p className="post-body">{post.original.bodyExcerpt}</p>
    </blockquote>}
    {post.media.map(asset => asset.mimeType.startsWith('video/')
      ? <video key={asset.id} className="profile-photo" src={asset.url} controls preload="metadata" />
      : <img key={asset.id} className="profile-photo" src={asset.url} alt="Ảnh đính kèm" />)}
  </article>;
}

import PostView from './view';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <PostView id={(await params).id} />;
}

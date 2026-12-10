import ProfileView from './profile';

export default async function Page({ params }: { params: Promise<{ username: string }> }) {
  return <ProfileView username={(await params).username} />;
}

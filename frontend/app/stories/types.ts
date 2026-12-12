export type Audience = 'friends' | 'public' | 'only_me';
export type StoryUser = { id: string; displayName: string; username: string };
export type Story = {
  id: string; author: StoryUser; body: string; audience: Audience; expiresAt: string;
  viewed: boolean; viewCount?: number; media: { url: string; mimeType: string } | null;
};
export type StoryBucket = { owner: StoryUser; stories: Story[]; allViewed: boolean };
export type StoryPage<T> = { data: T[]; page: { nextCursor: string | null } };

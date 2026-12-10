export type Profile = {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  city: string;
  avatarMediaId: string | null;
  coverMediaId: string | null;
  relationship?: { state: 'self' | 'none' | 'outgoing' | 'incoming' | 'friend'; following: boolean };
};

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function request<T>(path: string, method = 'GET', body?: FormData | object, extraHeaders: Record<string, string> = {}): Promise<T> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (method !== 'GET') {
    const csrf = await request<{ data: { token: string } }>('/auth/csrf');
    headers['X-CSRF-Token'] = csrf.data.token;
  }
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/v1' + path, {
    method, headers, cache: 'no-store',
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, payload?.error?.message ?? 'Không thể xử lý yêu cầu.');
  return payload as T;
}

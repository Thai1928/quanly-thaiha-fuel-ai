import { auth } from './firebase';

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    geminiApiKey?: string;
  } = {}
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Vui lòng đăng nhập tài khoản Google để thực hiện thao tác này.');
  }
  const idToken = await user.getIdToken();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
  if (options.geminiApiKey && options.geminiApiKey.trim()) {
    headers['x-gemini-api-key'] = options.geminiApiKey.trim();
  }

  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Lỗi máy chủ (${res.status})`);
  }
  return data as T;
}

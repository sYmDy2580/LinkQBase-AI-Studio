import { auth } from './firebase';

export async function apiRequest<T>(
  url: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Authentication required. Please sign in.');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch(url, {
    method: options.method ?? 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const rawText = await res.text();
  let data: { error?: unknown } = {};
  try {
    data = rawText ? (JSON.parse(rawText) as { error?: unknown }) : {};
  } catch {
    data = {};
  }

  if (!res.ok) {
    if (typeof data?.error === 'string' && data.error) {
      throw new Error(data.error);
    }
    throw new Error(`Request failed with status ${res.status} on ${url}`);
  }
  return data as T;
}

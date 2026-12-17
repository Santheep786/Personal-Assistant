import { getWorkspaceAccessToken } from './firebaseAuth';

/**
 * Authenticated fetch wrapper for Ledger backend `/api/*` endpoints.
 * Attaches Google Workspace OAuth access token when signed in so the server
 * can verify caller identity without storing any secrets in localStorage.
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const token = getWorkspaceAccessToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    ...init,
    headers,
  });
}

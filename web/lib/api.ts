export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public details?: any) { super(message); } }
// NOTE: production hardening = move tokens into httpOnly cookies behind a Next route handler (BFF). Documented limitation.
let access: string | null = null;
export const session = {
  set(a: string, r: string) { access = a; sessionStorage.setItem('ws_refresh', r); },
  clear() { access = null; sessionStorage.removeItem('ws_refresh'); },
  get hasRefresh() { return typeof window !== 'undefined' && !!sessionStorage.getItem('ws_refresh'); },
};
async function raw(path: string, init: RequestInit = {}) {
  return fetch(`/api/v1${path}`, { ...init, headers: { 'content-type': 'application/json', ...(access ? { authorization: `Bearer ${access}` } : {}), ...init.headers } });
}
export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  let res = await raw(path, init);
  if (res.status === 401 && session.hasRefresh && !path.startsWith('/auth/')) {
    const rr = await raw('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: sessionStorage.getItem('ws_refresh') }) });
    if (rr.ok) { const t = await rr.json(); session.set(t.accessToken, t.refreshToken); res = await raw(path, init); } else session.clear();
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Request failed', body?.error?.details);
  return body;
}

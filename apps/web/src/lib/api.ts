/** Errors from the API keep their HTTP status, so callers can tell "sign in" from "no network". */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** True when the request never reached the server (offline, server down). */
export const isNetworkError = (err: unknown) => err instanceof ApiError && err.status === 0;

/**
 * Calls the sync server's API through the web app's own address (Next.js forwards /api/*), so
 * the session cookie is first-party and HttpOnly.
 */
export async function api<T = unknown>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'Can’t reach the server. Check the connection.');
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // An empty or non-JSON answer (a proxy error page, say).
  }
  if (!res.ok) {
    const message = (data as { error?: string } | null)?.error ?? (res.status >= 500 ? 'The server had a problem. Try again.' : `Request failed (${res.status})`);
    throw new ApiError(res.status >= 502 && res.status <= 504 ? 0 : res.status, message);
  }
  return data as T;
}

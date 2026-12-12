/**
 * Central client for the SWISF 2027 backend (backend/ in this repository).
 *
 * The backend is optional: set VITE_API_URL (e.g. https://api.swisf2027.in) at build time to switch it
 * on. Without it, `apiEnabled` is false and the site keeps its original behaviour (Google Forms,
 * mailto links and the partner list in src/data/partners.ts).
 */

export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
export const apiEnabled = API_URL !== '';

export type FieldError = { field: string; message: string };

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly errors: FieldError[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Envelope<T> = { success: true; message: string; data: T } | { success: false; message: string; code?: string; errors?: FieldError[] };

// Access token in memory only (never localStorage). The refresh token is an HttpOnly cookie.
let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<(signedIn: boolean) => void>();

export const auth = {
  get token() {
    return accessToken;
  },
  set(token: string | null) {
    accessToken = token;
    listeners.forEach((l) => l(token !== null));
  },
  onChange(listener: (signedIn: boolean) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

async function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${API_URL}/api/v1/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'swisf' } })
    .then(async (res) => {
      if (!res.ok) return false;
      const body = (await res.json()) as Envelope<{ accessToken: string }>;
      if (!body.success) return false;
      auth.set(body.data.accessToken);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  const ok = await refreshing;
  if (!ok) auth.set(null);
  return ok;
}

type RequestOptions = { method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> };

export async function request<T>(path: string, opts: RequestOptions = {}, retried = false): Promise<{ data: T; message: string }> {
  if (!apiEnabled) throw new ApiError('The SWISF API is not configured', 0, 'API_DISABLED');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  opts.signal?.addEventListener('abort', () => controller.abort());
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1${path}`, {
      method: opts.method ?? 'GET',
      credentials: 'include',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    const aborted = (e as Error).name === 'AbortError';
    throw new ApiError(aborted ? 'The server took too long to respond. Please try again.' : 'Could not reach the server. Check your connection and try again.', 0, aborted ? 'TIMEOUT' : 'NETWORK');
  } finally {
    clearTimeout(timer);
  }

  // Expired access token: refresh once, then retry.
  if (res.status === 401 && accessToken && !retried && (await refreshSession())) return request<T>(path, opts, true);

  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!body) throw new ApiError('Unexpected response from the server', res.status);
  if (!body.success) {
    if (res.status === 401) auth.set(null);
    throw new ApiError(body.message, res.status, body.code, body.errors ?? []);
  }
  return { data: body.data, message: body.message };
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
};

// ── Endpoint types used by the site ──

export type LeadReceipt = { referenceNumber: string | null };
export type LeadOptions = { interestCategories: string[]; sponsorTiers: Array<{ id: string; name: string }> };
export type ApiSponsor = { id: string; name: string; logo: string; website: string | null };
export type ApiSponsors = { tiers: Array<{ id: string; name: string; isAnnounced: boolean; sponsors: ApiSponsor[] }>; unassigned: ApiSponsor[] };

import type { Profile } from "./types";

export const API_BASE_URL = "";

const TOKEN_KEY = "testportal_token";
const SESSION_HEADER = "X-TestPortal-Session";

let unauthorizedHandler: (() => void) | null = null;
let browserSession: string | null = null;
let sessionVersion = 0;

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

export function setAccessToken(token: string | null) {
  browserSession = null;
  sessionVersion++;
  if (token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_KEY);
  }
}

function getAccessToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getSessionVersion() {
  return sessionVersion;
}

export function hasSession() {
  return browserSession !== null || getAccessToken() !== null;
}

export async function restoreProfile(signal?: AbortSignal): Promise<Profile> {
  const version = sessionVersion;
  const response = await apiResponse("/api/auth/me", { signal });
  const profile: Profile = await response.json();
  if (!signal?.aborted && sessionVersion === version) {
    const restored = response.headers.get(SESSION_HEADER);
    if (browserSession !== restored) {
      browserSession = restored;
      sessionVersion++;
    }
  }
  return profile;
}

export async function closeSession() {
  if (browserSession !== null) {
    try {
      await apiResponse("/api/auth/logout", { method: "POST" });
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
    }
  }
  setAccessToken(null);
}

export async function apiResponse(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const token = getAccessToken();
  const remembered = browserSession;
  const version = sessionVersion;
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  } else if (remembered !== null) {
    headers.set(SESSION_HEADER, remembered);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (response.status === 401 && (token || remembered) && sessionVersion === version) {
    setAccessToken(null);
    unauthorizedHandler?.();
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = body?.detail;
    const message = Array.isArray(detail)
      ? detail.map((item: { msg: string }) => item.msg).join("; ")
      : detail;
    throw new ApiError(response.status, message ?? `Request failed: ${response.status}`);
  }

  return response;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await apiResponse(path, options);
  return response.status === 204 ? undefined as T : (await response.json()) as T;
}

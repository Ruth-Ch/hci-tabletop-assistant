// wrapper around fetch for the flask api.
// each browser tab counts as its own "console" and only the one holding the
// control token is allowed to send moves (any tab can press STOP though)

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

function makeId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const clientId: string = (() => {
  try {
    const existing = sessionStorage.getItem("console-id");
    if (existing) return existing;
    const id = makeId();
    sessionStorage.setItem("console-id", id);
    return id;
  } catch {
    return makeId();
  }
})();

let controlToken: string | null = null;
const tokenListeners = new Set<(t: string | null) => void>();

export function getToken() {
  return controlToken;
}
export function setToken(t: string | null) {
  controlToken = t;
  tokenListeners.forEach((fn) => fn(t));
}
export function onTokenChange(fn: (t: string | null) => void) {
  tokenListeners.add(fn);
  return () => tokenListeners.delete(fn);
}

export async function request<T = unknown>(method: string, path: string, body?: unknown, timeoutMs = 8000): Promise<T> {
  const headers: Record<string, string> = { "X-Client-Id": clientId };
  if (controlToken) headers["X-Control-Token"] = controlToken;
  if (method !== "GET") headers["Content-Type"] = "application/json";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
      signal: ctrl.signal,
    });
  } catch (err) {
    throw new ApiError("network", ctrl.signal.aborted ? "The control server did not respond in time" : "Cannot reach the control server", 0);
  } finally {
    clearTimeout(timer);
  }
  let data: unknown = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; message?: string };
    if (res.status === 423 && d.error === "not_controller") setToken(null);
    throw new ApiError(d.error ?? "error", d.message ?? `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),

  async claim(takeover = false) {
    const r = await request<{ token: string }>("POST", "/api/control/claim", { client_id: clientId, takeover });
    setToken(r.token);
    return r.token;
  },
  // STOP is sent with keepalive so it still goes out if the page is closing.
  stop(method: string = "button") {
    return fetch("/api/stop", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json", "X-Client-Id": clientId },
      body: JSON.stringify({ method }),
    });
  },
};

import { useEffect, useRef, useState } from "react";
import { apiRequest, REFRESH_INTERVAL_MS } from "../api";

export function useApiResource<T>(path: string | null, revision = 0, refreshOnFocus = false) {
  const [response, setResponse] = useState<{ path: string; revision: number; data?: T; error?: string }>();
  const [focusRevision, setFocusRevision] = useState(0);
  const inFlight = useRef(false);
  const attemptedAt = useRef(0);
  const current = response?.path === path ? response : null;

  useEffect(() => {
    if (!path) return;
    const request = new AbortController();
    attemptedAt.current = Date.now();
    inFlight.current = true;
    apiRequest<T>(path, { signal: request.signal }).then((data) => {
      if (!request.signal.aborted) setResponse({ path, revision, data });
    }).catch((failure: unknown) => {
      const error = failure instanceof Error ? failure.message : "Не удалось загрузить данные.";
      if (!request.signal.aborted) setResponse((previous) => ({
        path, revision, data: previous?.path === path ? previous.data : undefined, error,
      }));
    }).finally(() => {
      if (!request.signal.aborted) inFlight.current = false;
    });
    return () => {
      inFlight.current = false;
      request.abort();
    };
  }, [path, revision, focusRevision]);

  useEffect(() => {
    if (!path || !refreshOnFocus) return;
    function reload() {
      if (inFlight.current || Date.now() - attemptedAt.current < REFRESH_INTERVAL_MS) return;
      attemptedAt.current = Date.now();
      setFocusRevision((value) => value + 1);
    }
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [path, refreshOnFocus]);

  const error = current?.revision === revision ? current?.error : undefined;
  return { data: current?.data, error, loading: path !== null && current?.data === undefined && !error };
}

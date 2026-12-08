import { useEffect, useRef, useState } from "react";
import { apiResponse, getSessionVersion } from "../api";

const CACHE_BYTES = 12 * 1024 * 1024;
const CACHE_ENTRIES = 48;
const CACHE_TTL = 5 * 60_000;
let cacheSession = -1;
const cache = new Map<string, { blob: Blob; expires: number }>();
const requests = new Map<string, Promise<Blob>>();

function fetchImage(path: string): Promise<Blob> {
  const session = getSessionVersion();
  if (cacheSession !== session) {
    cache.clear();
    requests.clear();
    cacheSession = session;
  }
  const cached = cache.get(path);
  if (cached) {
    cache.delete(path);
    if (cached.expires > Date.now()) {
      cache.set(path, cached);
      return Promise.resolve(cached.blob);
    }
  }
  const pending = requests.get(path);
  if (pending) return pending;
  const request = apiResponse(path, { timeoutMs: 120_000 }).then((response) => response.blob()).then((blob) => {
    if (getSessionVersion() === session && blob.size <= CACHE_BYTES) {
      cache.set(path, { blob, expires: Date.now() + CACHE_TTL });
      let total = [...cache.values()].reduce((sum, item) => sum + item.blob.size, 0);
      for (const [key, item] of cache) {
        if (cache.size <= CACHE_ENTRIES && total <= CACHE_BYTES) break;
        cache.delete(key);
        total -= item.blob.size;
      }
    }
    return blob;
  }).finally(() => {
    if (requests.get(path) === request) requests.delete(path);
  });
  requests.set(path, request);
  return request;
}

export default function AuthenticatedImage({ path, file = null, lazy = false, className, placeholderClass }: {
  path: string | null;
  file?: Blob | null;
  lazy?: boolean;
  className: string;
  placeholderClass: string;
}) {
  const [source, setSource] = useState<{ path: string | null; file: Blob | null; url: string } | null>(null);
  const [visible, setVisible] = useState(!lazy || typeof IntersectionObserver === "undefined");
  const placeholder = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (visible || path === null || !placeholder.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setVisible(true);
    }, { rootMargin: "200px" });
    observer.observe(placeholder.current);
    return () => observer.disconnect();
  }, [path, visible]);

  useEffect(() => {
    if (!visible) return;
    const image = file ? Promise.resolve(file) : path !== null ? fetchImage(path) : null;
    if (!image) return;
    let active = true;
    let url: string | undefined;
    image.then((blob) => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setSource({ path, file, url });
    }).catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, file, visible]);

  if (source && source.path === path && source.file === file) return <img className={className} src={source.url} alt="" />;
  return <span ref={placeholder} className={`${className} ${placeholderClass}`} aria-hidden="true"><span /></span>;
}

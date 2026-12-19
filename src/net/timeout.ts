/**
 * fetch with a time limit. Every request to Supabase shares one HTTP/2 connection,
 * and when that connection dies silently, requests on it hang for minutes: a move's
 * save never finishes, the partner never sees it and the finish waits forever.
 * With a limit, the request fails, the app's usual error handling runs, and the next
 * attempt opens a fresh connection. `limitFor` picks the limit per request, so
 * uploads get longer. Uses only AbortController and timers (older Safari has
 * neither AbortSignal.any nor, before 16, AbortSignal.timeout).
 */
export function fetchWithTimeout(limitFor: (url: string, method: string) => number, base: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  return (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const ctrl = new AbortController();
    const outer = init.signal;
    const stop = () => ctrl.abort(outer?.reason);
    if (outer?.aborted) stop();
    else outer?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => ctrl.abort(new DOMException('The request took too long', 'TimeoutError')), limitFor(url, method));
    return base(input, { ...init, signal: ctrl.signal }).finally(() => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', stop);
    });
  };
}

/** 20s for ordinary calls; 2 minutes to upload a photo on a slow connection. */
export const supabaseLimit = (url: string, method: string) =>
  method !== 'GET' && url.includes('/storage/v1/object/') ? 120_000 : 20_000;

import type { BeforeSendEvent } from '@vercel/analytics';

/**
 * Vercel Web Analytics records page addresses. Room codes are invitations, so they
 * are replaced (`/r/[code]/play`), and query strings and hashes are dropped.
 */
export function scrubAnalytics(event: BeforeSendEvent): BeforeSendEvent | null {
  try {
    const url = new URL(event.url);
    url.pathname = url.pathname.replace(/^\/r\/[^/]+/, '/r/[code]');
    url.search = '';
    url.hash = '';
    return { ...event, url: url.toString() };
  } catch {
    return null;
  }
}

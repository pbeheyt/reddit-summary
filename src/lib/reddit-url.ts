import { ALLOWED_REDDIT_HOSTS } from '@/lib/constants';
import { parseHttpUrl } from '@/lib/url-safety';

export interface ParsedRedditUrl {
  postId: string;
  canonicalUrl: string;
}

export type RedditRoute =
  | { kind: 'post'; postId: string; canonicalUrl: string }
  | { kind: 'feed' }
  | { kind: 'ignored' };

const NON_FEED_PATH_PREFIXES = [
  '/settings',
  '/submit',
  '/chat',
  '/notifications',
  '/message',
  '/prefs',
  '/login',
  '/register',
  '/account',
];

export function isNonFeedRedditPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  return NON_FEED_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`)
  );
}

export function parseRedditPostUrl(rawUrl: string): ParsedRedditUrl | null {
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed || parsed.port !== '') {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_REDDIT_HOSTS.has(hostname)) {
    return null;
  }
  const scopedMatch = parsed.pathname.match(
    /^\/(r|u|user)\/([^/]+)\/comments\/([a-z0-9]+)(?:\/|$)/i
  );
  if (scopedMatch?.[1] && scopedMatch[2] && scopedMatch[3]) {
    const prefix = scopedMatch[1].toLowerCase();
    const target = scopedMatch[2];
    const postId = scopedMatch[3].toLowerCase();
    return {
      postId,
      canonicalUrl: `https://${hostname}/${prefix}/${target}/comments/${postId}`,
    };
  }
  const shortMatch = parsed.pathname.match(/^\/comments\/([a-z0-9]+)(?:\/|$)/i);
  if (shortMatch?.[1]) {
    const postId = shortMatch[1].toLowerCase();
    return {
      postId,
      canonicalUrl: `https://${hostname}/comments/${postId}`,
    };
  }
  return null;
}

export function resolveRedditRoute(rawUrl: string): RedditRoute {
  const parsed = parseRedditPostUrl(rawUrl);
  if (parsed) {
    return {
      kind: 'post',
      postId: parsed.postId,
      canonicalUrl: parsed.canonicalUrl,
    };
  }
  const url = parseHttpUrl(rawUrl);
  if (
    url &&
    url.port === '' &&
    ALLOWED_REDDIT_HOSTS.has(url.hostname.toLowerCase()) &&
    !isNonFeedRedditPath(url.pathname)
  ) {
    return { kind: 'feed' };
  }
  return { kind: 'ignored' };
}

export function getRouteKey(route: RedditRoute): string {
  if (route.kind === 'post') {
    return `post:${route.postId}`;
  }
  return route.kind;
}

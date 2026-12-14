import { MAX_LINKS_PER_POST } from '@/lib/constants';
import { parseSafePublicHttpUrl } from '@/lib/url-safety';

const IGNORED_DOMAINS = [
  'reddit.com',
  'redd.it',
  'imgur.com',
  'giphy.com',
  'tenor.com',
  'youtube.com',
  'youtu.be',
  'twitter.com',
  'x.com',
  'instagram.com',
  'tiktok.com',
  'twitch.tv',
  'streamable.com',
  'spotify.com',
  'discord.gg',
  'discord.com',
  'linkedin.com',
  'facebook.com',
  'patreon.com',
  'ko-fi.com',
  'buymeacoffee.com',
  'apps.apple.com',
  'play.google.com',
  'amzn.to',
];

const AMAZON_HOST_PATTERN = /(^|\.)amazon\.[a-z.]+$/i;

const IGNORED_EXTENSIONS =
  /\.(png|jpe?g|gif|webp|svg|bmp|ico|mp4|mov|webm|avi|mkv|mp3|wav|zip|tar|gz|7z|rar|exe|dmg|apk|pdf)$/i;

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'ref',
]);

function matchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function isRootHomepageParsedUrl(parsed: URL): boolean {
  return (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search;
}

function trimCandidateUrl(raw: string): string {
  let cleaned = raw.replace(/&amp;/g, '&').trim();
  let previous = '';
  while (cleaned !== previous) {
    previous = cleaned;
    cleaned = cleaned.replace(/[.,;!?:`*_~}]+$/, '');
    while (cleaned.endsWith(')')) {
      const opens = (cleaned.match(/\(/g) ?? []).length;
      const closes = (cleaned.match(/\)/g) ?? []).length;
      if (closes > opens) {
        cleaned = cleaned.slice(0, -1);
      } else {
        break;
      }
    }
  }
  return cleaned;
}

function getCanonicalLinkKey(parsed: URL): string {
  const clone = new URL(parsed.href);
  clone.hash = '';
  for (const key of Array.from(clone.searchParams.keys())) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) {
      clone.searchParams.delete(key);
    }
  }
  const pathname = clone.pathname.replace(/\/+$/, '') || '/';
  return `${clone.origin.toLowerCase()}${pathname}${clone.search}`;
}

function isExtractableParsedUrl(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  if (
    AMAZON_HOST_PATTERN.test(host) ||
    IGNORED_DOMAINS.some((domain) => matchesDomain(host, domain))
  ) {
    return false;
  }
  return !IGNORED_EXTENSIONS.test(parsed.pathname);
}

export function extractLinksFromPost(
  externalUrl: string | null,
  selftext: string
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const pushIfValid = (candidate: string, rejectHomepage: boolean): void => {
    if (result.length >= MAX_LINKS_PER_POST) {
      return;
    }
    const cleaned = trimCandidateUrl(candidate);
    const parsed = parseSafePublicHttpUrl(cleaned);
    if (
      !parsed ||
      !isExtractableParsedUrl(parsed) ||
      (rejectHomepage && isRootHomepageParsedUrl(parsed))
    ) {
      return;
    }
    const key = getCanonicalLinkKey(parsed);
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    result.push(cleaned);
  };

  if (externalUrl) {
    pushIfValid(externalUrl, false);
  }

  if (selftext && result.length < MAX_LINKS_PER_POST) {
    const matches = selftext.match(/https?:\/\/[^\s<>[\]"']+/g) ?? [];
    for (const url of matches) {
      pushIfValid(url, true);
    }
  }

  return result;
}

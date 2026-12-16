import { cancelStreamSafely, createTimeoutSignal } from '@/lib/abort';
import {
  JINA_READER_BASE_URL,
  MAX_LINKS_PER_POST,
  MAX_TOTAL_LINK_CHARS,
} from '@/lib/constants';
import { asPlainRecord } from '@/lib/guards';
import { isSafePublicHttpUrl } from '@/lib/url-safety';
import type { ExtractedLinkContent } from '@/types/summary';

const LINK_FETCH_TIMEOUT_MS = 20_000;
const MIN_USABLE_PROSE_CHARS = 160;
const INTERSTITIAL_MAX_CHARS = 1800;
const BLOCKED_TITLE_MAX_CHARS = 2500;
const BLOCKED_WARNING_RE =
  /\b(?:returned error\s+[45]\d\d|401|403|429|captcha|cloudflare|access denied|forbidden)\b/i;
const BLOCKED_TITLE_RE =
  /^(?:just a moment\.{0,3}|attention required!?|access denied|403 forbidden|404 not found|page not found|verify you are human|are you a robot\??|robot or human\??|security check|please verify|subscribe to read|sign in to continue)$/i;
const BLOCKED_INTERSTITIAL_RE =
  /(?:checking (?:if the site connection is secure|your browser)|enable javascript and cookies to continue|verify you are human|please complete the (?:security check|captcha)|ray id:\s*[a-f0-9]+|access to this page has been denied|you have been blocked|sorry,\s*you have been blocked|pardon our interruption|unusual traffic from your computer|subscribe to (?:continue reading|read the full|unlock this article)|this (?:article|content) is (?:for subscribers only|available exclusively to subscribers)|already a subscriber\?\s*(?:sign|log)\s*in|create a free account to continue reading|please disable your ad\s*blocker|we noticed you(?:'|’)re using an ad\s*blocker)/i;

export function cleanJinaMarkdown(rawContent: string): string {
  const normalized = rawContent.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return '';
  }

  const lines = normalized.split('\n');
  let startIndex = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]?.trim() ?? '';
    const next = lines[i + 1]?.trim() ?? '';
    const isAtxH1 = /^#\s+\S/.test(line);
    const isSetextH1 = line.length >= 12 && /^={3,}$/.test(next);
    if ((isAtxH1 || isSetextH1) && i < Math.floor(lines.length * 0.75)) {
      startIndex = i;
      break;
    }
  }

  const cleanedLines: string[] = [];
  for (const rawLine of lines.slice(startIndex)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1] !== '') {
        cleanedLines.push('');
      }
      continue;
    }
    if (/^!\[[^\]]*\]\([^)]+\)$/.test(trimmed)) {
      continue;
    }
    if (/^(?:[-*+]\s+)?\[[^\]]{1,90}\]\([^)]+\)$/.test(trimmed)) {
      continue;
    }
    if (/^[-*_]{3,}$/.test(trimmed)) {
      continue;
    }
    cleanedLines.push(rawLine);
  }

  return cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractProseForQualityCheck(content: string, title: string): string {
  const normalizedTitle = title.trim().toLowerCase();
  const bodyLines = content
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return false;
      }
      if (/^#{1,6}\s+/.test(trimmed) || /^={3,}$/.test(trimmed)) {
        return false;
      }
      if (normalizedTitle && trimmed.toLowerCase() === normalizedTitle) {
        return false;
      }
      return true;
    });

  return bodyLines
    .join(' ')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function isUsableExtractedContent(content: string, title: string): boolean {
  const primaryTitle = title.split(/\s+[|\-–—]\s+/)[0]?.trim() ?? '';
  if (
    primaryTitle &&
    BLOCKED_TITLE_RE.test(primaryTitle) &&
    content.length < BLOCKED_TITLE_MAX_CHARS
  ) {
    return false;
  }
  if (extractProseForQualityCheck(content, title).length < MIN_USABLE_PROSE_CHARS) {
    return false;
  }
  if (
    content.length < INTERSTITIAL_MAX_CHARS &&
    BLOCKED_INTERSTITIAL_RE.test(content)
  ) {
    return false;
  }
  return true;
}

function parseJinaJsonResponse(
  raw: unknown,
  url: string
): ExtractedLinkContent | null {
  const record = asPlainRecord(raw);
  if (typeof record?.code === 'number' && record.code >= 400) {
    return null;
  }
  const data = asPlainRecord(record?.data);
  if (!data || typeof data.content !== 'string') {
    return null;
  }
  if (typeof data.warning === 'string' && BLOCKED_WARNING_RE.test(data.warning)) {
    return null;
  }
  const content = cleanJinaMarkdown(data.content);
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  if (!content || !isUsableExtractedContent(content, title)) {
    return null;
  }
  return { url, title, content, origin: 'jina' };
}

function applyLinkCharBudget(
  items: ExtractedLinkContent[]
): ExtractedLinkContent[] {
  if (items.length === 0) {
    return [];
  }
  const indexed = items.map((item, idx) => ({ item, idx }));
  const sorted = [...indexed].sort(
    (a, b) => a.item.content.length - b.item.content.length
  );
  const limits = new Array<number>(items.length).fill(0);
  let remaining = MAX_TOTAL_LINK_CHARS;

  for (let i = 0; i < sorted.length; i += 1) {
    const entry = sorted[i]!;
    const share = Math.floor(remaining / (sorted.length - i));
    const allocated = Math.min(entry.item.content.length, share);
    limits[entry.idx] = allocated;
    remaining -= allocated;
  }

  return items.map((item, idx) => ({
    ...item,
    content: item.content.slice(0, limits[idx] ?? 0),
  }));
}

async function fetchSingleExtractedLink(
  url: string,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
  onLinkDone?: (url: string, result: ExtractedLinkContent | null) => void
): Promise<ExtractedLinkContent | null> {
  const fail = (): null => {
    if (!signal?.aborted) {
      onLinkDone?.(url, null);
    }
    return null;
  };

  const endpoint = `${JINA_READER_BASE_URL}/${url}`;
  const timeout = createTimeoutSignal(signal, LINK_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: timeout.signal,
    });
    if (!response.ok) {
      await cancelStreamSafely(response.body);
      return fail();
    }
    const extracted = parseJinaJsonResponse(await response.json(), url);
    if (!extracted) {
      return fail();
    }
    if (!signal?.aborted) {
      onLinkDone?.(url, extracted);
    }
    return extracted;
  } catch (error) {
    if (timeout.isExternalAbort(error)) {
      return null;
    }
    console.warn('[reddit-summary] Link extraction failed', url, error);
    return fail();
  } finally {
    timeout.cleanup();
  }
}

export function selectFetchableLinkUrls(urls: readonly string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    if (seen.has(url) || !isSafePublicHttpUrl(url)) {
      continue;
    }
    seen.add(url);
    unique.push(url);
    if (unique.length >= MAX_LINKS_PER_POST) {
      break;
    }
  }
  return unique;
}

export async function fetchExtractedLinks(
  urls: string[],
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  onLinkDone?: (url: string, result: ExtractedLinkContent | null) => void
): Promise<ExtractedLinkContent[]> {
  const safeUrls = selectFetchableLinkUrls(urls);
  if (safeUrls.length === 0) {
    return [];
  }

  const settled = await Promise.all(
    safeUrls.map((url) =>
      fetchSingleExtractedLink(url, signal, fetchImpl, onLinkDone)
    )
  );

  const succeeded = settled.filter(
    (item): item is ExtractedLinkContent => item !== null
  );
  return applyLinkCharBudget(succeeded);
}

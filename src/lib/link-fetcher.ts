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
const MIN_CLEANED_CONTENT_CHARS = 120;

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

  const cleaned = cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (
    cleaned.length < MIN_CLEANED_CONTENT_CHARS &&
    normalized.length > MIN_CLEANED_CONTENT_CHARS
  ) {
    return normalized;
  }
  return cleaned;
}

function parseJinaJsonResponse(
  raw: unknown,
  url: string
): ExtractedLinkContent | null {
  const record = asPlainRecord(raw);
  const data = asPlainRecord(record?.data);
  if (!data || typeof data.content !== 'string') {
    return null;
  }
  const content = cleanJinaMarkdown(data.content);
  if (!content) {
    return null;
  }
  const title = typeof data.title === 'string' ? data.title.trim() : '';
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

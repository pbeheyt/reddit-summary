import { ALLOWED_IMAGE_HOSTS, MAX_IMAGES_PER_POST } from '@/lib/constants';
import { asPlainRecord } from '@/lib/guards';
import { parseSafePublicHttpUrl } from '@/lib/url-safety';

const DIRECT_IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;
const VIDEO_EXT = /\.(mp4|webm|gifv|mov|avi|mkv)$/i;

const VIDEO_FORMATS = new Set(['mp4', 'webm', 'gifv']);

function unescapeUrl(raw: string): string {
  return raw.replace(/&amp;/g, '&').trim();
}

function getCanonicalImageKey(cleanedUrl: string): string {
  const parsed = parseSafePublicHttpUrl(cleanedUrl);
  if (!parsed) {
    return cleanedUrl;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'i.redd.it' || host === 'preview.redd.it') {
    const segment = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    const mediaMatch = segment.match(/([a-z0-9]+)\.[a-z0-9]+$/i);
    if (mediaMatch?.[1]) {
      return `redd.it:${mediaMatch[1].toLowerCase()}`;
    }
  }
  return `${host}${parsed.pathname}`;
}

export function isSupportedImageHostUrl(rawUrl: string): boolean {
  const parsed = parseSafePublicHttpUrl(rawUrl);
  if (!parsed) {
    return false;
  }
  if (VIDEO_EXT.test(parsed.pathname)) {
    return false;
  }
  const formatParam = parsed.searchParams.get('format')?.trim().toLowerCase();
  if (formatParam && VIDEO_FORMATS.has(formatParam)) {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_IMAGE_HOSTS.has(host)) {
    return true;
  }
  return DIRECT_IMAGE_EXT.test(parsed.pathname);
}

interface ImageUrlCollector {
  push: (candidate: string | null | undefined) => void;
  values: () => string[];
  count: () => number;
}

function createImageUrlCollector(): ImageUrlCollector {
  const seen = new Set<string>();
  const result: string[] = [];

  return {
    push: (candidate) => {
      if (!candidate || result.length >= MAX_IMAGES_PER_POST) {
        return;
      }
      const cleaned = unescapeUrl(candidate);
      if (!isSupportedImageHostUrl(cleaned)) {
        return;
      }
      const key = getCanonicalImageKey(cleaned);
      if (seen.has(key)) {
        return;
      }
      seen.add(key);
      result.push(cleaned);
    },
    values: () => result,
    count: () => result.length,
  };
}

function pickMediaItemUrl(rawItem: unknown): string | null {
  const item = asPlainRecord(rawItem);
  if (!item || item.status === 'failed') {
    return null;
  }
  if (typeof item.e === 'string' && item.e !== 'Image' && item.e !== 'AnimatedImage') {
    return null;
  }
  const source = asPlainRecord(item.s);
  const direct =
    typeof source?.u === 'string'
      ? source.u
      : typeof source?.gif === 'string'
        ? source.gif
        : null;
  if (direct) {
    return unescapeUrl(direct);
  }
  if (Array.isArray(item.p) && item.p.length > 0) {
    const largest = asPlainRecord(item.p[item.p.length - 1]);
    if (typeof largest?.u === 'string') {
      return unescapeUrl(largest.u);
    }
  }
  return null;
}

function collectMediaMetadata(
  src: Record<string, unknown>,
  collector: ImageUrlCollector
): void {
  const metadata = asPlainRecord(src.media_metadata);
  if (!metadata) {
    return;
  }
  const galleryData = src.is_gallery === true ? asPlainRecord(src.gallery_data) : null;
  const galleryItems = Array.isArray(galleryData?.items) ? galleryData.items : [];
  if (galleryItems.length > 0) {
    for (const rawEntry of galleryItems) {
      const entry = asPlainRecord(rawEntry);
      if (typeof entry?.media_id === 'string') {
        collector.push(pickMediaItemUrl(metadata[entry.media_id]));
      }
    }
    return;
  }
  for (const item of Object.values(metadata)) {
    collector.push(pickMediaItemUrl(item));
  }
}

function readPreviewSourceUrl(src: Record<string, unknown>): string | null {
  const preview = asPlainRecord(src.preview);
  const images = Array.isArray(preview?.images) ? preview.images : [];
  const firstImage = asPlainRecord(images[0]);
  const source = asPlainRecord(firstImage?.source);
  return typeof source?.url === 'string' ? source.url : null;
}

export function extractImagesFromRedditJson(
  postRaw: unknown,
  crosspostParent?: unknown
): string[] {
  const collector = createImageUrlCollector();

  const collectFrom = (rawSrc: unknown): void => {
    const src = asPlainRecord(rawSrc);
    if (!src) {
      return;
    }

    const urlCandidate = typeof src.url === 'string' ? src.url : null;
    if (src.is_gallery === true) {
      collectMediaMetadata(src, collector);
      collector.push(urlCandidate);
    } else {
      collector.push(urlCandidate);
      collectMediaMetadata(src, collector);
    }

    if (collector.count() === 0 && src.post_hint === 'image') {
      collector.push(readPreviewSourceUrl(src));
    }
  };

  collectFrom(postRaw);
  if (collector.count() === 0 && crosspostParent !== undefined) {
    collectFrom(crosspostParent);
  }

  return collector.values();
}

export function extractImagesFromDom(shredditPost: Element | null): string[] {
  if (!shredditPost) {
    return [];
  }
  const collector = createImageUrlCollector();

  collector.push(shredditPost.getAttribute('content-href'));

  const selectors = [
    'gallery-carousel img',
    'img#post-image',
    'shreddit-aspect-ratio img',
    'div[slot="post-media-container"] img',
  ];
  for (const selector of selectors) {
    const imgs = shredditPost.querySelectorAll(selector);
    for (const img of imgs) {
      const classAttr = img.getAttribute('class') ?? '';
      if (/\bblur(?:-[a-z0-9]+)?\b/i.test(classAttr)) {
        continue;
      }
      const src =
        img.getAttribute('src')?.trim() || img.getAttribute('data-lazy-src')?.trim();
      collector.push(src);
    }
  }

  return collector.values();
}

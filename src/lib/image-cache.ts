const MAX_CACHED_IMAGE_POSTS = 6;
const MAX_CACHED_IMAGE_BYTES = 24 * 1024 * 1024;
const IMAGE_CACHE_TTL_MS = 5 * 60_000;

export interface ImageCache {
  get: (postId: string, now?: number) => string[] | null;
  set: (postId: string, images: string[], now?: number) => void;
  delete: (postId: string) => void;
}

function estimateBytes(images: readonly string[]): number {
  let total = 0;
  for (const img of images) {
    total += img.length;
  }
  return total;
}

export function createImageCache(
  maxEntries = MAX_CACHED_IMAGE_POSTS,
  ttlMs = IMAGE_CACHE_TTL_MS,
  maxBytes = MAX_CACHED_IMAGE_BYTES
): ImageCache {
  const entries = new Map<string, { images: string[]; bytes: number; savedAt: number }>();
  let totalBytes = 0;

  const removeEntry = (key: string): void => {
    const existing = entries.get(key);
    if (!existing) {
      return;
    }
    totalBytes -= existing.bytes;
    entries.delete(key);
  };

  const pruneExpired = (now: number): void => {
    for (const [key, value] of entries) {
      if (now - value.savedAt > ttlMs) {
        removeEntry(key);
      }
    }
  };

  return {
    get: (postId, now = Date.now()) => {
      const hit = entries.get(postId);
      if (!hit) {
        return null;
      }
      if (now - hit.savedAt > ttlMs) {
        removeEntry(postId);
        return null;
      }
      entries.delete(postId);
      entries.set(postId, hit);
      return [...hit.images];
    },
    set: (postId, images, now = Date.now()) => {
      pruneExpired(now);
      removeEntry(postId);
      const copy = [...images];
      const bytes = estimateBytes(copy);
      if (bytes > maxBytes) {
        return;
      }
      entries.set(postId, { images: copy, bytes, savedAt: now });
      totalBytes += bytes;
      while (entries.size > maxEntries || totalBytes > maxBytes) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        removeEntry(oldestKey);
      }
    },
    delete: (postId) => {
      removeEntry(postId);
    },
  };
}

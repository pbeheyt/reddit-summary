import { cancelStreamSafely, createTimeoutSignal } from '@/lib/abort';
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_POST } from '@/lib/constants';
import { isSupportedImageHostUrl } from '@/lib/image-extractor';

const IMAGE_FETCH_TIMEOUT_MS = 12_000;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

async function readResponseBytesBounded(
  response: Response,
  maxBytes: number
): Promise<Uint8Array | null> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await cancelStreamSafely(response.body);
      return null;
    }
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > maxBytes) {
      return null;
    }
    return new Uint8Array(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await cancelStreamSafely(reader);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) {
    return null;
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function fetchSingleEncodedImage(
  url: string,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch
): Promise<string | null> {
  const timeout = createTimeoutSignal(signal, IMAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      credentials: 'omit',
      signal: timeout.signal,
    });
    if (!response.ok) {
      await cancelStreamSafely(response.body);
      return null;
    }
    if (response.url && !isSupportedImageHostUrl(response.url)) {
      await cancelStreamSafely(response.body);
      return null;
    }
    const rawMime = ((response.headers.get('content-type') ?? '').split(';')[0] ?? '')
      .trim()
      .toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(rawMime)) {
      await cancelStreamSafely(response.body);
      return null;
    }
    const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;

    const bytes = await readResponseBytesBounded(response, MAX_IMAGE_BYTES);
    if (!bytes) {
      return null;
    }

    return `data:${mime};base64,${uint8ArrayToBase64(bytes)}`;
  } catch (error) {
    if (!timeout.isExternalAbort(error)) {
      console.warn('[reddit-summary] Failed to fetch image', url, error);
    }
    return null;
  } finally {
    timeout.cleanup();
  }
}

export async function fetchEncodedImages(
  urls: string[],
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<string[]> {
  const bounded = urls
    .filter((url) => isSupportedImageHostUrl(url))
    .slice(0, MAX_IMAGES_PER_POST);
  if (bounded.length === 0) {
    return [];
  }

  const settled = await Promise.all(
    bounded.map((url) => fetchSingleEncodedImage(url, signal, fetchImpl))
  );

  return settled.filter((item): item is string => item !== null);
}

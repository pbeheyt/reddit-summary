import { describe, expect, it, vi } from 'vitest';
import {
  extractImagesFromDom,
  extractImagesFromRedditJson,
  isSupportedImageHostUrl,
} from '@/lib/image-extractor';
import { fetchEncodedImages } from '@/lib/image-fetcher';

describe('image-extractor', () => {
  it('recognizes supported Reddit and Imgur image URLs', () => {
    expect(isSupportedImageHostUrl('https://i.redd.it/abc123.jpg')).toBe(true);
    expect(isSupportedImageHostUrl('https://preview.redd.it/xyz.png?width=640')).toBe(true);
    expect(isSupportedImageHostUrl('https://i.imgur.com/test.webp')).toBe(true);
    expect(isSupportedImageHostUrl('https://example.com/chart.png')).toBe(true);
    expect(isSupportedImageHostUrl('https://example.com/article')).toBe(false);
  });

  it('extracts single direct image post from Reddit JSON', () => {
    const urls = extractImagesFromRedditJson({
      post_hint: 'image',
      url: 'https://i.redd.it/goog-chart.png',
    });
    expect(urls).toEqual(['https://i.redd.it/goog-chart.png']);
  });

  it('extracts gallery images in order and caps at MAX_IMAGES_PER_POST (4)', () => {
    const urls = extractImagesFromRedditJson({
      is_gallery: true,
      gallery_data: {
        items: [
          { media_id: 'a' },
          { media_id: 'b' },
          { media_id: 'c' },
          { media_id: 'd' },
          { media_id: 'e' },
        ],
      },
      media_metadata: {
        a: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/a.jpg?a=1&amp;b=2' } },
        b: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/b.png' } },
        c: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/c.webp' } },
        d: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/d.jpg' } },
        e: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/e.jpg' } },
      },
    });
    expect(urls).toEqual([
      'https://preview.redd.it/a.jpg?a=1&b=2',
      'https://preview.redd.it/b.png',
      'https://preview.redd.it/c.webp',
      'https://preview.redd.it/d.jpg',
    ]);
  });

  it('falls back to crosspost parent images when outer post has none', () => {
    const urls = extractImagesFromRedditJson(
      { url: 'https://www.reddit.com/r/sub/comments/123' },
      { post_hint: 'image', url: 'https://i.redd.it/cross.jpg' }
    );
    expect(urls).toEqual(['https://i.redd.it/cross.jpg']);
  });

  it('extracts images from DOM shreddit-post', () => {
    const el = document.createElement('div');
    el.innerHTML = `
      <div slot="post-media-container">
        <img id="post-image" src="https://i.redd.it/dom-img.png" />
      </div>
    `;
    expect(extractImagesFromDom(el)).toEqual(['https://i.redd.it/dom-img.png']);
  });

  it('fetches and base64-encodes images cleanly', async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(bytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      })
    );
    const encoded = await fetchEncodedImages(
      ['https://i.redd.it/test.png'],
      undefined,
      mockFetch as unknown as typeof fetch
    );
    expect(encoded).toEqual(['data:image/png;base64,iVBORw==']);
  });

  it('rejette SSRF, vidéos Imgur, MIME non-image et images dépassant MAX_IMAGE_BYTES', async () => {
    expect(isSupportedImageHostUrl('http://127.0.0.1/secret.png')).toBe(false);
    expect(isSupportedImageHostUrl('http://100.64.0.1/a.jpg')).toBe(false);
    expect(isSupportedImageHostUrl('https://i.imgur.com/clip.mp4')).toBe(false);

    const htmlFetch = vi.fn().mockResolvedValue(
      new Response('<html>denied</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    );
    const rejectedMime = await fetchEncodedImages(
      ['https://i.redd.it/not-image.png'],
      undefined,
      htmlFetch as unknown as typeof fetch
    );
    expect(rejectedMime).toEqual([]);

    const oversizedFetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array(10), {
        status: 200,
        headers: {
          'Content-Type': 'image/png',
          'Content-Length': String(10 * 1024 * 1024),
        },
      })
    );
    const rejectedSize = await fetchEncodedImages(
      ['https://i.redd.it/huge.png'],
      undefined,
      oversizedFetch as unknown as typeof fetch
    );
    expect(rejectedSize).toEqual([]);
  });

  it('supporte data-lazy-src quand src est une chaîne vide', () => {
    const el = document.createElement('div');
    el.innerHTML = `
      <div slot="post-media-container">
        <img src="" data-lazy-src="https://preview.redd.it/lazy.webp" />
      </div>
    `;
    expect(extractImagesFromDom(el)).toEqual(['https://preview.redd.it/lazy.webp']);
  });
});

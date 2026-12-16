import { describe, expect, it, vi } from 'vitest';
import { extractLinksFromPost } from '@/lib/link-extractor';
import { cleanJinaMarkdown, fetchExtractedLinks } from '@/lib/link-fetcher';

const isExtractable = (url: string): boolean => extractLinksFromPost(url, '').length === 1;

describe('link-extractor & jina fetcher', () => {
  it('filtre les domaines médias/sociaux, non-éditoriaux et extensions binaires', () => {
    expect(isExtractable('https://www.forbes.com/sites/test/article')).toBe(true);
    expect(isExtractable('https://i.redd.it/abc.jpg')).toBe(false);
    expect(isExtractable('https://www.youtube.com/watch?v=123')).toBe(false);
    expect(isExtractable('https://example.com/photo.png')).toBe(false);
    expect(isExtractable('https://www.amazon.fr/dp/B000123')).toBe(false);
    expect(isExtractable('https://discord.gg/mon-serveur')).toBe(false);
    expect(isExtractable('https://play.google.com/store/apps/details?id=foo')).toBe(false);
  });

  it('priorise externalUrl et plafonne à 2 liens dédupliqués', () => {
    const links = extractLinksFromPost(
      'https://example.com/main',
      'Voir aussi https://example.com/main, https://blog.dev/post-1 et https://blog.dev/post-2'
    );
    expect(links).toEqual(['https://example.com/main', 'https://blog.dev/post-1']);
  });

  it('ignore les homepages dans selftext mais conserve une homepage en externalUrl', () => {
    const fromSelftext = extractLinksFromPost(
      null,
      'Outil testé : https://outil.dev/ et article complet https://blog.dev/benchmark'
    );
    expect(fromSelftext).toEqual(['https://blog.dev/benchmark']);

    const fromExternal = extractLinksFromPost('https://outil.dev/', '');
    expect(fromExternal).toEqual(['https://outil.dev/']);
  });

  it('bloque les cibles SSRF privées/internes et préserve les parenthèses Wikipedia', () => {
    expect(isExtractable('http://127.0.0.1:8080/admin')).toBe(false);
    expect(isExtractable('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isExtractable('http://100.64.0.1:4000/v1/models')).toBe(false);
    expect(isExtractable('http://intranet.internal/v1/models')).toBe(false);
    expect(isExtractable('http://localhost/secret')).toBe(false);
    expect(isExtractable('http://[::1]/secret')).toBe(false);

    const wiki = extractLinksFromPost(
      null,
      'Voir (https://en.wikipedia.org/wiki/Rust_(programming_language)).'
    );
    expect(wiki).toEqual(['https://en.wikipedia.org/wiki/Rust_(programming_language)']);
  });

  it('nettoie le préambule de navigation Jina et respecte le budget + abort', async () => {
    const cleaned = cleanJinaMarkdown(
      [
        '[Menu](https://example.com/menu)',
        '[Login](https://example.com/login)',
        '# Titre Article',
        '![hero](https://example.com/hero.jpg)',
        'Contenu principal suffisamment long pour dépasser le seuil minimal de nettoyage et vérifier que les paragraphes sont bien conservés.',
        '---',
      ].join('\n')
    );
    expect(cleaned).toBe(
      '# Titre Article\nContenu principal suffisamment long pour dépasser le seuil minimal de nettoyage et vérifier que les paragraphes sont bien conservés.'
    );

    const controller = new AbortController();
    const onDone = vi.fn();
    const abortFetch = vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError'));
    controller.abort();

    const abortedRes = await fetchExtractedLinks(
      ['https://example.com/a'],
      controller.signal,
      abortFetch as unknown as typeof fetch,
      onDone
    );
    expect(abortedRes).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();

    const longText = 'x'.repeat(10000);
    const mixedFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 200,
            data: { title: 'Ok', content: longText },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('', { status: 500 }));

    const res = await fetchExtractedLinks(
      ['https://example.com/a', 'https://example.com/b'],
      undefined,
      mixedFetch as unknown as typeof fetch
    );
    expect(mixedFetch).toHaveBeenCalledWith(
      'https://r.jina.ai/https://example.com/a',
      expect.objectContaining({ method: 'GET' })
    );
    expect(res).toHaveLength(1);
    expect(res[0]?.origin).toBe('jina');
    expect(res[0]?.content.length).toBe(10000);
  });

  it('rejette les pages paywall, anti-bot, erreurs Jina ou sans prose exploitable', async () => {
    const blockedPayloads = [
      { code: 403, data: { title: 'Blocked', content: 'x'.repeat(500) } },
      {
        code: 200,
        data: {
          title: 'Article',
          warning: 'Target URL returned error 403: Forbidden',
          content: 'x'.repeat(500),
        },
      },
      {
        code: 200,
        data: {
          title: 'Just a moment...',
          content:
            'Checking if the site connection is secure. Enable JavaScript and cookies to continue. ' +
            'Ray ID: 98ab12cd34ef5678. Please wait while we verify your browser session.',
        },
      },
      {
        code: 200,
        data: {
          title: 'Breaking News',
          content:
            'Subscribe to continue reading this exclusive report. Already a subscriber? Sign in to unlock this article and read the full investigation today.',
        },
      },
      {
        code: 200,
        data: {
          title: 'Short',
          content: '# Short\n[Home](https://example.com)\n[Login](https://example.com/login)\nOnly a tiny stub.',
        },
      },
    ];

    for (const payload of blockedPayloads) {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));
      const res = await fetchExtractedLinks(
        ['https://example.com/blocked'],
        undefined,
        mockFetch as unknown as typeof fetch
      );
      expect(res).toEqual([]);
    }

    const longArticle =
      'An independent security analysis of Cloudflare mitigation and paywall architectures. ' +
      'Researchers measured latency, caching behavior, and edge routing across multiple regions. '.repeat(
        25
      );
    const validFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 200,
          data: { title: 'Deep Dive on Cloudflare and Paywalls', content: longArticle },
        }),
        { status: 200 }
      )
    );
    const validRes = await fetchExtractedLinks(
      ['https://example.com/deep-dive'],
      undefined,
      validFetch as unknown as typeof fetch
    );
    expect(validRes).toHaveLength(1);
    expect(validRes[0]?.title).toBe('Deep Dive on Cloudflare and Paywalls');
  });
});

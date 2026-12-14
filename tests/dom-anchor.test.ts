import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractPostUrlFromPost,
  findActionBarContainer,
  findShredditPostById,
} from '@/lib/dom-anchor';
import { getRouteKey, resolveRedditRoute } from '@/lib/reddit-url';

describe('resolveRedditRoute & getRouteKey', () => {
  it('produit une clé identique pour le même post malgré query, hash ou slug différents', () => {
    const base = resolveRedditRoute(
      'https://www.reddit.com/r/LocalLLaMA/comments/1abc23/title_one/'
    );
    const withQuery = resolveRedditRoute(
      'https://www.reddit.com/r/LocalLLaMA/comments/1abc23/title_one/?tl=fr&rdt=999'
    );
    const withHash = resolveRedditRoute(
      'https://www.reddit.com/r/LocalLLaMA/comments/1abc23#t1_xyz'
    );
    const shSubdomain = resolveRedditRoute(
      'https://sh.reddit.com/r/LocalLLaMA/comments/1abc23/other_slug/'
    );

    expect(getRouteKey(base)).toBe('post:1abc23');
    expect(getRouteKey(withQuery)).toBe('post:1abc23');
    expect(getRouteKey(withHash)).toBe('post:1abc23');
    expect(getRouteKey(shSubdomain)).toBe('post:1abc23');
  });

  it('regroupe les pages feed sous la même clé et ignore les pages non-feed / old.reddit.com', () => {
    expect(getRouteKey(resolveRedditRoute('https://www.reddit.com/'))).toBe('feed');
    expect(getRouteKey(resolveRedditRoute('https://www.reddit.com/r/france/?sort=top'))).toBe(
      'feed'
    );
    expect(getRouteKey(resolveRedditRoute('https://www.reddit.com/settings/account'))).toBe(
      'ignored'
    );
    expect(
      getRouteKey(
        resolveRedditRoute('https://old.reddit.com/r/france/comments/1abc23/test/')
      )
    ).toBe('ignored');
  });
});

describe('findShredditPostById', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('ignore un shreddit-post obsolète du feed et sélectionne uniquement le post cible', () => {
    document.body.innerHTML = `
      <main>
        <shreddit-post id="t3_oldfeed" permalink="/r/news/comments/oldfeed/old/"></shreddit-post>
        <shreddit-post id="t3_target99" permalink="/r/tech/comments/target99/new/"></shreddit-post>
      </main>
    `;

    const match = findShredditPostById(document, 'target99');
    expect(match?.getAttribute('id')).toBe('t3_target99');
    expect(findShredditPostById(document, 'missing123')).toBeNull();
  });

  it('privilégie le shreddit-post parent devant un crosspost imbriqué', () => {
    document.body.innerHTML = `
      <shreddit-post id="t3_outer" permalink="/r/sub/comments/outer/test/">
        <shreddit-post id="t3_inner" permalink="/r/other/comments/inner/child/"></shreddit-post>
      </shreddit-post>
    `;

    expect(findShredditPostById(document, 'outer')?.getAttribute('id')).toBe('t3_outer');
    expect(findShredditPostById(document, 'inner')?.getAttribute('id')).toBe('t3_inner');
  });

  it('exclut les cartes du feed avec le même postId quand excludeFeedCards est actif', () => {
    document.body.innerHTML = `
      <shreddit-feed>
        <article>
          <shreddit-post
            id="t3_same42"
            feedindex="0"
            view-context="AggregateFeed"
            permalink="/r/tech/comments/same42/test/"
          ></shreddit-post>
        </article>
      </shreddit-feed>
    `;

    expect(
      findShredditPostById(document, 'same42', { excludeFeedCards: true })
    ).toBeNull();
    expect(findShredditPostById(document, 'same42')).not.toBeNull();

    document.body.innerHTML = `
      <main>
        <shreddit-post
          id="t3_same42"
          view-context="CommentsPage"
          permalink="/r/tech/comments/same42/test/"
        ></shreddit-post>
      </main>
    `;

    expect(
      findShredditPostById(document, 'same42', { excludeFeedCards: true })?.getAttribute('id')
    ).toBe('t3_same42');
  });

  it('matche via a[slot="full-post-link"] si id et permalink sont absents', () => {
    document.body.innerHTML = `
      <shreddit-post>
        <a slot="full-post-link" href="/r/typescript/comments/link77/some_title/"></a>
      </shreddit-post>
    `;

    const match = findShredditPostById(document, 'link77');
    expect(match).not.toBeNull();
  });
});

describe('extractPostUrlFromPost', () => {
  it('utilise l attribut permalink puis le repli a[slot="full-post-link"] sans capturer de crosspost ni lien selftext', () => {
    const postWithAttr = document.createElement('shreddit-post');
    postWithAttr.setAttribute('permalink', '/r/france/comments/abc123/titre/?utm_source=x');
    expect(extractPostUrlFromPost(postWithAttr, 'https://sh.reddit.com')?.canonicalUrl ?? null).toBe(
      'https://sh.reddit.com/r/france/comments/abc123'
    );

    const postWithLink = document.createElement('shreddit-post');
    postWithLink.innerHTML =
      '<a slot="full-post-link" href="/r/france/comments/def456/titre/"></a>';
    expect(extractPostUrlFromPost(postWithLink, 'https://www.reddit.com')?.canonicalUrl ?? null).toBe(
      'https://www.reddit.com/r/france/comments/def456'
    );

    const postWithBodyLinkOnly = document.createElement('shreddit-post');
    postWithBodyLinkOnly.innerHTML =
      '<div slot="text-body"><a href="/r/other/comments/wrong1/other/">autre post</a></div>';
    expect(extractPostUrlFromPost(postWithBodyLinkOnly, 'https://www.reddit.com')).toBeNull();

    const outerWithNested = document.createElement('shreddit-post');
    outerWithNested.innerHTML = `
      <shreddit-post>
        <a slot="full-post-link" href="/r/other/comments/nested1/inner/"></a>
      </shreddit-post>
    `;
    expect(extractPostUrlFromPost(outerWithNested, 'https://www.reddit.com')).toBeNull();
  });

  it('extrait postId même avec query ou hash sans slash final', () => {
    document.body.innerHTML = `
      <shreddit-post permalink="/r/tech/comments/qhash1?tl=fr"></shreddit-post>
      <shreddit-post permalink="/r/tech/comments/qhash2#t1_abc"></shreddit-post>
    `;
    expect(findShredditPostById(document, 'qhash1')).not.toBeNull();
    expect(findShredditPostById(document, 'qhash2')).not.toBeNull();
  });
});

describe('findActionBarContainer', () => {
  it('privilégie le groupe interne autour du bouton Partager devant le conteneur externe action-row', () => {
    const post = document.createElement('shreddit-post');
    const sr = post.attachShadow({ mode: 'open' });
    sr.innerHTML = `
      <div data-testid="action-row" class="justify-between">
        <div class="inner-left-actions">
          <shreddit-post-share-button></shreddit-post-share-button>
        </div>
      </div>
    `;
    expect(findActionBarContainer(post)?.className).toBe('inner-left-actions');
  });

  it('localise la barre d actions via shadowRoot (share, comments ou action-row) et light DOM', () => {
    const shadowPost = document.createElement('shreddit-post');
    const sr = shadowPost.attachShadow({ mode: 'open' });
    sr.innerHTML = '<div class="bar"><shreddit-post-share-button></shreddit-post-share-button></div>';
    expect(findActionBarContainer(shadowPost)?.className).toBe('bar');

    const commentsOnlyPost = document.createElement('shreddit-post');
    const sr2 = commentsOnlyPost.attachShadow({ mode: 'open' });
    sr2.innerHTML =
      '<div class="actions"><a data-post-click-location="comments-button"></a></div>';
    expect(findActionBarContainer(commentsOnlyPost)?.className).toBe('actions');

    const lightDomPost = document.createElement('shreddit-post');
    lightDomPost.innerHTML = '<div data-testid="action-row"></div>';
    expect(findActionBarContainer(lightDomPost)?.getAttribute('data-testid')).toBe(
      'action-row'
    );
  });
});

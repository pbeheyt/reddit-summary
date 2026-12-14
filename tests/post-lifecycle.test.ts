import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mountPostController,
  type MountedPostUi,
} from '@/entrypoints/reddit.content/post-controller';
import { mountSummaryWidget } from '@/entrypoints/reddit.content/ui';

vi.mock('@/lib/preferences', () => ({
  DEFAULT_PREFERENCES: {
    includeComments: true,
    includeLinks: true,
    includeImages: true,
  },
  getPreferences: async () => ({
    includeComments: true,
    includeLinks: true,
    includeImages: true,
  }),
  savePreferences: async () => ({
    includeComments: true,
    includeLinks: true,
    includeImages: true,
  }),
}));

async function flushAll(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 20));
}

function makeShredditPost(postId: string): HTMLElement {
  const post = document.createElement('shreddit-post');
  post.setAttribute('id', `t3_${postId}`);
  post.setAttribute('permalink', `/r/programming/comments/${postId}/title/`);
  const sr = post.attachShadow({ mode: 'open' });
  sr.innerHTML =
    '<div class="action-bar"><shreddit-post-share-button></shreddit-post-share-button></div>';
  return post;
}

describe('mountPostController SPA & self-healing', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('ignore un shreddit-post obsolète du feed puis se monte dès l arrivée du bon post', async () => {
    const main = document.createElement('main');
    const staleFeedPost = makeShredditPost('oldfeed');
    main.appendChild(staleFeedPost);
    document.body.appendChild(main);

    const setAnchor = vi.fn();
    const ensureMounted = vi.fn();
    const remove = vi.fn();
    const shadowHost = document.createElement('zen-reddit-summary');

    const createUi = vi.fn(
      async (_postEl: Element): Promise<MountedPostUi> => ({
        shadowHost,
        handle: { setAnchor, ensureMounted, freeze: vi.fn(), cleanup: remove },
        remove: () => {
          shadowHost.remove();
          remove();
        },
      })
    );

    const controller = mountPostController(
      {
        postId: 'target123',
        canonicalUrl: 'https://www.reddit.com/r/programming/comments/target123',
      },
      createUi,
      document
    );

    await flushAll();
    expect(createUi).not.toHaveBeenCalled();

    const targetPost = makeShredditPost('target123');
    main.replaceChildren(targetPost);
    await flushAll();

    expect(createUi).toHaveBeenCalledTimes(1);
    expect(createUi.mock.calls[0]?.[0]).toBe(targetPost);
    expect(targetPost.nextElementSibling).toBe(shadowHost);

    controller.cleanup();
    expect(shadowHost.isConnected).toBe(false);
  });

  it('ré-ancre le widget existant sans le détruire si Shreddit remplace shreddit-post', async () => {
    const main = document.createElement('main');
    const firstPost = makeShredditPost('swap77');
    main.appendChild(firstPost);
    document.body.appendChild(main);

    const setAnchor = vi.fn();
    const ensureMounted = vi.fn();
    const shadowHost = document.createElement('zen-reddit-summary');

    const createUi = vi.fn(async (): Promise<MountedPostUi> => ({
      shadowHost,
      handle: { setAnchor, ensureMounted, freeze: vi.fn(), cleanup: vi.fn() },
      remove: () => shadowHost.remove(),
    }));

    const controller = mountPostController(
      {
        postId: 'swap77',
        canonicalUrl: 'https://www.reddit.com/r/programming/comments/swap77',
      },
      createUi,
      document
    );

    await flushAll();
    expect(createUi).toHaveBeenCalledTimes(1);
    expect(firstPost.nextElementSibling).toBe(shadowHost);

    const replacedPost = makeShredditPost('swap77');
    main.replaceChildren(replacedPost);
    await flushAll();

    expect(createUi).toHaveBeenCalledTimes(1);
    expect(replacedPost.nextElementSibling).toBe(shadowHost);
    expect(setAnchor).toHaveBeenLastCalledWith(replacedPost);

    controller.cleanup();
  });

  it('guérit les boutons Résumer et Copier dans ui.ts après wipe Lit et ré-ancrage', async () => {
    const container = document.createElement('div');
    const post1 = makeShredditPost('uiheal1');
    document.body.append(post1, container);

    const widget = mountSummaryWidget(
      container,
      {
        postId: 'uiheal1',
        canonicalUrl: 'https://www.reddit.com/r/programming/comments/uiheal1',
      },
      post1
    );

    expect(
      post1.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(2);

    post1.shadowRoot!.innerHTML =
      '<div class="rehydrated"><shreddit-post-share-button></shreddit-post-share-button></div>';
    await flushAll();

    expect(
      post1.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(2);

    const post2 = makeShredditPost('uiheal1');
    post1.replaceWith(post2);
    widget.setAnchor(post2);
    await flushAll();

    expect(
      post2.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(2);

    widget.cleanup();
    expect(
      post2.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(0);
  });

  it('n attache pas le widget sur la carte du feed du même postId avant le chargement de la page post', async () => {
    const feed = document.createElement('shreddit-feed');
    const feedCard = makeShredditPost('flash42');
    feedCard.setAttribute('feedindex', '0');
    feedCard.setAttribute('view-context', 'AggregateFeed');
    feed.appendChild(feedCard);
    document.body.appendChild(feed);

    const shadowHost = document.createElement('zen-reddit-summary');
    const createUi = vi.fn(
      async (_postEl: Element): Promise<MountedPostUi> => ({
        shadowHost,
        handle: { setAnchor: vi.fn(), ensureMounted: vi.fn(), freeze: vi.fn(), cleanup: vi.fn() },
        remove: () => shadowHost.remove(),
      })
    );

    const controller = mountPostController(
      {
        postId: 'flash42',
        canonicalUrl: 'https://www.reddit.com/r/programming/comments/flash42',
      },
      createUi,
      document
    );

    await flushAll();
    expect(createUi).not.toHaveBeenCalled();

    const main = document.createElement('main');
    const realPost = makeShredditPost('flash42');
    realPost.setAttribute('view-context', 'CommentsPage');
    main.appendChild(realPost);
    feed.replaceWith(main);
    await flushAll();

    expect(createUi).toHaveBeenCalledTimes(1);
    expect(createUi.mock.calls[0]?.[0]).toBe(realPost);
    expect(realPost.nextElementSibling).toBe(shadowHost);

    controller.cleanup();
  });

  it('ne crashe pas quand customElements vaut null (isolated world Chrome MV3)', async () => {
    const originalCustomElements = Object.getOwnPropertyDescriptor(
      window,
      'customElements'
    );
    Object.defineProperty(window, 'customElements', {
      configurable: true,
      value: null,
    });

    try {
      const container = document.createElement('div');
      const post = makeShredditPost('chromeiso1');
      document.body.append(post, container);

      const widget = mountSummaryWidget(
        container,
        {
          postId: 'chromeiso1',
          canonicalUrl: 'https://www.reddit.com/r/programming/comments/chromeiso1',
        },
        post
      );

      const buttons = post.shadowRoot?.querySelectorAll(
        '[data-zen-reddit-summary-btn="true"]'
      );
      expect(buttons?.length).toBe(2);
      widget.cleanup();
    } finally {
      if (originalCustomElements) {
        Object.defineProperty(window, 'customElements', originalCustomElements);
      }
    }
  });

  it('plafonne les retries si createUi renvoie null en continu', async () => {
    vi.useFakeTimers();
    try {
      const main = document.createElement('main');
      main.appendChild(makeShredditPost('retrycap1'));
      document.body.appendChild(main);

      const createUi = vi.fn(async (): Promise<MountedPostUi | null> => null);

      const controller = mountPostController(
        {
          postId: 'retrycap1',
          canonicalUrl: 'https://www.reddit.com/r/programming/comments/retrycap1',
        },
        createUi,
        document
      );

      await vi.advanceTimersByTimeAsync(30_000);
      expect(createUi).toHaveBeenCalledTimes(8);

      await vi.advanceTimersByTimeAsync(30_000);
      expect(createUi).toHaveBeenCalledTimes(8);

      controller.cleanup();
    } finally {
      vi.useRealTimers();
    }
  });

  it('signale isCancelled et détruit l UI si cleanup survient pendant createUi', async () => {
    const main = document.createElement('main');
    main.appendChild(makeShredditPost('cancel1'));
    document.body.appendChild(main);

    let resolveCreate!: (ui: MountedPostUi | null) => void;
    const remove = vi.fn();
    const shadowHost = document.createElement('zen-reddit-summary');

    const createUi = vi.fn(
      (_postEl: Element, _info: unknown, _isCancelled: () => boolean) =>
        new Promise<MountedPostUi | null>((resolve) => {
          resolveCreate = resolve;
        })
    );

    const controller = mountPostController(
      {
        postId: 'cancel1',
        canonicalUrl: 'https://www.reddit.com/r/programming/comments/cancel1',
      },
      createUi,
      document
    );

    expect(createUi).toHaveBeenCalledTimes(1);
    const isCancelled = createUi.mock.calls[0]?.[2];
    expect(isCancelled?.()).toBe(false);

    controller.cleanup();
    expect(isCancelled?.()).toBe(true);

    resolveCreate({
      shadowHost,
      handle: { setAnchor: vi.fn(), ensureMounted: vi.fn(), freeze: vi.fn(), cleanup: vi.fn() },
      remove,
    });
    await flushAll();

    expect(remove).toHaveBeenCalledTimes(1);
    expect(shadowHost.isConnected).toBe(false);
  });

  it('gèle le DOM en transition preserveDom puis purge dès que le post quitte le DOM', async () => {
    const main = document.createElement('main');
    const post = makeShredditPost('leave1');
    main.appendChild(post);
    document.body.appendChild(main);

    const freeze = vi.fn();
    const remove = vi.fn(() => shadowHost.remove());
    const shadowHost = document.createElement('zen-reddit-summary');

    const createUi = vi.fn(async (): Promise<MountedPostUi> => ({
      shadowHost,
      handle: { setAnchor: vi.fn(), ensureMounted: vi.fn(), freeze, cleanup: vi.fn() },
      remove,
    }));

    const controller = mountPostController(
      {
        postId: 'leave1',
        canonicalUrl: 'https://www.reddit.com/r/programming/comments/leave1',
      },
      createUi,
      document
    );

    await flushAll();
    expect(shadowHost.isConnected).toBe(true);

    controller.cleanup({ preserveDom: true });
    expect(freeze).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(shadowHost.isConnected).toBe(true);
    expect(shadowHost.style.pointerEvents).toBe('none');
    expect(shadowHost.getAttribute('aria-hidden')).toBe('true');

    post.remove();
    await flushAll();

    expect(remove).toHaveBeenCalledTimes(1);
    expect(shadowHost.isConnected).toBe(false);

    controller.cleanup();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('purge le DOM préservé par TTL ou par cleanup explicite sans double remove', async () => {
    vi.useFakeTimers();
    try {
      const main = document.createElement('main');
      const post = makeShredditPost('ttl1');
      main.appendChild(post);
      document.body.appendChild(main);

      const shadowHost = document.createElement('zen-reddit-summary');
      const remove = vi.fn(() => shadowHost.remove());
      const createUi = vi.fn(async (): Promise<MountedPostUi> => ({
        shadowHost,
        handle: { setAnchor: vi.fn(), ensureMounted: vi.fn(), freeze: vi.fn(), cleanup: vi.fn() },
        remove,
      }));

      const controller = mountPostController(
        {
          postId: 'ttl1',
          canonicalUrl: 'https://www.reddit.com/r/programming/comments/ttl1',
        },
        createUi,
        document
      );

      await Promise.resolve();
      await Promise.resolve();
      expect(shadowHost.isConnected).toBe(true);

      controller.cleanup({ preserveDom: true });
      expect(remove).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(5000);
      expect(remove).toHaveBeenCalledTimes(1);
      expect(shadowHost.isConnected).toBe(false);

      controller.cleanup();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

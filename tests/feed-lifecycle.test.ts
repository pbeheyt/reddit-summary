import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFeedButtons } from '@/entrypoints/reddit.content/feed';

vi.mock('@/lib/preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/preferences')>();
  return {
    ...actual,
    DEFAULT_PREFERENCES: {
      includeComments: true,
      includeLinks: true,
      includeImages: true,
      customPrompt: 'Clear, concise, factual English.',
      uiLanguage: 'auto' as const,
    },
    getPreferences: async () => ({
      includeComments: true,
      includeLinks: true,
      includeImages: true,
      customPrompt: 'Clear, concise, factual English.',
      uiLanguage: 'auto' as const,
    }),
    savePreferences: async () => ({
      includeComments: true,
      includeLinks: true,
      includeImages: true,
      customPrompt: 'Clear, concise, factual English.',
      uiLanguage: 'auto' as const,
    }),
  };
});

function createMockFeedPost(postId: string, withShadow = true): HTMLElement {
  const post = document.createElement('shreddit-post');
  post.setAttribute('id', `t3_${postId}`);
  post.setAttribute('permalink', `/r/programming/comments/${postId}/demo_post/`);
  if (withShadow) {
    const sr = post.attachShadow({ mode: 'open' });
    sr.innerHTML =
      '<div class="action-bar"><shreddit-post-share-button></shreddit-post-share-button></div>';
  }
  return post;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 20));
}

describe('mountFeedButtons lifecycle', () => {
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

  it('ré-injecte immédiatement le bouton après un wipe de la barre d actions par hydratation Lit', async () => {
    const post = createMockFeedPost('litwipe1', true);
    document.body.appendChild(post);

    const handle = mountFeedButtons(document);
    const sr = post.shadowRoot!;

    expect(sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(1);

    sr.innerHTML =
      '<div class="action-bar-v2"><shreddit-post-share-button></shreddit-post-share-button></div>';
    await flushMicrotasks();

    const healedButtons = sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]');
    expect(healedButtons.length).toBe(1);
    expect(healedButtons[0]?.parentElement?.className).toBe('action-bar-v2');

    handle.cleanup();
    expect(sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(0);
  });

  it('attache le bouton sur hydratation tardive du shadowRoot et rattrapage rescan', async () => {
    const post = createMockFeedPost('late99', false);
    document.body.appendChild(post);

    const handle = mountFeedButtons(document);
    expect(post.shadowRoot).toBeNull();

    const sr = post.attachShadow({ mode: 'open' });
    sr.innerHTML =
      '<div class="action-bar"><shreddit-post-share-button></shreddit-post-share-button></div>';

    handle.rescan();
    await flushMicrotasks();

    expect(sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(1);
    handle.cleanup();
  });

  it('ignore les crossposts shreddit-post imbriqués dans un autre shreddit-post', async () => {
    const outer = createMockFeedPost('outer1', true);
    const inner = createMockFeedPost('inner1', true);
    outer.appendChild(inner);
    document.body.appendChild(outer);

    const handle = mountFeedButtons(document);
    await flushMicrotasks();

    expect(
      outer.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(1);
    expect(
      inner.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(0);
    handle.cleanup();
  });

  it('supporte les posts ajoutés dynamiquement avec permalink dans a[slot="full-post-link"]', async () => {
    const handle = mountFeedButtons(document);

    const post = document.createElement('shreddit-post');
    post.innerHTML =
      '<a slot="full-post-link" href="/r/selfhosted/comments/dyn42/title/"></a>';
    const sr = post.attachShadow({ mode: 'open' });
    sr.innerHTML =
      '<div class="row"><faceplate-tracker noun="share"></faceplate-tracker></div>';
    document.body.appendChild(post);

    await flushMicrotasks();

    expect(sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(1);
    handle.cleanup();
  });

  it('préserve le bouton durant la transition feed→post puis le purge au cleanup complet', () => {
    const post = createMockFeedPost('keepbtn1', true);
    document.body.appendChild(post);

    const handle = mountFeedButtons(document);
    const sr = post.shadowRoot!;
    expect(sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(1);

    handle.cleanup({ preserveButtons: true });
    expect(sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(1);

    handle.cleanup();
    expect(sr.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length).toBe(0);
  });

  it('ignore un shreddit-post CommentsPage ou déjà gelé durant la transition post→feed', async () => {
    const commentsPost = createMockFeedPost('leaving1', true);
    commentsPost.setAttribute('view-context', 'CommentsPage');
    const frozenPost = createMockFeedPost('leaving2', true);
    const frozenBtn = document.createElement('button');
    frozenBtn.dataset.zenRedditSummaryBtn = 'true';
    frozenBtn.dataset.zenRedditSummaryFrozen = 'true';
    frozenPost.shadowRoot?.querySelector('.action-bar')?.appendChild(frozenBtn);
    const feedPost = createMockFeedPost('realfeed1', true);
    document.body.append(commentsPost, frozenPost, feedPost);

    const handle = mountFeedButtons(document);
    await flushMicrotasks();

    expect(
      commentsPost.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(0);
    expect(
      frozenPost.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(1);
    expect(frozenBtn.isConnected).toBe(true);
    expect(
      feedPost.shadowRoot?.querySelectorAll('[data-zen-reddit-summary-btn="true"]').length
    ).toBe(1);

    handle.cleanup();
  });
});

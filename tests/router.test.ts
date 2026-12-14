import { describe, expect, it, vi } from 'vitest';
import { createRedditRouter } from '@/entrypoints/reddit.content/router';

describe('createRedditRouter', () => {
  it('conserve le contrôleur post sur changement de query/hash du même post et démonte sur changement de route', () => {
    const feedRescan = vi.fn();
    const feedCleanup = vi.fn();
    const postVerify = vi.fn();
    const postCleanup = vi.fn();

    const mountFeed = vi.fn(() => ({ rescan: feedRescan, cleanup: feedCleanup }));
    const mountPost = vi.fn(() => ({ verifyMounted: postVerify, cleanup: postCleanup }));

    const router = createRedditRouter({
      isInvalid: () => false,
      mountFeed,
      mountPost,
    });

    router.sync('https://www.reddit.com/');
    expect(mountFeed).toHaveBeenCalledTimes(1);

    router.sync('https://www.reddit.com/r/programming/?sort=top');
    expect(mountFeed).toHaveBeenCalledTimes(1);
    expect(feedRescan).toHaveBeenCalledTimes(1);

    router.sync('https://www.reddit.com/r/programming/comments/abc123/titre/');
    expect(feedCleanup).toHaveBeenCalledTimes(1);
    expect(feedCleanup).toHaveBeenLastCalledWith({ preserveButtons: true });
    expect(mountPost).toHaveBeenCalledTimes(1);

    router.sync('https://www.reddit.com/r/programming/comments/abc123/titre/?tl=fr#t1_x');
    expect(postCleanup).not.toHaveBeenCalled();
    expect(mountPost).toHaveBeenCalledTimes(1);
    expect(postVerify).toHaveBeenCalledTimes(1);

    router.sync('https://www.reddit.com/settings/account');
    expect(feedCleanup).toHaveBeenCalledTimes(2);
    expect(feedCleanup).toHaveBeenLastCalledWith();
    expect(postCleanup).toHaveBeenCalledTimes(1);
    expect(postCleanup).toHaveBeenLastCalledWith({ preserveDom: true });
    expect(mountFeed).toHaveBeenCalledTimes(1);
    expect(router.getCurrentRouteKey()).toBe('ignored');

    router.cleanup();
    expect(postCleanup).toHaveBeenCalledTimes(2);
    expect(postCleanup).toHaveBeenLastCalledWith();
  });

  it('préserve le DOM post sur transition post→feed puis purge à la navigation suivante', () => {
    const feedCleanup = vi.fn();
    const postCleanup = vi.fn();

    const router = createRedditRouter({
      isInvalid: () => false,
      mountFeed: vi.fn(() => ({ rescan: vi.fn(), cleanup: feedCleanup })),
      mountPost: vi.fn(() => ({ verifyMounted: vi.fn(), cleanup: postCleanup })),
    });

    router.sync('https://www.reddit.com/r/programming/comments/p1/titre/');
    router.sync('https://www.reddit.com/r/programming/');
    expect(postCleanup).toHaveBeenCalledTimes(1);
    expect(postCleanup).toHaveBeenLastCalledWith({ preserveDom: true });

    router.sync('https://www.reddit.com/r/programming/comments/p2/autre/');
    expect(postCleanup).toHaveBeenCalledTimes(2);
    expect(postCleanup).toHaveBeenLastCalledWith();
    expect(feedCleanup).toHaveBeenCalledTimes(1);
    expect(feedCleanup).toHaveBeenLastCalledWith({ preserveButtons: true });

    router.cleanup();
  });
});

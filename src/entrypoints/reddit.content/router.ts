import {
  getRouteKey,
  resolveRedditRoute,
  type ParsedRedditUrl,
} from '@/lib/reddit-url';
import type { FeedHandle } from './feed';
import type { PostControllerHandle } from './post-controller';

interface RedditRouterDeps {
  isInvalid: () => boolean;
  mountFeed: () => FeedHandle;
  mountPost: (postInfo: ParsedRedditUrl) => PostControllerHandle;
}

interface RedditRouterHandle {
  sync: (rawUrl: string) => void;
  cleanup: () => void;
  getCurrentRouteKey: () => string | null;
}

export function createRedditRouter(deps: RedditRouterDeps): RedditRouterHandle {
  let currentRouteKey: string | null = null;
  let currentFeed: FeedHandle | null = null;
  let currentPost: PostControllerHandle | null = null;
  let pendingFeedFlush: (() => void) | null = null;
  let pendingPostFlush: (() => void) | null = null;

  function flushPendingTransitions(): void {
    pendingFeedFlush?.();
    pendingFeedFlush = null;
    pendingPostFlush?.();
    pendingPostFlush = null;
  }

  function unmountCurrent(options?: {
    preserveFeedButtons?: boolean;
    preservePostDom?: boolean;
  }): void {
    flushPendingTransitions();
    if (currentPost) {
      const post = currentPost;
      currentPost = null;
      if (options?.preservePostDom) {
        post.cleanup({ preserveDom: true });
        pendingPostFlush = () => post.cleanup();
      } else {
        post.cleanup();
      }
    }
    if (currentFeed) {
      const feed = currentFeed;
      currentFeed = null;
      if (options?.preserveFeedButtons) {
        feed.cleanup({ preserveButtons: true });
        pendingFeedFlush = () => feed.cleanup();
      } else {
        feed.cleanup();
      }
    }
  }

  return {
    sync: (rawUrl: string) => {
      if (deps.isInvalid()) {
        return;
      }
      const route = resolveRedditRoute(rawUrl);
      const nextKey = getRouteKey(route);

      if (nextKey === currentRouteKey) {
        currentPost?.verifyMounted();
        currentFeed?.rescan();
        return;
      }

      unmountCurrent({
        preserveFeedButtons: route.kind === 'post' && currentFeed !== null,
        preservePostDom: currentPost !== null,
      });
      currentRouteKey = nextKey;

      if (route.kind === 'feed') {
        currentFeed = deps.mountFeed();
        return;
      }

      if (route.kind === 'post') {
        currentPost = deps.mountPost({
          postId: route.postId,
          canonicalUrl: route.canonicalUrl,
        });
      }
    },
    cleanup: () => {
      unmountCurrent();
      currentRouteKey = null;
    },
    getCurrentRouteKey: () => currentRouteKey,
  };
}

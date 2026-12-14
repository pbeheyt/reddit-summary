import './styles.css';
import { resolveLivePostAnchor } from '@/lib/dom-anchor';
import { asPlainRecord } from '@/lib/guards';
import type { ParsedRedditUrl } from '@/lib/reddit-url';
import { mountFeedButtons } from './feed';
import { mountPostController, type MountedPostUi } from './post-controller';
import { createRedditRouter } from './router';
import { mountSummaryWidget, type SummaryWidgetHandle } from './ui';

interface NavigationApiLike {
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

function getNavigationApi(win: Window): NavigationApiLike | null {
  if (!('navigation' in win)) {
    return null;
  }
  const nav = asPlainRecord(Reflect.get(win, 'navigation'));
  const add = nav?.addEventListener;
  const remove = nav?.removeEventListener;
  if (typeof add !== 'function' || typeof remove !== 'function') {
    return null;
  }
  return {
    addEventListener: (type, listener) => {
      add.call(nav, type, listener);
    },
    removeEventListener: (type, listener) => {
      remove.call(nav, type, listener);
    },
  };
}

type ContentScriptCtx = Parameters<typeof createShadowRootUi>[0];

function createPostUiFactory(ctx: ContentScriptCtx) {
  return async function createPostUi(
    postEl: Element,
    postInfo: ParsedRedditUrl,
    isCancelled: () => boolean
  ): Promise<MountedPostUi | null> {
    let widgetHandle: SummaryWidgetHandle | null = null;
    const resolveAnchor = (): Element | null =>
      resolveLivePostAnchor(document, postEl, postInfo.postId);

    const ui = await createShadowRootUi(ctx, {
      name: 'zen-reddit-summary',
      position: 'inline',
      anchor: resolveAnchor,
      append: 'after',
      onMount(container) {
        widgetHandle = mountSummaryWidget(container, postInfo, resolveAnchor());
        return widgetHandle;
      },
      onRemove(handle) {
        handle?.cleanup();
      },
    });

    if (ctx.isInvalid || isCancelled() || !resolveAnchor()) {
      ui.remove();
      return null;
    }

    ui.mount();
    if (!widgetHandle) {
      ui.remove();
      return null;
    }

    return {
      shadowHost: ui.shadowHost,
      handle: widgetHandle,
      remove: () => ui.remove(),
    };
  };
}

function observeLocationChanges(
  ctx: ContentScriptCtx,
  onLocationChange: (rawUrl: string) => void
): () => void {
  let lastObservedHref = window.location.href;
  const sync = (rawUrl = window.location.href): void => {
    lastObservedHref = rawUrl;
    onLocationChange(rawUrl);
  };
  const handleSignal = (): void => {
    sync(window.location.href);
  };

  ctx.addEventListener(window, 'wxt:locationchange', ({ newUrl }) => {
    sync(newUrl.toString());
  });
  ctx.addEventListener(window, 'popstate', handleSignal);
  ctx.addEventListener(window, 'hashchange', handleSignal);
  ctx.addEventListener(window, 'pageshow', handleSignal);
  ctx.addEventListener(document, 'visibilitychange', () => {
    if (!document.hidden) {
      sync(window.location.href);
    }
  });

  const navApi = getNavigationApi(window);
  if (navApi) {
    navApi.addEventListener('navigatesuccess', handleSignal);
  }

  const urlMutationObserver = new MutationObserver(() => {
    if (window.location.href !== lastObservedHref) {
      sync(window.location.href);
    }
  });
  if (document.documentElement) {
    urlMutationObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  sync(window.location.href);

  return () => {
    navApi?.removeEventListener('navigatesuccess', handleSignal);
    urlMutationObserver.disconnect();
  };
}

export default defineContentScript({
  matches: [
    'https://www.reddit.com/*',
    'https://sh.reddit.com/*',
    'https://reddit.com/*',
  ],
  cssInjectionMode: 'ui',
  main(ctx) {
    const createPostUi = createPostUiFactory(ctx);
    const router = createRedditRouter({
      isInvalid: () => ctx.isInvalid,
      mountFeed: () => mountFeedButtons(document),
      mountPost: (postInfo) => mountPostController(postInfo, createPostUi, document),
    });

    const stopObserving = observeLocationChanges(ctx, (url) => router.sync(url));

    ctx.onInvalidated(() => {
      stopObserving();
      router.cleanup();
    });
  },
});

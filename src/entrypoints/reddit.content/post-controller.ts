import {
  findShredditPostById,
  resolveLivePostAnchor,
} from '@/lib/dom-anchor';
import type { ParsedRedditUrl } from '@/lib/reddit-url';
import {
  createBoundedRetry,
  observeDocumentMutations,
} from './frame-scheduler';
import type { SummaryWidgetHandle } from './ui';

const MAX_CREATE_ATTEMPTS = 8;
const PRESERVED_POST_TTL_MS = 5000;

interface PostCleanupOptions {
  preserveDom?: boolean;
}

export interface MountedPostUi {
  shadowHost: HTMLElement;
  handle: SummaryWidgetHandle;
  remove: () => void;
}

type CreatePostUiFn = (
  postEl: Element,
  postInfo: ParsedRedditUrl,
  isCancelled: () => boolean
) => Promise<MountedPostUi | null>;

export interface PostControllerHandle {
  verifyMounted: () => void;
  cleanup: (options?: PostCleanupOptions) => void;
}

function insertHostAfterPost(postEl: Element, host: HTMLElement): void {
  const parent = postEl.parentElement;
  if (!parent) {
    return;
  }
  if (host.parentElement === parent && postEl.nextElementSibling === host) {
    return;
  }
  parent.insertBefore(host, postEl.nextElementSibling);
}

export function mountPostController(
  postInfo: ParsedRedditUrl,
  createUi: CreatePostUiFn,
  doc: Document = document
): PostControllerHandle {
  let disposed = false;
  let creating = false;
  let mountedUi: MountedPostUi | null = null;
  let currentAnchor: Element | null = null;
  let flushPreservedDom: (() => void) | null = null;

  const retry = createBoundedRetry({
    maxRetries: MAX_CREATE_ATTEMPTS - 1,
    getDelayMs: (attempt) => Math.min(2000, 150 * Math.pow(2, attempt)),
    onRetry: () => {
      if (!disposed) {
        reconcile();
      }
    },
  });

  function reconcileMountedUi(postEl: Element, ui: MountedPostUi): void {
    insertHostAfterPost(postEl, ui.shadowHost);
    if (postEl !== currentAnchor) {
      currentAnchor = postEl;
      ui.handle.setAnchor(postEl);
    } else {
      ui.handle.ensureMounted();
    }
  }

  function startUiMount(postEl: Element): void {
    creating = true;
    void createUi(postEl, postInfo, () => disposed)
      .then((ui) => {
        creating = false;
        if (disposed) {
          ui?.remove();
          return;
        }
        if (!ui) {
          retry.schedule();
          return;
        }
        retry.reset();
        mountedUi = ui;
        const liveAnchor = resolveLivePostAnchor(doc, postEl, postInfo.postId);
        if (liveAnchor?.isConnected) {
          insertHostAfterPost(liveAnchor, ui.shadowHost);
          currentAnchor = liveAnchor;
          ui.handle.setAnchor(liveAnchor);
        }
      })
      .catch((error: unknown) => {
        creating = false;
        console.error('[reddit-summary] Failed to mount post UI', error);
        if (!disposed) {
          retry.schedule();
        }
      });
  }

  function reconcile(): void {
    if (disposed) {
      return;
    }

    const postEl = findShredditPostById(doc, postInfo.postId, {
      excludeFeedCards: true,
    });
    if (!postEl?.isConnected) {
      return;
    }

    if (mountedUi) {
      reconcileMountedUi(postEl, mountedUi);
      return;
    }

    if (!creating && !retry.isExhausted()) {
      startUiMount(postEl);
    }
  }

  function preserveMountedUi(): void {
    const ui = mountedUi;
    const anchor = currentAnchor;
    mountedUi = null;
    currentAnchor = null;
    if (!ui) {
      return;
    }
    if (!anchor?.isConnected || !ui.shadowHost.isConnected) {
      ui.remove();
      return;
    }

    ui.handle.freeze();
    ui.shadowHost.style.pointerEvents = 'none';
    ui.shadowHost.setAttribute('aria-hidden', 'true');

    let flushed = false;
    let timerId: number | null = null;
    let observer: MutationObserver | null = null;

    const flush = (): void => {
      if (flushed) {
        return;
      }
      flushed = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      observer?.disconnect();
      observer = null;
      if (flushPreservedDom === flush) {
        flushPreservedDom = null;
      }
      ui.remove();
    };

    flushPreservedDom = flush;

    if (doc.documentElement) {
      observer = new MutationObserver(() => {
        if (!anchor.isConnected || !ui.shadowHost.isConnected) {
          flush();
        }
      });
      observer.observe(doc.documentElement, {
        childList: true,
        subtree: true,
      });
    }

    timerId = window.setTimeout(flush, PRESERVED_POST_TTL_MS);
  }

  const stopObserving = observeDocumentMutations(doc, () => {
    if (!disposed) {
      reconcile();
    }
  });

  reconcile();

  return {
    verifyMounted: () => {
      retry.reset();
      reconcile();
    },
    cleanup: (options?: PostCleanupOptions) => {
      const preserveDom = options?.preserveDom === true;
      disposed = true;
      stopObserving();
      retry.cancel();

      if (!preserveDom) {
        flushPreservedDom?.();
        mountedUi?.remove();
        mountedUi = null;
        currentAnchor = null;
        return;
      }

      preserveMountedUi();
    },
  };
}

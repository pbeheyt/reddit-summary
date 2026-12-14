import { setAutostartIntent } from '@/lib/autostart';
import { ALLOWED_REDDIT_HOSTS } from '@/lib/constants';
import {
  extractPostUrlFromPost,
  findActionBarContainer,
  isCommentsPagePost,
} from '@/lib/dom-anchor';
import { getMessages, resolveUiLocale } from '@/lib/i18n';
import { observeDocumentMutations } from './frame-scheduler';
import {
  createInlineRedditButton,
  hasFrozenSummaryButtons,
  pruneStaleActionBarButtons,
  stopPointerPropagation,
} from './inline-button';
import { createPreferencesController } from './preferences-controller';
import { createShadowWatcher, type ShadowWatcherHandle } from './shadow-watcher';

const PRESERVED_BUTTON_TTL_MS = 5000;

interface FeedCleanupOptions {
  preserveButtons?: boolean;
}

export interface FeedHandle {
  rescan: () => void;
  cleanup: (options?: FeedCleanupOptions) => void;
}

interface PostBinding {
  postEl: Element;
  button: HTMLButtonElement | null;
  labelEl: HTMLSpanElement | null;
  postId: string | null;
  fullUrl: string | null;
  watcher: ShadowWatcherHandle;
}

function getRedditOrigin(): string {
  const hostname = window.location.hostname.toLowerCase();
  if (ALLOWED_REDDIT_HOSTS.has(hostname) && window.location.origin) {
    return window.location.origin;
  }
  return 'https://www.reddit.com';
}

function createPreservedButtonQueue(ttlMs: number) {
  const buttons: HTMLButtonElement[] = [];
  let timerId: number | null = null;

  function flush(): void {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    for (const button of buttons) {
      button.remove();
    }
    buttons.length = 0;
  }

  return {
    push: (button: HTMLButtonElement) => {
      button.style.pointerEvents = 'none';
      buttons.push(button);
    },
    flush,
    scheduleFlush: () => {
      if (buttons.length > 0 && timerId === null) {
        timerId = window.setTimeout(flush, ttlMs);
      }
    },
  };
}

function buildFeedTriggerButton(
  doc: Document,
  text: string,
  binding: PostBinding,
  isDisposed: () => boolean
): { button: HTMLButtonElement; label: HTMLSpanElement } {
  const { button, label } = createInlineRedditButton(text, undefined, doc);
  stopPointerPropagation(button);

  const consumeInteraction = (event: Event): boolean => {
    if (isDisposed()) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    return true;
  };

  const navigateWithSummary = (openInNewTab: boolean): void => {
    if (!binding.postId || !binding.fullUrl) {
      return;
    }
    const targetUrl = binding.fullUrl;
    void setAutostartIntent(binding.postId);

    if (openInNewTab) {
      window.open(targetUrl, '_blank', 'noopener');
    } else {
      window.location.assign(targetUrl);
    }
  };

  button.addEventListener('click', (event) => {
    if (!consumeInteraction(event)) {
      return;
    }
    navigateWithSummary(event.ctrlKey || event.metaKey || event.shiftKey);
  });

  button.addEventListener('auxclick', (event) => {
    if (event.button !== 1 || !consumeInteraction(event)) {
      return;
    }
    navigateWithSummary(true);
  });

  return { button, label };
}

export function mountFeedButtons(doc: Document = document): FeedHandle {
  let disposed = false;
  const bindings = new Map<Element, PostBinding>();
  const preservedQueue = createPreservedButtonQueue(PRESERVED_BUTTON_TTL_MS);

  const prefsController = createPreferencesController((nextPrefs) => {
    if (disposed) {
      return;
    }
    const nextLabel = getMessages(resolveUiLocale(nextPrefs.uiLanguage)).summarize;
    for (const binding of bindings.values()) {
      if (binding.labelEl) {
        binding.labelEl.textContent = nextLabel;
      }
    }
  });
  void prefsController.hydrate();

  const getButtonLabel = (): string =>
    getMessages(resolveUiLocale(prefsController.get().uiLanguage)).summarize;

  function destroyBinding(binding: PostBinding, preserveButton = false): void {
    binding.watcher.disconnect();
    intersectionObserver?.unobserve(binding.postEl);
    if (preserveButton && binding.button?.isConnected) {
      preservedQueue.push(binding.button);
    } else {
      binding.button?.remove();
    }
    binding.button = null;
    binding.labelEl = null;
    bindings.delete(binding.postEl);
  }

  function tryAttach(binding: PostBinding): boolean {
    if (disposed) {
      return true;
    }
    if (!binding.postEl.isConnected) {
      destroyBinding(binding);
      return true;
    }
    if (binding.button?.isConnected && binding.button.parentElement?.isConnected) {
      return true;
    }

    const parsed = extractPostUrlFromPost(binding.postEl, getRedditOrigin());
    if (!parsed) {
      return false;
    }
    binding.postId = parsed.postId;
    binding.fullUrl = parsed.canonicalUrl;

    const actionBar = findActionBarContainer(binding.postEl);
    if (!actionBar) {
      return false;
    }

    if (hasFrozenSummaryButtons(actionBar)) {
      return true;
    }

    if (!binding.button) {
      const created = buildFeedTriggerButton(
        doc,
        getButtonLabel(),
        binding,
        () => disposed
      );
      binding.button = created.button;
      binding.labelEl = created.label;
    }

    if (binding.button.parentElement === actionBar) {
      return true;
    }

    pruneStaleActionBarButtons(actionBar, [binding.button]);
    actionBar.appendChild(binding.button);
    return true;
  }

  function ensureBinding(postEl: Element, skipExistingSync = false): void {
    if (postEl.parentElement?.closest('shreddit-post') || isCommentsPagePost(postEl)) {
      return;
    }
    const existing = bindings.get(postEl);
    if (!existing) {
      const created: PostBinding = {
        postEl,
        button: null,
        labelEl: null,
        postId: null,
        fullUrl: null,
        watcher: createShadowWatcher({
          resolveHost: () => postEl,
          onSync: () => tryAttach(created),
          maxRetries: 20,
        }),
      };
      bindings.set(postEl, created);
      intersectionObserver?.observe(postEl);
      created.watcher.sync();
      return;
    }

    if (!skipExistingSync && !existing.button?.isConnected) {
      existing.watcher.sync();
    }
  }

  const intersectionObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) {
                continue;
              }
              const binding = bindings.get(entry.target);
              if (binding && !binding.button?.isConnected) {
                binding.watcher.resetAndSync();
              }
            }
          },
          { rootMargin: '250px' }
        )
      : null;

  function scanAllPosts(resetRetries = false): void {
    if (disposed) {
      return;
    }
    for (const [postEl, binding] of bindings) {
      if (!postEl.isConnected) {
        destroyBinding(binding);
      } else if (resetRetries && !binding.button?.isConnected) {
        binding.watcher.resetAndSync();
      }
    }

    for (const postEl of doc.querySelectorAll('shreddit-post')) {
      ensureBinding(postEl, resetRetries);
    }
  }

  const stopObserving = observeDocumentMutations(doc, () => {
    if (!disposed) {
      scanAllPosts(false);
    }
  });

  scanAllPosts();

  return {
    rescan: () => {
      scanAllPosts(true);
    },
    cleanup: (options?: FeedCleanupOptions) => {
      const preserveButtons = options?.preserveButtons === true;
      disposed = true;
      prefsController.cleanup();
      stopObserving();
      intersectionObserver?.disconnect();
      if (!preserveButtons) {
        preservedQueue.flush();
      }
      for (const binding of Array.from(bindings.values())) {
        destroyBinding(binding, preserveButtons);
      }
      bindings.clear();
      if (preserveButtons) {
        preservedQueue.scheduleFlush();
      }
    },
  };
}

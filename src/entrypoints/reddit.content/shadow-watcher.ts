import { getShadowRootSafe } from '@/lib/dom-anchor';
import { createBoundedRetry } from './frame-scheduler';

export interface ShadowWatcherHandle {
  sync: () => void;
  resetAndSync: () => void;
  disconnect: () => void;
}

interface ShadowWatcherOptions {
  resolveHost: () => Element | null;
  onSync: (host: Element | null) => boolean;
  maxRetries?: number;
}

function getBackoffDelayMs(attempt: number): number {
  if (attempt < 5) {
    return 150;
  }
  if (attempt < 12) {
    return 300;
  }
  return 600;
}

export function createShadowWatcher(
  options: ShadowWatcherOptions
): ShadowWatcherHandle {
  let disposed = false;
  let observedRoot: ShadowRoot | null = null;
  let observer: MutationObserver | null = null;
  let microtaskQueued = false;

  const retry = createBoundedRetry({
    maxRetries: options.maxRetries ?? 24,
    getDelayMs: getBackoffDelayMs,
    onRetry: () => {
      if (!disposed) {
        sync();
      }
    },
  });

  function scheduleMicrotaskSync(): void {
    if (disposed || microtaskQueued) {
      return;
    }
    microtaskQueued = true;
    queueMicrotask(() => {
      microtaskQueued = false;
      if (!disposed) {
        sync();
      }
    });
  }

  function sync(): void {
    if (disposed) {
      return;
    }
    const host = options.resolveHost();
    const sr = getShadowRootSafe(host);
    if (observedRoot !== sr) {
      observer?.disconnect();
      observer = null;
      observedRoot = sr;
      if (sr) {
        observer = new MutationObserver(() => {
          scheduleMicrotaskSync();
        });
        observer.observe(sr, { childList: true, subtree: true });
      }
    }

    const attached = options.onSync(host);
    if (attached) {
      retry.reset();
    } else {
      retry.schedule();
    }
  }

  return {
    sync,
    resetAndSync: () => {
      retry.reset();
      sync();
    },
    disconnect: () => {
      disposed = true;
      retry.cancel();
      observer?.disconnect();
      observer = null;
      observedRoot = null;
    },
  };
}

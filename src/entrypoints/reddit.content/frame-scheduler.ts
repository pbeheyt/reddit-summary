interface FrameScheduler {
  schedule: () => void;
  cancel: () => void;
}

export function createFrameScheduler(task: () => void): FrameScheduler {
  let scheduled = false;
  let rafId: number | null = null;
  let timerId: number | null = null;

  const run = (): void => {
    rafId = null;
    timerId = null;
    if (!scheduled) {
      return;
    }
    scheduled = false;
    task();
  };

  return {
    schedule: () => {
      if (scheduled) {
        return;
      }
      scheduled = true;
      const isHidden = typeof document !== 'undefined' && document.hidden;
      if (!isHidden && typeof window.requestAnimationFrame === 'function') {
        const id = window.requestAnimationFrame(run);
        if (scheduled) {
          rafId = id;
        }
      } else {
        timerId = window.setTimeout(run, 16);
      }
    },
    cancel: () => {
      scheduled = false;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    },
  };
}

export function observeDocumentMutations(
  doc: Document,
  onMutation: () => void
): () => void {
  const scheduler = createFrameScheduler(onMutation);
  const observer = new MutationObserver(() => {
    scheduler.schedule();
  });

  if (doc.documentElement) {
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  return () => {
    observer.disconnect();
    scheduler.cancel();
  };
}

interface BoundedRetryController {
  schedule: () => void;
  reset: () => void;
  cancel: () => void;
  isExhausted: () => boolean;
}

export function createBoundedRetry(options: {
  maxRetries: number;
  getDelayMs: (attempt: number) => number;
  onRetry: () => void;
}): BoundedRetryController {
  let timerId: number | null = null;
  let attempts = 0;
  let exhausted = false;

  function cancel(): void {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  }

  return {
    schedule: () => {
      if (timerId !== null) {
        return;
      }
      if (attempts >= options.maxRetries) {
        exhausted = true;
        return;
      }
      const delayMs = options.getDelayMs(attempts);
      attempts += 1;
      timerId = window.setTimeout(() => {
        timerId = null;
        options.onRetry();
      }, delayMs);
    },
    reset: () => {
      attempts = 0;
      exhausted = false;
      cancel();
    },
    cancel,
    isExhausted: () => exhausted,
  };
}

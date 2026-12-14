export function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return true;
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  );
}

export function bindAbortListener(
  signal: AbortSignal | undefined,
  onAbort: () => void
): () => void {
  if (!signal) {
    return () => undefined;
  }
  if (signal.aborted) {
    onAbort();
    return () => undefined;
  }
  signal.addEventListener('abort', onAbort, { once: true });
  return () => {
    signal.removeEventListener('abort', onAbort);
  };
}

export function createTimeoutSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number
): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
  isExternalAbort: (error: unknown) => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
    return {
      signal: controller.signal,
      didTimeout: () => false,
      isExternalAbort: () => true,
      cleanup: () => undefined,
    };
  }

  const unbindParent = bindAbortListener(parentSignal, () => {
    clearTimer();
    controller.abort(parentSignal?.reason);
  });

  timer = setTimeout(() => {
    timer = null;
    timedOut = true;
    unbindParent();
    controller.abort(new DOMException('Timeout', 'AbortError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    isExternalAbort: (error: unknown) =>
      !timedOut && (Boolean(parentSignal?.aborted) || isAbortError(error, parentSignal)),
    cleanup: () => {
      clearTimer();
      unbindParent();
    },
  };
}

export async function cancelStreamSafely(
  stream: { cancel(): Promise<unknown> } | null | undefined
): Promise<void> {
  if (!stream) {
    return;
  }
  try {
    await stream.cancel();
  } catch (error) {
    console.debug('[reddit-summary] Stream cancel skipped', error);
  }
}

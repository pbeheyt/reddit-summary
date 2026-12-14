import { isAbortError } from '@/lib/abort';
import { consumeAutostartIntent } from '@/lib/autostart';
import {
  findActionBarContainer,
  resolveLivePostAnchor,
} from '@/lib/dom-anchor';
import { getMessages, resolveUiLocale, type UiMessages } from '@/lib/i18n';
import { formatPostAsMarkdown } from '@/lib/markdown-export';
import type { ParsedRedditUrl } from '@/lib/reddit-url';
import type { RedditPostData } from '@/types/summary';
import { createFrameScheduler } from './frame-scheduler';
import {
  animateCheckIcon,
  createCheckIcon,
  createCopyIcon,
  createInlineRedditButton,
  freezeInlineButton,
  pruneStaleActionBarButtons,
  stopPointerPropagation,
} from './inline-button';
import { createPreferencesController } from './preferences-controller';
import { createShadowWatcher } from './shadow-watcher';
import { createSummaryPanel, type WidgetState } from './summary-panel';
import { createSummaryRunner } from './summary-runner';

export interface SummaryWidgetHandle {
  setAnchor: (nextPostEl: Element | null) => void;
  ensureMounted: () => void;
  freeze: () => void;
  cleanup: () => void;
}

function syncTriggerButton(
  triggerBtn: HTMLButtonElement,
  triggerLabel: HTMLSpanElement,
  state: WidgetState,
  collapsed: boolean,
  messages: UiMessages
): void {
  if (state === 'loading') {
    triggerLabel.textContent = messages.stop;
  } else if (state === 'done') {
    triggerLabel.textContent = collapsed ? messages.show : messages.hide;
  } else {
    triggerLabel.textContent = messages.summarize;
  }
  triggerBtn.setAttribute('aria-expanded', String(!collapsed));
}

function createMarkdownCopyController(
  doc: Document,
  getActiveMessages: () => UiMessages,
  isDisposed: () => boolean,
  extractPost: (signal: AbortSignal) => Promise<RedditPostData>
) {
  const copyIcon = createCopyIcon(15, doc);
  const checkIcon = createCheckIcon(15, doc);
  const initialMessages = getActiveMessages();
  const { button, label } = createInlineRedditButton(
    initialMessages.copy,
    copyIcon,
    doc
  );
  button.title = initialMessages.copyTooltip;
  stopPointerPropagation(button);

  let activeController: AbortController | null = null;
  let resetTimer: number | null = null;

  button.addEventListener('click', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (isDisposed()) {
      return;
    }

    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    button.disabled = true;

    let stage: 'extract' | 'clipboard' = 'extract';
    try {
      const data = await extractPost(controller.signal);
      if (isDisposed() || controller.signal.aborted) {
        return;
      }
      stage = 'clipboard';
      await navigator.clipboard.writeText(formatPostAsMarkdown(data));
      if (isDisposed() || controller.signal.aborted) {
        return;
      }
      if (copyIcon.parentNode === button) {
        button.replaceChild(checkIcon, copyIcon);
      }
      animateCheckIcon(checkIcon);
    } catch (error) {
      if (!isDisposed() && !isAbortError(error, controller.signal)) {
        console.warn('[reddit-summary] Markdown copy failed', stage, error);
        const activeMessages = getActiveMessages();
        button.title =
          stage === 'extract'
            ? activeMessages.extractFailed
            : activeMessages.copyFailed;
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
      if (!isDisposed()) {
        button.disabled = false;
        if (resetTimer !== null) {
          window.clearTimeout(resetTimer);
        }
        resetTimer = window.setTimeout(() => {
          resetTimer = null;
          if (!isDisposed() && checkIcon.parentNode === button) {
            button.replaceChild(copyIcon, checkIcon);
          }
          if (!isDisposed()) {
            button.title = getActiveMessages().copyTooltip;
          }
        }, 1500);
      }
    }
  });

  function stop(): void {
    activeController?.abort();
    activeController = null;
    if (resetTimer !== null) {
      window.clearTimeout(resetTimer);
      resetTimer = null;
    }
  }

  return {
    button,
    updateLocale: (nextMessages: UiMessages) => {
      label.textContent = nextMessages.copy;
      if (resetTimer === null) {
        button.title = nextMessages.copyTooltip;
      }
    },
    freeze: () => {
      stop();
      freezeInlineButton(button);
    },
    cleanup: () => {
      stop();
      button.remove();
    },
  };
}

export function mountSummaryWidget(
  container: HTMLElement,
  postInfo: ParsedRedditUrl,
  shredditPost: Element | null
): SummaryWidgetHandle {
  const doc = container.ownerDocument;
  let disposed = false;
  let activePostEl: Element | null = shredditPost;
  let fallbackBar: HTMLDivElement | null = null;

  const prefsController = createPreferencesController(() => {
    runner.applyCachedIfAvailable();
    updateControls();
  });
  const getActiveLocale = () => resolveUiLocale(prefsController.get().uiLanguage);
  const getActiveMessages = () => getMessages(getActiveLocale());

  const initialMessages = getActiveMessages();
  const { button: triggerBtn, label: triggerLabel } = createInlineRedditButton(
    initialMessages.summarize,
    undefined,
    doc
  );
  triggerBtn.setAttribute('aria-expanded', 'false');
  stopPointerPropagation(triggerBtn);

  const panelView = createSummaryPanel(
    doc,
    () => {
      const snap = runner.getSnapshot();
      const prefs = prefsController.get();
      const prefsChanged =
        snap.renderedPrefs === null ||
        snap.renderedPrefs.includeComments !== prefs.includeComments ||
        snap.renderedPrefs.customPrompt.trim() !== prefs.customPrompt.trim() ||
        (snap.postHasLinks && snap.renderedPrefs.includeLinks !== prefs.includeLinks) ||
        (snap.postHasImages && snap.renderedPrefs.includeImages !== prefs.includeImages);
      void runner.startSummary(!prefsChanged);
    },
    getActiveLocale()
  );
  container.appendChild(panelView.root);

  const renderScheduler = createFrameScheduler(() => {
    if (!disposed) {
      renderPanel();
    }
  });

  const runner = createSummaryRunner(doc, postInfo, {
    isDisposed: () => disposed,
    getPrefs: () => prefsController.get(),
    onUpdateControls: () => updateControls(),
    onRenderImmediate: () => renderPanel(),
    onScheduleRender: () => renderScheduler.schedule(),
    onCancelScheduledRender: () => renderScheduler.cancel(),
  });

  const markdownCopy = createMarkdownCopyController(
    doc,
    getActiveMessages,
    () => disposed,
    (signal) => runner.extractForMarkdownCopy(signal)
  );
  const copyMdBtn = markdownCopy.button;

  function updateControls(): void {
    const activeMessages = getActiveMessages();
    const snap = runner.getSnapshot();
    syncTriggerButton(
      triggerBtn,
      triggerLabel,
      snap.state,
      snap.collapsed,
      activeMessages
    );
    markdownCopy.updateLocale(activeMessages);
    panelView.updateControls({
      state: snap.state,
      collapsed: snap.collapsed,
      prefs: prefsController.get(),
      renderedPrefs: snap.renderedPrefs,
      postHasLinks: snap.postHasLinks,
      postHasImages: snap.postHasImages,
      currentModel: snap.currentModel,
      currentDurationMs: snap.currentDurationMs,
      currentUsage: snap.currentUsage,
    });
  }

  function renderPanel(): void {
    const snap = runner.getSnapshot();
    panelView.renderBody({
      state: snap.state,
      steps: snap.steps,
      currentMarkdown: snap.currentMarkdown,
      currentError: snap.currentError,
      locale: getActiveLocale(),
      onRetry: () => {
        void runner.startSummary(true);
      },
    });
  }

  function resolveCurrentPost(): Element | null {
    const resolved = resolveLivePostAnchor(doc, activePostEl, postInfo.postId);
    if (resolved) {
      activePostEl = resolved;
    }
    return resolved;
  }

  function ensureButtonsMounted(postEl: Element | null): boolean {
    if (disposed) {
      return true;
    }
    const actionBar = findActionBarContainer(postEl);
    if (actionBar) {
      if (triggerBtn.parentElement === actionBar && copyMdBtn.parentElement === actionBar) {
        return true;
      }
      pruneStaleActionBarButtons(actionBar, [triggerBtn, copyMdBtn]);
      fallbackBar?.remove();
      fallbackBar = null;
      actionBar.append(triggerBtn, copyMdBtn);
      return true;
    }

    if (!triggerBtn.isConnected || !copyMdBtn.isConnected) {
      if (!fallbackBar) {
        fallbackBar = doc.createElement('div');
        fallbackBar.className = 'rs-fallback-bar';
        panelView.root.prepend(fallbackBar);
      }
      fallbackBar.append(triggerBtn, copyMdBtn);
    }
    return false;
  }

  const shadowWatcher = createShadowWatcher({
    resolveHost: resolveCurrentPost,
    onSync: ensureButtonsMounted,
    maxRetries: 30,
  });

  triggerBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (disposed) {
      return;
    }
    runner.stopOrToggle();
  });

  shadowWatcher.sync();

  void (async () => {
    await prefsController.hydrate();
    if (disposed) {
      return;
    }
    const shouldAutoStart = await consumeAutostartIntent(postInfo.postId);
    if (!disposed && shouldAutoStart && runner.getSnapshot().state === 'idle') {
      void runner.startSummary(false);
    }
  })();

  function disposeLogic(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    shadowWatcher.disconnect();
    prefsController.cleanup();
    runner.cleanup();
    renderScheduler.cancel();
    activePostEl = null;
  }

  return {
    setAnchor: (nextPostEl: Element | null) => {
      if (disposed) {
        return;
      }
      activePostEl = nextPostEl;
      shadowWatcher.resetAndSync();
    },
    ensureMounted: () => {
      if (disposed) {
        return;
      }
      shadowWatcher.sync();
    },
    freeze: () => {
      disposeLogic();
      markdownCopy.freeze();
      freezeInlineButton(triggerBtn);
      panelView.root.style.pointerEvents = 'none';
      panelView.root.setAttribute('aria-hidden', 'true');
    },
    cleanup: () => {
      disposeLogic();
      markdownCopy.cleanup();
      triggerBtn.remove();
      fallbackBar?.remove();
      fallbackBar = null;
      panelView.root.remove();
    },
  };
}

import { isAbortError } from '@/lib/abort';
import { STREAM_PORT_NAME } from '@/lib/constants';
import { asPlainRecord } from '@/lib/guards';
import { getMessages, resolveUiLocale, type UiLocale, type UiMessages } from '@/lib/i18n';
import { extractRedditPost } from '@/lib/reddit-extractor';
import type { ParsedRedditUrl } from '@/lib/reddit-url';
import type {
  LlmUsage,
  ProgressStep,
  RedditPostData,
  StreamErrorCode,
  StreamEventMessage,
  UserPreferences,
} from '@/types/summary';
import type { WidgetState } from './summary-panel';

const STREAM_ERROR_CODES: ReadonlySet<string> = new Set<StreamErrorCode>([
  'MISSING_API_KEY',
  'UNAUTHORIZED',
  'BAD_REQUEST',
  'MODEL_NOT_FOUND',
  'RATE_LIMITED',
  'SERVER_ERROR',
  'NETWORK_ERROR',
  'ABORTED',
]);

function isProgressStep(raw: unknown): raw is ProgressStep {
  const rec = asPlainRecord(raw);
  return (
    rec !== null &&
    typeof rec.id === 'string' &&
    typeof rec.label === 'string' &&
    (rec.state === 'running' || rec.state === 'done' || rec.state === 'error')
  );
}

function isLlmUsage(raw: unknown): raw is LlmUsage {
  const rec = asPlainRecord(raw);
  if (!rec) {
    return false;
  }
  return (
    (rec.promptTokens === undefined || typeof rec.promptTokens === 'number') &&
    (rec.completionTokens === undefined || typeof rec.completionTokens === 'number') &&
    (rec.totalTokens === undefined || typeof rec.totalTokens === 'number')
  );
}

function isStreamEventMessage(raw: unknown): raw is StreamEventMessage {
  const rec = asPlainRecord(raw);
  if (!rec || typeof rec.type !== 'string') {
    return false;
  }
  switch (rec.type) {
    case 'STEP':
      return isProgressStep(rec.step);
    case 'LINK_UNAVAILABLE':
      return true;
    case 'RESET':
      return true;
    case 'CHUNK':
      return typeof rec.delta === 'string';
    case 'DONE':
      return (
        typeof rec.markdown === 'string' &&
        typeof rec.commentCount === 'number' &&
        (rec.model === undefined || typeof rec.model === 'string') &&
        (rec.durationMs === undefined || typeof rec.durationMs === 'number') &&
        (rec.usage === undefined || isLlmUsage(rec.usage))
      );
    case 'ERROR':
      return (
        typeof rec.message === 'string' &&
        typeof rec.code === 'string' &&
        STREAM_ERROR_CODES.has(rec.code)
      );
    default:
      return false;
  }
}

interface SummaryRunnerCallbacks {
  readonly isDisposed: () => boolean;
  readonly getPrefs: () => UserPreferences;
  readonly onUpdateControls: () => void;
  readonly onRenderImmediate: () => void;
  readonly onScheduleRender: () => void;
  readonly onCancelScheduledRender: () => void;
}

export function createSummaryRunner(
  doc: Document,
  postInfo: ParsedRedditUrl,
  callbacks: SummaryRunnerCallbacks
) {
  const getActiveLocale = (): UiLocale =>
    resolveUiLocale(callbacks.getPrefs().uiLanguage);
  const getActiveMessages = (): UiMessages => getMessages(getActiveLocale());
  let runId = 0;
  let state: WidgetState = 'idle';
  let collapsed = true;
  let currentMarkdown = '';
  let linkUnavailable = false;
  let currentError = '';
  let currentModel = '';
  let currentDurationMs: number | null = null;
  let currentUsage: LlmUsage | null = null;
  let steps: ProgressStep[] = [];
  let activePort: ReturnType<typeof browser.runtime.connect> | null = null;
  let activeExtractController: AbortController | null = null;
  let cachedPostData: RedditPostData | null = null;
  let cachedPostWithComments: boolean | null = null;

  function abortActiveRun(): void {
    activeExtractController?.abort();
    activeExtractController = null;
    if (activePort) {
      activePort.disconnect();
      activePort = null;
    }
    callbacks.onCancelScheduledRender();
  }

  function transitionToError(message: string): void {
    state = 'error';
    currentError = message;
    abortActiveRun();
    callbacks.onUpdateControls();
    callbacks.onRenderImmediate();
  }

  function handleStreamMessage(msg: StreamEventMessage): void {
    if (msg.type === 'STEP') {
      const existingIdx = steps.findIndex((s) => s.id === msg.step.id);
      if (existingIdx >= 0) {
        steps[existingIdx] = msg.step;
      } else {
        steps.push(msg.step);
      }
      callbacks.onRenderImmediate();
      return;
    }

    if (msg.type === 'LINK_UNAVAILABLE') {
      linkUnavailable = true;
      return;
    }

    if (msg.type === 'RESET') {
      callbacks.onCancelScheduledRender();
      currentMarkdown = '';
      callbacks.onRenderImmediate();
      return;
    }

    if (msg.type === 'CHUNK') {
      currentMarkdown += msg.delta;
      callbacks.onScheduleRender();
      return;
    }

    if (msg.type === 'DONE') {
      state = 'done';
      currentMarkdown = msg.markdown;
      currentModel = msg.model ?? '';
      currentDurationMs = msg.durationMs ?? null;
      currentUsage = msg.usage ?? null;
      abortActiveRun();
      callbacks.onUpdateControls();
      callbacks.onRenderImmediate();
      return;
    }

    transitionToError(msg.message);
  }

  async function ensureExtractedPost(
    runPrefs: UserPreferences,
    signal: AbortSignal
  ): Promise<RedditPostData> {
    const needsExtraction =
      !cachedPostData ||
      (runPrefs.includeComments && cachedPostWithComments === false);

    if (needsExtraction) {
      const extracted = await extractRedditPost(
        postInfo.canonicalUrl,
        runPrefs.includeComments,
        doc,
        signal
      );
      if (callbacks.isDisposed() || signal.aborted) {
        return extracted;
      }
      if (!cachedPostData || runPrefs.includeComments || !cachedPostWithComments) {
        cachedPostData = extracted;
        cachedPostWithComments = runPrefs.includeComments;
      }
    }

    if (!cachedPostData) {
      throw new Error(getActiveMessages().postExtractFailed);
    }
    return cachedPostData;
  }

  function openSummaryStream(
    postPayload: RedditPostData,
    runPrefs: UserPreferences,
    runLocale: UiLocale,
    currentRunId: number
  ): void {
    const port = browser.runtime.connect({ name: STREAM_PORT_NAME });
    activePort = port;

    port.onMessage.addListener((rawMsg: unknown) => {
      if (callbacks.isDisposed() || currentRunId !== runId || port !== activePort) {
        return;
      }
      if (!isStreamEventMessage(rawMsg)) {
        return;
      }
      handleStreamMessage(rawMsg);
    });

    port.onDisconnect.addListener(() => {
      if (callbacks.isDisposed() || currentRunId !== runId) {
        return;
      }
      if (activePort === port && state === 'loading') {
        activePort = null;
        transitionToError(getMessages(runLocale).connectionLost);
      }
    });

    port.postMessage({
      type: 'START',
      post: postPayload,
      includeComments: runPrefs.includeComments,
      includeLinks: runPrefs.includeLinks,
      includeImages: runPrefs.includeImages,
      customPrompt: runPrefs.customPrompt,
      locale: runLocale,
    });
  }

  async function startSummary(): Promise<void> {
    if (callbacks.isDisposed()) {
      return;
    }
    const currentRunId = ++runId;
    abortActiveRun();

    const runPrefs: UserPreferences = { ...callbacks.getPrefs() };
    const runLocale = resolveUiLocale(runPrefs.uiLanguage);
    const runMessages = getMessages(runLocale);

    state = 'loading';
    steps = [{ id: 'post', label: runMessages.extractingPost, state: 'running' }];
    collapsed = false;
    currentMarkdown = '';
    linkUnavailable = false;
    currentModel = '';
    currentDurationMs = null;
    currentUsage = null;
    currentError = '';
    callbacks.onUpdateControls();
    callbacks.onRenderImmediate();

    const extractController = new AbortController();
    activeExtractController = extractController;

    try {
      const postPayload = await ensureExtractedPost(runPrefs, extractController.signal);
      if (callbacks.isDisposed() || currentRunId !== runId || state !== 'loading') {
        return;
      }
      activeExtractController = null;
      openSummaryStream(postPayload, runPrefs, runLocale, currentRunId);
    } catch (error) {
      if (
        callbacks.isDisposed() ||
        currentRunId !== runId ||
        isAbortError(error, extractController.signal)
      ) {
        return;
      }
      transitionToError(
        error instanceof Error ? error.message : runMessages.extractFailed
      );
    }
  }

  function stopOrToggle(): void {
    if (state === 'loading') {
      runId += 1;
      abortActiveRun();
      state = currentMarkdown ? 'done' : 'idle';
      if (!currentMarkdown) {
        collapsed = true;
      }
      callbacks.onUpdateControls();
      callbacks.onRenderImmediate();
      return;
    }

    if (state === 'done') {
      collapsed = !collapsed;
      callbacks.onUpdateControls();
      return;
    }

    void startSummary();
  }

  async function extractForMarkdownCopy(signal: AbortSignal): Promise<RedditPostData> {
    if (cachedPostData && cachedPostWithComments) {
      return cachedPostData;
    }
    const extracted = await extractRedditPost(postInfo.canonicalUrl, true, doc, signal);
    if (!callbacks.isDisposed() && !signal.aborted) {
      cachedPostData = extracted;
      cachedPostWithComments = true;
    }
    return extracted;
  }

  function cleanup(): void {
    runId += 1;
    state = 'idle';
    abortActiveRun();
    cachedPostData = null;
    cachedPostWithComments = null;
    linkUnavailable = false;
  }

  return {
    getSnapshot: () => ({
      state,
      collapsed,
      currentMarkdown,
      linkUnavailable,
      currentError,
      currentModel,
      currentDurationMs,
      currentUsage,
      steps: [...steps],
    }),
    startSummary,
    stopOrToggle,
    extractForMarkdownCopy,
    cleanup,
  };
}

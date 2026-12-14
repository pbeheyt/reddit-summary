import { isAbortError } from '@/lib/abort';
import { STREAM_PORT_NAME } from '@/lib/constants';
import { asPlainRecord, isExtractedLinkContent } from '@/lib/guards';
import { getMessages, resolveUiLocale, type UiLocale, type UiMessages } from '@/lib/i18n';
import { extractRedditPost } from '@/lib/reddit-extractor';
import type { ParsedRedditUrl } from '@/lib/reddit-url';
import type {
  ExtractedLinkContent,
  LlmUsage,
  ProgressStep,
  RedditPostData,
  StreamErrorCode,
  StreamEventMessage,
  UserPreferences,
} from '@/types/summary';
import type { WidgetState } from './summary-panel';

interface CachedSummaryEntry {
  markdown: string;
  model?: string;
  durationMs?: number;
  usage?: LlmUsage;
}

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

export function buildCacheKey(postId: string, prefs: UserPreferences): string {
  return `${postId}::${prefs.includeComments ? '1' : '0'}::${prefs.includeLinks ? '1' : '0'}::${prefs.includeImages ? '1' : '0'}::${prefs.customPrompt.trim()}`;
}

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
    case 'LINKS':
      return Array.isArray(rec.links) && rec.links.every(isExtractedLinkContent);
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
  let renderedPrefs: UserPreferences | null = null;
  let currentMarkdown = '';
  let currentError = '';
  let currentModel = '';
  let currentDurationMs: number | null = null;
  let currentUsage: LlmUsage | null = null;
  let steps: ProgressStep[] = [];
  let activePort: ReturnType<typeof browser.runtime.connect> | null = null;
  let activeExtractController: AbortController | null = null;
  let cachedPostData: RedditPostData | null = null;
  let cachedPostWithComments: boolean | null = null;
  let cachedExtractedLinks: ExtractedLinkContent[] | null = null;
  const tabCache = new Map<string, CachedSummaryEntry>();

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

  function applyCachedSummary(
    hit: CachedSummaryEntry,
    targetPrefs: UserPreferences,
    expandPanel: boolean
  ): void {
    state = 'done';
    if (expandPanel) {
      collapsed = false;
    }
    currentMarkdown = hit.markdown;
    currentModel = hit.model ?? '';
    currentDurationMs = hit.durationMs ?? null;
    currentUsage = hit.usage ?? null;
    renderedPrefs = { ...targetPrefs };
    callbacks.onUpdateControls();
    callbacks.onRenderImmediate();
  }

  function applyCachedIfAvailable(): void {
    if (state !== 'done' || collapsed) {
      callbacks.onUpdateControls();
      return;
    }
    const prefs = callbacks.getPrefs();
    const hit = tabCache.get(buildCacheKey(postInfo.postId, prefs));
    if (hit) {
      applyCachedSummary(hit, prefs, false);
      return;
    }
    callbacks.onUpdateControls();
  }

  function handleStreamMessage(
    msg: StreamEventMessage,
    runKey: string,
    runPrefs: UserPreferences
  ): void {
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

    if (msg.type === 'LINKS') {
      cachedExtractedLinks = msg.links;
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
      renderedPrefs = { ...runPrefs };
      tabCache.set(runKey, {
        markdown: msg.markdown,
        model: msg.model,
        durationMs: msg.durationMs,
        usage: msg.usage,
      });
      abortActiveRun();
      callbacks.onUpdateControls();
      callbacks.onRenderImmediate();
      return;
    }

    transitionToError(msg.message);
  }

  async function ensureExtractedPost(
    runPrefs: UserPreferences,
    forceRefresh: boolean,
    signal: AbortSignal
  ): Promise<RedditPostData> {
    const needsExtraction =
      !cachedPostData ||
      (runPrefs.includeComments && cachedPostWithComments === false) ||
      forceRefresh;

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
      if (forceRefresh || !cachedPostData || runPrefs.includeComments || !cachedPostWithComments) {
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
    runKey: string,
    currentRunId: number,
    forceRefresh: boolean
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
      handleStreamMessage(rawMsg, runKey, runPrefs);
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
      forceRefresh,
      ...(cachedExtractedLinks !== null && !forceRefresh
        ? { preExtractedLinks: cachedExtractedLinks }
        : {}),
    });
  }

  async function startSummary(forceRefresh = false): Promise<void> {
    if (callbacks.isDisposed()) {
      return;
    }
    const currentRunId = ++runId;
    abortActiveRun();

    const runPrefs: UserPreferences = { ...callbacks.getPrefs() };
    const runLocale = resolveUiLocale(runPrefs.uiLanguage);
    const runMessages = getMessages(runLocale);
    const runKey = buildCacheKey(postInfo.postId, runPrefs);

    if (!forceRefresh) {
      const hit = tabCache.get(runKey);
      if (hit) {
        applyCachedSummary(hit, runPrefs, true);
        return;
      }
    }

    if (forceRefresh) {
      cachedExtractedLinks = null;
    }

    state = 'loading';
    steps = [{ id: 'post', label: runMessages.extractingPost, state: 'running' }];
    collapsed = false;
    currentMarkdown = '';
    currentModel = '';
    currentDurationMs = null;
    currentUsage = null;
    currentError = '';
    renderedPrefs = null;
    callbacks.onUpdateControls();
    callbacks.onRenderImmediate();

    const extractController = new AbortController();
    activeExtractController = extractController;

    try {
      const postPayload = await ensureExtractedPost(
        runPrefs,
        forceRefresh,
        extractController.signal
      );
      if (callbacks.isDisposed() || currentRunId !== runId || state !== 'loading') {
        return;
      }
      activeExtractController = null;
      openSummaryStream(postPayload, runPrefs, runLocale, runKey, currentRunId, forceRefresh);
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
      renderedPrefs = null;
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

    void startSummary(false);
  }

  async function extractForMarkdownCopy(signal: AbortSignal): Promise<RedditPostData> {
    if (cachedPostData && cachedPostWithComments) {
      return cachedPostData;
    }
    const extracted = await extractRedditPost(postInfo.canonicalUrl, true, doc, signal);
    if (!callbacks.isDisposed() && !signal.aborted) {
      cachedPostData = extracted;
      cachedPostWithComments = true;
      callbacks.onUpdateControls();
    }
    return extracted;
  }

  function cleanup(): void {
    runId += 1;
    state = 'idle';
    abortActiveRun();
    tabCache.clear();
    cachedPostData = null;
    cachedPostWithComments = null;
    cachedExtractedLinks = null;
  }

  return {
    getSnapshot: () => ({
      state,
      collapsed,
      renderedPrefs,
      currentMarkdown,
      currentError,
      currentModel,
      currentDurationMs,
      currentUsage,
      steps: [...steps],
      postHasLinks: (cachedPostData?.extractableLinks.length ?? 0) > 0,
      postHasImages: (cachedPostData?.extractableImages.length ?? 0) > 0,
    }),
    applyCachedIfAvailable,
    startSummary,
    stopOrToggle,
    extractForMarkdownCopy,
    cleanup,
  };
}

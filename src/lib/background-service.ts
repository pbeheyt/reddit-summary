import {
  detectBrowserLocale,
  getMessages,
  resolveUiLocale,
  type UiLocale,
  type UiMessages,
} from '@/lib/i18n';
import type { ImageCache } from '@/lib/image-cache';
import { fetchEncodedImages } from '@/lib/image-fetcher';
import {
  fetchExtractedLinks,
  selectFetchableLinkUrls,
} from '@/lib/link-fetcher';
import {
  createMissingApiKeyError,
  LlmClientError,
  streamWithFallback,
} from '@/lib/llm-client';
import {
  buildSummaryMessages,
  hasEffectiveComments,
} from '@/lib/prompt-builder';
import { getSettings, isPrimaryLlmConfigured } from '@/lib/storage';
import { parseHttpUrl } from '@/lib/url-safety';
import type {
  ExtensionSettings,
  ExtractedLinkContent,
  ProgressStep,
  RedditPostData,
  StreamEventMessage,
  SummarizeStartMessage,
} from '@/types/summary';

interface StreamPortLike {
  postMessage(message: StreamEventMessage): void;
}

interface SummarizeDependencies {
  getSettingsImpl?: () => Promise<ExtensionSettings>;
  fetchImpl?: typeof fetch;
  imageCache?: ImageCache;
}

const ORIGIN_LABELS: Record<string, string> = {
  jina: 'Jina Reader',
};

function formatDomain(url: string): string {
  const parsed = parseHttpUrl(url);
  return parsed ? parsed.hostname.replace(/^www\./, '') : url;
}

function formatOriginLabel(origin: string): string {
  return ORIGIN_LABELS[origin] ?? origin;
}

function buildPostExtractedStep(
  post: RedditPostData,
  effectiveIncludeComments: boolean,
  messages: UiMessages
): ProgressStep {
  return {
    id: 'post',
    label: effectiveIncludeComments
      ? messages.postExtractedWithComments(post.extractedCommentCount)
      : messages.postExtracted,
    state: 'done',
  };
}

function buildLinkStep(
  index: number,
  url: string,
  result: ExtractedLinkContent | null | 'running',
  messages: UiMessages
): ProgressStep {
  const domain = formatDomain(url);
  if (result === 'running') {
    return {
      id: `link-${index}`,
      label: messages.readingLink(domain),
      state: 'running',
    };
  }
  if (result) {
    return {
      id: `link-${index}`,
      label: `${domain} · ${formatOriginLabel(result.origin)}`,
      state: 'done',
    };
  }
  return {
    id: `link-${index}`,
    label: messages.linkExtractFailed(domain),
    state: 'error',
  };
}

function postSafe(port: StreamPortLike, message: StreamEventMessage): void {
  try {
    port.postMessage(message);
  } catch (error) {
    console.debug('[reddit-summary] Port message skipped', error);
  }
}

async function resolveExtractedLinks(
  port: StreamPortLike,
  request: SummarizeStartMessage,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  messages: UiMessages
): Promise<{ extractedLinks: ExtractedLinkContent[]; attemptedCount: number }> {
  if (!request.includeLinks) {
    return { extractedLinks: [], attemptedCount: 0 };
  }
  const fetchableLinks = selectFetchableLinkUrls(request.post.extractableLinks);
  if (fetchableLinks.length === 0) {
    return { extractedLinks: [], attemptedCount: 0 };
  }

  const indexByUrl = new Map<string, number>();
  fetchableLinks.forEach((url, idx) => {
    indexByUrl.set(url, idx);
    postSafe(port, { type: 'STEP', step: buildLinkStep(idx, url, 'running', messages) });
  });

  const extractedLinks = await fetchExtractedLinks(
    fetchableLinks,
    signal,
    fetchImpl,
    (url, result) => {
      if (signal.aborted) {
        return;
      }
      const idx = indexByUrl.get(url) ?? -1;
      postSafe(port, { type: 'STEP', step: buildLinkStep(idx, url, result, messages) });
    }
  );

  return { extractedLinks, attemptedCount: fetchableLinks.length };
}

async function resolveEncodedImages(
  port: StreamPortLike,
  request: SummarizeStartMessage,
  imageCache: ImageCache | undefined,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  messages: UiMessages
): Promise<string[]> {
  if (!request.includeImages || request.post.extractableImages.length === 0) {
    return [];
  }

  const cachedImages = imageCache?.get(request.post.id) ?? null;
  if (cachedImages !== null) {
    return cachedImages;
  }

  const count = request.post.extractableImages.length;
  postSafe(port, {
    type: 'STEP',
    step: {
      id: 'images',
      label: count === 1 ? messages.loadingImage : messages.loadingImages(count),
      state: 'running',
    },
  });

  const extractedImages = await fetchEncodedImages(
    request.post.extractableImages,
    signal,
    fetchImpl
  );
  if (signal.aborted) {
    return [];
  }

  if (extractedImages.length > 0) {
    imageCache?.set(request.post.id, extractedImages);
  }

  postSafe(port, {
    type: 'STEP',
    step: {
      id: 'images',
      label:
        extractedImages.length > 0
          ? extractedImages.length === 1
            ? messages.imageReady
            : messages.imagesReady(extractedImages.length)
          : messages.imagesUnavailable,
      state: extractedImages.length > 0 ? 'done' : 'error',
    },
  });

  return extractedImages;
}

async function streamSummaryCompletion(
  port: StreamPortLike,
  request: SummarizeStartMessage,
  settings: ExtensionSettings,
  effectiveIncludeComments: boolean,
  activeLinks: ExtractedLinkContent[],
  activeImages: string[],
  omitPostSection: boolean,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  uiMessages: UiMessages,
  locale: UiLocale
): Promise<void> {
  postSafe(port, {
    type: 'STEP',
    step: {
      id: 'llm',
      label:
        activeImages.length > 0
          ? uiMessages.analyzingImagesAndPost
          : uiMessages.summarizing,
      state: 'running',
    },
  });

  const messages = buildSummaryMessages(
    request.post,
    effectiveIncludeComments,
    activeLinks,
    activeImages,
    request.customPrompt ?? settings.customPrompt,
    locale,
    { omitPostSection }
  );

  const llmStartedAt = Date.now();
  const result = await streamWithFallback(
    settings,
    messages,
    (delta) => {
      if (!signal.aborted) {
        postSafe(port, { type: 'CHUNK', delta });
      }
    },
    signal,
    fetchImpl,
    () => {
      if (!signal.aborted) {
        postSafe(port, { type: 'RESET' });
      }
    }
  );
  const durationMs = Math.max(0, Date.now() - llmStartedAt);

  if (!signal.aborted) {
    postSafe(port, {
      type: 'DONE',
      markdown: result.content,
      commentCount: effectiveIncludeComments
        ? request.post.extractedCommentCount
        : 0,
      model: result.model,
      durationMs,
      ...(result.usage ? { usage: result.usage } : {}),
    });
  }
}

function reportSummarizeError(
  port: StreamPortLike,
  error: unknown,
  signal: AbortSignal,
  messages: UiMessages
): void {
  if (signal.aborted) {
    return;
  }
  if (error instanceof LlmClientError) {
    if (error.code !== 'ABORTED') {
      postSafe(port, { type: 'ERROR', code: error.code, message: error.message });
    }
    return;
  }
  console.error('[reddit-summary] Unexpected summarize error', error);
  postSafe(port, {
    type: 'ERROR',
    code: 'SERVER_ERROR',
    message: messages.unexpectedError,
  });
}

async function executeSummarizePipeline(
  port: StreamPortLike,
  request: SummarizeStartMessage,
  settings: ExtensionSettings,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  imageCache: ImageCache | undefined,
  messages: UiMessages,
  locale: UiLocale
): Promise<void> {
  if (!isPrimaryLlmConfigured(settings.primary)) {
    throw createMissingApiKeyError();
  }

  const effectiveIncludeComments = hasEffectiveComments(
    request.post,
    request.includeComments
  );
  postSafe(port, {
    type: 'STEP',
    step: buildPostExtractedStep(request.post, effectiveIncludeComments, messages),
  });

  const [{ extractedLinks: activeLinks, attemptedCount }, activeImages] =
    await Promise.all([
      resolveExtractedLinks(port, request, signal, fetchImpl, messages),
      resolveEncodedImages(port, request, imageCache, signal, fetchImpl, messages),
    ]);
  if (signal.aborted) {
    return;
  }

  const hasPostBody =
    request.post.selftext.trim().length > 0 || activeImages.length > 0;
  const linkUnavailable =
    !hasPostBody && attemptedCount > 0 && activeLinks.length === 0;
  if (linkUnavailable) {
    postSafe(port, { type: 'LINK_UNAVAILABLE' });
    if (!effectiveIncludeComments) {
      postSafe(port, { type: 'DONE', markdown: '', commentCount: 0 });
      return;
    }
  }

  await streamSummaryCompletion(
    port,
    request,
    settings,
    effectiveIncludeComments,
    activeLinks,
    activeImages,
    linkUnavailable,
    signal,
    fetchImpl,
    messages,
    locale
  );
}

export async function handleSummarizeStart(
  port: StreamPortLike,
  request: SummarizeStartMessage,
  signal: AbortSignal,
  deps?: SummarizeDependencies
): Promise<void> {
  const loadSettings = deps?.getSettingsImpl ?? (() => getSettings());
  const fetchImpl = deps?.fetchImpl ?? fetch;
  let activeMessages = getMessages(request.locale ?? detectBrowserLocale());

  try {
    const settings = await loadSettings();
    if (signal.aborted) {
      return;
    }
    const locale = request.locale ?? resolveUiLocale(settings.uiLanguage);
    activeMessages = getMessages(locale);
    await executeSummarizePipeline(
      port,
      request,
      settings,
      signal,
      fetchImpl,
      deps?.imageCache,
      activeMessages,
      locale
    );
  } catch (error) {
    reportSummarizeError(port, error, signal, activeMessages);
  }
}

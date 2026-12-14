import {
  bindAbortListener,
  cancelStreamSafely,
  createTimeoutSignal,
  isAbortError,
} from '@/lib/abort';
import { asPlainRecord, readNonEmptyString } from '@/lib/guards';
import {
  isFallbackActive,
  isPrimaryLlmConfigured,
  normalizeLlmBaseUrl,
} from '@/lib/storage';
import { parseHttpUrl } from '@/lib/url-safety';
import type {
  ChatMessage,
  ExtensionSettings,
  LlmEndpointConfig,
  LlmUsage,
  StreamErrorCode,
} from '@/types/summary';

const CONNECT_TIMEOUT_MS = 25_000;
const STREAM_IDLE_TIMEOUT_MS = 35_000;
const MISSING_API_KEY_MESSAGE =
  'API key is missing. Configure it from the extension icon.';
const unsupportedReasoningKeys = new Set<string>();

export function clearUnsupportedReasoningCache(): void {
  unsupportedReasoningKeys.clear();
}

export function buildReasoningOffParams(baseUrl: string): Record<string, unknown> {
  const parsed = parseHttpUrl(baseUrl);
  if (parsed && parsed.hostname.toLowerCase().includes('dashscope')) {
    return { enable_thinking: false };
  }
  return { reasoning_effort: 'none' };
}

export class LlmClientError extends Error {
  readonly code: StreamErrorCode;

  constructor(message: string, code: StreamErrorCode) {
    super(message);
    this.name = 'LlmClientError';
    this.code = code;
  }
}

export function createMissingApiKeyError(): LlmClientError {
  return new LlmClientError(MISSING_API_KEY_MESSAGE, 'MISSING_API_KEY');
}

interface ChatCompletionResult {
  content: string;
  model?: string;
  usage?: LlmUsage;
}

type SseParsedEvent =
  | {
      type: 'delta';
      content: string;
      model?: string;
      finishReason?: string;
      usage?: LlmUsage;
    }
  | { type: 'finish'; finishReason: string; model?: string; usage?: LlmUsage }
  | { type: 'usage'; usage: LlmUsage; model?: string }
  | { type: 'done' }
  | { type: 'error'; message: string };

interface SseStreamState {
  fullText: string;
  resolvedModel: string | undefined;
  usage: LlmUsage | undefined;
  receivedDone: boolean;
  receivedFinishReason: boolean;
}

function readTokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

function extractUsage(rawUsage: unknown): LlmUsage | undefined {
  const rec = asPlainRecord(rawUsage);
  if (!rec) {
    return undefined;
  }
  const promptTokens = readTokenCount(rec.prompt_tokens);
  const completionTokens = readTokenCount(rec.completion_tokens);
  const explicitTotal = readTokenCount(rec.total_tokens);
  const computedTotal =
    promptTokens !== undefined && completionTokens !== undefined
      ? promptTokens + completionTokens
      : undefined;
  const totalTokens = explicitTotal ?? computedTotal;
  if (
    promptTokens === undefined &&
    completionTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }
  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

function extractSseErrorMessage(rawError: unknown): string {
  const errRecord = asPlainRecord(rawError);
  return readNonEmptyString(
    errRecord?.message,
    'Error returned by the LLM stream.'
  );
}

function parseSseJsonObject(payload: string): SseParsedEvent | null {
  const raw: unknown = JSON.parse(payload);
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  const parsed = asPlainRecord(candidate);
  if (!parsed) {
    return null;
  }

  if (parsed.error !== undefined) {
    return { type: 'error', message: extractSseErrorMessage(parsed.error) };
  }

  const model = typeof parsed.model === 'string' ? parsed.model : undefined;
  const usage = extractUsage(parsed.usage);

  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  const firstChoice = asPlainRecord(choices[0]);
  const deltaRecord = asPlainRecord(firstChoice?.delta);
  const deltaContent = deltaRecord?.content;
  const finishReason =
    typeof firstChoice?.finish_reason === 'string' &&
    firstChoice.finish_reason.length > 0
      ? firstChoice.finish_reason
      : undefined;

  if (typeof deltaContent === 'string' && deltaContent.length > 0) {
    return {
      type: 'delta',
      content: deltaContent,
      model,
      finishReason,
      usage,
    };
  }
  if (finishReason) {
    return { type: 'finish', finishReason, model, usage };
  }
  if (usage) {
    return { type: 'usage', usage, model };
  }
  return null;
}

export function parseSseLines(buffer: string): {
  events: SseParsedEvent[];
  remainder: string;
} {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const lastNewline = normalized.lastIndexOf('\n');
  if (lastNewline === -1) {
    return { events: [], remainder: normalized };
  }

  const completePart = normalized.slice(0, lastNewline);
  const remainder = normalized.slice(lastNewline + 1);
  const events: SseParsedEvent[] = [];

  for (const rawLine of completePart.split('\n')) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) {
      continue;
    }
    const payload = line.slice(5).trim();
    if (!payload) {
      continue;
    }
    if (payload === '[DONE]') {
      events.push({ type: 'done' });
      continue;
    }
    if (!payload.startsWith('{') && !payload.startsWith('[')) {
      continue;
    }
    try {
      const event = parseSseJsonObject(payload);
      if (event) {
        events.push(event);
      }
    } catch {
      events.push({
        type: 'error',
        message: 'Malformed SSE response received from AI provider.',
      });
    }
  }

  return { events, remainder };
}

function mapHttpError(status: number, model: string): LlmClientError {
  if (status === 401 || status === 403) {
    return new LlmClientError(
      'Invalid or rejected API key.',
      'UNAUTHORIZED'
    );
  }
  if (status === 404) {
    return new LlmClientError(
      `Model "${model}" was not found on this provider.`,
      'MODEL_NOT_FOUND'
    );
  }
  if (status === 400 || status === 413 || status === 422) {
    return new LlmClientError(
      `Request rejected by AI provider (HTTP ${status}).`,
      'BAD_REQUEST'
    );
  }
  if (status === 429) {
    return new LlmClientError(
      'Rate limit or quota exceeded (HTTP 429). Try again shortly.',
      'RATE_LIMITED'
    );
  }
  return new LlmClientError(
    `AI provider server error (HTTP ${status}).`,
    'SERVER_ERROR'
  );
}

async function readChunkWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleTimeoutMs: number
): Promise<ReadableStreamReadResult<Uint8Array>> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new LlmClientError(
              'LLM stream idle for too long (timeout).',
              'SERVER_ERROR'
            )
          );
        }, idleTimeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

async function openCompletionStream(
  endpointConfig: LlmEndpointConfig,
  messages: ChatMessage[],
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
  connectTimeoutMs: number
): Promise<{
  body: ReadableStream<Uint8Array>;
  modelHeader: string | undefined;
}> {
  const baseUrl = normalizeLlmBaseUrl(endpointConfig.baseUrl);
  if (!baseUrl || !endpointConfig.model.trim()) {
    throw createMissingApiKeyError();
  }
  const endpoint = `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const trimmedKey = endpointConfig.apiKey.trim();
  if (trimmedKey) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }
  const cacheKey = `${baseUrl}::${endpointConfig.model.trim()}`;

  const sendRequest = async (includeReasoningOff: boolean): Promise<Response> => {
    const connectTimeout = createTimeoutSignal(signal, connectTimeoutMs);
    const bodyPayload: Record<string, unknown> = {
      model: endpointConfig.model.trim(),
      messages,
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.2,
      ...(includeReasoningOff ? buildReasoningOffParams(baseUrl) : {}),
    };
    try {
      return await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
        signal: connectTimeout.signal,
      });
    } catch (error) {
      if (connectTimeout.isExternalAbort(error)) {
        throw new LlmClientError('Generation cancelled.', 'ABORTED');
      }
      if (connectTimeout.didTimeout()) {
        throw new LlmClientError(
          'Connection timed out while reaching AI provider.',
          'NETWORK_ERROR'
        );
      }
      throw new LlmClientError(
        'AI provider unreachable. Check your connection and extension settings.',
        'NETWORK_ERROR'
      );
    } finally {
      connectTimeout.cleanup();
    }
  };

  let sentReasoningOff = !unsupportedReasoningKeys.has(cacheKey);
  let response = await sendRequest(sentReasoningOff);

  if (!response.ok && sentReasoningOff && (response.status === 400 || response.status === 422)) {
    await cancelStreamSafely(response.body);
    unsupportedReasoningKeys.add(cacheKey);
    sentReasoningOff = false;
    response = await sendRequest(false);
  }

  if (!response.ok) {
    await cancelStreamSafely(response.body);
    throw mapHttpError(response.status, endpointConfig.model);
  }

  if (!response.body) {
    throw new LlmClientError('Missing response stream.', 'SERVER_ERROR');
  }

  return {
    body: response.body,
    modelHeader: response.headers.get('x-litellm-model-name')?.trim() || undefined,
  };
}

function applySseEvents(
  events: readonly SseParsedEvent[],
  state: SseStreamState,
  onDelta: (chunk: string) => void
): void {
  for (const event of events) {
    if (event.type === 'delta') {
      if (event.model && !state.resolvedModel) {
        state.resolvedModel = event.model;
      }
      if (event.finishReason) {
        state.receivedFinishReason = true;
      }
      if (event.usage) {
        state.usage = event.usage;
      }
      state.fullText += event.content;
      onDelta(event.content);
    } else if (event.type === 'finish') {
      if (event.model && !state.resolvedModel) {
        state.resolvedModel = event.model;
      }
      if (event.usage) {
        state.usage = event.usage;
      }
      state.receivedFinishReason = true;
    } else if (event.type === 'usage') {
      if (event.model && !state.resolvedModel) {
        state.resolvedModel = event.model;
      }
      state.usage = event.usage;
    } else if (event.type === 'error') {
      throw new LlmClientError(event.message, 'SERVER_ERROR');
    } else if (event.type === 'done') {
      state.receivedDone = true;
      break;
    }
  }
}

async function consumeSseStream(
  body: ReadableStream<Uint8Array>,
  initialModel: string | undefined,
  onDelta: (chunk: string) => void,
  signal: AbortSignal | undefined,
  idleTimeoutMs: number
): Promise<ChatCompletionResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamClosed = false;
  const state: SseStreamState = {
    fullText: '',
    resolvedModel: initialModel,
    usage: undefined,
    receivedDone: false,
    receivedFinishReason: false,
  };

  const unbindAbort = bindAbortListener(signal, () => {
    void cancelStreamSafely(reader);
  });

  try {
    while (!state.receivedDone) {
      if (signal?.aborted) {
        throw new LlmClientError('Generation cancelled.', 'ABORTED');
      }
      const { value, done } = await readChunkWithIdleTimeout(reader, idleTimeoutMs);
      if (done) {
        streamClosed = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const { events, remainder } = parseSseLines(buffer);
      buffer = remainder;
      applySseEvents(events, state, onDelta);
    }
  } catch (error) {
    if (error instanceof LlmClientError) {
      throw error;
    }
    if (isAbortError(error, signal)) {
      throw new LlmClientError('Generation cancelled.', 'ABORTED');
    }
    throw new LlmClientError(
      'Connection interrupted while streaming summary.',
      'NETWORK_ERROR'
    );
  } finally {
    unbindAbort();
    if (!streamClosed) {
      await cancelStreamSafely(reader);
    }
    reader.releaseLock();
  }

  if (signal?.aborted) {
    throw new LlmClientError('Generation cancelled.', 'ABORTED');
  }

  buffer += decoder.decode();
  if (!state.receivedDone && buffer.trim()) {
    const { events } = parseSseLines(`${buffer}\n`);
    applySseEvents(events, state, onDelta);
  }

  if (!state.receivedDone && !state.receivedFinishReason) {
    throw new LlmClientError(
      'LLM stream ended before completion.',
      'SERVER_ERROR'
    );
  }

  if (!state.fullText.trim()) {
    throw new LlmClientError('Empty response received from model.', 'SERVER_ERROR');
  }

  return {
    content: state.fullText.trim(),
    model: state.resolvedModel,
    ...(state.usage ? { usage: state.usage } : {}),
  };
}

export async function streamChatCompletion(
  endpoint: LlmEndpointConfig,
  messages: ChatMessage[],
  callbacks: { onDelta: (chunk: string) => void },
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  options?: { connectTimeoutMs?: number; idleTimeoutMs?: number }
): Promise<ChatCompletionResult> {
  const { body, modelHeader } = await openCompletionStream(
    endpoint,
    messages,
    signal,
    fetchImpl,
    options?.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
  );

  return consumeSseStream(
    body,
    modelHeader,
    callbacks.onDelta,
    signal,
    options?.idleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS
  );
}

const RETRYABLE_CODES: StreamErrorCode[] = [
  'SERVER_ERROR',
  'RATE_LIMITED',
  'MODEL_NOT_FOUND',
  'NETWORK_ERROR',
];

function isDistinctEndpoint(
  primary: LlmEndpointConfig,
  fallback: LlmEndpointConfig
): boolean {
  const fallbackUrl = normalizeLlmBaseUrl(fallback.baseUrl);
  const fallbackModel = fallback.model.trim();
  if (!fallbackUrl || !fallbackModel) {
    return false;
  }
  return (
    fallbackUrl !== normalizeLlmBaseUrl(primary.baseUrl) ||
    fallbackModel !== primary.model.trim()
  );
}

export async function streamWithFallback(
  settings: ExtensionSettings,
  messages: ChatMessage[],
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  onReset?: () => void
): Promise<ChatCompletionResult> {
  if (!isPrimaryLlmConfigured(settings.primary)) {
    throw createMissingApiKeyError();
  }

  let receivedChars = 0;
  try {
    return await streamChatCompletion(
      settings.primary,
      messages,
      {
        onDelta: (chunk) => {
          receivedChars += chunk.length;
          onDelta(chunk);
        },
      },
      signal,
      fetchImpl
    );
  } catch (error) {
    const fallback = settings.fallback;
    const canFallback =
      error instanceof LlmClientError &&
      RETRYABLE_CODES.includes(error.code) &&
      !signal?.aborted &&
      isFallbackActive(fallback) &&
      isDistinctEndpoint(settings.primary, fallback);
    if (!canFallback) {
      throw error;
    }
    console.warn(
      '[reddit-summary] Primary model failed, retrying with fallback endpoint:',
      fallback.model,
      error
    );
    if (receivedChars > 0) {
      onReset?.();
    }
    return streamChatCompletion(
      fallback,
      messages,
      { onDelta },
      signal,
      fetchImpl
    );
  }
}

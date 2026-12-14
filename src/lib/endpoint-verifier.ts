import type { UiMessages } from '@/lib/i18n';
import { normalizeLlmBaseUrl } from '@/lib/storage';
import type { LlmSlotConfig } from '@/types/summary';

export interface SlotVerifyStatus {
  state: 'idle' | 'checking' | 'ok' | 'warn' | 'error' | 'neutral';
  text: string;
}

function normalizeModelId(raw: string): string {
  return raw.trim().replace(/^models\//i, '').toLowerCase();
}

function extractModelIds(payload: unknown): string[] | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) {
    return null;
  }
  const ids: string[] = [];
  for (const entry of data) {
    if (
      entry &&
      typeof entry === 'object' &&
      typeof (entry as { id?: unknown }).id === 'string'
    ) {
      ids.push(normalizeModelId((entry as { id: string }).id));
    }
  }
  return ids;
}

export async function verifyLlmSlot(
  slot: LlmSlotConfig,
  messages: UiMessages,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 8000
): Promise<SlotVerifyStatus> {
  const baseUrl = normalizeLlmBaseUrl(slot.baseUrl);
  if (!baseUrl) {
    return { state: 'warn', text: messages.verifyUnreachable };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = {};
  if (slot.apiKey.trim()) {
    headers.Authorization = `Bearer ${slot.apiKey.trim()}`;
  }

  try {
    const response = await fetchImpl(`${baseUrl}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (response.status === 401 || response.status === 403) {
      return { state: 'error', text: messages.verifyInvalidKey };
    }
    if (
      response.status === 404 ||
      response.status === 405 ||
      response.status === 501
    ) {
      return { state: 'neutral', text: messages.verifyUnsupported };
    }
    if (!response.ok) {
      return { state: 'warn', text: messages.verifyHttpError(response.status) };
    }

    const body: unknown = await response.json().catch(() => null);
    const ids = extractModelIds(body);
    if (ids && ids.length > 0) {
      const target = normalizeModelId(slot.model);
      if (!ids.includes(target)) {
        return { state: 'warn', text: messages.verifyModelNotFound };
      }
    }
    return { state: 'ok', text: messages.verifyOk };
  } catch {
    return { state: 'warn', text: messages.verifyUnreachable };
  } finally {
    clearTimeout(timer);
  }
}

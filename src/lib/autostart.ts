import { asPlainRecord } from '@/lib/guards';
import type { RuntimeControlMessage } from '@/types/summary';

export const AUTOSTART_TTL_MS = 20_000;
export const AUTOSTART_MAX_FUTURE_SKEW_MS = 5_000;

const VALID_POST_ID_PATTERN = /^[a-z0-9]+$/;

type RuntimeMessageSender = (message: RuntimeControlMessage) => Promise<unknown>;

export function normalizeAutostartPostId(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  return VALID_POST_ID_PATTERN.test(normalized) ? normalized : null;
}

function getDefaultSender(): RuntimeMessageSender | null {
  if (typeof browser !== 'undefined' && typeof browser.runtime?.sendMessage === 'function') {
    return (message) => browser.runtime.sendMessage(message);
  }
  return null;
}

export function isValidAutostartTimestamp(createdAt: number, now = Date.now()): boolean {
  return (
    Number.isFinite(createdAt) &&
    now - createdAt <= AUTOSTART_TTL_MS &&
    createdAt - now <= AUTOSTART_MAX_FUTURE_SKEW_MS
  );
}

export async function setAutostartIntent(
  postId: string,
  sendMessage: RuntimeMessageSender | null = getDefaultSender()
): Promise<void> {
  const normalizedId = normalizeAutostartPostId(postId);
  if (!normalizedId || !sendMessage) {
    return;
  }

  try {
    await sendMessage({ type: 'AUTOSTART_SET', postId: normalizedId });
  } catch (error) {
    console.warn('[reddit-summary] Failed to broadcast autostart intent', error);
  }
}

export async function consumeAutostartIntent(
  postId: string,
  sendMessage: RuntimeMessageSender | null = getDefaultSender()
): Promise<boolean> {
  const normalizedId = normalizeAutostartPostId(postId);
  if (!normalizedId || !sendMessage) {
    return false;
  }

  try {
    const response = asPlainRecord(
      await sendMessage({ type: 'AUTOSTART_CONSUME', postId: normalizedId })
    );
    return response?.shouldStart === true;
  } catch (error) {
    console.warn('[reddit-summary] Failed to query background autostart intent', error);
    return false;
  }
}

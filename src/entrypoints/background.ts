import { createAutostartStore } from '@/lib/autostart-store';
import { handleSummarizeStart } from '@/lib/background-service';
import { STREAM_PORT_NAME } from '@/lib/constants';
import {
  asPlainRecord,
  isExtractedLinkContent,
  isStringArray,
} from '@/lib/guards';
import { createImageCache } from '@/lib/image-cache';
import type {
  RuntimeControlMessage,
  SummarizeStartMessage,
} from '@/types/summary';

function isRuntimeControlMessage(raw: unknown): raw is RuntimeControlMessage {
  const record = asPlainRecord(raw);
  if (!record || typeof record.postId !== 'string') {
    return false;
  }
  return record.type === 'AUTOSTART_SET' || record.type === 'AUTOSTART_CONSUME';
}

function isRedditPostPayload(raw: unknown): boolean {
  const post = asPlainRecord(raw);
  return (
    post !== null &&
    typeof post.id === 'string' &&
    typeof post.canonicalUrl === 'string' &&
    typeof post.subreddit === 'string' &&
    typeof post.title === 'string' &&
    typeof post.author === 'string' &&
    typeof post.score === 'number' &&
    Number.isFinite(post.score) &&
    typeof post.selftext === 'string' &&
    typeof post.totalComments === 'number' &&
    Number.isFinite(post.totalComments) &&
    typeof post.extractedCommentCount === 'number' &&
    Number.isFinite(post.extractedCommentCount) &&
    Array.isArray(post.comments) &&
    isStringArray(post.extractableLinks) &&
    isStringArray(post.extractableImages)
  );
}

const SUPPORTED_START_LOCALES = new Set(['en', 'fr', 'es', 'de']);

function isSummarizeStartMessage(raw: unknown): raw is SummarizeStartMessage {
  const record = asPlainRecord(raw);
  if (
    !record ||
    record.type !== 'START' ||
    typeof record.includeComments !== 'boolean' ||
    typeof record.includeLinks !== 'boolean' ||
    typeof record.includeImages !== 'boolean'
  ) {
    return false;
  }
  if (record.customPrompt !== undefined && typeof record.customPrompt !== 'string') {
    return false;
  }
  if (
    record.locale !== undefined &&
    (typeof record.locale !== 'string' || !SUPPORTED_START_LOCALES.has(record.locale))
  ) {
    return false;
  }
  if (record.forceRefresh !== undefined && typeof record.forceRefresh !== 'boolean') {
    return false;
  }
  if (
    record.preExtractedLinks !== undefined &&
    (!Array.isArray(record.preExtractedLinks) ||
      !record.preExtractedLinks.every(isExtractedLinkContent))
  ) {
    return false;
  }
  return isRedditPostPayload(record.post);
}

export default defineBackground(() => {
  const autostartStore = createAutostartStore(() => browser.storage?.session);
  const imageCache = createImageCache();

  browser.runtime.onMessage.addListener((rawMessage: unknown) => {
    if (!isRuntimeControlMessage(rawMessage)) {
      return undefined;
    }
    if (rawMessage.type === 'AUTOSTART_SET') {
      return autostartStore.record(rawMessage.postId).then(() => ({ ok: true }));
    }
    return autostartStore.consume(rawMessage.postId);
  });

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== STREAM_PORT_NAME) {
      return;
    }

    let activeController: AbortController | null = null;

    port.onDisconnect.addListener(() => {
      activeController?.abort();
      activeController = null;
    });

    port.onMessage.addListener((rawMessage: unknown) => {
      if (!isSummarizeStartMessage(rawMessage)) {
        return;
      }
      activeController?.abort();
      activeController = new AbortController();
      void handleSummarizeStart(port, rawMessage, activeController.signal, {
        imageCache,
      });
    });
  });
});

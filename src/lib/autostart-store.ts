import { createAsyncQueue } from '@/lib/async-queue';
import {
  isValidAutostartTimestamp,
  normalizeAutostartPostId,
} from '@/lib/autostart';
import { asPlainRecord } from '@/lib/guards';
import type { StorageBackend } from '@/lib/preferences';
import type { AutostartConsumeResponse } from '@/types/summary';

const AUTOSTART_SESSION_KEY = 'zen_rs_pending_autostarts';

interface AutostartStore {
  record: (postId: string, now?: number) => Promise<void>;
  consume: (postId: string, now?: number) => Promise<AutostartConsumeResponse>;
}

function pruneMemoryMap(
  memoryMap: Map<string, number>,
  now: number
): Record<string, number> {
  const merged: Record<string, number> = {};
  for (const [id, ts] of memoryMap) {
    if (isValidAutostartTimestamp(ts, now)) {
      merged[id] = ts;
    } else {
      memoryMap.delete(id);
    }
  }
  return merged;
}

function mergeValidSessionEntries(
  merged: Record<string, number>,
  raw: Record<string, unknown> | null,
  consumedAt: ReadonlyMap<string, number>,
  now: number
): void {
  if (!raw) {
    return;
  }
  for (const [id, ts] of Object.entries(raw)) {
    if (typeof ts !== 'number' || !isValidAutostartTimestamp(ts, now)) {
      continue;
    }
    const tombstone = consumedAt.get(id);
    if (tombstone !== undefined && ts <= tombstone) {
      continue;
    }
    merged[id] = Math.max(merged[id] ?? 0, ts);
  }
}

async function readAutostartMap(
  memoryMap: Map<string, number>,
  consumedAt: Map<string, number>,
  getSessionArea: () => StorageBackend | undefined,
  now: number
): Promise<Record<string, number>> {
  for (const [id, ts] of consumedAt) {
    if (!isValidAutostartTimestamp(ts, now)) {
      consumedAt.delete(id);
    }
  }
  const merged = pruneMemoryMap(memoryMap, now);
  try {
    const sessionArea = getSessionArea();
    if (sessionArea) {
      const stored = await sessionArea.get([AUTOSTART_SESSION_KEY]);
      mergeValidSessionEntries(
        merged,
        asPlainRecord(stored[AUTOSTART_SESSION_KEY]),
        consumedAt,
        now
      );
    }
  } catch (error) {
    console.warn('[reddit-summary] Failed to read session autostart store', error);
  }
  return merged;
}

async function writeAutostartMap(
  memoryMap: Map<string, number>,
  getSessionArea: () => StorageBackend | undefined,
  map: Record<string, number>
): Promise<void> {
  memoryMap.clear();
  for (const [id, ts] of Object.entries(map)) {
    memoryMap.set(id, ts);
  }
  try {
    const sessionArea = getSessionArea();
    if (sessionArea) {
      await sessionArea.set({ [AUTOSTART_SESSION_KEY]: map });
    }
  } catch (error) {
    console.warn('[reddit-summary] Failed to write session autostart store', error);
  }
}

export function createAutostartStore(
  getSessionArea: () => StorageBackend | undefined
): AutostartStore {
  const memoryMap = new Map<string, number>();
  const consumedAt = new Map<string, number>();
  const enqueue = createAsyncQueue();

  return {
    record: (postId: string, now = Date.now()) =>
      enqueue(async () => {
        const normalized = normalizeAutostartPostId(postId);
        if (!normalized) {
          return;
        }
        consumedAt.delete(normalized);
        const map = await readAutostartMap(memoryMap, consumedAt, getSessionArea, now);
        map[normalized] = now;
        await writeAutostartMap(memoryMap, getSessionArea, map);
      }),
    consume: (postId: string, now = Date.now()) =>
      enqueue(async () => {
        const normalized = normalizeAutostartPostId(postId);
        if (!normalized) {
          return { shouldStart: false };
        }
        const map = await readAutostartMap(memoryMap, consumedAt, getSessionArea, now);
        if (typeof map[normalized] === 'number') {
          consumedAt.set(normalized, Math.max(now, map[normalized]));
          delete map[normalized];
          await writeAutostartMap(memoryMap, getSessionArea, map);
          return { shouldStart: true };
        }
        return { shouldStart: false };
      }),
  };
}

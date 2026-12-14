import type { ExtractedLinkContent } from '@/types/summary';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

export function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return isPlainRecord(value) ? value : null;
}

export function readNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }
  const trimmed = value.trim();
  return trimmed || fallback;
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isExtractedLinkContent(value: unknown): value is ExtractedLinkContent {
  const rec = asPlainRecord(value);
  return (
    rec !== null &&
    typeof rec.url === 'string' &&
    typeof rec.title === 'string' &&
    typeof rec.content === 'string' &&
    typeof rec.origin === 'string'
  );
}

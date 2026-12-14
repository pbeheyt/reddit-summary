import { describe, expect, it, vi } from 'vitest';
import { createTimeoutSignal } from '@/lib/abort';
import { asPlainRecord } from '@/lib/guards';
import { isSafePublicHttpUrl } from '@/lib/url-safety';

describe('url-safety', () => {
  it('bloque les IPv4-mapped IPv6 normalisées en hex, NAT64, 6to4, multicast et credentials', () => {
    expect(isSafePublicHttpUrl('http://[::ffff:127.0.0.1]/')).toBe(false);
    expect(isSafePublicHttpUrl('http://[::ffff:7f00:1]/')).toBe(false);
    expect(isSafePublicHttpUrl('http://[::ffff:169.254.169.254]/latest/meta-data')).toBe(false);
    expect(isSafePublicHttpUrl('http://[::ffff:100.64.0.1]/')).toBe(false);
    expect(isSafePublicHttpUrl('http://[64:ff9b::127.0.0.1]/')).toBe(false);
    expect(isSafePublicHttpUrl('http://[2002:7f00:0001::]/')).toBe(false);
    expect(isSafePublicHttpUrl('http://[ff02::1]/')).toBe(false);
    expect(isSafePublicHttpUrl('http://[fe80::1]/')).toBe(false);
    expect(isSafePublicHttpUrl('http://[fc00::1]/')).toBe(false);
    expect(isSafePublicHttpUrl('https://user:pass@example.com/article')).toBe(false);
  });

  it('autorise les URLs publiques IPv4 et IPv6 valides (y compris fc::1)', () => {
    expect(isSafePublicHttpUrl('https://example.com/article')).toBe(true);
    expect(isSafePublicHttpUrl('http://[2606:4700:4700::1111]/')).toBe(true);
    expect(isSafePublicHttpUrl('http://[fc::1]/')).toBe(true);
  });
});

describe('createTimeoutSignal', () => {
  it('n’arme pas de timeout si parentSignal est déjà aborté et nettoie sur abort parent', () => {
    vi.useFakeTimers();
    try {
      const parent = new AbortController();
      parent.abort();
      const already = createTimeoutSignal(parent.signal, 100);
      vi.advanceTimersByTime(500);
      expect(already.signal.aborted).toBe(true);
      expect(already.didTimeout()).toBe(false);
      expect(already.isExternalAbort(new DOMException('Aborted', 'AbortError'))).toBe(true);

      const parent2 = new AbortController();
      const active = createTimeoutSignal(parent2.signal, 100);
      parent2.abort();
      vi.advanceTimersByTime(500);
      expect(active.didTimeout()).toBe(false);
      expect(active.isExternalAbort(new DOMException('Aborted', 'AbortError'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ne masque pas un timeout en abort externe si le parent aborte ensuite', () => {
    vi.useFakeTimers();
    try {
      const parent = new AbortController();
      const ts = createTimeoutSignal(parent.signal, 100);
      vi.advanceTimersByTime(150);
      parent.abort();
      expect(ts.didTimeout()).toBe(true);
      expect(ts.isExternalAbort(new DOMException('Timeout', 'AbortError'))).toBe(false);
      ts.cleanup();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('asPlainRecord', () => {
  it('rejette Date, Map, Set et RegExp', () => {
    expect(asPlainRecord({ a: 1 })).toEqual({ a: 1 });
    expect(asPlainRecord(Object.create(null))).not.toBeNull();
    expect(asPlainRecord(new Date())).toBeNull();
    expect(asPlainRecord(new Map())).toBeNull();
    expect(asPlainRecord(new Set())).toBeNull();
    expect(asPlainRecord(/abc/)).toBeNull();
  });
});

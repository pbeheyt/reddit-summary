import { describe, expect, it, vi } from 'vitest';
import {
  AUTOSTART_MAX_FUTURE_SKEW_MS,
  AUTOSTART_TTL_MS,
  consumeAutostartIntent,
  isValidAutostartTimestamp,
  normalizeAutostartPostId,
  setAutostartIntent,
} from '@/lib/autostart';

describe('autostart intent', () => {
  it('normalise les postId et valide le TTL ainsi que les timestamps futurs', () => {
    const now = 1_700_000_000_000;
    expect(normalizeAutostartPostId('  AbC123  ')).toBe('abc123');
    expect(normalizeAutostartPostId('bad/id')).toBeNull();
    expect(isValidAutostartTimestamp(now - 5_000, now)).toBe(true);
    expect(isValidAutostartTimestamp(now - AUTOSTART_TTL_MS - 1, now)).toBe(false);
    expect(
      isValidAutostartTimestamp(now + AUTOSTART_MAX_FUTURE_SKEW_MS + 1, now)
    ).toBe(false);
  });

  it('passe exclusivement par le background isolé (sans sessionStorage)', async () => {
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ shouldStart: true })
      .mockResolvedValueOnce({ shouldStart: false });

    await setAutostartIntent(' post42 ', sendMessage);
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'AUTOSTART_SET',
      postId: 'post42',
    });

    const first = await consumeAutostartIntent('post42', sendMessage);
    expect(first).toBe(true);
    expect(sendMessage).toHaveBeenCalledWith({
      type: 'AUTOSTART_CONSUME',
      postId: 'post42',
    });

    const second = await consumeAutostartIntent('post42', sendMessage);
    expect(second).toBe(false);
  });

  it('retourne false si le background est indisponible ou en erreur', async () => {
    expect(await consumeAutostartIntent('tab77', null)).toBe(false);
    const failing = vi.fn().mockRejectedValue(new Error('SW down'));
    expect(await consumeAutostartIntent('tab77', failing)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  cleanModelDisplayName,
  formatSlotBadgeText,
  getDefaultCustomPrompt,
  getMessages,
  isKnownDefaultPrompt,
  resolveLocale,
  resolveUiLocale,
} from '@/lib/i18n';

describe('i18n', () => {
  it('resolves supported locales with page priority and falls back to en', () => {
    expect(resolveLocale('fr-FR', 'en-US')).toBe('fr');
    expect(resolveLocale('es', 'en-US')).toBe('es');
    expect(resolveLocale('de-DE', 'fr')).toBe('de');
    expect(resolveLocale('pt_BR', 'en')).toBe('en');
    expect(resolveLocale('', 'fr-CA')).toBe('fr');
    expect(resolveLocale('ja-JP', 'ko-KR')).toBe('en');
    expect(resolveLocale(undefined, undefined)).toBe('en');
  });

  it('returns localized UI labels, default prompts and formats slot badges', () => {
    const fr = getMessages('fr');
    expect(fr.summarize).toBe('Résumer');
    expect(fr.hide).toBe('Masquer');
    expect(fr.copy).toBe('Copier');
    expect(fr.retry).toBe('Réessayer');
    expect(fr.linkUnavailable).toBe('Contenu inaccessible (paywall ou accès bloqué).');
    expect(getMessages('es').linkUnavailable).toBe(
      'Contenido inaccesible (muro de pago o acceso bloqueado).'
    );
    expect(getMessages('de').linkUnavailable).toBe(
      'Inhalt nicht zugänglich (Paywall oder blockierter Zugriff).'
    );

    expect(getDefaultCustomPrompt('en')).toBe('Clear, concise, factual English.');
    expect(getDefaultCustomPrompt('fr')).toBe(
      'En français naturel, clair, concis et factuel.'
    );
    expect(getDefaultCustomPrompt('es')).toBe(
      'En español natural, claro, conciso y factual.'
    );
    expect(getDefaultCustomPrompt('de')).toBe(
      'Auf natürlichem, klarem, prägnantem und sachlichem Deutsch.'
    );

    const en = getMessages('en');
    expect(en.summarize).toBe('Summarize');
    expect(
      formatSlotBadgeText('gemini', 'Google Gemini', 'gemini-2.5-flash', en)
    ).toBe('Google Gemini · gemini-2.5-flash');
    expect(
      formatSlotBadgeText(
        'custom',
        'Custom (OpenAI-compatible)',
        'qwen3.8-flash',
        fr
      )
    ).toBe('Custom · qwen3.8-flash');
  });

  it('resolves uiLanguage overrides, detects known default prompts and cleans model names', () => {
    expect(resolveUiLocale('fr')).toBe('fr');
    expect(resolveUiLocale('es')).toBe('es');
    expect(resolveUiLocale('de')).toBe('de');
    expect(resolveUiLocale('en')).toBe('en');
    expect(['en', 'fr', 'es', 'de']).toContain(resolveUiLocale('auto'));

    expect(isKnownDefaultPrompt('')).toBe(true);
    expect(isKnownDefaultPrompt(getDefaultCustomPrompt('fr'))).toBe(true);
    expect(isKnownDefaultPrompt('Bullet points only')).toBe(false);

    expect(cleanModelDisplayName('google/gemini-flash-lite-latest')).toBe(
      'gemini-flash-lite'
    );
    expect(cleanModelDisplayName('qwen3.8-flash')).toBe('qwen3.8-flash');
  });
});

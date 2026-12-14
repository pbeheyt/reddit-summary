export type LlmProviderPreset = 'gemini' | 'custom';

export interface LlmProviderPresetMeta {
  readonly id: LlmProviderPreset;
  readonly label: string;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly keyPlaceholder: string;
  readonly requiresKey: boolean;
}

export const STREAM_PORT_NAME = 'reddit-summary';
export const SETTINGS_STORAGE_KEY = 'reddit_summary_settings';
export const GEMINI_OPENAI_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/openai';
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-lite-latest';
export const DEFAULT_CUSTOM_PROMPT = 'Clear, concise, factual English.';
export const MAX_CUSTOM_PROMPT_CHARS = 1000;
export const JINA_READER_BASE_URL = 'https://r.jina.ai';
export const BUILT_IN_LLM_ORIGINS: ReadonlySet<string> = new Set([
  'https://generativelanguage.googleapis.com',
]);

export const LLM_PROVIDER_PRESETS: Record<
  LlmProviderPreset,
  LlmProviderPresetMeta
> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: GEMINI_OPENAI_BASE_URL,
    defaultModel: DEFAULT_GEMINI_MODEL,
    keyPlaceholder: 'AIza...',
    requiresKey: true,
  },
  custom: {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    baseUrl: '',
    defaultModel: '',
    keyPlaceholder: 'sk-... (optional for local)',
    requiresKey: false,
  },
};

export const MAX_LINKS_PER_POST = 2;
export const MAX_TOTAL_LINK_CHARS = 12000;
export const MAX_IMAGES_PER_POST = 4;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export const ALLOWED_REDDIT_HOSTS = new Set([
  'www.reddit.com',
  'sh.reddit.com',
  'reddit.com',
]);

export const ALLOWED_IMAGE_HOSTS = new Set([
  'i.redd.it',
  'preview.redd.it',
  'external-preview.redd.it',
  'i.imgur.com',
]);

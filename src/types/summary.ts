import type { LlmProviderPreset } from '@/lib/constants';
import type { UiLanguageSetting, UiLocale } from '@/lib/i18n';

export type { LlmProviderPreset, UiLanguageSetting, UiLocale };

type ExtractionSource = 'json' | 'dom';

export interface RedditComment {
  author: string;
  body: string;
  score: number;
  depth: number;
  isOp: boolean;
  replies: RedditComment[];
}

export interface ExtractedLinkContent {
  url: string;
  title: string;
  content: string;
  origin: string;
}

export interface RedditPostData {
  id: string;
  canonicalUrl: string;
  subreddit: string;
  title: string;
  author: string;
  score: number;
  flair: string | null;
  selftext: string;
  externalUrl: string | null;
  extractableLinks: string[];
  extractableImages: string[];
  crosspostFrom: string | null;
  totalComments: number;
  comments: RedditComment[];
  extractedCommentCount: number;
  source: ExtractionSource;
}

export interface UserPreferences {
  includeComments: boolean;
  includeLinks: boolean;
  includeImages: boolean;
  customPrompt: string;
  uiLanguage: UiLanguageSetting;
}

export interface LlmEndpointConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface LlmSlotConfig extends LlmEndpointConfig {
  provider: LlmProviderPreset;
}

export interface FallbackLlmConfig extends LlmSlotConfig {
  enabled: boolean;
}

export interface LlmSettings {
  primary: LlmSlotConfig;
  fallback: FallbackLlmConfig;
}

export interface ExtensionSettings extends UserPreferences, LlmSettings {}

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export type ChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export interface SummarizeStartMessage {
  type: 'START';
  post: RedditPostData;
  includeComments: boolean;
  includeLinks: boolean;
  includeImages: boolean;
  customPrompt?: string;
  locale?: UiLocale;
  forceRefresh?: boolean;
  preExtractedLinks?: ExtractedLinkContent[];
}

export type StreamErrorCode =
  | 'MISSING_API_KEY'
  | 'UNAUTHORIZED'
  | 'BAD_REQUEST'
  | 'MODEL_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'ABORTED';

export interface ProgressStep {
  id: string;
  label: string;
  state: 'running' | 'done' | 'error';
}

export type StreamEventMessage =
  | { type: 'STEP'; step: ProgressStep }
  | { type: 'LINKS'; links: ExtractedLinkContent[] }
  | { type: 'RESET' }
  | { type: 'CHUNK'; delta: string }
  | {
      type: 'DONE';
      markdown: string;
      commentCount: number;
      model?: string;
      durationMs?: number;
      usage?: LlmUsage;
    }
  | { type: 'ERROR'; message: string; code: StreamErrorCode };

export type RuntimeControlMessage =
  | { type: 'AUTOSTART_SET'; postId: string }
  | { type: 'AUTOSTART_CONSUME'; postId: string };

export interface AutostartConsumeResponse {
  shouldStart: boolean;
}

export type AiProviderId =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'deepseek'
  | 'openrouter'
  | 'custom';

export type AiErrorCode =
  | 'invalid_key'
  | 'rate_limit'
  | 'quota_exceeded'
  | 'cors_blocked'
  | 'offline'
  | 'network'
  | 'provider_error';

export class AiProviderError extends Error {
  readonly code: AiErrorCode;
  readonly status?: number;

  constructor(code: AiErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'AiProviderError';
    this.code = code;
    this.status = status;
  }
}

export interface AiModelOption {
  id: string;
  label: string;
}

export interface AiCustomProviderConfig {
  name: string;
  baseUrl: string;
  model: string;
}

export interface AiProviderMeta {
  id: AiProviderId;
  label: string;
  defaultBaseUrl: string;
  browserCors: 'direct' | 'blocked' | 'custom';
  supportsModelList: boolean;
  openRouterSuggestedModel?: string;
}

export const AI_PROVIDER_IDS: readonly AiProviderId[] = [
  'anthropic',
  'openai',
  'gemini',
  'deepseek',
  'openrouter',
  'custom',
];

export const AI_PROVIDER_META: Record<AiProviderId, AiProviderMeta> = {
  anthropic: {
    id: 'anthropic',
    label: 'Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    browserCors: 'direct',
    supportsModelList: true,
  },
  openai: {
    id: 'openai',
    label: 'ChatGPT',
    defaultBaseUrl: 'https://api.openai.com/v1',
    browserCors: 'blocked',
    supportsModelList: true,
    openRouterSuggestedModel: 'openai/gpt-6.2-sol',
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    browserCors: 'direct',
    supportsModelList: true,
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    browserCors: 'direct',
    supportsModelList: true,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    browserCors: 'direct',
    supportsModelList: true,
  },
  custom: {
    id: 'custom',
    label: 'Custom',
    defaultBaseUrl: '',
    browserCors: 'custom',
    supportsModelList: true,
  },
};

export const AI_PROVIDER_MODELS: Record<AiProviderId, readonly AiModelOption[]> = {
  anthropic: [
    { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6' },
    { id: 'claude-opus-5-6', label: 'Claude Opus 5.6' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
  ],
  openai: [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
    { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
  ],
  gemini: [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
    { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
  ],
  deepseek: [
    { id: 'deepseek-v4-flash', label: 'DeepSeek V4 Flash' },
    { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
  ],
  openrouter: [
    { id: 'openai/gpt-6.2-sol', label: 'OpenAI: GPT-6.2 Sol' },
    { id: 'openai/gpt-6.3-astra', label: 'OpenAI: GPT-6.3 Astra' },
    { id: 'anthropic/claude-sonnet-5.6', label: 'Anthropic: Claude Sonnet 5.6' },
    { id: 'anthropic/claude-opus-5.6', label: 'Anthropic: Claude Opus 5.6' },
    { id: 'google/gemini-4-hydrogen', label: 'Google: Gemini 4 Hydrogen' },
    { id: 'deepseek/deepseek-v4.1-flash-1214', label: 'DeepSeek: V4.1 Flash' },
  ],
  custom: [],
};

export function getDefaultAiModel(provider: AiProviderId): string {
  return AI_PROVIDER_MODELS[provider][0]?.id ?? '';
}

export interface AiContextAttachment {
  path: string;
  lang: string;
  mode: 'selection' | 'file';
  content: string;
  selectionRange?: { from: number; to: number };
  lineCount: number;
  charCount: number;
}

export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export type AiStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'usage'; usage: AiTokenUsage }
  | { type: 'done' };

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiStreamRequest {
  apiKey: string;
  model: string;
  systemPrompt: string;
  messages: AiChatMessage[];
  baseUrl?: string;
  signal?: AbortSignal;
}

export type AiConnectionTestResult =
  | { ok: true; modelCount?: number }
  | { ok: false; code: AiErrorCode; message?: string };

export interface AiProvider {
  readonly id: AiProviderId;
  streamChat(request: AiStreamRequest): AsyncIterable<AiStreamEvent>;
  listModels?(options: {
    apiKey?: string;
    baseUrl?: string;
    signal?: AbortSignal;
  }): Promise<AiModelOption[]>;
  testConnection(options: {
    apiKey: string;
    model?: string;
    baseUrl?: string;
    signal?: AbortSignal;
  }): Promise<AiConnectionTestResult>;
}

export type AiProviderId = 'anthropic' | 'gemini';

export type AiErrorCode =
  | 'invalid_key'
  | 'rate_limit'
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

export const AI_PROVIDER_MODELS: Record<AiProviderId, readonly AiModelOption[]> = {
  anthropic: [
    { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
    { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
  ],
  gemini: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
};

export function getDefaultAiModel(provider: AiProviderId): string {
  return AI_PROVIDER_MODELS[provider][0]?.id ?? 'claude-sonnet-4-20250514';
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
  signal?: AbortSignal;
}

export interface AiProvider {
  readonly id: AiProviderId;
  streamChat(request: AiStreamRequest): AsyncIterable<AiStreamEvent>;
}

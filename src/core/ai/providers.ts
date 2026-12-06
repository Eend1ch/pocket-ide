import { redactSecrets } from '../security/key-vault';
import {
  AiProviderError,
  type AiProvider,
  type AiProviderId,
  type AiStreamEvent,
  type AiStreamRequest,
  type AiTokenUsage,
} from './types';

interface ParsedSseEvent {
  event?: string;
  data: string;
}

async function* iterateSseStream(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<ParsedSseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const parseBlock = (rawBlock: string): ParsedSseEvent | null => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName: string | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trimStart());
      }
    }
    if (dataLines.length === 0) return null;
    return {
      ...(eventName ? { event: eventName } : {}),
      data: dataLines.join('\n'),
    };
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepMatch: RegExpExecArray | null;
      while ((sepMatch = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const block = buffer.slice(0, sepMatch.index);
        buffer = buffer.slice(sepMatch.index + sepMatch[0].length);
        const parsed = parseBlock(block);
        if (parsed) yield parsed;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseBlock(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

async function mapHttpError(
  response: Response,
  apiKey: string,
): Promise<AiProviderError> {
  const status = response.status;
  let detail = '';
  try {
    const rawText = await response.text();
    detail = redactSecrets(rawText.slice(0, 240), [apiKey]);
  } catch {
    detail = response.statusText;
  }

  if (status === 401 || status === 403) {
    return new AiProviderError(
      'invalid_key',
      detail || 'Invalid or unauthorized API key.',
      status,
    );
  }
  if (status === 429) {
    return new AiProviderError(
      'rate_limit',
      detail || 'Provider rate limit exceeded.',
      status,
    );
  }
  return new AiProviderError(
    'provider_error',
    detail || `Provider request failed (${status}).`,
    status,
  );
}

function mapNetworkError(err: unknown, apiKey: string): AiProviderError {
  if (err instanceof AiProviderError) {
    return err;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new AiProviderError('offline', 'You appear to be offline.');
  }
  const msg = redactSecrets(
    err instanceof Error ? err.message : String(err),
    [apiKey],
  );
  if (/failed to fetch|networkerror|load failed|offline/i.test(msg)) {
    return new AiProviderError('offline', msg || 'Network connection unavailable.');
  }
  return new AiProviderError('network', msg || 'Network request failed.');
}

class AnthropicProvider implements AiProvider {
  readonly id = 'anthropic' as const;

  async *streamChat(request: AiStreamRequest): AsyncIterable<AiStreamEvent> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new AiProviderError('offline', 'You appear to be offline.');
    }

    let response: Response;
    try {
      response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: request.signal,
        headers: {
          'content-type': 'application/json',
          'x-api-key': request.apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: request.model,
          max_tokens: 2048,
          stream: true,
          system: request.systemPrompt,
          messages: request.messages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });
    } catch (err) {
      throw mapNetworkError(err, request.apiKey);
    }

    if (!response.ok) {
      throw await mapHttpError(response, request.apiKey);
    }
    if (!response.body) {
      throw new AiProviderError('provider_error', 'Empty response stream.');
    }

    let inputTokens = 0;
    let outputTokens = 0;

    for await (const sse of iterateSseStream(response.body)) {
      if (sse.data === '[DONE]') break;
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(sse.data) as Record<string, unknown>;
      } catch {
        continue;
      }

      const kind = (payload.type as string | undefined) ?? sse.event;
      if (kind === 'error') {
        const errObj = payload.error as { message?: string } | undefined;
        throw new AiProviderError(
          'provider_error',
          redactSecrets(errObj?.message ?? 'Anthropic stream error.', [request.apiKey]),
        );
      }
      if (kind === 'message_start') {
        const message = payload.message as { usage?: { input_tokens?: number } } | undefined;
        if (typeof message?.usage?.input_tokens === 'number') {
          inputTokens = message.usage.input_tokens;
        }
      } else if (kind === 'content_block_delta') {
        const delta = payload.delta as { type?: string; text?: string } | undefined;
        if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
          yield { type: 'delta', text: delta.text };
        }
      } else if (kind === 'message_delta') {
        const usage = payload.usage as { output_tokens?: number } | undefined;
        if (typeof usage?.output_tokens === 'number') {
          outputTokens = usage.output_tokens;
        }
      }
    }

    const finalUsage: AiTokenUsage = {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    };
    yield { type: 'usage', usage: finalUsage };
    yield { type: 'done' };
  }
}

class GeminiProvider implements AiProvider {
  readonly id = 'gemini' as const;

  async *streamChat(request: AiStreamRequest): AsyncIterable<AiStreamEvent> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new AiProviderError('offline', 'You appear to be offline.');
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model)}:streamGenerateContent?alt=sse`;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        signal: request.signal,
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': request.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: request.systemPrompt }],
          },
          contents: request.messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
        }),
      });
    } catch (err) {
      throw mapNetworkError(err, request.apiKey);
    }

    if (!response.ok) {
      throw await mapHttpError(response, request.apiKey);
    }
    if (!response.body) {
      throw new AiProviderError('provider_error', 'Empty response stream.');
    }

    let inputTokens = 0;
    let outputTokens = 0;

    for await (const sse of iterateSseStream(response.body)) {
      if (sse.data === '[DONE]') break;
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(sse.data) as Record<string, unknown>;
      } catch {
        continue;
      }

      const errObj = payload.error as { message?: string } | undefined;
      if (errObj?.message) {
        throw new AiProviderError(
          'provider_error',
          redactSecrets(errObj.message, [request.apiKey]),
        );
      }

      const candidates = payload.candidates as
        | Array<{ content?: { parts?: Array<{ text?: string }> } }>
        | undefined;
      const parts = candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          if (typeof part.text === 'string' && part.text) {
            yield { type: 'delta', text: part.text };
          }
        }
      }

      const usageMeta = payload.usageMetadata as
        | { promptTokenCount?: number; candidatesTokenCount?: number }
        | undefined;
      if (usageMeta) {
        if (typeof usageMeta.promptTokenCount === 'number') {
          inputTokens = usageMeta.promptTokenCount;
        }
        if (typeof usageMeta.candidatesTokenCount === 'number') {
          outputTokens = usageMeta.candidatesTokenCount;
        }
      }
    }

    const finalUsage: AiTokenUsage = {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
    };
    yield { type: 'usage', usage: finalUsage };
    yield { type: 'done' };
  }
}

export function createAiProvider(id: AiProviderId): AiProvider {
  return id === 'gemini' ? new GeminiProvider() : new AnthropicProvider();
}

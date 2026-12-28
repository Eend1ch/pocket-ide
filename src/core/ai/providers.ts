import { redactSecrets } from '../security/key-vault';
import {
  AI_PROVIDER_META,
  AiProviderError,
  type AiConnectionTestResult,
  type AiModelOption,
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

const PRIORITY_MODEL_RE =
  /^(anthropic\/claude-(sonnet|opus|haiku)-5|openai\/gpt-6|google\/gemini-4|deepseek\/deepseek-v4)/;

export function normalizeHttpsBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AiProviderError('provider_error', 'Enter an HTTPS base URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AiProviderError('provider_error', 'Base URL must be a valid HTTPS address.');
  }
  if (parsed.protocol !== 'https:') {
    throw new AiProviderError('provider_error', 'Base URL must start with https://.');
  }
  const cleanPath = parsed.pathname
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|models)$/, '');
  return `${parsed.origin}${cleanPath}`;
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
    detail = redactSecrets(rawText.slice(0, 260), [apiKey]);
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
  if (
    status === 400 &&
    /API_KEY_INVALID|api key not valid|invalid api key/i.test(detail)
  ) {
    return new AiProviderError(
      'invalid_key',
      detail || 'Invalid API key.',
      status,
    );
  }
  if (status === 402) {
    return new AiProviderError(
      'quota_exceeded',
      detail || 'Account balance or credit limit reached.',
      status,
    );
  }
  if (status === 429) {
    if (/insufficient_quota|exceeded.*quota|credit|balance|billing|payment/i.test(detail)) {
      return new AiProviderError(
        'quota_exceeded',
        detail || 'Account quota or credit limit reached.',
        status,
      );
    }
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
  if (
    err instanceof TypeError ||
    /failed to fetch|load failed|networkerror|cors|cross-origin|access-control/i.test(msg)
  ) {
    return new AiProviderError(
      'cors_blocked',
      msg || 'Blocked by the provider in browsers (CORS).',
    );
  }
  return new AiProviderError('network', msg || 'Network request failed.');
}

function toTestFailure(err: unknown, apiKey: string): AiConnectionTestResult {
  const mapped = mapNetworkError(err, apiKey);
  return { ok: false, code: mapped.code, message: mapped.message };
}

class AnthropicProvider implements AiProvider {
  readonly id = 'anthropic' as const;

  private headers(apiKey: string): Record<string, string> {
    return {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }

  async *streamChat(request: AiStreamRequest): AsyncIterable<AiStreamEvent> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new AiProviderError('offline', 'You appear to be offline.');
    }

    let response: Response;
    try {
      response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: request.signal,
        headers: this.headers(request.apiKey),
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

  async listModels(options: {
    apiKey?: string;
    signal?: AbortSignal;
  }): Promise<AiModelOption[]> {
    if (!options.apiKey) return [];
    const res = await fetch('https://api.anthropic.com/v1/models?limit=50', {
      method: 'GET',
      signal: options.signal,
      headers: this.headers(options.apiKey),
    });
    if (!res.ok) throw await mapHttpError(res, options.apiKey);
    const json = (await res.json()) as {
      data?: Array<{ id?: string; display_name?: string }>;
    };
    return (json.data ?? [])
      .filter((m): m is { id: string; display_name?: string } => typeof m.id === 'string' && m.id.length > 0)
      .map((m) => ({ id: m.id, label: m.display_name || m.id }));
  }

  async testConnection(options: {
    apiKey: string;
    signal?: AbortSignal;
  }): Promise<AiConnectionTestResult> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, code: 'offline' };
    }
    try {
      const res = await fetch('https://api.anthropic.com/v1/models?limit=1', {
        method: 'GET',
        signal: options.signal,
        headers: this.headers(options.apiKey),
      });
      if (!res.ok) return toTestFailure(await mapHttpError(res, options.apiKey), options.apiKey);
      return { ok: true };
    } catch (err) {
      return toTestFailure(err, options.apiKey);
    }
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

  async listModels(options: {
    apiKey?: string;
    signal?: AbortSignal;
  }): Promise<AiModelOption[]> {
    if (!options.apiKey) return [];
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=50',
      {
        method: 'GET',
        signal: options.signal,
        headers: { 'x-goog-api-key': options.apiKey },
      },
    );
    if (!res.ok) throw await mapHttpError(res, options.apiKey);
    const json = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    return (json.models ?? [])
      .filter(
        (m) =>
          typeof m.name === 'string' &&
          (!m.supportedGenerationMethods ||
            m.supportedGenerationMethods.includes('generateContent')),
      )
      .map((m) => {
        const id = m.name!.replace(/^models\//, '');
        return { id, label: m.displayName || id };
      });
  }

  async testConnection(options: {
    apiKey: string;
    signal?: AbortSignal;
  }): Promise<AiConnectionTestResult> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, code: 'offline' };
    }
    try {
      const res = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
        {
          method: 'GET',
          signal: options.signal,
          headers: { 'x-goog-api-key': options.apiKey },
        },
      );
      if (!res.ok) return toTestFailure(await mapHttpError(res, options.apiKey), options.apiKey);
      return { ok: true };
    } catch (err) {
      return toTestFailure(err, options.apiKey);
    }
  }
}

class OpenAiCompatibleProvider implements AiProvider {
  readonly id: AiProviderId;

  constructor(id: Exclude<AiProviderId, 'anthropic' | 'gemini'>) {
    this.id = id;
  }

  private resolveBaseUrl(override?: string): string {
    const raw =
      this.id === 'custom'
        ? override ?? ''
        : override?.trim() || AI_PROVIDER_META[this.id].defaultBaseUrl;
    return normalizeHttpsBaseUrl(raw);
  }

  private headers(apiKey?: string): Record<string, string> {
    const h: Record<string, string> = { 'content-type': 'application/json' };
    if (apiKey) h.authorization = `Bearer ${apiKey}`;
    if (this.id === 'openrouter') h['x-title'] = 'PocketIDE';
    return h;
  }

  async *streamChat(request: AiStreamRequest): AsyncIterable<AiStreamEvent> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new AiProviderError('offline', 'You appear to be offline.');
    }

    const baseUrl = this.resolveBaseUrl(request.baseUrl);
    const body: Record<string, unknown> = {
      model: request.model,
      stream: true,
      messages: [
        ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
        ...request.messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    };
    if (this.id !== 'custom') {
      body.stream_options = { include_usage: true };
    }

    let response: Response;
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: request.signal,
        headers: this.headers(request.apiKey),
        body: JSON.stringify(body),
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
    let totalTokens = 0;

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

      const choices = payload.choices as
        | Array<{ delta?: { content?: string | null } }>
        | undefined;
      const text = choices?.[0]?.delta?.content;
      if (typeof text === 'string' && text) {
        yield { type: 'delta', text };
      }

      const usage = payload.usage as
        | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
        | undefined;
      if (usage) {
        if (typeof usage.prompt_tokens === 'number') inputTokens = usage.prompt_tokens;
        if (typeof usage.completion_tokens === 'number') outputTokens = usage.completion_tokens;
        if (typeof usage.total_tokens === 'number') totalTokens = usage.total_tokens;
      }
    }

    yield {
      type: 'usage',
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: totalTokens || inputTokens + outputTokens,
      },
    };
    yield { type: 'done' };
  }

  async listModels(options: {
    apiKey?: string;
    baseUrl?: string;
    signal?: AbortSignal;
  }): Promise<AiModelOption[]> {
    const baseUrl = this.resolveBaseUrl(options.baseUrl);
    const headers: Record<string, string> = {};
    if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;
    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      signal: options.signal,
      headers,
    });
    if (!res.ok) throw await mapHttpError(res, options.apiKey ?? '');
    const json = (await res.json()) as {
      data?: Array<{ id?: string; name?: string }>;
    };
    const seen = new Set<string>();
    const items: AiModelOption[] = [];
    for (const m of json.data ?? []) {
      if (typeof m.id !== 'string' || !m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      items.push({ id: m.id, label: m.name || m.id });
    }
    if (this.id === 'openrouter') {
      items.sort((a, b) => {
        const ap = PRIORITY_MODEL_RE.test(a.id) ? 0 : 1;
        const bp = PRIORITY_MODEL_RE.test(b.id) ? 0 : 1;
        return ap - bp || a.id.localeCompare(b.id);
      });
      return items.slice(0, 100);
    }
    return items.slice(0, 100);
  }

  async testConnection(options: {
    apiKey: string;
    model?: string;
    baseUrl?: string;
    signal?: AbortSignal;
  }): Promise<AiConnectionTestResult> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, code: 'offline' };
    }
    try {
      const baseUrl = this.resolveBaseUrl(options.baseUrl);
      if (this.id === 'openrouter') {
        const res = await fetch('https://openrouter.ai/api/v1/key', {
          method: 'GET',
          signal: options.signal,
          headers: { authorization: `Bearer ${options.apiKey}` },
        });
        if (!res.ok) return toTestFailure(await mapHttpError(res, options.apiKey), options.apiKey);
        return { ok: true };
      }

      const modelsRes = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        signal: options.signal,
        headers: { authorization: `Bearer ${options.apiKey}` },
      });

      if (this.id === 'openai' && modelsRes.ok) {
        // Probe chat POST too: OpenAI allows GET /v1/models via CORS while blocking POST /v1/chat/completions in browsers.
        const postRes = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          signal: options.signal,
          headers: this.headers(options.apiKey),
          body: JSON.stringify({
            model: options.model || 'gpt-6.2-sol',
            max_completion_tokens: 1,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        });
        if (!postRes.ok) {
          return toTestFailure(await mapHttpError(postRes, options.apiKey), options.apiKey);
        }
        return { ok: true };
      }

      if (this.id === 'custom' && (modelsRes.status === 404 || modelsRes.status === 405)) {
        const postRes = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          signal: options.signal,
          headers: this.headers(options.apiKey),
          body: JSON.stringify({
            model: options.model || 'default',
            max_tokens: 1,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        });
        if (!postRes.ok) {
          return toTestFailure(await mapHttpError(postRes, options.apiKey), options.apiKey);
        }
        return { ok: true };
      }

      if (!modelsRes.ok) {
        return toTestFailure(await mapHttpError(modelsRes, options.apiKey), options.apiKey);
      }

      let modelCount: number | undefined;
      try {
        const json = (await modelsRes.json()) as { data?: unknown[] };
        if (Array.isArray(json.data)) modelCount = json.data.length;
      } catch {
        // Ignore non-JSON model count
      }
      return { ok: true, ...(modelCount !== undefined ? { modelCount } : {}) };
    } catch (err) {
      return toTestFailure(err, options.apiKey);
    }
  }
}

export function createAiProvider(id: AiProviderId): AiProvider {
  if (id === 'anthropic') return new AnthropicProvider();
  if (id === 'gemini') return new GeminiProvider();
  return new OpenAiCompatibleProvider(id);
}

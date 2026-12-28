import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isSpeechRecognitionSupported,
  mapLangToSpeechLocale,
  startVoiceDictation,
} from './speech';

class MockSpeechRecognition {
  static latest: MockSpeechRecognition | null = null;
  static shouldThrowOnStart = false;

  lang = '';
  continuous = true;
  interimResults = true;
  maxAlternatives = 0;
  onresult: ((event: { results?: ArrayLike<{ 0?: { transcript?: string } }> }) => void) | null =
    null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  stopped = false;
  aborted = false;

  constructor() {
    MockSpeechRecognition.latest = this;
  }

  start(): void {
    if (MockSpeechRecognition.shouldThrowOnStart) {
      throw new Error('blocked');
    }
    this.started = true;
  }

  stop(): void {
    this.stopped = true;
    this.onend?.();
  }

  abort(): void {
    this.aborted = true;
  }
}

describe('voice dictation helper', () => {
  afterEach(() => {
    vi.useRealTimers();
    MockSpeechRecognition.latest = null;
    MockSpeechRecognition.shouldThrowOnStart = false;
    delete (globalThis as unknown as Record<string, unknown>).SpeechRecognition;
    delete (globalThis as unknown as Record<string, unknown>).webkitSpeechRecognition;
  });

  it('maps editor/UI languages to BCP-47 speech locales', () => {
    expect(mapLangToSpeechLocale('en')).toBe('en-US');
    expect(mapLangToSpeechLocale('ru')).toBe('ru-RU');
    expect(mapLangToSpeechLocale('uk')).toBe('uk-UA');
    expect(mapLangToSpeechLocale('fr')).toBe('en-US');
  });

  it('falls back immediately when SpeechRecognition is missing', () => {
    expect(isSpeechRecognitionSupported()).toBe(false);
    const onFallback = vi.fn();
    startVoiceDictation({
      lang: 'ru',
      onText: vi.fn(),
      onFallback,
    });
    expect(onFallback).toHaveBeenCalledWith('unsupported');
  });

  it('falls back after 3 seconds of silence and clears timer on non-empty result', () => {
    vi.useFakeTimers();
    (globalThis as unknown as Record<string, unknown>).webkitSpeechRecognition =
      MockSpeechRecognition;
    expect(isSpeechRecognitionSupported()).toBe(true);

    const onFallbackTimeout = vi.fn();
    const onListening = vi.fn();
    startVoiceDictation({
      lang: 'uk',
      onText: vi.fn(),
      onListeningChange: onListening,
      onFallback: onFallbackTimeout,
    });
    expect(MockSpeechRecognition.latest?.lang).toBe('uk-UA');
    expect(onListening).toHaveBeenCalledWith(true);

    vi.advanceTimersByTime(3000);
    expect(onFallbackTimeout).toHaveBeenCalledWith('timeout');
    expect(onListening).toHaveBeenLastCalledWith(false);

    // Non-empty result clears timeout and emits text
    const onText = vi.fn();
    const onFallback2 = vi.fn();
    startVoiceDictation({
      lang: 'en',
      onText,
      onFallback: onFallback2,
    });
    MockSpeechRecognition.latest?.onresult?.({
      results: [{ 0: { transcript: 'hello world' } }],
    });
    vi.advanceTimersByTime(4000);
    expect(onText).toHaveBeenCalledWith('hello world');
    expect(onFallback2).not.toHaveBeenCalled();
  });

  it('falls back on error, start throw, or empty onend, and respects manual stop', () => {
    (globalThis as unknown as Record<string, unknown>).SpeechRecognition =
      MockSpeechRecognition;

    const onFallbackErr = vi.fn();
    startVoiceDictation({ lang: 'en', onText: vi.fn(), onFallback: onFallbackErr });
    MockSpeechRecognition.latest?.onerror?.({ error: 'not-allowed' });
    expect(onFallbackErr).toHaveBeenCalledWith('error');

    MockSpeechRecognition.shouldThrowOnStart = true;
    const onFallbackThrow = vi.fn();
    startVoiceDictation({ lang: 'en', onText: vi.fn(), onFallback: onFallbackThrow });
    expect(onFallbackThrow).toHaveBeenCalledWith('error');

    MockSpeechRecognition.shouldThrowOnStart = false;
    const onFallbackEmptyEnd = vi.fn();
    startVoiceDictation({ lang: 'en', onText: vi.fn(), onFallback: onFallbackEmptyEnd });
    MockSpeechRecognition.latest?.onend?.();
    expect(onFallbackEmptyEnd).toHaveBeenCalledWith('timeout');

    const onFallbackStop = vi.fn();
    const handle = startVoiceDictation({
      lang: 'en',
      onText: vi.fn(),
      onFallback: onFallbackStop,
    });
    handle.stop();
    expect(onFallbackStop).not.toHaveBeenCalled();
  });
});

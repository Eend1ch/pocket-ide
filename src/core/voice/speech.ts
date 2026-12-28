export type VoiceFallbackReason = 'unsupported' | 'timeout' | 'error';

export interface VoiceDictationOptions {
  lang: string;
  silenceTimeoutMs?: number;
  onText: (text: string) => void;
  onListeningChange?: (listening: boolean) => void;
  onFallback: (reason: VoiceFallbackReason) => void;
}

export interface VoiceDictationHandle {
  stop: () => void;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  0?: { transcript?: string };
}

interface SpeechRecognitionEventLike {
  results?: ArrayLike<SpeechRecognitionResultLike>;
  resultIndex?: number;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort?(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const host = globalThis as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return host.SpeechRecognition ?? host.webkitSpeechRecognition ?? null;
}

export function mapLangToSpeechLocale(lang: string): string {
  const lower = lang.trim().toLowerCase();
  if (lower.startsWith('ru')) return 'ru-RU';
  if (lower.startsWith('uk')) return 'uk-UA';
  return 'en-US';
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function startVoiceDictation(
  options: VoiceDictationOptions,
): VoiceDictationHandle {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    options.onFallback('unsupported');
    return { stop() {} };
  }

  let recognition: SpeechRecognitionLike;
  try {
    recognition = new Ctor();
  } catch {
    options.onFallback('unsupported');
    return { stop() {} };
  }

  const silenceTimeoutMs = options.silenceTimeoutMs ?? 3000;
  let finished = false;
  let stoppedManually = false;
  let gotText = false;
  let silenceTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = (): void => {
    if (silenceTimer !== null) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  };

  const cleanup = (): void => {
    clearTimer();
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  };

  const fail = (reason: VoiceFallbackReason): void => {
    if (finished) return;
    finished = true;
    cleanup();
    try {
      recognition.abort?.();
    } catch {
      try {
        recognition.stop();
      } catch {
        // Ignore teardown errors.
      }
    }
    options.onListeningChange?.(false);
    options.onFallback(reason);
  };

  recognition.lang = mapLangToSpeechLocale(options.lang);
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event: SpeechRecognitionEventLike) => {
    if (finished || stoppedManually || !event.results) return;
    const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
    const parts: string[] = [];
    for (let i = startIdx; i < event.results.length; i += 1) {
      const transcript = event.results[i]?.[0]?.transcript?.trim();
      if (transcript) parts.push(transcript);
    }
    const text = parts.join(' ').trim();
    if (!text) return;
    gotText = true;
    clearTimer();
    options.onText(text);
  };

  recognition.onerror = () => {
    if (stoppedManually) return;
    fail('error');
  };

  recognition.onend = () => {
    if (finished) return;
    finished = true;
    cleanup();
    options.onListeningChange?.(false);
    if (!stoppedManually && !gotText) {
      options.onFallback('timeout');
    }
  };

  silenceTimer = setTimeout(() => {
    if (!gotText && !stoppedManually) {
      fail('timeout');
    }
  }, silenceTimeoutMs);

  try {
    recognition.start();
    options.onListeningChange?.(true);
  } catch {
    fail('error');
    return { stop() {} };
  }

  return {
    stop() {
      if (finished) return;
      stoppedManually = true;
      finished = true;
      cleanup();
      try {
        recognition.stop();
      } catch {
        // Ignore teardown errors.
      }
      options.onListeningChange?.(false);
    },
  };
}

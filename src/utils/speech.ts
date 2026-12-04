import { GeminiTtsVoice } from '../types/learning';
import { loadUserSettings } from './levelSettings';
import { getCachedTtsClip, saveCachedTtsClip } from './ttsCache';
import { callUserGeminiTts, getUserGeminiApiKey } from './userGemini';

export interface SpeakOptions {
  rate?: number;
  voice?: GeminiTtsVoice;
  forceGemini?: boolean;
  onLoadingChange?: (loading: boolean) => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

export interface SpeakSequenceOptions extends SpeakOptions {
  onSentenceStart?: (index: number) => void;
}

const ACTIVE_TTS_MODEL_STORAGE_KEY = 'masar_tts_active_model_v1';
const TEMPORARY_FALLBACK_NOTICE_AR =
  'بنستخدم صوت الجهاز مؤقتاً لأن صوت Gemini غير متاح حالياً';

let activePlaybackSessionId = 0;
let activeAudioElement: HTMLAudioElement | null = null;
let activeAudioObjectUrl: string | null = null;
let activeAbortController: AbortController | null = null;
let cachedActiveTtsModel: string | null = null;

// Global subtle fallback notice subscription (for App-level banner/toast)
type FallbackNoticeListener = (message: string | null) => void;
const fallbackNoticeListeners = new Set<FallbackNoticeListener>();
let currentFallbackNotice: string | null = null;
let fallbackNoticeTimer: number | null = null;

function readStoredActiveTtsModel(): string | null {
  if (cachedActiveTtsModel) return cachedActiveTtsModel;
  if (typeof window === 'undefined') return null;
  try {
    const saved = window.localStorage.getItem(ACTIVE_TTS_MODEL_STORAGE_KEY)?.trim();
    if (saved) {
      cachedActiveTtsModel = saved;
      return saved;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function rememberActiveTtsModel(model: string): void {
  const cleaned = model.trim();
  if (!cleaned) return;
  cachedActiveTtsModel = cleaned;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ACTIVE_TTS_MODEL_STORAGE_KEY, cleaned);
    } catch {
      // Ignore storage write errors
    }
  }
}

export function getLastVerifiedTtsModel(): string | null {
  return readStoredActiveTtsModel();
}

function setFallbackNotice(message: string | null): void {
  if (typeof window !== 'undefined' && fallbackNoticeTimer !== null) {
    window.clearTimeout(fallbackNoticeTimer);
    fallbackNoticeTimer = null;
  }
  currentFallbackNotice = message;
  fallbackNoticeListeners.forEach((listener) => listener(message));

  if (message && typeof window !== 'undefined') {
    fallbackNoticeTimer = window.setTimeout(() => {
      currentFallbackNotice = null;
      fallbackNoticeTimer = null;
      fallbackNoticeListeners.forEach((listener) => listener(null));
    }, 6500);
  }
}

export function dismissTtsFallbackNotice(): void {
  setFallbackNotice(null);
}

export function subscribeTtsFallbackNotice(listener: FallbackNoticeListener): () => void {
  fallbackNoticeListeners.add(listener);
  listener(currentFallbackNotice);
  return () => {
    fallbackNoticeListeners.delete(listener);
  };
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

function pickEnglishVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const preferred =
    voices.find((v) => v.lang === 'en-US' && /google|samantha|aria|natural|jenny/i.test(v.name)) ||
    voices.find((v) => v.lang === 'en-US') ||
    voices.find((v) => v.lang.startsWith('en-GB')) ||
    voices.find((v) => v.lang.startsWith('en'));

  return preferred ?? null;
}

function cleanupAudioElement(): void {
  if (activeAudioElement) {
    try {
      activeAudioElement.onplay = null;
      activeAudioElement.onended = null;
      activeAudioElement.onerror = null;
      activeAudioElement.pause();
      activeAudioElement.removeAttribute('src');
      activeAudioElement.load();
    } catch {
      // Ignore cleanup errors
    }
    activeAudioElement = null;
  }
  if (activeAudioObjectUrl) {
    try {
      URL.revokeObjectURL(activeAudioObjectUrl);
    } catch {
      // Ignore revoke errors
    }
    activeAudioObjectUrl = null;
  }
}

export function stopSpeaking(): void {
  activePlaybackSessionId += 1;
  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {
      // Ignore abort errors
    }
    activeAbortController = null;
  }
  cleanupAudioElement();
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis cancel errors
    }
  }
}

function splitLongTextIntoShortClips(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= 240) return [cleaned];

  const protectedText = cleaned.replace(
    /\b(Mr|Mrs|Ms|Dr|Prof|St|e\.g|i\.e)\./gi,
    '$1<DOT>'
  );
  const parts = protectedText
    .split(/(?<=[.!?])\s+/)
    .map((p) => p.replace(/<DOT>/g, '.').trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : [cleaned];
}

function playWithDeviceVoiceAsync(
  text: string,
  rate: number,
  sessionId: number,
  onStart?: () => void
): Promise<boolean> {
  return new Promise((resolve) => {
    if (sessionId !== activePlaybackSessionId) {
      resolve(false);
      return;
    }
    if (!isSpeechSynthesisSupported() || !text.trim()) {
      resolve(false);
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = rate;
      utterance.pitch = 1;

      const voice = pickEnglishVoice();
      if (voice) {
        utterance.voice = voice;
      }

      utterance.onstart = () => {
        if (sessionId === activePlaybackSessionId) {
          onStart?.();
        }
      };
      utterance.onend = () => resolve(sessionId === activePlaybackSessionId);
      utterance.onerror = () => resolve(false);

      window.speechSynthesis.speak(utterance);
    } catch {
      resolve(false);
    }
  });
}

async function fetchOrLoadGeminiClip(
  text: string,
  voice: GeminiTtsVoice,
  signal: AbortSignal
): Promise<{ blob: Blob; mimeType: string; model: string; fromCache: boolean }> {
  const preferredModel = readStoredActiveTtsModel();

  // 1. Check IndexedDB on-device cache FIRST (zero API call on replay!)
  const cached = await getCachedTtsClip(text, voice, preferredModel);
  if (cached && cached.blob.size > 0) {
    if (cached.model) {
      rememberActiveTtsModel(cached.model);
    }
    return {
      blob: cached.blob,
      mimeType: cached.mimeType,
      model: cached.model,
      fromCache: true,
    };
  }

  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // 2. Branch: user's own Gemini key (browser direct) vs server /api/tts
  const userApiKey = getUserGeminiApiKey();
  let blob: Blob;
  let mimeType: string;
  let model: string;

  if (userApiKey) {
    const result = await callUserGeminiTts({
      apiKey: userApiKey,
      text,
      voice,
      signal,
    });
    blob = result.blob;
    mimeType = result.mimeType;
    model = result.model;
  } else {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice }),
      signal,
    });

    if (!res.ok) {
      throw new Error(`TTS server HTTP ${res.status}`);
    }

    const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
    if (!contentType.startsWith('audio/')) {
      throw new Error('Unexpected non-audio TTS response');
    }

    blob = await res.blob();
    if (blob.size === 0) {
      throw new Error('Empty TTS audio blob');
    }
    mimeType = contentType.split(';')[0].trim() || 'audio/wav';
    model = res.headers.get('X-TTS-Model')?.trim() || preferredModel || 'gemini-tts';
  }

  rememberActiveTtsModel(model);

  // 3. Persist to IndexedDB cache asynchronously (non-blocking for instant playback)
  void saveCachedTtsClip({
    text,
    voice,
    model,
    blob,
    mimeType,
  });

  return { blob, mimeType, model, fromCache: false };
}

function playAudioBlobAsync(
  blob: Blob,
  rate: number,
  sessionId: number,
  onStart?: () => void
): Promise<boolean> {
  return new Promise((resolve) => {
    if (sessionId !== activePlaybackSessionId) {
      resolve(false);
      return;
    }

    cleanupAudioElement();
    const objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    activeAudioObjectUrl = objectUrl;
    activeAudioElement = audio;

    // Preserve natural Gemini cadence near 1.0 while honoring slow mode (e.g. 0.68) and A1 pace (0.88)
    const effectiveRate =
      rate < 0.92 || rate > 1.02 ? Math.max(0.55, Math.min(1.5, rate)) : 1.0;
    audio.playbackRate = effectiveRate;

    let started = false;
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (activeAudioElement === audio) {
        cleanupAudioElement();
      } else {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // Ignore
        }
      }
      resolve(ok);
    };

    audio.onplay = () => {
      if (!started && sessionId === activePlaybackSessionId) {
        started = true;
        onStart?.();
      }
    };

    audio.onended = () => {
      finish(sessionId === activePlaybackSessionId);
    };

    audio.onerror = () => {
      finish(false);
    };

    audio
      .play()
      .then(() => {
        // Ensure playbackRate sticks on mobile Safari/Chrome after play() begins
        if (activeAudioElement === audio) {
          audio.playbackRate = effectiveRate;
        }
        if (!started && sessionId === activePlaybackSessionId) {
          started = true;
          onStart?.();
        }
      })
      .catch(() => {
        finish(false);
      });
  });
}

/**
 * Plays an ordered list of short English sentences/clips one by one.
 * Uses Gemini TTS + IndexedDB cache (prefetching the next sentence for smooth transitions),
 * and falls back automatically to device speechSynthesis with a subtle notice if Gemini fails.
 */
export function speakEnglishSequence(
  sentences: string[],
  options: SpeakSequenceOptions = {}
): boolean {
  const cleanedList = sentences
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (cleanedList.length === 0) {
    options.onError?.();
    return false;
  }

  stopSpeaking();
  const sessionId = activePlaybackSessionId;
  const controller = new AbortController();
  activeAbortController = controller;

  const settings = loadUserSettings();
  const useGemini = options.forceGemini ?? settings.geminiTtsEnabled;
  const voice: GeminiTtsVoice = options.voice ?? settings.geminiTtsVoice;
  const rate = options.rate ?? 0.95;

  void (async () => {
    let hasTriggeredStart = false;
    let prefetchedNext: Promise<{
      blob: Blob;
      mimeType: string;
      model: string;
      fromCache: boolean;
    }> | null = null;
    let prefetchedIndex = -1;

    try {
      for (let i = 0; i < cleanedList.length; i += 1) {
        if (sessionId !== activePlaybackSessionId) return;

        const clipText = cleanedList[i];
        let playedOk = false;

        if (useGemini) {
          try {
            const clipPromise =
              prefetchedNext && prefetchedIndex === i
                ? prefetchedNext
                : fetchOrLoadGeminiClip(clipText, voice, controller.signal);

            if (!prefetchedNext || prefetchedIndex !== i) {
              options.onLoadingChange?.(true);
            }

            const clip = await clipPromise;
            options.onLoadingChange?.(false);

            if (sessionId !== activePlaybackSessionId) return;

            // Clear any earlier temporary fallback notice once Gemini succeeds
            if (currentFallbackNotice) {
              setFallbackNotice(null);
            }

            // Start prefetching the next sentence quietly while this one plays
            if (i + 1 < cleanedList.length) {
              prefetchedIndex = i + 1;
              prefetchedNext = fetchOrLoadGeminiClip(
                cleanedList[i + 1],
                voice,
                controller.signal
              ).catch(() => {
                prefetchedIndex = -1;
                return Promise.reject(new Error('prefetch_failed'));
              });
            } else {
              prefetchedNext = null;
              prefetchedIndex = -1;
            }

            options.onSentenceStart?.(i);
            playedOk = await playAudioBlobAsync(clip.blob, rate, sessionId, () => {
              if (!hasTriggeredStart) {
                hasTriggeredStart = true;
                options.onStart?.();
              }
            });
          } catch (err) {
            options.onLoadingChange?.(false);
            if (controller.signal.aborted || sessionId !== activePlaybackSessionId) {
              return;
            }
            // Gemini TTS failed after retries -> automatic fallback to device voice + subtle note
            void err;
            setFallbackNotice(TEMPORARY_FALLBACK_NOTICE_AR);
            options.onSentenceStart?.(i);
            playedOk = await playWithDeviceVoiceAsync(clipText, rate, sessionId, () => {
              if (!hasTriggeredStart) {
                hasTriggeredStart = true;
                options.onStart?.();
              }
            });
          }
        } else {
          // User toggled Gemini voice OFF -> use device speechSynthesis directly (no warning note)
          options.onSentenceStart?.(i);
          playedOk = await playWithDeviceVoiceAsync(clipText, rate, sessionId, () => {
            if (!hasTriggeredStart) {
              hasTriggeredStart = true;
              options.onStart?.();
            }
          });
        }

        if (sessionId !== activePlaybackSessionId) return;

        if (!playedOk && useGemini) {
          // If HTML Audio playback failed unexpectedly, fall back to device voice once
          setFallbackNotice(TEMPORARY_FALLBACK_NOTICE_AR);
          playedOk = await playWithDeviceVoiceAsync(clipText, rate, sessionId, () => {
            if (!hasTriggeredStart) {
              hasTriggeredStart = true;
              options.onStart?.();
            }
          });
        }

        if (!playedOk && sessionId === activePlaybackSessionId) {
          options.onError?.();
          return;
        }
      }

      if (sessionId === activePlaybackSessionId) {
        options.onEnd?.();
      }
    } finally {
      options.onLoadingChange?.(false);
      if (activeAbortController === controller) {
        activeAbortController = null;
      }
    }
  })();

  return true;
}

export function speakEnglish(text: string, options: SpeakOptions = {}): boolean {
  const clips = splitLongTextIntoShortClips(text);
  if (clips.length === 0) {
    options.onError?.();
    return false;
  }
  return speakEnglishSequence(clips, options);
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

export interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface RecognizerCallbacks {
  onInterim?: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (errorCode: string) => void;
  onEnd: () => void;
}

export function startEnglishRecognition(
  callbacks: RecognizerCallbacks
): SpeechRecognitionInstance | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError('not-supported');
    return null;
  }

  try {
    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let finalTranscript = '';

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const piece = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalTranscript += ` ${piece}`;
        } else {
          interim += piece;
        }
      }

      if (interim.trim()) {
        callbacks.onInterim?.(interim.trim());
      }
      if (finalTranscript.trim()) {
        callbacks.onFinal(finalTranscript.trim());
      }
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      callbacks.onError(event.error || 'unknown');
    };

    recognition.onend = () => {
      callbacks.onEnd();
    };

    recognition.start();
    return recognition;
  } catch {
    callbacks.onError('start-failed');
    return null;
  }
}

const CONTRACTION_MAP: Record<string, string> = {
  "i'm": 'i am',
  "you're": 'you are',
  "he's": 'he is',
  "she's": 'she is',
  "it's": 'it is',
  "we're": 'we are',
  "they're": 'they are',
  "i've": 'i have',
  "don't": 'do not',
  "doesn't": 'does not',
  "can't": 'cannot',
  "won't": 'will not',
  "i'd": 'i would',
  "let's": 'let us',
  "that's": 'that is',
  "what's": 'what is',
};

export function normalizeEnglish(text: string): string {
  let cleaned = text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const [shortForm, expanded] of Object.entries(CONTRACTION_MAP)) {
    const pattern = new RegExp(`\\b${shortForm.replace("'", "\\'")}\\b`, 'g');
    cleaned = cleaned.replace(pattern, expanded);
  }

  return cleaned.replace(/'/g, '').replace(/\s+/g, ' ').trim();
}

export interface SpeechEvaluation {
  scorePercent: number;
  passed: boolean;
  wordResults: { word: string; matched: boolean }[];
}

export function evaluateSpokenPhrase(expected: string, spoken: string): SpeechEvaluation {
  const rawExpectedWords = expected.trim().split(/\s+/);
  const spokenTokens = new Set(normalizeEnglish(spoken).split(' ').filter(Boolean));

  const wordResults = rawExpectedWords.map((displayWord) => {
    const normalizedPieces = normalizeEnglish(displayWord).split(' ').filter(Boolean);
    const matched =
      normalizedPieces.length > 0 &&
      normalizedPieces.every((piece) => spokenTokens.has(piece));
    return { word: displayWord, matched };
  });

  const matchedCount = wordResults.filter((item) => item.matched).length;
  const scorePercent =
    wordResults.length > 0 ? Math.round((matchedCount / wordResults.length) * 100) : 0;

  return {
    scorePercent,
    passed: scorePercent >= 70,
    wordResults,
  };
}

export function evaluateWrittenAnswer(
  userInput: string,
  modelAnswer: string,
  acceptedAnswers: string[] = []
): { isCorrect: boolean; similarity: number } {
  const normalizedUser = normalizeEnglish(userInput);
  if (!normalizedUser) {
    return { isCorrect: false, similarity: 0 };
  }

  const candidates = [modelAnswer, ...acceptedAnswers].map(normalizeEnglish);
  if (candidates.includes(normalizedUser)) {
    return { isCorrect: true, similarity: 100 };
  }

  const targetWords = candidates[0].split(' ').filter(Boolean);
  const userWords = new Set(normalizedUser.split(' ').filter(Boolean));
  const overlap = targetWords.filter((w) => userWords.has(w)).length;
  const similarity =
    targetWords.length > 0 ? Math.round((overlap / targetWords.length) * 100) : 0;

  return {
    isCorrect: similarity >= 85 && Math.abs(targetWords.length - userWords.size) <= 1,
    similarity,
  };
}

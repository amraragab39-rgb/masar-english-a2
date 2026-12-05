import { GeminiTtsVoice } from '../types/learning';
import { loadUserSettings } from './levelSettings';
import {
  buildTtsVoiceTextKey,
  getCachedTtsClip,
  normalizeTtsCacheText,
  saveCachedTtsClip,
} from './ttsCache';
import { callUserGeminiTts, getUserGeminiApiKey } from './userGemini';

export interface SpeakOptions {
  rate?: number;
  voice?: GeminiTtsVoice;
  forceGemini?: boolean;
  loop?: boolean;
  onSessionStart?: (sessionId: number) => void;
  onLoadingChange?: (loading: boolean) => void;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

export interface SpeakSequenceOptions extends SpeakOptions {
  onSentenceStart?: (index: number) => void;
}

interface GeminiClipResult {
  blob: Blob;
  mimeType: string;
  model: string;
  fromCache: boolean;
}

const ACTIVE_TTS_MODEL_STORAGE_KEY = 'masar_tts_active_model_v1';
const TEMPORARY_FALLBACK_NOTICE_AR =
  'بنستخدم صوت الجهاز مؤقتاً لأن صوت Gemini غير متاح حالياً';
const NO_KEY_FALLBACK_NOTICE_AR =
  'بنستخدم صوت الجهاز حالياً — أضف مفتاح Gemini المجاني من الإعدادات لتفعيل الصوت شبه البشري';

const MAX_MEMORY_TTS_CLIPS = 45;
const DEFAULT_PREFETCH_MAX_ITEMS = 20;
const DEFAULT_PREFETCH_CONCURRENCY = 2;

let activePlaybackSessionId = 0;
let activeAudioElement: HTMLAudioElement | null = null;
let activeAudioObjectUrl: string | null = null;
let activeAbortController: AbortController | null = null;
let cachedActiveTtsModel: string | null = null;

// Fast in-memory LRU cache for recently fetched/prefetched Gemini audio clips
const memoryClipCache = new Map<string, { blob: Blob; mimeType: string; model: string }>();

// Deduplicate in-flight Gemini TTS network requests by (voice + normalized text)
interface InFlightFetchEntry {
  promise: Promise<GeminiClipResult>;
  controller: AbortController;
  refCount: number;
}
const inFlightGeminiFetches = new Map<string, InFlightFetchEntry>();

// User-priority gate: pause background prefetch workers while a user-initiated TTS fetch is active
let userFetchInFlightCount = 0;
const userPriorityWaiters = new Set<() => void>();

// Global playback-session listeners (so active play/loop buttons reset immediately on stop or switch)
type PlaybackSessionListener = (sessionId: number) => void;
const playbackSessionListeners = new Set<PlaybackSessionListener>();

// Global subtle fallback notice subscription (for App-level banner/toast)
type FallbackNoticeListener = (message: string | null) => void;
const fallbackNoticeListeners = new Set<FallbackNoticeListener>();
let currentFallbackNotice: string | null = null;
let fallbackNoticeTimer: number | null = null;

function rememberMemoryClip(
  voiceTextKey: string,
  clip: { blob: Blob; mimeType: string; model: string }
): void {
  if (memoryClipCache.has(voiceTextKey)) {
    memoryClipCache.delete(voiceTextKey);
  }
  memoryClipCache.set(voiceTextKey, clip);
  while (memoryClipCache.size > MAX_MEMORY_TTS_CLIPS) {
    const oldestKey = memoryClipCache.keys().next().value;
    if (!oldestKey) break;
    memoryClipCache.delete(oldestKey);
  }
}

function getMemoryClip(
  voiceTextKey: string
): { blob: Blob; mimeType: string; model: string } | null {
  const found = memoryClipCache.get(voiceTextKey);
  if (!found) return null;
  // Refresh LRU recency
  memoryClipCache.delete(voiceTextKey);
  memoryClipCache.set(voiceTextKey, found);
  return found;
}

function notifyUserPriorityWaiters(): void {
  if (userFetchInFlightCount > 0) return;
  const waiters = Array.from(userPriorityWaiters);
  userPriorityWaiters.clear();
  waiters.forEach((fn) => fn());
}

function waitForUserIdle(signal?: AbortSignal): Promise<void> {
  if (userFetchInFlightCount <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onResume = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => {
      userPriorityWaiters.delete(onResume);
      resolve();
    };
    userPriorityWaiters.add(onResume);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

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

export function getActivePlaybackSessionId(): number {
  return activePlaybackSessionId;
}

export function subscribePlaybackSession(listener: PlaybackSessionListener): () => void {
  playbackSessionListeners.add(listener);
  return () => {
    playbackSessionListeners.delete(listener);
  };
}

function notifyPlaybackSessionListeners(): void {
  const current = activePlaybackSessionId;
  playbackSessionListeners.forEach((listener) => {
    try {
      listener(current);
    } catch {
      // Ignore listener errors
    }
  });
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
  notifyPlaybackSessionListeners();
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

      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      utterance.onstart = () => {
        if (sessionId === activePlaybackSessionId) {
          onStart?.();
        }
      };
      utterance.onend = () => finish(sessionId === activePlaybackSessionId);
      utterance.onerror = () => finish(false);

      window.speechSynthesis.speak(utterance);
    } catch {
      resolve(false);
    }
  });
}

function attachToPromiseWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  onCallerAbort: () => void
): Promise<T> {
  if (signal.aborted) {
    onCallerAbort();
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }

  return new Promise<T>((resolve, reject) => {
    const handleAbort = () => {
      onCallerAbort();
      reject(new DOMException('Aborted', 'AbortError'));
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    promise.then(
      (value) => {
        signal.removeEventListener('abort', handleAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', handleAbort);
        reject(err);
      }
    );
  });
}

async function fetchOrLoadGeminiClip(
  text: string,
  voice: GeminiTtsVoice,
  signal: AbortSignal,
  priority: 'user' | 'prefetch' = 'user'
): Promise<GeminiClipResult> {
  const normText = normalizeTtsCacheText(text);
  const voiceTextKey = buildTtsVoiceTextKey(normText, voice);

  // 0. Check fast in-memory clip cache first (instant replay for prefetched/recent items)
  const memCached = getMemoryClip(voiceTextKey);
  if (memCached && memCached.blob.size > 0) {
    return {
      blob: memCached.blob,
      mimeType: memCached.mimeType,
      model: memCached.model,
      fromCache: true,
    };
  }

  const preferredModel = readStoredActiveTtsModel();

  // 1. Check IndexedDB on-device cache FIRST (zero API call on replay!)
  const cached = await getCachedTtsClip(normText, voice, preferredModel);
  if (cached && cached.blob.size > 0) {
    if (cached.model) {
      rememberActiveTtsModel(cached.model);
    }
    rememberMemoryClip(voiceTextKey, {
      blob: cached.blob,
      mimeType: cached.mimeType,
      model: cached.model,
    });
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

  // 2. If another caller (prefetch or tap) is already fetching this exact clip, join it!
  const existing = inFlightGeminiFetches.get(voiceTextKey);
  if (existing) {
    existing.refCount += 1;
    let released = false;
    const releaseRef = () => {
      if (released) return;
      released = true;
      existing.refCount -= 1;
      if (existing.refCount <= 0) {
        existing.controller.abort();
      }
    };

    if (priority === 'user') {
      userFetchInFlightCount += 1;
    }

    try {
      const result = await attachToPromiseWithSignal(existing.promise, signal, releaseRef);
      return result;
    } finally {
      if (priority === 'user') {
        userFetchInFlightCount = Math.max(0, userFetchInFlightCount - 1);
        notifyUserPriorityWaiters();
      }
    }
  }

  // 3. BYOK-only: call Google Gemini TTS directly with the visitor's own API key
  const userApiKey = getUserGeminiApiKey();
  if (!userApiKey) {
    throw new Error('PERSONAL_KEY_REQUIRED');
  }

  const fetchController = new AbortController();
  const networkPromise: Promise<GeminiClipResult> = (async () => {
    const result = await callUserGeminiTts({
      apiKey: userApiKey,
      text: normText,
      voice,
      signal: fetchController.signal,
    });
    const blob = result.blob;
    const mimeType = result.mimeType;
    const model = result.model;

    rememberActiveTtsModel(model);
    rememberMemoryClip(voiceTextKey, { blob, mimeType, model });

    // Persist to IndexedDB cache asynchronously (non-blocking for instant playback)
    void saveCachedTtsClip({
      text: normText,
      voice,
      model,
      blob,
      mimeType,
    });

    return { blob, mimeType, model, fromCache: false };
  })().finally(() => {
    if (inFlightGeminiFetches.get(voiceTextKey)?.controller === fetchController) {
      inFlightGeminiFetches.delete(voiceTextKey);
    }
  });

  const entry: InFlightFetchEntry = {
    promise: networkPromise,
    controller: fetchController,
    refCount: 1,
  };
  inFlightGeminiFetches.set(voiceTextKey, entry);

  let released = false;
  const releaseRef = () => {
    if (released) return;
    released = true;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.controller.abort();
    }
  };

  if (priority === 'user') {
    userFetchInFlightCount += 1;
  }

  try {
    return await attachToPromiseWithSignal(networkPromise, signal, releaseRef);
  } finally {
    if (priority === 'user') {
      userFetchInFlightCount = Math.max(0, userFetchInFlightCount - 1);
      notifyUserPriorityWaiters();
    }
  }
}

/**
 * Background TTS prefetch for visible playable items on a screen.
 * - Runs ONLY when Gemini TTS is enabled AND a personal Gemini API key is saved.
 * - Prefetches at most `maxItems` (default 20) items with at most `concurrency` (default 2) in flight.
 * - Skips any item already cached in memory or IndexedDB.
 * - Yields to user-initiated TTS taps so prefetching never slows down or blocks the user.
 * - Returns a cancel function that immediately stops prefetching on unmount / navigation.
 */
export function prefetchEnglishTtsItems(
  texts: string[],
  options: { maxItems?: number; concurrency?: number; signal?: AbortSignal } = {}
): () => void {
  if (typeof window === 'undefined' || texts.length === 0) {
    return () => {};
  }

  const settings = loadUserSettings();
  if (!settings.geminiTtsEnabled || !getUserGeminiApiKey()) {
    return () => {};
  }

  const voice = settings.geminiTtsVoice;
  const maxItems = Math.max(1, Math.min(DEFAULT_PREFETCH_MAX_ITEMS, options.maxItems ?? DEFAULT_PREFETCH_MAX_ITEMS));
  const concurrency = Math.max(
    1,
    Math.min(DEFAULT_PREFETCH_CONCURRENCY, options.concurrency ?? DEFAULT_PREFETCH_CONCURRENCY)
  );

  // Normalize, expand long items the same way speakEnglish does, deduplicate, and cap at 20
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const raw of texts) {
    if (queue.length >= maxItems) break;
    const clips = splitLongTextIntoShortClips(raw);
    for (const clip of clips) {
      if (queue.length >= maxItems) break;
      const key = buildTtsVoiceTextKey(clip, voice);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push(clip);
      }
    }
  }

  if (queue.length === 0) {
    return () => {};
  }

  const controller = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      return () => {};
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let cursor = 0;
  let stopQueue = false;

  const runWorker = async () => {
    while (!stopQueue && !controller.signal.aborted) {
      const idx = cursor;
      cursor += 1;
      if (idx >= queue.length) break;

      const clipText = queue[idx];
      const currentSettings = loadUserSettings();
      if (!currentSettings.geminiTtsEnabled || !getUserGeminiApiKey()) {
        stopQueue = true;
        break;
      }

      const activeVoice = currentSettings.geminiTtsVoice;
      const voiceTextKey = buildTtsVoiceTextKey(clipText, activeVoice);

      // Fast skip if already in memory cache
      if (memoryClipCache.has(voiceTextKey)) {
        continue;
      }

      // Skip if already stored in IndexedDB (without invoking API)
      const preferredModel = readStoredActiveTtsModel();
      const cached = await getCachedTtsClip(clipText, activeVoice, preferredModel);
      if (controller.signal.aborted || stopQueue) break;
      if (cached && cached.blob.size > 0) {
        if (cached.model) rememberActiveTtsModel(cached.model);
        rememberMemoryClip(voiceTextKey, {
          blob: cached.blob,
          mimeType: cached.mimeType,
          model: cached.model,
        });
        continue;
      }

      // Always yield while a user tap-to-play fetch is in flight
      if (userFetchInFlightCount > 0) {
        await waitForUserIdle(controller.signal);
        if (controller.signal.aborted || stopQueue) break;
      }

      try {
        await fetchOrLoadGeminiClip(clipText, activeVoice, controller.signal, 'prefetch');
      } catch (err: unknown) {
        if (controller.signal.aborted) break;
        // Stop prefetching quietly on missing/invalid key or quota exhaustion
        const msg = err instanceof Error ? err.message : '';
        if (
          msg === 'PERSONAL_KEY_REQUIRED' ||
          /مفتاح|غير صالح|الحصة|quota|API key/i.test(msg)
        ) {
          stopQueue = true;
          break;
        }
        // For transient single-item errors, silently skip and continue
      }
    }
  };

  const workerCount = Math.min(concurrency, queue.length);
  for (let w = 0; w < workerCount; w += 1) {
    void runWorker();
  }

  return () => {
    stopQueue = true;
    controller.abort();
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };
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

    // Preserve natural Gemini cadence near 1.0 while honoring slow mode (e.g. 0.68), 0.75x speed, and A1 pace (0.88)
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
 * Supports optional continuous looping (`options.loop = true`) for both Gemini TTS and device voice.
 * Uses Gemini TTS + memory/IndexedDB cache (prefetching the next sentence for smooth transitions),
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
  options.onSessionStart?.(sessionId);

  const controller = new AbortController();
  activeAbortController = controller;

  const settings = loadUserSettings();
  const useGemini = options.forceGemini ?? settings.geminiTtsEnabled;
  const voice: GeminiTtsVoice = options.voice ?? settings.geminiTtsVoice;
  const rate = options.rate ?? 0.95;
  const shouldLoop = Boolean(options.loop);

  // Instant tap feedback: show loading state synchronously BEFORE any async IndexedDB/network await
  const firstClipKey = buildTtsVoiceTextKey(cleanedList[0], voice);
  const firstClipInMemory = memoryClipCache.has(firstClipKey);
  if (useGemini && Boolean(getUserGeminiApiKey()) && !firstClipInMemory) {
    options.onLoadingChange?.(true);
  }

  void (async () => {
    let hasTriggeredStart = false;
    let skipGeminiForSequence = false;
    let prefetchedNext: Promise<GeminiClipResult> | null = null;
    let prefetchedIndex = -1;
    const sessionBlobs: (Blob | null)[] = cleanedList.map(() => null);

    try {
      do {
        for (let i = 0; i < cleanedList.length; i += 1) {
          if (sessionId !== activePlaybackSessionId) return;

          const clipText = cleanedList[i];
          let playedOk = false;

          if (useGemini && !skipGeminiForSequence) {
            const existingBlob = sessionBlobs[i];
            if (existingBlob) {
              // Instant loop replay from in-memory Blob (zero re-fetch, zero delay)
              options.onLoadingChange?.(false);
              options.onSentenceStart?.(i);
              playedOk = await playAudioBlobAsync(existingBlob, rate, sessionId, () => {
                if (!hasTriggeredStart) {
                  hasTriggeredStart = true;
                  options.onStart?.();
                }
              });
            } else {
              try {
                const isNextPrefetched = Boolean(prefetchedNext && prefetchedIndex === i);
                if (!isNextPrefetched && !memoryClipCache.has(buildTtsVoiceTextKey(clipText, voice))) {
                  options.onLoadingChange?.(true);
                }

                const clipPromise = isNextPrefetched
                  ? prefetchedNext!
                  : fetchOrLoadGeminiClip(clipText, voice, controller.signal, 'user');

                const clip = await clipPromise;
                options.onLoadingChange?.(false);

                if (sessionId !== activePlaybackSessionId) return;

                sessionBlobs[i] = clip.blob;

                // Clear any earlier temporary fallback notice once Gemini succeeds
                if (currentFallbackNotice) {
                  setFallbackNotice(null);
                }

                // Start prefetching the next sentence quietly while this one plays
                if (i + 1 < cleanedList.length && !sessionBlobs[i + 1]) {
                  prefetchedIndex = i + 1;
                  prefetchedNext = fetchOrLoadGeminiClip(
                    cleanedList[i + 1],
                    voice,
                    controller.signal,
                    'user'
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
                const missingKey =
                  err instanceof Error && err.message === 'PERSONAL_KEY_REQUIRED';
                if (missingKey) {
                  skipGeminiForSequence = true;
                  setFallbackNotice(NO_KEY_FALLBACK_NOTICE_AR);
                } else {
                  // Gemini TTS failed after retries -> automatic fallback to device voice + subtle note
                  skipGeminiForSequence = true;
                  setFallbackNotice(TEMPORARY_FALLBACK_NOTICE_AR);
                }
                options.onSentenceStart?.(i);
                playedOk = await playWithDeviceVoiceAsync(clipText, rate, sessionId, () => {
                  if (!hasTriggeredStart) {
                    hasTriggeredStart = true;
                    options.onStart?.();
                  }
                });
              }
            }
          } else {
            // User toggled Gemini voice OFF (or no personal key for remaining clips) -> device speechSynthesis
            options.onLoadingChange?.(false);
            options.onSentenceStart?.(i);
            playedOk = await playWithDeviceVoiceAsync(clipText, rate, sessionId, () => {
              if (!hasTriggeredStart) {
                hasTriggeredStart = true;
                options.onStart?.();
              }
            });
          }

          if (sessionId !== activePlaybackSessionId) return;

          if (!playedOk && useGemini && !skipGeminiForSequence) {
            // If HTML Audio playback failed unexpectedly, fall back to device voice
            skipGeminiForSequence = true;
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
      } while (shouldLoop && sessionId === activePlaybackSessionId);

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

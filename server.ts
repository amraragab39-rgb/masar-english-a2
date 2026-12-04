import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type { GenerateContentResponse } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB

// Primary & preferred multimodal (text + audio) generateContent models verified against ListModels.
// Explicitly excludes deprecated/unavailable models such as gemini-2.5-flash.
const PRIMARY_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const PREFERRED_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3-flash',
  'gemini-3-flash-preview',
  'gemini-4-hydrogen',
];

const MAX_ATTEMPTS_PER_MODEL = 3;
const RETRY_BACKOFF_MS = [2000, 5000, 10000] as const;
const MODEL_LIST_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const OVERLOAD_COOLDOWN_MS = 60 * 1000; // 60 seconds soft deprioritization during a spike

const ALLOWED_MIME_TYPES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/webm',
  'audio/ogg',
]);

// Runtime model health & ListModels cache (shared across all server Gemini endpoints)
let verifiedWorkingModel: string | null = null;
let cachedListModels: { keyFingerprint: string; models: string[]; fetchedAt: number } | null = null;
const excludedModels = new Set<string>();
const audioRejectedModels = new Set<string>();
const modelOverloadCooldownUntil = new Map<string, number>();

// Gemini TTS configuration (verified dynamically against ListModels for the active key)
const PREFERRED_TTS_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-3.5-flash-lite-tts',
  'gemini-3.5-flash-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
];
const ALLOWED_TTS_VOICES = ['Kore', 'Puck', 'Charon', 'Zephyr'] as const;
const DEFAULT_TTS_VOICE = 'Kore';
const MAX_TTS_TEXT_CHARS = 600;

let cachedTtsListModels: {
  keyFingerprint: string;
  models: string[];
  fetchedAt: number;
  verifiedViaListModels: boolean;
} | null = null;
const excludedTtsModels = new Set<string>();
const ttsModelCooldownUntil = new Map<string, number>();
let cachedTtsClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getConfiguredApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return raw;
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getTtsGeminiClient(): GoogleGenAI | null {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) return null;
  if (cachedTtsClient && cachedTtsClient.apiKey === apiKey) {
    return cachedTtsClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedTtsClient = { apiKey, client };
  return client;
}

function normalizeMimeType(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withJitter(baseMs: number): number {
  const spread = Math.round(baseMs * 0.1);
  const delta = Math.floor(Math.random() * (spread * 2 + 1)) - spread;
  return Math.max(500, baseMs + delta);
}

function normalizeModelId(rawName: string): string {
  return rawName.trim().replace(/^models\//i, '');
}

/**
 * Excludes deprecated generations (including gemini-2.5-flash which is unavailable to new users),
 * specialized non-multimodal-generateContent models (TTS, image-only, Live-only, embedding, etc.),
 * and paid-only pro/reasoning tiers from the shared fallback chain.
 */
function isBlockedOrNonAudioModel(rawId: string): boolean {
  const id = normalizeModelId(rawId).toLowerCase();
  if (!id.startsWith('gemini-')) return true;

  // Explicitly block deprecated / unavailable model families (never use gemini-2.5-flash)
  if (
    /^gemini-1\./.test(id) ||
    /^gemini-2\.0/.test(id) ||
    /^gemini-2\.5/.test(id) ||
    /^gemini-pro(?:-|$)/.test(id) ||
    /^gemini-ultra/.test(id)
  ) {
    return true;
  }

  // Exclude specialized / non-general-audio-generateContent / paid-only pro models
  if (
    /(?:image|imagen|tts|live|transcribe|translate|embedding|veo|lyria|genie|decision|omni|robotics|computer-use|customtools|deep-research|aqa|vision|audio-dialog|thinking-exp)/.test(
      id
    )
  ) {
    return true;
  }

  if (/^gemini-4-(?:neon|carbon|argon)/.test(id) || /^gemini-3(?:\.\d+)?-pro/.test(id)) {
    return true;
  }

  return false;
}

function isModelUnavailableError(message: string): boolean {
  return /404|NOT_FOUND|no longer available|not found|is not supported for generateContent|deprecated/i.test(
    message
  );
}

function extractSuggestedModel(message: string): string | null {
  const match = message.match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
  const candidate = match?.[1]?.trim();
  if (!candidate || isBlockedOrNonAudioModel(candidate)) {
    return null;
  }
  return candidate;
}

interface ParsedGeminiErrorInfo {
  category:
    | 'auth'
    | 'bad_request'
    | 'audio_unsupported'
    | 'model_unavailable'
    | 'retryable_overload'
    | 'other';
  httpStatus: number | null;
  grpcStatus: string;
  cleanMessage: string;
  isRateLimit: boolean;
}

function parseGeminiErrorInfo(err: unknown, requiresAudio: boolean): ParsedGeminiErrorInfo {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  let cleanMessage = rawMessage;
  let httpStatus: number | null = null;
  let grpcStatus = '';

  if (err && typeof err === 'object') {
    const statusProp = (err as { status?: unknown; code?: unknown }).status;
    const codeProp = (err as { code?: unknown }).code;
    if (typeof statusProp === 'number' && Number.isFinite(statusProp)) {
      httpStatus = statusProp;
    } else if (typeof codeProp === 'number' && Number.isFinite(codeProp)) {
      httpStatus = codeProp;
    }
    if (typeof statusProp === 'string') {
      grpcStatus = statusProp;
    }
  }

  try {
    const jsonStart = rawMessage.indexOf('{');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { message?: string; status?: string; code?: number };
      };
      if (parsed?.error?.message) {
        cleanMessage = parsed.error.message;
      }
      if (typeof parsed?.error?.code === 'number') {
        httpStatus = parsed.error.code;
      }
      if (typeof parsed?.error?.status === 'string') {
        grpcStatus = parsed.error.status;
      }
    }
  } catch {
    // Keep rawMessage
  }

  if (httpStatus === null) {
    const codeMatch = rawMessage.match(/\b(400|401|403|404|413|415|422|429|500|502|503|504)\b/);
    if (codeMatch?.[1]) {
      httpStatus = Number(codeMatch[1]);
    }
  }

  const combined = `${grpcStatus} ${cleanMessage} ${rawMessage}`;

  // 1. Auth / key errors -> fail fast (never retry)
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    /PERMISSION_DENIED|UNAUTHENTICATED|API_KEY_INVALID|API key not valid/i.test(combined)
  ) {
    return {
      category: 'auth',
      httpStatus,
      grpcStatus,
      cleanMessage,
      isRateLimit: false,
    };
  }

  // 2. Model not found / deprecated -> exclude model and fall back immediately
  if (httpStatus === 404 || grpcStatus === 'NOT_FOUND' || isModelUnavailableError(combined)) {
    return {
      category: 'model_unavailable',
      httpStatus,
      grpcStatus,
      cleanMessage,
      isRateLimit: false,
    };
  }

  // 3. Model rejects audio input -> exclude model from shared chain and try next fallback
  if (
    requiresAudio &&
    (httpStatus === 400 || grpcStatus === 'INVALID_ARGUMENT') &&
    /(?:audio.*not supported|does not support.*audio|unsupported.*modality|modality.*not supported|inline.?data.*not supported|audio input is not supported)/i.test(
      combined
    )
  ) {
    return {
      category: 'audio_unsupported',
      httpStatus,
      grpcStatus,
      cleanMessage,
      isRateLimit: false,
    };
  }

  // 4. Non-retryable client / bad-request errors -> fail fast
  if (
    httpStatus === 400 ||
    httpStatus === 413 ||
    httpStatus === 415 ||
    httpStatus === 422 ||
    grpcStatus === 'INVALID_ARGUMENT'
  ) {
    return {
      category: 'bad_request',
      httpStatus,
      grpcStatus,
      cleanMessage,
      isRateLimit: false,
    };
  }

  // 5. Temporary overload / rate-limit / unavailable / timeout -> retry with exponential backoff
  const isRateLimit =
    httpStatus === 429 ||
    grpcStatus === 'RESOURCE_EXHAUSTED' ||
    /RESOURCE_EXHAUSTED|too many requests|quota exceeded/i.test(combined);

  const isOverload =
    isRateLimit ||
    httpStatus === 503 ||
    httpStatus === 504 ||
    grpcStatus === 'UNAVAILABLE' ||
    grpcStatus === 'DEADLINE_EXCEEDED' ||
    /high demand|overloaded|UNAVAILABLE|DEADLINE_EXCEEDED|temporarily unavailable|service unavailable|spikes in demand/i.test(
      combined
    );

  if (isOverload) {
    return {
      category: 'retryable_overload',
      httpStatus,
      grpcStatus,
      cleanMessage,
      isRateLimit,
    };
  }

  return {
    category: 'other',
    httpStatus,
    grpcStatus,
    cleanMessage,
    isRateLimit: false,
  };
}

/**
 * Verifies available generateContent models via ListModels for the active API key,
 * filtering out blocked/deprecated/non-audio models and preserving preferred order.
 */
async function getVerifiedModelChain(): Promise<string[]> {
  const apiKey = getConfiguredApiKey();
  const staticSafeDefaults = PREFERRED_FALLBACK_MODELS.filter(
    (m) => !isBlockedOrNonAudioModel(m) && !excludedModels.has(m) && !audioRejectedModels.has(m)
  );

  if (!apiKey) {
    return staticSafeDefaults;
  }

  const keyFingerprint = `${apiKey.slice(0, 6)}:${apiKey.slice(-4)}:${apiKey.length}`;
  const now = Date.now();
  if (
    cachedListModels &&
    cachedListModels.keyFingerprint === keyFingerprint &&
    now - cachedListModels.fetchedAt < MODEL_LIST_CACHE_TTL_MS
  ) {
    const stillValid = cachedListModels.models.filter(
      (m) => !excludedModels.has(m) && !audioRejectedModels.has(m)
    );
    if (stillValid.length > 0) {
      return stillValid;
    }
  }

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
      {
        headers: {
          'x-goog-api-key': apiKey,
          'User-Agent': 'aistudio-build',
        },
        signal: AbortSignal.timeout(6000),
      }
    );

    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{
          name?: string;
          supportedGenerationMethods?: string[];
        }>;
      };

      const availableSet = new Set<string>();
      for (const entry of data.models ?? []) {
        if (!entry?.name) continue;
        const methods = Array.isArray(entry.supportedGenerationMethods)
          ? entry.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) continue;
        const id = normalizeModelId(entry.name);
        if (isBlockedOrNonAudioModel(id)) continue;
        if (excludedModels.has(id) || audioRejectedModels.has(id)) continue;
        availableSet.add(id);
      }

      const ordered: string[] = [];
      for (const preferred of PREFERRED_FALLBACK_MODELS) {
        if (availableSet.has(preferred) && !ordered.includes(preferred)) {
          ordered.push(preferred);
        }
      }

      // Append any additional newer flash/lite/hydrogen models returned by ListModels (capped at 5 total)
      const extras = Array.from(availableSet)
        .filter((id) => !ordered.includes(id) && /(?:flash|lite|hydrogen)/i.test(id))
        .sort((a, b) => b.localeCompare(a));

      for (const extra of extras) {
        if (ordered.length >= 5) break;
        ordered.push(extra);
      }

      if (ordered.length > 0) {
        cachedListModels = {
          keyFingerprint,
          models: ordered,
          fetchedAt: now,
        };
        console.log(`Verified Gemini fallback chain from ListModels: [${ordered.join(', ')}]`);
        return ordered;
      }
    }
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`ListModels check failed (using safe defaults): ${detail}`);
  }

  return staticSafeDefaults;
}

/**
 * Shared resilient Gemini caller used by ALL server endpoints
 * (/api/transcribe, /api/chat, /api/translate-sentences, /api/youtube/*).
 * - Uses ListModels-verified audio-capable fallback chain (same chain for text and audio)
 * - Retries temporary overload errors (429, 503, UNAVAILABLE, DEADLINE_EXCEEDED, high demand / overloaded)
 *   up to 3 attempts per model with exponential backoff (~2s, ~5s, ~10s)
 * - Falls back to the next verified available model if a model stays overloaded or is unavailable
 * - Fails fast on non-retryable errors (auth, 400 bad request, unsupported file)
 */
async function callGeminiWithRetryAndFallback(
  _ai: GoogleGenAI,
  runCall: (model: string) => Promise<GenerateContentResponse>,
  options?: { requiresAudio?: boolean; operation?: string }
): Promise<{ response: GenerateContentResponse; model: string }> {
  const requiresAudio = Boolean(options?.requiresAudio);
  const operation = options?.operation ?? 'generateContent';

  const verifiedChain = await getVerifiedModelChain();
  const now = Date.now();

  // Order models: healthy models first (with primary gemini-3.5-flash-lite first whenever healthy),
  // followed by any models currently in temporary overload cooldown.
  const healthyModels: string[] = [];
  const cooledDownModels: string[] = [];

  for (const candidate of verifiedChain) {
    if (excludedModels.has(candidate) || audioRejectedModels.has(candidate)) continue;
    const cooldownUntil = modelOverloadCooldownUntil.get(candidate) ?? 0;
    if (cooldownUntil > now) {
      cooledDownModels.push(candidate);
    } else {
      healthyModels.push(candidate);
    }
  }

  const queue = [...healthyModels, ...cooledDownModels];
  if (queue.length === 0) {
    queue.push(PRIMARY_GEMINI_MODEL);
  }

  const tried = new Set<string>();
  let lastError: unknown = null;

  while (queue.length > 0) {
    const model = queue.shift()!;
    if (tried.has(model) || excludedModels.has(model) || audioRejectedModels.has(model)) {
      continue;
    }
    tried.add(model);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt += 1) {
      try {
        const response = await runCall(model);
        modelOverloadCooldownUntil.delete(model);
        verifiedWorkingModel = model;
        return { response, model };
      } catch (err: unknown) {
        lastError = err;
        const info = parseGeminiErrorInfo(err, requiresAudio);

        // Fail fast on non-retryable errors (invalid key, bad request / 400, unsupported file, etc.)
        if (info.category === 'auth' || info.category === 'bad_request' || info.category === 'other') {
          throw err;
        }

        // Model unavailable / deprecated -> exclude it and try next fallback immediately
        if (info.category === 'model_unavailable') {
          excludedModels.add(model);
          if (verifiedWorkingModel === model) {
            verifiedWorkingModel = null;
          }
          const suggested = extractSuggestedModel(info.cleanMessage);
          if (
            suggested &&
            !tried.has(suggested) &&
            !excludedModels.has(suggested) &&
            !audioRejectedModels.has(suggested) &&
            !queue.includes(suggested)
          ) {
            queue.unshift(suggested);
          }
          console.warn(
            `[Gemini:${operation}] Model ${model} unavailable (${info.cleanMessage}); excluding and falling back.`
          );
          break;
        }

        // Model rejected audio input -> exclude from shared chain and try next fallback immediately
        if (info.category === 'audio_unsupported') {
          audioRejectedModels.add(model);
          if (verifiedWorkingModel === model) {
            verifiedWorkingModel = null;
          }
          console.warn(
            `[Gemini:${operation}] Model ${model} rejected audio input; excluding from fallback chain.`
          );
          break;
        }

        // Temporary overload / 429 / 503 / UNAVAILABLE / DEADLINE_EXCEEDED -> exponential backoff retry
        console.warn(
          `[Gemini:${operation}] Overload on ${model} (attempt ${attempt}/${MAX_ATTEMPTS_PER_MODEL}, status=${info.httpStatus ?? info.grpcStatus ?? 'unknown'}): ${info.cleanMessage}`
        );

        if (attempt < MAX_ATTEMPTS_PER_MODEL) {
          const waitMs = withJitter(RETRY_BACKOFF_MS[attempt - 1]);
          console.warn(`[Gemini:${operation}] Waiting ${waitMs}ms before retry ${attempt + 1} on ${model}...`);
          await sleep(waitMs);
          continue;
        }

        // Exhausted 3 attempts on this model -> apply short cooldown and fall back to next model
        modelOverloadCooldownUntil.set(model, Date.now() + OVERLOAD_COOLDOWN_MS);
        const remainingModels = queue.filter(
          (m) => !tried.has(m) && !excludedModels.has(m) && !audioRejectedModels.has(m)
        );
        if (remainingModels.length > 0) {
          const switchWaitMs = withJitter(info.isRateLimit ? RETRY_BACKOFF_MS[2] : 2000);
          console.warn(
            `[Gemini:${operation}] Exhausted ${MAX_ATTEMPTS_PER_MODEL} attempts on ${model}; waiting ${switchWaitMs}ms before fallback model ${remainingModels[0]}...`
          );
          await sleep(switchWaitMs);
        } else {
          // Final 10s backoff retry if no other models exist in the chain
          const finalWaitMs = withJitter(RETRY_BACKOFF_MS[2]);
          console.warn(
            `[Gemini:${operation}] No other fallback models available; waiting ${finalWaitMs}ms for one final attempt on ${model}...`
          );
          await sleep(finalWaitMs);
          try {
            const finalResponse = await runCall(model);
            modelOverloadCooldownUntil.delete(model);
            verifiedWorkingModel = model;
            return { response: finalResponse, model };
          } catch (finalErr: unknown) {
            lastError = finalErr;
          }
        }
      }
    }
  }

  throw lastError ?? new Error('No available Gemini model succeeded after retries and fallbacks.');
}

function normalizeTtsVoice(rawVoice: unknown): (typeof ALLOWED_TTS_VOICES)[number] {
  if (typeof rawVoice === 'string') {
    const cleaned = rawVoice.trim();
    const match = ALLOWED_TTS_VOICES.find((v) => v.toLowerCase() === cleaned.toLowerCase());
    if (match) return match;
  }
  return DEFAULT_TTS_VOICE;
}

/**
 * Ensures TTS audio bytes are directly playable by an HTML Audio element.
 * - Gemini 3.8 TTS unary calls already return a complete RIFF WAV file -> returned as-is.
 * - Gemini 2.5 preview TTS returns headerless 24kHz mono 16-bit PCM (audio/L16) -> wrapped in a 44-byte RIFF WAV header.
 */
function ensurePlayableWavBuffer(
  rawBuffer: Buffer,
  rawMimeType?: string
): { buffer: Buffer; mimeType: string } {
  const mime = (rawMimeType || '').toLowerCase();

  // Already a complete WAV file (RIFF....WAVE)
  if (
    rawBuffer.length >= 12 &&
    rawBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    rawBuffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return { buffer: rawBuffer, mimeType: 'audio/wav' };
  }

  // Already another browser-playable container format
  if (
    mime.startsWith('audio/mpeg') ||
    mime.startsWith('audio/mp3') ||
    mime.startsWith('audio/ogg') ||
    mime.startsWith('audio/webm') ||
    mime.startsWith('audio/mp4')
  ) {
    return { buffer: rawBuffer, mimeType: mime.split(';')[0].trim() };
  }

  // Wrap raw 16-bit little-endian mono PCM in a standard 44-byte RIFF/WAVE header
  const rateMatch = mime.match(/rate=(\d+)/i);
  const sampleRate = rateMatch?.[1] ? Number(rateMatch[1]) || 24000 : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = rawBuffer.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return {
    buffer: Buffer.concat([header, rawBuffer]),
    mimeType: 'audio/wav',
  };
}

/**
 * Verifies which Gemini TTS models are actually available for the server's API key via ListModels,
 * preferring the newest Flash TTS model first.
 */
async function getVerifiedTtsModelChain(): Promise<{
  models: string[];
  verifiedViaListModels: boolean;
}> {
  const apiKey = getConfiguredApiKey();
  const staticFallback = PREFERRED_TTS_MODELS.filter((m) => !excludedTtsModels.has(m));

  if (!apiKey) {
    return { models: staticFallback, verifiedViaListModels: false };
  }

  const keyFingerprint = `${apiKey.slice(0, 6)}:${apiKey.slice(-4)}:${apiKey.length}`;
  const now = Date.now();
  if (
    cachedTtsListModels &&
    cachedTtsListModels.keyFingerprint === keyFingerprint &&
    now - cachedTtsListModels.fetchedAt < MODEL_LIST_CACHE_TTL_MS
  ) {
    const valid = cachedTtsListModels.models.filter((m) => !excludedTtsModels.has(m));
    if (valid.length > 0) {
      return {
        models: valid,
        verifiedViaListModels: cachedTtsListModels.verifiedViaListModels,
      };
    }
  }

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      {
        headers: {
          'x-goog-api-key': apiKey,
          'User-Agent': 'aistudio-build',
        },
        signal: AbortSignal.timeout(6000),
      }
    );

    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{
          name?: string;
          supportedGenerationMethods?: string[];
        }>;
      };

      const availableTtsSet = new Set<string>();
      for (const entry of data.models ?? []) {
        if (!entry?.name) continue;
        const methods = Array.isArray(entry.supportedGenerationMethods)
          ? entry.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) continue;
        const id = normalizeModelId(entry.name);
        if (!/^gemini-.*-tts/i.test(id)) continue;
        if (excludedTtsModels.has(id)) continue;
        availableTtsSet.add(id);
      }

      const ordered: string[] = [];
      for (const preferred of PREFERRED_TTS_MODELS) {
        if (availableTtsSet.has(preferred) && !ordered.includes(preferred)) {
          ordered.push(preferred);
        }
      }

      // Append any other newer Gemini TTS models returned by ListModels (flash/lite preferred over pro)
      const extras = Array.from(availableTtsSet)
        .filter((id) => !ordered.includes(id))
        .sort((a, b) => {
          const aFlash = /flash/i.test(a) ? 0 : 1;
          const bFlash = /flash/i.test(b) ? 0 : 1;
          if (aFlash !== bFlash) return aFlash - bFlash;
          return b.localeCompare(a);
        });

      for (const extra of extras) {
        ordered.push(extra);
      }

      if (ordered.length > 0) {
        cachedTtsListModels = {
          keyFingerprint,
          models: ordered,
          fetchedAt: now,
          verifiedViaListModels: true,
        };
        console.log(`Verified Gemini TTS models from ListModels: [${ordered.join(', ')}]`);
        return { models: ordered, verifiedViaListModels: true };
      }
    }
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`TTS ListModels check failed (using safe defaults): ${detail}`);
  }

  return { models: staticFallback, verifiedViaListModels: false };
}

/**
 * Shared resilient Gemini TTS caller following the same retry/backoff/fallback discipline:
 * - Uses ONLY ListModels-verified TTS models (preferring newest Flash TTS)
 * - Up to 3 attempts per model with exponential backoff on overload (429/503/UNAVAILABLE/DEADLINE_EXCEEDED)
 * - Fails fast on auth / bad-request errors
 */
async function callGeminiTtsWithRetryAndFallback(
  ttsAi: GoogleGenAI,
  text: string,
  voiceName: (typeof ALLOWED_TTS_VOICES)[number]
): Promise<{ buffer: Buffer; mimeType: string; model: string }> {
  const { models: verifiedChain } = await getVerifiedTtsModelChain();
  const now = Date.now();

  const healthyModels: string[] = [];
  const cooledDownModels: string[] = [];
  for (const candidate of verifiedChain) {
    if (excludedTtsModels.has(candidate)) continue;
    const cooldownUntil = ttsModelCooldownUntil.get(candidate) ?? 0;
    if (cooldownUntil > now) {
      cooledDownModels.push(candidate);
    } else {
      healthyModels.push(candidate);
    }
  }

  const queue = [...healthyModels, ...cooledDownModels];
  if (queue.length === 0) {
    throw new Error('No Gemini TTS model is currently available for this API key.');
  }

  const tried = new Set<string>();
  let lastError: unknown = null;

  while (queue.length > 0) {
    const model = queue.shift()!;
    if (tried.has(model) || excludedTtsModels.has(model)) continue;
    tried.add(model);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt += 1) {
      try {
        const response = await ttsAi.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [{ text }],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        const audioPart = parts.find(
          (p) => Boolean(p?.inlineData?.data) && typeof p.inlineData?.data === 'string'
        );
        const base64Audio = audioPart?.inlineData?.data;
        const rawMime = audioPart?.inlineData?.mimeType;

        if (!base64Audio) {
          throw new Error(`TTS model ${model} returned no audio bytes.`);
        }

        const rawBuffer = Buffer.from(base64Audio, 'base64');
        if (rawBuffer.length === 0) {
          throw new Error(`TTS model ${model} returned an empty audio buffer.`);
        }

        const playable = ensurePlayableWavBuffer(rawBuffer, rawMime);
        ttsModelCooldownUntil.delete(model);
        return { buffer: playable.buffer, mimeType: playable.mimeType, model };
      } catch (err: unknown) {
        lastError = err;
        const info = parseGeminiErrorInfo(err, false);

        if (info.category === 'auth' || info.category === 'bad_request') {
          throw err;
        }

        if (info.category === 'model_unavailable') {
          excludedTtsModels.add(model);
          console.warn(`[Gemini:tts] Model ${model} unavailable (${info.cleanMessage}); excluding.`);
          break;
        }

        if (info.category === 'retryable_overload') {
          console.warn(
            `[Gemini:tts] Overload on ${model} (attempt ${attempt}/${MAX_ATTEMPTS_PER_MODEL}): ${info.cleanMessage}`
          );
          if (attempt < MAX_ATTEMPTS_PER_MODEL) {
            const waitMs = withJitter(RETRY_BACKOFF_MS[attempt - 1]);
            await sleep(waitMs);
            continue;
          }
          ttsModelCooldownUntil.set(model, Date.now() + OVERLOAD_COOLDOWN_MS);
          const remaining = queue.filter((m) => !tried.has(m) && !excludedTtsModels.has(m));
          if (remaining.length > 0) {
            await sleep(withJitter(info.isRateLimit ? RETRY_BACKOFF_MS[1] : 1500));
          }
          break;
        }

        throw err;
      }
    }
  }

  throw lastError ?? new Error('Gemini TTS failed after retries and fallbacks.');
}

function splitIntoSentences(text: string): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const protectedText = cleaned.replace(
    /\b(Mr|Mrs|Ms|Dr|Prof|St|e\.g|i\.e)\./gi,
    '$1<DOT>'
  );

  const rawParts = protectedText
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.replace(/<DOT>/g, '.').trim())
    .filter(Boolean);

  return rawParts.length > 0 ? rawParts : [cleaned];
}

function stripJsonCodeFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function extractReadableError(err: unknown): {
  status: number;
  errorCode: string;
  arabicMessage: string;
  details: string;
} {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  let cleanDetail = rawMessage;

  try {
    const jsonStart = rawMessage.indexOf('{');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { message?: string; status?: string; code?: number };
      };
      if (parsed?.error?.message) {
        cleanDetail = parsed.error.message;
      }
    }
  } catch {
    // Keep rawMessage
  }

  if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMessage)) {
    return {
      status: 502,
      errorCode: 'GEMINI_AUTH_ERROR',
      arabicMessage:
        'رفض خادم Gemini المفتاح المستخدم (خطأ صلاحية/مفتاح). تأكد من صلاحية GEMINI_API_KEY في Settings > Secrets أو استخدم التفريغ الفوري بالمتصفح.',
      details: cleanDetail,
    };
  }

  if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) {
    return {
      status: 429,
      errorCode: 'RATE_LIMIT',
      arabicMessage:
        'تم تجاوز حصة الطلبات المؤقتة لـ Gemini API رغم إعادة المحاولة تلقائياً. انتظر لحظة وأعد المحاولة أو استخدم التفريغ الفوري بالمتصفح.',
      details: cleanDetail,
    };
  }

  if (/503|504|UNAVAILABLE|DEADLINE_EXCEEDED|high demand|overloaded|spikes in demand/i.test(rawMessage)) {
    return {
      status: 503,
      errorCode: 'SERVICE_OVERLOADED',
      arabicMessage:
        'خوادم Gemini تشهد ضغطاً مرتفعاً مؤقتاً حالياً، وأعدنا المحاولة وجرّبنا البدائل تلقائياً دون استجابة. يرجى المحاولة مرة أخرى بعد لحظات.',
      details: cleanDetail,
    };
  }

  if (isModelUnavailableError(rawMessage)) {
    return {
      status: 502,
      errorCode: 'MODEL_UNAVAILABLE',
      arabicMessage:
        'نموذج التفريغ غير متاح لهذا المفتاح حالياً. يمكنك إعادة المحاولة أو استخدام التفريغ الفوري بالمتصفح.',
      details: cleanDetail,
    };
  }

  if (/400|INVALID_ARGUMENT/i.test(rawMessage)) {
    return {
      status: 400,
      errorCode: 'INVALID_AUDIO_DATA',
      arabicMessage:
        'لم يتمكن الخادم من قراءة ملف الصوت المرفوع. تأكد أنه ملف MP3 أو WAV أو M4A سليم غير تالف.',
      details: cleanDetail,
    };
  }

  return {
    status: 500,
    errorCode: 'TRANSCRIPTION_FAILED',
    arabicMessage: `تعذّر تفريغ المقطع الصوتي عبر الخادم: ${cleanDetail}`,
    details: cleanDetail,
  };
}

async function translateSentencesToArabic(
  ai: GoogleGenAI,
  sentences: string[]
): Promise<{ translations: string[]; model: string }> {
  if (sentences.length === 0) {
    return { translations: [], model: verifiedWorkingModel ?? PRIMARY_GEMINI_MODEL };
  }
  const { response, model } = await callGeminiWithRetryAndFallback(
    ai,
    (activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: `Translate each of the following English sentences into clear, natural Modern Standard Arabic suitable for an A2 English learner. Return a JSON array of strings with the exact same length and order (${sentences.length} items).\n\nSentences:\n${JSON.stringify(sentences)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
      }),
    { operation: 'translate-sentences' }
  );

  try {
    const parsed = JSON.parse(stripJsonCodeFences(response.text ?? '[]'));
    if (Array.isArray(parsed) && parsed.length === sentences.length) {
      return {
        translations: parsed.map((item) => (typeof item === 'string' ? item.trim() : '')),
        model,
      };
    }
  } catch {
    // Graceful fallback if JSON parsing fails
  }
  return { translations: sentences.map(() => ''), model };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/transcribe/status', (_req: Request, res: Response) => {
    const geminiAvailable = Boolean(getConfiguredApiKey());
    res.json({
      geminiAvailable,
      model: geminiAvailable ? (verifiedWorkingModel ?? PRIMARY_GEMINI_MODEL) : null,
    });
  });

  app.post('/api/transcribe', async (req: Request, res: Response) => {
    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'GEMINI_KEY_MISSING',
        error:
          'مفتاح Gemini API غير مفعّل على الخادم حالياً. يمكنك استخدام التفريغ الفوري بالمتصفح (Web Speech API) كبديل مباشر.',
      });
      return;
    }

    const body = req.body as { audioBase64?: unknown; mimeType?: unknown };
    if (typeof body?.audioBase64 !== 'string' || !body.audioBase64.trim()) {
      res.status(400).json({
        errorCode: 'INVALID_AUDIO',
        error: 'لم يتم استلام بيانات صوتية صالحة.',
      });
      return;
    }

    const rawMime =
      typeof body.mimeType === 'string' && body.mimeType.trim()
        ? body.mimeType.split(';')[0].trim().toLowerCase()
        : 'audio/mpeg';

    if (!ALLOWED_MIME_TYPES.has(rawMime)) {
      res.status(400).json({
        errorCode: 'UNSUPPORTED_FORMAT',
        error:
          'صيغة الملف الصوتي غير مدعومة. يرجى استخدام MP3 أو WAV أو M4A أو تسجيل الميكروفون.',
      });
      return;
    }

    const cleanBase64 = body.audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const estimatedBytes = Math.floor((cleanBase64.length * 3) / 4);
    if (estimatedBytes > MAX_AUDIO_BYTES) {
      res.status(413).json({
        errorCode: 'FILE_TOO_LARGE',
        error: 'حجم الملف الصوتي يتجاوز الحد المسموح (15 ميجابايت). يرجى رفع مقطع أقصر.',
      });
      return;
    }

    const normalizedMime = normalizeMimeType(rawMime);

    try {
      const audioPart = {
        inlineData: {
          mimeType: normalizedMime,
          data: cleanBase64,
        },
      };

      const { response: transcribeResponse, model } = await callGeminiWithRetryAndFallback(
        ai,
        (activeModel) =>
          ai.models.generateContent({
            model: activeModel,
            contents: {
              parts: [
                audioPart,
                {
                  text:
                    'Listen carefully to this audio clip and transcribe all spoken English accurately with proper capitalization and punctuation. Split the transcript into natural, readable English sentences, and provide a clear Modern Standard Arabic translation for each sentence suitable for an A2 English learner. Return valid JSON matching the schema.',
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  sentences: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        english: {
                          type: Type.STRING,
                          description: 'The transcribed English sentence.',
                        },
                        arabic: {
                          type: Type.STRING,
                          description: 'Clear Modern Standard Arabic translation of the sentence.',
                        },
                      },
                      required: ['english', 'arabic'],
                    },
                  },
                },
                required: ['sentences'],
              },
            },
          }),
        { requiresAudio: true, operation: 'transcribe' }
      );

      const rawText = stripJsonCodeFences(transcribeResponse.text ?? '');
      let sentences: { english: string; arabic: string }[] = [];

      if (rawText) {
        try {
          const parsed = JSON.parse(rawText) as {
            sentences?: { english?: unknown; arabic?: unknown }[];
          };
          if (Array.isArray(parsed?.sentences)) {
            sentences = parsed.sentences
              .filter(
                (item): item is { english: string; arabic?: unknown } =>
                  typeof item?.english === 'string' && item.english.trim().length > 0
              )
              .map((item) => ({
                english: item.english.trim(),
                arabic: typeof item.arabic === 'string' ? item.arabic.trim() : '',
              }));
          }
        } catch {
          // Fallback if model returned plain text instead of JSON
          sentences = splitIntoSentences(rawText).map((english) => ({
            english,
            arabic: '',
          }));
        }
      }

      if (sentences.length === 0) {
        // Fallback: plain-text transcription without responseSchema
        const { response: plainResponse } = await callGeminiWithRetryAndFallback(
          ai,
          (activeModel) =>
            ai.models.generateContent({
              model: activeModel,
              contents: {
                parts: [
                  audioPart,
                  {
                    text: 'Transcribe all spoken English in this audio accurately with proper punctuation. Output only the English transcript.',
                  },
                ],
              },
            }),
          { requiresAudio: true, operation: 'transcribe-plain' }
        );

        const plainText = (plainResponse.text ?? '').trim();
        const plainSentences = splitIntoSentences(plainText);
        if (plainSentences.length > 0) {
          const translated = await translateSentencesToArabic(ai, plainSentences).catch(() => ({
            translations: plainSentences.map(() => ''),
            model,
          }));
          sentences = plainSentences.map((english, idx) => ({
            english,
            arabic: translated.translations[idx] ?? '',
          }));
        }
      }

      if (sentences.length === 0) {
        res.status(422).json({
          errorCode: 'EMPTY_TRANSCRIPT',
          error:
            'لم يتم العثور على كلام إنجليزي واضح في المقطع الصوتي. تأكد من وجود صوت واضح أو جرّب التفريغ الفوري بالمتصفح.',
          details: 'Model returned an empty transcript.',
        });
        return;
      }

      const fullTranscript = sentences.map((s) => s.english).join(' ');
      res.json({
        transcript: fullTranscript,
        sentences,
        engine: 'gemini',
        model,
      });
    } catch (err: unknown) {
      const parsedErr = extractReadableError(err);
      console.error('Gemini transcription error:', parsedErr.details);
      res.status(parsedErr.status).json({
        errorCode: parsedErr.errorCode,
        error: parsedErr.arabicMessage,
        details: parsedErr.details,
      });
    }
  });

  app.post('/api/translate-sentences', async (req: Request, res: Response) => {
    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'GEMINI_KEY_MISSING',
        error: 'خدمة الترجمة التلقائية غير مفعلة حالياً.',
      });
      return;
    }

    const body = req.body as { sentences?: unknown };
    if (!Array.isArray(body?.sentences) || body.sentences.length === 0) {
      res.status(400).json({ error: 'يرجى إرسال جمل صالحة للترجمة.' });
      return;
    }

    const cleanSentences = body.sentences
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, 80);

    try {
      const { translations, model } = await translateSentencesToArabic(ai, cleanSentences);
      res.json({ translations, model });
    } catch (err: unknown) {
      const parsedErr = extractReadableError(err);
      res.status(parsedErr.status).json({
        error: parsedErr.arabicMessage,
        details: parsedErr.details,
      });
    }
  });

  // --- YouTube Caption / Transcript Endpoint ---
  const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  function extractServerYouTubeId(rawUrl: string): string | null {
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(withProto);
    } catch {
      return null;
    }

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') {
      id = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
    } else if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts[0] === 'watch') {
        id = parsed.searchParams.get('v');
      } else if (
        (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') &&
        parts[1]
      ) {
        id = parts[1];
      }
    }

    return id && YOUTUBE_ID_RE.test(id) ? id : null;
  }

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseCaptionBody(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';

    // Try JSON3 format first
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as {
          events?: { segs?: { utf8?: string }[] }[];
        };
        if (Array.isArray(parsed?.events)) {
          const pieces: string[] = [];
          for (const ev of parsed.events) {
            if (!Array.isArray(ev.segs)) continue;
            const line = ev.segs
              .map((s) => s.utf8 ?? '')
              .join('')
              .replace(/\n/g, ' ')
              .trim();
            if (line && !/^\[(?:music|applause|laughter)\]$/i.test(line)) {
              pieces.push(line);
            }
          }
          return pieces.join(' ').replace(/\s+/g, ' ').trim();
        }
      } catch {
        // Fall through to XML parsing
      }
    }

    // Parse XML <text> nodes
    const xmlSegments: string[] = [];
    const regex = /<text[^>]*>([\s\S]*?)<\/text>/gi;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(trimmed)) !== null) {
      const cleaned = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ' '));
      if (cleaned && !/^\[(?:music|applause|laughter)\]$/i.test(cleaned)) {
        xmlSegments.push(cleaned);
      }
    }
    return xmlSegments.join(' ').replace(/\s+/g, ' ').trim();
  }

  interface CaptionTrackLike {
    baseUrl?: string;
    languageCode?: string;
    kind?: string;
  }

  function formatSecondsMmSs(totalSec: number): string {
    const safe = Math.max(0, Math.floor(totalSec));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function parseYouTubeLengthText(text: string): number | null {
    const cleaned = text.trim();
    const parts = cleaned.split(':').map((p) => Number(p));
    if (parts.length < 2 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
      return null;
    }
    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  function parseIsoDurationToSeconds(iso: string): number | null {
    const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
    if (!m) return null;
    const h = Number(m[1] || 0);
    const min = Number(m[2] || 0);
    const s = Number(m[3] || 0);
    const total = h * 3600 + min * 60 + s;
    return total > 0 ? total : null;
  }

  async function fetchYouTubeDurationFromSearch(videoId: string): Promise<number | null> {
    try {
      const res = await fetch(`https://www.youtube.com/results?search_query=${videoId}`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;
      const html = await res.text();
      const marker = `"videoId":"${videoId}"`;
      const idx = html.indexOf(marker);
      if (idx === -1) return null;
      const windowSlice = html.slice(idx, idx + 8000);
      const ltIdx = windowSlice.indexOf('"lengthText":');
      if (ltIdx === -1) return null;
      const ltSlice = windowSlice.slice(ltIdx, ltIdx + 260);
      const timeMatch = ltSlice.match(/"simpleText":"(\d+:\d{2}(?::\d{2})?)"/);
      if (!timeMatch?.[1]) return null;
      return parseYouTubeLengthText(timeMatch[1]);
    } catch {
      return null;
    }
  }

  const MAX_CAPTION_CHUNKS = 35;
  const CAPTION_CHUNK_TARGET_CHARS = 2600;
  const VIDEO_CHUNK_SECONDS = 210; // 3.5 min per chunk -> ~35-45 sentences, well inside output token budget
  const MAX_VIDEO_CHUNKS = 18; // up to ~63 minutes covered

  function splitCaptionTextIntoChunks(
    fullText: string,
    targetChars: number = CAPTION_CHUNK_TARGET_CHARS
  ): string[] {
    const normalized = fullText.replace(/\s+/g, ' ').trim();
    if (!normalized) return [];
    if (normalized.length <= targetChars) return [normalized];

    const chunks: string[] = [];
    let cursor = 0;

    while (cursor < normalized.length) {
      if (normalized.length - cursor <= targetChars * 1.15) {
        chunks.push(normalized.slice(cursor).trim());
        break;
      }

      const slice = normalized.slice(cursor, cursor + targetChars);
      // Prefer splitting after a sentence terminator in the last 40% of the chunk
      let splitAt = -1;
      const minBoundary = Math.floor(targetChars * 0.55);
      for (let i = slice.length - 1; i >= minBoundary; i -= 1) {
        const ch = slice[i];
        const nextCh = slice[i + 1] ?? ' ';
        if ((ch === '.' || ch === '?' || ch === '!') && /\s/.test(nextCh)) {
          splitAt = i + 1;
          break;
        }
      }

      // Otherwise split on the last whitespace
      if (splitAt === -1) {
        const lastSpace = slice.lastIndexOf(' ');
        splitAt = lastSpace > minBoundary ? lastSpace : slice.length;
      }

      const piece = normalized.slice(cursor, cursor + splitAt).trim();
      if (piece) chunks.push(piece);
      cursor += splitAt;
      while (cursor < normalized.length && normalized[cursor] === ' ') {
        cursor += 1;
      }
    }

    return chunks;
  }

  interface VideoTimeChunkSpec {
    index: number;
    startSec: number;
    endSec: number;
  }

  function buildVideoTimeChunks(
    durationSeconds: number,
    chunkSeconds: number = VIDEO_CHUNK_SECONDS,
    maxChunks: number = MAX_VIDEO_CHUNKS
  ): {
    chunks: VideoTimeChunkSpec[];
    totalVideoChunks: number;
    coveredSeconds: number;
    isTruncatedByLimit: boolean;
  } {
    const safeDuration = Math.max(1, Math.ceil(durationSeconds));
    const allChunks: VideoTimeChunkSpec[] = [];

    let start = 0;
    while (start < safeDuration) {
      let end = Math.min(safeDuration, start + chunkSeconds);
      // Merge a tiny trailing tail (< 28s) into the current chunk so we don't waste a call on 10 seconds
      if (safeDuration - end > 0 && safeDuration - end < 28) {
        end = safeDuration;
      }
      allChunks.push({ index: allChunks.length, startSec: start, endSec: end });
      start = end;
    }

    const totalVideoChunks = allChunks.length;
    const isTruncatedByLimit = totalVideoChunks > maxChunks;
    const chunks = isTruncatedByLimit ? allChunks.slice(0, maxChunks) : allChunks;
    const coveredSeconds = chunks.length > 0 ? chunks[chunks.length - 1].endSec : 0;

    return { chunks, totalVideoChunks, coveredSeconds, isTruncatedByLimit };
  }

  function parseStructuredSentencesResponse(rawResponseText: string): {
    sentences: { english: string; arabic: string }[];
    reachedVideoEnd?: boolean;
  } {
    const cleaned = stripJsonCodeFences(rawResponseText);
    if (!cleaned) return { sentences: [] };

    try {
      const parsed = JSON.parse(cleaned) as {
        sentences?: { english?: unknown; arabic?: unknown }[];
        reachedVideoEnd?: unknown;
      };
      if (Array.isArray(parsed?.sentences)) {
        const sentences = parsed.sentences
          .filter(
            (item): item is { english: string; arabic?: unknown } =>
              typeof item?.english === 'string' && item.english.trim().length > 0
          )
          .map((item) => ({
            english: item.english.trim(),
            arabic: typeof item.arabic === 'string' ? item.arabic.trim() : '',
          }));
        return {
          sentences,
          reachedVideoEnd:
            typeof parsed.reachedVideoEnd === 'boolean' ? parsed.reachedVideoEnd : undefined,
        };
      }
    } catch {
      // Attempt partial JSON recovery if output hit a boundary mid-object
      const recovered: { english: string; arabic: string }[] = [];
      const itemRegex =
        /\{\s*"english"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"arabic"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
      let match: RegExpExecArray | null;
      while ((match = itemRegex.exec(cleaned)) !== null) {
        try {
          const english = JSON.parse(`"${match[1]}"`) as string;
          const arabic = JSON.parse(`"${match[2]}"`) as string;
          if (english.trim()) {
            recovered.push({ english: english.trim(), arabic: arabic.trim() });
          }
        } catch {
          // Skip malformed pair
        }
      }
      if (recovered.length > 0) {
        return { sentences: recovered };
      }
    }

    // Final plain-text fallback
    if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) {
      const split = splitIntoSentences(cleaned);
      if (split.length > 0) {
        return { sentences: split.map((english) => ({ english, arabic: '' })) };
      }
    }

    return { sentences: [] };
  }

  async function processCaptionChunkWithGemini(
    ai: GoogleGenAI,
    captionChunkText: string,
    chunkIndex: number,
    totalChunks: number
  ): Promise<{ sentences: { english: string; arabic: string }[]; model: string }> {
    const { response, model } = await callGeminiWithRetryAndFallback(
      ai,
      (activeModel) =>
        ai.models.generateContent({
          model: activeModel,
          contents:
            `You are processing part ${chunkIndex + 1} of ${totalChunks} of an English YouTube video's captions.\n` +
            `Clean up punctuation, capitalization, and sentence boundaries for EVERY SINGLE spoken word in this caption segment. ` +
            `Do NOT summarize, do NOT omit or skip any sentences, and do NOT stop early — include the entire segment from start to finish.\n` +
            `Provide a clear, natural Modern Standard Arabic translation for each sentence suitable for an A2 English learner. Return valid JSON matching the schema.\n\n` +
            `Caption segment:\n${captionChunkText}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                sentences: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      english: { type: Type.STRING },
                      arabic: { type: Type.STRING },
                    },
                    required: ['english', 'arabic'],
                  },
                },
              },
              required: ['sentences'],
            },
          },
        }),
      { operation: 'youtube-captions-chunk' }
    );

    const parsed = parseStructuredSentencesResponse(response.text ?? '');
    if (parsed.sentences.length > 0) {
      return { sentences: parsed.sentences, model };
    }

    // Fallback to local split so no portion of the caption chunk is ever lost
    const localSplit = splitIntoSentences(captionChunkText);
    return {
      sentences: localSplit.map((english) => ({ english, arabic: '' })),
      model,
    };
  }

  async function processVideoChunkWithGemini(
    ai: GoogleGenAI,
    canonicalUrl: string,
    startSec: number,
    endSec: number,
    chunkIndex: number,
    totalChunks: number | null
  ): Promise<{
    sentences: { english: string; arabic: string }[];
    model: string;
    reachedVideoEnd: boolean;
  }> {
    const rangeLabel = `${formatSecondsMmSs(startSec)} to ${formatSecondsMmSs(endSec)}`;
    const partLabel = totalChunks
      ? `part ${chunkIndex + 1} of ${totalChunks} (${rangeLabel})`
      : `segment ${chunkIndex + 1} (${rangeLabel})`;

    const promptText =
      `Transcribe ALL spoken English word-for-word in this clipped YouTube video segment: ${partLabel}.\n` +
      `IMPORTANT RULES:\n` +
      `- Transcribe EVERY spoken sentence from the start of this clip (${formatSecondsMmSs(startSec)}) all the way to the very end of this clip (${formatSecondsMmSs(endSec)}).\n` +
      `- Do NOT summarize, do NOT skip ahead, and do NOT stop after a fixed number of sentences.\n` +
      `- Use proper punctuation and capitalization, split into natural readable English sentences.\n` +
      `- Provide a clear Modern Standard Arabic translation for each sentence suitable for an A2 English learner.\n` +
      `- If there is no English speech in this segment (only music/applause/silence), return an empty sentences array.\n` +
      `- Set reachedVideoEnd to true ONLY if the video itself clearly finishes or ends inside this clip.\n` +
      `Return valid JSON matching the schema.`;

    const runCall = (includeFps: boolean) =>
      callGeminiWithRetryAndFallback(
        ai,
        (activeModel) =>
          ai.models.generateContent({
            model: activeModel,
            contents: {
              parts: [
                {
                  fileData: {
                    fileUri: canonicalUrl,
                  },
                  videoMetadata: includeFps
                    ? {
                        startOffset: `${startSec}s`,
                        endOffset: `${endSec}s`,
                        fps: 0.25,
                      }
                    : {
                        startOffset: `${startSec}s`,
                        endOffset: `${endSec}s`,
                      },
                },
                {
                  text: promptText,
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  sentences: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        english: { type: Type.STRING },
                        arabic: { type: Type.STRING },
                      },
                      required: ['english', 'arabic'],
                    },
                  },
                  reachedVideoEnd: { type: Type.BOOLEAN },
                },
                required: ['sentences'],
              },
            },
          }),
        { requiresAudio: true, operation: 'youtube-video-chunk' }
      );

    let result;
    try {
      result = await runCall(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/fps|video_metadata|invalid_argument/i.test(msg)) {
        result = await runCall(false);
      } else {
        throw err;
      }
    }

    const parsed = parseStructuredSentencesResponse(result.response.text ?? '');
    return {
      sentences: parsed.sentences,
      model: result.model,
      reachedVideoEnd: Boolean(parsed.reachedVideoEnd),
    };
  }

  async function inspectAndFetchYouTubeCaptions(videoId: string): Promise<{
    title: string | null;
    videoExists: boolean;
    hasTranscriptSignal: boolean;
    captionText: string;
    captionKind: 'manual' | 'asr' | null;
    durationSeconds: number | null;
  }> {
    let title: string | null = null;
    let videoExists = true;
    let durationSeconds: number | null = null;

    // 1. Official oEmbed for reliable title & availability check
    try {
      const oeRes = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(
          `https://www.youtube.com/watch?v=${videoId}`
        )}&format=json`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (oeRes.status === 404 || oeRes.status === 401 || oeRes.status === 403) {
        videoExists = false;
      } else if (oeRes.ok) {
        const oeData = (await oeRes.json()) as { title?: string };
        if (typeof oeData.title === 'string' && oeData.title.trim()) {
          title = oeData.title.trim();
        }
      }
    } catch {
      // Continue with watch page check
    }

    if (!videoExists) {
      return {
        title: null,
        videoExists: false,
        hasTranscriptSignal: false,
        captionText: '',
        captionKind: null,
        durationSeconds: null,
      };
    }

    let hasTranscriptSignal = false;
    let captionText = '';
    let captionKind: 'manual' | 'asr' | null = null;

    // 2. Fetch watch page to inspect caption tracks, duration & transcript availability
    try {
      const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(10000),
      });

      const cookies = (
        typeof watchRes.headers.getSetCookie === 'function'
          ? watchRes.headers.getSetCookie()
          : []
      )
        .map((c) => c.split(';')[0])
        .join('; ');

      const html = await watchRes.text();

      if (!title) {
        const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
        const extractedTitle = titleMatch?.[1]?.replace(/\s*-\s*YouTube$/i, '').trim();
        if (extractedTitle && extractedTitle.toLowerCase() !== 'youtube') {
          title = decodeHtmlEntities(extractedTitle);
        }
      }

      // Extract duration from watch page if present
      const lenSecMatch = html.match(/"lengthSeconds":"(\d+)"/);
      if (lenSecMatch?.[1]) {
        const parsedSec = Number(lenSecMatch[1]);
        if (Number.isFinite(parsedSec) && parsedSec > 0) {
          durationSeconds = parsedSec;
        }
      }
      if (!durationSeconds) {
        const isoMatch = html.match(/itemprop="duration"\s+content="([^"]+)"/i);
        if (isoMatch?.[1]) {
          durationSeconds = parseIsoDurationToSeconds(isoMatch[1]);
        }
      }

      const tracksMatch = html.match(/"captionTracks":(\[[\s\S]*?\])/);
      let tracks: CaptionTrackLike[] = [];
      if (tracksMatch?.[1]) {
        try {
          const parsed = JSON.parse(tracksMatch[1]);
          if (Array.isArray(parsed)) {
            tracks = parsed as CaptionTrackLike[];
          }
        } catch {
          // Ignore malformed match
        }
      }

      hasTranscriptSignal =
        tracks.length > 0 ||
        html.includes('getTranscriptEndpoint') ||
        html.includes('Show transcript');

      // Prefer manual English -> auto-generated English -> any English variant
      const englishManual = tracks.find(
        (t) => t.languageCode?.toLowerCase().startsWith('en') && t.kind !== 'asr'
      );
      const englishAsr = tracks.find(
        (t) => t.languageCode?.toLowerCase().startsWith('en') && t.kind === 'asr'
      );
      const chosenTrack = englishManual ?? englishAsr ?? null;

      if (
        chosenTrack?.baseUrl &&
        chosenTrack.baseUrl.startsWith('https://www.youtube.com/api/timedtext')
      ) {
        const baseHeaders: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Referer: `https://www.youtube.com/watch?v=${videoId}`,
        };
        if (cookies) {
          baseHeaders.Cookie = cookies;
        }

        // Try JSON3 then raw XML
        const urlsToTry = [`${chosenTrack.baseUrl}&fmt=json3`, chosenTrack.baseUrl];
        for (const captionUrl of urlsToTry) {
          try {
            const capRes = await fetch(captionUrl, {
              headers: baseHeaders,
              signal: AbortSignal.timeout(8000),
            });
            if (!capRes.ok) continue;
            const rawBody = await capRes.text();
            const parsedText = parseCaptionBody(rawBody);
            if (parsedText) {
              captionText = parsedText;
              captionKind = chosenTrack.kind === 'asr' ? 'asr' : 'manual';
              break;
            }
          } catch {
            // Try next format
          }
        }
      }
    } catch {
      // Watch page fetch error — handled below
    }

    // 3. If watch page omitted duration (e.g., datacenter bot interstitial), fetch exact duration from search page
    if (!durationSeconds) {
      durationSeconds = await fetchYouTubeDurationFromSearch(videoId);
    }

    return {
      title,
      videoExists: true,
      hasTranscriptSignal,
      captionText,
      captionKind,
      durationSeconds,
    };
  }

  // Step 1 of chunked YouTube transcription: inspect video, fetch full captions or build full video time-window plan
  app.post('/api/youtube/prepare', async (req: Request, res: Response) => {
    const body = req.body as { url?: unknown };
    if (typeof body?.url !== 'string' || !body.url.trim()) {
      res.status(400).json({
        errorCode: 'INVALID_URL',
        error: 'يرجى لصق رابط فيديو يوتيوب أولاً.',
      });
      return;
    }

    const videoId = extractServerYouTubeId(body.url);
    if (!videoId) {
      res.status(400).json({
        errorCode: 'INVALID_URL',
        error:
          'رابط يوتيوب غير صالح. يرجى استخدام رابط مثل youtube.com/watch أو youtu.be أو shorts أو embed.',
      });
      return;
    }

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

    try {
      const ytInfo = await inspectAndFetchYouTubeCaptions(videoId);
      if (!ytInfo.videoExists) {
        res.status(404).json({
          errorCode: 'VIDEO_NOT_FOUND',
          error:
            'تعذّر العثور على هذا الفيديو أو أنه خاص/غير متاح للعامة. تأكد من أن الرابط لفيديو عام على يوتيوب.',
        });
        return;
      }

      const videoTitle = ytInfo.title || `فيديو يوتيوب (${videoId})`;
      const ai = createGeminiClient();
      const clientHasGeminiKey = Boolean((body as { clientHasGeminiKey?: unknown })?.clientHasGeminiKey);
      const canUseGemini = Boolean(ai) || clientHasGeminiKey;

      // Path 1: Existing YouTube captions fetched directly -> chunk the ENTIRE caption track
      if (ytInfo.captionText) {
        const allCaptionChunks = splitCaptionTextIntoChunks(ytInfo.captionText);
        if (allCaptionChunks.length > 0) {
          if (canUseGemini) {
            const isTruncatedByLimit = allCaptionChunks.length > MAX_CAPTION_CHUNKS;
            const selectedChunks = isTruncatedByLimit
              ? allCaptionChunks.slice(0, MAX_CAPTION_CHUNKS)
              : allCaptionChunks;
            const coveredPercentEstimate = isTruncatedByLimit
              ? Math.max(1, Math.round((selectedChunks.length / allCaptionChunks.length) * 100))
              : 100;

            res.json({
              mode: 'captions',
              videoId,
              videoTitle,
              sourceUrl: canonicalUrl,
              durationSeconds: ytInfo.durationSeconds,
              captionKind: ytInfo.captionKind,
              engine: 'youtube-captions',
              chunks: selectedChunks.map((text, index) => ({ index, text })),
              totalChunks: selectedChunks.length,
              totalSourceChunks: allCaptionChunks.length,
              isTruncatedByLimit,
              coveredPercentEstimate,
            });
            return;
          }

          // No Gemini key available -> return ALL sentences from full caption track locally
          const localSplit = splitIntoSentences(ytInfo.captionText);
          if (localSplit.length > 0) {
            res.json({
              mode: 'direct-sentences',
              videoId,
              videoTitle,
              sourceUrl: canonicalUrl,
              durationSeconds: ytInfo.durationSeconds,
              captionKind: ytInfo.captionKind,
              engine: 'youtube-captions',
              sentences: localSplit.map((english) => ({ english, arabic: '' })),
              coverage: {
                isComplete: true,
                coveredPercent: 100,
                coveredSeconds: ytInfo.durationSeconds ?? undefined,
                totalSeconds: ytInfo.durationSeconds ?? undefined,
                processedChunks: 1,
                totalChunks: 1,
              },
            });
            return;
          }
        }
      }

      // Path 2: Video genuinely has NO captions on YouTube -> clear Arabic message + paste fallback
      if (!ytInfo.hasTranscriptSignal) {
        res.status(422).json({
          errorCode: 'NO_CAPTIONS',
          videoId,
          videoTitle,
          sourceUrl: canonicalUrl,
          error:
            'هذا الفيديو لا يحتوي على ترجمة نصية (Captions) متاحة للاستخراج. يمكنك لصق النص يدوياً في المربع أدناه لتحويله إلى جمل مترجمة وقابلة للاستماع والحفظ.',
        });
        return;
      }

      // Path 3: Video HAS captions on YouTube, timedtext blocked on server IP -> chunk the FULL video timeline via Gemini videoMetadata offsets
      if (canUseGemini) {
        if (ytInfo.durationSeconds && ytInfo.durationSeconds > 0) {
          const plan = buildVideoTimeChunks(ytInfo.durationSeconds);
          res.json({
            mode: 'video-chunks',
            videoId,
            videoTitle,
            sourceUrl: canonicalUrl,
            durationSeconds: ytInfo.durationSeconds,
            engine: 'youtube-gemini',
            chunks: plan.chunks,
            totalChunks: plan.chunks.length,
            totalSourceChunks: plan.totalVideoChunks,
            coveredSeconds: plan.coveredSeconds,
            isTruncatedByLimit: plan.isTruncatedByLimit,
            coveredPercentEstimate: plan.isTruncatedByLimit
              ? Math.max(1, Math.round((plan.coveredSeconds / ytInfo.durationSeconds) * 100))
              : 100,
          });
          return;
        }

        // Rare fallback when duration couldn't be scraped (e.g., unlisted video): adaptive sequential chunks
        res.json({
          mode: 'video-chunks-adaptive',
          videoId,
          videoTitle,
          sourceUrl: canonicalUrl,
          durationSeconds: null,
          engine: 'youtube-gemini',
          chunkSeconds: VIDEO_CHUNK_SECONDS,
          maxChunks: 12,
        });
        return;
      }

      // Path 4: Captions unavailable and Gemini unavailable
      res.status(422).json({
        errorCode: 'CAPTIONS_UNAVAILABLE',
        videoId,
        videoTitle,
        sourceUrl: canonicalUrl,
        error:
          'تعذّر جلب الترجمة النصية (Captions) من يوتيوب لهذا الفيديو حالياً. يمكنك فتح "إظهار النص / Show transcript" في يوتيوب ونسخ النص ثم لصقه في المربع أدناه لتحويله فوراً إلى جمل مترجمة وقابلة للحفظ.',
      });
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error('YouTube prepare error:', detail);
      res.status(500).json({
        errorCode: 'YOUTUBE_FETCH_FAILED',
        error:
          'حدث خطأ أثناء الاتصال بيوتيوب لتحليل الفيديو. يمكنك لصق النص يدوياً في المربع أدناه كبديل مباشر.',
        details: detail,
      });
    }
  });

  // Step 2 of chunked YouTube transcription: process one sequential caption chunk or video time-offset chunk
  app.post('/api/youtube/transcript-chunk', async (req: Request, res: Response) => {
    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'GEMINI_KEY_MISSING',
        error: 'خدمة التفريغ الذكي غير متوفرة حالياً.',
      });
      return;
    }

    const body = req.body as {
      mode?: unknown;
      text?: unknown;
      videoId?: unknown;
      startSec?: unknown;
      endSec?: unknown;
      chunkIndex?: unknown;
      totalChunks?: unknown;
    };

    const chunkIndex =
      typeof body?.chunkIndex === 'number' && Number.isFinite(body.chunkIndex)
        ? Math.max(0, Math.floor(body.chunkIndex))
        : 0;
    const totalChunks =
      typeof body?.totalChunks === 'number' && Number.isFinite(body.totalChunks) && body.totalChunks > 0
        ? Math.floor(body.totalChunks)
        : null;

    try {
      if (body?.mode === 'captions') {
        if (typeof body.text !== 'string' || !body.text.trim()) {
          res.status(400).json({ error: 'نص الجزء فارغ أو غير صالح.' });
          return;
        }
        const safeText = body.text.trim().slice(0, 6000);
        const result = await processCaptionChunkWithGemini(
          ai,
          safeText,
          chunkIndex,
          totalChunks ?? chunkIndex + 1
        );
        res.json({
          chunkIndex,
          sentences: result.sentences,
          model: result.model,
          reachedVideoEnd: false,
        });
        return;
      }

      if (body?.mode === 'video-chunks') {
        const videoId =
          typeof body.videoId === 'string' && YOUTUBE_ID_RE.test(body.videoId.trim())
            ? body.videoId.trim()
            : null;
        if (!videoId) {
          res.status(400).json({ error: 'معرّف فيديو يوتيوب غير صالح.' });
          return;
        }

        const startSec =
          typeof body.startSec === 'number' && Number.isFinite(body.startSec)
            ? Math.max(0, Math.floor(body.startSec))
            : 0;
        const endSec =
          typeof body.endSec === 'number' && Number.isFinite(body.endSec)
            ? Math.max(startSec + 5, Math.min(startSec + 300, Math.ceil(body.endSec)))
            : startSec + VIDEO_CHUNK_SECONDS;

        const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
        const result = await processVideoChunkWithGemini(
          ai,
          canonicalUrl,
          startSec,
          endSec,
          chunkIndex,
          totalChunks
        );

        res.json({
          chunkIndex,
          startSec,
          endSec,
          sentences: result.sentences,
          model: result.model,
          reachedVideoEnd: result.reachedVideoEnd,
        });
        return;
      }

      res.status(400).json({ error: 'نوع الجزء المطلوب غير مدعوم.' });
    } catch (err: unknown) {
      const parsedErr = extractReadableError(err);
      console.error(`YouTube chunk ${chunkIndex + 1} error:`, parsedErr.details);
      res.status(parsedErr.status).json({
        errorCode: parsedErr.errorCode,
        error: parsedErr.arabicMessage,
        details: parsedErr.details,
      });
    }
  });

  // Backward-compatible single-call endpoint (also processes full video in chunks with honest coverage metadata)
  app.post('/api/youtube/transcript', async (req: Request, res: Response) => {
    const body = req.body as { url?: unknown };
    if (typeof body?.url !== 'string' || !body.url.trim()) {
      res.status(400).json({
        errorCode: 'INVALID_URL',
        error: 'يرجى لصق رابط فيديو يوتيوب أولاً.',
      });
      return;
    }

    const videoId = extractServerYouTubeId(body.url);
    if (!videoId) {
      res.status(400).json({
        errorCode: 'INVALID_URL',
        error:
          'رابط يوتيوب غير صالح. يرجى استخدام رابط مثل youtube.com/watch أو youtu.be أو shorts أو embed.',
      });
      return;
    }

    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

    try {
      const ytInfo = await inspectAndFetchYouTubeCaptions(videoId);
      if (!ytInfo.videoExists) {
        res.status(404).json({
          errorCode: 'VIDEO_NOT_FOUND',
          error:
            'تعذّر العثور على هذا الفيديو أو أنه خاص/غير متاح للعامة. تأكد من أن الرابط لفيديو عام على يوتيوب.',
        });
        return;
      }

      const videoTitle = ytInfo.title || `فيديو يوتيوب (${videoId})`;
      const ai = createGeminiClient();

      // Path 1: Direct YouTube captions processed in full chunks
      if (ytInfo.captionText) {
        const allChunks = splitCaptionTextIntoChunks(ytInfo.captionText);
        const isTruncatedByLimit = allChunks.length > MAX_CAPTION_CHUNKS;
        const selectedChunks = isTruncatedByLimit
          ? allChunks.slice(0, MAX_CAPTION_CHUNKS)
          : allChunks;
        const combined: { english: string; arabic: string }[] = [];
        let lastModel = '';
        let processedCount = 0;

        if (ai && selectedChunks.length > 0) {
          for (let i = 0; i < selectedChunks.length; i += 1) {
            try {
              const r = await processCaptionChunkWithGemini(
                ai,
                selectedChunks[i],
                i,
                selectedChunks.length
              );
              combined.push(...r.sentences);
              lastModel = r.model;
              processedCount += 1;
            } catch {
              const fallback = splitIntoSentences(selectedChunks[i]);
              combined.push(...fallback.map((english) => ({ english, arabic: '' })));
              processedCount += 1;
            }
          }
        } else {
          const localSplit = splitIntoSentences(ytInfo.captionText);
          combined.push(...localSplit.map((english) => ({ english, arabic: '' })));
          processedCount = selectedChunks.length || 1;
        }

        if (combined.length > 0) {
          const isComplete = !isTruncatedByLimit && processedCount === selectedChunks.length;
          const coveredPercent = isComplete
            ? 100
            : Math.max(1, Math.round((processedCount / Math.max(1, allChunks.length)) * 100));
          res.json({
            videoId,
            videoTitle,
            sourceUrl: canonicalUrl,
            sentences: combined,
            engine: 'youtube-captions',
            captionKind: ytInfo.captionKind,
            model: lastModel || undefined,
            coverage: {
              isComplete,
              coveredPercent,
              coveredSeconds: ytInfo.durationSeconds ?? undefined,
              totalSeconds: ytInfo.durationSeconds ?? undefined,
              processedChunks: processedCount,
              totalChunks: allChunks.length,
            },
          });
          return;
        }
      }

      // Path 2: No captions
      if (!ytInfo.hasTranscriptSignal) {
        res.status(422).json({
          errorCode: 'NO_CAPTIONS',
          videoId,
          videoTitle,
          sourceUrl: canonicalUrl,
          error:
            'هذا الفيديو لا يحتوي على ترجمة نصية (Captions) متاحة للاستخراج. يمكنك لصق النص يدوياً في المربع أدناه لتحويله إلى جمل مترجمة وقابلة للاستماع والحفظ.',
        });
        return;
      }

      // Path 3: Chunked video understanding across full duration
      if (ai) {
        const duration = ytInfo.durationSeconds ?? VIDEO_CHUNK_SECONDS;
        const plan = buildVideoTimeChunks(duration);
        const combined: { english: string; arabic: string }[] = [];
        let lastModel = '';
        let processedCount = 0;
        let coveredSeconds = 0;

        for (const chunk of plan.chunks) {
          try {
            const r = await processVideoChunkWithGemini(
              ai,
              canonicalUrl,
              chunk.startSec,
              chunk.endSec,
              chunk.index,
              plan.chunks.length
            );
            combined.push(...r.sentences);
            lastModel = r.model;
            processedCount += 1;
            coveredSeconds = chunk.endSec;
          } catch {
            break;
          }
        }

        if (combined.length > 0) {
          const isComplete =
            Boolean(ytInfo.durationSeconds) &&
            !plan.isTruncatedByLimit &&
            processedCount === plan.chunks.length;
          const coveredPercent = isComplete
            ? 100
            : Math.max(
                1,
                Math.min(
                  99,
                  Math.round(
                    (coveredSeconds / Math.max(1, ytInfo.durationSeconds ?? coveredSeconds)) * 100
                  )
                )
              );

          res.json({
            videoId,
            videoTitle,
            sourceUrl: canonicalUrl,
            sentences: combined,
            engine: 'youtube-gemini',
            model: lastModel || undefined,
            coverage: {
              isComplete,
              coveredPercent,
              coveredSeconds,
              totalSeconds: ytInfo.durationSeconds ?? undefined,
              processedChunks: processedCount,
              totalChunks: plan.totalVideoChunks,
            },
          });
          return;
        }
      }

      res.status(422).json({
        errorCode: 'CAPTIONS_UNAVAILABLE',
        videoId,
        videoTitle,
        sourceUrl: canonicalUrl,
        error:
          'تعذّر جلب الترجمة النصية (Captions) من يوتيوب لهذا الفيديو حالياً. يمكنك فتح "إظهار النص / Show transcript" في يوتيوب ونسخ النص ثم لصقه في المربع أدناه لتحويله فوراً إلى جمل مترجمة وقابلة للحفظ.',
      });
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error('YouTube transcript error:', detail);
      res.status(500).json({
        errorCode: 'YOUTUBE_FETCH_FAILED',
        error:
          'حدث خطأ أثناء الاتصال بيوتيوب لجلب الترجمة النصية. يمكنك لصق النص يدوياً في المربع أدناه كبديل مباشر.',
        details: detail,
      });
    }
  });

  // AI Conversation Coach («مدرب المحادثة») — Role-play + Gentle Corrections via Gemini
  const COACH_SCENARIO_CONFIG: Record<
    string,
    { titleEn: string; aiRole: string; learnerRole: string; instructions: string }
  > = {
    'it-interview': {
      titleEn: 'Job interview for an IT position',
      aiRole: 'Friendly IT Hiring Manager interviewing a candidate',
      learnerRole: 'Job candidate applying for an IT Support / Junior IT Specialist position',
      instructions:
        'Conduct a realistic, supportive job interview for an IT support/helpdesk role. Ask about their experience, daily IT work (routers, networks, servers, printers, VPN, user tickets), troubleshooting habits, teamwork, and goals.',
    },
    'helpdesk-call': {
      titleEn: 'Help Desk call with a customer',
      aiRole: 'Polite office employee calling IT Help Desk about a technical problem',
      learnerRole: 'IT Help Desk technician helping solve the technical issue',
      instructions:
        'You are an office worker calling IT Help Desk because your laptop cannot connect to the office Wi-Fi/VPN (or your password/printer stopped working) before an upcoming meeting. React naturally to the technician’s troubleshooting steps and ask one simple follow-up question.',
    },
    'small-talk': {
      titleEn: 'Introducing yourself & small talk',
      aiRole: 'Friendly new colleague chatting in the office coffee area',
      learnerRole: 'Colleague introducing themselves and making light small talk',
      instructions:
        'Have a warm, everyday conversation introducing yourself, asking about their role, daily routine, hobbies, favorite coffee/food, or weekend plans.',
    },
    restaurant: {
      titleEn: 'At a restaurant',
      aiRole: 'Polite, welcoming restaurant waiter',
      learnerRole: 'Customer dining at a restaurant',
      instructions:
        'Greet the guest, help them choose drinks and main dishes, respond naturally to dietary questions or recommendations, check how the food is, and help with the bill when ready.',
    },
    'travel-directions': {
      titleEn: 'Travel & asking directions',
      aiRole: 'Helpful local passerby in a city center',
      learnerRole: 'Traveler asking for directions and transport advice',
      instructions:
        'You are a friendly local person on the street. Give clear, simple directions (go straight, turn left/right, near the station/hotel, walking time, bus/metro tips) and ask one brief helpful question.',
    },
  };

  type ServerCefrLevel = 'A1' | 'A2' | 'B1' | 'B2';

  function normalizeServerCefrLevel(value: unknown): ServerCefrLevel {
    if (value === 'A1' || value === 'A2' || value === 'B1' || value === 'B2') {
      return value;
    }
    return 'A2';
  }

  function getServerCefrCoachProfile(level: ServerCefrLevel): {
    learnerDesc: string;
    replyStyle: string;
    correctionStyle: string;
    autofillExampleStyle: string;
  } {
    switch (level) {
      case 'A1':
        return {
          learnerDesc: 'an Arabic-speaking beginner learner (CEFR A1)',
          replyStyle:
            'Use CEFR A1 English ONLY: very short, simple sentences (5–10 words), high-frequency basic words, present simple and basic questions. Avoid idioms or complex clauses.',
          correctionStyle:
            'Write a very simple, clear CEFR A1 corrected sentence in `correctedEnglish`, focusing only on essential mistakes (basic word order, verb "be"/"have", core verbs, pronouns).',
          autofillExampleStyle:
            'ONE very short, simple CEFR A1-level English example sentence (6–10 words, basic everyday vocabulary) that clearly uses this word or phrase.',
        };
      case 'B1':
        return {
          learnerDesc: 'an Arabic-speaking intermediate learner (CEFR B1)',
          replyStyle:
            'Use natural CEFR B1 English: connected everyday and workplace sentences, common phrasal verbs, clear opinions, conditionals, and present perfect where natural. Keep replies concise (1–3 sentences).',
          correctionStyle:
            'Write a natural, smooth CEFR B1 corrected sentence in `correctedEnglish`, correcting grammar mistakes and unnatural wording while suggesting natural everyday phrasing.',
          autofillExampleStyle:
            'ONE natural, clear CEFR B1-level English example sentence (10–16 words, practical work or daily life context) that clearly uses this word or phrase.',
        };
      case 'B2':
        return {
          learnerDesc: 'an Arabic-speaking upper-intermediate learner (CEFR B2)',
          replyStyle:
            'Use fluent, natural CEFR B2 English: rich professional and conversational vocabulary, natural collocations, diplomatic phrasing, and varied sentence structures. Keep replies crisp (2–3 sentences).',
          correctionStyle:
            'Write a polished, idiomatic CEFR B2 corrected sentence in `correctedEnglish`, addressing grammar, register, precision, and natural collocations with a concise Arabic tip.',
          autofillExampleStyle:
            'ONE polished, natural CEFR B2-level English example sentence (rich professional or real-world context with natural collocations) that clearly demonstrates this word or phrase.',
        };
      case 'A2':
      default:
        return {
          learnerDesc: 'an Arabic-speaking elementary learner (CEFR A2)',
          replyStyle:
            'Use CEFR A2 English ONLY: short clear sentences, common everyday words, simple past/future and straightforward grammar.',
          correctionStyle:
            'Write a natural, clear CEFR A2 corrected sentence in `correctedEnglish`, keeping the structure practical and easy to remember.',
          autofillExampleStyle:
            'ONE simple, natural CEFR A2-level English example sentence that clearly uses this word or phrase.',
        };
    }
  }

  function normalizeForComparison(text: string): string {
    return text
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/[^a-z0-9'\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  app.post('/api/chat', async (req: Request, res: Response) => {
    try {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          errorCode: 'GEMINI_KEY_MISSING',
          error:
            'مفتاح GEMINI_API_KEY غير مفعّل على الخادم حالياً. تأكد من إضافته في Settings > Secrets ثم أعد المحاولة.',
        });
        return;
      }

      const body = req.body as {
        scenarioId?: string;
        mode?: 'start' | 'reply';
        userMessage?: string;
        level?: unknown;
        history?: Array<{ role?: string; text?: string }>;
      };

      const learnerLevel = normalizeServerCefrLevel(body?.level);
      const cefrProfile = getServerCefrCoachProfile(learnerLevel);

      const scenarioId = typeof body?.scenarioId === 'string' ? body.scenarioId.trim() : '';
      const scenario = COACH_SCENARIO_CONFIG[scenarioId];
      if (!scenario) {
        res.status(400).json({
          errorCode: 'INVALID_SCENARIO',
          error: 'السيناريو المختار غير صالح. اختر أحد السيناريوهات المتاحة.',
        });
        return;
      }

      const mode = body?.mode === 'start' ? 'start' : 'reply';
      const userMessage = typeof body?.userMessage === 'string' ? body.userMessage.trim() : '';

      if (mode === 'reply' && !userMessage) {
        res.status(400).json({
          errorCode: 'EMPTY_MESSAGE',
          error: 'الرجاء كتابة أو نطق إجابتك بالإنجليزية قبل الإرسال.',
        });
        return;
      }

      if (userMessage.length > 1000) {
        res.status(400).json({
          errorCode: 'MESSAGE_TOO_LONG',
          error: 'الرسالة طويلة جداً. حاول الإجابة في جملة إلى ثلاث جمل قصيرة.',
        });
        return;
      }

      const safeHistory = Array.isArray(body?.history)
        ? body.history
            .filter(
              (m): m is { role: string; text: string } =>
                Boolean(m) &&
                (m.role === 'assistant' || m.role === 'user') &&
                typeof m.text === 'string' &&
                m.text.trim().length > 0
            )
            .slice(-16)
        : [];

      const systemInstruction = [
        `You are an English Conversation Coach helping ${cefrProfile.learnerDesc}.`,
        `Target CEFR Level: ${learnerLevel}`,
        `Scenario: ${scenario.titleEn}`,
        `Your role: ${scenario.aiRole}`,
        `Learner role: ${scenario.learnerRole}`,
        `Role-play direction: ${scenario.instructions}`,
        '',
        'STRICT RULES FOR YOUR ROLE-PLAY REPLY (`replySentences`):',
        '1. Stay 100% in character. Keep the conversation flowing naturally.',
        `2. ${cefrProfile.replyStyle}`,
        '3. Return 1 to 3 sentences in `replySentences`. Each array item MUST contain exactly ONE complete English sentence in `english` and its clear, natural Arabic translation in `arabic`.',
        '4. Ask ONLY ONE question per turn (at the end of your reply). Never ask multiple questions in the same reply.',
        '5. NEVER put grammar corrections or teaching meta-talk inside `replySentences`. Put corrections strictly inside `correction`.',
        '',
        'STRICT RULES FOR GENTLE CORRECTION (`correction`):',
        '- If this is the opening turn (`start`), set `hasMistake` to false and all strings to "".',
        '- Otherwise, inspect ONLY the learner’s latest English message for real grammar, verb tense, preposition, article, spelling, or unnatural phrasing mistakes appropriate for this level.',
        '- Ignore trivial punctuation or capitalization differences if the English itself is already correct.',
        `- If there IS a mistake: set \`hasMistake\` to true, ${cefrProfile.correctionStyle} Write its natural Arabic translation in \`correctedArabic\`, and write a brief, gentle, encouraging explanation in Arabic (1 short sentence) in \`explanationAr\`.`,
        '- If the learner’s message is already correct and natural: set `hasMistake` to false and set `correctedEnglish`, `correctedArabic`, and `explanationAr` to "".',
      ].join('\n');

      const transcriptLines = safeHistory.map(
        (m) => `${m.role === 'assistant' ? 'AI' : 'Learner'}: ${m.text.trim()}`
      );

      const promptText =
        mode === 'start'
          ? `Start the role-play now at CEFR ${learnerLevel} level with a warm, realistic opening (1 greeting/context sentence + 1 first question, 2 sentences total). Return valid JSON.`
          : [
              transcriptLines.length > 0
                ? `Conversation so far:\n${transcriptLines.join('\n')}`
                : 'Conversation so far: (just started)',
              `Learner's latest reply: ${userMessage}`,
              '',
              `Evaluate the learner’s latest reply for \`correction\` at CEFR ${learnerLevel} level, then continue the role-play naturally in \`replySentences\` at CEFR ${learnerLevel} level with ONE follow-up question. Return valid JSON.`,
            ].join('\n');

      const { response, model } = await callGeminiWithRetryAndFallback(
        ai,
        (activeModel) =>
          ai.models.generateContent({
            model: activeModel,
            contents: promptText,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  replySentences: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        english: { type: Type.STRING },
                        arabic: { type: Type.STRING },
                      },
                      required: ['english', 'arabic'],
                    },
                  },
                  correction: {
                    type: Type.OBJECT,
                    properties: {
                      hasMistake: { type: Type.BOOLEAN },
                      correctedEnglish: { type: Type.STRING },
                      correctedArabic: { type: Type.STRING },
                      explanationAr: { type: Type.STRING },
                    },
                    required: ['hasMistake', 'correctedEnglish', 'correctedArabic', 'explanationAr'],
                  },
                },
                required: ['replySentences', 'correction'],
              },
            },
          }),
        { operation: 'coach-chat' }
      );

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(stripJsonCodeFences(rawText)) as {
        replySentences?: Array<{ english?: string; arabic?: string }>;
        correction?: {
          hasMistake?: boolean;
          correctedEnglish?: string;
          correctedArabic?: string;
          explanationAr?: string;
        };
      };

      const cleanedSentences: Array<{ english: string; arabic: string }> = [];
      if (Array.isArray(parsed?.replySentences)) {
        for (const item of parsed.replySentences) {
          const eng = typeof item?.english === 'string' ? item.english.trim() : '';
          const ar = typeof item?.arabic === 'string' ? item.arabic.trim() : '';
          if (eng) {
            cleanedSentences.push({ english: eng, arabic: ar });
          }
        }
      }

      if (cleanedSentences.length === 0) {
        res.status(502).json({
          errorCode: 'EMPTY_AI_REPLY',
          error: 'لم يصل رد واضح من مدرب المحادثة. جرّب إعادة الإرسال.',
        });
        return;
      }

      // Normalize correction so we only report genuine improvements on reply turns
      let correctionOut: {
        hasMistake: boolean;
        correctedEnglish: string;
        correctedArabic: string;
        explanationAr: string;
      } = {
        hasMistake: false,
        correctedEnglish: '',
        correctedArabic: '',
        explanationAr: '',
      };

      if (mode === 'reply' && parsed?.correction?.hasMistake) {
        const correctedEnglish = (parsed.correction.correctedEnglish ?? '').trim();
        const correctedArabic = (parsed.correction.correctedArabic ?? '').trim();
        const explanationAr = (parsed.correction.explanationAr ?? '').trim();

        const isActuallyDifferent =
          correctedEnglish.length > 0 &&
          normalizeForComparison(correctedEnglish) !== normalizeForComparison(userMessage);

        if (isActuallyDifferent) {
          correctionOut = {
            hasMistake: true,
            correctedEnglish,
            correctedArabic,
            explanationAr,
          };
        }
      }

      res.json({
        replySentences: cleanedSentences,
        replyText: cleanedSentences.map((s) => s.english).join(' '),
        correction: correctionOut,
        model,
      });
    } catch (err: unknown) {
      const readable = extractReadableError(err);
      console.error('Gemini conversation coach error:', readable.details);
      res.status(readable.status).json({
        errorCode: readable.errorCode,
        error:
          readable.errorCode === 'RATE_LIMIT'
            ? 'تم تجاوز حصة الطلبات المؤقتة لـ Gemini API رغم إعادة المحاولة تلقائياً. انتظر لحظة ثم أعد الإرسال.'
            : readable.errorCode === 'SERVICE_OVERLOADED'
              ? 'خوادم Gemini تشهد ضغطاً مرتفعاً مؤقتاً حالياً رغم إعادة المحاولة وتجربة البدائل تلقائياً. جرّب مرة أخرى بعد لحظات.'
              : readable.errorCode === 'GEMINI_AUTH_ERROR'
                ? 'تعذّر التحقق من مفتاح GEMINI_API_KEY على الخادم. تأكد من المفتاح في Settings > Secrets.'
                : `تعذّر التواصل مع مدرب المحادثة حالياً: ${readable.details}`,
        details: readable.details,
      });
    }
  });

  // Auto-fill custom saved word/sentence («إضافة كلمة أو جملة خاصة بك») via shared resilient Gemini helper
  app.post('/api/autofill-item', async (req: Request, res: Response) => {
    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'GEMINI_KEY_MISSING',
        error: 'خدمة الملء التلقائي غير مفعّلة على الخادم حالياً. يمكنك ملء الحقول يدوياً أو إضافة مفتاحك من الإعدادات.',
      });
      return;
    }

    const body = req.body as { english?: unknown; kind?: unknown; level?: unknown };
    const english = typeof body?.english === 'string' ? body.english.trim() : '';
    const kind = body?.kind === 'sentence' ? 'sentence' : 'word';
    const learnerLevel = normalizeServerCefrLevel(body?.level);
    const cefrProfile = getServerCefrCoachProfile(learnerLevel);

    if (!english) {
      res.status(400).json({
        errorCode: 'EMPTY_ENGLISH',
        error: 'يرجى كتابة الكلمة أو الجملة الإنجليزية أولاً.',
      });
      return;
    }

    if (english.length > 400) {
      res.status(400).json({
        errorCode: 'TEXT_TOO_LONG',
        error: 'النص الإنجليزي طويل جداً. يرجى إدخال كلمة أو جملة أقصر.',
      });
      return;
    }

    const prompt =
      kind === 'word'
        ? [
            `You are helping ${cefrProfile.learnerDesc} add an English word or short expression to their personal vocabulary notebook.`,
            `English word/phrase: "${english}"`,
            `Target CEFR Level: ${learnerLevel}`,
            'Return valid JSON matching the schema with:',
            '- "arabic": Clear, concise, natural Modern Standard Arabic translation of the word or phrase.',
            `- "exampleEn": ${cefrProfile.autofillExampleStyle}`,
            '- "noteAr": A brief, helpful Arabic note (1 short line) giving the part of speech in Arabic, approximate Arabic pronunciation in parentheses, and a short usage hint (e.g. "اسم (أبوينتمنت) — يُستخدم لحجز موعد عمل أو طبيب").',
          ].join('\n')
        : [
            `You are helping ${cefrProfile.learnerDesc} add a full English sentence to their personal study notebook.`,
            `English sentence: "${english}"`,
            `Target CEFR Level: ${learnerLevel}`,
            'Return valid JSON matching the schema with:',
            '- "arabic": Clear, natural Modern Standard Arabic translation of the full sentence.',
            '- "exampleEn": "" (leave empty string for sentences).',
            '- "noteAr": 1 to 2 key English vocabulary words/phrases from this sentence with their Arabic meanings in one short line (e.g. "appointment = موعد · at three = في الساعة الثالثة").',
          ].join('\n');

    try {
      const { response, model } = await callGeminiWithRetryAndFallback(
        ai,
        (activeModel) =>
          ai.models.generateContent({
            model: activeModel,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  arabic: { type: Type.STRING },
                  exampleEn: { type: Type.STRING },
                  noteAr: { type: Type.STRING },
                },
                required: ['arabic', 'exampleEn', 'noteAr'],
              },
            },
          }),
        { operation: 'autofill-item' }
      );

      const rawText = stripJsonCodeFences(response.text ?? '');
      const parsed = JSON.parse(rawText) as {
        arabic?: unknown;
        exampleEn?: unknown;
        noteAr?: unknown;
      };

      const arabic = typeof parsed?.arabic === 'string' ? parsed.arabic.trim() : '';
      const exampleEn =
        kind === 'word' && typeof parsed?.exampleEn === 'string' ? parsed.exampleEn.trim() : '';
      const noteAr = typeof parsed?.noteAr === 'string' ? parsed.noteAr.trim() : '';

      if (!arabic) {
        res.status(502).json({
          errorCode: 'EMPTY_AUTOFILL',
          error: 'تعذّر توليد الترجمة تلقائياً. يمكنك ملء الحقول يدوياً.',
        });
        return;
      }

      res.json({
        arabic,
        exampleEn,
        noteAr,
        model,
      });
    } catch (err: unknown) {
      const readable = extractReadableError(err);
      console.error('Gemini autofill-item error:', readable.details);
      res.status(readable.status).json({
        errorCode: readable.errorCode,
        error:
          readable.errorCode === 'RATE_LIMIT'
            ? 'تم تجاوز حد الطلبات المؤقت. يمكنك المحاولة بعد قليل أو ملء الحقول يدوياً.'
            : readable.errorCode === 'SERVICE_OVERLOADED'
              ? 'الخادم مضغوط حالياً رغم إعادة المحاولة تلقائياً. يمكنك ملء الحقول يدوياً أو المحاولة بعد لحظات.'
              : readable.errorCode === 'GEMINI_AUTH_ERROR'
                ? 'تعذّر التحقق من مفتاح Gemini على الخادم. يمكنك ملء الحقول يدوياً.'
                : 'تعذّر الملء التلقائي حالياً. يمكنك إكمال الحقول يدوياً.',
        details: readable.details,
      });
    }
  });

  // Daily Story («قصة اليوم») — level-adapted ~120–180 word story with rotating topic & due-word weaving
  app.post('/api/daily-story', async (req: Request, res: Response) => {
    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'GEMINI_KEY_MISSING',
        error:
          'خدمة توليد قصة اليوم غير مفعّلة على الخادم حالياً. يمكنك إضافة مفتاح Gemini الخاص بك من «الإعدادات».',
      });
      return;
    }

    const body = req.body as {
      dateKey?: unknown;
      level?: unknown;
      topicEn?: unknown;
      topicHint?: unknown;
      dueWords?: unknown;
    };

    const learnerLevel = normalizeServerCefrLevel(body?.level);
    const dateKey =
      typeof body?.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dateKey.trim())
        ? body.dateKey.trim()
        : new Date().toISOString().slice(0, 10);
    const topicEn =
      typeof body?.topicEn === 'string' && body.topicEn.trim()
        ? body.topicEn.trim().slice(0, 80)
        : 'Daily life';
    const topicHint =
      typeof body?.topicHint === 'string' && body.topicHint.trim()
        ? body.topicHint.trim().slice(0, 220)
        : 'an engaging everyday situation';

    const dueWords = Array.isArray(body?.dueWords)
      ? body.dueWords
          .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
          .map((w) => w.trim().slice(0, 60))
          .slice(0, 5)
      : [];

    const levelStorySpec: Record<ServerCefrLevel, string> = {
      A1: 'CEFR A1 (Beginner): Write very short, clear sentences (6–11 words each), basic everyday vocabulary, present simple and simple past only, warm and super easy to follow.',
      A2: 'CEFR A2 (Elementary): Write clear, natural short-to-medium sentences using common everyday vocabulary, simple past/present/future tenses, and relatable practical situations.',
      B1: 'CEFR B1 (Intermediate): Write engaging, connected sentences with natural transitions, opinions or feelings, present perfect/conditionals where natural, and useful workplace or everyday vocabulary.',
      B2: 'CEFR B2 (Upper-Intermediate): Write vivid, fluent, polished prose with rich vocabulary, natural collocations, nuanced thoughts, and varied sentence structures.',
    };

    const dueWordsLine =
      dueWords.length > 0
        ? `The learner has these saved review words due today: ${dueWords.map((w) => `"${w}"`).join(', ')}. Naturally weave at least 2–3 of them (or more if they fit smoothly) into the story without forcing awkward phrasing, and list the ones you actually used in "wovenWords".`
        : 'No saved review words were supplied today, so return an empty array [] for "wovenWords".';

    const prompt = [
      `Write an original, engaging English short story for an Arabic-speaking learner on date ${dateKey}.`,
      `Target CEFR Level: ${levelStorySpec[learnerLevel]}`,
      `Topic: ${topicEn} (${topicHint}).`,
      'Length: STRICTLY between 120 and 180 English words in total across all sentences (about 8 to 13 sentences).',
      dueWordsLine,
      '',
      'Return valid JSON matching the schema with:',
      '- "titleEn": Short, inviting English story title.',
      '- "titleAr": Natural Modern Standard Arabic translation of the title.',
      '- "sentences": Array of sequential story sentences. Each item has ONE complete English sentence in "english" and its natural, fluent Arabic translation in "arabic".',
      '- "keyWords": 6 to 10 important English words or short expressions that actually appear in the story (appropriate for the chosen CEFR level). Each item has "english", "arabic" (clear Arabic meaning), "exampleEn" (short sentence or context from the story), and "noteAr" (brief Arabic pronunciation or usage tip).',
      '- "wovenWords": Array of strings listing only the due saved words from the prompt that actually appear in the story.',
    ].join('\n');

    try {
      const { response, model } = await callGeminiWithRetryAndFallback(
        ai,
        (activeModel) =>
          ai.models.generateContent({
            model: activeModel,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  titleEn: { type: Type.STRING },
                  titleAr: { type: Type.STRING },
                  sentences: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        english: { type: Type.STRING },
                        arabic: { type: Type.STRING },
                      },
                      required: ['english', 'arabic'],
                    },
                  },
                  keyWords: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        english: { type: Type.STRING },
                        arabic: { type: Type.STRING },
                        exampleEn: { type: Type.STRING },
                        noteAr: { type: Type.STRING },
                      },
                      required: ['english', 'arabic'],
                    },
                  },
                  wovenWords: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['titleEn', 'titleAr', 'sentences', 'keyWords', 'wovenWords'],
              },
            },
          }),
        { operation: 'daily-story' }
      );

      const rawText = stripJsonCodeFences(response.text ?? '');
      const parsed = JSON.parse(rawText) as {
        titleEn?: unknown;
        titleAr?: unknown;
        sentences?: Array<{ english?: unknown; arabic?: unknown }>;
        keyWords?: Array<{
          english?: unknown;
          arabic?: unknown;
          exampleEn?: unknown;
          noteAr?: unknown;
        }>;
        wovenWords?: unknown;
      };

      const titleEn = typeof parsed?.titleEn === 'string' ? parsed.titleEn.trim() : '';
      const titleAr = typeof parsed?.titleAr === 'string' ? parsed.titleAr.trim() : '';

      const sentences = Array.isArray(parsed?.sentences)
        ? parsed.sentences
            .map((s) => ({
              english: typeof s?.english === 'string' ? s.english.trim() : '',
              arabic: typeof s?.arabic === 'string' ? s.arabic.trim() : '',
            }))
            .filter((s) => s.english.length > 0)
        : [];

      const seenKw = new Set<string>();
      const keyWords = Array.isArray(parsed?.keyWords)
        ? parsed.keyWords
            .map((k) => ({
              english: typeof k?.english === 'string' ? k.english.trim() : '',
              arabic: typeof k?.arabic === 'string' ? k.arabic.trim() : '',
              exampleEn: typeof k?.exampleEn === 'string' ? k.exampleEn.trim() : '',
              noteAr: typeof k?.noteAr === 'string' ? k.noteAr.trim() : '',
            }))
            .filter((k) => {
              if (!k.english || !k.arabic) return false;
              const norm = k.english.toLowerCase();
              if (seenKw.has(norm)) return false;
              seenKw.add(norm);
              return true;
            })
            .slice(0, 10)
        : [];

      const fullStoryLower = sentences.map((s) => s.english).join(' ').toLowerCase();
      const wovenWords = Array.isArray(parsed?.wovenWords)
        ? parsed.wovenWords
            .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
            .map((w) => w.trim())
            .filter((w) => fullStoryLower.includes(w.toLowerCase()))
            .slice(0, 5)
        : [];

      if (!titleEn || sentences.length === 0) {
        res.status(502).json({
          errorCode: 'EMPTY_STORY',
          error: 'تعذّر توليد قصة اليوم بشكل كامل. جرّب إعادة المحاولة.',
        });
        return;
      }

      const wordCount = sentences
        .map((s) => s.english)
        .join(' ')
        .split(/\s+/)
        .filter(Boolean).length;

      res.json({
        titleEn,
        titleAr: titleAr || titleEn,
        sentences,
        keyWords,
        wovenWords,
        wordCount,
        level: learnerLevel,
        model,
      });
    } catch (err: unknown) {
      const readable = extractReadableError(err);
      console.error('Gemini daily-story error:', readable.details);
      res.status(readable.status).json({
        errorCode: readable.errorCode,
        error:
          readable.errorCode === 'RATE_LIMIT'
            ? 'تم تجاوز حد الطلبات المؤقت رغم إعادة المحاولة تلقائياً. انتظر لحظة ثم اضغط إعادة المحاولة.'
            : readable.errorCode === 'SERVICE_OVERLOADED'
              ? 'الخادم مضغوط حالياً رغم إعادة المحاولة وتجربة البدائل تلقائياً. اضغط إعادة المحاولة بعد لحظات، ويمكنك قراءة قصص الأرشيف بالأسفل.'
              : readable.errorCode === 'GEMINI_AUTH_ERROR'
                ? 'تعذّر التحقق من مفتاح Gemini على الخادم. يمكنك التحقق من الإعدادات أو المحاولة لاحقاً.'
                : 'تعذّر توليد قصة اليوم حالياً. اضغط إعادة المحاولة، أو تصفح القصص السابقة في الأرشيف.',
        details: readable.details,
      });
    }
  });

  app.get('/api/tts/models', async (_req: Request, res: Response) => {
    try {
      const result = await getVerifiedTtsModelChain();
      res.json({
        availableModels: result.models,
        verifiedViaListModels: result.verifiedViaListModels,
        defaultVoice: DEFAULT_TTS_VOICE,
        voices: [...ALLOWED_TTS_VOICES],
      });
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: 'Failed to inspect TTS models', details: detail });
    }
  });

  app.post('/api/tts', express.json({ limit: '64kb' }), async (req: Request, res: Response) => {
    try {
      const ttsAi = getTtsGeminiClient();
      if (!ttsAi) {
        res.status(503).json({
          errorCode: 'MISSING_API_KEY',
          error: 'خدمة صوت Gemini غير مفعّلة على الخادم حالياً.',
        });
        return;
      }

      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
      const text = rawText.replace(/\s+/g, ' ').trim();
      if (!text) {
        res.status(400).json({ error: 'يرجى إرسال نص إنجليزي صالح للنطق.' });
        return;
      }
      if (text.length > MAX_TTS_TEXT_CHARS) {
        res.status(400).json({
          error: `النص طويل جداً للنطق دفعة واحدة (الحد الأقصى ${MAX_TTS_TEXT_CHARS} حرفاً).`,
        });
        return;
      }

      const voiceName = normalizeTtsVoice(req.body?.voice);
      const { buffer, mimeType, model } = await callGeminiTtsWithRetryAndFallback(
        ttsAi,
        text,
        voiceName
      );

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('X-TTS-Model', model);
      res.setHeader('X-TTS-Voice', voiceName);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.status(200).send(buffer);
    } catch (err: unknown) {
      const readable = extractReadableError(err);
      console.error('Gemini TTS error:', readable.details);
      res.status(readable.status).json({
        errorCode: readable.errorCode,
        error: 'تعذّر توليد صوت Gemini حالياً.',
        details: readable.details,
      });
    }
  });

  // Serve PWA assets (/manifest.json, /sw.js, /icons/*) explicitly BEFORE Vite or SPA fallback
  // so they ALWAYS return the real JSON/JS/PNG/SVG files and NEVER index.html.
  const distDir = path.resolve(__dirname, 'dist');
  const publicDir = path.resolve(__dirname, 'public');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  const resolvePwaFile = (relativePath: string): string | null => {
    const candidates = isProd
      ? [path.join(distDir, relativePath), path.join(publicDir, relativePath)]
      : [path.join(publicDir, relativePath), path.join(distDir, relativePath)];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return null;
  };

  app.get('/manifest.json', (_req: Request, res: Response) => {
    const manifestPath = resolvePwaFile('manifest.json');
    if (!manifestPath) {
      res.status(404).type('text/plain').send('manifest.json not found');
      return;
    }
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(manifestPath);
  });

  app.get('/sw.js', (_req: Request, res: Response) => {
    const swPath = resolvePwaFile('sw.js');
    if (!swPath) {
      res.status(404).type('text/plain').send('sw.js not found');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(swPath);
  });

  const distIconsDir = path.join(distDir, 'icons');
  const publicIconsDir = path.join(publicDir, 'icons');
  if (isProd && fs.existsSync(distIconsDir)) {
    app.use('/icons', express.static(distIconsDir, { maxAge: '7d', index: false }));
  }
  if (fs.existsSync(publicIconsDir)) {
    app.use('/icons', express.static(publicIconsDir, { maxAge: '7d', index: false }));
  }
  app.use('/icons', (_req: Request, res: Response) => {
    res.status(404).type('text/plain').send('Icon not found');
  });

  // Frontend serving: Vite middleware in development, static dist in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (
        req.path.startsWith('/api/') ||
        req.path === '/manifest.json' ||
        req.path === '/sw.js' ||
        req.path.startsWith('/icons/')
      ) {
        res.status(404).type('text/plain').send('Not found');
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Masar server listening on http://0.0.0.0:${PORT}`);
    // Warm up ListModels-verified text/audio and TTS fallback chains asynchronously in background
    if (getConfiguredApiKey()) {
      void getVerifiedModelChain().catch(() => {
        // Safe fallback handled inside getVerifiedModelChain
      });
      void getVerifiedTtsModelChain().catch(() => {
        // Safe fallback handled inside getVerifiedTtsModelChain
      });
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

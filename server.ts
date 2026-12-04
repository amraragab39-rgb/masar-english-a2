import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const PERSONAL_KEY_REQUIRED_PAYLOAD = {
  errorCode: 'PERSONAL_KEY_REQUIRED',
  error:
    'مميزات الذكاء الاصطناعي تعمل الآن بمفتاح Gemini API الخاص بك فقط. أضف مفتاحك المجاني من الإعدادات للمتابعة.',
};

function rejectPersonalKeyRequired(_req: Request, res: Response): void {
  res.status(403).json(PERSONAL_KEY_REQUIRED_PAYLOAD);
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

// --- YouTube Public Caption-Fetch Relay Helpers (NO AI / NO Gemini Key) ---

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const MAX_CAPTION_CHUNKS = 35;
const CAPTION_CHUNK_TARGET_CHARS = 2600;
const VIDEO_CHUNK_SECONDS = 210; // 3.5 min per chunk
const MAX_VIDEO_CHUNKS = 18; // up to ~63 minutes covered

interface CaptionTrackLike {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

interface VideoTimeChunkSpec {
  index: number;
  startSec: number;
  endSec: number;
}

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

    // Prefer manual English -> auto-generated English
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

  // 3. Fallback duration lookup from search page if watch page omitted it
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

// --- Per-IP In-Memory Rate Limiter (YouTube Caption Relay ONLY) ---
const YOUTUBE_RATE_LIMIT_MAX_REQUESTS = 30;
const YOUTUBE_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const YOUTUBE_RATE_LIMIT_PRUNE_INTERVAL_MS = 60 * 1000;
const YOUTUBE_RATE_LIMIT_MAX_KEYS = 5000;

const youtubeRateLimitStore = new Map<string, number[]>();
let lastYoutubeRateLimitPruneAt = 0;

function pruneYoutubeRateLimitStore(now: number): void {
  const cutoff = now - YOUTUBE_RATE_LIMIT_WINDOW_MS;
  for (const [ip, timestamps] of youtubeRateLimitStore.entries()) {
    const recent = timestamps.filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      youtubeRateLimitStore.delete(ip);
    } else if (recent.length !== timestamps.length) {
      youtubeRateLimitStore.set(ip, recent);
    }
  }
  // Safety cap so memory never grows unboundedly even under distributed traffic
  while (youtubeRateLimitStore.size > YOUTUBE_RATE_LIMIT_MAX_KEYS) {
    const oldestKey = youtubeRateLimitStore.keys().next().value;
    if (oldestKey === undefined) break;
    youtubeRateLimitStore.delete(oldestKey);
  }
  lastYoutubeRateLimitPruneAt = now;
}

function youtubeRelayRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  if (
    now - lastYoutubeRateLimitPruneAt >= YOUTUBE_RATE_LIMIT_PRUNE_INTERVAL_MS ||
    youtubeRateLimitStore.size > YOUTUBE_RATE_LIMIT_MAX_KEYS
  ) {
    pruneYoutubeRateLimitStore(now);
  }

  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const cutoff = now - YOUTUBE_RATE_LIMIT_WINDOW_MS;
  const existing = youtubeRateLimitStore.get(clientIp);
  const recent = existing ? existing.filter((ts) => ts > cutoff) : [];

  if (recent.length >= YOUTUBE_RATE_LIMIT_MAX_REQUESTS) {
    youtubeRateLimitStore.set(clientIp, recent);
    const oldestInWindow = recent[0] ?? now;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInWindow + YOUTUBE_RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      errorCode: 'RATE_LIMITED',
      error: 'طلبات كثيرة جدًا — انتظر قليلًا وحاول مرة أخرى',
    });
    return;
  }

  recent.push(now);
  youtubeRateLimitStore.set(clientIp, recent);
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // --- Security Headers Middleware (all responses) ---
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  app.use(express.json({ limit: '25mb' }));

  // --- Disabled Server AI Endpoints (BYOK-only defense in depth: never consume server GEMINI_API_KEY) ---
  app.get('/api/transcribe/status', rejectPersonalKeyRequired);
  app.post('/api/transcribe', rejectPersonalKeyRequired);
  app.post('/api/translate-sentences', rejectPersonalKeyRequired);
  app.post('/api/youtube/transcript-chunk', rejectPersonalKeyRequired);
  app.post('/api/chat', rejectPersonalKeyRequired);
  app.post('/api/autofill-item', rejectPersonalKeyRequired);
  app.post('/api/daily-story', rejectPersonalKeyRequired);
  app.get('/api/tts/models', rejectPersonalKeyRequired);
  app.post('/api/tts', rejectPersonalKeyRequired);

  // --- YouTube Public Caption-Fetch Relay Endpoints (NO AI key used) ---

  // Step 1 of chunked YouTube transcription: inspect video, fetch public manual/auto captions or build full time-window plan for client BYOK processing
  app.post('/api/youtube/prepare', youtubeRelayRateLimiter, async (req: Request, res: Response) => {
    const body = req.body as { url?: unknown; clientHasGeminiKey?: unknown };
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
      const clientHasGeminiKey = Boolean(body?.clientHasGeminiKey);

      // Path 1: Existing YouTube captions fetched directly
      if (ytInfo.captionText) {
        const allCaptionChunks = splitCaptionTextIntoChunks(ytInfo.captionText);
        if (allCaptionChunks.length > 0) {
          if (clientHasGeminiKey) {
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

          // No personal Gemini key saved -> still return ALL fetched caption sentences locally (no AI needed)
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

      // Path 3: Video has captions on YouTube, timedtext blocked on server IP -> return time-window plan for client-side BYOK processing
      if (clientHasGeminiKey) {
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

      // Path 4: Direct caption download blocked & visitor has no personal Gemini key -> prompt to paste transcript or add free key
      res.status(422).json({
        errorCode: 'CAPTIONS_UNAVAILABLE',
        videoId,
        videoTitle,
        sourceUrl: canonicalUrl,
        error:
          'تعذّر جلب ملف الترجمة النصية مباشرة من يوتيوب لهذا الفيديو حالياً. يمكنك إضافة مفتاح Gemini المجاني لتحليل الفيديو، أو نسخ النص من «إظهار النص / Show transcript» في يوتيوب ولصقه في المربع أدناه.',
      });
    } catch (err: unknown) {
      console.error('YouTube prepare error:', err);
      res.status(500).json({
        errorCode: 'YOUTUBE_FETCH_FAILED',
        error:
          'حدث خطأ أثناء الاتصال بيوتيوب لتحليل الفيديو. يمكنك لصق النص يدوياً في المربع أدناه كبديل مباشر.',
      });
    }
  });

  // Pure public caption-fetch endpoint (no AI / no Gemini key)
  app.post('/api/youtube/transcript', youtubeRelayRateLimiter, async (req: Request, res: Response) => {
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

      if (ytInfo.captionText) {
        const localSplit = splitIntoSentences(ytInfo.captionText);
        if (localSplit.length > 0) {
          res.json({
            videoId,
            videoTitle,
            sourceUrl: canonicalUrl,
            sentences: localSplit.map((english) => ({ english, arabic: '' })),
            engine: 'youtube-captions',
            captionKind: ytInfo.captionKind,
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

      res.status(422).json({
        errorCode: 'CAPTIONS_UNAVAILABLE',
        videoId,
        videoTitle,
        sourceUrl: canonicalUrl,
        error:
          'تعذّر جلب الترجمة النصية (Captions) من يوتيوب لهذا الفيديو حالياً. يمكنك فتح "إظهار النص / Show transcript" في يوتيوب ونسخ النص ثم لصقه في المربع أدناه.',
      });
    } catch (err: unknown) {
      console.error('YouTube transcript error:', err);
      res.status(500).json({
        errorCode: 'YOUTUBE_FETCH_FAILED',
        error:
          'حدث خطأ أثناء الاتصال بيوتيوب لجلب الترجمة النصية. يمكنك لصق النص يدوياً في المربع أدناه كبديل مباشر.',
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
    console.log(`Masar server listening on http://0.0.0.0:${PORT} (BYOK-only AI mode)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

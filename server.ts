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
const YOUTUBE_PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,120}$/;
const MAX_CAPTION_CHUNKS = 35;
const CAPTION_CHUNK_TARGET_CHARS = 2600;
const VIDEO_CHUNK_SECONDS = 210; // 3.5 min per chunk
const MAX_VIDEO_CHUNKS = 18; // up to ~63 minutes covered

let cachedInnertubeApiKey: string | null = null;
let cachedInnertubeClientVersion = '2.20250201.00.00';
let cachedInnertubeVisitorData: string | null = null;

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

// --- YouTube Playlist Public Relay Helpers (NO AI / NO Gemini Key) ---

interface PlaylistVideoItem {
  id: string;
  title: string;
  thumbnail: string;
}

const YOUTUBE_RAW_PLAYLIST_ID_RE = /^(?:PL|UU|LL|FL|OLAK5uy_|RD|WL|TL|EL|CL)[A-Za-z0-9_-]{10,110}$/;

function extractServerPlaylistId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 1000) return null;

  // Raw playlist ID (no slashes, spaces, or dots; must match known YouTube playlist ID prefix)
  if (!/[\s/.:?#]/.test(trimmed) && YOUTUBE_RAW_PLAYLIST_ID_RE.test(trimmed)) {
    return trimmed;
  }

  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (
    host !== 'youtube.com' &&
    host !== 'm.youtube.com' &&
    host !== 'music.youtube.com' &&
    host !== 'youtube-nocookie.com' &&
    host !== 'youtu.be'
  ) {
    return null;
  }

  const listParam = parsed.searchParams.get('list')?.trim() ?? '';
  return YOUTUBE_PLAYLIST_ID_RE.test(listParam) ? listParam : null;
}

function extractBalancedJsonObject(source: string, startBraceIndex: number): string | null {
  if (startBraceIndex < 0 || source[startBraceIndex] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startBraceIndex, i + 1);
      }
    }
  }
  return null;
}

function extractYtInitialDataFromHtml(html: string): Record<string, unknown> | null {
  const markers = [
    'var ytInitialData = ',
    'window["ytInitialData"] = ',
    'ytInitialData = ',
  ];
  for (const marker of markers) {
    const idx = html.indexOf(marker);
    if (idx === -1) continue;
    const braceIdx = html.indexOf('{', idx + marker.length);
    if (braceIdx === -1) continue;
    const rawJson = extractBalancedJsonObject(html, braceIdx);
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try next marker
    }
  }
  return null;
}

function readYtText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const rec = node as {
    simpleText?: unknown;
    content?: unknown;
    runs?: { text?: unknown }[];
  };
  if (typeof rec.simpleText === 'string') return rec.simpleText.trim();
  if (typeof rec.content === 'string') return rec.content.trim();
  if (Array.isArray(rec.runs)) {
    return rec.runs
      .map((r) => (typeof r?.text === 'string' ? r.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function parsePositiveIntFromText(text: string): number | null {
  const match = text.replace(/,/g, '').match(/\b(\d+)\b/);
  if (!match?.[1]) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function extractVideoIdFromCommand(cmd: unknown): string {
  if (!cmd || typeof cmd !== 'object') return '';
  const obj = cmd as {
    reelWatchEndpoint?: { videoId?: unknown };
    watchEndpoint?: { videoId?: unknown };
    commandMetadata?: { webCommandMetadata?: { url?: unknown } };
    innertubeCommand?: unknown;
  };
  if (obj.innertubeCommand) {
    const nested = extractVideoIdFromCommand(obj.innertubeCommand);
    if (nested) return nested;
  }
  const direct =
    (typeof obj.reelWatchEndpoint?.videoId === 'string' && obj.reelWatchEndpoint.videoId.trim()) ||
    (typeof obj.watchEndpoint?.videoId === 'string' && obj.watchEndpoint.videoId.trim()) ||
    '';
  if (YOUTUBE_ID_RE.test(direct)) return direct;

  const relUrl = obj.commandMetadata?.webCommandMetadata?.url;
  if (typeof relUrl === 'string' && relUrl.trim()) {
    const shortsMatch = relUrl.match(/\/shorts\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
    if (shortsMatch?.[1]) return shortsMatch[1];
    const watchMatch = relUrl.match(/[?&]v=([A-Za-z0-9_-]{11})(?:[&#]|$)/);
    if (watchMatch?.[1]) return watchMatch[1];
  }
  return '';
}

function extractPlaylistItemsAndContinuation(root: unknown): {
  videos: PlaylistVideoItem[];
  continuation: string | null;
  playlistContinuation: string | null;
} {
  const videos: PlaylistVideoItem[] = [];
  const seenIds = new Set<string>();
  let playlistContinuation: string | null = null;
  let fallbackContinuation: string | null = null;

  const pushVideo = (videoIdRaw: string, titleRaw: string): void => {
    const videoId = videoIdRaw.trim();
    if (!YOUTUBE_ID_RE.test(videoId) || seenIds.has(videoId)) return;
    seenIds.add(videoId);
    const title = titleRaw.trim() || `فيديو يوتيوب (${videoId})`;
    videos.push({
      id: videoId,
      title,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    });
  };

  const visit = (node: unknown, depth: number, inPlaylistList: boolean): void => {
    if (!node || typeof node !== 'object' || depth > 40) return;

    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item, depth + 1, inPlaylistList);
      }
      return;
    }

    const obj = node as Record<string, unknown>;

    // 1. Standard playlist items
    if (obj.playlistVideoRenderer && typeof obj.playlistVideoRenderer === 'object') {
      const pvr = obj.playlistVideoRenderer as Record<string, unknown>;
      const videoId =
        (typeof pvr.videoId === 'string' ? pvr.videoId : '') ||
        extractVideoIdFromCommand(pvr.navigationEndpoint);
      pushVideo(videoId, readYtText(pvr.title));
      return;
    }

    // 2. Modern YouTube Shorts playlist items (shortsLockupViewModel)
    if (obj.shortsLockupViewModel && typeof obj.shortsLockupViewModel === 'object') {
      const vm = obj.shortsLockupViewModel as {
        onTap?: unknown;
        accessibilityText?: unknown;
        overlayMetadata?: { primaryText?: unknown };
      };
      const videoId = extractVideoIdFromCommand(vm.onTap);
      let title = readYtText(vm.overlayMetadata?.primaryText);
      if (!title && typeof vm.accessibilityText === 'string') {
        title = vm.accessibilityText
          .replace(/,\s*[\d.,]+\s*(?:[KMB]|thousand|million|billion)?\s*views?\s*-\s*play Short$/i, '')
          .replace(/\s*-\s*play Short$/i, '')
          .trim();
      }
      pushVideo(videoId, title);
      return;
    }

    // 3. Legacy YouTube Shorts items (reelItemRenderer)
    if (obj.reelItemRenderer && typeof obj.reelItemRenderer === 'object') {
      const rir = obj.reelItemRenderer as Record<string, unknown>;
      const videoId =
        (typeof rir.videoId === 'string' ? rir.videoId : '') ||
        extractVideoIdFromCommand(rir.navigationEndpoint);
      const title = readYtText(rir.headline) || readYtText(rir.title);
      pushVideo(videoId, title);
      return;
    }

    // 4. Grid / standard video renderers if present in playlist layouts
    if (obj.gridVideoRenderer && typeof obj.gridVideoRenderer === 'object') {
      const gvr = obj.gridVideoRenderer as Record<string, unknown>;
      const videoId =
        (typeof gvr.videoId === 'string' ? gvr.videoId : '') ||
        extractVideoIdFromCommand(gvr.navigationEndpoint);
      pushVideo(videoId, readYtText(gvr.title));
      return;
    }

    if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
      const vr = obj.videoRenderer as Record<string, unknown>;
      const videoId =
        (typeof vr.videoId === 'string' ? vr.videoId : '') ||
        extractVideoIdFromCommand(vr.navigationEndpoint);
      pushVideo(videoId, readYtText(vr.title));
      return;
    }

    // 5. Unified lockupViewModel if YouTube serves playlists with it
    if (obj.lockupViewModel && typeof obj.lockupViewModel === 'object') {
      const lvm = obj.lockupViewModel as {
        contentId?: unknown;
        rendererContext?: { commandContext?: { onTap?: unknown } };
        metadata?: { lockupMetadataViewModel?: { title?: unknown } };
      };
      const videoId =
        (typeof lvm.contentId === 'string' && YOUTUBE_ID_RE.test(lvm.contentId.trim())
          ? lvm.contentId.trim()
          : '') || extractVideoIdFromCommand(lvm.rendererContext?.commandContext?.onTap);
      const title = readYtText(lvm.metadata?.lockupMetadataViewModel?.title);
      pushVideo(videoId, title);
      return;
    }

    // 6. Continuation token for next page ("load more")
    if (obj.continuationItemRenderer && typeof obj.continuationItemRenderer === 'object') {
      const cir = obj.continuationItemRenderer as {
        continuationEndpoint?: {
          continuationCommand?: { token?: unknown };
        };
      };
      const token = cir.continuationEndpoint?.continuationCommand?.token;
      if (typeof token === 'string' && token.trim()) {
        if (inPlaylistList && !playlistContinuation) {
          playlistContinuation = token.trim();
        } else if (!fallbackContinuation) {
          fallbackContinuation = token.trim();
        }
      }
      return;
    }

    for (const [key, val] of Object.entries(obj)) {
      if (val && typeof val === 'object') {
        const nextInPlaylist =
          inPlaylistList ||
          key === 'playlistVideoListRenderer' ||
          key === 'appendContinuationItemsAction';
        visit(val, depth + 1, nextInPlaylist);
      }
    }
  };

  visit(root, 0, false);
  return {
    videos,
    playlistContinuation,
    continuation: playlistContinuation ?? fallbackContinuation,
  };
}

function extractPlaylistMetadata(
  ytData: Record<string, unknown>,
  htmlFallback?: string
): { playlistTitle: string | null; totalCount: number | null } {
  let playlistTitle: string | null = null;
  let totalCount: number | null = null;
  const countLabelRe = /video|short|فيديو/i;

  const metadata = ytData.metadata as
    | { playlistMetadataRenderer?: { title?: unknown } }
    | undefined;
  if (typeof metadata?.playlistMetadataRenderer?.title === 'string') {
    const t = metadata.playlistMetadataRenderer.title.trim();
    if (t) playlistTitle = t;
  }

  const microformat = ytData.microformat as
    | { microformatDataRenderer?: { title?: unknown } }
    | undefined;
  if (!playlistTitle && typeof microformat?.microformatDataRenderer?.title === 'string') {
    const t = microformat.microformatDataRenderer.title.trim();
    if (t) playlistTitle = t;
  }

  const header = ytData.header as
    | {
        playlistHeaderRenderer?: {
          title?: unknown;
          numVideosText?: unknown;
          stats?: unknown[];
        };
        pageHeaderRenderer?: {
          pageTitle?: unknown;
          content?: {
            pageHeaderViewModel?: {
              title?: { dynamicTextViewModel?: { text?: unknown } };
              metadata?: {
                contentMetadataViewModel?: {
                  metadataRows?: { metadataParts?: { text?: unknown }[] }[];
                };
              };
            };
          };
        };
      }
    | undefined;

  if (!playlistTitle && header?.playlistHeaderRenderer?.title) {
    const t = readYtText(header.playlistHeaderRenderer.title);
    if (t) playlistTitle = t;
  }
  if (!playlistTitle && typeof header?.pageHeaderRenderer?.pageTitle === 'string') {
    const t = header.pageHeaderRenderer.pageTitle.trim();
    if (t) playlistTitle = t;
  }
  if (!playlistTitle && header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.title) {
    const t = readYtText(
      header.pageHeaderRenderer.content.pageHeaderViewModel.title.dynamicTextViewModel?.text
    );
    if (t) playlistTitle = t;
  }

  if (header?.playlistHeaderRenderer?.numVideosText) {
    totalCount = parsePositiveIntFromText(readYtText(header.playlistHeaderRenderer.numVideosText));
  }
  if (totalCount === null && Array.isArray(header?.playlistHeaderRenderer?.stats)) {
    for (const stat of header.playlistHeaderRenderer.stats) {
      const txt = readYtText(stat);
      if (countLabelRe.test(txt)) {
        const parsed = parsePositiveIntFromText(txt);
        if (parsed !== null) {
          totalCount = parsed;
          break;
        }
      }
    }
  }
  if (totalCount === null) {
    const rows =
      header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.metadata
        ?.contentMetadataViewModel?.metadataRows;
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (!Array.isArray(row?.metadataParts)) continue;
        for (const part of row.metadataParts) {
          const txt = readYtText(part?.text);
          if (countLabelRe.test(txt)) {
            const parsed = parsePositiveIntFromText(txt);
            if (parsed !== null) {
              totalCount = parsed;
              break;
            }
          }
        }
        if (totalCount !== null) break;
      }
    }
  }

  if (totalCount === null) {
    const sidebar = ytData.sidebar as
      | {
          playlistSidebarRenderer?: {
            items?: {
              playlistSidebarPrimaryInfoRenderer?: { stats?: unknown[]; title?: unknown };
            }[];
          };
        }
      | undefined;
    const primary = sidebar?.playlistSidebarRenderer?.items?.[0]?.playlistSidebarPrimaryInfoRenderer;
    if (!playlistTitle && primary?.title) {
      const t = readYtText(primary.title);
      if (t) playlistTitle = t;
    }
    if (Array.isArray(primary?.stats)) {
      for (const stat of primary.stats) {
        const txt = readYtText(stat);
        if (countLabelRe.test(txt)) {
          const parsed = parsePositiveIntFromText(txt);
          if (parsed !== null) {
            totalCount = parsed;
            break;
          }
        }
      }
    }
  }

  if (!playlistTitle && htmlFallback) {
    const titleMatch = htmlFallback.match(/<title>([^<]+)<\/title>/i);
    const extracted = titleMatch?.[1]?.replace(/\s*-\s*YouTube$/i, '').trim();
    if (extracted && extracted.toLowerCase() !== 'youtube') {
      playlistTitle = decodeHtmlEntities(extracted);
    }
  }

  return { playlistTitle, totalCount };
}

const YOUTUBE_CONSENT_COOKIE =
  'CONSENT=YES+cb.20210328-17-p0.en+FX+999; SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg';
const PLAYLIST_PAGE_SIZE = 100;

function extractInnertubeConfigFromHtml(html: string): void {
  const keyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
  const verMatch = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
  const visitorMatch = html.match(/"visitorData":"([^"]+)"/);
  if (keyMatch?.[1]) cachedInnertubeApiKey = keyMatch[1];
  if (verMatch?.[1]) cachedInnertubeClientVersion = verMatch[1];
  if (visitorMatch?.[1]) cachedInnertubeVisitorData = visitorMatch[1];
}

async function ensureInnertubeConfig(
  playlistId: string,
  commonHeaders: Record<string, string>
): Promise<string> {
  if (!cachedInnertubeApiKey) {
    const primeRes = await fetch(
      `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}&hl=en`,
      { headers: commonHeaders, signal: AbortSignal.timeout(10000) }
    );
    if (primeRes.ok) {
      extractInnertubeConfigFromHtml(await primeRes.text());
    }
  }
  if (!cachedInnertubeApiKey) {
    throw new Error('Missing innertube key for playlist continuation');
  }
  return cachedInnertubeApiKey;
}

async function fetchPlaylistSliceViaNext(
  playlistId: string,
  startOffset: number,
  commonHeaders: Record<string, string>,
  pageSize: number = PLAYLIST_PAGE_SIZE
): Promise<{
  playlistId: string;
  playlistTitle: string | null;
  totalCount: number | null;
  videos: PlaylistVideoItem[];
  continuation: string | null;
  reachedEnd: boolean;
}> {
  const apiKey = await ensureInnertubeConfig(playlistId, commonHeaders);
  const nextRes = await fetch(
    `https://www.youtube.com/youtubei/v1/next?key=${encodeURIComponent(apiKey)}&prettyPrint=false`,
    {
      method: 'POST',
      headers: {
        ...commonHeaders,
        'Content-Type': 'application/json',
        Origin: 'https://www.youtube.com',
        Referer: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
        'X-YouTube-Client-Name': '1',
        'X-YouTube-Client-Version': cachedInnertubeClientVersion,
        ...(cachedInnertubeVisitorData
          ? { 'X-Goog-Visitor-Id': cachedInnertubeVisitorData }
          : {}),
      },
      body: JSON.stringify({
        context: {
          client: {
            hl: 'en',
            gl: 'US',
            clientName: 'WEB',
            clientVersion: cachedInnertubeClientVersion,
            ...(cachedInnertubeVisitorData ? { visitorData: cachedInnertubeVisitorData } : {}),
          },
        },
        playlistId,
        playlistIndex: startOffset,
      }),
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!nextRes.ok) {
    throw new Error(`Playlist next endpoint failed with status ${nextRes.status}`);
  }

  const nextJson = (await nextRes.json()) as {
    contents?: {
      twoColumnWatchNextResults?: {
        playlist?: {
          playlist?: {
            title?: unknown;
            totalVideos?: unknown;
            contents?: {
              playlistPanelVideoRenderer?: {
                videoId?: unknown;
                title?: unknown;
                navigationEndpoint?: { watchEndpoint?: { index?: unknown } };
              };
            }[];
          };
        };
      };
    };
  };

  const panel = nextJson.contents?.twoColumnWatchNextResults?.playlist?.playlist;
  const rawContents = Array.isArray(panel?.contents) ? panel.contents : [];
  const totalVideos =
    typeof panel?.totalVideos === 'number' && Number.isFinite(panel.totalVideos)
      ? panel.totalVideos
      : null;
  const panelTitle =
    typeof panel?.title === 'string' && panel.title.trim() ? panel.title.trim() : null;

  if (totalVideos !== null && startOffset >= totalVideos) {
    return {
      playlistId,
      playlistTitle: panelTitle,
      totalCount: totalVideos,
      videos: [],
      continuation: null,
      reachedEnd: true,
    };
  }

  const indexedItems: { index: number; item: PlaylistVideoItem }[] = [];
  const seenIds = new Set<string>();
  let maxReturnedIndex = -1;

  for (let i = 0; i < rawContents.length; i += 1) {
    const renderer = rawContents[i]?.playlistPanelVideoRenderer;
    if (!renderer) continue;
    const videoId = typeof renderer.videoId === 'string' ? renderer.videoId.trim() : '';
    if (!YOUTUBE_ID_RE.test(videoId)) continue;
    const rawIdx = renderer.navigationEndpoint?.watchEndpoint?.index;
    const idx = typeof rawIdx === 'number' && Number.isFinite(rawIdx) ? rawIdx : i;
    if (idx > maxReturnedIndex) maxReturnedIndex = idx;

    if (idx >= startOffset && idx < startOffset + pageSize && !seenIds.has(videoId)) {
      seenIds.add(videoId);
      const title = readYtText(renderer.title) || `فيديو يوتيوب (${videoId})`;
      indexedItems.push({
        index: idx,
        item: {
          id: videoId,
          title,
          thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        },
      });
    }
  }

  indexedItems.sort((a, b) => a.index - b.index);
  const videos = indexedItems.map((entry) => entry.item);

  if (videos.length === 0) {
    throw new Error(`Playlist next slice returned 0 items at offset ${startOffset}`);
  }

  const lastSliceIndex = indexedItems[indexedItems.length - 1].index;
  const nextOffset = lastSliceIndex + 1;
  const hasMore =
    totalVideos !== null
      ? nextOffset < totalVideos
      : maxReturnedIndex >= nextOffset || videos.length >= pageSize;

  return {
    playlistId,
    playlistTitle: panelTitle,
    totalCount: totalVideos,
    videos,
    continuation: hasMore ? `next:${nextOffset}` : null,
    reachedEnd: !hasMore,
  };
}

async function fetchYouTubePlaylistPage(
  playlistId: string,
  continuation?: string | null
): Promise<{
  playlistId: string;
  playlistTitle: string | null;
  totalCount: number | null;
  videos: PlaylistVideoItem[];
  continuation: string | null;
  notFound?: boolean;
  reachedEnd?: boolean;
}> {
  const commonHeaders: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
    Cookie: YOUTUBE_CONSENT_COOKIE,
  };

  // Continuation page
  if (continuation) {
    // Path A: Index-based continuation via /youtubei/v1/next (used for Shorts playlists & reliable fallback)
    if (continuation.startsWith('next:')) {
      const offset = Number(continuation.slice(5));
      if (!Number.isInteger(offset) || offset <= 0 || offset > 50000) {
        throw new Error(`Invalid next offset continuation: ${continuation}`);
      }
      return fetchPlaylistSliceViaNext(playlistId, offset, commonHeaders, PLAYLIST_PAGE_SIZE);
    }

    // Path B: Browse continuation with automatic fallback offset (format: "browse:<offset>:<token>")
    let fallbackOffset: number | null = null;
    let rawBrowseToken = continuation;
    if (continuation.startsWith('browse:')) {
      const rest = continuation.slice(7);
      const colonIdx = rest.indexOf(':');
      if (colonIdx > 0) {
        const parsedOffset = Number(rest.slice(0, colonIdx));
        if (Number.isInteger(parsedOffset) && parsedOffset > 0 && parsedOffset <= 50000) {
          fallbackOffset = parsedOffset;
        }
        rawBrowseToken = rest.slice(colonIdx + 1);
      }
    }

    const apiKey = await ensureInnertubeConfig(playlistId, commonHeaders);

    try {
      const browseRes = await fetch(
        `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}&prettyPrint=false`,
        {
          method: 'POST',
          headers: {
            ...commonHeaders,
            'Content-Type': 'application/json',
            Origin: 'https://www.youtube.com',
            Referer: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
            'X-YouTube-Client-Name': '1',
            'X-YouTube-Client-Version': cachedInnertubeClientVersion,
            ...(cachedInnertubeVisitorData
              ? { 'X-Goog-Visitor-Id': cachedInnertubeVisitorData }
              : {}),
          },
          body: JSON.stringify({
            context: {
              client: {
                hl: 'en',
                gl: 'US',
                clientName: 'WEB',
                clientVersion: cachedInnertubeClientVersion,
                ...(cachedInnertubeVisitorData ? { visitorData: cachedInnertubeVisitorData } : {}),
              },
            },
            continuation: rawBrowseToken,
          }),
          signal: AbortSignal.timeout(12000),
        }
      );

      if (browseRes.ok) {
        const browseJson = (await browseRes.json()) as Record<string, unknown>;
        const { videos, playlistContinuation } = extractPlaylistItemsAndContinuation(browseJson);
        if (videos.length > 0) {
          const nextOffset = (fallbackOffset ?? PLAYLIST_PAGE_SIZE) + videos.length;
          const nextCursor = playlistContinuation
            ? `browse:${nextOffset}:${playlistContinuation}`
            : null;
          return {
            playlistId,
            playlistTitle: null,
            totalCount: null,
            videos,
            continuation: nextCursor,
            reachedEnd: !nextCursor,
          };
        }
      }
    } catch (browseErr) {
      if (fallbackOffset === null) {
        throw browseErr;
      }
      console.error('YouTube playlist browse continuation fallback triggered:', browseErr);
    }

    // Fallback to /youtubei/v1/next when browse returns 0 items or fails
    if (fallbackOffset !== null) {
      return fetchPlaylistSliceViaNext(playlistId, fallbackOffset, commonHeaders, PLAYLIST_PAGE_SIZE);
    }

    throw new Error('Playlist browse continuation returned no items');
  }

  // Initial playlist page via public YouTube playlist HTML
  const pageRes = await fetch(
    `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}&hl=en`,
    {
      headers: commonHeaders,
      signal: AbortSignal.timeout(12000),
    }
  );

  if (pageRes.status === 404) {
    return {
      playlistId,
      playlistTitle: null,
      totalCount: null,
      videos: [],
      continuation: null,
      notFound: true,
    };
  }

  if (!pageRes.ok) {
    throw new Error(`Playlist page fetch failed with status ${pageRes.status}`);
  }

  const html = await pageRes.text();
  extractInnertubeConfigFromHtml(html);

  const ytData = extractYtInitialDataFromHtml(html);
  if (!ytData) {
    throw new Error('Unable to parse ytInitialData from playlist page');
  }

  const alerts = ytData.alerts as
    | { alertRenderer?: { type?: string; text?: unknown } }[]
    | undefined;
  const hasErrorAlert =
    Array.isArray(alerts) &&
    alerts.some(
      (a) =>
        a?.alertRenderer?.type === 'ERROR' ||
        /does not exist|private|unavailable/i.test(readYtText(a?.alertRenderer?.text))
    );

  const { playlistTitle, totalCount } = extractPlaylistMetadata(ytData, html);
  const { videos, playlistContinuation, continuation: anyContinuation } =
    extractPlaylistItemsAndContinuation(ytData);

  if (videos.length === 0 && (hasErrorAlert || !playlistTitle)) {
    return {
      playlistId,
      playlistTitle,
      totalCount,
      videos: [],
      continuation: null,
      notFound: true,
    };
  }

  let nextCursor: string | null = null;
  if (playlistContinuation) {
    nextCursor = `browse:${videos.length}:${playlistContinuation}`;
  } else if (
    (totalCount !== null && videos.length < totalCount) ||
    (videos.length >= PLAYLIST_PAGE_SIZE && Boolean(anyContinuation))
  ) {
    nextCursor = `next:${videos.length}`;
  }

  return {
    playlistId,
    playlistTitle,
    totalCount,
    videos,
    continuation: nextCursor,
  };
}

// --- Per-IP In-Memory Rate Limiter (YouTube Relay Umbrella ONLY) ---
const YOUTUBE_RATE_LIMIT_MAX_REQUESTS = 30;
const YOUTUBE_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const YOUTUBE_RATE_LIMIT_PRUNE_INTERVAL_MS = 60 * 1000;
const YOUTUBE_RATE_LIMIT_MAX_KEYS = 5000;

function createIpRateLimiter(
  maxRequests: number = YOUTUBE_RATE_LIMIT_MAX_REQUESTS,
  windowMs: number = YOUTUBE_RATE_LIMIT_WINDOW_MS
) {
  const store = new Map<string, number[]>();
  let lastPruneAt = 0;

  const pruneStore = (now: number): void => {
    const cutoff = now - windowMs;
    for (const [ip, timestamps] of store.entries()) {
      const recent = timestamps.filter((ts) => ts > cutoff);
      if (recent.length === 0) {
        store.delete(ip);
      } else if (recent.length !== timestamps.length) {
        store.set(ip, recent);
      }
    }
    // Safety cap so memory never grows unboundedly even under distributed traffic
    while (store.size > YOUTUBE_RATE_LIMIT_MAX_KEYS) {
      const oldestKey = store.keys().next().value;
      if (oldestKey === undefined) break;
      store.delete(oldestKey);
    }
    lastPruneAt = now;
  };

  return function ipRateLimiter(req: Request, res: Response, next: NextFunction): void {
    const now = Date.now();
    if (now - lastPruneAt >= YOUTUBE_RATE_LIMIT_PRUNE_INTERVAL_MS || store.size > YOUTUBE_RATE_LIMIT_MAX_KEYS) {
      pruneStore(now);
    }

    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const cutoff = now - windowMs;
    const existing = store.get(clientIp);
    const recent = existing ? existing.filter((ts) => ts > cutoff) : [];

    if (recent.length >= maxRequests) {
      store.set(clientIp, recent);
      const oldestInWindow = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        errorCode: 'RATE_LIMITED',
        error: 'طلبات كثيرة جدًا — انتظر قليلًا وحاول مرة أخرى',
        retryAfterSec,
      });
      return;
    }

    recent.push(now);
    store.set(clientIp, recent);
    next();
  };
}

// Separate buckets under the YouTube relay umbrella (30 requests / IP / 10 min each)
const youtubeRelayRateLimiter = createIpRateLimiter(
  YOUTUBE_RATE_LIMIT_MAX_REQUESTS,
  YOUTUBE_RATE_LIMIT_WINDOW_MS
);
const youtubePlaylistRateLimiter = createIpRateLimiter(
  YOUTUBE_RATE_LIMIT_MAX_REQUESTS,
  YOUTUBE_RATE_LIMIT_WINDOW_MS
);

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

  // Public YouTube playlist page-fetch relay (NO AI / NO Gemini key)
  app.post('/api/youtube/playlist', youtubePlaylistRateLimiter, async (req: Request, res: Response) => {
    const body = req.body as {
      url?: unknown;
      playlistId?: unknown;
      continuation?: unknown;
    };

    const rawSource =
      typeof body?.url === 'string' && body.url.trim()
        ? body.url.trim()
        : typeof body?.playlistId === 'string' && body.playlistId.trim()
          ? body.playlistId.trim()
          : '';

    if (!rawSource) {
      res.status(400).json({
        errorCode: 'INVALID_PLAYLIST',
        error: 'يرجى لصق رابط أو معرّف قائمة تشغيل يوتيوب أولاً.',
      });
      return;
    }

    const playlistId = extractServerPlaylistId(rawSource);
    if (!playlistId) {
      res.status(400).json({
        errorCode: 'INVALID_PLAYLIST',
        error:
          'رابط أو معرّف قائمة التشغيل غير صالح. يرجى استخدام رابط مثل youtube.com/playlist?list=... أو معرّف القائمة.',
      });
      return;
    }

    let continuation: string | null = null;
    if (body?.continuation !== undefined && body?.continuation !== null && body?.continuation !== '') {
      if (typeof body.continuation !== 'string' || body.continuation.trim().length > 2048) {
        res.status(400).json({
          errorCode: 'INVALID_CONTINUATION',
          error: 'رمز تحميل الصفحة التالية غير صالح. حاول إعادة جلب القائمة.',
        });
        return;
      }
      continuation = body.continuation.trim();
    }

    try {
      const result = await fetchYouTubePlaylistPage(playlistId, continuation);
      if (result.notFound) {
        res.status(404).json({
          errorCode: 'PLAYLIST_NOT_FOUND',
          error:
            'تعذّر العثور على قائمة التشغيل أو أنها خاصة أو فارغة. تأكد من أن القائمة عامة على يوتيوب.',
        });
        return;
      }

      if (!continuation && result.videos.length === 0) {
        res.status(422).json({
          errorCode: 'PLAYLIST_EMPTY',
          error: 'لا تحتوي قائمة التشغيل هذه على فيديوهات عامة متاحة للاستيراد.',
        });
        return;
      }

      if (continuation && result.videos.length === 0 && !result.reachedEnd) {
        console.error('YouTube playlist continuation returned 0 videos without reaching end');
        res.status(502).json({
          errorCode: 'PLAYLIST_CONTINUATION_FAILED',
          error: 'تعذّر تحميل المزيد من فيديوهات القائمة حالياً. حاول مرة أخرى بعد قليل.',
        });
        return;
      }

      res.json({
        playlistId: result.playlistId,
        playlistTitle: result.playlistTitle,
        totalCount: result.totalCount,
        videos: result.videos,
        continuation: result.continuation,
      });
    } catch (err: unknown) {
      console.error('YouTube playlist error:', err);
      res.status(500).json({
        errorCode: 'PLAYLIST_FETCH_FAILED',
        error: continuation
          ? 'تعذّر تحميل المزيد من فيديوهات القائمة حالياً. حاول مرة أخرى بعد قليل.'
          : 'حدث خطأ أثناء جلب قائمة التشغيل من يوتيوب حالياً. تأكد من أن القائمة عامة وحاول مرة أخرى.',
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

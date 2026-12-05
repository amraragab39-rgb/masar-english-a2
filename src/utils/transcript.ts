import { TranscriptSentence } from '../types/learning';

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,120}$/;

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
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

  if (id && YOUTUBE_VIDEO_ID_RE.test(id)) {
    return id;
  }
  return null;
}

const YOUTUBE_RAW_PLAYLIST_ID_RE = /^(?:PL|UU|LL|FL|OLAK5uy_|RD|WL|TL|EL|CL)[A-Za-z0-9_-]{10,110}$/;

export function extractYouTubePlaylistId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 1000) return null;

  if (!/[\s/.:?#]/.test(trimmed) && YOUTUBE_RAW_PLAYLIST_ID_RE.test(trimmed)) {
    return trimmed;
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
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

export interface BulkYouTubeParseResult {
  validIds: string[];
  duplicatesRemoved: number;
  invalidCount: number;
}

export function parseBulkYouTubeVideoUrls(rawText: string): BulkYouTubeParseResult {
  const seen = new Set<string>();
  const validIds: string[] = [];
  let duplicatesRemoved = 0;
  let invalidCount = 0;

  // Match URL-like tokens (with or without protocol) across lines or mixed prose
  const urlTokenRegex =
    /(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)\/[^\s<>"'()[\]{},;]+/gi;

  const matchedTokens = rawText.match(urlTokenRegex) ?? [];

  if (matchedTokens.length > 0) {
    for (const rawToken of matchedTokens) {
      const cleaned = rawToken.replace(/[.,!?;:)\]]+$/, '');
      const id = extractYouTubeVideoId(cleaned);
      if (!id) {
        invalidCount += 1;
        continue;
      }
      if (seen.has(id)) {
        duplicatesRemoved += 1;
      } else {
        seen.add(id);
        validIds.push(id);
      }
    }
  } else {
    // Fallback line-by-line check for non-URL tokens so invalid entries are counted accurately
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      const id = extractYouTubeVideoId(line);
      if (!id) {
        invalidCount += 1;
      } else if (seen.has(id)) {
        duplicatesRemoved += 1;
      } else {
        seen.add(id);
        validIds.push(id);
      }
    }
  }

  return { validIds, duplicatesRemoved, invalidCount };
}

export function cleanPastedTranscriptText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    // Remove standalone YouTube transcript timestamp lines (e.g. "0:12", "1:04:33")
    .filter((line) => line.length > 0 && !/^\d{1,2}:\d{2}(?::\d{2})?$/.test(line))
    // Remove bracketed non-speech markers like [Music] or [Applause]
    .map((line) => line.replace(/\[(?:music|applause|laughter|inaudible)\]/gi, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitEnglishSentences(text: string): string[] {
  const cleaned = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ');

  if (!cleaned) return [];

  const protectedText = cleaned.replace(
    /\b(Mr|Mrs|Ms|Dr|Prof|St|e\.g|i\.e)\./gi,
    '$1<DOT>'
  );

  const parts = protectedText
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.replace(/<DOT>/g, '.').trim())
    .filter(Boolean);

  return parts.length > 0 ? parts : [cleaned];
}

export function attachEstimatedTimings(
  sentences: TranscriptSentence[],
  totalDurationSec: number
): TranscriptSentence[] {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0 || sentences.length === 0) {
    return sentences.map((s) => ({ ...s, startSec: undefined, endSec: undefined }));
  }

  const weights = sentences.map((s) => Math.max(8, s.english.trim().length));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  let cursor = 0;
  return sentences.map((sentence, idx) => {
    const share = (weights[idx] / totalWeight) * totalDurationSec;
    const startSec = Number(cursor.toFixed(2));
    cursor += share;
    const endSec = Number(Math.min(totalDurationSec, cursor).toFixed(2));
    return {
      ...sentence,
      startSec,
      endSec,
    };
  });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Failed to read audio file'));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('Failed to read audio file'));
    reader.readAsDataURL(blob);
  });
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

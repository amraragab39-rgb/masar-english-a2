import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Link2,
  ListVideo,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Search,
  Square,
  X,
  Youtube,
} from 'lucide-react';
import {
  SavedTranscriptRecord,
  TranscriptCoverageInfo,
  TranscriptSentence,
} from '../types/learning';
import {
  extractYouTubePlaylistId,
  formatDuration,
  getYouTubeThumbnailUrl,
  parseBulkYouTubeVideoUrls,
  splitEnglishSentences,
} from '../utils/transcript';
import {
  callUserGeminiTranslateSentences,
  callUserGeminiYoutubeChunk,
  callUserGeminiYoutubeDirectUrl,
} from '../utils/userGemini';

export interface BatchVideoItem {
  id: string;
  title: string;
  thumbnail: string;
  hasResolvedTitle: boolean;
}

interface FailedQueueItem {
  id: string;
  title: string;
  thumbnail: string;
  sourceTag: string;
  reason: string;
}

interface CompletedQueueItem {
  id: string;
  title: string;
  recordId: string;
  sentenceCount: number;
}

interface QueueState {
  status: 'idle' | 'running' | 'paused' | 'waiting-rate-limit' | 'completed' | 'cancelled';
  total: number;
  done: number;
  succeeded: number;
  currentVideoId: string | null;
  currentVideoTitle: string;
  currentStepLabel: string;
  rateLimitSecondsLeft: number;
  retryNotice: string | null;
}

interface YouTubeBatchImporterProps {
  mode: 'playlist' | 'bulk';
  userApiKey: string | null;
  onRequestApiKey: (hint?: string) => void;
  onRecordImported: (record: SavedTranscriptRecord) => void;
  onOpenImportedRecord: (recordId: string) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onGeminiModelUsed?: (model: string) => void;
}

interface PrepareResponsePayload {
  mode?: 'captions' | 'direct-sentences' | 'video-chunks' | 'video-chunks-adaptive';
  videoId?: string;
  videoTitle?: string;
  sourceUrl?: string;
  durationSeconds?: number | null;
  engine?: 'youtube-captions' | 'youtube-gemini';
  sentences?: { english: string; arabic?: string }[];
  coverage?: TranscriptCoverageInfo;
  chunks?: { index: number; text?: string; startSec?: number; endSec?: number }[];
  totalChunks?: number;
  totalSourceChunks?: number;
  coveredSeconds?: number;
  isTruncatedByLimit?: boolean;
  chunkSeconds?: number;
  maxChunks?: number;
  error?: string;
  errorCode?: string;
  retryAfterSec?: number;
}

function appendDeduplicatedSentences(
  existing: TranscriptSentence[],
  incoming: { english: string; arabic?: string }[],
  idPrefix: string
): TranscriptSentence[] {
  const result = [...existing];
  const timestamp = Date.now();
  for (let i = 0; i < incoming.length; i += 1) {
    const english = (incoming[i].english ?? '').trim();
    if (!english) continue;
    const arabic = (incoming[i].arabic ?? '').trim();
    const last = result[result.length - 1];
    if (last && last.english.trim().toLowerCase() === english.toLowerCase()) {
      continue;
    }
    result.push({
      id: `${idPrefix}-${timestamp}-${result.length}-${i}`,
      english,
      arabic,
    });
  }
  return result;
}

function VideoThumbnail({
  src,
  alt,
  videoId,
}: {
  src: string;
  alt: string;
  videoId: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        aria-hidden="true"
        className="flex h-14 w-24 shrink-0 flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400"
      >
        <Youtube className="h-4 w-4" />
        <span className="font-en mt-0.5 text-[10px] tracking-tight">{videoId.slice(0, 6)}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-14 w-24 shrink-0 rounded-lg border border-slate-200 bg-slate-100 object-cover"
    />
  );
}

const INITIAL_QUEUE_STATE: QueueState = {
  status: 'idle',
  total: 0,
  done: 0,
  succeeded: 0,
  currentVideoId: null,
  currentVideoTitle: '',
  currentStepLabel: '',
  rateLimitSecondsLeft: 0,
  retryNotice: null,
};

export function YouTubeBatchImporter({
  mode,
  userApiKey,
  onRequestApiKey,
  onRecordImported,
  onOpenImportedRecord,
  onAwardXp,
  onGeminiModelUsed,
}: YouTubeBatchImporterProps) {
  // --- Playlist Mode State ---
  const [playlistInput, setPlaylistInput] = useState('');
  const [loadedPlaylistId, setLoadedPlaylistId] = useState<string | null>(null);
  const [playlistTitle, setPlaylistTitle] = useState<string | null>(null);
  const [playlistTotalCount, setPlaylistTotalCount] = useState<number | null>(null);
  const [playlistVideos, setPlaylistVideos] = useState<BatchVideoItem[]>([]);
  const [playlistContinuation, setPlaylistContinuation] = useState<string | null>(null);
  const [isLoadingPlaylist, setIsLoadingPlaylist] = useState(false);
  const [isLoadingMorePlaylist, setIsLoadingMorePlaylist] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [playlistSearch, setPlaylistSearch] = useState('');
  const [playlistSelectedIds, setPlaylistSelectedIds] = useState<Set<string>>(() => new Set());

  // --- Bulk-Paste Mode State ---
  const [bulkInput, setBulkInput] = useState('');
  const [bulkVideos, setBulkVideos] = useState<BatchVideoItem[]>([]);
  const [bulkParseSummary, setBulkParseSummary] = useState<{
    valid: number;
    duplicatesRemoved: number;
    invalidCount: number;
  } | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<string>>(() => new Set());

  // --- Shared Import Queue State ---
  const [queueState, setQueueState] = useState<QueueState>(INITIAL_QUEUE_STATE);
  const [failedItems, setFailedItems] = useState<FailedQueueItem[]>([]);
  const [completedItems, setCompletedItems] = useState<CompletedQueueItem[]>([]);
  const [completedIdSet, setCompletedIdSet] = useState<Set<string>>(() => new Set());
  const [retryingItemId, setRetryingItemId] = useState<string | null>(null);

  // Refs for cooperative pause / cancel / unmount safety
  const isMountedRef = useRef(true);
  const isPausedRef = useRef(false);
  const isCancelledRef = useRef(false);
  const queueRunningRef = useRef(false);
  const userApiKeyRef = useRef(userApiKey);
  userApiKeyRef.current = userApiKey;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      isCancelledRef.current = true;
    };
  }, []);

  const isQueueActive =
    queueState.status === 'running' ||
    queueState.status === 'paused' ||
    queueState.status === 'waiting-rate-limit';

  // Active mode derived list & selection helpers
  const activeVideos = mode === 'playlist' ? playlistVideos : bulkVideos;
  const activeSearch = mode === 'playlist' ? playlistSearch : bulkSearch;
  const setActiveSearch = mode === 'playlist' ? setPlaylistSearch : setBulkSearch;
  const activeSelectedIds = mode === 'playlist' ? playlistSelectedIds : bulkSelectedIds;
  const setActiveSelectedIds = mode === 'playlist' ? setPlaylistSelectedIds : setBulkSelectedIds;

  const filteredVideos = useMemo(() => {
    const q = activeSearch.trim().toLowerCase();
    if (!q) return activeVideos;
    return activeVideos.filter(
      (item) => item.title.toLowerCase().includes(q) || item.id.toLowerCase().includes(q)
    );
  }, [activeVideos, activeSearch]);

  const selectedCount = useMemo(() => {
    let count = 0;
    for (const item of activeVideos) {
      if (activeSelectedIds.has(item.id)) count += 1;
    }
    return count;
  }, [activeVideos, activeSelectedIds]);

  const updateVideoTitleAcrossLists = (videoId: string, resolvedTitle: string) => {
    const trimmed = resolvedTitle.trim();
    if (!trimmed) return;
    setPlaylistVideos((prev) =>
      prev.map((item) =>
        item.id === videoId ? { ...item, title: trimmed, hasResolvedTitle: true } : item
      )
    );
    setBulkVideos((prev) =>
      prev.map((item) =>
        item.id === videoId ? { ...item, title: trimmed, hasResolvedTitle: true } : item
      )
    );
  };

  // --- Playlist Fetching ---
  const handleFetchPlaylist = async (e: FormEvent) => {
    e.preventDefault();
    setPlaylistError(null);
    setLoadMoreError(null);

    const trimmed = playlistInput.trim();
    if (!trimmed) {
      setPlaylistError('يرجى لصق رابط أو معرّف قائمة تشغيل يوتيوب أولاً.');
      return;
    }

    const playlistId = extractYouTubePlaylistId(trimmed);
    if (!playlistId) {
      setPlaylistError(
        'رابط أو معرّف قائمة التشغيل غير صالح. يرجى استخدام رابط مثل youtube.com/playlist?list=... أو معرّف القائمة.'
      );
      return;
    }

    setIsLoadingPlaylist(true);
    try {
      const res = await fetch('/api/youtube/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });

      const data = (await res.json().catch(() => null)) as {
        playlistId?: string;
        playlistTitle?: string | null;
        totalCount?: number | null;
        videos?: { id: string; title: string; thumbnail: string }[];
        continuation?: string | null;
        error?: string;
        retryAfterSec?: number;
      } | null;

      if (!res.ok || !data || !Array.isArray(data.videos)) {
        const retryNote =
          res.status === 429 && data?.retryAfterSec
            ? ` (حاول بعد نحو ${data.retryAfterSec} ثانية)`
            : '';
        throw new Error(
          (data?.error || 'تعذّر جلب قائمة التشغيل من يوتيوب حالياً.') + retryNote
        );
      }

      const items: BatchVideoItem[] = data.videos.map((v) => ({
        id: v.id,
        title: v.title || `فيديو يوتيوب (${v.id})`,
        thumbnail: v.thumbnail || getYouTubeThumbnailUrl(v.id),
        hasResolvedTitle: Boolean(v.title),
      }));

      if (!isMountedRef.current) return;
      setLoadedPlaylistId(data.playlistId || playlistId);
      setPlaylistTitle(data.playlistTitle ?? null);
      setPlaylistTotalCount(typeof data.totalCount === 'number' ? data.totalCount : null);
      setPlaylistVideos(items);
      setPlaylistContinuation(data.continuation ?? null);
      setPlaylistSearch('');
      setPlaylistSelectedIds(new Set());
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setPlaylistError(
        err instanceof Error ? err.message : 'حدث خطأ أثناء جلب قائمة التشغيل من يوتيوب.'
      );
    } finally {
      if (isMountedRef.current) setIsLoadingPlaylist(false);
    }
  };

  const handleLoadMorePlaylist = async () => {
    if (!loadedPlaylistId || !playlistContinuation || isLoadingMorePlaylist) return;
    setLoadMoreError(null);
    setIsLoadingMorePlaylist(true);

    try {
      const res = await fetch('/api/youtube/playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playlistId: loadedPlaylistId,
          continuation: playlistContinuation,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        videos?: { id: string; title: string; thumbnail: string }[];
        continuation?: string | null;
        error?: string;
        retryAfterSec?: number;
      } | null;

      if (!res.ok || !data || !Array.isArray(data.videos)) {
        const retryNote =
          res.status === 429 && data?.retryAfterSec
            ? ` (حاول بعد نحو ${data.retryAfterSec} ثانية)`
            : '';
        throw new Error(
          (data?.error || 'تعذّر تحميل المزيد من فيديوهات القائمة حالياً. حاول مرة أخرى.') +
            retryNote
        );
      }

      if (!isMountedRef.current) return;

      const existingIds = new Set(playlistVideos.map((v) => v.id));
      const appended: BatchVideoItem[] = [];
      for (const v of data.videos) {
        if (!existingIds.has(v.id)) {
          existingIds.add(v.id);
          appended.push({
            id: v.id,
            title: v.title || `فيديو يوتيوب (${v.id})`,
            thumbnail: v.thumbnail || getYouTubeThumbnailUrl(v.id),
            hasResolvedTitle: Boolean(v.title),
          });
        }
      }

      const expectsMore =
        playlistTotalCount === null || playlistVideos.length < playlistTotalCount;
      if (appended.length === 0 && expectsMore) {
        // Keep playlistContinuation intact so the user can retry instead of silently hiding the button
        setLoadMoreError(
          'تعذّر تحميل المزيد من فيديوهات القائمة حالياً. يمكنك الضغط على الزر لإعادة المحاولة.'
        );
        return;
      }

      if (appended.length > 0) {
        setPlaylistVideos((prev) => {
          const prevIds = new Set(prev.map((v) => v.id));
          const uniqueNew = appended.filter((item) => !prevIds.has(item.id));
          return uniqueNew.length > 0 ? [...prev, ...uniqueNew] : prev;
        });
      }
      setPlaylistContinuation(data.continuation ?? null);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      // Keep playlistContinuation intact on error so «تحميل المزيد من القائمة» stays enabled for retry
      setLoadMoreError(
        err instanceof Error
          ? err.message
          : 'تعذّر تحميل المزيد من فيديوهات القائمة حالياً. حاول مرة أخرى.'
      );
    } finally {
      if (isMountedRef.current) setIsLoadingMorePlaylist(false);
    }
  };

  // --- Bulk Paste Parsing ---
  const handleParseBulkUrls = () => {
    setBulkError(null);
    const trimmed = bulkInput.trim();
    if (!trimmed) {
      setBulkError('يرجى لصق روابط فيديوهات يوتيوب أولاً.');
      return;
    }

    const parsed = parseBulkYouTubeVideoUrls(trimmed);
    setBulkParseSummary({
      valid: parsed.validIds.length,
      duplicatesRemoved: parsed.duplicatesRemoved,
      invalidCount: parsed.invalidCount,
    });

    if (parsed.validIds.length === 0) {
      setBulkVideos([]);
      setBulkSelectedIds(new Set());
      setBulkError(
        'لم يتم العثور على روابط فيديوهات يوتيوب صالحة. يدعم اللصق الجماعي روابط youtube.com/watch و youtu.be و shorts و embed.'
      );
      return;
    }

    // Preserve any already-resolved titles for videos that were already in the bulk list
    const existingById = new Map(bulkVideos.map((v) => [v.id, v]));
    const nextVideos: BatchVideoItem[] = parsed.validIds.map((id) => {
      const prev = existingById.get(id);
      if (prev) return prev;
      return {
        id,
        title: `فيديو يوتيوب (${id})`,
        thumbnail: getYouTubeThumbnailUrl(id),
        hasResolvedTitle: false,
      };
    });

    setBulkVideos(nextVideos);
    setBulkSearch('');
    setBulkSelectedIds(new Set(parsed.validIds));
  };

  // --- Selection Controls ---
  const toggleSelectItem = (videoId: string) => {
    setActiveSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) {
        next.delete(videoId);
      } else {
        next.add(videoId);
      }
      return next;
    });
  };

  const selectAllVisible = () => {
    setActiveSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredVideos) {
        next.add(item.id);
      }
      return next;
    });
  };

  const clearSelection = () => {
    setActiveSelectedIds(new Set());
  };

  // --- Cooperative Wait Helpers for Queue ---
  const sleepWithCancelCheck = async (ms: number): Promise<boolean> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (isCancelledRef.current || !isMountedRef.current) return false;
      await new Promise((resolve) => window.setTimeout(resolve, Math.min(250, end - Date.now())));
    }
    return !isCancelledRef.current && isMountedRef.current;
  };

  const waitWhilePaused = async (): Promise<boolean> => {
    while (isPausedRef.current) {
      if (isCancelledRef.current || !isMountedRef.current) return false;
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
    return !isCancelledRef.current && isMountedRef.current;
  };

  const waitRateLimitCountdown = async (seconds: number): Promise<boolean> => {
    const safeSeconds = Math.max(2, Math.min(600, Math.ceil(seconds)));
    for (let left = safeSeconds; left > 0; left -= 1) {
      if (isCancelledRef.current || !isMountedRef.current) return false;
      setQueueState((prev) => ({
        ...prev,
        status: 'waiting-rate-limit',
        rateLimitSecondsLeft: left,
        currentStepLabel: `انتظار حد الخادم… (${left} ثانية)`,
      }));
      const ok = await sleepWithCancelCheck(1000);
      if (!ok) return false;
    }
    if (!isMountedRef.current || isCancelledRef.current) return false;
    setQueueState((prev) => ({
      ...prev,
      status: isPausedRef.current ? 'paused' : 'running',
      rateLimitSecondsLeft: 0,
    }));
    return true;
  };

  // --- Fetch Prepare Relay with Automatic 429 Wait ---
  const fetchPrepareWithRateLimitWait = async (
    videoId: string
  ): Promise<{ ok: true; data: PrepareResponsePayload } | { ok: false; error: string }> => {
    const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (!(await waitWhilePaused())) {
        return { ok: false, error: 'تم إلغاء الاستيراد.' };
      }

      const res = await fetch('/api/youtube/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: canonicalUrl,
          clientHasGeminiKey: true,
        }),
      });

      const contentType = res.headers.get('content-type') ?? '';
      const payload = (
        contentType.includes('application/json') ? await res.json().catch(() => null) : null
      ) as PrepareResponsePayload | null;

      if (res.status === 429) {
        const headerRetry = Number(res.headers.get('retry-after'));
        const bodyRetry = typeof payload?.retryAfterSec === 'number' ? payload.retryAfterSec : NaN;
        const waitSec =
          Number.isFinite(bodyRetry) && bodyRetry > 0
            ? bodyRetry
            : Number.isFinite(headerRetry) && headerRetry > 0
              ? headerRetry
              : 15;
        const continued = await waitRateLimitCountdown(waitSec);
        if (!continued) {
          return { ok: false, error: 'تم إلغاء الاستيراد.' };
        }
        continue;
      }

      if (!res.ok || !payload || !payload.mode) {
        if (payload?.videoTitle) {
          updateVideoTitleAcrossLists(videoId, payload.videoTitle);
        }
        return {
          ok: false,
          error:
            payload?.error || 'تعذّر استخراج الترجمة النصية من هذا الفيديو.',
        };
      }

      return { ok: true, data: payload };
    }

    return {
      ok: false,
      error: 'طلبات كثيرة جدًا على الخادم حالياً — يمكنك إعادة المحاولة بعد قليل.',
    };
  };

  // --- Process Single Video through Existing Single-Video Pipeline ---
  const importSingleQueuedVideo = async (
    item: BatchVideoItem,
    sourceTag: string,
    apiKey: string
  ): Promise<
    | { ok: true; record: SavedTranscriptRecord; succeededChunks: number }
    | { ok: false; reason: string; cancelled?: boolean; resolvedTitle?: string }
  > => {
    if (!(await waitWhilePaused())) {
      return { ok: false, reason: 'تم إلغاء الاستيراد.', cancelled: true };
    }

    setQueueState((prev) => ({
      ...prev,
      status: isPausedRef.current ? 'paused' : 'running',
      currentVideoId: item.id,
      currentVideoTitle: item.title,
      currentStepLabel: 'جارٍ فحص الفيديو وجلب الترجمة النصية…',
      retryNotice: null,
    }));

    const runDirectGeminiFallback = async (
      fallbackTitle: string,
      fallbackSourceUrl: string,
      fallbackDuration: number | null,
      fallbackRecordId: string
    ): Promise<
      | { ok: true; record: SavedTranscriptRecord; succeededChunks: number }
      | { ok: false; reason: string; cancelled?: boolean; resolvedTitle?: string }
    > => {
      if (!(await waitWhilePaused())) {
        return {
          ok: false,
          reason: 'تم إلغاء الاستيراد.',
          cancelled: true,
          resolvedTitle: fallbackTitle,
        };
      }

      setQueueState((prev) => ({
        ...prev,
        currentVideoTitle: fallbackTitle,
        currentStepLabel: 'تعذّر جلب الترجمة — جارٍ التفريغ مباشرة بـ Gemini…',
        retryNotice: null,
      }));

      try {
        const directRes = await callUserGeminiYoutubeDirectUrl({
          apiKey,
          videoId: item.id,
          durationSeconds: fallbackDuration,
          isCancelled: () => isCancelledRef.current || !isMountedRef.current,
          onProgress: ({ currentSegment, totalSegments, startSec, endSec }) => {
            if (!isMountedRef.current) return;
            const rangePart =
              endSec !== null ? ` (${formatDuration(startSec)} – ${formatDuration(endSec)})` : '';
            const segPart = totalSegments
              ? `الجزء ${currentSegment} من ${totalSegments}`
              : `الجزء ${currentSegment}`;
            setQueueState((prev) => ({
              ...prev,
              currentStepLabel: `مباشرة بـ Gemini · ${segPart}${rangePart}…`,
            }));
          },
          onRetryStatus: (msg) => {
            if (isMountedRef.current) {
              setQueueState((prev) => ({ ...prev, retryNotice: msg }));
            }
          },
        });

        if (directRes.model) onGeminiModelUsed?.(directRes.model);

        if (directRes.cancelledEarly || isCancelledRef.current) {
          return {
            ok: false,
            reason: 'تم إلغاء الاستيراد.',
            cancelled: true,
            resolvedTitle: fallbackTitle,
          };
        }

        const built = appendDeduplicatedSentences([], directRes.sentences, `yt-qg-${item.id}`);
        if (built.length === 0) {
          return {
            ok: false,
            reason: 'تعذّر استخراج جمل إنجليزية من هذا الفيديو حتى عبر Gemini.',
            resolvedTitle: fallbackTitle,
          };
        }

        const coveredPct = directRes.isComplete
          ? 100
          : fallbackDuration && directRes.coveredSeconds
            ? Math.max(1, Math.min(99, Math.round((directRes.coveredSeconds / fallbackDuration) * 100)))
            : Math.max(
                1,
                Math.min(
                  99,
                  Math.round(
                    (directRes.processedSegments / Math.max(1, directRes.totalSegments)) * 100
                  )
                )
              );

        const coverage: TranscriptCoverageInfo = {
          isComplete: directRes.isComplete,
          coveredPercent: coveredPct,
          coveredSeconds: directRes.coveredSeconds,
          totalSeconds: fallbackDuration ?? undefined,
          processedChunks: directRes.processedSegments,
          totalChunks: directRes.totalSegments,
        };

        return {
          ok: true,
          succeededChunks: directRes.processedSegments,
          record: {
            id: fallbackRecordId,
            title: fallbackTitle,
            sourceType: 'youtube',
            engine: 'youtube-gemini',
            sourceUrl: fallbackSourceUrl,
            sourceTag,
            coverage,
            sentences: built,
            createdAt: Date.now(),
          },
        };
      } catch (err: unknown) {
        const reason =
          err instanceof Error
            ? err.message
            : 'تعذّر تفريغ الفيديو بالترجمة النصية أو مباشرة بـ Gemini.';
        return {
          ok: false,
          reason,
          cancelled: isCancelledRef.current,
          resolvedTitle: fallbackTitle,
        };
      } finally {
        if (isMountedRef.current) {
          setQueueState((prev) => ({ ...prev, retryNotice: null }));
        }
      }
    };

    const prepRes = await fetchPrepareWithRateLimitWait(item.id);
    if ('error' in prepRes) {
      if (isCancelledRef.current) {
        return {
          ok: false,
          reason: prepRes.error,
          cancelled: true,
        };
      }
      const fallbackTitle = item.title || `فيديو يوتيوب (${item.id})`;
      const fallbackSourceUrl = `https://www.youtube.com/watch?v=${item.id}`;
      const fallbackRecordId = `yt-rec-${Date.now()}-${item.id}`;
      return runDirectGeminiFallback(fallbackTitle, fallbackSourceUrl, null, fallbackRecordId);
    }

    const prep = prepRes.data;
    const title = prep.videoTitle || item.title || `فيديو يوتيوب (${item.id})`;
    updateVideoTitleAcrossLists(item.id, title);

    setQueueState((prev) => ({
      ...prev,
      currentVideoTitle: title,
    }));

    const sourceUrl = prep.sourceUrl || `https://www.youtube.com/watch?v=${item.id}`;
    const engine = prep.engine || 'youtube-captions';
    const durationSeconds = prep.durationSeconds ?? null;
    const recordId = `yt-rec-${Date.now()}-${item.id}`;

    // Server indicates video needs direct Gemini transcription -> run 10-minute segmented direct URL path
    if (prep.mode === 'video-chunks' || prep.mode === 'video-chunks-adaptive') {
      return runDirectGeminiFallback(title, sourceUrl, durationSeconds, recordId);
    }

    // Mode: direct-sentences (translate in batches with user's key)
    if (prep.mode === 'direct-sentences') {
      const rawSentences = prep.sentences ?? [];
      if (rawSentences.length === 0) {
        return runDirectGeminiFallback(title, sourceUrl, durationSeconds, recordId);
      }

      const englishList = rawSentences.map((s) => s.english.trim()).filter(Boolean);
      const arabicList = englishList.map((_, idx) => rawSentences[idx]?.arabic?.trim() ?? '');
      const BATCH_SIZE = 45;
      const totalBatches = Math.ceil(englishList.length / BATCH_SIZE);

      for (let b = 0; b < totalBatches; b += 1) {
        if (!(await waitWhilePaused())) {
          return { ok: false, reason: 'تم إلغاء الاستيراد.', cancelled: true, resolvedTitle: title };
        }
        const start = b * BATCH_SIZE;
        const batch = englishList.slice(start, start + BATCH_SIZE);
        setQueueState((prev) => ({
          ...prev,
          currentStepLabel: `ترجمة الدفعة ${b + 1} من ${totalBatches}…`,
        }));
        try {
          const trRes = await callUserGeminiTranslateSentences(apiKey, batch, (msg) => {
            if (isMountedRef.current) {
              setQueueState((prev) => ({ ...prev, retryNotice: msg }));
            }
          });
          if (trRes.model) onGeminiModelUsed?.(trRes.model);
          trRes.translations.forEach((tr, idx) => {
            if (typeof tr === 'string' && tr.trim()) {
              arabicList[start + idx] = tr.trim();
            }
          });
        } catch {
          // Keep English sentences even if a translation batch fails
        } finally {
          if (isMountedRef.current) {
            setQueueState((prev) => ({ ...prev, retryNotice: null }));
          }
        }
      }

      const built = appendDeduplicatedSentences(
        [],
        englishList.map((english, idx) => ({ english, arabic: arabicList[idx] ?? '' })),
        `yt-q-${item.id}`
      );
      const coverage: TranscriptCoverageInfo = prep.coverage ?? {
        isComplete: true,
        coveredPercent: 100,
        coveredSeconds: durationSeconds ?? undefined,
        totalSeconds: durationSeconds ?? undefined,
        processedChunks: 1,
        totalChunks: 1,
      };
      return {
        ok: true,
        succeededChunks: 1,
        record: {
          id: recordId,
          title,
          sourceType: 'youtube',
          engine,
          sourceUrl,
          sourceTag,
          coverage,
          sentences: built,
          createdAt: Date.now(),
        },
      };
    }

    // Chunked captions pipeline
    let accumulated: TranscriptSentence[] = [];
    let succeededChunks = 0;
    let failedChunks = 0;
    let coveredSeconds = 0;
    const totalSourceChunks = prep.totalSourceChunks ?? prep.totalChunks ?? 1;

    if (prep.mode === 'captions' && Array.isArray(prep.chunks)) {
      const chunks = prep.chunks;
      for (let i = 0; i < chunks.length; i += 1) {
        if (!(await waitWhilePaused())) {
          return { ok: false, reason: 'تم إلغاء الاستيراد.', cancelled: true, resolvedTitle: title };
        }
        setQueueState((prev) => ({
          ...prev,
          currentStepLabel: `معالجة وترجمة الجزء ${i + 1} من ${chunks.length}…`,
          retryNotice: null,
        }));

        try {
          const res = await callUserGeminiYoutubeChunk(
            apiKey,
            {
              mode: 'captions',
              text: chunks[i].text ?? '',
              chunkIndex: i,
              totalChunks: chunks.length,
            },
            (msg) => {
              if (isMountedRef.current) {
                setQueueState((prev) => ({ ...prev, retryNotice: msg }));
              }
            }
          );
          if (res.model) onGeminiModelUsed?.(res.model);
          accumulated = appendDeduplicatedSentences(accumulated, res.sentences, `yt-qc${i}`);
          succeededChunks += 1;
        } catch {
          // Preserve caption text locally if Gemini fails on a chunk
          const localSplit = splitEnglishSentences(chunks[i].text ?? '').map((english) => ({
            english,
            arabic: '',
          }));
          if (localSplit.length > 0) {
            accumulated = appendDeduplicatedSentences(accumulated, localSplit, `yt-qcl${i}`);
            succeededChunks += 1;
          } else {
            failedChunks += 1;
          }
        } finally {
          if (isMountedRef.current) {
            setQueueState((prev) => ({ ...prev, retryNotice: null }));
          }
        }
      }

      if (durationSeconds && totalSourceChunks > 0) {
        coveredSeconds = Math.min(
          durationSeconds,
          Math.round((succeededChunks / totalSourceChunks) * durationSeconds)
        );
      }
    }

    if (accumulated.length === 0 && !isCancelledRef.current) {
      return runDirectGeminiFallback(title, sourceUrl, durationSeconds, recordId);
    }

    if (accumulated.length === 0) {
      return {
        ok: false,
        reason: 'تعذّر استخراج جمل إنجليزية من هذا الفيديو حالياً.',
        resolvedTitle: title,
      };
    }

    const isComplete =
      !prep.isTruncatedByLimit && failedChunks === 0 && succeededChunks >= totalSourceChunks;

    let coveredPercent = 100;
    if (isComplete) {
      coveredPercent = 100;
      if (durationSeconds) coveredSeconds = durationSeconds;
    } else if (durationSeconds && coveredSeconds > 0) {
      coveredPercent = Math.max(
        1,
        Math.min(99, Math.round((coveredSeconds / durationSeconds) * 100))
      );
    } else {
      coveredPercent = Math.max(
        1,
        Math.min(99, Math.round((succeededChunks / Math.max(1, totalSourceChunks)) * 100))
      );
    }

    const coverage: TranscriptCoverageInfo = {
      isComplete,
      coveredPercent,
      coveredSeconds: coveredSeconds > 0 ? coveredSeconds : undefined,
      totalSeconds: durationSeconds ?? undefined,
      processedChunks: succeededChunks,
      totalChunks: totalSourceChunks,
    };

    return {
      ok: true,
      succeededChunks,
      record: {
        id: recordId,
        title,
        sourceType: 'youtube',
        engine,
        sourceUrl,
        sourceTag,
        coverage,
        sentences: accumulated,
        createdAt: Date.now(),
      },
    };
  };

  // --- Start Sequential Queue ---
  const handleStartQueue = async () => {
    if (queueRunningRef.current) return;

    const selectedItems = activeVideos.filter((v) => activeSelectedIds.has(v.id));
    if (selectedItems.length === 0) return;

    const apiKey = userApiKeyRef.current;
    if (!apiKey) {
      onRequestApiKey(
        'لاستيراد الفيديوهات وترجمتها تلقائياً بمفتاحك، أضف مفتاح Gemini المجاني الخاص بك أولاً.'
      );
      return;
    }

    const sourceTag =
      mode === 'playlist' ? playlistTitle?.trim() || 'قائمة تشغيل يوتيوب' : 'لصق جماعي';

    queueRunningRef.current = true;
    isPausedRef.current = false;
    isCancelledRef.current = false;

    setFailedItems([]);
    setCompletedItems([]);
    setQueueState({
      status: 'running',
      total: selectedItems.length,
      done: 0,
      succeeded: 0,
      currentVideoId: selectedItems[0].id,
      currentVideoTitle: selectedItems[0].title,
      currentStepLabel: 'جارٍ بدء الاستيراد…',
      rateLimitSecondsLeft: 0,
      retryNotice: null,
    });

    let doneCount = 0;
    let succeededCount = 0;

    try {
      for (const item of selectedItems) {
        if (isCancelledRef.current || !isMountedRef.current) break;
        if (!(await waitWhilePaused())) break;

        const outcome = await importSingleQueuedVideo(item, sourceTag, apiKey);

        if (!isMountedRef.current) break;

        if ('reason' in outcome && outcome.cancelled) {
          break;
        }

        doneCount += 1;

        if ('record' in outcome) {
          succeededCount += 1;
          onRecordImported(outcome.record);
          onAwardXp(outcome.succeededChunks >= 3 ? 25 : 15, `youtube-${item.id}`);
          setCompletedIdSet((prev) => {
            const next = new Set(prev);
            next.add(item.id);
            return next;
          });
          setCompletedItems((prev) => [
            ...prev,
            {
              id: item.id,
              title: outcome.record.title,
              recordId: outcome.record.id,
              sentenceCount: outcome.record.sentences.length,
            },
          ]);
        } else {
          setFailedItems((prev) => [
            ...prev.filter((f) => f.id !== item.id),
            {
              id: item.id,
              title: outcome.resolvedTitle || item.title,
              thumbnail: item.thumbnail,
              sourceTag,
              reason: outcome.reason,
            },
          ]);
        }

        setQueueState((prev) => ({
          ...prev,
          done: doneCount,
          succeeded: succeededCount,
        }));
      }

      if (isMountedRef.current) {
        setQueueState((prev) => ({
          ...prev,
          status: isCancelledRef.current ? 'cancelled' : 'completed',
          currentVideoId: null,
          currentStepLabel: '',
          rateLimitSecondsLeft: 0,
          retryNotice: null,
        }));
      }
    } finally {
      queueRunningRef.current = false;
      isPausedRef.current = false;
    }
  };

  // --- Retry Single Failed Item ---
  const handleRetryFailedItem = async (failedItem: FailedQueueItem) => {
    if (queueRunningRef.current) return;

    const apiKey = userApiKeyRef.current;
    if (!apiKey) {
      onRequestApiKey(
        'لإعادة محاولة استيراد هذا الفيديو وترجمته، أضف مفتاح Gemini المجاني الخاص بك أولاً.'
      );
      return;
    }

    queueRunningRef.current = true;
    isPausedRef.current = false;
    isCancelledRef.current = false;
    setRetryingItemId(failedItem.id);

    setQueueState({
      status: 'running',
      total: 1,
      done: 0,
      succeeded: 0,
      currentVideoId: failedItem.id,
      currentVideoTitle: failedItem.title,
      currentStepLabel: 'جارٍ إعادة محاولة استيراد الفيديو…',
      rateLimitSecondsLeft: 0,
      retryNotice: null,
    });

    try {
      const outcome = await importSingleQueuedVideo(
        {
          id: failedItem.id,
          title: failedItem.title,
          thumbnail: failedItem.thumbnail,
          hasResolvedTitle: true,
        },
        failedItem.sourceTag,
        apiKey
      );

      if (!isMountedRef.current) return;

      if ('record' in outcome) {
        onRecordImported(outcome.record);
        onAwardXp(outcome.succeededChunks >= 3 ? 25 : 15, `youtube-${failedItem.id}`);
        setFailedItems((prev) => prev.filter((f) => f.id !== failedItem.id));
        setCompletedIdSet((prev) => {
          const next = new Set(prev);
          next.add(failedItem.id);
          return next;
        });
        setCompletedItems((prev) => [
          ...prev,
          {
            id: failedItem.id,
            title: outcome.record.title,
            recordId: outcome.record.id,
            sentenceCount: outcome.record.sentences.length,
          },
        ]);
        setQueueState((prev) => ({
          ...prev,
          status: 'completed',
          done: 1,
          succeeded: 1,
          currentVideoId: null,
          currentStepLabel: '',
          rateLimitSecondsLeft: 0,
          retryNotice: null,
        }));
      } else {
        if (!outcome.cancelled) {
          setFailedItems((prev) =>
            prev.map((f) =>
              f.id === failedItem.id
                ? { ...f, title: outcome.resolvedTitle || f.title, reason: outcome.reason }
                : f
            )
          );
        }
        setQueueState((prev) => ({
          ...prev,
          status: outcome.cancelled ? 'cancelled' : 'completed',
          done: outcome.cancelled ? 0 : 1,
          succeeded: 0,
          currentVideoId: null,
          currentStepLabel: '',
          rateLimitSecondsLeft: 0,
          retryNotice: null,
        }));
      }
    } finally {
      queueRunningRef.current = false;
      isPausedRef.current = false;
      if (isMountedRef.current) {
        setRetryingItemId(null);
      }
    }
  };

  const handleTogglePause = () => {
    if (!isQueueActive) return;
    if (isPausedRef.current) {
      isPausedRef.current = false;
      setQueueState((prev) => ({
        ...prev,
        status: prev.rateLimitSecondsLeft > 0 ? 'waiting-rate-limit' : 'running',
      }));
    } else {
      isPausedRef.current = true;
      setQueueState((prev) => ({
        ...prev,
        status: 'paused',
      }));
    }
  };

  const handleCancelQueue = () => {
    isCancelledRef.current = true;
    isPausedRef.current = false;
  };

  const progressPercent =
    queueState.total > 0
      ? Math.min(100, Math.round((queueState.done / queueState.total) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {/* Input Card: Playlist vs Bulk Paste */}
      {mode === 'playlist' ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">استيراد من قائمة تشغيل يوتيوب</h2>
            <p className="text-xs leading-relaxed text-slate-600">
              الصق رابط قائمة تشغيل عامة على يوتيوب (أو معرّف القائمة) لتصفّح فيديوهاتها، البحث
              بينها، وتحديد ما تريد استيراده وترجمته بالتتابع.
            </p>
          </div>

          <form onSubmit={(e) => void handleFetchPlaylist(e)} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-3 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  dir="ltr"
                  value={playlistInput}
                  onChange={(e) => {
                    setPlaylistInput(e.target.value);
                    if (playlistError) setPlaylistError(null);
                  }}
                  placeholder="https://www.youtube.com/playlist?list=PL... أو معرّف القائمة"
                  className="font-en w-full min-h-12 rounded-xl border border-slate-300 bg-white pl-10 pr-4 py-2.5 text-sm sm:text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </div>

              <button
                type="submit"
                disabled={isLoadingPlaylist || isQueueActive}
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isLoadingPlaylist ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جارٍ جلب القائمة...</span>
                  </>
                ) : (
                  <>
                    <ListVideo className="w-4 h-4" />
                    <span>جلب القائمة</span>
                  </>
                )}
              </button>
            </div>

            <p className="text-xs text-slate-500">
              يدعم روابط قوائم التشغيل العامة على يوتيوب أو لصق معرّف القائمة مباشرة (مثل PL...).
            </p>
          </form>

          {playlistError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs font-medium text-amber-950">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span className="flex-1 min-w-0">{playlistError}</span>
              <button
                type="button"
                onClick={() => setPlaylistError(null)}
                aria-label="إغلاق التنبيه"
                className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">لصق جماعي لروابط يوتيوب</h2>
            <p className="text-xs leading-relaxed text-slate-600">
              الصق عدة روابط فيديوهات يوتيوب (رابط في كل سطر أو داخل نص مختلط) — سنستخرج الروابط
              الصالحة تلقائياً ونزيل المكرّر لتختار ما تريد استيراده دفعة واحدة.
            </p>
          </div>

          <div className="space-y-3">
            <textarea
              dir="ltr"
              rows={5}
              value={bulkInput}
              onChange={(e) => {
                setBulkInput(e.target.value);
                if (bulkError) setBulkError(null);
              }}
              placeholder={
                'https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://youtu.be/abc123DEF45\nhttps://www.youtube.com/shorts/xyz987UVW65'
              }
              className="font-en w-full rounded-xl border border-slate-300 bg-white p-4 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                يدعم: youtube.com/watch · youtu.be · shorts · embed
              </p>

              <div className="flex items-center gap-2">
                {bulkInput.trim() && (
                  <button
                    type="button"
                    disabled={isQueueActive}
                    onClick={() => {
                      setBulkInput('');
                      setBulkVideos([]);
                      setBulkSelectedIds(new Set());
                      setBulkParseSummary(null);
                      setBulkError(null);
                    }}
                    className="min-h-10 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    مسح الكل
                  </button>
                )}
                <button
                  type="button"
                  disabled={isQueueActive || !bulkInput.trim()}
                  onClick={handleParseBulkUrls}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  <span>تحليل الروابط</span>
                </button>
              </div>
            </div>

            {bulkParseSummary && bulkParseSummary.valid > 0 && (
              <p className="text-xs text-slate-600 tabular-nums">
                تم استخراج <span className="font-semibold text-teal-800">{bulkParseSummary.valid}</span>{' '}
                فيديو فريد
                {bulkParseSummary.duplicatesRemoved > 0 && (
                  <>
                    <span className="mx-2 text-slate-300">·</span>
                    تمت إزالة {bulkParseSummary.duplicatesRemoved} مكرر
                  </>
                )}
                {bulkParseSummary.invalidCount > 0 && (
                  <>
                    <span className="mx-2 text-slate-300">·</span>
                    تم تجاهل {bulkParseSummary.invalidCount} رابط غير صالح
                  </>
                )}
              </p>
            )}

            {bulkError && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs font-medium text-amber-950">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span className="flex-1 min-w-0">{bulkError}</span>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Queue Progress & Controls Panel */}
      {queueState.status !== 'idle' && (
        <section
          aria-live="polite"
          className={`rounded-2xl border p-5 sm:p-6 space-y-4 ${
            queueState.status === 'waiting-rate-limit'
              ? 'border-amber-200 bg-amber-50/70 text-amber-950'
              : queueState.status === 'completed'
                ? 'border-teal-200 bg-teal-50/60 text-teal-950'
                : queueState.status === 'cancelled'
                  ? 'border-slate-200 bg-slate-50 text-slate-900'
                  : 'border-teal-200 bg-teal-50/70 text-teal-950'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              {queueState.status === 'waiting-rate-limit' ? (
                <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              ) : queueState.status === 'paused' ? (
                <Pause className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
              ) : queueState.status === 'completed' ? (
                <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
              ) : queueState.status === 'cancelled' ? (
                <Square className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" />
              ) : (
                <Loader2 className="w-5 h-5 animate-spin text-teal-700 shrink-0 mt-0.5" />
              )}

              <div className="min-w-0 space-y-1">
                <p className="text-sm font-bold tabular-nums">
                  {queueState.status === 'waiting-rate-limit'
                    ? `انتظار حد الخادم… (${queueState.done} / ${queueState.total})`
                    : queueState.status === 'paused'
                      ? `الاستيراد متوقف مؤقتاً (${queueState.done} / ${queueState.total})`
                      : queueState.status === 'completed'
                        ? `اكتمل الاستيراد — نجح ${queueState.succeeded} من ${queueState.total}`
                        : queueState.status === 'cancelled'
                          ? `تم إلغاء القائمة (${queueState.done} / ${queueState.total} مكتمل)`
                          : `جارٍ الاستيراد (${queueState.done} / ${queueState.total})`}
                </p>

                {isQueueActive && queueState.currentVideoTitle && (
                  <p className="text-xs opacity-90 break-safe">
                    الفيديو الحالي: <span className="font-semibold">{queueState.currentVideoTitle}</span>
                  </p>
                )}

                {isQueueActive && queueState.currentStepLabel && (
                  <p className="text-xs opacity-80 tabular-nums">{queueState.currentStepLabel}</p>
                )}

                {queueState.retryNotice && (
                  <p className="text-xs font-medium text-amber-800">{queueState.retryNotice}</p>
                )}
              </div>
            </div>

            {isQueueActive ? (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleTogglePause}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {queueState.status === 'paused' ? (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>استئناف</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>إيقاف مؤقت</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCancelQueue}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>إلغاء</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setQueueState(INITIAL_QUEUE_STATE);
                  setCompletedItems([]);
                }}
                aria-label="إخفاء ملخص الاستيراد"
                className="text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-white/80 border border-slate-200/70">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                queueState.status === 'waiting-rate-limit' ? 'bg-amber-500' : 'bg-teal-600'
              }`}
              style={{ width: `${Math.max(isQueueActive ? 4 : 0, progressPercent)}%` }}
            />
          </div>

          {/* Quick links to newly imported records */}
          {completedItems.length > 0 && (
            <div className="border-t border-slate-200/70 pt-3 space-y-2">
              <p className="text-xs font-semibold text-slate-700 tabular-nums">
                تم حفظها في سجل التفريغات ({completedItems.length}):
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {completedItems.slice(-6).map((doneItem) => (
                  <button
                    key={doneItem.recordId}
                    type="button"
                    onClick={() => onOpenImportedRecord(doneItem.recordId)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-800 hover:underline underline-offset-4 cursor-pointer max-w-full"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate max-w-[220px]">{doneItem.title}</span>
                    <span className="text-slate-500 tabular-nums shrink-0">
                      ({doneItem.sentenceCount} جملة)
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Failed Items List with Individual Retry per Item */}
      {failedItems.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 tabular-nums">
                فيديوهات تعذّر استيرادها ({failedItems.length})
              </h3>
            </div>
            <button
              type="button"
              disabled={isQueueActive}
              onClick={() => setFailedItems([])}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 disabled:opacity-50 cursor-pointer"
            >
              مسح القائمة
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {failedItems.map((item) => {
              const isRetrying = retryingItemId === item.id;
              return (
                <div
                  key={item.id}
                  className="py-3 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <VideoThumbnail src={item.thumbnail} alt={item.title} videoId={item.id} />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-sm font-semibold text-slate-900 break-safe line-clamp-2">
                        {item.title}
                      </p>
                      <p className="text-xs text-amber-800 break-safe">{item.reason}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isQueueActive}
                    onClick={() => void handleRetryFailedItem(item)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:border-teal-400 hover:text-teal-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isRetrying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                    <span>إعادة المحاولة</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Shared Selection List (Playlist Videos OR Bulk-Parsed Videos) */}
      {activeVideos.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          {/* Header Metadata & Primary Import Action */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="space-y-1 min-w-0 flex-1">
              <h3 className="text-base sm:text-lg font-bold text-slate-900 break-safe">
                {mode === 'playlist'
                  ? playlistTitle || 'فيديوهات قائمة التشغيل'
                  : 'الفيديوهات الجاهزة للاستيراد (لصق جماعي)'}
              </h3>
              <p className="text-xs text-slate-500 tabular-nums">
                {mode === 'playlist' && playlistTotalCount !== null ? (
                  <>
                    إجمالي القائمة: {playlistTotalCount} فيديو
                    <span className="mx-2 text-slate-300">·</span>
                    تم تحميل {activeVideos.length}
                  </>
                ) : (
                  <>تم تحميل {activeVideos.length} فيديو</>
                )}
                <span className="mx-2 text-slate-300">·</span>
                <span className="font-semibold text-teal-800">
                  تم تحديد {selectedCount} من {activeVideos.length}
                </span>
              </p>
            </div>

            <button
              type="button"
              disabled={selectedCount === 0 || isQueueActive}
              onClick={() => void handleStartQueue()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
            >
              {!userApiKey ? (
                <KeyRound className="w-4 h-4 shrink-0" />
              ) : (
                <Youtube className="w-4 h-4 shrink-0" />
              )}
              <span>استيراد المختار ({selectedCount})</span>
            </button>
          </div>

          {!userApiKey && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 text-xs text-slate-700">
              <span>
                يتطلب الاستيراد والترجمة التلقائية حفظ مفتاح Google Gemini المجاني الخاص بك أولاً.
              </span>
              <button
                type="button"
                onClick={() =>
                  onRequestApiKey(
                    'لاستيراد الفيديوهات المختارة وترجمتها تلقائياً، أضف مفتاح Gemini المجاني الخاص بك.'
                  )
                }
                className="font-semibold text-teal-700 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
              >
                إضافة مفتاحك الآن
              </button>
            </div>
          )}

          {/* Client-Side Search Filter + Select All / Clear */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={activeSearch}
                onChange={(e) => setActiveSearch(e.target.value)}
                placeholder="ابحث داخل الفيديوهات المحمّلة بالعنوان أو المعرّف..."
                className="w-full min-h-10 rounded-xl border border-slate-200 bg-slate-50/70 pr-10 pl-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={filteredVideos.length === 0 || isQueueActive}
                onClick={selectAllVisible}
                className="min-h-10 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {activeSearch.trim() ? 'تحديد نتائج البحث' : 'تحديد الكل'}
              </button>
              <button
                type="button"
                disabled={selectedCount === 0 || isQueueActive}
                onClick={clearSelection}
                className="min-h-10 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                مسح التحديد
              </button>
            </div>
          </div>

          {/* Videos Checkbox List */}
          {filteredVideos.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              لا توجد فيديوهات مطابقة لعبارة البحث في العناصر المحمّلة حالياً.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto pr-0.5">
              {filteredVideos.map((video) => {
                const isSelected = activeSelectedIds.has(video.id);
                const isDone = completedIdSet.has(video.id);
                const isCurrent = queueState.currentVideoId === video.id && isQueueActive;

                return (
                  <label
                    key={video.id}
                    className={`flex items-center gap-3 py-3 first:pt-0 last:pb-0 transition-colors ${
                      isQueueActive ? 'cursor-default' : 'cursor-pointer hover:bg-slate-50/70'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      disabled={isQueueActive}
                      onChange={() => toggleSelectItem(video.id)}
                      className="h-5 w-5 rounded border-slate-300 text-teal-600 focus:ring-teal-600 cursor-pointer shrink-0"
                    />

                    <VideoThumbnail src={video.thumbnail} alt={video.title} videoId={video.id} />

                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm font-semibold text-slate-900 break-safe line-clamp-2">
                        {video.title}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        <span className="font-en">{video.id}</span>
                        {!video.hasResolvedTitle && (
                          <>
                            <span className="mx-2 text-slate-300">·</span>
                            <span>سيُجلب العنوان تلقائياً عند الاستيراد</span>
                          </>
                        )}
                        {isCurrent && (
                          <>
                            <span className="mx-2 text-slate-300">·</span>
                            <span className="font-semibold text-teal-700">جارٍ الاستيراد الآن</span>
                          </>
                        )}
                        {isDone && !isCurrent && (
                          <>
                            <span className="mx-2 text-slate-300">·</span>
                            <span className="font-semibold text-teal-700">تم الاستيراد</span>
                          </>
                        )}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {/* Load More Button (Playlist Continuation Cursor) */}
          {mode === 'playlist' && playlistContinuation && (
            <div className="space-y-3 border-t border-slate-100 pt-4">
              {loadMoreError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs font-medium text-amber-950">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span className="flex-1 min-w-0">{loadMoreError}</span>
                  <button
                    type="button"
                    onClick={() => setLoadMoreError(null)}
                    aria-label="إغلاق التنبيه"
                    className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={isLoadingMorePlaylist || isQueueActive}
                  onClick={() => void handleLoadMorePlaylist()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-medium text-slate-800 hover:border-teal-400 hover:text-teal-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isLoadingMorePlaylist ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جارٍ تحميل المزيد...</span>
                    </>
                  ) : (
                    <span>تحميل المزيد من القائمة</span>
                  )}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

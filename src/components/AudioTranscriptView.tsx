import { ChangeEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Edit3,
  FileAudio,
  Info,
  KeyRound,
  Languages,
  Link2,
  ListVideo,
  Loader2,
  Mic,
  Pause,
  Play,
  Square,
  Trash2,
  Upload,
  X,
  Youtube,
} from 'lucide-react';
import {
  SavedTranscriptRecord,
  TranscriptCoverageInfo,
  TranscriptSentence,
} from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import { useTtsPrefetch } from '../hooks/useTtsPrefetch';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionInstance,
  stopSpeaking,
} from '../utils/speech';
import {
  attachEstimatedTimings,
  blobToBase64,
  cleanPastedTranscriptText,
  extractYouTubeVideoId,
  formatDuration,
  splitEnglishSentences,
} from '../utils/transcript';
import { SaveToggleButton, SpeakButton } from './ActionButtons';
import {
  callUserGeminiTranscribeAudio,
  callUserGeminiTranslateSentences,
  callUserGeminiYoutubeChunk,
  callUserGeminiYoutubeDirectUrl,
} from '../utils/userGemini';
import {
  deleteStoredAudioClip,
  getStoredAudioClip,
  listStoredAudioClipIds,
  saveStoredAudioClip,
} from '../utils/audioStorage';
import { YouTubeBatchImporter } from './YouTubeBatchImporter';
import { InlineExpandedTranscript } from './InlineExpandedTranscript';

const TRANSCRIPTS_STORAGE_KEY = 'masar_a2_transcripts_v1';
const ACTIVE_TRANSCRIPT_ID_KEY = 'masar_a2_active_transcript_id_v1';
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

interface AudioTranscriptViewProps {
  userApiKey: string | null;
  onRequestApiKey: (hint?: string) => void;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onOpenSettings: () => void;
}

interface SpeechRecEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: { transcript: string };
    };
  };
}

interface SpeechRecErrorLike {
  error: string;
}

type SpeechRecCtor = new () => SpeechRecognitionInstance;

function getBrowserSpeechRecCtor(): SpeechRecCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecCtor;
    webkitSpeechRecognition?: SpeechRecCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function loadSavedTranscripts(): SavedTranscriptRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(TRANSCRIPTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadActiveTranscriptId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const id = window.localStorage.getItem(ACTIVE_TRANSCRIPT_ID_KEY);
    return id && id.trim() ? id.trim() : null;
  } catch {
    return null;
  }
}

function inferAudioMime(file: File): string {
  if (file.type && file.type.startsWith('audio/')) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  return 'audio/mpeg';
}

interface YoutubeChunkProgress {
  videoTitle: string;
  currentChunk: number;
  totalChunks: number | null;
  rangeLabel?: string;
  sentencesSoFar: number;
  durationSeconds?: number | null;
}

function formatCoverageSummaryAr(coverage: TranscriptCoverageInfo): string {
  if (coverage.isComplete) {
    if (coverage.totalSeconds && coverage.totalSeconds > 0) {
      return `تم تفريغ الفيديو كاملًا (${formatDuration(coverage.totalSeconds)})`;
    }
    return 'تم تفريغ الفيديو كاملًا';
  }

  const pct = Math.max(1, Math.min(99, Math.round(coverage.coveredPercent)));
  if (
    coverage.coveredSeconds &&
    coverage.totalSeconds &&
    coverage.coveredSeconds > 0 &&
    coverage.totalSeconds > 0
  ) {
    return `تم تفريغ ${pct}% من الفيديو (${formatDuration(coverage.coveredSeconds)} من أصل ${formatDuration(coverage.totalSeconds)})`;
  }
  if (coverage.totalChunks > 0) {
    return `تم تفريغ ${pct}% من الفيديو (${coverage.processedChunks} من ${coverage.totalChunks} أجزاء)`;
  }
  return `تم تفريغ ${pct}% من الفيديو`;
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

export function AudioTranscriptView({
  userApiKey,
  onRequestApiKey,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onOpenSettings,
}: AudioTranscriptViewProps) {
  // BYOK-only: Gemini AI runs exclusively via the visitor's own browser-stored key
  const [activeGeminiModel, setActiveGeminiModel] = useState<string | null>(null);
  const geminiAvailable = Boolean(userApiKey);

  // Active audio media state (in-memory for current uploaded/recorded clip)
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioFileName, setAudioFileName] = useState<string>('');
  const [audioMime, setAudioMime] = useState<string>('audio/mpeg');
  const [audioDuration, setAudioDuration] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [playingSentenceId, setPlayingSentenceId] = useState<string | null>(null);

  // Section sub-tab: Upload/Mic vs From YouTube
  const [inputTab, setInputTab] = useState<'audio' | 'youtube'>('audio');
  const [youtubeMode, setYoutubeMode] = useState<'single' | 'playlist' | 'bulk'>('single');

  // YouTube & manual paste fallback state
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [isFetchingYoutube, setIsFetchingYoutube] = useState(false);
  const [youtubeProgress, setYoutubeProgress] = useState<YoutubeChunkProgress | null>(null);
  const [showPasteFallback, setShowPasteFallback] = useState(false);
  const [pasteTitleDraft, setPasteTitleDraft] = useState('');
  const [pasteTextDraft, setPasteTextDraft] = useState('');
  const [isProcessingPaste, setIsProcessingPaste] = useState(false);

  // History persisted in localStorage + initial active transcript restoration
  const initialRestoredRef = useRef<{
    history: SavedTranscriptRecord[];
    active: SavedTranscriptRecord | null;
  } | null>(null);
  if (initialRestoredRef.current === null) {
    const loadedHistory = loadSavedTranscripts();
    const savedActiveId = loadActiveTranscriptId();
    const matchedActive = savedActiveId
      ? loadedHistory.find((item) => item.id === savedActiveId) ?? null
      : null;
    initialRestoredRef.current = {
      history: loadedHistory,
      active: matchedActive,
    };
  }
  const initialActive = initialRestoredRef.current.active;

  // Active transcript state (initialized from last active saved transcript when returning to this view)
  const [activeRecordId, setActiveRecordId] = useState<string | null>(
    () => initialActive?.id ?? null
  );
  const [transcriptTitle, setTranscriptTitle] = useState<string>(
    () => initialActive?.title ?? ''
  );
  const [transcriptSource, setTranscriptSource] =
    useState<SavedTranscriptRecord['sourceType']>(() => initialActive?.sourceType ?? 'upload');
  const [transcriptEngine, setTranscriptEngine] =
    useState<SavedTranscriptRecord['engine']>(() => initialActive?.engine ?? 'gemini');
  const [transcriptSourceUrl, setTranscriptSourceUrl] = useState<string | undefined>(
    () => initialActive?.sourceUrl
  );
  const [transcriptSourceTag, setTranscriptSourceTag] = useState<string | undefined>(
    () => initialActive?.sourceTag
  );
  const [transcriptCoverage, setTranscriptCoverage] = useState<TranscriptCoverageInfo | undefined>(
    () => initialActive?.coverage
  );
  const [sentences, setSentences] = useState<TranscriptSentence[]>(() =>
    initialActive
      ? initialActive.sentences.map((s) => ({ ...s, startSec: undefined, endSec: undefined }))
      : []
  );

  // Transcript editing state
  const [isEditingTranscript, setIsEditingTranscript] = useState(false);
  const [editDraftText, setEditDraftText] = useState('');
  const [editDraftTitle, setEditDraftTitle] = useState('');
  const [editingArabicId, setEditingArabicId] = useState<string | null>(null);
  const [arabicDraft, setArabicDraft] = useState('');

  // History persisted in localStorage
  const [history, setHistory] = useState<SavedTranscriptRecord[]>(
    () => initialRestoredRef.current?.history ?? []
  );
  // Inline accordion expansion state for saved transcripts history list
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  // IDs of transcripts that currently have a stored audio clip in IndexedDB
  const [storedAudioIds, setStoredAudioIds] = useState<Set<string>>(() => new Set());
  const [audioStorageNotice, setAudioStorageNotice] = useState<string | null>(null);

  // Recording / Live dictation state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingMode, setRecordingMode] = useState<'media' | 'webspeech' | null>(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [liveDictationInterim, setLiveDictationInterim] = useState('');
  const [liveDictationFinal, setLiveDictationFinal] = useState('');

  // Processing / Feedback states
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translatingNotice, setTranslatingNotice] = useState<string | null>(null);
  const [youtubeRetryNotice, setYoutubeRetryNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Refs
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const segmentEndRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const liveRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const liveFinalAccumulatorRef = useRef<string>('');
  const cancelYoutubeRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const audioLoadNonceRef = useRef<number>(0);
  const pendingWebSpeechRecordIdRef = useRef<string | null>(null);
  const webSpeechRecordedBlobRef = useRef<{ blob: Blob; mime: string; label: string } | null>(null);

  const browserSpeechSupported = isSpeechRecognitionSupported();

  // Persist transcript history
  useEffect(() => {
    try {
      window.localStorage.setItem(TRANSCRIPTS_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // Ignore quota issues
    }
  }, [history]);

  // Persist currently open transcript ID so leaving this tab or reopening the app restores it
  useEffect(() => {
    try {
      if (activeRecordId) {
        window.localStorage.setItem(ACTIVE_TRANSCRIPT_ID_KEY, activeRecordId);
      } else {
        window.localStorage.removeItem(ACTIVE_TRANSCRIPT_ID_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeRecordId]);

  // Load stored audio IDs and restore audio for the active transcript on mount
  useEffect(() => {
    isMountedRef.current = true;
    let cancelled = false;

    void listStoredAudioClipIds().then((ids) => {
      if (!cancelled && isMountedRef.current) {
        setStoredAudioIds(ids);
      }
    });

    if (initialActive) {
      const nonce = ++audioLoadNonceRef.current;
      void getStoredAudioClip(initialActive.id).then((clip) => {
        if (cancelled || !isMountedRef.current || audioLoadNonceRef.current !== nonce) {
          return;
        }
        if (clip) {
          const nextUrl = URL.createObjectURL(clip.blob);
          setAudioUrl(nextUrl);
          setAudioBlob(clip.blob);
          setAudioFileName(clip.fileName || initialActive.title);
          setAudioMime(clip.mimeType || clip.blob.type || 'audio/mpeg');
          const savedDur = clip.duration && Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
          setAudioDuration(savedDur);
          setPlayingSentenceId(null);
          segmentEndRef.current = null;
          if (savedDur > 0) {
            setSentences((prev) => (prev.length > 0 ? attachEstimatedTimings(prev, savedDur) : prev));
          }
        }
      });
    }

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      stopSpeaking();
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      liveRecRef.current?.abort();
    };
  }, [initialActive]);

  // Background prefetch Gemini TTS for the active open transcript's first 20 sentences
  const activeTranscriptPrefetchTexts = useMemo(
    () => sentences.map((s) => s.english),
    [sentences]
  );
  useTtsPrefetch(
    activeTranscriptPrefetchTexts,
    sentences.length > 0 && !isEditingTranscript && !expandedRecordId
  );

  useEffect(() => {
    return () => {
      if (audioUrl) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  // Sync playback rate to audio element
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, audioUrl]);

  const historyRef = useRef<SavedTranscriptRecord[]>(history);
  historyRef.current = history;

  const upsertHistoryRecord = (record: SavedTranscriptRecord) => {
    setHistory((prev) => {
      const filtered = prev.filter((item) => item.id !== record.id);
      const combined = [record, ...filtered];
      const kept = combined.slice(0, 60);
      const evicted = combined.slice(60);
      if (evicted.length > 0) {
        evicted.forEach((item) => {
          void deleteStoredAudioClip(item.id);
        });
        setStoredAudioIds((prevIds) => {
          const nextIds = new Set(prevIds);
          evicted.forEach((item) => nextIds.delete(item.id));
          return nextIds;
        });
      }
      return kept;
    });
  };

  const persistAudioClipForRecord = async (
    recordId: string,
    blob: Blob,
    mime: string,
    fileName: string,
    duration?: number
  ) => {
    const result = await saveStoredAudioClip({
      id: recordId,
      blob,
      mimeType: mime,
      fileName,
      duration: duration && Number.isFinite(duration) && duration > 0 ? duration : undefined,
    });

    if (!isMountedRef.current) return;

    if (result.ok) {
      setAudioStorageNotice(null);
      setStoredAudioIds((prev) => {
        const next = new Set(prev);
        next.add(recordId);
        return next;
      });
      setHistory((prev) =>
        prev.map((item) => (item.id === recordId ? { ...item, hasStoredAudio: true } : item))
      );
    } else if (result.reason === 'quota') {
      setAudioStorageNotice(
        'تم حفظ النص بنجاح، لكن مساحة التخزين المحلية على جهازك ممتلئة فلم يتم حفظ المقطع الصوتي الأصلي.'
      );
    } else if (result.reason === 'unsupported') {
      setAudioStorageNotice(
        'تم حفظ النص بنجاح، لكن المتصفح لا يسمح بحفظ المقطع الصوتي محلياً (قد يكون التصفح الخاص مفعّلاً).'
      );
    } else {
      setAudioStorageNotice(
        'تم حفظ النص بنجاح، لكن تعذّر حفظ المقطع الصوتي الأصلي محلياً على جهازك.'
      );
    }
  };

  const restoreAudioForRecord = async (
    record: SavedTranscriptRecord,
    options?: { updateStatus?: boolean }
  ) => {
    const nonce = ++audioLoadNonceRef.current;
    const clip = await getStoredAudioClip(record.id);

    if (!isMountedRef.current || audioLoadNonceRef.current !== nonce) {
      return;
    }

    if (clip) {
      const nextUrl = URL.createObjectURL(clip.blob);
      setAudioUrl(nextUrl);
      setAudioBlob(clip.blob);
      setAudioFileName(clip.fileName || record.title);
      setAudioMime(clip.mimeType || clip.blob.type || 'audio/mpeg');
      const savedDur =
        clip.duration && Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
      setAudioDuration(savedDur);
      setPlayingSentenceId(null);
      segmentEndRef.current = null;
      setStoredAudioIds((prev) => {
        if (prev.has(record.id)) return prev;
        const next = new Set(prev);
        next.add(record.id);
        return next;
      });
      if (savedDur > 0) {
        setSentences((prev) => (prev.length > 0 ? attachEstimatedTimings(prev, savedDur) : prev));
      }
      if (options?.updateStatus) {
        setStatusMessage('تم فتح النص المحفوظ مع المقطع الصوتي الأصلي.');
      }
    } else if (options?.updateStatus) {
      setStatusMessage('تم فتح النص المحفوظ. يمكنك الاستماع عبر النطق الصوتي أو تعديل الجمل.');
    }
  };

  const applyNewAudioBlob = (blob: Blob, title: string, mime: string) => {
    audioLoadNonceRef.current += 1;
    const nextUrl = URL.createObjectURL(blob);
    setAudioUrl(nextUrl);
    setAudioBlob(blob);
    setAudioFileName(title);
    setAudioMime(mime);
    setAudioDuration(0);
    setPlayingSentenceId(null);
    segmentEndRef.current = null;
    setAudioStorageNotice(null);
  };

  const transcribeWithGemini = async (
    blob: Blob,
    mime: string,
    title: string,
    source: 'upload' | 'record'
  ) => {
    if (!userApiKey) {
      onRequestApiKey(
        'لتفريغ الملفات والتسجيلات الصوتية بالذكاء الاصطناعي وترجمتها تلقائياً، أضف مفتاح Gemini المجاني الخاص بك.'
      );
      return;
    }

    setIsTranscribing(true);
    setErrorMessage(null);
    setErrorDetails(null);
    setStatusMessage('جارٍ تحويل الصوت إلى نص إنجليزي وترجمة الجمل… قد يستغرق ذلك بضع ثوانٍ.');
    setIsEditingTranscript(false);

    // Show patient automatic-retry status while retrying or switching to a fallback model
    const slowTimer1 = window.setTimeout(() => {
      if (isMountedRef.current) {
        setStatusMessage('الخادم مضغوط، بنعيد المحاولة تلقائيًا... يرجى الانتظار لحظات.');
      }
    }, 5500);
    const slowTimer2 = window.setTimeout(() => {
      if (isMountedRef.current) {
        setStatusMessage('ما زال الخادم مضغوطاً، نجرّب إعادة المحاولة ونموذجاً بديلاً تلقائياً...');
      }
    }, 14000);

    try {
      const base64 = await blobToBase64(blob);
      const payload = await callUserGeminiTranscribeAudio(
        userApiKey,
        {
          audioBase64: base64,
          mimeType: mime,
        },
        (msg) => {
          if (isMountedRef.current) setStatusMessage(msg);
        }
      );

      if (payload.model) {
        setActiveGeminiModel(payload.model);
      }

      const rawList =
        Array.isArray(payload.sentences) && payload.sentences.length > 0
          ? payload.sentences
          : splitEnglishSentences(payload.transcript ?? '').map((english) => ({
              english,
              arabic: '',
            }));

      const built: TranscriptSentence[] = rawList
        .map((item, idx) => ({
          id: `ts-${Date.now()}-${idx}`,
          english: (item.english ?? '').trim(),
          arabic: (item.arabic ?? '').trim(),
        }))
        .filter((item) => item.english.length > 0);

      if (built.length === 0) {
        setErrorDetails('Server returned 0 transcribed sentences.');
        throw new Error(
          'لم يتم استخراج أي جمل مكتوبة من المقطع الصوتي. يمكنك إعادة المحاولة أو استخدام التفريغ الفوري بالمتصفح أو كتابة النص يدوياً.'
        );
      }

      const timed =
        audioDuration > 0 ? attachEstimatedTimings(built, audioDuration) : built;

      const recordId = `rec-${Date.now()}`;
      setActiveRecordId(recordId);
      setTranscriptTitle(title);
      setTranscriptSource(source);
      setTranscriptEngine('gemini');
      setTranscriptSourceUrl(undefined);
      setTranscriptCoverage(undefined);
      setSentences(timed);
      setStatusMessage(`تم تفريغ المقطع بنجاح إلى ${timed.length} جملة.`);

      upsertHistoryRecord({
        id: recordId,
        title,
        sourceType: source,
        engine: 'gemini',
        sentences: timed,
        createdAt: Date.now(),
      });

      void persistAudioClipForRecord(
        recordId,
        blob,
        mime,
        title,
        audioDuration > 0 ? audioDuration : undefined
      );

      onAwardXp(15, `transcribe-${recordId}`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'حدث خطأ غير متوقع أثناء تفريغ الصوت.';
      setErrorMessage(msg);
      setStatusMessage(null);
    } finally {
      window.clearTimeout(slowTimer1);
      window.clearTimeout(slowTimer2);
      setIsTranscribing(false);
    }
  };

  const handleSelectedFile = (file: File) => {
    setErrorMessage(null);
    setStatusMessage(null);

    const lower = file.name.toLowerCase();
    const validExt =
      lower.endsWith('.mp3') || lower.endsWith('.wav') || lower.endsWith('.m4a');
    const validMime =
      file.type === 'audio/mpeg' ||
      file.type === 'audio/mp3' ||
      file.type === 'audio/wav' ||
      file.type === 'audio/x-wav' ||
      file.type === 'audio/mp4' ||
      file.type === 'audio/m4a' ||
      file.type === 'audio/x-m4a';

    if (!validExt && !validMime) {
      setErrorMessage('يرجى اختيار ملف صوتي بصيغة MP3 أو WAV أو M4A.');
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMessage('حجم الملف يتجاوز 15 ميجابايت. يرجى رفع مقطع صوتي أقصر.');
      return;
    }

    const mime = inferAudioMime(file);
    applyNewAudioBlob(file, file.name, mime);

    if (userApiKey) {
      void transcribeWithGemini(file, mime, file.name, 'upload');
    } else {
      onRequestApiKey(
        'لتفريغ الملف الصوتي تلقائياً بالذكاء الاصطناعي وترجمته للعربية، أضف مفتاح Gemini المجاني الخاص بك.'
      );
      setErrorMessage(
        'تم تحميل الملف الصوتي ويمكنك تشغيله هنا. لتفريغه تلقائياً، أضف مفتاح Gemini المجاني الخاص بك ثم اضغط «تفريغ بـ Gemini»، أو اكتب النص يدوياً أدناه.'
      );
      const recordId = `rec-${Date.now()}`;
      setActiveRecordId(recordId);
      setTranscriptTitle(file.name);
      setTranscriptSource('upload');
      setTranscriptEngine('manual');
      setSentences([]);
      setEditDraftTitle(file.name);
      setEditDraftText('');
      setIsEditingTranscript(true);
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      handleSelectedFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleSelectedFile(file);
    }
  };

  // Start microphone recording (MediaRecorder -> Gemini, or MediaRecorder + Web Speech fallback)
  const startMicRecording = async (preferWebSpeech = false) => {
    setErrorMessage(null);
    setStatusMessage(null);
    stopSpeaking();

    const useWebSpeech = preferWebSpeech || geminiAvailable === false;

    if (useWebSpeech) {
      const Ctor = getBrowserSpeechRecCtor();
      if (!Ctor) {
        setErrorMessage(
          'التعرّف الصوتي بالمتصفح غير مدعوم في هذا المتصفح. جرّب متصفح Chrome أو Edge أو ارفع ملفاً صوتياً.'
        );
        return;
      }

      // Also capture real audio with MediaRecorder if permitted so user can replay & persist their own voice
      pendingWebSpeechRecordIdRef.current = null;
      webSpeechRecordedBlobRef.current = null;
      let recorderStarted = false;
      try {
        if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          mediaStreamRef.current = stream;
          const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : '';
          const recorder = preferredMime
            ? new MediaRecorder(stream, { mimeType: preferredMime })
            : new MediaRecorder(stream);
          audioChunksRef.current = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
          };
          recorder.onstop = () => {
            const mimeType = recorder.mimeType || 'audio/webm';
            if (audioChunksRef.current.length > 0) {
              const recordedBlob = new Blob(audioChunksRef.current, { type: mimeType });
              const label = `تسجيل صوتي (${new Date().toLocaleTimeString('ar-EG', {
                hour: '2-digit',
                minute: '2-digit',
              })})`;
              applyNewAudioBlob(recordedBlob, label, mimeType);
              const pendingId = pendingWebSpeechRecordIdRef.current;
              if (pendingId) {
                pendingWebSpeechRecordIdRef.current = null;
                void persistAudioClipForRecord(pendingId, recordedBlob, mimeType, label);
              } else {
                webSpeechRecordedBlobRef.current = { blob: recordedBlob, mime: mimeType, label };
              }
            }
            mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
            mediaStreamRef.current = null;
          };
          recorder.start();
          mediaRecorderRef.current = recorder;
          recorderStarted = true;
        }
      } catch {
        // Proceed with Web Speech API even if MediaRecorder stream fails
      }

      try {
        const rec = new Ctor();
        rec.lang = 'en-US';
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        liveFinalAccumulatorRef.current = '';
        setLiveDictationFinal('');
        setLiveDictationInterim('');

        rec.onresult = (event: SpeechRecEventLike) => {
          let interim = '';
          let addedFinal = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const r = event.results[i];
            const piece = r[0]?.transcript ?? '';
            if (r.isFinal) {
              addedFinal += ` ${piece}`;
            } else {
              interim += piece;
            }
          }
          if (addedFinal.trim()) {
            liveFinalAccumulatorRef.current = `${liveFinalAccumulatorRef.current} ${addedFinal}`.trim();
            setLiveDictationFinal(liveFinalAccumulatorRef.current);
          }
          setLiveDictationInterim(interim.trim());
        };

        rec.onerror = (event: SpeechRecErrorLike) => {
          if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
            setErrorMessage('لم يتم منح إذن الميكروفون. يرجى السماح بالوصول إلى الميكروفون والمحاولة مجدداً.');
            stopMicRecording();
          }
        };

        rec.start();
        liveRecRef.current = rec;
        setIsRecording(true);
        setRecordingMode('webspeech');
        setRecordingSeconds(0);
        if (timerRef.current) window.clearInterval(timerRef.current);
        timerRef.current = window.setInterval(() => {
          setRecordingSeconds((s) => s + 1);
        }, 1000);
        setStatusMessage(
          recorderStarted
            ? 'تحدث الآن بالإنجليزية — يتم التسجيل والتفريغ المباشر معاً.'
            : 'تحدث الآن بالإنجليزية — يتم التفريغ المباشر عبر المتصفح.'
        );
      } catch {
        setErrorMessage('تعذّر بدء التعرّف الصوتي بالمتصفح.');
      }
      return;
    }

    // Standard MediaRecorder -> Gemini transcription
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMessage(
        'تسجيل الميكروفون غير مدعوم في هذا المتصفح. يمكنك رفع ملف صوتي (MP3 أو WAV أو M4A).'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeCandidate = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = mimeCandidate
        ? new MediaRecorder(stream, { mimeType: mimeCandidate })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const mimeType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;

        if (blob.size === 0) {
          setErrorMessage('لم يتم تسجيل صوت كافٍ. حاول التحدث لثوانٍ أطول.');
          return;
        }

        const label = `تسجيل صوتي (${new Date().toLocaleTimeString('ar-EG', {
          hour: '2-digit',
          minute: '2-digit',
        })})`;
        applyNewAudioBlob(blob, label, mimeType);
        void transcribeWithGemini(blob, mimeType, label, 'record');
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setRecordingMode('media');
      setRecordingSeconds(0);
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setErrorMessage(
        'تعذّر الوصول إلى الميكروفون. يرجى السماح بإذن الميكروفون من إعدادات المتصفح.'
      );
    }
  };

  const stopMicRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const modeAtStop = recordingMode;
    setIsRecording(false);
    setRecordingMode(null);

    if (modeAtStop === 'webspeech') {
      liveRecRef.current?.stop();
      liveRecRef.current = null;

      const combined = `${liveFinalAccumulatorRef.current} ${liveDictationInterim}`.trim();
      setLiveDictationInterim('');
      setLiveDictationFinal('');

      if (!combined) {
        pendingWebSpeechRecordIdRef.current = null;
        webSpeechRecordedBlobRef.current = null;
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
        mediaRecorderRef.current = null;
        setErrorMessage('لم يتم التقاط كلام إنجليزي واضح. اضغط على التسجيل وتحدث بوضوح.');
        return;
      }

      const split = splitEnglishSentences(combined);
      const built: TranscriptSentence[] = split.map((english, idx) => ({
        id: `ws-${Date.now()}-${idx}`,
        english,
        arabic: '',
      }));

      const title = `إملاء صوتي (${new Date().toLocaleTimeString('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
      })})`;
      const recordId = `rec-${Date.now()}`;

      setActiveRecordId(recordId);
      setTranscriptTitle(title);
      setTranscriptSource('speech');
      setTranscriptEngine('webspeech');
      setTranscriptSourceUrl(undefined);
      setTranscriptCoverage(undefined);
      setSentences(built);
      setStatusMessage(`تم تحويل كلامك مباشرة إلى ${built.length} جملة عبر المتصفح.`);

      upsertHistoryRecord({
        id: recordId,
        title,
        sourceType: 'speech',
        engine: 'webspeech',
        sentences: built,
        createdAt: Date.now(),
      });

      if (webSpeechRecordedBlobRef.current) {
        const captured = webSpeechRecordedBlobRef.current;
        webSpeechRecordedBlobRef.current = null;
        void persistAudioClipForRecord(recordId, captured.blob, captured.mime, captured.label);
      } else {
        pendingWebSpeechRecordIdRef.current = recordId;
      }

      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaRecorderRef.current = null;

      onAwardXp(10, `speech-transcript-${recordId}`);
      return;
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
  };

  // When audio metadata loads, attach proportional sentence timings
  const handleAudioLoadedMetadata = () => {
    const dur = audioRef.current?.duration ?? 0;
    if (Number.isFinite(dur) && dur > 0) {
      setAudioDuration(dur);
      setSentences((prev) => (prev.length > 0 ? attachEstimatedTimings(prev, dur) : prev));
    }
  };

  // Watch audio playback time to stop neatly at sentence boundary
  const handleAudioTimeUpdate = () => {
    const el = audioRef.current;
    if (!el || segmentEndRef.current === null) return;
    if (el.currentTime >= segmentEndRef.current) {
      el.pause();
      segmentEndRef.current = null;
      setPlayingSentenceId(null);
    }
  };

  const togglePlaySentenceAudio = (sentence: TranscriptSentence) => {
    const el = audioRef.current;
    if (!el || !audioUrl || sentence.startSec === undefined || sentence.endSec === undefined) {
      return;
    }

    stopSpeaking();

    if (playingSentenceId === sentence.id) {
      el.pause();
      segmentEndRef.current = null;
      setPlayingSentenceId(null);
      return;
    }

    el.currentTime = Math.max(0, sentence.startSec);
    el.playbackRate = playbackRate;
    segmentEndRef.current = sentence.endSec;
    setPlayingSentenceId(sentence.id);
    void el.play().catch(() => {
      setPlayingSentenceId(null);
      segmentEndRef.current = null;
    });
  };

  // Edit full transcript
  const openEditMode = () => {
    setEditDraftTitle(transcriptTitle || 'نص مفرّغ');
    setEditDraftText(sentences.map((s) => s.english).join('\n'));
    setIsEditingTranscript(true);
  };

  const saveEditedTranscript = () => {
    const split = splitEnglishSentences(editDraftText);
    if (split.length === 0) {
      setErrorMessage('يرجى كتابة جملة إنجليزية واحدة على الأقل قبل الحفظ.');
      return;
    }

    const existingArabicMap = new Map(
      sentences.map((s) => [s.english.trim().toLowerCase(), s.arabic])
    );

    const rebuilt: TranscriptSentence[] = split.map((english, idx) => ({
      id: `ed-${Date.now()}-${idx}`,
      english,
      arabic: existingArabicMap.get(english.trim().toLowerCase()) ?? '',
    }));

    const timed =
      audioDuration > 0 ? attachEstimatedTimings(rebuilt, audioDuration) : rebuilt;

    const nextId = activeRecordId ?? `rec-${Date.now()}`;
    const nextTitle = editDraftTitle.trim() || transcriptTitle || 'نص مفرّغ';

    setActiveRecordId(nextId);
    setTranscriptTitle(nextTitle);
    setSentences(timed);
    setIsEditingTranscript(false);
    setErrorMessage(null);
    setStatusMessage('تم حفظ تعديلات النص وتقسيمه إلى جمل بنجاح.');

    const existingRecord = history.find((item) => item.id === nextId);
    const shouldPersistAudio = Boolean(audioBlob && transcriptSource !== 'youtube');

    upsertHistoryRecord({
      id: nextId,
      title: nextTitle,
      sourceType: transcriptSource,
      engine: transcriptEngine,
      sourceUrl: transcriptSourceUrl,
      sourceTag: transcriptSourceTag ?? existingRecord?.sourceTag,
      coverage: transcriptCoverage,
      hasStoredAudio: storedAudioIds.has(nextId) || existingRecord?.hasStoredAudio || undefined,
      sentences: timed,
      createdAt: Date.now(),
    });

    if (shouldPersistAudio && audioBlob) {
      void persistAudioClipForRecord(
        nextId,
        audioBlob,
        audioMime,
        audioFileName || nextTitle,
        audioDuration > 0 ? audioDuration : undefined
      );
    }
  };

  const handleSaveSentenceArabic = (sentenceId: string) => {
    const updated = sentences.map((s) =>
      s.id === sentenceId ? { ...s, arabic: arabicDraft.trim() } : s
    );
    setSentences(updated);
    setEditingArabicId(null);
    setArabicDraft('');

    if (activeRecordId) {
      const existingRecord = history.find((item) => item.id === activeRecordId);
      upsertHistoryRecord({
        id: activeRecordId,
        title: transcriptTitle || 'نص مفرّغ',
        sourceType: transcriptSource,
        engine: transcriptEngine,
        sourceUrl: transcriptSourceUrl,
        sourceTag: transcriptSourceTag ?? existingRecord?.sourceTag,
        coverage: transcriptCoverage,
        hasStoredAudio:
          storedAudioIds.has(activeRecordId) || existingRecord?.hasStoredAudio || undefined,
        sentences: updated,
        createdAt: Date.now(),
      });
    }
  };

  const handleTranslateAllWithGemini = async () => {
    if (sentences.length === 0) return;
    if (!userApiKey) {
      onRequestApiKey('لترجمة الجمل إلى العربية تلقائياً، أضف مفتاح Gemini المجاني الخاص بك.');
      return;
    }
    setIsTranslating(true);
    setTranslatingNotice('جارٍ ترجمة الجمل إلى العربية...');
    setErrorMessage(null);

    const slowTimer = window.setTimeout(() => {
      if (isMountedRef.current) {
        setTranslatingNotice('الخادم مضغوط، بنعيد المحاولة تلقائيًا لترجمة الجمل...');
      }
    }, 5500);

    try {
      const BATCH_SIZE = 45;
      const merged = [...sentences];
      const untranslatedIndices = merged
        .map((s, idx) => (!s.arabic.trim() ? idx : -1))
        .filter((idx) => idx !== -1);

      for (let start = 0; start < untranslatedIndices.length; start += BATCH_SIZE) {
        const batchIndices = untranslatedIndices.slice(start, start + BATCH_SIZE);
        const batchTexts = batchIndices.map((idx) => merged[idx].english);
        const directRes = await callUserGeminiTranslateSentences(
          userApiKey,
          batchTexts,
          (msg) => {
            if (isMountedRef.current) setTranslatingNotice(msg);
          }
        );
        const translations = directRes.translations;

        batchIndices.forEach((sentenceIdx, pos) => {
          const translated = translations?.[pos]?.trim();
          if (translated) {
            merged[sentenceIdx] = { ...merged[sentenceIdx], arabic: translated };
          }
        });
      }

      setSentences(merged);

      if (activeRecordId) {
        const existingRecord = history.find((item) => item.id === activeRecordId);
        upsertHistoryRecord({
          id: activeRecordId,
          title: transcriptTitle || 'نص مفرّغ',
          sourceType: transcriptSource,
          engine: transcriptEngine,
          sourceUrl: transcriptSourceUrl,
          sourceTag: transcriptSourceTag ?? existingRecord?.sourceTag,
          coverage: transcriptCoverage,
          hasStoredAudio:
            storedAudioIds.has(activeRecordId) || existingRecord?.hasStoredAudio || undefined,
          sentences: merged,
          createdAt: Date.now(),
        });
      }
      setStatusMessage('تمت ترجمة جميع الجمل إلى العربية.');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذّرت الترجمة.');
    } finally {
      window.clearTimeout(slowTimer);
      setTranslatingNotice(null);
      setIsTranslating(false);
    }
  };

  const loadFromHistory = (record: SavedTranscriptRecord) => {
    stopSpeaking();
    audioLoadNonceRef.current += 1;
    setAudioUrl(null);
    setAudioBlob(null);
    setAudioFileName('');
    setAudioDuration(0);
    setPlayingSentenceId(null);
    segmentEndRef.current = null;

    setActiveRecordId(record.id);
    setTranscriptTitle(record.title);
    setTranscriptSource(record.sourceType);
    setTranscriptEngine(record.engine);
    setTranscriptSourceUrl(record.sourceUrl);
    setTranscriptSourceTag(record.sourceTag);
    setTranscriptCoverage(record.coverage);
    setSentences(record.sentences.map((s) => ({ ...s, startSec: undefined, endSec: undefined })));
    setIsEditingTranscript(false);
    setErrorMessage(null);
    setErrorDetails(null);
    setAudioStorageNotice(null);

    if (record.sourceType === 'youtube') {
      setStatusMessage('تم فتح النص المحفوظ. يمكنك الاستماع عبر النطق الصوتي أو تعديل الجمل.');
      return;
    }

    void restoreAudioForRecord(record, { updateStatus: true });
  };

  const openRecordById = (recordId: string) => {
    const found = historyRef.current.find((item) => item.id === recordId);
    if (found) {
      loadFromHistory(found);
    }
  };

  const deleteHistoryRecord = (id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
    setExpandedRecordId((curr) => {
      if (curr === id) {
        stopSpeaking();
        return null;
      }
      return curr;
    });
    setStoredAudioIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    void deleteStoredAudioClip(id);

    if (activeRecordId === id) {
      clearLoadedAudio();
      setActiveRecordId(null);
      setSentences([]);
      setTranscriptTitle('');
      setTranscriptSourceUrl(undefined);
      setTranscriptSourceTag(undefined);
      setTranscriptCoverage(undefined);
      setStatusMessage(null);
      setAudioStorageNotice(null);
    }
  };

  const toggleExpandHistoryRecord = (recordId: string) => {
    setExpandedRecordId((curr) => {
      if (curr === recordId) {
        stopSpeaking();
        return null;
      }
      stopSpeaking();
      return recordId;
    });
  };

  const clearLoadedAudio = () => {
    stopSpeaking();
    audioLoadNonceRef.current += 1;
    setAudioUrl(null);
    setAudioBlob(null);
    setAudioFileName('');
    setAudioDuration(0);
    setPlayingSentenceId(null);
    segmentEndRef.current = null;
  };

  const requestYoutubeChunkWithRetry = async (
    body: Record<string, unknown>
  ): Promise<{
    sentences: { english: string; arabic?: string }[];
    model?: string;
    reachedVideoEnd?: boolean;
  }> => {
    if (!userApiKey) {
      onRequestApiKey(
        'لتفريغ وترجمة فيديو يوتيوب بالذكاء الاصطناعي، أضف مفتاح Gemini المجاني الخاص بك.'
      );
      throw new Error(
        'لتفريغ وترجمة أجزاء هذا الفيديو بالذكاء الاصطناعي، أضف مفتاح Gemini المجاني الخاص بك.'
      );
    }

    setYoutubeRetryNotice(null);
    const slowTimer = window.setTimeout(() => {
      if (isMountedRef.current) {
        setYoutubeRetryNotice('الخادم مضغوط، بنعيد المحاولة تلقائيًا لهذا الجزء... يرجى الانتظار.');
      }
    }, 6000);

    try {
      return await callUserGeminiYoutubeChunk(userApiKey, body, (msg) => {
        if (isMountedRef.current) setYoutubeRetryNotice(msg);
      });
    } finally {
      window.clearTimeout(slowTimer);
      if (isMountedRef.current) {
        setYoutubeRetryNotice(null);
      }
    }
  };

  const handleFetchYouTubeTranscript = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setErrorDetails(null);
    setStatusMessage(null);

    const trimmed = youtubeUrl.trim();
    if (!trimmed) {
      setErrorMessage('يرجى لصق رابط فيديو يوتيوب أولاً.');
      return;
    }

    const videoId = extractYouTubeVideoId(trimmed);
    if (!videoId) {
      setErrorMessage(
        'رابط يوتيوب غير صالح. يرجى لصق رابط صحيح مثل youtube.com/watch أو youtu.be أو shorts أو embed.'
      );
      return;
    }

    cancelYoutubeRef.current = false;
    setIsFetchingYoutube(true);
    setYoutubeProgress({
      videoTitle: 'جارٍ فحص الفيديو وتجهيز أجزاء التفريغ…',
      currentChunk: 0,
      totalChunks: null,
      sentencesSoFar: 0,
    });
    setShowPasteFallback(false);
    setIsEditingTranscript(false);

    try {
      let prepareRes: Response | null = null;
      let prep: {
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
        details?: string;
        errorCode?: string;
      } | null = null;

      try {
        prepareRes = await fetch('/api/youtube/prepare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: trimmed,
            clientHasGeminiKey: Boolean(userApiKey),
          }),
        });
        const contentType = prepareRes.headers.get('content-type') ?? '';
        const isJson = contentType.includes('application/json');
        prep = isJson ? await prepareRes.json().catch(() => null) : null;
      } catch {
        prepareRes = null;
        prep = null;
      }

      const fallbackTitle = prep?.videoTitle || `فيديو يوتيوب (${videoId})`;
      const fallbackSourceUrl = prep?.sourceUrl || `https://www.youtube.com/watch?v=${videoId}`;
      const fallbackDuration = prep?.durationSeconds ?? null;

      // Helper: second path — send public YouTube URL directly to Gemini from the browser with visitor's own key
      const runDirectGeminiFallback = async (reasonNoticeAr?: string) => {
        if (!userApiKey) {
          setPasteTitleDraft(fallbackTitle);
          setShowPasteFallback(true);
          onRequestApiKey(
            'تعذّر جلب ملف الترجمة النصية من يوتيوب. أضف مفتاح Gemini المجاني الخاص بك لتفريغ الفيديو مباشرة عبر Gemini، أو الصق النص يدوياً.'
          );
          throw new Error(
            'تعذّر جلب الترجمة النصية من يوتيوب. أضف مفتاح Gemini المجاني الخاص بك للتفريغ مباشرة بـ Gemini، أو افتح «Show transcript» في يوتيوب والصق النص يدوياً أدناه.'
          );
        }

        clearLoadedAudio();
        const directRecordId = `yt-rec-${Date.now()}`;
        setActiveRecordId(directRecordId);
        setTranscriptTitle(fallbackTitle);
        setTranscriptSource('youtube');
        setTranscriptEngine('youtube-gemini');
        setTranscriptSourceUrl(fallbackSourceUrl);
        setTranscriptSourceTag(undefined);
        setTranscriptCoverage(undefined);
        setSentences([]);
        if (reasonNoticeAr) {
          setYoutubeRetryNotice(reasonNoticeAr);
        }

        try {
          const directRes = await callUserGeminiYoutubeDirectUrl({
            apiKey: userApiKey,
            videoId,
            durationSeconds: fallbackDuration,
            isCancelled: () => cancelYoutubeRef.current,
            onProgress: ({ currentSegment, totalSegments, startSec, endSec, sentencesSoFar }) => {
              if (!isMountedRef.current) return;
              setYoutubeProgress({
                videoTitle: fallbackTitle,
                currentChunk: currentSegment,
                totalChunks: totalSegments,
                rangeLabel:
                  endSec !== null
                    ? `مباشرة بـ Gemini · ${formatDuration(startSec)} – ${formatDuration(endSec)}`
                    : 'مباشرة بـ Gemini · جاري التفريغ والترجمة',
                sentencesSoFar,
                durationSeconds: fallbackDuration,
              });
            },
            onRetryStatus: (msg) => {
              if (isMountedRef.current) setYoutubeRetryNotice(msg);
            },
          });

          if (directRes.model) setActiveGeminiModel(directRes.model);
          const built = appendDeduplicatedSentences([], directRes.sentences, 'yt-g');
          if (built.length === 0) {
            setPasteTitleDraft(fallbackTitle);
            setShowPasteFallback(true);
            throw new Error(
              'تعذّر استخراج جمل إنجليزية مباشرة بـ Gemini من هذا الفيديو. يمكنك فتح «Show transcript» في يوتيوب ولصق النص يدوياً أدناه.'
            );
          }

          const coveredPct = directRes.isComplete
            ? 100
            : fallbackDuration && directRes.coveredSeconds
              ? Math.max(1, Math.min(99, Math.round((directRes.coveredSeconds / fallbackDuration) * 100)))
              : Math.max(
                  1,
                  Math.min(
                    99,
                    Math.round((directRes.processedSegments / Math.max(1, directRes.totalSegments)) * 100)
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

          setSentences(built);
          setTranscriptCoverage(coverage);
          setTranscriptEngine('youtube-gemini');
          setStatusMessage(
            `تم التفريغ مباشرة بـ Gemini · ${formatCoverageSummaryAr(coverage)} · ${built.length} جملة جاهزة للاستماع والحفظ${directRes.cancelledEarly ? ' (تم الإيقاف بناءً على طلبك)' : ''}.`
          );

          upsertHistoryRecord({
            id: directRecordId,
            title: fallbackTitle,
            sourceType: 'youtube',
            engine: 'youtube-gemini',
            sourceUrl: fallbackSourceUrl,
            coverage,
            sentences: built,
            createdAt: Date.now(),
          });

          onAwardXp(directRes.processedSegments >= 2 ? 25 : 15, `youtube-${videoId}`);
        } catch (directErr) {
          setPasteTitleDraft(fallbackTitle);
          setShowPasteFallback(true);
          throw directErr;
        } finally {
          if (isMountedRef.current) {
            setYoutubeRetryNotice(null);
          }
        }
      };

      // Caption fetch failed on the server (e.g. YouTube block or no captions) -> automatically switch to Gemini direct URL path
      if (!prepareRes || !prepareRes.ok || !prep || !prep.mode) {
        if (prep?.videoTitle) {
          setPasteTitleDraft(prep.videoTitle);
        }
        await runDirectGeminiFallback(
          'تعذّر جلب ملف الترجمة من يوتيوب — جارٍ التفريغ مباشرة بـ Gemini باستخدام مفتاحك...'
        );
        return;
      }

      // Server signalled direct video transcription needed -> run our 10-minute segmented Gemini direct URL path
      if (prep.mode === 'video-chunks' || prep.mode === 'video-chunks-adaptive') {
        await runDirectGeminiFallback(
          'لا توجد ترجمة نصية جاهزة — جارٍ التفريغ مباشرة بـ Gemini باستخدام مفتاحك...'
        );
        return;
      }

      clearLoadedAudio();
      const title = fallbackTitle;
      const sourceUrl = fallbackSourceUrl;
      const engine = prep.engine || 'youtube-captions';
      const recordId = `yt-rec-${Date.now()}`;
      const durationSeconds = fallbackDuration;

      setActiveRecordId(recordId);
      setTranscriptTitle(title);
      setTranscriptSource('youtube');
      setTranscriptEngine(engine);
      setTranscriptSourceUrl(sourceUrl);
      setTranscriptSourceTag(undefined);
      setTranscriptCoverage(undefined);
      setSentences([]);

      // Direct sentences returned without Gemini chunking
      if (prep.mode === 'direct-sentences') {
        const built = appendDeduplicatedSentences([], prep.sentences ?? [], 'yt');
        if (built.length === 0) {
          await runDirectGeminiFallback(
            'لم تُستخرج جمل من ملف الترجمة — جارٍ المحاولة مباشرة بـ Gemini...'
          );
          return;
        }
        const coverage: TranscriptCoverageInfo = prep.coverage ?? {
          isComplete: true,
          coveredPercent: 100,
          coveredSeconds: durationSeconds ?? undefined,
          totalSeconds: durationSeconds ?? undefined,
          processedChunks: 1,
          totalChunks: 1,
        };
        setSentences(built);
        setTranscriptCoverage(coverage);
        setStatusMessage(
          `${formatCoverageSummaryAr(coverage)} · ${built.length} جملة جاهزة للاستماع والحفظ.`
        );
        upsertHistoryRecord({
          id: recordId,
          title,
          sourceType: 'youtube',
          engine,
          sourceUrl,
          coverage,
          sentences: built,
          createdAt: Date.now(),
        });
        onAwardXp(15, `youtube-${videoId}`);
        return;
      }

      let accumulated: TranscriptSentence[] = [];
      let succeededChunks = 0;
      let failedChunks = 0;
      let coveredSeconds = 0;
      let cancelledEarly = false;
      const totalSourceChunks = prep.totalSourceChunks ?? prep.totalChunks ?? 1;

      if (prep.mode === 'captions' && Array.isArray(prep.chunks)) {
        const chunks = prep.chunks;
        for (let i = 0; i < chunks.length; i += 1) {
          if (cancelYoutubeRef.current) {
            cancelledEarly = true;
            break;
          }
          const chunk = chunks[i];
          setYoutubeProgress({
            videoTitle: title,
            currentChunk: i + 1,
            totalChunks: chunks.length,
            sentencesSoFar: accumulated.length,
            durationSeconds,
          });

          try {
            const res = await requestYoutubeChunkWithRetry({
              mode: 'captions',
              text: chunk.text ?? '',
              chunkIndex: i,
              totalChunks: chunks.length,
            });
            if (res.model) setActiveGeminiModel(res.model);
            accumulated = appendDeduplicatedSentences(accumulated, res.sentences, `yt-c${i}`);
            succeededChunks += 1;
          } catch {
            // Preserve caption text locally even if Gemini translation fails on one chunk
            const localSplit = splitEnglishSentences(chunk.text ?? '').map((english) => ({
              english,
              arabic: '',
            }));
            if (localSplit.length > 0) {
              accumulated = appendDeduplicatedSentences(accumulated, localSplit, `yt-cl${i}`);
              succeededChunks += 1;
            } else {
              failedChunks += 1;
            }
          }

          setSentences(accumulated);
        }

        if (durationSeconds && totalSourceChunks > 0) {
          coveredSeconds = Math.min(
            durationSeconds,
            Math.round((succeededChunks / totalSourceChunks) * durationSeconds)
          );
        }
      }

      if (accumulated.length === 0) {
        if (!cancelledEarly) {
          await runDirectGeminiFallback(
            'لم تُستخرج جمل من ملف الترجمة — جارٍ المحاولة مباشرة بـ Gemini...'
          );
          return;
        }
        setPasteTitleDraft(title);
        setShowPasteFallback(true);
        throw new Error(
          'تعذّر استخراج جمل إنجليزية من هذا الفيديو حالياً. يمكنك فتح "Show transcript" في يوتيوب ولصق النص يدوياً أدناه.'
        );
      }

      // Compute honest coverage metadata
      const isComplete =
        !prep.isTruncatedByLimit &&
        !cancelledEarly &&
        failedChunks === 0 &&
        succeededChunks >= totalSourceChunks;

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

      setTranscriptCoverage(coverage);
      setSentences(accumulated);

      const summaryAr = formatCoverageSummaryAr(coverage);
      if (isComplete) {
        setStatusMessage(`${summaryAr} · ${accumulated.length} جملة جاهزة للاستماع والحفظ.`);
      } else {
        setStatusMessage(
          `${summaryAr} · ${accumulated.length} جملة${cancelledEarly ? ' (تم الإيقاف بناءً على طلبك)' : failedChunks > 0 ? ' (تعذّر تفريغ بعض الأجزاء)' : ' (تجاوز الفيديو الحد الأقصى للتفريغ التلقائي)'}.`
        );
      }

      upsertHistoryRecord({
        id: recordId,
        title,
        sourceType: 'youtube',
        engine,
        sourceUrl,
        coverage,
        sentences: accumulated,
        createdAt: Date.now(),
      });

      onAwardXp(succeededChunks >= 3 ? 25 : 15, `youtube-${videoId}`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'حدث خطأ أثناء جلب نص فيديو يوتيوب. يمكنك لصق النص يدوياً أدناه.';
      setErrorMessage(msg);
      setStatusMessage(null);
    } finally {
      setIsFetchingYoutube(false);
      setYoutubeProgress(null);
    }
  };

  const handleProcessPastedTranscript = async () => {
    setErrorMessage(null);
    setErrorDetails(null);

    const cleaned = cleanPastedTranscriptText(pasteTextDraft);
    const split = splitEnglishSentences(cleaned).slice(0, 500);
    if (split.length === 0) {
      setErrorMessage('يرجى لصق نص إنجليزي واحد على الأقل قبل المتابعة.');
      return;
    }

    setIsProcessingPaste(true);
    const arabicList: string[] = split.map(() => '');

    if (userApiKey) {
      const BATCH_SIZE = 45;
      for (let start = 0; start < split.length; start += BATCH_SIZE) {
        try {
          const batch = split.slice(start, start + BATCH_SIZE);
          const directRes = await callUserGeminiTranslateSentences(userApiKey, batch);
          directRes.translations.forEach((tr, idx) => {
            if (typeof tr === 'string' && tr.trim()) {
              arabicList[start + idx] = tr.trim();
            }
          });
        } catch {
          // Proceed cleanly without blocking if a translation batch fails
        }
      }
    }

    clearLoadedAudio();
    const videoId = extractYouTubeVideoId(youtubeUrl);
    const title =
      pasteTitleDraft.trim() ||
      (videoId ? `فيديو يوتيوب (${videoId})` : 'نص مفرّغ من يوتيوب');
    const sourceUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : undefined;

    const built: TranscriptSentence[] = split.map((english, idx) => ({
      id: `paste-${Date.now()}-${idx}`,
      english,
      arabic: arabicList[idx] ?? '',
    }));

    const coverage: TranscriptCoverageInfo = {
      isComplete: true,
      coveredPercent: 100,
      processedChunks: 1,
      totalChunks: 1,
    };

    const recordId = `yt-paste-${Date.now()}`;
    setActiveRecordId(recordId);
    setTranscriptTitle(title);
    setTranscriptSource('youtube');
    setTranscriptEngine('pasted');
    setTranscriptSourceUrl(sourceUrl);
    setTranscriptCoverage(coverage);
    setSentences(built);
    setShowPasteFallback(false);
    setPasteTextDraft('');
    setStatusMessage(`تم تقسيم النص بالكامل إلى ${built.length} جملة جاهزة للاستماع والحفظ.`);

    upsertHistoryRecord({
      id: recordId,
      title,
      sourceType: 'youtube',
      engine: 'pasted',
      sourceUrl,
      coverage,
      sentences: built,
      createdAt: Date.now(),
    });

    onAwardXp(10, `paste-${recordId}`);
    setIsProcessingPaste(false);
  };

  const hasUntranslated = sentences.some((s) => !s.arabic.trim());

  return (
    <div className="space-y-8">
      {/* Page Header & Source Mode Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200/80 pb-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">
            رفع مقطع صوتي أو استخراج نص من يوتيوب
          </h1>
          <p className="text-sm text-slate-600">
            ارفع ملفاً صوتياً، سجّل بصوتك، أو الصق رابط يوتيوب لتحصل على جمل إنجليزية مترجمة قابلة
            للاستماع والتعديل والحفظ في «محفوظاتي».
          </p>
        </div>

        <div
          role="tablist"
          aria-label="اختر مصدر النص"
          className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inputTab === 'audio'}
            onClick={() => {
              setInputTab('audio');
              setErrorMessage(null);
              setErrorDetails(null);
            }}
            className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              inputTab === 'audio'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileAudio className="w-4 h-4 shrink-0" />
            <span>رفع صوت أو تسجيل</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={inputTab === 'youtube'}
            onClick={() => {
              setInputTab('youtube');
              setErrorMessage(null);
              setErrorDetails(null);
            }}
            className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              inputTab === 'youtube'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Youtube className="w-4 h-4 shrink-0" />
            <span>من يوتيوب</span>
          </button>
        </div>
      </div>

      {inputTab === 'audio' ? (
        <>
          {/* Clear Transcription Engine Transparency Notice */}
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 text-sm text-slate-700">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              {userApiKey ? (
                <Info className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
              ) : (
                <KeyRound className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 min-w-0">
                <p className="font-semibold text-slate-900">
                  {userApiKey
                    ? `التفريغ الصوتي الذكي (Gemini AI) جاهز — مفتاحك الخاص مفعّل${activeGeminiModel ? ` (${activeGeminiModel})` : ''}`
                    : 'فعّل التفريغ الصوتي الذكي بمفتاح Gemini المجاني'}
                </p>
                <p className="text-xs leading-relaxed text-slate-600">
                  {userApiKey
                    ? 'تُرسل طلبات تفريغ الصوت وترجمة يوتيوب مباشرة من متصفحك إلى Google Gemini باستخدام مفتاحك المحفوظ محلياً على جهازك.'
                    : 'يعمل التفريغ الصوتي الذكي والترجمة بمفتاح Google Gemini المجاني الخاص بك فقط. يمكنك أيضاً استخدام الإملاء المباشر بالمتصفح (Web Speech) أو استخراج ترجمات يوتيوب العامة بدون مفتاح.'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {!userApiKey && (
                <button
                  type="button"
                  onClick={() =>
                    onRequestApiKey(
                      'لتفريغ الملفات الصوتية (MP3/WAV/M4A) وترجمة الجمل تلقائياً، أضف مفتاح Gemini المجاني الخاص بك.'
                    )
                  }
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>إضافة مفتاحك</span>
                </button>
              )}
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-xs font-medium text-teal-700 hover:underline underline-offset-4 cursor-pointer shrink-0"
              >
                الإعدادات
              </button>
            </div>
          </div>

          {/* Input Cards: Upload File + Record with Microphone */}
          <div className="grid gap-6 md:grid-cols-2">
        {/* Card 1: Upload Audio File */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">1. رفع ملف صوتي</h2>
            <p className="text-xs text-slate-500">
              يدعم صيغ MP3 و WAV و M4A · الحد الأقصى 15 ميجابايت
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-8 text-center transition-colors ${
              isDragging
                ? 'border-teal-600 bg-teal-50/50'
                : 'border-slate-200 bg-slate-50/60 hover:border-teal-300'
            }`}
          >
            <FileAudio className="w-8 h-8 text-teal-700 mb-3" />
            <p className="text-sm font-medium text-slate-800">
              اسحب الملف الصوتي إلى هنا أو اختره من جهازك
            </p>
            <p className="mt-1 text-xs text-slate-500 font-en">.mp3 · .wav · .m4a</p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/m4a,audio/x-m4a"
              onChange={handleFileInputChange}
              className="hidden"
            />

            <button
              type="button"
              disabled={isTranscribing || isRecording}
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              <span>اختيار ملف صوتي</span>
            </button>
          </div>

          {audioFileName && audioBlob && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 border-t border-slate-100 pt-3">
              <span className="truncate max-w-[220px] font-medium text-slate-800">
                الملف الحالي: {audioFileName}
              </span>
              <button
                type="button"
                disabled={isTranscribing}
                onClick={() =>
                  void transcribeWithGemini(audioBlob, audioMime, audioFileName, 'upload')
                }
                className="text-teal-700 font-semibold hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
              >
                {userApiKey ? 'إعادة التفريغ' : 'تفريغ بـ Gemini'}
              </button>
            </div>
          )}
        </section>

        {/* Card 2: Record Audio with Microphone */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">2. تسجيل صوتي بالميكروفون</h2>
            <p className="text-xs text-slate-500">
              سجّل جملة أو فقرة بالإنجليزية لتحويلها فوراً إلى نص مكتوب قابل للحفظ
            </p>
          </div>

          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/60 px-5 py-8 text-center space-y-4">
            <div
              className={`flex h-14 w-14 items-center justify-center rounded-full transition-colors ${
                isRecording
                  ? 'bg-red-100 text-red-700'
                  : 'bg-teal-50 text-teal-700'
              }`}
            >
              <Mic className="w-6 h-6" />
            </div>

            {isRecording ? (
              <div className="space-y-1">
                <p className="text-sm font-semibold text-red-700 tabular-nums">
                  جارٍ التسجيل… {formatDuration(recordingSeconds)}
                </p>
                {recordingMode === 'webspeech' && (liveDictationFinal || liveDictationInterim) && (
                  <p className="font-en text-xs text-slate-700 max-w-md bg-white rounded-lg border border-slate-200 px-3 py-2 text-left">
                    {liveDictationFinal}{' '}
                    <span className="text-slate-400">{liveDictationInterim}</span>
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-slate-600 max-w-xs">
                تحدث بوضوح باللغة الإنجليزية ثم اضغط إيقاف للحصول على النص المقسّم إلى جمل.
              </p>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {isRecording ? (
                <button
                  type="button"
                  onClick={stopMicRecording}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-red-600 px-5 py-2 text-sm font-medium text-white hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>إيقاف وتفريغ الصوت</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isTranscribing}
                    onClick={() => void startMicRecording(false)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Mic className="w-4 h-4" />
                    <span>
                      {geminiAvailable === false
                        ? 'بدء التسجيل والتفريغ المباشر'
                        : 'تسجيل بالميكروفون'}
                    </span>
                  </button>

                  {geminiAvailable !== false && browserSpeechSupported && (
                    <button
                      type="button"
                      disabled={isTranscribing}
                      onClick={() => void startMicRecording(true)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>إملاء مباشر (Web Speech)</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          <p className="text-xs text-slate-500 border-t border-slate-100 pt-3">
            نصيحة: ابدأ بجملتين أو ثلاث جمل قصيرة من يومك لتختبر النطق والكتابة معاً.
          </p>
        </section>
      </div>
        </>
      ) : (
        /* From YouTube Tab */
        <div className="space-y-6">
          {/* Three-Mode Switcher: Single Video / Playlist / Bulk Paste */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="طريقة الاستيراد من يوتيوب"
              className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 max-w-full"
            >
              {(
                [
                  { id: 'single', label: 'فيديو واحد', icon: Youtube },
                  { id: 'playlist', label: 'قائمة تشغيل', icon: ListVideo },
                  { id: 'bulk', label: 'لصق جماعي', icon: ClipboardPaste },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = youtubeMode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setYoutubeMode(tab.id);
                      setErrorMessage(null);
                      setErrorDetails(null);
                    }}
                    className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {youtubeMode === 'single' && (
            <>
          <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-5">
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-900">استخراج النص من رابط يوتيوب</h2>
              <p className="text-xs leading-relaxed text-slate-600">
                الصق رابط فيديو إنجليزي عام يحتوي على ترجمة نصية (Captions / Subtitles). نبحث عن
                الترجمة الإنجليزية (اليدوية أو التلقائية) أولاً ونقسّمها إلى جمل مترجمة جاهزة للحفظ.
              </p>
            </div>

            <form onSubmit={(e) => void handleFetchYouTubeTranscript(e)} className="space-y-3">
              <div className="flex flex-col sm:flex-row gap-3 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="url"
                    dir="ltr"
                    value={youtubeUrl}
                    onChange={(e) => {
                      setYoutubeUrl(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="https://www.youtube.com/watch?v=... أو https://youtu.be/..."
                    className="font-en w-full min-h-12 rounded-xl border border-slate-300 bg-white pl-10 pr-4 py-2.5 text-sm sm:text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isFetchingYoutube || isProcessingPaste}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isFetchingYoutube ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جارٍ الاستخراج...</span>
                    </>
                  ) : (
                    <>
                      <Youtube className="w-4 h-4" />
                      <span>استخراج النص</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span>يدعم روابط: youtube.com/watch · youtu.be · shorts · embed</span>
                <button
                  type="button"
                  onClick={() => setShowPasteFallback((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 font-medium text-teal-700 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>{showPasteFallback ? 'إخفاء مربع اللصق اليدوي' : 'أو الصق النص يدوياً'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Manual Paste Transcript Fallback Box */}
          {showPasteFallback && (
            <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-4">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  لصق النص يدوياً (البديل السريع)
                </h3>
                <p className="text-xs leading-relaxed text-slate-600">
                  يمكنك نسخ النص من يوتيوب (من زر «إظهار النص / Show transcript» أسفل الفيديو) أو من
                  أي مصدر آخر ولصقه هنا؛ سنحذف الطوابع الزمنية تلقائياً ونقسّمه إلى جمل مترجمة وقابلة
                  للاستماع والحفظ.
                </p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="yt-paste-title"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    عنوان الفيديو (اختياري)
                  </label>
                  <input
                    id="yt-paste-title"
                    type="text"
                    value={pasteTitleDraft}
                    onChange={(e) => setPasteTitleDraft(e.target.value)}
                    placeholder="مثال: محادثة إنجليزية في المطار"
                    className="w-full min-h-11 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="yt-paste-body"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    الصق النص الإنجليزي هنا
                  </label>
                  <textarea
                    id="yt-paste-body"
                    dir="ltr"
                    rows={6}
                    value={pasteTextDraft}
                    onChange={(e) => setPasteTextDraft(e.target.value)}
                    placeholder={'0:00\nHello everyone, welcome back!\n0:04\nToday we will practice daily English conversations.'}
                    className="font-en w-full rounded-xl border border-slate-300 bg-white p-4 text-sm sm:text-base leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPasteFallback(false)}
                    className="min-h-11 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={isProcessingPaste || !pasteTextDraft.trim()}
                    onClick={() => void handleProcessPastedTranscript()}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isProcessingPaste ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>جارٍ التقسيم والترجمة...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        <span>تحويل إلى جمل وترجمتها</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </section>
          )}
            </>
          )}

          {/* Playlist & Bulk-Paste Batch Importer (kept mounted so active queue/loaded lists persist across mode switches) */}
          <div className={youtubeMode === 'single' ? 'hidden' : ''}>
            <YouTubeBatchImporter
              mode={youtubeMode === 'bulk' ? 'bulk' : 'playlist'}
              userApiKey={userApiKey}
              onRequestApiKey={onRequestApiKey}
              onRecordImported={upsertHistoryRecord}
              onOpenImportedRecord={openRecordById}
              onAwardXp={onAwardXp}
              onGeminiModelUsed={(model) => setActiveGeminiModel(model)}
            />
          </div>
        </div>
      )}

      {/* Loading / Chunk Progress Feedback */}
      {isTranscribing && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-2xl border border-teal-200 bg-teal-50/70 px-5 py-4 text-sm font-medium text-teal-950"
        >
          <Loader2 className="w-5 h-5 animate-spin text-teal-700 shrink-0" />
          <span>
            {statusMessage ||
              'جارٍ تحويل الصوت إلى نص إنجليزي وترجمة الجمل… قد يستغرق ذلك بضع ثوانٍ.'}
          </span>
        </div>
      )}

      {isTranslating && !isTranscribing && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-2xl border border-teal-200 bg-teal-50/70 px-5 py-4 text-sm font-medium text-teal-950"
        >
          <Loader2 className="w-5 h-5 animate-spin text-teal-700 shrink-0" />
          <span>{translatingNotice || 'جارٍ ترجمة الجمل إلى العربية...'}</span>
        </div>
      )}

      {isFetchingYoutube && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50/70 px-5 py-4 space-y-3 text-teal-950">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700 shrink-0" />
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-semibold tabular-nums">
                  {youtubeProgress && youtubeProgress.currentChunk > 0
                    ? youtubeProgress.totalChunks
                      ? `جارٍ تفريغ الجزء ${youtubeProgress.currentChunk} من ${youtubeProgress.totalChunks}${youtubeProgress.rangeLabel ? ` (${youtubeProgress.rangeLabel})` : ''}…`
                      : `جارٍ تفريغ الجزء ${youtubeProgress.currentChunk}${youtubeProgress.rangeLabel ? ` (${youtubeProgress.rangeLabel})` : ''}…`
                    : 'جارٍ فحص فيديو يوتيوب وتجهيز أجزاء التفريغ الكامل…'}
                </p>
                {youtubeProgress?.videoTitle && (
                  <p className="text-xs text-teal-900/80 truncate tabular-nums">
                    {youtubeProgress.videoTitle}
                    {youtubeProgress.durationSeconds
                      ? ` · المدة ${formatDuration(youtubeProgress.durationSeconds)}`
                      : ''}
                    {youtubeProgress.sentencesSoFar > 0
                      ? ` · تم استخراج ${youtubeProgress.sentencesSoFar} جملة حتى الآن`
                      : ''}
                  </p>
                )}
                {youtubeRetryNotice && (
                  <p className="text-xs font-medium text-amber-800 pt-0.5">{youtubeRetryNotice}</p>
                )}
              </div>
            </div>

            {youtubeProgress && youtubeProgress.sentencesSoFar > 0 && (
              <button
                type="button"
                onClick={() => {
                  cancelYoutubeRef.current = true;
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-3 py-1.5 text-xs font-medium text-teal-900 hover:bg-teal-100/60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>إيقاف والاحتفاظ بالمتوفر</span>
              </button>
            )}
          </div>

          {youtubeProgress?.totalChunks && youtubeProgress.totalChunks > 1 && (
            <div className="space-y-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-teal-100">
                <div
                  className="h-full rounded-full bg-teal-600 transition-all duration-300"
                  style={{
                    width: `${Math.max(
                      6,
                      Math.round(
                        ((Math.max(1, youtubeProgress.currentChunk) - 0.35) /
                          youtubeProgress.totalChunks) *
                          100
                      )
                    )}%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-teal-900/75">
                يتم تفريغ الفيديوهات الطويلة على أجزاء متتالية لضمان شمول النص الكامل حتى النهاية.
              </p>
            </div>
          )}
        </div>
      )}

      {errorMessage && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-5 py-4 text-sm text-amber-950 space-y-3">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1 flex-1 min-w-0">
              <p className="font-semibold">{errorMessage}</p>
              {errorDetails && !errorMessage.includes(errorDetails) && (
                <p className="font-en text-xs text-amber-900/80 break-words text-left">
                  {errorDetails}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null);
                setErrorDetails(null);
              }}
              aria-label="إغلاق التنبيه"
              className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {inputTab === 'youtube' ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowPasteFallback(true)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>لصق النص يدوياً</span>
                </button>
                {!userApiKey && (
                  <button
                    type="button"
                    onClick={() =>
                      onRequestApiKey(
                        'للتفريغ الذكي لفيديوهات يوتيوب التي لا تحتوي على ترجمة نصية عامة، أضف مفتاح Gemini المجاني الخاص بك.'
                      )
                    }
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-teal-300 bg-white px-4 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>إضافة مفتاح Gemini للتفريغ الذكي</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {audioBlob && (
                  <button
                    type="button"
                    disabled={isTranscribing}
                    onClick={() =>
                      void transcribeWithGemini(
                        audioBlob,
                        audioMime,
                        audioFileName || 'مقطع صوتي',
                        transcriptSource === 'record' ? 'record' : 'upload'
                      )
                    }
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>إعادة المحاولة</span>
                  </button>
                )}

                {browserSpeechSupported && !isRecording && (
                  <button
                    type="button"
                    onClick={() => void startMicRecording(true)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>التفريغ الفوري بالمتصفح (Web Speech)</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setEditDraftTitle(audioFileName || transcriptTitle || 'نص مفرّغ');
                    setEditDraftText(sentences.map((s) => s.english).join('\n'));
                    setIsEditingTranscript(true);
                  }}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>كتابة أو تعديل النص يدوياً</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {statusMessage && !isTranscribing && !errorMessage && (
        <div className="flex items-center gap-2.5 rounded-xl border border-teal-200 bg-teal-50/60 px-4 py-3 text-xs font-medium text-teal-900">
          <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {audioStorageNotice && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-xs font-medium text-amber-950">
          <div className="flex items-start gap-2.5 min-w-0">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{audioStorageNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setAudioStorageNotice(null)}
            aria-label="إغلاق الملاحظة"
            className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Original Audio Player Bar (when uploaded or recorded audio is loaded) */}
      {audioUrl && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">المقطع الصوتي الأصلي</p>
              <p className="text-sm font-bold text-slate-900">
                {audioFileName || 'تسجيل صوتي'}
                {audioDuration > 0 && (
                  <span className="mr-2 text-xs font-normal text-slate-500 tabular-nums">
                    ({formatDuration(audioDuration)})
                  </span>
                )}
              </p>
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {[
                { rate: 0.75, label: 'بطيء 0.75x' },
                { rate: 1, label: 'عادي 1x' },
              ].map((opt) => (
                <button
                  key={opt.rate}
                  type="button"
                  onClick={() => setPlaybackRate(opt.rate)}
                  className={`min-h-8 rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    playbackRate === opt.rate
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <audio
            ref={audioRef}
            src={audioUrl}
            controls
            onLoadedMetadata={handleAudioLoadedMetadata}
            onTimeUpdate={handleAudioTimeUpdate}
            onEnded={() => {
              setPlayingSentenceId(null);
              segmentEndRef.current = null;
            }}
            className="w-full h-11"
          />
        </section>
      )}

      {/* Transcript Display & Editor */}
      {(sentences.length > 0 || isEditingTranscript) && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-500 tabular-nums">
                النص المكتوب
                <span className="mx-2 text-slate-300">·</span>
                {sentences.length} جملة
                <span className="mx-2 text-slate-300">·</span>
                {transcriptEngine === 'gemini'
                  ? 'تفريغ Gemini AI'
                  : transcriptEngine === 'webspeech'
                    ? 'تفريغ Web Speech API'
                    : transcriptEngine === 'youtube-captions'
                      ? 'ترجمة يوتيوب النصية'
                      : transcriptEngine === 'youtube-gemini'
                        ? 'يوتيوب · مباشرة بـ Gemini'
                        : transcriptEngine === 'pasted'
                          ? 'نص ملصق من يوتيوب'
                          : 'تحرير يدوي'}
              </p>
              <h2 className="text-xl font-bold text-slate-900">
                {transcriptTitle || 'النص الإنجليزي المفرّغ'}
              </h2>
              {transcriptSourceTag && (
                <p className="text-xs font-medium text-teal-800">
                  المصدر: {transcriptSourceTag}
                </p>
              )}
              {transcriptSource === 'youtube' && transcriptCoverage && (
                <p
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${
                    transcriptCoverage.isComplete ? 'text-teal-700' : 'text-amber-700'
                  }`}
                >
                  {transcriptCoverage.isComplete ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{formatCoverageSummaryAr(transcriptCoverage)}</span>
                </p>
              )}
              {transcriptSource === 'youtube' && transcriptSourceUrl && (
                <p className="font-en text-xs text-slate-500 text-left sm:text-right truncate max-w-md">
                  {transcriptSourceUrl}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isEditingTranscript && hasUntranslated && (
                <button
                  type="button"
                  disabled={isTranslating}
                  onClick={() => void handleTranslateAllWithGemini()}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isTranslating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Languages className="w-3.5 h-3.5" />
                  )}
                  <span>ترجمة الجمل للعربية</span>
                </button>
              )}

              {!isEditingTranscript ? (
                <button
                  type="button"
                  onClick={openEditMode}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>تعديل النص</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingTranscript(false)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>إلغاء التعديل</span>
                </button>
              )}
            </div>
          </div>

          {isEditingTranscript ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="transcript-title-edit" className="block text-xs font-semibold text-slate-700">
                  عنوان المقطع
                </label>
                <input
                  id="transcript-title-edit"
                  type="text"
                  value={editDraftTitle}
                  onChange={(e) => setEditDraftTitle(e.target.value)}
                  placeholder="مثال: محادثة مقابلة عمل"
                  className="w-full min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="transcript-text-edit" className="block text-xs font-semibold text-slate-700">
                  النص الإنجليزي (يُقسّم تلقائياً إلى جمل عند النقطة أو علامة الاستفهام أو السطر الجديد)
                </label>
                <textarea
                  id="transcript-text-edit"
                  dir="ltr"
                  rows={7}
                  value={editDraftText}
                  onChange={(e) => setEditDraftText(e.target.value)}
                  placeholder="Write or edit the English transcript here. Each sentence ending with a period, question mark, or exclamation mark will become a separate card."
                  className="font-en w-full rounded-xl border border-slate-300 bg-white p-4 text-base leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsEditingTranscript(false)}
                  className="min-h-11 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={saveEditedTranscript}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>حفظ النسخة المعدّلة</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {sentences.map((sentence, idx) => {
                const canPlayOriginal = Boolean(
                  audioUrl &&
                    sentence.startSec !== undefined &&
                    sentence.endSec !== undefined &&
                    sentence.endSec > sentence.startSec
                );
                const isPlayingOriginal = playingSentenceId === sentence.id;
                const saved = isItemSaved(sentence.english);
                const isEditingAr = editingArabicId === sentence.id;

                return (
                  <div key={sentence.id} className="py-5 first:pt-0 last:pb-0 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-4 min-w-0">
                      <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[220px] min-w-0 space-y-2">
                        <p className="font-en break-safe text-base sm:text-lg font-medium leading-relaxed text-slate-900 text-left">
                          <span className="text-xs font-normal text-slate-400 mr-2 tabular-nums">
                            {idx + 1}.
                          </span>
                          {sentence.english}
                        </p>

                        {isEditingAr ? (
                          <div className="flex flex-wrap items-center gap-2 pt-1 min-w-0">
                            <input
                              type="text"
                              dir="rtl"
                              value={arabicDraft}
                              onChange={(e) => setArabicDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  handleSaveSentenceArabic(sentence.id);
                                }
                              }}
                              placeholder="اكتب الترجمة العربية لهذه الجملة..."
                              className="w-full sm:w-auto sm:flex-1 sm:min-w-[200px] min-w-0 min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveSentenceArabic(sentence.id)}
                              className="min-h-10 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-teal-700 cursor-pointer"
                            >
                              حفظ الترجمة
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingArabicId(null)}
                              className="min-h-10 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-3">
                            {sentence.arabic ? (
                              <p className="text-sm text-slate-600">{sentence.arabic}</p>
                            ) : (
                              <p className="text-xs text-slate-400">
                                لم تُضف ترجمة عربية بعد
                              </p>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingArabicId(sentence.id);
                                setArabicDraft(sentence.arabic);
                              }}
                              className="text-xs font-medium text-teal-700 hover:underline underline-offset-4 cursor-pointer"
                            >
                              {sentence.arabic ? 'تعديل الترجمة' : 'إضافة ترجمة عربية'}
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {canPlayOriginal && (
                          <button
                            type="button"
                            onClick={() => togglePlaySentenceAudio(sentence)}
                            className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              isPlayingOriginal
                                ? 'border-slate-900 bg-slate-900 text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white'
                            }`}
                          >
                            {isPlayingOriginal ? (
                              <>
                                <Pause className="w-3.5 h-3.5" />
                                <span>إيقاف الأصلي</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                <span>الصوت الأصلي</span>
                              </>
                            )}
                          </button>
                        )}

                        <SpeakButton
                          text={sentence.english}
                          rate={playbackRate}
                          size="sm"
                          showSlow
                          labelAr={canPlayOriginal ? 'نطق واضح' : 'استمع'}
                        />

                        <SaveToggleButton
                          compact
                          saved={saved}
                          ariaLabel={`حفظ الجملة في محفوظاتي: ${sentence.english}`}
                          onToggle={() =>
                            onToggleSave({
                              english: sentence.english,
                              arabic:
                                sentence.arabic.trim() ||
                                (transcriptSource === 'youtube'
                                  ? 'جملة محفوظة من فيديو يوتيوب (يمكنك تعديل الترجمة من المحفوظات)'
                                  : 'جملة محفوظة من مقطع صوتي (يمكنك تعديل الترجمة من المحفوظات)'),
                              kind: 'sentence',
                              sourceLabelAr:
                                transcriptSource === 'youtube'
                                  ? `يوتيوب: ${transcriptTitle || 'فيديو يوتيوب'}`
                                  : `مقطع صوتي: ${transcriptTitle || 'تفريغ صوتي'}`,
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Saved Transcripts History — Inline Accordion Expansion */}
      {history.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">التفريغات النصية المحفوظة</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                اضغط على أي تفريغ لعرض جمله والاستماع لها وتكرارها في نفس المكان، أو اضغط «فتح»
                للتعديل والترجمة الكاملة
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {history.map((rec) => {
              const isCurrent = rec.id === activeRecordId;
              const isExpanded = expandedRecordId === rec.id;
              const recordHasAudio = storedAudioIds.has(rec.id);

              return (
                <div key={rec.id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleExpandHistoryRecord(rec.id)}
                      aria-expanded={isExpanded}
                      className="text-right w-full sm:w-auto sm:flex-1 sm:min-w-[200px] min-w-0 flex items-start gap-2.5 group cursor-pointer"
                    >
                      <span
                        className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                          isExpanded
                            ? 'border-teal-600 bg-teal-50 text-teal-700'
                            : 'border-slate-200 bg-slate-50 text-slate-500 group-hover:border-teal-300 group-hover:text-teal-700'
                        }`}
                        aria-hidden="true"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block text-sm font-semibold break-safe transition-colors ${
                            isExpanded || isCurrent
                              ? 'text-teal-700'
                              : 'text-slate-900 group-hover:text-teal-700'
                          }`}
                        >
                          {rec.title}
                        </span>
                        <span className="block text-xs text-slate-500 tabular-nums mt-0.5">
                          {rec.sourceType === 'youtube' ? 'فيديو يوتيوب' : 'مقطع صوتي'}
                          {rec.engine === 'youtube-gemini' && (
                            <>
                              <span className="mx-2 text-slate-300">·</span>
                              <span className="text-teal-700 font-semibold">مباشرة بـ Gemini</span>
                            </>
                          )}
                          {rec.sourceTag && (
                            <>
                              <span className="mx-2 text-slate-300">·</span>
                              <span className="text-teal-800 font-medium">{rec.sourceTag}</span>
                            </>
                          )}
                          <span className="mx-2 text-slate-300">·</span>
                          {rec.sentences.length} جملة
                          {recordHasAudio && (
                            <>
                              <span className="mx-2 text-slate-300">·</span>
                              <span className="text-teal-700 font-medium">مع الصوت الأصلي</span>
                            </>
                          )}
                          {rec.coverage && (
                            <>
                              <span className="mx-2 text-slate-300">·</span>
                              <span
                                className={
                                  rec.coverage.isComplete
                                    ? 'text-teal-700 font-medium'
                                    : 'text-amber-700 font-medium'
                                }
                              >
                                {rec.coverage.isComplete
                                  ? 'الفيديو كاملًا'
                                  : `تغطية ${rec.coverage.coveredPercent}%`}
                              </span>
                            </>
                          )}
                          <span className="mx-2 text-slate-300">·</span>
                          {new Date(rec.createdAt).toLocaleDateString('ar-EG', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </span>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedRecordId(null);
                          loadFromHistory(rec);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 cursor-pointer whitespace-nowrap"
                      >
                        فتح
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteHistoryRecord(rec.id)}
                        aria-label={`حذف تفريغ ${rec.title}`}
                        className="inline-flex min-h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <InlineExpandedTranscript
                      record={rec}
                      hasStoredAudio={recordHasAudio}
                      isItemSaved={isItemSaved}
                      onToggleSave={onToggleSave}
                      onOpenFullView={() => {
                        setExpandedRecordId(null);
                        loadFromHistory(rec);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookmarkPlus,
  BookOpen,
  Calendar,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Repeat,
  RotateCcw,
  Snail,
  Sparkles,
  Trophy,
  Volume2,
} from 'lucide-react';
import { CEFRLevel, DailyStoryRecord, SavedItem } from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import { useTtsPrefetch } from '../hooks/useTtsPrefetch';
import { CEFR_LEVEL_META } from '../utils/levelSettings';
import { getLocalDateKey } from '../utils/srs';
import {
  formatStoryDateAr,
  getTopicForDate,
  loadDailyStories,
  markDailyStoryCompleted,
  saveDailyStory,
} from '../utils/dailyStoryStorage';
import {
  speakEnglish,
  speakEnglishSequence,
  stopSpeaking,
  subscribePlaybackSession,
} from '../utils/speech';
import { callUserGeminiDailyStory } from '../utils/userGemini';
import { SaveToggleButton, SpeakButton } from './ActionButtons';

const DAILY_STORY_XP = 10;

interface DailyStoryViewProps {
  learnerLevel: CEFRLevel;
  userApiKey: string | null;
  onRequestApiKey: (hint?: string) => void;
  dueItems: SavedItem[];
  completedExerciseIds: string[];
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onSaveItemsBatch: (candidates: SaveCandidate[]) => number;
  onAwardXp: (amount: number, exerciseId?: string, silent?: boolean) => void;
  onBackToUnits: () => void;
  onOpenSettings: () => void;
  onStoriesUpdated?: (stories: DailyStoryRecord[]) => void;
}

interface StoryApiResponse {
  titleEn?: string;
  titleAr?: string;
  sentences?: Array<{ english: string; arabic: string }>;
  keyWords?: Array<{ english: string; arabic: string; exampleEn?: string; noteAr?: string }>;
  wovenWords?: string[];
  wordCount?: number;
  level?: CEFRLevel;
  model?: string;
  error?: string;
}

export function DailyStoryView({
  learnerLevel,
  userApiKey,
  onRequestApiKey,
  dueItems,
  completedExerciseIds,
  isItemSaved,
  onToggleSave,
  onSaveItemsBatch,
  onAwardXp,
  onBackToUnits,
  onOpenSettings,
  onStoriesUpdated,
}: DailyStoryViewProps) {
  const todayKey = useMemo(() => getLocalDateKey(new Date()), []);
  const todayTopic = useMemo(() => getTopicForDate(todayKey), [todayKey]);

  const [stories, setStories] = useState<DailyStoryRecord[]>(() => loadDailyStories());
  const [viewingDateKey, setViewingDateKey] = useState<string>(todayKey);
  const [isGenerating, setIsGenerating] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showArabicTranslation, setShowArabicTranslation] = useState(false);
  const [activeSentenceId, setActiveSentenceId] = useState<string | null>(null);
  const [loopingSentenceId, setLoopingSentenceId] = useState<string | null>(null);
  const [loadingSentenceId, setLoadingSentenceId] = useState<string | null>(null);
  const [fullStoryPlayback, setFullStoryPlayback] = useState<'normal' | 'slow' | null>(null);
  const [fullStoryLoading, setFullStoryLoading] = useState<'normal' | 'slow' | null>(null);

  const generatingRef = useRef(false);
  const mountedRef = useRef(true);
  const autoPromptedKeyRef = useRef(false);
  const ownedSessionIdRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribePlaybackSession((sessionId) => {
      if (ownedSessionIdRef.current !== null && ownedSessionIdRef.current !== sessionId) {
        ownedSessionIdRef.current = null;
        if (mountedRef.current) {
          setActiveSentenceId(null);
          setLoopingSentenceId(null);
          setLoadingSentenceId(null);
          setFullStoryPlayback(null);
          setFullStoryLoading(null);
        }
      }
    });
    return () => {
      mountedRef.current = false;
      unsubscribe();
      stopSpeaking();
    };
  }, []);

  // Pick up to 5 due-for-review saved words (preferring single words/short expressions)
  const dueWordsForStory = useMemo(() => {
    const wordsFirst = [...dueItems].sort((a, b) => {
      if (a.kind === 'word' && b.kind !== 'word') return -1;
      if (a.kind !== 'word' && b.kind === 'word') return 1;
      return a.english.length - b.english.length;
    });
    return wordsFirst
      .map((item) => item.english.trim())
      .filter((txt) => txt.length > 0 && txt.length <= 45)
      .slice(0, 5);
  }, [dueItems]);

  const todayStory = useMemo(
    () => stories.find((s) => s.dateKey === todayKey) ?? null,
    [stories, todayKey]
  );

  const activeStory = useMemo(
    () => stories.find((s) => s.dateKey === viewingDateKey) ?? null,
    [stories, viewingDateKey]
  );

  // Background prefetch audio for the active story's sentences and key words (max 20, concurrency 2)
  const storyPrefetchTexts = useMemo(() => {
    if (!activeStory) return [];
    return [
      ...activeStory.sentences.map((s) => s.english),
      ...activeStory.keyWords.map((k) => k.english),
    ];
  }, [activeStory]);
  useTtsPrefetch(storyPrefetchTexts, Boolean(activeStory));

  const archiveStories = useMemo(
    () => stories.filter((s) => s.dateKey !== todayKey),
    [stories, todayKey]
  );

  const generateTodayStory = useCallback(async () => {
    // Double-check localStorage cache first so we NEVER regenerate today's cached story
    const freshCached = loadDailyStories().find((s) => s.dateKey === todayKey);
    if (freshCached) {
      setStories(loadDailyStories());
      setViewingDateKey(todayKey);
      setErrorMsg(null);
      return;
    }

    if (!userApiKey) {
      return;
    }

    if (generatingRef.current) return;
    generatingRef.current = true;
    setIsGenerating(true);
    setErrorMsg(null);
    setLoadingStatus(
      `جارٍ كتابة قصة اليوم بمستوى ${learnerLevel} عن «${todayTopic.topicAr}»...`
    );

    const slowTimer1 = window.setTimeout(() => {
      if (mountedRef.current) {
        setLoadingStatus('الخادم مضغوط، بنعيد المحاولة تلقائيًا... يرجى الانتظار لحظات.');
      }
    }, 6000);
    const slowTimer2 = window.setTimeout(() => {
      if (mountedRef.current) {
        setLoadingStatus('ما زال الخادم مضغوطاً، نجرّب إعادة المحاولة ونموذجاً بديلاً تلقائياً...');
      }
    }, 15000);

    try {
      const data: StoryApiResponse = await callUserGeminiDailyStory(
        userApiKey,
        {
          dateKey: todayKey,
          level: learnerLevel,
          topicEn: todayTopic.topicEn,
          topicHint: todayTopic.promptHint,
          dueWords: dueWordsForStory,
        },
        (msg) => {
          if (mountedRef.current) setLoadingStatus(msg);
        }
      );

      if (!data.titleEn || !data.sentences?.length) {
        throw new Error('تعذّر توليد قصة اليوم بشكل كامل. جرّب إعادة المحاولة.');
      }

      const now = Date.now();
      const newRecord: DailyStoryRecord = {
        id: `story-${todayKey}`,
        dateKey: todayKey,
        level: learnerLevel,
        topicId: todayTopic.id,
        topicAr: todayTopic.topicAr,
        topicEn: todayTopic.topicEn,
        titleEn: data.titleEn.trim(),
        titleAr: (data.titleAr ?? data.titleEn).trim(),
        sentences: data.sentences.map((s, idx) => ({
          id: `st-${todayKey}-s-${idx}`,
          english: s.english.trim(),
          arabic: (s.arabic ?? '').trim(),
        })),
        keyWords: (data.keyWords ?? []).map((k, idx) => ({
          id: `st-${todayKey}-kw-${idx}`,
          english: k.english.trim(),
          arabic: k.arabic.trim(),
          exampleEn: k.exampleEn?.trim() || undefined,
          noteAr: k.noteAr?.trim() || undefined,
        })),
        wovenWords: Array.isArray(data.wovenWords) ? data.wovenWords : [],
        wordCount:
          typeof data.wordCount === 'number' && data.wordCount > 0
            ? data.wordCount
            : data.sentences
                .map((s) => s.english)
                .join(' ')
                .split(/\s+/)
                .filter(Boolean).length,
        createdAt: now,
      };

      const updatedStories = saveDailyStory(newRecord);
      if (mountedRef.current) {
        setStories(updatedStories);
        setViewingDateKey(todayKey);
        setErrorMsg(null);
        onStoriesUpdated?.(updatedStories);
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        const msg =
          err instanceof Error && err.message.trim()
            ? err.message
            : 'تعذّر توليد قصة اليوم حالياً. اضغط إعادة المحاولة، أو تصفح القصص السابقة في الأرشيف.';
        setErrorMsg(msg);
      }
    } finally {
      window.clearTimeout(slowTimer1);
      window.clearTimeout(slowTimer2);
      generatingRef.current = false;
      if (mountedRef.current) {
        setIsGenerating(false);
        setLoadingStatus('');
      }
    }
  }, [todayKey, learnerLevel, todayTopic, userApiKey, dueWordsForStory, onStoriesUpdated]);

  // Auto-generate today's story ONCE if not already cached and personal key exists; otherwise prompt for key
  useEffect(() => {
    if (todayStory) {
      return;
    }
    if (!userApiKey) {
      if (!autoPromptedKeyRef.current) {
        autoPromptedKeyRef.current = true;
        onRequestApiKey('لتوليد «قصة اليوم» المخصّصة لمستواك، أضف مفتاح Gemini المجاني الخاص بك.');
      }
      return;
    }
    autoPromptedKeyRef.current = false;
    if (!generatingRef.current && !errorMsg) {
      void generateTodayStory();
    }
  }, [todayStory, userApiKey, errorMsg, generateTodayStory, onRequestApiKey]);

  const handleOpenStory = (dateKey: string) => {
    ownedSessionIdRef.current = null;
    stopSpeaking();
    setActiveSentenceId(null);
    setLoopingSentenceId(null);
    setLoadingSentenceId(null);
    setFullStoryPlayback(null);
    setFullStoryLoading(null);
    setViewingDateKey(dateKey);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleTapSentence = (
    sentenceId: string,
    english: string,
    storyLevel: CEFRLevel,
    loop = false
  ) => {
    // Clicking the currently active play or loop button toggles it off
    if (
      (!loop && activeSentenceId === sentenceId && loopingSentenceId !== sentenceId && !fullStoryPlayback) ||
      (loop && loopingSentenceId === sentenceId)
    ) {
      ownedSessionIdRef.current = null;
      stopSpeaking();
      setActiveSentenceId(null);
      setLoopingSentenceId(null);
      setLoadingSentenceId(null);
      return;
    }

    setFullStoryPlayback(null);
    setFullStoryLoading(null);
    setActiveSentenceId(sentenceId);
    setLoopingSentenceId(loop ? sentenceId : null);
    setLoadingSentenceId(null);

    speakEnglish(english, {
      rate: CEFR_LEVEL_META[storyLevel].ttsRate,
      loop,
      onSessionStart: (sessionId) => {
        ownedSessionIdRef.current = sessionId;
      },
      onLoadingChange: (loading) => {
        if (mountedRef.current) {
          setLoadingSentenceId(loading ? sentenceId : null);
        }
      },
      onStart: () => {
        if (mountedRef.current) {
          setLoadingSentenceId(null);
          setActiveSentenceId(sentenceId);
          setLoopingSentenceId(loop ? sentenceId : null);
        }
      },
      onEnd: () => {
        ownedSessionIdRef.current = null;
        if (mountedRef.current) {
          setLoadingSentenceId(null);
          setActiveSentenceId((curr) => (curr === sentenceId ? null : curr));
          setLoopingSentenceId((curr) => (curr === sentenceId ? null : curr));
        }
      },
      onError: () => {
        ownedSessionIdRef.current = null;
        if (mountedRef.current) {
          setLoadingSentenceId(null);
          setActiveSentenceId((curr) => (curr === sentenceId ? null : curr));
          setLoopingSentenceId((curr) => (curr === sentenceId ? null : curr));
        }
      },
    });
  };

  const handlePlayFullStory = (story: DailyStoryRecord, mode: 'normal' | 'slow') => {
    if (fullStoryPlayback === mode || fullStoryLoading === mode) {
      ownedSessionIdRef.current = null;
      stopSpeaking();
      setFullStoryPlayback(null);
      setFullStoryLoading(null);
      setActiveSentenceId(null);
      setLoopingSentenceId(null);
      setLoadingSentenceId(null);
      return;
    }

    setLoopingSentenceId(null);
    setLoadingSentenceId(null);
    const rate = mode === 'slow' ? 0.68 : CEFR_LEVEL_META[story.level].ttsRate;
    speakEnglishSequence(
      story.sentences.map((s) => s.english),
      {
        rate,
        onSessionStart: (sessionId) => {
          ownedSessionIdRef.current = sessionId;
        },
        onLoadingChange: (loading) => {
          if (mountedRef.current) {
            setFullStoryLoading(loading ? mode : null);
          }
        },
        onSentenceStart: (idx) => {
          if (mountedRef.current && story.sentences[idx]) {
            setActiveSentenceId(story.sentences[idx].id);
          }
        },
        onStart: () => {
          if (mountedRef.current) {
            setFullStoryLoading(null);
            setFullStoryPlayback(mode);
          }
        },
        onEnd: () => {
          ownedSessionIdRef.current = null;
          if (mountedRef.current) {
            setFullStoryLoading(null);
            setFullStoryPlayback(null);
            setActiveSentenceId(null);
          }
        },
        onError: () => {
          ownedSessionIdRef.current = null;
          if (mountedRef.current) {
            setFullStoryLoading(null);
            setFullStoryPlayback(null);
            setActiveSentenceId(null);
          }
        },
      }
    );
  };

  const isViewingToday = viewingDateKey === todayKey;

  const isStoryFinished = (story: DailyStoryRecord): boolean => {
    return (
      Boolean(story.completedAt) ||
      completedExerciseIds.includes(`daily-story-finish-${story.dateKey}`)
    );
  };

  const handleFinishStory = (story: DailyStoryRecord) => {
    if (isStoryFinished(story)) return;
    const exerciseId = `daily-story-finish-${story.dateKey}`;
    onAwardXp(DAILY_STORY_XP, exerciseId);
    const updated = markDailyStoryCompleted(story.dateKey, todayKey);
    setStories(updated);
    onStoriesUpdated?.(updated);
  };

  const handleSaveAllKeywords = (story: DailyStoryRecord) => {
    const candidates: SaveCandidate[] = story.keyWords.map((kw) => ({
      english: kw.english,
      arabic: kw.arabic,
      kind: 'word',
      sourceLabelAr: `قصة اليوم: ${story.titleAr}`,
      exampleEn: kw.exampleEn,
      noteAr: kw.noteAr,
    }));
    onSaveItemsBatch(candidates);
  };

  const activeLevelMeta = CEFR_LEVEL_META[activeStory?.level ?? learnerLevel];
  const fullArabicText = activeStory
    ? activeStory.sentences
        .map((s) => s.arabic)
        .filter(Boolean)
        .join(' ')
    : '';

  const unsavedKeywordsCount = activeStory
    ? activeStory.keyWords.filter((kw) => !isItemSaved(kw.english)).length
    : 0;

  return (
    <div className="mx-auto w-full max-w-4xl min-w-0 space-y-6">
      {/* Top Bar & Navigation */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              onBackToUnits();
            }}
            className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-slate-600 hover:text-teal-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة إلى الوحدات</span>
          </button>

          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold ${activeLevelMeta.badgeClass}`}
            >
              {activeStory?.level ?? learnerLevel}
            </span>
            <span>{formatStoryDateAr(viewingDateKey, todayKey)}</span>
            <span className="text-slate-300">·</span>
            <span>{activeStory?.topicAr ?? todayTopic.topicAr}</span>
            {activeStory && (
              <>
                <span className="text-slate-300">·</span>
                <span className="tabular-nums">{activeStory.wordCount} كلمة</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-600">
            <span className="font-semibold text-slate-800">
              {isViewingToday ? 'قصة اليوم' : `من الأرشيف (${viewingDateKey})`}
            </span>
            <span className="text-slate-300">·</span>
            <span className={userApiKey ? 'font-semibold text-teal-700' : 'font-semibold text-amber-800'}>
              {userApiKey ? 'مفتاحك الخاص مفعّل' : 'يتطلب مفتاح Gemini مجاني'}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {!isViewingToday && (
              <button
                type="button"
                onClick={() => handleOpenStory(todayKey)}
                className="font-semibold text-teal-700 hover:underline underline-offset-4 cursor-pointer"
              >
                العودة إلى قصة اليوم
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="font-medium text-slate-600 hover:text-teal-700 hover:underline underline-offset-4 cursor-pointer"
            >
              تغيير المستوى من الإعدادات
            </button>
          </div>
        </div>
      </section>

      {/* Main Story Area: No Key Prompt / Loading / Error / Story Reader */}
      {isViewingToday && !todayStory && !userApiKey && !isGenerating ? (
        <section className="rounded-2xl border border-teal-200 bg-white p-6 sm:p-8 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="space-y-1.5 min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900">
                فعّل مميزات الذكاء الاصطناعي بمفتاحك المجاني
              </h1>
              <p className="text-sm leading-relaxed text-slate-600">
                لتوليد «قصة اليوم» المخصّصة لمستواك ({learnerLevel}) عن «{todayTopic.topicAr}»، أضف
                مفتاح Google Gemini المجاني الخاص بك. يُحفظ المفتاح على جهازك فقط، وبمجرد حفظه ستبدأ
                القصة في التوليد فوراً.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() =>
                onRequestApiKey('لتوليد «قصة اليوم» المخصّصة لمستواك، أضف مفتاح Gemini المجاني الخاص بك.')
              }
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>إضافة مفتاحك المجاني الآن</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 transition-colors cursor-pointer"
            >
              <span>الإعدادات</span>
            </button>
          </div>
        </section>
      ) : isViewingToday && isGenerating && !todayStory ? (
        <section
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-slate-200 bg-white p-8 sm:p-12 text-center space-y-4"
        >
          <Loader2 className="w-8 h-8 animate-spin text-teal-600 mx-auto" />
          <div className="space-y-1.5 max-w-md mx-auto">
            <h1 className="text-lg font-bold text-slate-900">نُعدّ لك قصة اليوم</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {loadingStatus ||
                `جارٍ كتابة قصة قصيرة بمستوى ${learnerLevel} حول «${todayTopic.topicAr}»...`}
            </p>
            {dueWordsForStory.length > 0 && (
              <p className="text-xs text-teal-700 pt-1">
                سيتم دمج بعض كلمات مراجعتك المستحقة اليوم داخل القصة بشكل طبيعي.
              </p>
            )}
          </div>
        </section>
      ) : isViewingToday && errorMsg && !todayStory ? (
        <section
          role="alert"
          className="rounded-2xl border border-rose-200 bg-white p-6 sm:p-8 space-y-4"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-slate-900">تعذّر توليد قصة اليوم</h1>
              <p className="text-sm leading-relaxed text-slate-700">{errorMsg}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                void generateTodayStory();
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة المحاولة</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 transition-colors cursor-pointer"
            >
              <span>الإعدادات</span>
            </button>
          </div>
        </section>
      ) : activeStory ? (
        <>
          {/* Story Reader Card */}
          <article className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 space-y-6">
            {/* Title + Full Story Audio + Whole Translation Toggle */}
            <div className="space-y-4 border-b border-slate-100 pb-5">
              <div className="space-y-1.5">
                <h1
                  dir="ltr"
                  className="font-en text-left text-2xl sm:text-3xl font-bold text-slate-900 leading-snug"
                >
                  {activeStory.titleEn}
                </h1>
                <p className="text-base font-semibold text-slate-600">{activeStory.titleAr}</p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex flex-wrap items-center gap-2 max-w-full shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePlayFullStory(activeStory, 'normal')}
                    className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      fullStoryPlayback === 'normal' || fullStoryLoading === 'normal'
                        ? 'border-teal-600 bg-teal-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-700'
                    }`}
                  >
                    {fullStoryLoading === 'normal' ? (
                      <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                    ) : (
                      <Volume2 className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {fullStoryLoading === 'normal'
                        ? 'جارٍ التحضير'
                        : fullStoryPlayback === 'normal'
                          ? 'إيقاف القصة'
                          : 'استمع للقصة كاملة'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePlayFullStory(activeStory, 'slow')}
                    className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      fullStoryPlayback === 'slow' || fullStoryLoading === 'slow'
                        ? 'border-teal-600 bg-teal-50 text-teal-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                    }`}
                  >
                    {fullStoryLoading === 'slow' ? (
                      <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                    ) : (
                      <Snail className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {fullStoryLoading === 'slow'
                        ? 'جارٍ التحضير'
                        : fullStoryPlayback === 'slow'
                          ? 'إيقاف'
                          : 'بطيء'}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowArabicTranslation((prev) => !prev)}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    showArabicTranslation
                      ? 'border-teal-600 bg-teal-50 text-teal-900 font-semibold'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-800'
                  }`}
                >
                  {showArabicTranslation ? (
                    <>
                      <EyeOff className="w-4 h-4 shrink-0" />
                      <span>إخفاء الترجمة العربية</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-4 h-4 shrink-0" />
                      <span>إظهار الترجمة العربية</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Woven Due-Review Words Callout (if any) */}
            {activeStory.wovenWords.length > 0 && (
              <div className="rounded-xl border border-teal-200/80 bg-teal-50/50 px-4 py-3 flex flex-wrap items-center gap-2 text-xs text-teal-950">
                <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
                <span className="font-semibold">كلمات من مراجعتك اليومية وردت في القصة:</span>
                <span dir="ltr" className="font-en font-semibold text-teal-800">
                  {activeStory.wovenWords.join(' · ')}
                </span>
              </div>
            )}

            {/* Sentences List — Tap any sentence to listen or repeat */}
            <div className="space-y-2.5">
              <p className="text-xs font-medium text-slate-500">
                اضغط على أي جملة للاستماع إلى نطقها أو اضغط زر التكرار لإعادة سماعها باستمرار:
              </p>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 bg-[#FAFBFD] overflow-hidden">
                {activeStory.sentences.map((sentence) => {
                  const isActive = activeSentenceId === sentence.id;
                  const isLooping = loopingSentenceId === sentence.id;
                  const isLoading = loadingSentenceId === sentence.id;
                  return (
                    <div
                      key={sentence.id}
                      className={`p-3.5 sm:p-4 flex flex-wrap sm:flex-nowrap items-start justify-between gap-3 transition-colors ${
                        isActive ? 'bg-teal-50/70' : 'hover:bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          handleTapSentence(sentence.id, sentence.english, activeStory.level, false)
                        }
                        className="flex-1 min-w-0 text-left flex items-start gap-2.5 cursor-pointer group"
                        dir="ltr"
                        aria-label={`استمع للجملة: ${sentence.english}`}
                      >
                        <span
                          className={`mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                            isActive && !isLooping
                              ? 'border-teal-600 bg-teal-600 text-white'
                              : 'border-slate-200 bg-white text-teal-700 group-hover:border-teal-300 group-hover:bg-teal-50'
                          }`}
                        >
                          {isLoading && !isLooping ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </span>
                        <span className="font-en break-safe text-base sm:text-[17px] leading-relaxed text-slate-900">
                          {sentence.english}
                          {isLoading && !isLooping && (
                            <span className="block font-sans text-[11px] font-medium text-teal-700 mt-0.5 text-right" dir="rtl">
                              جارٍ التحضير…
                            </span>
                          )}
                        </span>
                      </button>

                      <div className="flex items-center gap-2 shrink-0 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleTapSentence(sentence.id, sentence.english, activeStory.level, true)
                          }
                          aria-pressed={isLooping}
                          aria-label={
                            isLooping
                              ? `إيقاف تكرار الجملة: ${sentence.english}`
                              : `تكرار الجملة باستمرار: ${sentence.english}`
                          }
                          title={isLooping ? 'إيقاف التكرار' : 'تكرار الجملة باستمرار'}
                          className={`inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-2 ${
                            isLooping
                              ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:text-teal-700'
                          }`}
                        >
                          {isLoading && isLooping ? (
                            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                          ) : (
                            <Repeat className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>
                            {isLoading && isLooping
                              ? 'جارٍ التحضير'
                              : isLooping
                                ? 'إيقاف التكرار'
                                : 'تكرار'}
                          </span>
                        </button>

                        <SaveToggleButton
                          compact
                          saved={isItemSaved(sentence.english)}
                          onToggle={() =>
                            onToggleSave({
                              english: sentence.english,
                              arabic: sentence.arabic || activeStory.titleAr,
                              kind: 'sentence',
                              sourceLabelAr: `قصة اليوم: ${activeStory.titleAr}`,
                            })
                          }
                          ariaLabel={`حفظ الجملة في محفوظاتي: ${sentence.english}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Whole-Story Arabic Translation Toggle Panel */}
            {showArabicTranslation && fullArabicText && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-5 space-y-2.5">
                <p className="text-xs font-bold text-teal-800">الترجمة العربية الكاملة للقصة</p>
                <p className="text-sm sm:text-base leading-loose text-slate-800">
                  {fullArabicText}
                </p>
              </div>
            )}

            {/* Story Completion & +10 XP Reward */}
            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
              {isStoryFinished(activeStory) ? (
                <div className="inline-flex items-center gap-2 text-sm font-semibold text-teal-800">
                  <CheckCircle2 className="w-5 h-5 text-teal-600 shrink-0" />
                  <span>
                    أتممت قراءة هذه القصة
                    {activeStory.completedAt ? ` (${activeStory.completedAt})` : ''} · تم احتساب
                    +10 XP
                  </span>
                </div>
              ) : (
                <>
                  <p className="text-xs sm:text-sm text-slate-600">
                    انتهيت من قراءة القصة والاستماع إليها؟ سجّل إتمامها لتحصل على نقاط الخبرة.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleFinishStory(activeStory)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trophy className="w-4 h-4 shrink-0" />
                    <span>أنهيت القصة (+{DAILY_STORY_XP} XP)</span>
                  </button>
                </>
              )}
            </div>
          </article>

          {/* Key Words Section («الكلمات المهمة») */}
          {activeStory.keyWords.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">الكلمات المهمة</h2>
                  <p className="mt-0.5 text-xs sm:text-sm text-slate-500 tabular-nums">
                    {activeStory.keyWords.length} كلمات وعبارات مختارة من القصة بمستوى{' '}
                    {activeStory.level}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleSaveAllKeywords(activeStory)}
                  disabled={unsavedKeywordsCount === 0}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    unsavedKeywordsCount === 0
                      ? 'border border-teal-200 bg-teal-50 text-teal-800 cursor-default'
                      : 'bg-slate-900 text-white hover:bg-teal-700 cursor-pointer'
                  }`}
                >
                  {unsavedKeywordsCount === 0 ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>جميع الكلمات محفوظة</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="w-4 h-4 shrink-0" />
                      <span>حفظ كل الكلمات ({unsavedKeywordsCount})</span>
                    </>
                  )}
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {activeStory.keyWords.map((kw) => {
                  const saved = isItemSaved(kw.english);
                  return (
                    <div
                      key={kw.id}
                      className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5 min-w-0">
                        <p
                          dir="ltr"
                          className="font-en break-safe text-left text-base font-bold text-slate-900"
                        >
                          {kw.english}
                        </p>
                        <p className="text-sm font-medium text-teal-800">{kw.arabic}</p>
                        {kw.noteAr && (
                          <p className="text-xs leading-relaxed text-slate-500">{kw.noteAr}</p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                        <SpeakButton text={kw.english} size="sm" labelAr="استمع" />
                        <SaveToggleButton
                          compact
                          saved={saved}
                          onToggle={() =>
                            onToggleSave({
                              english: kw.english,
                              arabic: kw.arabic,
                              kind: 'word',
                              sourceLabelAr: `قصة اليوم: ${activeStory.titleAr}`,
                              exampleEn: kw.exampleEn,
                              noteAr: kw.noteAr,
                            })
                          }
                          ariaLabel={`حفظ الكلمة في محفوظاتي: ${kw.english}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      ) : null}

      {/* Archive Section — ALWAYS visible so past stories are accessible even if today's generation fails */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-teal-700 shrink-0" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">أرشيف القصص السابقة</h2>
              <p className="text-xs text-slate-500">
                تُحفظ قصص الأيام السابقة تلقائياً على جهازك للرجوع إليها وقراءتها في أي وقت.
              </p>
            </div>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {archiveStories.length} قصة سابقة
          </span>
        </div>

        {archiveStories.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-5 text-center text-xs sm:text-sm text-slate-500">
            ستظهر هنا تلقائياً قصص الأيام السابقة لتتمكن من إعادة قراءتها والاستماع إليها في أي وقت.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 overflow-hidden">
            {archiveStories.map((story) => {
              const isSelected = viewingDateKey === story.dateKey;
              const finished = isStoryFinished(story);
              const meta = CEFR_LEVEL_META[story.level];
              return (
                <button
                  key={story.dateKey}
                  type="button"
                  onClick={() => handleOpenStory(story.dateKey)}
                  className={`w-full p-4 text-right flex flex-wrap items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-teal-50/80' : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <span
                        className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                      >
                        {story.level}
                      </span>
                      <span>{formatStoryDateAr(story.dateKey, todayKey)}</span>
                      <span className="text-slate-300">·</span>
                      <span>{story.topicAr}</span>
                    </div>
                    <p className="text-sm sm:text-base font-bold text-slate-900 break-safe">
                      {story.titleAr}
                    </p>
                    <p dir="ltr" className="font-en text-left text-xs text-slate-500 break-safe">
                      {story.titleEn}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs font-semibold">
                    {finished && (
                      <span className="inline-flex items-center gap-1 text-teal-700">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>مكتملة</span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 text-slate-600">
                      <BookOpen className="w-4 h-4 text-teal-700" />
                      <span>{isSelected ? 'مفتوحة الآن' : 'قراءة'}</span>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

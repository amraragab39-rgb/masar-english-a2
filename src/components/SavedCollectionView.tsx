import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Layers,
  List,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  Trash2,
  Trophy,
} from 'lucide-react';
import { ReviewRating, SavedItem } from '../types/learning';
import { ReviewOutcome } from '../hooks/useLearningStore';
import { useTtsPrefetch } from '../hooks/useTtsPrefetch';
import { SpeakButton } from './ActionButtons';
import { stopSpeaking } from '../utils/speech';
import {
  computeNextReviewSchedule,
  DAILY_REVIEW_BONUS_XP,
  formatIntervalDaysAr,
  formatNextReviewLabelAr,
  getNextUpcomingReviewAr,
  getReviewStageLabelAr,
  isItemDueToday,
  REVIEW_XP_PER_ITEM,
} from '../utils/srs';

export type SavedViewMode = 'list' | 'flashcards' | 'review';

interface SavedCollectionViewProps {
  items: SavedItem[];
  dueItems: SavedItem[];
  onRemoveItem: (id: string) => void;
  onReviewItem: (id: string, rating: ReviewRating) => ReviewOutcome | null;
  onOpenAddModal: () => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  initialMode?: SavedViewMode;
}

type SavedFilter = 'all' | 'due' | 'word' | 'sentence' | 'custom';

interface ReviewSessionStats {
  reviewed: number;
  known: number;
  forgot: number;
  xpEarned: number;
  bonusAwarded: boolean;
}

const EMPTY_SESSION_STATS: ReviewSessionStats = {
  reviewed: 0,
  known: 0,
  forgot: 0,
  xpEarned: 0,
  bonusAwarded: false,
};

function formatDueCountAr(count: number): string {
  if (count === 1) return 'عنصر واحد مستحق';
  if (count === 2) return 'عنصران مستحقان';
  if (count <= 10) return `${count} عناصر مستحقة`;
  return `${count} عنصراً مستحقاً`;
}

export function SavedCollectionView({
  items,
  dueItems,
  onRemoveItem,
  onReviewItem,
  onOpenAddModal,
  onAwardXp,
  initialMode = 'list',
}: SavedCollectionViewProps) {
  const [mode, setMode] = useState<SavedViewMode>(initialMode);
  const [filter, setFilter] = useState<SavedFilter>('all');
  const [query, setQuery] = useState('');

  // Free flashcard session state
  const [deckOrder, setDeckOrder] = useState<string[] | null>(null);
  const [cardIdx, setCardIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [masteredIds, setMasteredIds] = useState<string[]>([]);

  // Spaced Repetition ("مراجعة اليوم") snapshot session state
  const [reviewQueueIds, setReviewQueueIds] = useState<string[]>(() =>
    initialMode === 'review' ? dueItems.map((i) => i.id) : []
  );
  const [reviewIndex, setReviewIndex] = useState(0);
  const [reviewFlipped, setReviewFlipped] = useState(false);
  const [sessionStats, setSessionStats] = useState<ReviewSessionStats>(EMPTY_SESSION_STATS);
  const [lastRatedNote, setLastRatedNote] = useState<string | null>(null);

  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const activeReviewQueue = useMemo(
    () =>
      reviewQueueIds
        .map((id) => itemsById.get(id))
        .filter((item): item is SavedItem => Boolean(item)),
    [reviewQueueIds, itemsById]
  );

  const currentReviewItem = activeReviewQueue[reviewIndex] ?? null;
  const isReviewSessionFinished =
    sessionStats.reviewed > 0 && reviewIndex >= activeReviewQueue.length;

  const nextUpcomingLabel = useMemo(() => getNextUpcomingReviewAr(items), [items]);

  const startDailyReview = () => {
    stopSpeaking();
    setReviewQueueIds(dueItems.map((i) => i.id));
    setReviewIndex(0);
    setReviewFlipped(false);
    setSessionStats(EMPTY_SESSION_STATS);
    setLastRatedNote(null);
    setMode('review');
  };

  const handleRateReviewCard = (rating: ReviewRating) => {
    if (!currentReviewItem) return;
    stopSpeaking();

    const outcome = onReviewItem(currentReviewItem.id, rating);
    const nextIntervalText = outcome
      ? formatIntervalDaysAr(outcome.nextSchedule.intervalDays)
      : rating === 'forgot'
        ? 'غداً'
        : 'بعد يوم';

    setSessionStats((prev) => ({
      reviewed: prev.reviewed + 1,
      known: prev.known + (rating === 'known' ? 1 : 0),
      forgot: prev.forgot + (rating === 'forgot' ? 1 : 0),
      xpEarned: prev.xpEarned + (outcome?.totalXpEarned ?? 0),
      bonusAwarded: prev.bonusAwarded || Boolean(outcome && outcome.bonusXp > 0),
    }));

    setLastRatedNote(
      rating === 'known'
        ? `تمت جدولة "${currentReviewItem.english}" للمراجعة ${nextIntervalText}`
        : `أُعيدت جدولة "${currentReviewItem.english}" للمراجعة غداً`
    );

    setReviewFlipped(false);
    setReviewIndex((prev) => prev + 1);
  };

  const handleRemoveWithCleanup = (id: string) => {
    setReviewQueueIds((prev) => prev.filter((itemId) => itemId !== id));
    onRemoveItem(id);
  };

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'due' && !isItemDueToday(item)) return false;
      if (filter === 'word' && item.kind !== 'word') return false;
      if (filter === 'sentence' && item.kind !== 'sentence') return false;
      if (filter === 'custom' && !item.isCustom) return false;
      if (!q) return true;
      return (
        item.english.toLowerCase().includes(q) ||
        item.arabic.toLowerCase().includes(q) ||
        (item.noteAr?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [items, filter, query]);

  const activeDeck = useMemo(() => {
    if (!deckOrder) return filteredItems;
    const map = new Map(filteredItems.map((i) => [i.id, i]));
    const ordered = deckOrder
      .map((id) => map.get(id))
      .filter((x): x is SavedItem => Boolean(x));
    const missing = filteredItems.filter((i) => !deckOrder.includes(i.id));
    return [...ordered, ...missing];
  }, [filteredItems, deckOrder]);

  const safeIdx = activeDeck.length > 0 ? Math.min(cardIdx, activeDeck.length - 1) : 0;
  const currentCard = activeDeck[safeIdx];

  // Stop any active playback/loop when leaving the Saved Items screen
  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  // Background prefetch audio for up to 60 visible saved items (max 3 concurrent)
  const savedPrefetchTexts = useMemo(() => {
    if (mode === 'review') {
      return activeReviewQueue.slice(reviewIndex, reviewIndex + 60).map((i) => i.english);
    }
    if (mode === 'flashcards') {
      return activeDeck.slice(safeIdx, safeIdx + 60).map((i) => i.english);
    }
    return filteredItems.slice(0, 60).map((i) => i.english);
  }, [mode, activeReviewQueue, reviewIndex, activeDeck, safeIdx, filteredItems]);

  useTtsPrefetch(savedPrefetchTexts, savedPrefetchTexts.length > 0);

  const handleShuffle = () => {
    const ids = filteredItems.map((i) => i.id);
    for (let i = ids.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    setDeckOrder(ids);
    setCardIdx(0);
    setFlipped(false);
  };

  const handleStep = (delta: number) => {
    if (!activeDeck.length) return;
    stopSpeaking();
    setFlipped(false);
    setCardIdx((safeIdx + delta + activeDeck.length) % activeDeck.length);
  };

  const handleMarkMastered = () => {
    if (!currentCard) return;
    if (!masteredIds.includes(currentCard.id)) {
      setMasteredIds((prev) => [...prev, currentCard.id]);
      onAwardXp(5);
    }
    if (safeIdx < activeDeck.length - 1) {
      handleStep(1);
    } else {
      setFlipped(false);
    }
  };

  const counts = {
    all: items.length,
    due: dueItems.length,
    word: items.filter((i) => i.kind === 'word').length,
    sentence: items.filter((i) => i.kind === 'sentence').length,
    custom: items.filter((i) => i.isCustom).length,
  };

  // Preview next interval if the current review card is marked "known"
  const knownIntervalPreview = currentReviewItem
    ? formatIntervalDaysAr(
        computeNextReviewSchedule(currentReviewItem.srs, 'known').intervalDays
      )
    : '';

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200/80 pb-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">
            محفوظاتي — الكلمات والجمل
          </h1>
          <p className="text-sm text-slate-600 tabular-nums">
            {counts.all} عنصر محفوظ
            <span className="mx-2 text-slate-300">·</span>
            <span className={counts.due > 0 ? 'font-semibold text-teal-700' : ''}>
              {counts.due} مستحقة اليوم
            </span>
            <span className="mx-2 text-slate-300">·</span>
            {counts.word} كلمة
            <span className="mx-2 text-slate-300">·</span>
            {counts.sentence} جملة
            <span className="mx-2 text-slate-300">·</span>
            {counts.custom} من إضافاتك
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={startDailyReview}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                mode === 'review'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarClock className="w-4 h-4 text-teal-700" />
              <span>مراجعة اليوم ({counts.due})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                setMode('list');
              }}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'list'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-4 h-4" />
              <span>القائمة</span>
            </button>
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                setMode('flashcards');
                setCardIdx(0);
                setFlipped(false);
              }}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'flashcards'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>بطاقات الكل</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenAddModal}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة كلمة أو جملة</span>
          </button>
        </div>
      </div>

      {/* Today's Review (Spaced Repetition) Callout in List Mode */}
      {mode === 'list' && items.length > 0 && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-teal-700 tabular-nums">
              مراجعة اليوم
              <span className="mx-2 text-slate-300">·</span>
              {counts.due > 0 ? 'التكرار المتباعد الذكي' : 'أنجزت مراجعاتك لليوم'}
            </p>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 tabular-nums">
              {counts.due > 0
                ? `لديك ${formatDueCountAr(counts.due)} للمراجعة اليوم`
                : 'أحسنت! لا توجد عناصر مستحقة للمراجعة الآن'}
            </h2>
            <p className="text-sm text-slate-600 tabular-nums">
              {counts.due > 0
                ? `تظهر البطاقات حسب جدول المراجعة (بعد يوم، ثم 3 أيام، ثم 7 أيام) · +${REVIEW_XP_PER_ITEM} XP لكل عنصر + ${DAILY_REVIEW_BONUS_XP} XP مكافأة الإتمام.`
                : nextUpcomingLabel
                  ? `أقرب مراجعة قادمة: ${nextUpcomingLabel}. يمكنك الاستمرار بالمراجعة الحرة بالبطاقات في أي وقت.`
                  : 'يمكنك مراجعة جميع محفوظاتك عبر بطاقات الكل في أي وقت.'}
            </p>
          </div>

          {counts.due > 0 ? (
            <button
              type="button"
              onClick={startDailyReview}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
            >
              <CalendarClock className="w-4 h-4" />
              <span>ابدأ مراجعة اليوم ({counts.due})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMode('flashcards');
                setCardIdx(0);
                setFlipped(false);
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Layers className="w-4 h-4 text-teal-700" />
              <span>مراجعة حرة بالبطاقات</span>
            </button>
          )}
        </section>
      )}

      {/* MODE 1: Today's Spaced Repetition Review Session */}
      {mode === 'review' ? (
        items.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
              <Bookmark className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-900">لا توجد عناصر محفوظة للمراجعة بعد</h2>
              <p className="mx-auto max-w-md text-sm text-slate-600">
                احفظ الكلمات والجمل من الوحدات أو من رفع الصوت ويوتيوب، أو أضف عباراتك الخاصة لتدخل
                تلقائياً في جدول مراجعة اليوم.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAddModal}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>أضف أول كلمة أو جملة</span>
            </button>
          </div>
        ) : isReviewSessionFinished ? (
          /* Daily Review Session Complete Summary */
          <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-10 text-center space-y-6">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
              <Trophy className="w-7 h-7" />
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-teal-700">اكتملت جلسة التكرار المتباعد</p>
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">
                أحسنت! أنهيت مراجعة اليوم
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                تم تحديث مواعيد المراجعة التالية لجميع البطاقات تلقائياً بناءً على إجاباتك.
              </p>
            </div>

            <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-100 border-y border-slate-100 py-5">
              <div className="px-2 space-y-1">
                <p className="text-xs text-slate-500">تمت مراجعتها</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums">
                  {sessionStats.reviewed}
                </p>
                <p className="text-xs text-slate-500 tabular-nums">
                  أعرفها {sessionStats.known} · لسه {sessionStats.forgot}
                </p>
              </div>

              <div className="px-2 space-y-1">
                <p className="text-xs text-slate-500">نقاط الخبرة المكتسبة</p>
                <p className="text-2xl font-bold text-teal-700 tabular-nums">
                  +{sessionStats.xpEarned} XP
                </p>
                {sessionStats.bonusAwarded && (
                  <p className="text-xs text-teal-700 font-medium tabular-nums">
                    شاملة +{DAILY_REVIEW_BONUS_XP} XP مكافأة اليوم
                  </p>
                )}
              </div>

              <div className="px-2 space-y-1">
                <p className="text-xs text-slate-500">المراجعة القادمة</p>
                <p className="text-lg sm:text-xl font-bold text-slate-900 tabular-nums">
                  {dueItems.length > 0 ? 'اليوم' : nextUpcomingLabel ?? 'غداً'}
                </p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {dueItems.length > 0 ? `${dueItems.length} متبقية` : 'الكل محدّث'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              {dueItems.length > 0 && (
                <button
                  type="button"
                  onClick={startDailyReview}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <CalendarClock className="w-4 h-4" />
                  <span>مراجعة المتبقي ({dueItems.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setMode('list')}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <List className="w-4 h-4" />
                <span>العودة لقائمة محفوظاتي</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('flashcards');
                  setCardIdx(0);
                  setFlipped(false);
                }}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Layers className="w-4 h-4" />
                <span>مراجعة حرة بالبطاقات</span>
              </button>
            </div>
          </div>
        ) : !currentReviewItem ? (
          /* Caught Up State — 0 Due Items */
          <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center space-y-5">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
                أنت مواكب لجدولك! لا توجد مراجعات مستحقة اليوم
              </h2>
              <p className="mx-auto max-w-md text-sm text-slate-600 tabular-nums">
                {nextUpcomingLabel
                  ? `أقرب موعد لمراجعتك القادمة: ${nextUpcomingLabel}.`
                  : 'جميع عناصر محفوظاتك مجدولة للمراجعة في الأيام القادمة.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setMode('list')}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <List className="w-4 h-4" />
                <span>عرض جميع المحفوظات ({items.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('flashcards');
                  setCardIdx(0);
                  setFlipped(false);
                }}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Layers className="w-4 h-4" />
                <span>مراجعة حرة بالبطاقات</span>
              </button>
            </div>
          </div>
        ) : (
          /* Active Spaced Repetition Card */
          <div className="mx-auto max-w-2xl space-y-5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-slate-600 tabular-nums">
                مراجعة اليوم: البطاقة {reviewIndex + 1} من {activeReviewQueue.length}
                <span className="mx-2 text-slate-300">·</span>
                {getReviewStageLabelAr(currentReviewItem.srs)}
                <span className="mx-2 text-slate-300">·</span>
                <span className="text-teal-700 font-semibold">+{sessionStats.xpEarned} XP</span>
              </p>

              <p className="text-xs text-slate-500 tabular-nums">
                +{REVIEW_XP_PER_ITEM} XP لكل بطاقة · +{DAILY_REVIEW_BONUS_XP} XP عند الإتمام
              </p>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
              <div
                className="h-full rounded-full bg-teal-600 transition-all duration-200"
                style={{
                  width: `${Math.max(8, Math.round((reviewIndex / activeReviewQueue.length) * 100))}%`,
                }}
              />
            </div>

            {lastRatedNote && (
              <p className="text-xs text-slate-500 text-center">{lastRatedNote}</p>
            )}

            <div className="card-perspective">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setReviewFlipped((prev) => !prev)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setReviewFlipped((prev) => !prev);
                  }
                }}
                aria-label="اقلب بطاقة المراجعة"
                className={`card-inner min-h-[300px] sm:min-h-[320px] cursor-pointer select-none rounded-2xl focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-4 ${
                  reviewFlipped ? 'is-flipped' : ''
                }`}
              >
                {/* Front: English */}
                <div className="card-face flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-8 max-h-[75dvh] overflow-y-auto">
                  <div className="flex items-start justify-between gap-2 text-xs text-slate-500 min-w-0">
                    <span className="min-w-0 break-safe">
                      {currentReviewItem.kind === 'word' ? 'كلمة' : 'جملة'}
                      <span className="mx-1.5 text-slate-300">·</span>
                      {currentReviewItem.sourceLabelAr}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveWithCleanup(currentReviewItem.id);
                      }}
                      aria-label="حذف من المحفوظات"
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>حذف</span>
                    </button>
                  </div>

                  <div className="my-auto py-3 sm:py-5 text-center space-y-4 min-w-0">
                    <p
                      className={`font-en font-bold tracking-tight text-slate-900 break-safe ${
                        currentReviewItem.english.length > 100
                          ? 'text-base sm:text-xl leading-relaxed'
                          : currentReviewItem.english.length > 48
                            ? 'text-lg sm:text-2xl leading-relaxed'
                            : currentReviewItem.kind === 'word'
                              ? 'text-2xl sm:text-4xl leading-snug'
                              : 'text-xl sm:text-2xl leading-relaxed'
                      }`}
                    >
                      {currentReviewItem.english}
                    </p>
                    <div className="flex flex-wrap justify-center">
                      <SpeakButton text={currentReviewItem.english} showSlow />
                    </div>
                  </div>

                  <p className="border-t border-slate-100 pt-3 text-center text-xs text-slate-500">
                    اختبر نفسك أولاً ثم اضغط على البطاقة لإظهار الترجمة العربية
                  </p>
                </div>

                {/* Back: Arabic Translation */}
                <div className="card-face card-face-back flex flex-col justify-between gap-4 rounded-2xl border border-teal-200 bg-white p-4 sm:p-8 max-h-[75dvh] overflow-y-auto">
                  <div className="flex items-start justify-between gap-2 text-xs text-teal-700 min-w-0">
                    <span className="shrink-0 font-semibold">الترجمة والمعنى</span>
                    <span className="text-slate-500 text-left break-safe min-w-0">
                      {currentReviewItem.sourceLabelAr}
                    </span>
                  </div>

                  <div className="my-auto py-2 space-y-3.5 text-center min-w-0">
                    <p
                      className={`font-bold text-slate-900 break-safe leading-relaxed ${
                        currentReviewItem.arabic.length > 100
                          ? 'text-base sm:text-xl'
                          : currentReviewItem.arabic.length > 45
                            ? 'text-lg sm:text-2xl'
                            : 'text-xl sm:text-3xl'
                      }`}
                    >
                      {currentReviewItem.arabic}
                    </p>
                    <p
                      className={`font-en font-medium text-slate-500 break-safe leading-relaxed ${
                        currentReviewItem.english.length > 80 ? 'text-xs sm:text-sm' : 'text-sm'
                      }`}
                    >
                      {currentReviewItem.english}
                    </p>
                    <div className="flex flex-wrap justify-center">
                      <SpeakButton text={currentReviewItem.english} size="sm" showSlow />
                    </div>

                    {currentReviewItem.exampleEn && (
                      <div className="rounded-xl bg-slate-50 p-3 sm:p-3.5 text-right space-y-1.5 min-w-0">
                        <p className="font-en text-xs sm:text-sm font-medium text-slate-800 text-left leading-relaxed break-safe">
                          {currentReviewItem.exampleEn}
                        </p>
                        {currentReviewItem.exampleAr && (
                          <p className="text-xs text-slate-600 leading-relaxed break-safe">
                            {currentReviewItem.exampleAr}
                          </p>
                        )}
                      </div>
                    )}

                    {currentReviewItem.noteAr && (
                      <p className="text-xs text-slate-600 leading-relaxed break-safe">
                        ملاحظة: {currentReviewItem.noteAr}
                      </p>
                    )}
                  </div>

                  <p className="border-t border-slate-100 pt-3 text-center text-xs text-slate-500">
                    قيّم تذكّرك أدناه لتحديث موعد المراجعة القادمة
                  </p>
                </div>
              </div>
            </div>

            {/* Flip + SM-2-lite Rating Controls */}
            <div className="space-y-3">
              {!reviewFlipped && (
                <button
                  type="button"
                  onClick={() => setReviewFlipped(true)}
                  className="flex w-full min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:border-teal-400 hover:text-teal-800 transition-colors cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  <span>إظهار الترجمة العربية</span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleRateReviewCard('forgot')}
                  className="flex flex-col items-center justify-center gap-0.5 min-h-16 rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-3 text-amber-950 hover:bg-amber-100/80 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold">
                    <RotateCcw className="w-4 h-4 text-amber-700" />
                    <span>لسه</span>
                  </span>
                  <span className="text-xs text-amber-800">المراجعة التالية: غداً</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRateReviewCard('known')}
                  className="flex flex-col items-center justify-center gap-0.5 min-h-16 rounded-xl bg-teal-600 px-4 py-3 text-white hover:bg-teal-700 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>أعرفها</span>
                  </span>
                  <span className="text-xs text-teal-100 tabular-nums">
                    المراجعة التالية: {knownIntervalPreview}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )
      ) : (
        <>
          {/* Filter & Search Bar (for List and Free Flashcards modes) */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 overflow-x-auto max-w-full">
              {(
                [
                  { key: 'all', label: `الكل (${counts.all})` },
                  { key: 'due', label: `مستحقة اليوم (${counts.due})` },
                  { key: 'word', label: `كلمات (${counts.word})` },
                  { key: 'sentence', label: `جمل (${counts.sentence})` },
                  { key: 'custom', label: `إضافاتي (${counts.custom})` },
                ] as { key: SavedFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setFilter(tab.key);
                    setCardIdx(0);
                    setFlipped(false);
                  }}
                  className={`min-h-9 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    filter === tab.key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[220px] min-w-0 max-w-sm">
              <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCardIdx(0);
                }}
                placeholder="ابحث بالإنجليزية أو العربية..."
                className="w-full min-h-11 rounded-xl border border-slate-200 bg-white pr-10 pl-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>
          </div>

          {/* Empty State */}
          {filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <Bookmark className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-slate-900">
                  {items.length === 0
                    ? 'قائمة محفوظاتك فارغة حالياً'
                    : filter === 'due'
                      ? 'لا توجد عناصر مستحقة للمراجعة اليوم'
                      : 'لا توجد نتائج مطابقة للبحث أو الفلتر'}
                </h2>
                <p className="mx-auto max-w-md text-sm text-slate-600">
                  {items.length === 0
                    ? 'اضغط على زر «حفظ» بجانب أي كلمة أو جملة داخل الدروس، أو أضف كلماتك وجملك الخاصة لتراجعها هنا بالصوت والبطاقات.'
                    : filter === 'due'
                      ? nextUpcomingLabel
                        ? `أنهيت جميع مراجعاتك المستحقة! أقرب مراجعة قادمة: ${nextUpcomingLabel}.`
                        : 'جميع محفوظاتك مجدولة للأيام القادمة.'
                      : 'جرّب تغيير الفلتر إلى «الكل» أو مسح عبارة البحث، أو أضف كلمة جديدة الآن.'}
                </p>
              </div>
              {filter === 'due' && items.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <span>عرض جميع المحفوظات ({items.length})</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAddModal}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>أضف أول كلمة أو جملة</span>
                </button>
              )}
            </div>
          ) : mode === 'flashcards' && currentCard ? (
            /* Free Flashcard Review Deck */
            <div className="mx-auto max-w-2xl space-y-5 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-medium text-slate-600 tabular-nums">
                  البطاقة {safeIdx + 1} من {activeDeck.length}
                  <span className="mx-2 text-slate-300">·</span>
                  تمت مراجعة {masteredIds.length} في هذه الجلسة
                </p>
                <button
                  type="button"
                  onClick={handleShuffle}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-teal-300 hover:text-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  <span>ترتيب عشوائي</span>
                </button>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                <div
                  className="h-full rounded-full bg-teal-600 transition-all duration-200"
                  style={{ width: `${((safeIdx + 1) / activeDeck.length) * 100}%` }}
                />
              </div>

              <div className="card-perspective">
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setFlipped((prev) => !prev)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setFlipped((prev) => !prev);
                    }
                  }}
                  aria-label="اقلب البطاقة المحفوظة"
                  className={`card-inner min-h-[300px] sm:min-h-[320px] cursor-pointer select-none rounded-2xl focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-4 ${
                    flipped ? 'is-flipped' : ''
                  }`}
                >
                  {/* Front */}
                  <div className="card-face flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-8 max-h-[75dvh] overflow-y-auto">
                    <div className="flex items-start justify-between gap-2 text-xs text-slate-500 min-w-0">
                      <span className="min-w-0 break-safe">
                        {currentCard.kind === 'word' ? 'كلمة' : 'جملة'}
                        <span className="mx-1.5 text-slate-300">·</span>
                        {currentCard.sourceLabelAr}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveWithCleanup(currentCard.id);
                        }}
                        aria-label="حذف من المحفوظات"
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>حذف</span>
                      </button>
                    </div>

                    <div className="my-auto py-3 sm:py-5 text-center space-y-4 min-w-0">
                      <p
                        className={`font-en font-bold tracking-tight text-slate-900 break-safe ${
                          currentCard.english.length > 100
                            ? 'text-base sm:text-xl leading-relaxed'
                            : currentCard.english.length > 48
                              ? 'text-lg sm:text-2xl leading-relaxed'
                              : currentCard.kind === 'word'
                                ? 'text-2xl sm:text-4xl leading-snug'
                                : 'text-xl sm:text-2xl leading-relaxed'
                        }`}
                      >
                        {currentCard.english}
                      </p>
                      <div className="flex flex-wrap justify-center">
                        <SpeakButton text={currentCard.english} showSlow />
                      </div>
                    </div>

                    <p className="border-t border-slate-100 pt-3 text-center text-xs text-slate-500">
                      اضغط على البطاقة لإظهار الترجمة العربية
                    </p>
                  </div>

                  {/* Back */}
                  <div className="card-face card-face-back flex flex-col justify-between gap-4 rounded-2xl border border-teal-200 bg-white p-4 sm:p-8 max-h-[75dvh] overflow-y-auto">
                    <div className="flex items-start justify-between gap-2 text-xs text-teal-700 min-w-0">
                      <span className="shrink-0 font-semibold">الترجمة والمعنى</span>
                      <span className="text-slate-500 text-left break-safe min-w-0">
                        {currentCard.sourceLabelAr}
                      </span>
                    </div>

                    <div className="my-auto py-2 space-y-3.5 text-center min-w-0">
                      <p
                        className={`font-bold text-slate-900 break-safe leading-relaxed ${
                          currentCard.arabic.length > 100
                            ? 'text-base sm:text-xl'
                            : currentCard.arabic.length > 45
                              ? 'text-lg sm:text-2xl'
                              : 'text-xl sm:text-3xl'
                        }`}
                      >
                        {currentCard.arabic}
                      </p>
                      <p
                        className={`font-en font-medium text-slate-500 break-safe leading-relaxed ${
                          currentCard.english.length > 80 ? 'text-xs sm:text-sm' : 'text-sm'
                        }`}
                      >
                        {currentCard.english}
                      </p>
                      <div className="flex flex-wrap justify-center">
                        <SpeakButton text={currentCard.english} size="sm" showSlow />
                      </div>

                      {currentCard.exampleEn && (
                        <div className="rounded-xl bg-slate-50 p-3 sm:p-3.5 text-right space-y-1.5 min-w-0">
                          <p className="font-en text-xs sm:text-sm font-medium text-slate-800 text-left leading-relaxed break-safe">
                            {currentCard.exampleEn}
                          </p>
                          {currentCard.exampleAr && (
                            <p className="text-xs text-slate-600 leading-relaxed break-safe">
                              {currentCard.exampleAr}
                            </p>
                          )}
                          <div className="pt-1 flex flex-wrap justify-start">
                            <SpeakButton
                              text={currentCard.exampleEn}
                              size="sm"
                              labelAr="استمع للمثال"
                            />
                          </div>
                        </div>
                      )}

                      {currentCard.noteAr && (
                        <p className="text-xs text-slate-600 leading-relaxed break-safe">
                          ملاحظة: {currentCard.noteAr}
                        </p>
                      )}
                    </div>

                    <p className="border-t border-slate-100 pt-3 text-center text-xs text-slate-500">
                      اضغط للعودة إلى النص الإنجليزي
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStep(-1)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-slate-300 cursor-pointer whitespace-nowrap"
                  >
                    <ChevronRight className="w-4 h-4" />
                    <span>السابق</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStep(1)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-slate-300 cursor-pointer whitespace-nowrap"
                  >
                    <span>التالي</span>
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStep(1)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-amber-300 hover:text-amber-800 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>راجع لاحقاً</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMarkMastered}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>أتقنتها (+5 XP)</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Collection List Mode with Next Review Schedule */
            <div className="divide-y divide-slate-200/80 rounded-2xl border border-slate-200 bg-white">
              {filteredItems.map((item) => {
                const reviewMeta = formatNextReviewLabelAr(item.srs);
                const stageLabel = getReviewStageLabelAr(item.srs);

                return (
                  <div key={item.id} className="p-5 sm:p-6 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-4 min-w-0">
                      <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[220px] min-w-0 space-y-1.5">
                        <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                          <span>{item.kind === 'word' ? 'كلمة' : 'جملة'}</span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className={item.isCustom ? 'font-medium text-teal-700' : ''}>
                            {item.sourceLabelAr}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className={
                              reviewMeta.isDue
                                ? 'font-semibold text-amber-700'
                                : 'font-medium text-slate-600'
                            }
                          >
                            المراجعة التالية: {reviewMeta.label}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span>{stageLabel}</span>
                        </p>
                        <p className="font-en break-safe text-lg sm:text-xl font-bold text-slate-900 text-left">
                          {item.english}
                        </p>
                        <p className="text-base font-medium text-slate-700">{item.arabic}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <SpeakButton text={item.english} showSlow size="sm" />
                        <button
                          type="button"
                          onClick={() => handleRemoveWithCleanup(item.id)}
                          aria-label={`إزالة ${item.english} من المحفوظات`}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>إزالة</span>
                        </button>
                      </div>
                    </div>

                    {(item.exampleEn || item.noteAr) && (
                      <div className="rounded-xl bg-slate-50 px-4 py-3 space-y-1">
                        {item.exampleEn && (
                          <p className="font-en text-sm text-slate-800 text-left">
                            {item.exampleEn}
                          </p>
                        )}
                        {item.exampleAr && (
                          <p className="text-xs text-slate-600">{item.exampleAr}</p>
                        )}
                        {item.noteAr && (
                          <p className="text-xs text-slate-600">ملاحظة: {item.noteAr}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}

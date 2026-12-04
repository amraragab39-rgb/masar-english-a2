import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Flame,
  Layers,
  RotateCcw,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react';
import { LEARNING_UNITS, SKILL_META } from '../data/curriculum';
import { ProgressState, SavedItem, SkillKey } from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import { SaveToggleButton, SpeakButton } from './ActionButtons';
import { getLocalDateKey } from '../utils/srs';
import { CEFR_LEVEL_META, getUnitCefrLevel } from '../utils/levelSettings';

interface QuickPracticeViewProps {
  savedItems: SavedItem[];
  dueCount: number;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onOpenSavedFlashcards: () => void;
  onOpenTodaysReview: () => void;
}

export function QuickPracticeView({
  savedItems,
  dueCount,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onOpenSavedFlashcards,
  onOpenTodaysReview,
}: QuickPracticeViewProps) {
  const allVocab = useMemo(
    () =>
      LEARNING_UNITS.flatMap((u) =>
        u.vocabulary.map((v) => ({
          ...v,
          unitId: u.id,
          sourceLabelAr: `الوحدة ${u.number}: ${u.titleAr}`,
        }))
      ),
    []
  );

  const [seed, setSeed] = useState(0);
  const [qIndex, setQIndex] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);

  const questions = useMemo(() => {
    const hashId = (id: string) => {
      let h = seed * 31 + 7;
      for (let idx = 0; idx < id.length; idx++) {
        h = (h * 33 + id.charCodeAt(idx)) % 997;
      }
      return h;
    };

    const shuffled = [...allVocab].sort((a, b) => hashId(a.id) - hashId(b.id));

    return shuffled.slice(0, 5).map((item, i) => {
      const pool = allVocab.filter((v) => v.id !== item.id && v.arabic !== item.arabic);
      const start = pool.length > 3 ? (i * 7 + seed * 5) % (pool.length - 3) : 0;
      const distractors = pool.slice(start, start + 3).map((v) => v.arabic);

      const options = [item.arabic, ...distractors.slice(0, 3)];
      // Deterministic shuffle per question
      const rotated = options.map((_, idx) => options[(idx + i + seed) % options.length]);
      const correctIndex = rotated.indexOf(item.arabic);

      return { item, options: rotated, correctIndex };
    });
  }, [allVocab, seed]);

  const currentQ = questions[qIndex];

  const handleChoose = (optIdx: number) => {
    if (selectedIdx !== null) return;
    setSelectedIdx(optIdx);
    if (optIdx === currentQ.correctIndex) {
      setScore((prev) => prev + 1);
      onAwardXp(10);
    }
  };

  const handleNext = () => {
    if (qIndex < questions.length - 1) {
      setQIndex((prev) => prev + 1);
      setSelectedIdx(null);
    } else {
      setFinished(true);
    }
  };

  const handleRestart = () => {
    setSeed((prev) => prev + 1);
    setQIndex(0);
    setSelectedIdx(null);
    setScore(0);
    setFinished(false);
  };

  return (
    <div className="space-y-8">
      <div className="space-y-1.5 border-b border-slate-200/80 pb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">التدريب السريع</h1>
        <p className="text-sm text-slate-600">
          جلسة مراجعة مركّزة خلال 3 دقائق لتنشيط مفرداتك وكسب نقاط خبرة يومية.
        </p>
      </div>

      {/* Shortcut to Today's Review & Saved Flashcards */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-teal-700">
            {dueCount > 0 ? 'مراجعة اليوم · التكرار المتباعد' : 'مراجعة مخصصة'}
          </p>
          <h2 className="text-lg font-bold text-slate-900">
            {dueCount > 0
              ? `لديك ${dueCount} عنصر مستحق للمراجعة اليوم`
              : 'مراجعة كلماتك وجملك المحفوظة بالبطاقات'}
          </h2>
          <p className="text-sm text-slate-600 tabular-nums">
            لديك حالياً {savedItems.length} عنصر محفوظ
            {dueCount > 0 ? ` · ${dueCount} منها مستحقة اليوم (+5 XP لكل عنصر).` : ' جاهز للمراجعة الحرة.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {dueCount > 0 && (
            <button
              type="button"
              onClick={onOpenTodaysReview}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap tabular-nums"
            >
              <CalendarClock className="w-4 h-4" />
              <span>ابدأ مراجعة اليوم ({dueCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSavedFlashcards}
            className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              dueCount > 0
                ? 'border border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-800'
                : 'bg-teal-600 text-white hover:bg-teal-700'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>بطاقات الكل</span>
          </button>
        </div>
      </div>

      {/* 5-Question Rapid Vocab Challenge */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold text-slate-900">اختبار المفردات السريع (5 أسئلة)</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              استمع للكلمة واختر معناها الصحيح
              {!finished && (
                <>
                  <span className="mx-2 text-slate-300">·</span>
                  سؤال {qIndex + 1} من {questions.length}
                </>
              )}
            </p>
          </div>
          {!finished && (
            <SaveToggleButton
              compact
              saved={isItemSaved(currentQ.item.english)}
              onToggle={() =>
                onToggleSave({
                  english: currentQ.item.english,
                  arabic: currentQ.item.arabic,
                  kind: 'word',
                  sourceLabelAr: currentQ.item.sourceLabelAr,
                  unitId: currentQ.item.unitId,
                  exampleEn: currentQ.item.exampleEn,
                  exampleAr: currentQ.item.exampleAr,
                })
              }
            />
          )}
        </div>

        {finished ? (
          <div className="py-6 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
              <Trophy className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <h3 className="text-2xl font-bold text-slate-900 tabular-nums">
                أحسنت! نتيجتك {score} من {questions.length}
              </h3>
              <p className="text-sm text-slate-600">
                كل جولة جديدة تعرض مجموعة مختلفة من مفردات مستوى A2 لتثبيت الحفظ.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>ابدأ جولة جديدة</span>
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="rounded-xl bg-slate-50 p-6 text-center space-y-3">
              <p className="text-xs text-slate-500">{currentQ.item.sourceLabelAr}</p>
              <p className="font-en text-3xl font-bold text-slate-900">{currentQ.item.english}</p>
              <div className="flex justify-center pt-1">
                <SpeakButton text={currentQ.item.english} showSlow />
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {currentQ.options.map((opt, idx) => {
                const isSelected = selectedIdx === idx;
                const isRight = idx === currentQ.correctIndex;
                let cls =
                  'border-slate-200 bg-white text-slate-800 hover:border-teal-300 hover:bg-slate-50';
                if (selectedIdx !== null && isRight) {
                  cls = 'border-teal-600 bg-teal-50 text-teal-950 font-semibold';
                } else if (isSelected && !isRight) {
                  cls = 'border-red-300 bg-red-50 text-red-900';
                }

                return (
                  <button
                    key={`${opt}-${idx}`}
                    type="button"
                    onClick={() => handleChoose(idx)}
                    className={`flex min-h-13 items-center justify-between gap-2 rounded-xl border px-4 py-3 text-right text-sm transition-colors cursor-pointer ${cls}`}
                  >
                    <span>{opt}</span>
                    {selectedIdx !== null && isRight && (
                      <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                    )}
                    {isSelected && !isRight && (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            {selectedIdx !== null && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <p className="font-en text-xs text-slate-600 text-left">
                  Example: <span className="font-medium text-slate-900">{currentQ.item.exampleEn}</span>
                </p>
                <button
                  type="button"
                  onClick={handleNext}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>{qIndex < questions.length - 1 ? 'السؤال التالي' : 'عرض النتيجة'}</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

interface ProgressViewProps {
  progress: ProgressState;
  savedCount: number;
  dueCount: number;
  onSetDailyGoal: (goal: number) => void;
  onOpenUnitSkill: (unitId: string, skill: SkillKey) => void;
  onOpenTodaysReview: () => void;
}

export function ProgressView({
  progress,
  savedCount,
  dueCount,
  onSetDailyGoal,
  onOpenUnitSkill,
  onOpenTodaysReview,
}: ProgressViewProps) {
  const todayKey = getLocalDateKey();
  const reviewedToday = progress.reviewHistory?.[todayKey] ?? 0;
  const totalReviews = progress.totalReviewsCompleted ?? 0;
  const dailyPct = Math.min(100, Math.round((progress.dailyXp / progress.dailyGoal) * 100));
  const totalPossibleSkills = LEARNING_UNITS.length * SKILL_META.length;
  const completedSkillsCount = LEARNING_UNITS.reduce(
    (sum, u) => sum + (progress.completedSkills[u.id]?.length ?? 0),
    0
  );

  // Build last 7 days bars
  const last7Days = useMemo(() => {
    const days: { key: string; label: string; xp: number }[] = [];
    const weekdayFmt = new Intl.DateTimeFormat('ar-EG', { weekday: 'short' });
    for (let offset = 6; offset >= 0; offset -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const key = `${y}-${m}-${day}`;
      days.push({
        key,
        label: offset === 0 ? 'اليوم' : weekdayFmt.format(d),
        xp: progress.dailyHistory[key] ?? 0,
      });
    }
    return days;
  }, [progress.dailyHistory]);

  const maxBarXp = Math.max(progress.dailyGoal, ...last7Days.map((d) => d.xp), 30);

  return (
    <div className="space-y-8">
      <div className="space-y-1.5 border-b border-slate-200/80 pb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">تقدمي وإنجازاتي</h1>
        <p className="text-sm text-slate-600">
          تُحفظ نقاطك وسلسلة التزامك اليومي تلقائياً في متصفحك.
        </p>
      </div>

      {/* 4 Key Metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">مجموع نقاط الخبرة</span>
            <Trophy className="w-4 h-4 text-teal-700" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">{progress.totalXp} XP</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">سلسلة الالتزام</span>
            <Flame className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">
            {progress.streak} <span className="text-sm font-medium text-slate-500">يوم</span>
          </p>
          <p className="text-xs text-slate-500 tabular-nums">
            أطول سلسلة: {progress.longestStreak} يوم
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">المهارات المكتملة</span>
            <Target className="w-4 h-4 text-teal-700" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">
            {completedSkillsCount}
            <span className="text-base font-medium text-slate-400"> / {totalPossibleSkills}</span>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-medium">مراجعات المحفوظات</span>
            <CalendarClock className="w-4 h-4 text-teal-700" />
          </div>
          <p className="text-3xl font-bold text-slate-900 tabular-nums">{totalReviews}</p>
          <p className="text-xs text-slate-500 tabular-nums">
            اليوم: {reviewedToday} · محفوظاتك: {savedCount}
          </p>
        </div>
      </div>

      {/* Spaced Repetition Daily Review Status Strip */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="space-y-1">
          <p className="text-xs font-medium text-teal-700 tabular-nums">
            التكرار المتباعد لمحفوظاتك
            <span className="mx-2 text-slate-300">·</span>
            راجعت اليوم {reviewedToday} عنصر
          </p>
          <h2 className="text-lg font-bold text-slate-900 tabular-nums">
            {dueCount > 0
              ? `يتبقى ${dueCount} عنصر في مراجعة اليوم`
              : 'أنهيت جميع مراجعات اليوم بنجاح'}
          </h2>
          <p className="text-xs text-slate-500">
            إتمام مراجعة اليوم يمنحك +5 XP لكل بطاقة ومكافأة +20 XP عند إنهاء جميع العناصر المستحقة.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenTodaysReview}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
            dueCount > 0
              ? 'bg-teal-600 text-white hover:bg-teal-700'
              : 'border border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-800'
          }`}
        >
          <CalendarClock className="w-4 h-4" />
          <span>{dueCount > 0 ? `ابدأ مراجعة اليوم (${dueCount})` : 'عرض جدول المراجعة'}</span>
        </button>
      </section>

      {/* Daily Goal Setting + Weekly Activity */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">الهدف اليومي</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                حققت اليوم {progress.dailyXp} من أصل {progress.dailyGoal} XP ({dailyPct}%)
              </p>
            </div>
            {dailyPct >= 100 && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
                <CheckCircle2 className="w-4 h-4" />
                اكتمل هدف اليوم
              </span>
            )}
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-teal-600 transition-all duration-300"
              style={{ width: `${dailyPct}%` }}
            />
          </div>

          <div className="space-y-2 pt-2">
            <p className="text-xs font-medium text-slate-600">اختر مستوى هدفك اليومي:</p>
            <div className="grid grid-cols-3 gap-2">
              {[
                { xp: 30, label: 'خفيف · 30 XP' },
                { xp: 50, label: 'متوازن · 50 XP' },
                { xp: 100, label: 'مكثف · 100 XP' },
              ].map((opt) => (
                <button
                  key={opt.xp}
                  type="button"
                  onClick={() => onSetDailyGoal(opt.xp)}
                  className={`min-h-11 rounded-xl border px-3 py-2 text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                    progress.dailyGoal === opt.xp
                      ? 'border-teal-600 bg-teal-50 text-teal-900 font-semibold'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">نشاط آخر 7 أيام</h2>
            <p className="text-xs text-slate-500 mt-0.5">نقاط الخبرة المكتسبة يومياً</p>
          </div>

          <div className="grid grid-cols-7 items-end gap-1 sm:gap-2 h-36 pt-4 w-full min-w-0">
            {last7Days.map((day) => {
              const heightPct = Math.max(8, Math.round((day.xp / maxBarXp) * 100));
              const metGoal = day.xp >= progress.dailyGoal;
              return (
                <div key={day.key} className="min-w-0 flex flex-col items-center gap-1.5 sm:gap-2 h-full justify-end">
                  <span className="text-[10px] sm:text-[11px] font-medium text-slate-500 tabular-nums">
                    {day.xp}
                  </span>
                  <div className="w-full max-w-[28px] sm:max-w-[34px] flex-1 flex items-end">
                    <div
                      className={`w-full rounded-t-md transition-all ${
                        metGoal
                          ? 'bg-teal-600'
                          : day.xp > 0
                            ? 'bg-teal-300'
                            : 'bg-slate-100'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="max-w-full truncate text-[10px] sm:text-[11px] text-slate-600">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Per-Unit Breakdown */}
      <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900">خريطة إتقان الوحدات</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            اضغط على أي مهارة للانتقال إليها مباشرة وإكمالها.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {LEARNING_UNITS.map((unit) => {
            const done = progress.completedSkills[unit.id] ?? [];
            const unitCefr = getUnitCefrLevel(unit);
            const cefrMeta = CEFR_LEVEL_META[unitCefr];
            return (
              <div
                key={unit.id}
                className="py-4 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${cefrMeta.badgeClass}`}
                    >
                      {unitCefr}
                    </span>
                    <p className="text-sm font-bold text-slate-900">
                      {unit.number}. {unit.titleAr}
                    </p>
                  </div>
                  <p className="font-en text-xs text-slate-500 text-left sm:text-right">
                    {unit.titleEn}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {SKILL_META.map((skill) => {
                    const isDone = done.includes(skill.key);
                    return (
                      <button
                        key={skill.key}
                        type="button"
                        onClick={() => onOpenUnitSkill(unit.id, skill.key)}
                        className={`inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          isDone
                            ? 'border-teal-200 bg-teal-50 text-teal-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:text-slate-900'
                        }`}
                      >
                        {isDone && <CheckCircle2 className="w-3.5 h-3.5 text-teal-700" />}
                        <span>{skill.labelAr}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

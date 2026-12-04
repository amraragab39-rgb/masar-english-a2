import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  ClipboardCheck,
  RotateCcw,
  X,
} from 'lucide-react';
import { CEFRLevel, PlacementTestResult } from '../types/learning';
import { PLACEMENT_QUESTIONS, scorePlacementTest } from '../data/placementTest';
import { CEFR_LEVELS, CEFR_LEVEL_META } from '../utils/levelSettings';

interface PlacementTestModalProps {
  isOpen: boolean;
  currentLevel: CEFRLevel;
  onClose: () => void;
  onSelectManualLevel: (level: CEFRLevel) => void;
  onCompletePlacement: (result: PlacementTestResult, appliedLevel: CEFRLevel) => void;
}

type ModalStage = 'intro' | 'quiz' | 'result' | 'manual';

export function PlacementTestModal({
  isOpen,
  currentLevel,
  onClose,
  onSelectManualLevel,
  onCompletePlacement,
}: PlacementTestModalProps) {
  const [stage, setStage] = useState<ModalStage>('intro');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [result, setResult] = useState<PlacementTestResult | null>(null);
  const [pickedOverride, setPickedOverride] = useState<CEFRLevel>(currentLevel);

  useEffect(() => {
    if (!isOpen) return;
    setStage('intro');
    setCurrentIndex(0);
    setAnswers({});
    setResult(null);
    setPickedOverride(currentLevel);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, currentLevel, onClose]);

  if (!isOpen) return null;

  const totalQuestions = PLACEMENT_QUESTIONS.length;
  const currentQuestion = PLACEMENT_QUESTIONS[currentIndex];
  const selectedOption = currentQuestion ? answers[currentQuestion.id] : undefined;
  const answeredCount = Object.keys(answers).length;
  const progressPct = Math.round(((currentIndex + 1) / totalQuestions) * 100);

  const handleStartQuiz = () => {
    setAnswers({});
    setCurrentIndex(0);
    setResult(null);
    setStage('quiz');
  };

  const handleSelectOption = (optionIndex: number) => {
    if (!currentQuestion) return;
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: optionIndex }));
  };

  const handleNext = () => {
    if (selectedOption === undefined) return;
    if (currentIndex < totalQuestions - 1) {
      setCurrentIndex((i) => i + 1);
    } else {
      const scored = scorePlacementTest(answers);
      setResult(scored);
      setPickedOverride(scored.suggestedLevel);
      setStage('result');
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex((i) => i - 1);
    }
  };

  const handleConfirmResult = (levelToApply: CEFRLevel) => {
    if (!result) return;
    onCompletePlacement(result, levelToApply);
    onClose();
  };

  const handleConfirmManual = (level: CEFRLevel) => {
    onSelectManualLevel(level);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="placement-modal-title"
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-xl space-y-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-medium text-teal-700">
              تحديد مستوى الإنجليزية (CEFR A1 – B2)
            </p>
            <h2 id="placement-modal-title" className="text-xl sm:text-2xl font-bold text-slate-900">
              {stage === 'intro' && 'اختبار تحديد المستوى السريع'}
              {stage === 'quiz' && `السؤال ${currentIndex + 1} من ${totalQuestions}`}
              {stage === 'result' && 'نتيجة اختبار تحديد المستوى'}
              {stage === 'manual' && 'اختر مستواك يدوياً'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* STAGE 1: INTRO */}
        {stage === 'intro' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div className="space-y-1.5 text-sm leading-relaxed text-slate-700">
                  <p className="font-bold text-slate-900">12 سؤالاً اختيارياً · بدون إنترنت أو ذكاء اصطناعي</p>
                  <p>
                    أسئلة سريعة في القواعد والمفردات تتدرج من A1 إلى B2 لتقترح عليك المستوى الأنسب
                    وتخصّص لك الوحدات الموصى بها، وصعوبة «مدرب المحادثة»، وأمثلة «الملء التلقائي».
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-500 pt-1 border-t border-slate-200/70">
                مستواك الحالي: <span className="font-bold text-slate-800">{currentLevel}</span> ({CEFR_LEVEL_META[currentLevel].labelAr}) — يمكنك تخطي الاختبار واختيار المستوى يدوياً في أي وقت.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleStartQuiz}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
              >
                <span>ابدأ الاختبار (12 سؤالاً)</span>
                <ArrowLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setStage('manual')}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer"
              >
                <span>تخطي واختيار المستوى يدوياً</span>
              </button>
            </div>
          </div>
        )}

        {/* STAGE 2: QUIZ */}
        {stage === 'quiz' && currentQuestion && (
          <div className="space-y-5">
            {/* Progress Bar */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                <span>
                  {currentQuestion.categoryAr}
                  <span className="mx-2 text-slate-300">·</span>
                  نطاق {currentQuestion.band}
                </span>
                <span>
                  {currentIndex + 1} / {totalQuestions} ({progressPct}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-teal-600 transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Question Card */}
            <div className="space-y-4">
              <p className="text-sm font-medium text-slate-600">{currentQuestion.promptAr}</p>
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 sm:p-5">
                <p
                  dir="ltr"
                  className="font-en text-left text-base sm:text-lg font-semibold leading-relaxed text-slate-900"
                >
                  {currentQuestion.questionEn}
                </p>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {currentQuestion.options.map((opt, idx) => {
                  const isSelected = selectedOption === idx;
                  const letter = String.fromCharCode(65 + idx);
                  return (
                    <button
                      key={`${currentQuestion.id}-${idx}`}
                      type="button"
                      dir="ltr"
                      onClick={() => handleSelectOption(idx)}
                      className={`min-h-12 flex items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm sm:text-base font-medium transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-teal-600 bg-teal-50 text-teal-950 font-semibold'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-teal-300 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-bold ${
                          isSelected
                            ? 'bg-teal-600 text-white'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {letter}
                      </span>
                      <span className="font-en break-safe">{opt}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quiz Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrev}
                  disabled={currentIndex === 0}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>السابق</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStage('manual')}
                  className="min-h-11 px-3 py-2 text-xs font-medium text-slate-500 hover:text-teal-700 transition-colors cursor-pointer"
                >
                  تخطي والاختيار يدوياً
                </button>
              </div>

              <button
                type="button"
                onClick={handleNext}
                disabled={selectedOption === undefined}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <span>
                  {currentIndex < totalQuestions - 1 ? 'التالي' : `عرض النتيجة (${answeredCount}/${totalQuestions})`}
                </span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STAGE 3: RESULT */}
        {stage === 'result' && result && (
          <div className="space-y-6">
            <div className="rounded-2xl border border-teal-200 bg-teal-50/60 p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-teal-800">المستوى المقترح لك</p>
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-3xl font-bold text-slate-900 tabular-nums">
                      {result.suggestedLevel}
                    </span>
                    <span className="text-base font-bold text-teal-900">
                      {CEFR_LEVEL_META[result.suggestedLevel].labelAr}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-teal-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-900 tabular-nums">
                  <Award className="w-5 h-5 text-teal-700 shrink-0" />
                  <span>
                    {result.score} / {result.total} إجابة صحيحة
                  </span>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-slate-700">
                {CEFR_LEVEL_META[result.suggestedLevel].recommendationNoteAr}
              </p>

              {/* Band breakdown */}
              <div className="grid grid-cols-4 gap-2 pt-2 border-t border-teal-200/70">
                {CEFR_LEVELS.map((band) => {
                  const bandStat = result.bandScores[band];
                  return (
                    <div
                      key={band}
                      className="rounded-lg bg-white/90 border border-slate-200/80 px-2.5 py-2 text-center"
                    >
                      <p className="text-xs font-bold text-slate-800">{band}</p>
                      <p className="text-xs text-slate-600 tabular-nums mt-0.5">
                        {bandStat.correct}/{bandStat.total}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Optional manual override right on result screen */}
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-600">
                يمكنك اعتماد المستوى المقترح أو تعديله يدوياً قبل الحفظ:
              </p>
              <div className="grid grid-cols-4 gap-2">
                {CEFR_LEVELS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setPickedOverride(lvl)}
                    className={`min-h-11 rounded-xl border px-3 py-2 text-sm font-bold transition-colors cursor-pointer ${
                      pickedOverride === lvl
                        ? 'border-teal-600 bg-teal-600 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleStartQuiz}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-teal-300 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>إعادة الاختبار</span>
              </button>

              <button
                type="button"
                onClick={() => handleConfirmResult(pickedOverride)}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  اعتماد المستوى {pickedOverride} ({CEFR_LEVEL_META[pickedOverride].labelAr})
                </span>
              </button>
            </div>
          </div>
        )}

        {/* STAGE 4: MANUAL LEVEL PICKER */}
        {stage === 'manual' && (
          <div className="space-y-5">
            <p className="text-sm text-slate-600">
              اختر مستواك الحالي مباشرة. يمكنك تعديله أو إجراء اختبار تحديد المستوى لاحقاً في أي وقت من «الإعدادات».
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              {CEFR_LEVELS.map((lvl) => {
                const meta = CEFR_LEVEL_META[lvl];
                const isSelected = pickedOverride === lvl;
                return (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setPickedOverride(lvl)}
                    className={`rounded-xl border p-4 text-right transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'border-teal-600 bg-teal-50/70'
                        : 'border-slate-200 bg-white hover:border-teal-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-bold text-slate-900">
                        {lvl} — {meta.labelAr}
                      </span>
                      {isSelected && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600">{meta.shortDescAr}</p>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleStartQuiz}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-teal-300 transition-colors cursor-pointer"
              >
                <ClipboardCheck className="w-4 h-4 text-teal-700" />
                <span>أو خُض اختبار تحديد المستوى</span>
              </button>

              <button
                type="button"
                onClick={() => handleConfirmManual(pickedOverride)}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>حفظ المستوى {pickedOverride}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

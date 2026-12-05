import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { CEFRLevel, DailyStudyMinutes, PlacementTestResult, StudyGoal } from '../types/learning';
import {
  CEFR_LEVELS,
  CEFR_LEVEL_META,
  DAILY_MINUTES_OPTIONS,
  STUDY_GOALS,
  STUDY_GOAL_META,
} from '../utils/levelSettings';

interface OnboardingModalProps {
  isOpen: boolean;
  currentLevel: CEFRLevel;
  currentStudyGoal: StudyGoal;
  currentDailyMinutes: DailyStudyMinutes;
  placementResult: PlacementTestResult | null;
  userApiKey: string | null;
  onOpenPlacementTest: () => void;
  onSaveUserApiKey: (rawKey: string) => void;
  onFinish: (result: {
    level: CEFRLevel;
    studyGoal: StudyGoal;
    dailyMinutes: DailyStudyMinutes;
  }) => void;
}

type OnboardingStep = 1 | 2 | 3 | 4;

export function OnboardingModal({
  isOpen,
  currentLevel,
  currentStudyGoal,
  currentDailyMinutes,
  placementResult,
  userApiKey,
  onOpenPlacementTest,
  onSaveUserApiKey,
  onFinish,
}: OnboardingModalProps) {
  const [step, setStep] = useState<OnboardingStep>(1);
  const [selectedLevel, setSelectedLevel] = useState<CEFRLevel>(currentLevel);
  const [selectedGoal, setSelectedGoal] = useState<StudyGoal>(currentStudyGoal);
  const [selectedMinutes, setSelectedMinutes] = useState<DailyStudyMinutes>(currentDailyMinutes);
  const [draftKey, setDraftKey] = useState<string>(userApiKey ?? '');
  const [showKey, setShowKey] = useState(false);

  // Sync detected level automatically when the learner finishes the 12-question placement test from Step 2
  useEffect(() => {
    setSelectedLevel(currentLevel);
  }, [currentLevel]);

  useEffect(() => {
    if (userApiKey) {
      setDraftKey(userApiKey);
    }
  }, [userApiKey]);

  if (!isOpen) return null;

  const finishWithCurrentChoices = (opts?: { saveKeyIfPresent?: boolean; overrideLevel?: CEFRLevel }) => {
    if (opts?.saveKeyIfPresent && draftKey.trim()) {
      onSaveUserApiKey(draftKey.trim());
    }
    onFinish({
      level: opts?.overrideLevel ?? selectedLevel,
      studyGoal: selectedGoal,
      dailyMinutes: selectedMinutes,
    });
  };

  const handleSkipAll = () => {
    finishWithCurrentChoices({ saveKeyIfPresent: false });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Top Progress Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-white font-bold text-sm">
              م
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-teal-700 tabular-nums">
                الخطوة {step} من 4
              </p>
              <div className="mt-1 flex items-center gap-1.5" aria-hidden="true">
                {([1, 2, 3, 4] as OnboardingStep[]).map((num) => (
                  <span
                    key={num}
                    className={`h-1.5 rounded-full transition-all ${
                      num === step
                        ? 'w-7 bg-teal-600'
                        : num < step
                          ? 'w-4 bg-teal-300'
                          : 'w-4 bg-slate-200'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSkipAll}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <span>تخطي الكل</span>
            <X className="w-4 h-4 shrink-0" />
          </button>
        </div>

        {/* Step Content */}
        <div className="p-5 sm:p-7 space-y-6">
          {step === 1 && (
            <div className="space-y-6 text-center py-2">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-teal-50 border border-teal-100 text-teal-700">
                <Sparkles className="w-8 h-8" />
              </div>

              <div className="space-y-2.5">
                <h1
                  id="onboarding-title"
                  className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900"
                >
                  أهلاً بك في مسار
                </h1>
                <p className="mx-auto max-w-md text-sm sm:text-base text-slate-600 leading-relaxed">
                  مسار يرافقك يومياً لتطوير إنجليزيتك بالاستماع والمحادثة والقصص والمراجعة الذكية
                  حسب مستواك ووقتك.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="min-h-12 inline-flex items-center justify-center gap-2 rounded-xl bg-teal-600 px-6 py-3 text-sm sm:text-base font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
                >
                  <span>ابدأ الإعداد السريع</span>
                  <ArrowLeft className="w-4 h-4 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={handleSkipAll}
                  className="min-h-12 inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  تخطي والبدء مباشرة
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700">
                  <GraduationCap className="w-4 h-4 shrink-0" />
                  <span>تحديد المستوى</span>
                </div>
                <h2 id="onboarding-title" className="text-xl sm:text-2xl font-bold text-slate-900">
                  ما مستواك الحالي في الإنجليزية؟
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  يمكنك إجراء اختبار سريع من 12 سؤالاً لتحديد مستواك بدقة، أو اختيار مستواك يدوياً
                  أدناه.
                </p>
              </div>

              {/* Placement Test CTA */}
              <div className="rounded-xl border border-teal-200/80 bg-teal-50/50 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-900">
                    اختبار تحديد المستوى السريع (12 سؤالاً)
                  </p>
                  <p className="text-xs text-slate-600">
                    {placementResult
                      ? `نتيجتك: ${placementResult.suggestedLevel} (${placementResult.score} من ${placementResult.total})`
                      : 'يستغرق أقل من دقيقتين ويضبط الدروس والقصص لمستواك.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenPlacementTest}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer shrink-0"
                >
                  <ClipboardCheck className="w-4 h-4 shrink-0" />
                  <span>{placementResult ? 'إعادة الاختبار' : 'ابدأ الاختبار'}</span>
                </button>
              </div>

              {/* Manual CEFR Level Picker */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-500">أو اختر مستواك يدوياً:</p>
                <div className="grid grid-cols-2 gap-2.5">
                  {CEFR_LEVELS.map((lvl) => {
                    const meta = CEFR_LEVEL_META[lvl];
                    const active = selectedLevel === lvl;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setSelectedLevel(lvl)}
                        className={`text-right rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1 ${
                          active
                            ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600/20'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-en text-sm font-bold text-slate-900">{lvl}</span>
                          {active && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />}
                        </div>
                        <p className="text-xs font-semibold text-slate-800">{meta.labelAr}</p>
                        <p className="text-[11px] text-slate-500 leading-snug line-clamp-2">
                          {meta.shortDescAr}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4 shrink-0" />
                  <span>السابق</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedLevel('A2');
                      setStep(3);
                    }}
                    className="min-h-10 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    تخطي كـ A2
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
                  >
                    <span>التالي</span>
                    <ArrowLeft className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700">
                  <Target className="w-4 h-4 shrink-0" />
                  <span>خطتك اليومية</span>
                </div>
                <h2 id="onboarding-title" className="text-xl sm:text-2xl font-bold text-slate-900">
                  ما هدفك وكم دقيقة تناسبك يومياً؟
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  نرتّب لك «خطتي اليوم» والوحدات المقترحة وفق اختيارك، ويمكنك تعديلها في أي وقت من
                  الإعدادات.
                </p>
              </div>

              {/* Goal Picker */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-600">هدفك الأساسي:</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {STUDY_GOALS.map((goal) => {
                    const meta = STUDY_GOAL_META[goal];
                    const active = selectedGoal === goal;
                    return (
                      <button
                        key={goal}
                        type="button"
                        onClick={() => setSelectedGoal(goal)}
                        className={`text-right rounded-xl border p-3.5 transition-colors cursor-pointer space-y-1 ${
                          active
                            ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600/20'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900">{meta.labelAr}</span>
                          {active && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />}
                        </div>
                        <p className="text-xs text-slate-500 leading-snug">{meta.shortDescAr}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Daily Minutes Picker */}
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span>الوقت اليومي المتاح:</span>
                </p>
                <div className="grid grid-cols-3 gap-2.5">
                  {DAILY_MINUTES_OPTIONS.map((mins) => {
                    const active = selectedMinutes === mins;
                    const subtitleAr =
                      mins === 15 ? 'سريع وخفيف' : mins === 30 ? 'متوازن ومثالي' : 'تقدّم مكثّف';
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setSelectedMinutes(mins)}
                        className={`rounded-xl border p-3 text-center transition-colors cursor-pointer space-y-0.5 ${
                          active
                            ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600/20'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <p className="text-sm sm:text-base font-bold text-slate-900 tabular-nums">
                          {mins} دقيقة
                        </p>
                        <p className="text-[11px] text-slate-500">{subtitleAr}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4 shrink-0" />
                  <span>السابق</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="min-h-10 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    تخطي
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-teal-600 px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
                  >
                    <span>التالي</span>
                    <ArrowLeft className="w-4 h-4 shrink-0" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700">
                  <KeyRound className="w-4 h-4 shrink-0" />
                  <span>مفتاح الذكاء الاصطناعي المجاني (اختياري الآن)</span>
                </div>
                <h2 id="onboarding-title" className="text-xl sm:text-2xl font-bold text-slate-900">
                  فعّل مميزات الذكاء الاصطناعي بمفتاحك المجاني
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  تعمل مميزات الذكاء الاصطناعي (مدرب المحادثة، قصة اليوم، تفريغ الصوت ويوتيوب،
                  الترجمة، وصوت Gemini) بمفتاحك المجاني الخاص فقط — ويمكنك إضافته الآن أو لاحقاً من
                  الإعدادات.
                </p>
              </div>

              {/* Same 3-step guide as GeminiKeyPromptModal */}
              <div className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4 space-y-2.5">
                <p className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>خطوات الحصول على مفتاح مجاني في دقيقة واحدة:</span>
                </p>
                <ol className="space-y-1.5 text-xs sm:text-sm text-slate-700 leading-relaxed list-decimal pr-5">
                  <li>
                    افتح{' '}
                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline underline-offset-4"
                    >
                      <span>Google AI Studio</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>{' '}
                    وسجّل الدخول بحساب Google.
                  </li>
                  <li>
                    اضغط على{' '}
                    <span dir="ltr" className="font-semibold text-slate-900">
                      Get API key
                    </span>{' '}
                    ثم{' '}
                    <span dir="ltr" className="font-semibold text-slate-900">
                      Create API key
                    </span>{' '}
                    وانسخ المفتاح.
                  </li>
                  <li>الصق المفتاح أدناه واضغط «إنهاء والبدء» (أو تخطّ الآن).</li>
                </ol>
              </div>

              {/* Optional inline paste field */}
              <div className="space-y-1.5">
                <label
                  htmlFor="onboarding-gemini-key"
                  className="block text-xs sm:text-sm font-bold text-slate-900"
                >
                  مفتاح Gemini API (اختياري)
                </label>
                <div className="relative">
                  <input
                    id="onboarding-gemini-key"
                    type={showKey ? 'text' : 'password'}
                    dir="ltr"
                    value={draftKey}
                    onChange={(e) => setDraftKey(e.target.value)}
                    placeholder="AIzaSy..."
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full min-h-11 rounded-xl border border-slate-200 bg-slate-50/50 pl-12 pr-4 py-2 text-left text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    aria-label={showKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                    className="absolute inset-y-0 left-1.5 my-auto flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer"
                  >
                    {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-teal-200/70 bg-teal-50/50 p-3 text-xs leading-relaxed text-teal-950">
                <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                <p>
                  <strong>خصوصيتك محفوظة:</strong> يبقى مفتاحك على جهازك فقط (داخل المتصفح) ويُرسل
                  مباشرة إلى خوادم <span dir="ltr" className="font-semibold">Google</span> فقط عند
                  استخدام مميزات الذكاء الاصطناعي.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4 shrink-0" />
                  <span>السابق</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => finishWithCurrentChoices({ saveKeyIfPresent: false })}
                    className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    تخطي الآن
                  </button>
                  <button
                    type="button"
                    onClick={() => finishWithCurrentChoices({ saveKeyIfPresent: true })}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{draftKey.trim() ? 'حفظ المفتاح والبدء' : 'إنهاء والبدء'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

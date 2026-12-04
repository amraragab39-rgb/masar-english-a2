import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  CalendarCheck2,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Clock,
  Compass,
  MessageSquare,
  SlidersHorizontal,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { CEFRLevel, DailyStudyMinutes, StudyGoal } from '../types/learning';
import {
  CEFR_LEVELS,
  CEFR_LEVEL_META,
  DAILY_MINUTES_OPTIONS,
  STUDY_GOALS,
  STUDY_GOAL_META,
} from '../utils/levelSettings';
import {
  DailyStudyPlan,
  StudyPlanTask,
  WeeklyStudyStrip,
} from '../utils/studyPlan';

interface StudyPlanSectionProps {
  plan: DailyStudyPlan;
  weeklyStrip: WeeklyStudyStrip;
  planSetupCompleted: boolean;
  studyGoal: StudyGoal;
  dailyMinutes: DailyStudyMinutes;
  learnerLevel: CEFRLevel;
  onCompletePlanSetup: (plan: {
    studyGoal: StudyGoal;
    dailyMinutes: DailyStudyMinutes;
    level: CEFRLevel;
  }) => void;
  onOpenSettings: () => void;
  onOpenPlacementTest: () => void;
  onSelectTask: (task: StudyPlanTask) => void;
}

function getTaskIcon(task: StudyPlanTask) {
  switch (task.targetSection) {
    case 'review':
      return CalendarClock;
    case 'unit':
      return Compass;
    case 'story':
      return BookOpen;
    case 'coach':
      return MessageSquare;
    case 'saved':
      return Bookmark;
  }
}

export function StudyPlanSection({
  plan,
  weeklyStrip,
  planSetupCompleted,
  studyGoal,
  dailyMinutes,
  learnerLevel,
  onCompletePlanSetup,
  onOpenSettings,
  onOpenPlacementTest,
  onSelectTask,
}: StudyPlanSectionProps) {
  const [draftGoal, setDraftGoal] = useState<StudyGoal>(studyGoal);
  const [draftMinutes, setDraftMinutes] = useState<DailyStudyMinutes>(dailyMinutes);
  const [draftLevel, setDraftLevel] = useState<CEFRLevel>(learnerLevel);

  // Sync setup draft if Settings or Placement Test updates values before setup finishes
  useEffect(() => {
    setDraftGoal(studyGoal);
  }, [studyGoal]);

  useEffect(() => {
    setDraftMinutes(dailyMinutes);
  }, [dailyMinutes]);

  useEffect(() => {
    setDraftLevel(learnerLevel);
  }, [learnerLevel]);

  const activeGoalMeta = STUDY_GOAL_META[plan.goal];
  const activeLevelMeta = CEFR_LEVEL_META[plan.level];

  return (
    <div className="space-y-6">
      {/* First-Run Setup Card (shown until the learner saves or confirms their plan) */}
      {!planSetupCompleted && (
        <section
          aria-labelledby="study-plan-setup-heading"
          className="rounded-2xl border border-teal-300 bg-white p-5 sm:p-7 space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700">
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>إعداد خطتك الشخصية في 10 ثوانٍ</span>
              </div>
              <h2
                id="study-plan-setup-heading"
                className="text-xl sm:text-2xl font-bold text-slate-900"
              >
                اضبط خطتك الدراسية («خطتي»)
              </h2>
              <p className="text-sm leading-relaxed text-slate-600">
                اختر هدفك، وقتك اليومي، ومستواك لنبني لك قائمة مهام يومية تلقائية من دروسك ومراجعاتك
                الحقيقية. يمكنك تعديلها لاحقاً في أي وقت من الإعدادات.
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Step 1: Goal */}
            <div className="lg:col-span-5 space-y-2.5 min-w-0">
              <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>1. ما هدفك الأساسي؟</span>
              </p>
              <div className="grid grid-cols-2 gap-2">
                {STUDY_GOALS.map((goalId) => {
                  const meta = STUDY_GOAL_META[goalId];
                  const selected = draftGoal === goalId;
                  return (
                    <button
                      key={goalId}
                      type="button"
                      onClick={() => setDraftGoal(goalId)}
                      aria-pressed={selected}
                      className={`min-h-12 rounded-xl border px-3 py-2.5 text-right transition-colors cursor-pointer ${
                        selected
                          ? 'border-teal-600 bg-teal-50/80 text-teal-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-sm font-bold">{meta.labelAr}</span>
                        {selected && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />}
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {STUDY_GOAL_META[draftGoal].shortDescAr}
              </p>
            </div>

            {/* Step 2: Daily Minutes */}
            <div className="lg:col-span-3 space-y-2.5 min-w-0">
              <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>2. وقتك اليومي</span>
              </p>
              <div className="grid grid-cols-3 lg:grid-cols-1 gap-2">
                {DAILY_MINUTES_OPTIONS.map((mins) => {
                  const selected = draftMinutes === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setDraftMinutes(mins)}
                      aria-pressed={selected}
                      className={`min-h-11 rounded-xl border px-3 py-2 text-center lg:text-right transition-colors cursor-pointer tabular-nums flex items-center justify-center lg:justify-between gap-2 ${
                        selected
                          ? 'border-teal-600 bg-teal-50/80 text-teal-950 font-bold'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 font-medium'
                      }`}
                    >
                      <span className="text-sm">{mins} دقيقة</span>
                      {selected && (
                        <CheckCircle2 className="hidden lg:block w-4 h-4 text-teal-700 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 3: Level */}
            <div className="lg:col-span-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-800">3. مستواك الحالي</p>
                <button
                  type="button"
                  onClick={onOpenPlacementTest}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>اختبار سريع</span>
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {CEFR_LEVELS.map((lvl) => {
                  const meta = CEFR_LEVEL_META[lvl];
                  const selected = draftLevel === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setDraftLevel(lvl)}
                      aria-pressed={selected}
                      className={`min-h-12 rounded-xl border px-3 py-2 text-right transition-colors cursor-pointer ${
                        selected
                          ? 'border-teal-600 bg-teal-50/80 text-teal-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold text-teal-800">{lvl}</span>
                        {selected && <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
                      </div>
                      <p className="text-xs font-medium text-slate-700 truncate">{meta.labelAr}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() =>
                onCompletePlanSetup({
                  studyGoal: draftGoal,
                  dailyMinutes: draftMinutes,
                  level: draftLevel,
                })
              }
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>حفظ خطتي وابدأ</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onCompletePlanSetup({
                  studyGoal,
                  dailyMinutes,
                  level: learnerLevel,
                })
              }
              className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 transition-colors cursor-pointer"
            >
              تخطي واستخدام الخطة الافتراضية ({STUDY_GOAL_META[studyGoal].labelAr} · {dailyMinutes}{' '}
              دقيقة)
            </button>
          </div>
        </section>
      )}

      {/* «خطتي اليوم» Daily Checklist + Weekly 7-Day Strip */}
      <section
        aria-labelledby="my-plan-today-heading"
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 space-y-6"
      >
        {/* Header Row */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 tabular-nums">
              <span className="inline-flex items-center gap-1 font-bold text-teal-800">
                <CalendarCheck2 className="w-4 h-4 shrink-0" />
                <span>خطتي</span>
              </span>
              <span className="text-slate-300">·</span>
              <span>الهدف: {activeGoalMeta.labelAr}</span>
              <span className="text-slate-300">·</span>
              <span>{plan.dailyMinutes} دقيقة/يوم</span>
              <span className="text-slate-300">·</span>
              <span
                className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${activeLevelMeta.badgeClass}`}
              >
                {plan.level}
              </span>
            </div>
            <h2
              id="my-plan-today-heading"
              className="text-xl sm:text-2xl font-bold text-slate-900"
            >
              خطتي اليوم
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-left sm:text-right tabular-nums">
              <p className="text-lg sm:text-xl font-bold text-teal-800 leading-none">
                {plan.progressPct}%
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {plan.completedCount} من {plan.totalCount} مهام
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>تعديل الخطة</span>
            </button>
          </div>
        </div>

        {/* Daily Plan Progress Bar */}
        <div className="space-y-2">
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-teal-600 transition-all duration-300"
              style={{ width: `${plan.progressPct}%` }}
            />
          </div>
          {plan.progressPct === 100 && (
            <p className="text-xs font-semibold text-teal-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>رائع! أنجزت جميع مهام خطتك اليوم بالكامل.</span>
            </p>
          )}
        </div>

        {/* Daily Checklist Items */}
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden bg-white">
          {plan.tasks.map((task) => {
            const Icon = getTaskIcon(task);
            return (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task)}
                className={`w-full min-h-16 px-4 py-3.5 text-right flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                  task.completed
                    ? 'bg-slate-50/70 hover:bg-slate-100/70'
                    : task.emphasized
                      ? 'bg-teal-50/45 hover:bg-teal-50/80'
                      : 'bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {/* Explicit Completion Icon */}
                  <span className="mt-0.5 shrink-0" aria-hidden="true">
                    {task.completed ? (
                      <CheckCircle2 className="w-5 h-5 text-teal-600" />
                    ) : (
                      <Circle className="w-5 h-5 text-slate-300" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          task.completed ? 'text-slate-400' : 'text-teal-700'
                        }`}
                      />
                      <span
                        className={`text-sm font-bold break-safe ${
                          task.completed ? 'text-slate-500 line-through' : 'text-slate-900'
                        }`}
                      >
                        {task.titleAr}
                      </span>
                      {task.emphasized && !task.completed && (
                        <span className="inline-flex items-center rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-bold text-teal-800 whitespace-nowrap">
                          أولوية لهدفك
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed break-safe">
                      {task.subtitleAr}
                    </p>
                  </div>
                </div>

                {/* Right-side status & direct link arrow */}
                <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                  <div className="text-left">
                    <span
                      className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                        task.completed
                          ? 'border-teal-200 bg-teal-50 text-teal-800'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {task.progressTextAr}
                    </span>
                    <p className="text-[11px] text-slate-400 mt-0.5 text-center">
                      {task.minutes} د
                    </p>
                  </div>
                  <ArrowLeft className="w-4 h-4 text-slate-400 shrink-0" />
                </div>
              </button>
            );
          })}
        </div>

        {/* Weekly 7-Day Strip */}
        <div className="border-t border-slate-100 pt-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <h3 className="font-bold text-slate-900">أسبوعك الدراسي (7 أيام)</h3>
            <p className="text-slate-500 tabular-nums">
              أيام مكتملة هذا الأسبوع:{' '}
              <span className="font-bold text-slate-900">
                {weeklyStrip.completedDaysCount} / {weeklyStrip.plannedDaysCount}
              </span>
            </p>
          </div>

          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {weeklyStrip.days.map((day) => {
              const isDone = day.status === 'done' || day.status === 'today-done';
              const isMissed = day.status === 'missed';
              const isTodayActive = day.status === 'today-active';
              const isTodayPlanned = day.status === 'today-planned';

              const cardClass = isDone
                ? 'border-teal-200 bg-teal-50/75 text-teal-900'
                : isTodayActive || isTodayPlanned
                  ? 'border-teal-600 bg-white text-slate-900'
                  : isMissed
                    ? 'border-slate-200 bg-slate-50 text-slate-500'
                    : 'border-dashed border-slate-200 bg-[#FAFBFD] text-slate-500';

              const statusLabelAr =
                day.status === 'done'
                  ? 'تم'
                  : day.status === 'today-done'
                    ? 'تم اليوم'
                    : day.status === 'missed'
                      ? 'فاتت'
                      : day.isToday
                        ? `${plan.progressPct}%`
                        : 'مخطط';

              return (
                <div
                  key={day.dateKey}
                  className={`min-w-0 rounded-xl border p-2 sm:p-2.5 flex flex-col items-center justify-between gap-1.5 text-center ${cardClass}`}
                >
                  <span className="text-[10px] sm:text-xs font-semibold truncate max-w-full">
                    {day.dayLabelAr}
                  </span>

                  <div
                    className={`flex h-7 w-7 items-center justify-center rounded-full border ${
                      isDone
                        ? 'border-teal-600 bg-teal-600 text-white'
                        : isTodayActive || isTodayPlanned
                          ? 'border-teal-600 bg-teal-50 text-teal-800'
                          : isMissed
                            ? 'border-slate-300 bg-white text-slate-400'
                            : 'border-slate-200 bg-white text-slate-400'
                    }`}
                    aria-hidden="true"
                  >
                    {isDone ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    ) : isMissed ? (
                      <X className="w-3.5 h-3.5" />
                    ) : day.isToday ? (
                      <span className="text-[10px] font-bold tabular-nums">{day.dayNumber}</span>
                    ) : (
                      <span className="text-[10px] font-medium tabular-nums">{day.dayNumber}</span>
                    )}
                  </div>

                  <span
                    className={`text-[10px] font-semibold leading-none tabular-nums truncate max-w-full ${
                      isDone
                        ? 'text-teal-800'
                        : day.isToday
                          ? 'text-teal-700'
                          : isMissed
                            ? 'text-slate-400'
                            : 'text-slate-500'
                    }`}
                  >
                    {statusLabelAr}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

import {
  CEFRLevel,
  DailyStoryRecord,
  DailyStudyMinutes,
  LearningUnit,
  ProgressState,
  SavedItem,
  SkillKey,
  StudyGoal,
} from '../types/learning';
import {
  getNextRecommendedUnitSkill,
  getUnitCefrLevel,
  STUDY_GOAL_META,
} from './levelSettings';
import { getLocalDateKey } from './srs';

export type StudyPlanTargetSection = 'review' | 'unit' | 'story' | 'coach' | 'saved';

export interface SkillMetaLite {
  key: SkillKey;
  labelAr: string;
}

export interface StudyPlanTask {
  id: string;
  titleAr: string;
  subtitleAr: string;
  minutes: number;
  targetSection: StudyPlanTargetSection;
  unitId?: string;
  skillKey?: SkillKey;
  completed: boolean;
  emphasized?: boolean;
  progressTextAr: string;
  ctaLabelAr: string;
}

export interface DailyStudyPlan {
  goal: StudyGoal;
  dailyMinutes: DailyStudyMinutes;
  level: CEFRLevel;
  tasks: StudyPlanTask[];
  completedCount: number;
  totalCount: number;
  progressPct: number;
  nextLesson: {
    unit: LearningUnit;
    skillKey: SkillKey;
    skillLabelAr: string;
    isGoalMatch: boolean;
  };
}

export type WeeklyDayStatus =
  | 'done'
  | 'missed'
  | 'today-done'
  | 'today-active'
  | 'today-planned'
  | 'planned';

export interface WeeklyStripDay {
  dateKey: string;
  dayLabelAr: string;
  dayNumber: number;
  isToday: boolean;
  status: WeeklyDayStatus;
  xp: number;
}

export interface WeeklyStudyStrip {
  days: WeeklyStripDay[];
  completedDaysCount: number;
  plannedDaysCount: number;
}

const ARABIC_WEEKDAY_LABELS = [
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
];

/**
 * Picks the next unfinished lesson prioritizing the learner's study goal first,
 * then falling back to the CEFR level priority order.
 */
export function getNextLessonForGoalAndLevel(
  units: LearningUnit[],
  skillMeta: SkillMetaLite[],
  studyGoal: StudyGoal,
  learnerLevel: CEFRLevel,
  completedSkills: Record<string, SkillKey[]>
): {
  unit: LearningUnit;
  skillKey: SkillKey;
  skillLabelAr: string;
  isGoalMatch: boolean;
} {
  const skillOrder = skillMeta.map((s) => s.key);
  const labelBySkill = new Map(skillMeta.map((s) => [s.key, s.labelAr]));
  const unitById = new Map(units.map((u) => [u.id, u]));

  const priorityUnitIds = STUDY_GOAL_META[studyGoal].priorityUnitIds;
  for (const unitId of priorityUnitIds) {
    const unit = unitById.get(unitId);
    if (!unit) continue;
    const done = completedSkills[unit.id] ?? [];
    for (const skillKey of skillOrder) {
      if (!done.includes(skillKey)) {
        return {
          unit,
          skillKey,
          skillLabelAr: labelBySkill.get(skillKey) ?? skillMeta[0]?.labelAr ?? 'المفردات',
          isGoalMatch: true,
        };
      }
    }
  }

  const levelRec = getNextRecommendedUnitSkill(
    units,
    skillOrder,
    learnerLevel,
    completedSkills
  );

  return {
    unit: levelRec.unit,
    skillKey: levelRec.skillKey,
    skillLabelAr: labelBySkill.get(levelRec.skillKey) ?? skillMeta[0]?.labelAr ?? 'المفردات',
    isGoalMatch: false,
  };
}

/**
 * Rule-based daily study plan builder driven strictly by real app state (zero AI calls).
 */
export function buildDailyStudyPlan(params: {
  studyGoal: StudyGoal;
  dailyMinutes: DailyStudyMinutes;
  learnerLevel: CEFRLevel;
  units: LearningUnit[];
  skillMeta: SkillMetaLite[];
  progress: ProgressState;
  savedItems: SavedItem[];
  dueItems: SavedItem[];
  todayStory: DailyStoryRecord | null;
  todayKey: string;
}): DailyStudyPlan {
  const {
    studyGoal,
    dailyMinutes,
    learnerLevel,
    units,
    skillMeta,
    progress,
    savedItems,
    dueItems,
    todayStory,
    todayKey,
  } = params;

  const goalMeta = STUDY_GOAL_META[studyGoal];
  const nextLesson = getNextLessonForGoalAndLevel(
    units,
    skillMeta,
    studyGoal,
    learnerLevel,
    progress.completedSkills
  );
  const nextUnitCefr = getUnitCefrLevel(nextLesson.unit);

  const dueCount = dueItems.length;
  const reviewedToday = progress.reviewHistory?.[todayKey] ?? 0;
  const skillsCompletedToday = progress.skillCompletedHistory?.[todayKey] ?? 0;
  const storyCompletedToday =
    Boolean(todayStory?.completedAt) ||
    progress.completedExerciseIds.includes(`daily-story-finish-${todayKey}`);
  const coachSessionsToday = progress.coachSessionsHistory?.[todayKey] ?? 0;
  const coachExchangesToday = progress.coachExchangesHistory?.[todayKey] ?? 0;
  const coachCompletedToday = coachSessionsToday >= 1 || coachExchangesToday >= 3;

  const savedTodayCount = savedItems.filter(
    (item) =>
      !item.id.startsWith('starter-saved-') &&
      getLocalDateKey(new Date(item.createdAt)) === todayKey
  ).length;

  const reviewMinutes = dailyMinutes === 15 ? (goalMeta.emphasizeCoach ? 2 : 3) : 5;
  const targetLessons = dailyMinutes === 45 ? 2 : 1;
  const lessonMinutes =
    dailyMinutes === 15 ? (goalMeta.emphasizeCoach ? 5 : 6) : dailyMinutes === 30 ? 12 : 20;
  const storyMinutes = dailyMinutes === 15 ? (goalMeta.emphasizeCoach ? 3 : 4) : 5;
  const includeCoach = dailyMinutes >= 30 || goalMeta.emphasizeCoach;
  const coachMinutes = dailyMinutes === 45 ? 10 : 5;
  const includeSaveWords = dailyMinutes >= 30 || !goalMeta.emphasizeCoach;
  const wordTarget = dailyMinutes === 15 ? 2 : dailyMinutes === 30 ? 3 : 5;
  const wordsMinutes = dailyMinutes === 15 ? 2 : dailyMinutes === 30 ? 3 : 5;

  const tasks: StudyPlanTask[] = [];

  // 1. Today's Review (real due count from SRS)
  const reviewCompleted = dueCount === 0;
  tasks.push({
    id: 'daily-review',
    titleAr:
      dueCount > 0
        ? `مراجعة اليوم (${dueCount} ${dueCount === 1 ? 'عنصر' : dueCount === 2 ? 'عنصران' : dueCount <= 10 ? 'عناصر' : 'عنصراً'})`
        : 'مراجعة اليوم',
    subtitleAr:
      dueCount > 0
        ? `لديك ${dueCount} عنصر مستحق الآن من محفوظاتك لتثبيت الحفظ`
        : reviewedToday > 0
          ? `أنهيت مراجعة ${reviewedToday} عنصر اليوم بنجاح`
          : 'لا توجد عناصر متأخرة الآن — جدول مراجعتك منتظم',
    minutes: reviewMinutes,
    targetSection: 'review',
    completed: reviewCompleted,
    progressTextAr: reviewCompleted ? 'مكتمل' : `متبقي ${dueCount}`,
    ctaLabelAr: dueCount > 0 ? 'ابدأ المراجعة' : 'عرض الجدول',
  });

  // 2. Today's Lesson (next unfinished skill prioritized by goal & level)
  const lessonCompleted = skillsCompletedToday >= targetLessons;
  tasks.push({
    id: 'daily-lesson',
    titleAr:
      targetLessons > 1
        ? `درسان اليوم: ${nextLesson.unit.titleAr}`
        : `درس اليوم: ${nextLesson.unit.titleAr}`,
    subtitleAr: `المهارة التالية: ${nextLesson.skillLabelAr} (${nextUnitCefr})${
      nextLesson.isGoalMatch ? ` · مناسب لهدف ${goalMeta.labelAr}` : ''
    }`,
    minutes: lessonMinutes,
    targetSection: 'unit',
    unitId: nextLesson.unit.id,
    skillKey: nextLesson.skillKey,
    completed: lessonCompleted,
    progressTextAr: lessonCompleted
      ? 'مكتمل'
      : `${Math.min(skillsCompletedToday, targetLessons)}/${targetLessons}`,
    ctaLabelAr: lessonCompleted ? 'درس إضافي' : 'افتح الدرس',
  });

  // 3. Daily Story
  tasks.push({
    id: 'daily-story',
    titleAr: `قصة اليوم (${learnerLevel})`,
    subtitleAr: todayStory
      ? `${todayStory.titleAr} · استمع للجمل واحفظ أهم الكلمات`
      : `قصة قصيرة جديدة اليوم لمستوى ${learnerLevel} مع الصوت والترجمة`,
    minutes: storyMinutes,
    targetSection: 'story',
    completed: storyCompletedToday,
    progressTextAr: storyCompletedToday ? 'مكتمل' : 'جاهزة',
    ctaLabelAr: storyCompletedToday ? 'إعادة القراءة' : 'اقرأ القصة',
  });

  // 4. Conversation Coach session (emphasised for interviews / IT work)
  if (includeCoach) {
    tasks.push({
      id: 'daily-coach',
      titleAr: `جلسة مدرب المحادثة (${coachMinutes} دقائق)`,
      subtitleAr: goalMeta.coachFocusAr,
      minutes: coachMinutes,
      targetSection: 'coach',
      completed: coachCompletedToday,
      emphasized: goalMeta.emphasizeCoach,
      progressTextAr: coachCompletedToday
        ? 'مكتمل'
        : coachExchangesToday > 0
          ? `${coachExchangesToday}/3 ردود`
          : `${coachMinutes} د`,
      ctaLabelAr: coachCompletedToday ? 'تدريب إضافي' : 'ابدأ المحادثة',
    });
  }

  // 5. Save new words
  if (includeSaveWords) {
    const wordsCompleted = savedTodayCount >= wordTarget;
    tasks.push({
      id: 'daily-words',
      titleAr: wordTarget === 2 ? 'حفظ كلمتين جديدتين' : `حفظ ${wordTarget} كلمات جديدة`,
      subtitleAr: 'احفظ كلمات جديدة من الدروس أو قصة اليوم أو أضف كلماتك الخاصة في محفوظاتي',
      minutes: wordsMinutes,
      targetSection: 'saved',
      completed: wordsCompleted,
      progressTextAr: wordsCompleted
        ? 'مكتمل'
        : `${Math.min(savedTodayCount, wordTarget)}/${wordTarget}`,
      ctaLabelAr: wordsCompleted ? 'عرض محفوظاتي' : 'افتح محفوظاتي',
    });
  }

  const completedCount = tasks.filter((t) => t.completed).length;
  const totalCount = tasks.length;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  return {
    goal: studyGoal,
    dailyMinutes,
    level: learnerLevel,
    tasks,
    completedCount,
    totalCount,
    progressPct,
    nextLesson,
  };
}

/**
 * Builds the 7-day Sunday–Saturday weekly progress strip from real activity histories.
 */
export function buildWeeklyStrip(params: {
  progress: ProgressState;
  todayKey: string;
  todayPlanPct: number;
}): WeeklyStudyStrip {
  const { progress, todayKey, todayPlanPct } = params;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayKey);
  const anchor = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();

  const dayOfWeek = anchor.getDay(); // 0 = Sunday .. 6 = Saturday
  const days: WeeklyStripDay[] = [];

  for (let i = 0; i < 7; i += 1) {
    const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - dayOfWeek + i);
    const dateKey = getLocalDateKey(d);
    const isToday = dateKey === todayKey;
    const xp = progress.dailyHistory?.[dateKey] ?? 0;
    const reviews = progress.reviewHistory?.[dateKey] ?? 0;
    const skills = progress.skillCompletedHistory?.[dateKey] ?? 0;
    const coach =
      (progress.coachSessionsHistory?.[dateKey] ?? 0) +
      (progress.coachExchangesHistory?.[dateKey] ?? 0);
    const hadActivity = xp > 0 || reviews > 0 || skills > 0 || coach > 0;

    let status: WeeklyDayStatus;
    if (dateKey < todayKey) {
      status = hadActivity ? 'done' : 'missed';
    } else if (isToday) {
      if (todayPlanPct >= 100) {
        status = 'today-done';
      } else if (todayPlanPct > 0 || hadActivity) {
        status = 'today-active';
      } else {
        status = 'today-planned';
      }
    } else {
      status = 'planned';
    }

    days.push({
      dateKey,
      dayLabelAr: ARABIC_WEEKDAY_LABELS[i],
      dayNumber: d.getDate(),
      isToday,
      status,
      xp,
    });
  }

  const completedDaysCount = days.filter(
    (d) => d.status === 'done' || d.status === 'today-done'
  ).length;

  return {
    days,
    completedDaysCount,
    plannedDaysCount: 7,
  };
}

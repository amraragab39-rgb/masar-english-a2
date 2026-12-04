import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CEFRLevel,
  DailyStudyMinutes,
  GeminiTtsVoice,
  PlacementTestResult,
  ProgressState,
  ReviewRating,
  ReviewSchedule,
  SavedItem,
  SavedItemKind,
  SkillKey,
  StudyGoal,
  ToastMessage,
  UserSettings,
} from '../types/learning';
import {
  CEFR_LEVEL_META,
  GEMINI_TTS_VOICE_META,
  loadUserSettings,
  normalizeCefrLevel,
  normalizeDailyMinutes,
  normalizeGeminiTtsVoice,
  normalizeStudyGoal,
  saveUserSettings,
  STUDY_GOAL_META,
} from '../utils/levelSettings';
import {
  computeNextReviewSchedule,
  createInitialSchedule,
  DAILY_REVIEW_BONUS_XP,
  ensureItemSchedule,
  getDueItems,
  getLocalDateKey,
  REVIEW_XP_PER_ITEM,
} from '../utils/srs';
import {
  loadLocalSyncMeta,
  LocalSyncMeta,
  saveLocalSyncMeta,
  SyncableLearningBundle,
} from '../utils/cloudSync';

const PROGRESS_STORAGE_KEY = 'masar_a2_progress_v1';
const SAVED_STORAGE_KEY = 'masar_a2_saved_items_v1';

function getTodayKey(): string {
  return getLocalDateKey(new Date());
}

function getYesterdayKey(): string {
  const now = new Date();
  now.setDate(now.getDate() - 1);
  return getLocalDateKey(now);
}

const DEFAULT_PROGRESS: ProgressState = {
  totalXp: 0,
  dailyXp: 0,
  dailyGoal: 50,
  streak: 0,
  longestStreak: 0,
  lastActiveDate: null,
  completedSkills: {},
  completedExerciseIds: [],
  dailyHistory: {},
  totalReviewsCompleted: 0,
  reviewHistory: {},
  skillCompletedHistory: {},
  coachExchangesHistory: {},
  coachSessionsHistory: {},
  practiceHistory: {},
};

const STARTER_SAVED_ITEMS: SavedItem[] = [
  {
    id: 'starter-saved-1',
    english: 'Nice to meet you.',
    arabic: 'تشرفت بمعرفتك.',
    kind: 'sentence',
    sourceLabelAr: 'الوحدة 1: التحية والتعريف بالنفس',
    unitId: 'unit-greetings',
    isCustom: false,
    createdAt: Date.now() - 1000 * 60 * 5,
  },
  {
    id: 'starter-saved-2',
    english: 'colleague',
    arabic: 'زميل عمل',
    kind: 'word',
    sourceLabelAr: 'الوحدة 3: العمل والوظائف',
    unitId: 'unit-work',
    isCustom: false,
    exampleEn: 'My colleague helps me with new projects.',
    exampleAr: 'زميلي في العمل يساعدني في المشاريع الجديدة.',
    createdAt: Date.now() - 1000 * 60 * 2,
  },
];

function loadProgress(): ProgressState {
  if (typeof window === 'undefined') return DEFAULT_PROGRESS;
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return DEFAULT_PROGRESS;
    const parsed = JSON.parse(raw) as Partial<ProgressState>;
    const today = getTodayKey();
    const yesterday = getYesterdayKey();

    let streak = parsed.streak ?? 0;
    let dailyXp = parsed.dailyXp ?? 0;

    if (parsed.lastActiveDate !== today) {
      dailyXp = 0;
      if (parsed.lastActiveDate && parsed.lastActiveDate !== yesterday) {
        streak = 0;
      }
    }

    return {
      ...DEFAULT_PROGRESS,
      ...parsed,
      dailyXp,
      streak,
      completedSkills: parsed.completedSkills ?? {},
      completedExerciseIds: parsed.completedExerciseIds ?? [],
      dailyHistory: parsed.dailyHistory ?? {},
      totalReviewsCompleted: parsed.totalReviewsCompleted ?? 0,
      reviewHistory: parsed.reviewHistory ?? {},
      skillCompletedHistory: parsed.skillCompletedHistory ?? {},
      coachExchangesHistory: parsed.coachExchangesHistory ?? {},
      coachSessionsHistory: parsed.coachSessionsHistory ?? {},
      practiceHistory: parsed.practiceHistory ?? {},
    };
  } catch {
    return DEFAULT_PROGRESS;
  }
}

function loadSavedItems(): SavedItem[] {
  const today = getTodayKey();
  if (typeof window === 'undefined') {
    return STARTER_SAVED_ITEMS.map((item) => ensureItemSchedule(item, today));
  }
  try {
    const raw = window.localStorage.getItem(SAVED_STORAGE_KEY);
    if (raw === null) {
      return STARTER_SAVED_ITEMS.map((item) => ensureItemSchedule(item, today));
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return STARTER_SAVED_ITEMS.map((item) => ensureItemSchedule(item, today));
    }
    // Non-destructive migration: preserve every existing saved item and attach due-today schedule if missing
    return (parsed as SavedItem[]).map((item) => ensureItemSchedule(item, today));
  } catch {
    return STARTER_SAVED_ITEMS.map((item) => ensureItemSchedule(item, today));
  }
}

export interface SaveCandidate {
  english: string;
  arabic: string;
  kind: SavedItemKind;
  sourceLabelAr: string;
  unitId?: string;
  exampleEn?: string;
  exampleAr?: string;
  noteAr?: string;
}

export interface CustomItemInput {
  english: string;
  arabic: string;
  kind: SavedItemKind;
  exampleEn?: string;
  noteAr?: string;
}

export interface ReviewOutcome {
  nextSchedule: ReviewSchedule;
  itemXp: number;
  bonusXp: number;
  totalXpEarned: number;
  remainingDueCount: number;
}

export function useLearningStore() {
  const [progress, setProgress] = useState<ProgressState>(loadProgress);
  const [savedItems, setSavedItems] = useState<SavedItem[]>(loadSavedItems);
  const [userSettings, setUserSettings] = useState<UserSettings>(loadUserSettings);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [syncMeta, setSyncMeta] = useState<LocalSyncMeta>(loadLocalSyncMeta);

  // Refs to skip bumping local mutation timestamps on initial mount or when applying cloud data
  const didMountProgressRef = useRef(false);
  const didMountSavedRef = useRef(false);
  const didMountSettingsRef = useRef(false);
  const skipNextProgressBumpRef = useRef(false);
  const skipNextSavedBumpRef = useRef(false);
  const skipNextSettingsBumpRef = useRef(false);
  const latestSavedRef = useRef(savedItems);
  latestSavedRef.current = savedItems;
  const latestProgressRef = useRef(progress);
  latestProgressRef.current = progress;
  const latestSettingsRef = useRef(userSettings);
  latestSettingsRef.current = userSettings;

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'teal') => {
    const id = Date.now();
    setToast({ id, text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, 2600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    saveLocalSyncMeta(syncMeta);
  }, [syncMeta]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progress));
    } catch {
      // Ignore storage quota errors gracefully
    }
    if (!didMountProgressRef.current) {
      didMountProgressRef.current = true;
      return;
    }
    if (skipNextProgressBumpRef.current) {
      skipNextProgressBumpRef.current = false;
      return;
    }
    setSyncMeta((prev) => ({ ...prev, progressUpdatedAt: Date.now() }));
  }, [progress]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedItems));
    } catch {
      // Ignore storage quota errors gracefully
    }
    if (!didMountSavedRef.current) {
      didMountSavedRef.current = true;
      return;
    }
    if (skipNextSavedBumpRef.current) {
      skipNextSavedBumpRef.current = false;
      return;
    }
    setSyncMeta((prev) => ({ ...prev, savedItemsUpdatedAt: Date.now() }));
  }, [savedItems]);

  useEffect(() => {
    saveUserSettings(userSettings);
    if (!didMountSettingsRef.current) {
      didMountSettingsRef.current = true;
      return;
    }
    if (skipNextSettingsBumpRef.current) {
      skipNextSettingsBumpRef.current = false;
      return;
    }
    setSyncMeta((prev) => ({ ...prev, settingsUpdatedAt: Date.now() }));
  }, [userSettings]);

  const hydrateFromCloud = useCallback(
    (bundle: SyncableLearningBundle, nextMeta: LocalSyncMeta) => {
      if (bundle.savedItems !== latestSavedRef.current) {
        skipNextSavedBumpRef.current = true;
        setSavedItems(bundle.savedItems);
      }
      if (bundle.progress !== latestProgressRef.current) {
        skipNextProgressBumpRef.current = true;
        setProgress(bundle.progress);
      }
      if (bundle.settings !== latestSettingsRef.current) {
        skipNextSettingsBumpRef.current = true;
        setUserSettings(bundle.settings);
      }
      setSyncMeta(nextMeta);
    },
    []
  );

  const updateSyncMeta = useCallback((nextMeta: LocalSyncMeta) => {
    setSyncMeta(nextMeta);
  }, []);

  const setLearnerLevel = useCallback(
    (level: CEFRLevel, silent?: boolean) => {
      const safe = normalizeCefrLevel(level);
      setUserSettings((prev) => ({ ...prev, level: safe }));
      if (!silent) {
        showToast(
          `تم تحديث مستواك إلى ${safe} (${CEFR_LEVEL_META[safe].labelAr})`,
          'teal'
        );
      }
    },
    [showToast]
  );

  const savePlacementResult = useCallback(
    (result: PlacementTestResult, applyLevel?: CEFRLevel) => {
      const targetLevel = normalizeCefrLevel(applyLevel ?? result.suggestedLevel);
      setUserSettings((prev) => ({
        ...prev,
        level: targetLevel,
        placementResult: result,
      }));
      showToast(
        `تم حفظ مستواك الجديد: ${targetLevel} (${CEFR_LEVEL_META[targetLevel].labelAr})`,
        'teal'
      );
    },
    [showToast]
  );

  const setStudyGoal = useCallback(
    (goal: StudyGoal, silent?: boolean) => {
      const safe = normalizeStudyGoal(goal);
      setUserSettings((prev) => ({ ...prev, studyGoal: safe }));
      if (!silent) {
        showToast(`تم تحديث هدفك الدراسي إلى «${STUDY_GOAL_META[safe].labelAr}»`, 'teal');
      }
    },
    [showToast]
  );

  const setDailyMinutes = useCallback(
    (minutes: DailyStudyMinutes, silent?: boolean) => {
      const safe = normalizeDailyMinutes(minutes);
      setUserSettings((prev) => ({ ...prev, dailyMinutes: safe }));
      if (!silent) {
        showToast(`تم تحديث وقتك اليومي إلى ${safe} دقيقة`, 'teal');
      }
    },
    [showToast]
  );

  const completePlanSetup = useCallback(
    (
      plan: { studyGoal: StudyGoal; dailyMinutes: DailyStudyMinutes; level: CEFRLevel },
      silent?: boolean
    ) => {
      const safeGoal = normalizeStudyGoal(plan.studyGoal);
      const safeMinutes = normalizeDailyMinutes(plan.dailyMinutes);
      const safeLevel = normalizeCefrLevel(plan.level);
      setUserSettings((prev) => ({
        ...prev,
        studyGoal: safeGoal,
        dailyMinutes: safeMinutes,
        level: safeLevel,
        planSetupCompleted: true,
      }));
      if (!silent) {
        showToast(
          `تم تجهيز خطتك: ${STUDY_GOAL_META[safeGoal].labelAr} · ${safeMinutes} دقيقة · ${safeLevel}`,
          'teal'
        );
      }
    },
    [showToast]
  );

  const setGeminiTtsEnabled = useCallback(
    (enabled: boolean, silent?: boolean) => {
      setUserSettings((prev) => ({ ...prev, geminiTtsEnabled: enabled }));
      if (!silent) {
        showToast(
          enabled
            ? 'تم تفعيل صوت Gemini الطبيعي للنطق في التطبيق'
            : 'تم التبديل إلى صوت الجهاز الافتراضي للنطق',
          enabled ? 'teal' : 'slate'
        );
      }
    },
    [showToast]
  );

  const setGeminiTtsVoice = useCallback(
    (voice: GeminiTtsVoice, silent?: boolean) => {
      const safe = normalizeGeminiTtsVoice(voice);
      setUserSettings((prev) => ({ ...prev, geminiTtsVoice: safe }));
      if (!silent) {
        showToast(
          `تم اختيار صوت Gemini: ${GEMINI_TTS_VOICE_META[safe].id} (${GEMINI_TTS_VOICE_META[safe].toneAr})`,
          'teal'
        );
      }
    },
    [showToast]
  );

  const awardXp = useCallback(
    (amount: number, exerciseId?: string, silent?: boolean) => {
      if (amount <= 0) return;

      let awarded = false;
      setProgress((prev) => {
        if (exerciseId && prev.completedExerciseIds.includes(exerciseId)) {
          return prev;
        }
        awarded = true;
        const today = getTodayKey();
        const yesterday = getYesterdayKey();

        const isNewDay = prev.lastActiveDate !== today;
        const nextDailyXp = (isNewDay ? 0 : prev.dailyXp) + amount;

        let nextStreak = prev.streak;
        if (isNewDay) {
          if (prev.lastActiveDate === yesterday) {
            nextStreak = prev.streak + 1;
          } else {
            nextStreak = 1;
          }
        } else if (nextStreak === 0) {
          nextStreak = 1;
        }

        const nextLongest = Math.max(prev.longestStreak, nextStreak);
        const nextHistory = {
          ...prev.dailyHistory,
          [today]: nextDailyXp,
        };

        const nextCoachExchanges = { ...(prev.coachExchangesHistory ?? {}) };
        const nextCoachSessions = { ...(prev.coachSessionsHistory ?? {}) };
        const nextPracticeHistory = { ...(prev.practiceHistory ?? {}) };

        if (exerciseId && exerciseId.startsWith('coach-')) {
          if (exerciseId.endsWith('-complete')) {
            nextCoachSessions[today] = (nextCoachSessions[today] ?? 0) + 1;
          } else {
            nextCoachExchanges[today] = (nextCoachExchanges[today] ?? 0) + 1;
          }
        } else if (exerciseId && exerciseId.startsWith('quick-practice-')) {
          nextPracticeHistory[today] = (nextPracticeHistory[today] ?? 0) + 1;
        }

        return {
          ...prev,
          totalXp: prev.totalXp + amount,
          dailyXp: nextDailyXp,
          streak: nextStreak,
          longestStreak: nextLongest,
          lastActiveDate: today,
          completedExerciseIds: exerciseId
            ? [...prev.completedExerciseIds, exerciseId]
            : prev.completedExerciseIds,
          dailyHistory: nextHistory,
          coachExchangesHistory: nextCoachExchanges,
          coachSessionsHistory: nextCoachSessions,
          practiceHistory: nextPracticeHistory,
        };
      });

      if (awarded && !silent) {
        showToast(`+${amount} نقطة خبرة (XP)`, 'amber');
      }
    },
    [showToast]
  );

  const markSkillCompleted = useCallback(
    (unitId: string, skill: SkillKey, bonusXp = 15) => {
      let newlyCompleted = false;
      setProgress((prev) => {
        const unitSkills = prev.completedSkills[unitId] ?? [];
        if (unitSkills.includes(skill)) return prev;
        newlyCompleted = true;

        const today = getTodayKey();
        const yesterday = getYesterdayKey();
        const isNewDay = prev.lastActiveDate !== today;
        const nextDailyXp = (isNewDay ? 0 : prev.dailyXp) + bonusXp;
        const nextStreak = isNewDay
          ? prev.lastActiveDate === yesterday
            ? prev.streak + 1
            : 1
          : Math.max(prev.streak, 1);

        const prevSkillHistory = prev.skillCompletedHistory ?? {};

        return {
          ...prev,
          totalXp: prev.totalXp + bonusXp,
          dailyXp: nextDailyXp,
          streak: nextStreak,
          longestStreak: Math.max(prev.longestStreak, nextStreak),
          lastActiveDate: today,
          completedSkills: {
            ...prev.completedSkills,
            [unitId]: [...unitSkills, skill],
          },
          dailyHistory: {
            ...prev.dailyHistory,
            [today]: nextDailyXp,
          },
          skillCompletedHistory: {
            ...prevSkillHistory,
            [today]: (prevSkillHistory[today] ?? 0) + 1,
          },
        };
      });

      if (newlyCompleted) {
        showToast(`أحسنت! اكتملت المهارة وحصلت على +${bonusXp} XP`, 'teal');
      }
    },
    [showToast]
  );

  const setDailyGoal = useCallback(
    (goal: number) => {
      setProgress((prev) => ({ ...prev, dailyGoal: goal }));
      showToast(`تم تحديث هدفك اليومي إلى ${goal} XP`, 'slate');
    },
    [showToast]
  );

  const isItemSaved = useCallback(
    (english: string) => {
      const normalized = english.trim().toLowerCase();
      return savedItems.some((item) => item.english.trim().toLowerCase() === normalized);
    },
    [savedItems]
  );

  const toggleSaveItem = useCallback(
    (candidate: SaveCandidate) => {
      const normalized = candidate.english.trim().toLowerCase();
      const existing = savedItems.find(
        (item) => item.english.trim().toLowerCase() === normalized
      );

      if (existing) {
        setSavedItems((prev) => prev.filter((item) => item.id !== existing.id));
        showToast('تمت الإزالة من محفوظاتك', 'slate');
        return false;
      }

      const newItem: SavedItem = {
        id: `saved-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        english: candidate.english.trim(),
        arabic: candidate.arabic.trim(),
        kind: candidate.kind,
        sourceLabelAr: candidate.sourceLabelAr,
        unitId: candidate.unitId,
        isCustom: false,
        exampleEn: candidate.exampleEn,
        exampleAr: candidate.exampleAr,
        noteAr: candidate.noteAr,
        createdAt: Date.now(),
        srs: createInitialSchedule(getTodayKey()),
      };

      setSavedItems((prev) => [newItem, ...prev]);
      showToast('تم الحفظ في قائمة محفوظاتك', 'teal');
      return true;
    },
    [savedItems, showToast]
  );

  const saveItemsBatch = useCallback(
    (candidates: SaveCandidate[]): number => {
      if (!candidates.length) return 0;
      const existingNormalized = new Set(
        savedItems.map((item) => item.english.trim().toLowerCase())
      );
      const todayKey = getTodayKey();
      const baseTime = Date.now();
      const toAdd: SavedItem[] = [];

      candidates.forEach((candidate, idx) => {
        const eng = candidate.english.trim();
        const ar = candidate.arabic.trim();
        if (!eng || !ar) return;
        const norm = eng.toLowerCase();
        if (existingNormalized.has(norm)) return;
        existingNormalized.add(norm);
        toAdd.push({
          id: `saved-${baseTime}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          english: eng,
          arabic: ar,
          kind: candidate.kind,
          sourceLabelAr: candidate.sourceLabelAr,
          unitId: candidate.unitId,
          isCustom: false,
          exampleEn: candidate.exampleEn,
          exampleAr: candidate.exampleAr,
          noteAr: candidate.noteAr,
          createdAt: baseTime + idx,
          srs: createInitialSchedule(todayKey),
        });
      });

      if (toAdd.length === 0) {
        showToast('جميع هذه الكلمات محفوظة بالفعل في محفوظاتك', 'slate');
        return 0;
      }

      setSavedItems((prev) => [...toAdd, ...prev]);
      showToast(
        toAdd.length === 1
          ? 'تم حفظ كلمة واحدة في محفوظاتك'
          : `تم حفظ ${toAdd.length} كلمات في محفوظاتك`,
        'teal'
      );
      return toAdd.length;
    },
    [savedItems, showToast]
  );

  const addCustomItem = useCallback(
    (input: CustomItemInput) => {
      const english = input.english.trim();
      const arabic = input.arabic.trim();
      if (!english || !arabic) return false;

      const normalized = english.toLowerCase();
      const duplicate = savedItems.find(
        (item) => item.english.trim().toLowerCase() === normalized
      );

      if (duplicate) {
        setSavedItems((prev) =>
          prev.map((item) =>
            item.id === duplicate.id
              ? {
                  ...item,
                  arabic,
                  kind: input.kind,
                  exampleEn: input.exampleEn?.trim() || item.exampleEn,
                  noteAr: input.noteAr?.trim() || item.noteAr,
                }
              : item
          )
        );
        showToast('تم تحديث العنصر في محفوظاتك', 'teal');
        return true;
      }

      const newItem: SavedItem = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        english,
        arabic,
        kind: input.kind,
        sourceLabelAr: 'إضافة مخصصة',
        isCustom: true,
        exampleEn: input.exampleEn?.trim() || undefined,
        noteAr: input.noteAr?.trim() || undefined,
        createdAt: Date.now(),
        srs: createInitialSchedule(getTodayKey()),
      };

      setSavedItems((prev) => [newItem, ...prev]);
      awardXp(5, undefined, true);
      showToast('تمت الإضافة إلى محفوظاتك (+5 XP)', 'teal');
      return true;
    },
    [savedItems, awardXp, showToast]
  );

  const removeSavedItem = useCallback(
    (id: string) => {
      setSavedItems((prev) => prev.filter((item) => item.id !== id));
      showToast('تم حذف العنصر من محفوظاتك', 'slate');
    },
    [showToast]
  );

  const dueItems = useMemo(() => getDueItems(savedItems), [savedItems]);

  const reviewSavedItem = useCallback(
    (itemId: string, rating: ReviewRating): ReviewOutcome | null => {
      const target = savedItems.find((item) => item.id === itemId);
      if (!target) return null;

      const today = getTodayKey();
      const yesterday = getYesterdayKey();
      const nextSchedule = computeNextReviewSchedule(target.srs, rating, today);

      const updatedItems = savedItems.map((item) =>
        item.id === itemId ? { ...item, srs: nextSchedule } : item
      );
      setSavedItems(updatedItems);

      const remainingDueCount = getDueItems(updatedItems, today).length;
      const itemXpKey = `srs-review-${itemId}-${today}`;
      const bonusKey = `srs-daily-complete-${today}`;

      const itemXp = progress.completedExerciseIds.includes(itemXpKey) ? 0 : REVIEW_XP_PER_ITEM;
      const bonusXp =
        remainingDueCount === 0 && !progress.completedExerciseIds.includes(bonusKey)
          ? DAILY_REVIEW_BONUS_XP
          : 0;
      const totalXpEarned = itemXp + bonusXp;

      setProgress((prev) => {
        const isNewDay = prev.lastActiveDate !== today;
        const nextDailyXp = (isNewDay ? 0 : prev.dailyXp) + totalXpEarned;

        let nextStreak = prev.streak;
        if (isNewDay) {
          nextStreak = prev.lastActiveDate === yesterday ? prev.streak + 1 : 1;
        } else if (nextStreak === 0) {
          nextStreak = 1;
        }

        const nextExerciseIds = [...prev.completedExerciseIds];
        if (itemXp > 0 && !nextExerciseIds.includes(itemXpKey)) {
          nextExerciseIds.push(itemXpKey);
        }
        if (bonusXp > 0 && !nextExerciseIds.includes(bonusKey)) {
          nextExerciseIds.push(bonusKey);
        }

        const prevReviewHistory = prev.reviewHistory ?? {};
        const nextTodayReviews = (prevReviewHistory[today] ?? 0) + 1;

        return {
          ...prev,
          totalXp: prev.totalXp + totalXpEarned,
          dailyXp: nextDailyXp,
          streak: nextStreak,
          longestStreak: Math.max(prev.longestStreak, nextStreak),
          lastActiveDate: today,
          completedExerciseIds: nextExerciseIds,
          dailyHistory: {
            ...prev.dailyHistory,
            [today]: nextDailyXp,
          },
          totalReviewsCompleted: (prev.totalReviewsCompleted ?? 0) + 1,
          reviewHistory: {
            ...prevReviewHistory,
            [today]: nextTodayReviews,
          },
        };
      });

      if (bonusXp > 0) {
        showToast(
          `أحسنت! اكتملت مراجعة اليوم (+${totalXpEarned} XP شاملة مكافأة الإتمام)`,
          'teal'
        );
      } else if (itemXp > 0) {
        showToast(
          rating === 'known'
            ? `أحسنت! تم جدولة المراجعة التالية (+${itemXp} XP)`
            : `سنراجعها مجدداً غداً (+${itemXp} XP)`,
          'amber'
        );
      }

      return {
        nextSchedule,
        itemXp,
        bonusXp,
        totalXpEarned,
        remainingDueCount,
      };
    },
    [savedItems, progress.completedExerciseIds, showToast]
  );

  return {
    progress,
    savedItems,
    dueItems,
    userSettings,
    learnerLevel: userSettings.level,
    studyGoal: userSettings.studyGoal,
    dailyMinutes: userSettings.dailyMinutes,
    planSetupCompleted: userSettings.planSetupCompleted,
    geminiTtsEnabled: userSettings.geminiTtsEnabled,
    geminiTtsVoice: userSettings.geminiTtsVoice,
    placementResult: userSettings.placementResult ?? null,
    toast,
    dismissToast: () => setToast(null),
    awardXp,
    markSkillCompleted,
    setDailyGoal,
    setLearnerLevel,
    setStudyGoal,
    setDailyMinutes,
    completePlanSetup,
    setGeminiTtsEnabled,
    setGeminiTtsVoice,
    savePlacementResult,
    isItemSaved,
    toggleSaveItem,
    saveItemsBatch,
    addCustomItem,
    removeSavedItem,
    reviewSavedItem,
    syncMeta,
    hydrateFromCloud,
    updateSyncMeta,
    showToast,
  };
}

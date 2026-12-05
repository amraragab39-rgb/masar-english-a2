import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  CloudOff,
  FileAudio,
  Flame,
  Loader2,
  LogIn,
  LogOut,
  MessageSquare,
  Plus,
  Settings,
  Target,
  Trophy,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { LEARNING_UNITS, SKILL_META } from './data/curriculum';
import { CEFRLevel, DailyStoryRecord, NavSection, SkillKey } from './types/learning';
import { useLearningStore } from './hooks/useLearningStore';
import { LessonWorkspace } from './components/LessonWorkspace';
import { DailyStoryView } from './components/DailyStoryView';
import { SavedCollectionView, SavedViewMode } from './components/SavedCollectionView';
import { AddCustomItemModal } from './components/AddCustomItemModal';
import { PlacementTestModal } from './components/PlacementTestModal';
import { ProgressView, QuickPracticeView } from './components/QuickPracticeAndProgress';
import { AudioTranscriptView } from './components/AudioTranscriptView';
import { ConversationCoachView } from './components/ConversationCoachView';
import { SettingsView } from './components/SettingsView';
import { StudyPlanSection } from './components/StudyPlanSection';
import { GeminiKeyPromptModal } from './components/GeminiKeyPromptModal';
import { AuthModal } from './components/AuthModal';
import { OnboardingModal } from './components/OnboardingModal';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallControls';
import { useCloudAuthSync } from './hooks/useCloudAuthSync';
import { getUserDisplayLabel, getUserInitials } from './utils/firebase';
import {
  dismissTtsFallbackNotice,
  prefetchEnglishTtsItems,
  stopSpeaking,
  subscribeTtsFallbackNotice,
} from './utils/speech';
import { getLocalDateKey } from './utils/srs';
import { getTopicForDate, loadDailyStories } from './utils/dailyStoryStorage';
import {
  buildDailyStudyPlan,
  buildWeeklyStrip,
  StudyPlanTask,
} from './utils/studyPlan';
import {
  CEFR_LEVELS,
  CEFR_LEVEL_META,
  getUnitCefrLevel,
  isUnitRecommendedForLevel,
} from './utils/levelSettings';
import {
  getUserGeminiApiKey,
  removeUserGeminiApiKey,
  saveUserGeminiApiKey,
} from './utils/userGemini';
import {
  markOnboardingCompleted,
  shouldShowFirstRunOnboarding,
} from './utils/onboarding';
import { FEEDBACK_FORM_URL } from './utils/feedback';

export default function App() {
  const store = useLearningStore();

  const [navSection, setNavSection] = useState<NavSection>('units');
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [isDailyStoryOpen, setIsDailyStoryOpen] = useState(false);
  const [cachedStories, setCachedStories] = useState<DailyStoryRecord[]>(() => loadDailyStories());
  const [activeSkill, setActiveSkill] = useState<SkillKey>('vocabulary');
  const [savedInitialMode, setSavedInitialMode] = useState<SavedViewMode>('list');
  const [savedModeNonce, setSavedModeNonce] = useState(0);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isPlacementModalOpen, setIsPlacementModalOpen] = useState(false);
  const [unitLevelFilter, setUnitLevelFilter] = useState<'ALL' | CEFRLevel>('ALL');
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [userApiKey, setUserApiKey] = useState<string | null>(() => getUserGeminiApiKey());
  const [isKeyPromptOpen, setIsKeyPromptOpen] = useState(false);
  const [keyPromptHint, setKeyPromptHint] = useState<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [headerAvatarFailed, setHeaderAvatarFailed] = useState(false);
  const [ttsFallbackNotice, setTtsFallbackNotice] = useState<string | null>(null);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState<boolean>(() =>
    shouldShowFirstRunOnboarding()
  );
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const syncBundle = useMemo(
    () => ({
      savedItems: store.savedItems,
      progress: store.progress,
      settings: store.userSettings,
    }),
    [store.savedItems, store.progress, store.userSettings]
  );

  const cloudAuth = useCloudAuthSync({
    bundle: syncBundle,
    syncMeta: store.syncMeta,
    onHydrateFromCloud: store.hydrateFromCloud,
    onUpdateSyncMeta: store.updateSyncMeta,
    onNotify: store.showToast,
  });

  useEffect(() => {
    setHeaderAvatarFailed(false);
    if (!cloudAuth.user) {
      setIsAccountMenuOpen(false);
    }
  }, [cloudAuth.user]);

  useEffect(() => {
    if (!isAccountMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(event.target as Node)) {
        setIsAccountMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isAccountMenuOpen]);

  useEffect(() => {
    return subscribeTtsFallbackNotice(setTtsFallbackNotice);
  }, []);

  const openKeyPromptModal = useCallback((hint?: string) => {
    setKeyPromptHint(hint ?? null);
    setIsKeyPromptOpen(true);
  }, []);

  const handleSaveUserApiKey = (rawKey: string) => {
    const saved = saveUserGeminiApiKey(rawKey);
    setUserApiKey(saved || null);
  };

  const handleRemoveUserApiKey = () => {
    removeUserGeminiApiKey();
    setUserApiKey(null);
  };

  const selectedUnit = LEARNING_UNITS.find((u) => u.id === selectedUnitId) ?? null;

  const navigateTo = (section: NavSection) => {
    stopSpeaking();
    setNavSection(section);
    if (section !== 'units') {
      setSelectedUnitId(null);
      setIsDailyStoryOpen(false);
    }
    if (section === 'saved') {
      setSavedInitialMode('list');
      setSavedModeNonce((n) => n + 1);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openUnit = (unitId: string, skill: SkillKey = 'vocabulary') => {
    stopSpeaking();
    setNavSection('units');
    setIsDailyStoryOpen(false);
    setSelectedUnitId(unitId);
    setActiveSkill(skill);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openDailyStory = () => {
    stopSpeaking();
    setNavSection('units');
    setSelectedUnitId(null);
    setIsDailyStoryOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openSavedFlashcards = () => {
    stopSpeaking();
    setSavedInitialMode('flashcards');
    setSavedModeNonce((n) => n + 1);
    setSelectedUnitId(null);
    setNavSection('saved');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openTodaysReview = () => {
    stopSpeaking();
    setSavedInitialMode('review');
    setSavedModeNonce((n) => n + 1);
    setSelectedUnitId(null);
    setNavSection('saved');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const dailyPct = Math.min(
    100,
    Math.round((store.progress.dailyXp / store.progress.dailyGoal) * 100)
  );

  const currentLevelMeta = CEFR_LEVEL_META[store.learnerLevel];

  const todayKey = getLocalDateKey(new Date());
  const todayTopic = getTopicForDate(todayKey);
  const todayCachedStory = cachedStories.find((s) => s.dateKey === todayKey) ?? null;
  const archivedStoriesCount = cachedStories.filter((s) => s.dateKey !== todayKey).length;

  const dailyStudyPlan = buildDailyStudyPlan({
    studyGoal: store.studyGoal,
    dailyMinutes: store.dailyMinutes,
    learnerLevel: store.learnerLevel,
    units: LEARNING_UNITS,
    skillMeta: SKILL_META,
    progress: store.progress,
    savedItems: store.savedItems,
    dueItems: store.dueItems,
    todayStory: todayCachedStory,
    todayKey,
  });

  const weeklyStudyStrip = buildWeeklyStrip({
    progress: store.progress,
    todayKey,
    todayPlanPct: dailyStudyPlan.progressPct,
  });

  const nextRecommendation = {
    unit: dailyStudyPlan.nextLesson.unit,
    skill:
      SKILL_META.find((s) => s.key === dailyStudyPlan.nextLesson.skillKey) ?? SKILL_META[0],
  };

  // App-load background TTS warmup: warm today's Daily Story (if generated), today's plan lesson's first sentences, and due-review items
  const appWarmupTexts = useMemo(() => {
    const items: string[] = [];

    // 1. Today's Daily Story sentences (if already generated/cached)
    if (todayCachedStory) {
      for (const s of todayCachedStory.sentences) {
        if (s.english) items.push(s.english);
      }
    }

    // 2. Today's study-plan next lesson's first playable sentences
    const nextUnit = dailyStudyPlan.nextLesson.unit;
    const nextSkill = dailyStudyPlan.nextLesson.skillKey;
    if (nextSkill === 'vocabulary') {
      for (const v of nextUnit.vocabulary.slice(0, 8)) {
        items.push(v.english);
        if (v.exampleEn) items.push(v.exampleEn);
      }
    } else if (nextSkill === 'listening') {
      for (const l of nextUnit.listening.slice(0, 10)) {
        items.push(l.english);
      }
    } else if (nextSkill === 'reading') {
      for (const r of nextUnit.reading.sentences.slice(0, 12)) {
        items.push(r.english);
      }
    } else if (nextSkill === 'writing') {
      for (const w of nextUnit.writing.slice(0, 8)) {
        items.push(w.modelAnswerEn);
      }
    } else {
      for (const sp of nextUnit.speaking.slice(0, 10)) {
        items.push(sp.english);
      }
    }

    // 3. Today's due-review items
    for (const due of store.dueItems.slice(0, 20)) {
      if (due.english) items.push(due.english);
    }

    return items;
  }, [
    todayCachedStory,
    dailyStudyPlan.nextLesson.unit,
    dailyStudyPlan.nextLesson.skillKey,
    store.dueItems,
  ]);

  const appWarmupKey = useMemo(() => appWarmupTexts.join('\n'), [appWarmupTexts]);

  useEffect(() => {
    if (!store.geminiTtsEnabled || !userApiKey || !appWarmupKey) return;
    const list = appWarmupKey.split('\n').filter(Boolean);
    if (list.length === 0) return;

    const cancel = prefetchEnglishTtsItems(list, {
      maxItems: 60,
      concurrency: 3,
    });

    return () => {
      cancel();
    };
  }, [store.geminiTtsEnabled, store.geminiTtsVoice, userApiKey, appWarmupKey]);

  const handleFinishOnboarding = (result: {
    level: CEFRLevel;
    studyGoal: typeof store.studyGoal;
    dailyMinutes: typeof store.dailyMinutes;
  }) => {
    markOnboardingCompleted();
    store.completePlanSetup(
      {
        level: result.level,
        studyGoal: result.studyGoal,
        dailyMinutes: result.dailyMinutes,
      },
      true
    );
    setIsOnboardingOpen(false);
    setNavSection('units');
    setSelectedUnitId(null);
    setIsDailyStoryOpen(false);
    store.showToast('أهلاً بك في مسار! خطتك اليومية جاهزة الآن.', 'teal');
  };

  const handleSelectStudyPlanTask = (task: StudyPlanTask) => {
    switch (task.targetSection) {
      case 'review':
        openTodaysReview();
        break;
      case 'unit':
        openUnit(
          task.unitId ?? dailyStudyPlan.nextLesson.unit.id,
          task.skillKey ?? dailyStudyPlan.nextLesson.skillKey
        );
        break;
      case 'story':
        openDailyStory();
        break;
      case 'coach':
        navigateTo('coach');
        break;
      case 'saved':
        navigateTo('saved');
        break;
    }
  };

  const filteredUnits =
    unitLevelFilter === 'ALL'
      ? LEARNING_UNITS
      : LEARNING_UNITS.filter((unit) => getUnitCefrLevel(unit) === unitLevelFilter);

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-clip bg-[#F7F8FA] text-slate-900 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-12">
      {/* Top Bar — Strict 3-Zone Contract with stable height */}
      <header className="sticky top-0 z-30 w-full border-b border-slate-200/80 bg-white/95 backdrop-blur-xs pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-2 sm:gap-4 md:gap-6 px-4 sm:px-6">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            type="button"
            onClick={() => {
              setSelectedUnitId(null);
              setIsDailyStoryOpen(false);
              navigateTo('units');
            }}
            className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-4 rounded"
          >
            مسار
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav
            aria-label="التنقل الرئيسي"
            className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => {
                setSelectedUnitId(null);
                setIsDailyStoryOpen(false);
                navigateTo('units');
              }}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                navSection === 'units'
                  ? 'border-teal-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              الوحدات
            </button>
            <button
              type="button"
              onClick={() => navigateTo('saved')}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                navSection === 'saved'
                  ? 'border-teal-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              المحفوظات ({store.savedItems.length})
            </button>
            <button
              type="button"
              onClick={() => navigateTo('coach')}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                navSection === 'coach'
                  ? 'border-teal-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              مدرب المحادثة
            </button>
            <button
              type="button"
              onClick={() => navigateTo('audio')}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                navSection === 'audio'
                  ? 'border-teal-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              رفع صوت
            </button>
            <button
              type="button"
              onClick={() => navigateTo('practice')}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                navSection === 'practice'
                  ? 'border-teal-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              تدريب سريع
            </button>
            <button
              type="button"
              onClick={() => navigateTo('progress')}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                navSection === 'progress'
                  ? 'border-teal-600 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              تقدمي
            </button>
          </nav>

          {/* Zone 3: Install Prompt + Account/Sync + Settings + Primary CTA */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton variant="header" />

            {cloudAuth.user ? (
              <div ref={accountMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setIsAccountMenuOpen((prev) => !prev)}
                  aria-expanded={isAccountMenuOpen}
                  aria-haspopup="menu"
                  title={getUserDisplayLabel(cloudAuth.user)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 sm:px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-teal-300 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
                >
                  {cloudAuth.user.photoURL && !headerAvatarFailed ? (
                    <img
                      src={cloudAuth.user.photoURL}
                      alt={getUserDisplayLabel(cloudAuth.user)}
                      referrerPolicy="no-referrer"
                      onError={() => setHeaderAvatarFailed(true)}
                      className="h-6 w-6 rounded-full object-cover shrink-0 border border-slate-200"
                    />
                  ) : (
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-700 text-[10px] font-bold text-white">
                      {getUserInitials(cloudAuth.user)}
                    </span>
                  )}
                  <span className="hidden sm:inline max-w-[84px] truncate font-semibold text-slate-800">
                    {getUserDisplayLabel(cloudAuth.user)}
                  </span>
                  {cloudAuth.syncStatus === 'syncing' ? (
                    <Loader2
                      className="w-3.5 h-3.5 animate-spin text-teal-600 shrink-0"
                      aria-label="جارٍ المزامنة"
                    />
                  ) : cloudAuth.syncStatus === 'error' ? (
                    <CloudOff
                      className="w-3.5 h-3.5 text-rose-600 shrink-0"
                      aria-label="تعذّرت المزامنة"
                    />
                  ) : (
                    <Cloud
                      className="w-3.5 h-3.5 text-teal-600 shrink-0"
                      aria-label="تمت المزامنة"
                    />
                  )}
                </button>

                {isAccountMenuOpen && (
                  <div
                    role="menu"
                    className="absolute left-0 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white p-3.5 shadow-lg space-y-3 z-50"
                  >
                    <div className="space-y-0.5 border-b border-slate-100 pb-2.5">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        {getUserDisplayLabel(cloudAuth.user)}
                      </p>
                      {cloudAuth.user.email && (
                        <p dir="ltr" className="text-xs text-slate-500 truncate text-right">
                          {cloudAuth.user.email}
                        </p>
                      )}
                      <div className="pt-1.5 flex items-center gap-1.5 text-xs font-medium">
                        {cloudAuth.syncStatus === 'syncing' ? (
                          <span className="inline-flex items-center gap-1 text-teal-700">
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            <span>جارٍ المزامنة…</span>
                          </span>
                        ) : cloudAuth.syncStatus === 'error' ? (
                          <button
                            type="button"
                            onClick={() => void cloudAuth.retrySyncNow()}
                            className="inline-flex items-center gap-1 text-rose-700 hover:underline cursor-pointer"
                          >
                            <CloudOff className="w-3.5 h-3.5 shrink-0" />
                            <span>تعذّرت المزامنة — إعادة المحاولة</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-teal-700">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>تمت المزامنة</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAccountMenuOpen(false);
                          navigateTo('settings');
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer text-right"
                      >
                        <Settings className="w-4 h-4 text-slate-500 shrink-0" />
                        <span>إعدادات الحساب والمزامنة</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsAccountMenuOpen(false);
                          void cloudAuth.signOut();
                        }}
                        className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer text-right"
                      >
                        <LogOut className="w-4 h-4 shrink-0" />
                        <span>تسجيل الخروج</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsAuthModalOpen(true)}
                aria-label="تسجيل الدخول"
                title="تسجيل الدخول ومزامنة تقدمك"
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-4 h-4 text-teal-700 shrink-0" />
                <span className="hidden sm:inline">تسجيل الدخول</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigateTo('settings')}
              aria-label="الإعدادات"
              title="الإعدادات"
              className={`relative inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                navSection === 'settings'
                  ? 'border-teal-600 bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:text-slate-900'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
              <span className="hidden xl:inline">الإعدادات</span>
              {userApiKey && (
                <span
                  className="h-2 w-2 rounded-full bg-teal-600 shrink-0"
                  title="مفتاح Gemini الخاص مفعّل"
                  aria-hidden="true"
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-600 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>إضافة كلمة</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container — Single consistent width & padding across all views */}
      <main className="mx-auto w-full max-w-6xl min-w-0 px-4 sm:px-6 pt-6 sm:pt-10">
        {navSection === 'units' && selectedUnit ? (
          <LessonWorkspace
            unit={selectedUnit}
            activeSkill={activeSkill}
            onSelectSkill={(skill) => {
              stopSpeaking();
              setActiveSkill(skill);
            }}
            onBackToUnits={() => {
              stopSpeaking();
              setSelectedUnitId(null);
            }}
            completedSkills={store.progress.completedSkills[selectedUnit.id] ?? []}
            isItemSaved={store.isItemSaved}
            onToggleSave={store.toggleSaveItem}
            onAwardXp={store.awardXp}
            onMarkSkillCompleted={store.markSkillCompleted}
          />
        ) : navSection === 'units' && isDailyStoryOpen ? (
          <DailyStoryView
            learnerLevel={store.learnerLevel}
            userApiKey={userApiKey}
            onRequestApiKey={openKeyPromptModal}
            dueItems={store.dueItems}
            completedExerciseIds={store.progress.completedExerciseIds}
            isItemSaved={store.isItemSaved}
            onToggleSave={store.toggleSaveItem}
            onSaveItemsBatch={store.saveItemsBatch}
            onAwardXp={store.awardXp}
            onBackToUnits={() => {
              stopSpeaking();
              setIsDailyStoryOpen(false);
            }}
            onOpenSettings={() => navigateTo('settings')}
            onStoriesUpdated={setCachedStories}
          />
        ) : navSection === 'units' ? (
          <div className="space-y-10">
            {/* Hero & Gamified Daily Progress Strip */}
            <section className="grid gap-6 lg:grid-cols-12 items-stretch">
              <div className="lg:col-span-7 min-w-0 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 sm:p-8 space-y-6">
                <div className="space-y-3 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-medium text-slate-500">
                      مسار تعلم الإنجليزية (A1–B2)
                      <span className="mx-2 text-slate-300">·</span>
                      مستواك الحالي:{' '}
                      <span className="font-bold text-teal-800">
                        {store.learnerLevel} ({currentLevelMeta.labelAr})
                      </span>
                    </p>
                    <button
                      type="button"
                      onClick={() => setIsPlacementModalOpen(true)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>تحديد أو تغيير المستوى</span>
                    </button>
                  </div>
                  <h1 className="text-2xl sm:text-4xl font-bold leading-tight text-slate-900 text-balance">
                    تدرّب على الإنجليزية اليومية والمهنية عبر الاستماع، القراءة، الكتابة، والمحادثة.
                  </h1>
                  <p className="text-sm sm:text-base leading-relaxed text-slate-600 max-w-2xl">
                    {currentLevelMeta.recommendationNoteAr}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      openUnit(nextRecommendation.unit.id, nextRecommendation.skill.key)
                    }
                    className="inline-flex min-h-12 max-w-full items-center gap-2 rounded-xl bg-teal-600 px-5 sm:px-6 py-2.5 text-right text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
                  >
                    <span className="min-w-0 break-safe">
                      مقترح لمستواك ({store.learnerLevel}): {nextRecommendation.unit.titleAr} (
                      {nextRecommendation.skill.labelAr})
                    </span>
                    <ArrowLeft className="w-4 h-4 shrink-0" />
                  </button>

                  {store.learnerLevel === 'B2' && (
                    <button
                      type="button"
                      onClick={() => navigateTo('coach')}
                      className="inline-flex min-h-12 max-w-full items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 sm:px-5 py-2.5 text-sm font-semibold text-indigo-900 hover:bg-indigo-100/80 transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-4 h-4 text-indigo-700 shrink-0" />
                      <span>مدرب المحادثة (B2)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={store.dueItems.length > 0 ? openTodaysReview : openSavedFlashcards}
                    className="inline-flex min-h-12 max-w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 sm:px-5 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer tabular-nums"
                  >
                    {store.dueItems.length > 0 ? (
                      <>
                        <CalendarClock className="w-4 h-4 text-teal-700 shrink-0" />
                        <span>مراجعة اليوم ({store.dueItems.length})</span>
                      </>
                    ) : (
                      <>
                        <Bookmark className="w-4 h-4 text-teal-700 shrink-0" />
                        <span>مراجعة محفوظاتي ({store.savedItems.length})</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Gamified Progress Card */}
              <div className="lg:col-span-5 min-w-0 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 space-y-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">ملخص تقدمك اليوم</h2>
                  <button
                    type="button"
                    onClick={() => navigateTo('progress')}
                    className="text-xs font-medium text-teal-700 hover:underline underline-offset-4 cursor-pointer"
                  >
                    التفاصيل
                  </button>
                </div>

                {/* Daily Goal Bar */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                      <Target className="w-4 h-4 text-teal-700" />
                      الهدف اليومي
                    </span>
                    <span>
                      {store.progress.dailyXp} / {store.progress.dailyGoal} XP ({dailyPct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-teal-600 transition-all duration-300"
                      style={{ width: `${dailyPct}%` }}
                    />
                  </div>
                </div>

                {/* 3 Compact Unboxed Stats separated by hairline dividers */}
                <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-100 border-t border-slate-100 pt-4">
                  <div className="pl-3 space-y-1">
                    <p className="text-xs text-slate-500 flex items-center gap-1">
                      <Flame className="w-3.5 h-3.5 text-amber-600" />
                      <span>السلسلة</span>
                    </p>
                    <p className="text-xl font-bold text-slate-900 tabular-nums">
                      {store.progress.streak} يوم
                    </p>
                  </div>

                  <div className="px-3 space-y-1">
                    <p className="text-xs text-slate-500 flex items-center gap-1">
                      <Trophy className="w-3.5 h-3.5 text-teal-700" />
                      <span>النقاط</span>
                    </p>
                    <p className="text-xl font-bold text-slate-900 tabular-nums">
                      {store.progress.totalXp} XP
                    </p>
                  </div>

                  <div className="pr-3 space-y-1">
                    <p className="text-xs text-slate-500 flex items-center gap-1">
                      <Bookmark className="w-3.5 h-3.5 text-teal-700" />
                      <span>المحفوظات</span>
                    </p>
                    <p className="text-xl font-bold text-slate-900 tabular-nums">
                      {store.savedItems.length}
                    </p>
                  </div>
                </div>

                {/* Today's Spaced Repetition Review Row */}
                <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-4">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                      <span>مراجعة اليوم</span>
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums truncate">
                      {store.dueItems.length > 0
                        ? `${store.dueItems.length} عنصر مستحق للمراجعة الآن`
                        : 'أنهيت مراجعة اليوم بالكامل'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openTodaysReview}
                    className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      store.dueItems.length > 0
                        ? 'bg-teal-600 text-white hover:bg-teal-700'
                        : 'border border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-800'
                    }`}
                  >
                    <span>
                      {store.dueItems.length > 0
                        ? `ابدأ المراجعة (${store.dueItems.length})`
                        : 'عرض الجدول'}
                    </span>
                  </button>
                </div>
              </div>
            </section>

            {/* Personal Study Plan («خطتي اليوم» + First-run setup + Weekly 7-day strip) */}
            <StudyPlanSection
              plan={dailyStudyPlan}
              weeklyStrip={weeklyStudyStrip}
              planSetupCompleted={store.planSetupCompleted}
              studyGoal={store.studyGoal}
              dailyMinutes={store.dailyMinutes}
              learnerLevel={store.learnerLevel}
              onCompletePlanSetup={store.completePlanSetup}
              onOpenSettings={() => navigateTo('settings')}
              onOpenPlacementTest={() => setIsPlacementModalOpen(true)}
              onSelectTask={handleSelectStudyPlanTask}
            />

            {/* Daily Story («📖 قصة اليوم») Card inside Units section */}
            <section className="rounded-2xl border border-teal-200/90 bg-white p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
                  <BookOpen className="w-6 h-6" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
                    <span className="font-bold text-teal-800">📖 قصة اليوم</span>
                    <span className="text-slate-300">·</span>
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${
                        CEFR_LEVEL_META[todayCachedStory?.level ?? store.learnerLevel].badgeClass
                      }`}
                    >
                      {todayCachedStory?.level ?? store.learnerLevel}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span>{todayCachedStory?.topicAr ?? todayTopic.topicAr}</span>
                    {archivedStoriesCount > 0 && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="tabular-nums">الأرشيف: {archivedStoriesCount}</span>
                      </>
                    )}
                  </div>

                  {todayCachedStory ? (
                    <>
                      <h2 className="text-lg sm:text-xl font-bold text-slate-900 break-safe">
                        {todayCachedStory.titleAr}
                      </h2>
                      <p dir="ltr" className="font-en text-left sm:text-right text-xs text-slate-500 break-safe">
                        {todayCachedStory.titleEn} · {todayCachedStory.wordCount} words
                      </p>
                    </>
                  ) : (
                    <>
                      <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                        قصة إنجليزية قصيرة مخصّصة لمستواك ({store.learnerLevel})
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        قصة جديدة كل يوم (120–180 كلمة) بالصوت لكل جملة وترجمة عربية وكلمات مهمة جاهزة للحفظ، مع دمج كلمات من مراجعتك اليومية.
                      </p>
                    </>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={openDailyStory}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>
                  {todayCachedStory?.completedAt
                    ? 'إعادة قراءة قصة اليوم'
                    : 'اقرأ قصة اليوم'}
                </span>
                <ArrowLeft className="w-4 h-4 shrink-0" />
              </button>
            </section>

            {/* Learning Units Grid */}
            <section className="space-y-5">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900">الوحدات التعليمية</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    اثنتا عشرة وحدة متكاملة تغطي المستويات من A1 إلى B2 في المفردات، الاستماع، القراءة، الكتابة، والمحادثة.
                  </p>
                </div>

                {/* Interactive CEFR Level Filter */}
                <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setUnitLevelFilter('ALL')}
                    className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      unitLevelFilter === 'ALL'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    الكل ({LEARNING_UNITS.length})
                  </button>
                  {CEFR_LEVELS.map((lvl) => {
                    const count = LEARNING_UNITS.filter((u) => getUnitCefrLevel(u) === lvl).length;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setUnitLevelFilter(lvl)}
                        className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                          unitLevelFilter === lvl
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lvl} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-6 md:grid-cols-2">
                {filteredUnits.map((unit) => {
                  const doneSkills = store.progress.completedSkills[unit.id] ?? [];
                  const pct = Math.round((doneSkills.length / SKILL_META.length) * 100);
                  const imgFailed = failedImages[unit.id];
                  const unitCefr = getUnitCefrLevel(unit);
                  const unitCefrMeta = CEFR_LEVEL_META[unitCefr];
                  const isRecommended = isUnitRecommendedForLevel(unit.id, store.learnerLevel);

                  return (
                    <article
                      key={unit.id}
                      className={`group min-w-0 flex flex-col overflow-hidden rounded-2xl border bg-white transition-colors hover:border-teal-300 ${
                        isRecommended ? 'border-teal-300/90' : 'border-slate-200'
                      }`}
                    >
                      {/* Cover Artwork */}
                      <div className="relative aspect-[16/9] w-full overflow-hidden bg-slate-100">
                        {!imgFailed ? (
                          <img
                            src={unit.imageUrl}
                            alt={`رسم توضيحي لوحدة ${unit.titleAr}`}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImages((prev) => ({ ...prev, [unit.id]: true }))
                            }
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-teal-50 to-slate-100 p-6 text-center">
                            <BookOpen className="h-8 w-8 text-teal-700 mb-2" />
                            <span className="font-en text-sm font-semibold text-slate-700">
                              {unit.titleEn}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Card Body */}
                      <div className="flex flex-1 flex-col justify-between p-6 space-y-5">
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 tabular-nums">
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold ${unitCefrMeta.badgeClass}`}
                              >
                                {unitCefr}
                              </span>
                              <span>الوحدة {unit.number}</span>
                              <span className="text-slate-300">·</span>
                              <span>{unit.estimatedMinutes} دقيقة</span>
                              <span className="text-slate-300">·</span>
                              <span>{unit.vocabulary.length} مفردات</span>
                            </div>
                            {isRecommended && (
                              <span className="text-xs font-semibold text-teal-700 whitespace-nowrap">
                                مقترح لمستواك
                              </span>
                            )}
                          </div>

                          <div>
                            <h3 className="text-xl font-bold text-slate-900">{unit.titleAr}</h3>
                            <p className="font-en text-xs font-medium text-slate-500 text-left sm:text-right mt-0.5">
                              {unit.titleEn}
                            </p>
                          </div>

                          <p className="text-sm leading-relaxed text-slate-600">
                            {unit.descriptionAr}
                          </p>
                        </div>

                        <div className="space-y-4 pt-2 border-t border-slate-100">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                              <span>التقدم في الوحدة</span>
                              <span>
                                {doneSkills.length} / {SKILL_META.length} مهارات ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-teal-600 transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => openUnit(unit.id, 'vocabulary')}
                              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <span>
                                {doneSkills.length > 0 ? 'متابعة الوحدة' : 'ابدأ الوحدة'}
                              </span>
                              <ArrowLeft className="w-4 h-4" />
                            </button>

                            <div className="flex items-center gap-3 text-xs text-slate-500">
                              <button
                                type="button"
                                onClick={() => openUnit(unit.id, 'listening')}
                                className="hover:text-teal-700 transition-colors cursor-pointer"
                              >
                                استماع
                              </button>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => openUnit(unit.id, 'reading')}
                                className="hover:text-teal-700 transition-colors cursor-pointer"
                              >
                                قراءة
                              </button>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => openUnit(unit.id, 'speaking')}
                                className="hover:text-teal-700 transition-colors cursor-pointer"
                              >
                                محادثة
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            {/* Subtle Home Footer Feedback Link */}
            <footer className="pt-2 pb-4 text-center">
              <a
                href={FEEDBACK_FORM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-teal-700 transition-colors"
              >
                <span>💬 إرسال ملاحظة أو الإبلاغ عن مشكلة</span>
              </a>
            </footer>
          </div>
        ) : navSection === 'saved' ? (
          <SavedCollectionView
            key={`${savedInitialMode}-${savedModeNonce}`}
            items={store.savedItems}
            dueItems={store.dueItems}
            onRemoveItem={store.removeSavedItem}
            onReviewItem={store.reviewSavedItem}
            onOpenAddModal={() => setIsAddModalOpen(true)}
            onAwardXp={store.awardXp}
            initialMode={savedInitialMode}
          />
        ) : navSection === 'coach' ? (
          <ConversationCoachView
            learnerLevel={store.learnerLevel}
            userApiKey={userApiKey}
            onRequestApiKey={openKeyPromptModal}
            isItemSaved={store.isItemSaved}
            onToggleSave={store.toggleSaveItem}
            onAwardXp={store.awardXp}
            onOpenSaved={() => navigateTo('saved')}
            onOpenSettings={() => navigateTo('settings')}
          />
        ) : navSection === 'audio' ? (
          <AudioTranscriptView
            userApiKey={userApiKey}
            onRequestApiKey={openKeyPromptModal}
            isItemSaved={store.isItemSaved}
            onToggleSave={store.toggleSaveItem}
            onAwardXp={store.awardXp}
            onOpenSettings={() => navigateTo('settings')}
          />
        ) : navSection === 'practice' ? (
          <QuickPracticeView
            savedItems={store.savedItems}
            dueCount={store.dueItems.length}
            isItemSaved={store.isItemSaved}
            onToggleSave={store.toggleSaveItem}
            onAwardXp={store.awardXp}
            onOpenSavedFlashcards={openSavedFlashcards}
            onOpenTodaysReview={openTodaysReview}
          />
        ) : navSection === 'settings' ? (
          <SettingsView
            learnerLevel={store.learnerLevel}
            studyGoal={store.studyGoal}
            dailyMinutes={store.dailyMinutes}
            geminiTtsEnabled={store.geminiTtsEnabled}
            geminiTtsVoice={store.geminiTtsVoice}
            placementResult={store.placementResult}
            onSelectLearnerLevel={(lvl) => store.setLearnerLevel(lvl)}
            onSelectStudyGoal={(goal) => store.setStudyGoal(goal)}
            onSelectDailyMinutes={(mins) => store.setDailyMinutes(mins)}
            onToggleGeminiTts={(enabled) => store.setGeminiTtsEnabled(enabled)}
            onSelectGeminiTtsVoice={(voice) => store.setGeminiTtsVoice(voice)}
            onOpenPlacementTest={() => setIsPlacementModalOpen(true)}
            userApiKey={userApiKey}
            onSaveUserApiKey={handleSaveUserApiKey}
            onRemoveUserApiKey={handleRemoveUserApiKey}
            onOpenKeyPromptSheet={() =>
              openKeyPromptModal(
                'أضف مفتاح Gemini المجاني الخاص بك لتفعيل جميع مميزات الذكاء الاصطناعي وصوت Gemini شبه البشري.'
              )
            }
            authUser={cloudAuth.user}
            syncStatus={cloudAuth.syncStatus}
            lastSyncedAt={cloudAuth.lastSyncedAt}
            syncErrorAr={cloudAuth.syncErrorAr}
            onOpenAuthModal={() => setIsAuthModalOpen(true)}
            onSignOut={cloudAuth.signOut}
            onRetrySyncNow={cloudAuth.retrySyncNow}
            onDeleteCloudData={cloudAuth.deleteMyCloudData}
          />
        ) : (
          <ProgressView
            progress={store.progress}
            savedCount={store.savedItems.length}
            dueCount={store.dueItems.length}
            onSetDailyGoal={store.setDailyGoal}
            onOpenUnitSkill={openUnit}
            onOpenTodaysReview={openTodaysReview}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation (stable height + safe-area inset) */}
      <nav
        aria-label="التنقل على الهاتف"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 w-full border-t border-slate-200 bg-white/95 backdrop-blur-xs pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid h-14 w-full grid-cols-6">
          <button
            type="button"
            onClick={() => {
              setSelectedUnitId(null);
              setIsDailyStoryOpen(false);
              navigateTo('units');
            }}
            className={`min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              navSection === 'units' ? 'text-teal-700 font-semibold' : 'text-slate-500'
            }`}
          >
            <BookOpen className="w-4 h-4 shrink-0" />
            <span className="max-w-full truncate">الوحدات</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('saved')}
            className={`min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer tabular-nums ${
              navSection === 'saved' ? 'text-teal-700 font-semibold' : 'text-slate-500'
            }`}
          >
            <Bookmark className="w-4 h-4 shrink-0" />
            <span className="max-w-full truncate">المحفوظات</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('coach')}
            className={`min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              navSection === 'coach' ? 'text-teal-700 font-semibold' : 'text-slate-500'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span className="max-w-full truncate">المحادثة</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('audio')}
            className={`min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              navSection === 'audio' ? 'text-teal-700 font-semibold' : 'text-slate-500'
            }`}
          >
            <FileAudio className="w-4 h-4 shrink-0" />
            <span className="max-w-full truncate">رفع صوت</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('practice')}
            className={`min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              navSection === 'practice' ? 'text-teal-700 font-semibold' : 'text-slate-500'
            }`}
          >
            <Zap className="w-4 h-4 shrink-0" />
            <span className="max-w-full truncate">تدريب</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('progress')}
            className={`min-w-0 px-0.5 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              navSection === 'progress' ? 'text-teal-700 font-semibold' : 'text-slate-500'
            }`}
          >
            <Trophy className="w-4 h-4 shrink-0" />
            <span className="max-w-full truncate">تقدمي</span>
          </button>
        </div>
      </nav>

      {/* Add Custom Word/Sentence Modal */}
      <AddCustomItemModal
        isOpen={isAddModalOpen}
        learnerLevel={store.learnerLevel}
        userApiKey={userApiKey}
        onRequestApiKey={openKeyPromptModal}
        onClose={() => setIsAddModalOpen(false)}
        onAdd={store.addCustomItem}
      />

      {/* First-Run Guided Onboarding (brand-new visitors only) */}
      <OnboardingModal
        isOpen={isOnboardingOpen}
        currentLevel={store.learnerLevel}
        currentStudyGoal={store.studyGoal}
        currentDailyMinutes={store.dailyMinutes}
        placementResult={store.placementResult}
        userApiKey={userApiKey}
        onOpenPlacementTest={() => setIsPlacementModalOpen(true)}
        onSaveUserApiKey={handleSaveUserApiKey}
        onFinish={handleFinishOnboarding}
      />

      {/* Placement Test & Level Selection Modal */}
      <PlacementTestModal
        isOpen={isPlacementModalOpen}
        currentLevel={store.learnerLevel}
        onClose={() => setIsPlacementModalOpen(false)}
        onSelectManualLevel={(lvl) => store.setLearnerLevel(lvl)}
        onCompletePlacement={(res, appliedLevel) => store.savePlacementResult(res, appliedLevel)}
      />

      {/* BYOK Personal Gemini API Key Setup Sheet */}
      <GeminiKeyPromptModal
        isOpen={isKeyPromptOpen}
        initialKey={userApiKey}
        contextHintAr={keyPromptHint}
        onClose={() => setIsKeyPromptOpen(false)}
        onSaveKey={(rawKey) => {
          handleSaveUserApiKey(rawKey);
          setIsKeyPromptOpen(false);
        }}
      />

      {/* Google & Email/Password Auth Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onSignInGoogle={cloudAuth.signInGoogle}
        onSignInEmail={cloudAuth.signInWithEmailPassword}
        onCreateAccount={cloudAuth.createAccountWithEmailPassword}
      />

      {/* Subtle Offline Indicator */}
      <OfflineBanner />

      {/* Subtle Temporary Device-Voice Fallback Notice */}
      {ttsFallbackNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-28 md:bottom-20 left-4 right-4 md:right-auto md:left-6 z-40 flex justify-center md:justify-start pointer-events-none"
        >
          <div className="pointer-events-auto inline-flex max-w-md items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/95 px-4 py-2.5 text-xs sm:text-sm font-medium text-amber-950 shadow-md backdrop-blur-xs">
            <Volume2 className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="leading-snug">{ttsFallbackNotice}</span>
            <button
              type="button"
              onClick={dismissTtsFallbackNotice}
              aria-label="إغلاق التنبيه"
              className="mr-1 rounded-lg p-1 text-amber-700 hover:bg-amber-100 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Subtle Toast Notification */}
      {store.toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 md:bottom-6 left-4 right-4 md:right-auto md:left-6 z-40 flex justify-center md:justify-start pointer-events-none"
        >
          <div
            className={`pointer-events-auto inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium shadow-lg ${
              store.toast.tone === 'amber'
                ? 'border-amber-200 bg-amber-50 text-amber-950'
                : store.toast.tone === 'teal'
                  ? 'border-teal-200 bg-teal-900 text-white'
                  : 'border-slate-200 bg-slate-900 text-white'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{store.toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}

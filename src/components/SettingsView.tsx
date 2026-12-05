import { FormEvent, useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  CalendarCheck2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  ExternalLink,
  GraduationCap,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  MessageSquarePlus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Target,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  CEFRLevel,
  DailyStudyMinutes,
  GeminiTtsVoice,
  PlacementTestResult,
  StudyGoal,
} from '../types/learning';
import {
  CEFR_LEVELS,
  CEFR_LEVEL_META,
  DAILY_MINUTES_OPTIONS,
  GEMINI_TTS_VOICES,
  GEMINI_TTS_VOICE_META,
  STUDY_GOALS,
  STUDY_GOAL_META,
} from '../utils/levelSettings';
import { getLastVerifiedTtsModel, speakEnglish, stopSpeaking } from '../utils/speech';
import { maskApiKey } from '../utils/userGemini';
import { SyncStatus } from '../utils/cloudSync';
import { getUserDisplayLabel, getUserInitials } from '../utils/firebase';
import { FEEDBACK_FORM_URL } from '../utils/feedback';
import { PWAInstallButton } from './PWAInstallControls';

interface SettingsViewProps {
  learnerLevel: CEFRLevel;
  studyGoal: StudyGoal;
  dailyMinutes: DailyStudyMinutes;
  geminiTtsEnabled: boolean;
  geminiTtsVoice: GeminiTtsVoice;
  placementResult: PlacementTestResult | null;
  onSelectLearnerLevel: (level: CEFRLevel) => void;
  onSelectStudyGoal: (goal: StudyGoal) => void;
  onSelectDailyMinutes: (minutes: DailyStudyMinutes) => void;
  onToggleGeminiTts: (enabled: boolean) => void;
  onSelectGeminiTtsVoice: (voice: GeminiTtsVoice) => void;
  onOpenPlacementTest: () => void;
  userApiKey: string | null;
  onSaveUserApiKey: (key: string) => void;
  onRemoveUserApiKey: () => void;
  onOpenKeyPromptSheet: () => void;
  authUser: User | null;
  syncStatus: SyncStatus;
  lastSyncedAt: number | null;
  syncErrorAr: string | null;
  onOpenAuthModal: () => void;
  onSignOut: () => Promise<void>;
  onRetrySyncNow: () => Promise<void>;
  onDeleteCloudData: () => Promise<boolean>;
}

export function SettingsView({
  learnerLevel,
  studyGoal,
  dailyMinutes,
  geminiTtsEnabled,
  geminiTtsVoice,
  placementResult,
  onSelectLearnerLevel,
  onSelectStudyGoal,
  onSelectDailyMinutes,
  onToggleGeminiTts,
  onSelectGeminiTtsVoice,
  onOpenPlacementTest,
  userApiKey,
  onSaveUserApiKey,
  onRemoveUserApiKey,
  onOpenKeyPromptSheet,
  authUser,
  syncStatus,
  lastSyncedAt,
  syncErrorAr,
  onOpenAuthModal,
  onSignOut,
  onRetrySyncNow,
  onDeleteCloudData,
}: SettingsViewProps) {
  const [draftKey, setDraftKey] = useState<string>(userApiKey ?? '');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [previewVoice, setPreviewVoice] = useState<GeminiTtsVoice | null>(null);
  const [previewLoadingVoice, setPreviewLoadingVoice] = useState<GeminiTtsVoice | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [confirmDeleteCloud, setConfirmDeleteCloud] = useState(false);
  const [isDeletingCloud, setIsDeletingCloud] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'teal' | 'slate' | 'amber' } | null>(
    null
  );

  useEffect(() => {
    setAvatarFailed(false);
    setConfirmDeleteCloud(false);
  }, [authUser?.uid]);

  // Sync draft when userApiKey changes externally
  useEffect(() => {
    setDraftKey(userApiKey ?? '');
  }, [userApiKey]);

  const [verifiedTtsModel, setVerifiedTtsModel] = useState<string | null>(() =>
    getLastVerifiedTtsModel()
  );

  const isUsingPersonalKey = Boolean(userApiKey);
  const currentMeta = CEFR_LEVEL_META[learnerLevel];
  const currentGoalMeta = STUDY_GOAL_META[studyGoal];
  const currentVoiceMeta = GEMINI_TTS_VOICE_META[geminiTtsVoice];
  const lastVerifiedTtsModel = verifiedTtsModel ?? getLastVerifiedTtsModel();

  const handlePreviewVoice = (voiceId: GeminiTtsVoice) => {
    if (previewVoice === voiceId || previewLoadingVoice === voiceId) {
      stopSpeaking();
      setPreviewVoice(null);
      setPreviewLoadingVoice(null);
      return;
    }

    onSelectGeminiTtsVoice(voiceId);

    if (!userApiKey) {
      onOpenKeyPromptSheet();
      return;
    }

    speakEnglish("Hello! Welcome to Masar. Let's practice English together.", {
      voice: voiceId,
      forceGemini: true,
      onLoadingChange: (loading) => setPreviewLoadingVoice(loading ? voiceId : null),
      onStart: () => {
        setPreviewLoadingVoice(null);
        setPreviewVoice(voiceId);
        setVerifiedTtsModel(getLastVerifiedTtsModel());
      },
      onEnd: () => {
        setPreviewLoadingVoice(null);
        setPreviewVoice(null);
        setVerifiedTtsModel(getLastVerifiedTtsModel());
      },
      onError: () => {
        setPreviewLoadingVoice(null);
        setPreviewVoice(null);
      },
    });
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draftKey.trim();
    if (!cleaned) {
      setFeedback({
        text: 'يرجى لصق مفتاح Gemini API أولاً قبل الضغط على حفظ.',
        tone: 'amber',
      });
      return;
    }
    onSaveUserApiKey(cleaned);
    setDraftKey(cleaned);
    setFeedback({
      text: 'تم حفظ مفتاحك الخاص محلياً في المتصفح. جميع مميزات الذكاء الاصطناعي وصوت Gemini أصبحت مفعّلة.',
      tone: 'teal',
    });
  };

  const handleRemove = () => {
    onRemoveUserApiKey();
    setDraftKey('');
    setShowKey(false);
    setFeedback({
      text: 'تم مسح مفتاحك الخاص. تستمر الوحدات والمراجعة بصوت الجهاز، ويمكنك إضافة مفتاحك في أي وقت لتفعيل مميزات الذكاء الاصطناعي.',
      tone: 'slate',
    });
  };

  const lastSyncedLabel = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString('ar-EG', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Section 0: Account & Firebase Cloud Sync */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <p className="text-xs font-medium text-teal-700">الإعدادات</p>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">
              الحساب والمزامنة السحابية
            </h1>
            <p className="text-sm leading-relaxed text-slate-600">
              {authUser
                ? 'بياناتك التعليمية تتزامن تلقائياً مع حسابك لتكمل من أي جهاز.'
                : 'التطبيق يعمل بالكامل في الوضع المحلي بدون حساب. سجّل الدخول اختيارياً لمزامنة محفوظاتك وتقدمك عبر أجهزتك.'}
            </p>
          </div>
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
            <Cloud className="w-6 h-6" />
          </div>
        </div>

        {authUser ? (
          <div className="space-y-4">
            {/* Signed-in User Card + Sync Status */}
            <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {authUser.photoURL && !avatarFailed ? (
                  <img
                    src={authUser.photoURL}
                    alt={getUserDisplayLabel(authUser)}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="h-12 w-12 rounded-full border border-teal-200 object-cover shrink-0 bg-white"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-teal-700 text-sm font-bold text-white">
                    {getUserInitials(authUser)}
                  </div>
                )}

                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm sm:text-base font-bold text-slate-900 truncate">
                    {getUserDisplayLabel(authUser)}
                  </p>
                  {authUser.email && (
                    <p dir="ltr" className="text-xs text-slate-600 truncate text-right">
                      {authUser.email}
                    </p>
                  )}
                </div>
              </div>

              {/* Sync Status Indicator */}
              <div className="flex items-center gap-2 shrink-0">
                {syncStatus === 'syncing' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>جارٍ المزامنة…</span>
                  </span>
                ) : syncStatus === 'error' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800">
                    <CloudOff className="w-3.5 h-3.5 shrink-0" />
                    <span>تعذّرت المزامنة</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span>
                      تمت المزامنة{lastSyncedLabel ? ` (${lastSyncedLabel})` : ''}
                    </span>
                  </span>
                )}
              </div>
            </div>

            {syncStatus === 'error' && syncErrorAr && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900"
              >
                {syncErrorAr}
              </div>
            )}

            {/* Account Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={syncStatus === 'syncing'}
                  onClick={() => void onRetrySyncNow()}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>{syncStatus === 'error' ? 'إعادة المزامنة' : 'مزامنة الآن'}</span>
                </button>

                <button
                  type="button"
                  disabled={isSigningOut}
                  onClick={() => {
                    setIsSigningOut(true);
                    void onSignOut().finally(() => setIsSigningOut(false));
                  }}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-800 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isSigningOut ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <LogOut className="w-4 h-4 shrink-0" />
                  )}
                  <span>تسجيل الخروج</span>
                </button>
              </div>

              {!confirmDeleteCloud && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCloud(true)}
                  className="text-xs font-medium text-rose-700 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  حذف بيانات السحابة
                </button>
              )}
            </div>

            {confirmDeleteCloud && (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-3">
                <p className="text-xs sm:text-sm leading-relaxed text-rose-950 font-medium">
                  هل تريد حذف نسختك المحفوظة في السحابة وتسجيل الخروج؟ ستبقى بياناتك المحلية على هذا
                  الجهاز كما هي بدون تغيير.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isDeletingCloud}
                    onClick={() => {
                      setIsDeletingCloud(true);
                      void onDeleteCloudData().finally(() => {
                        setIsDeletingCloud(false);
                        setConfirmDeleteCloud(false);
                      });
                    }}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-rose-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {isDeletingCloud ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>تأكيد حذف بيانات السحابة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCloud(false)}
                    className="inline-flex min-h-9 items-center rounded-lg border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900">الوضع المحلي مفعّل</p>
              <p className="text-xs leading-relaxed text-slate-600">
                سجّل الدخول بحساب Google أو بالبريد الإلكتروني لدمج بياناتك الحالية ورفعها بأمان إلى
                السحابة دون فقدان أي عنصر.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              <span>تسجيل الدخول</span>
            </button>
          </div>
        )}

        {/* Short Arabic Cloud Privacy Note */}
        <div className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4 flex items-start gap-3 text-xs sm:text-sm leading-relaxed text-slate-600">
          <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <p>
            <span className="font-bold text-slate-900">خصوصية السحابة: </span>
            عند تسجيل الدخول يُحفظ في حسابك الخاص على Firebase فقط: البريد الإلكتروني، الاسم،
            محفوظاتك وجدول المراجعة، نقاط الخبرة والتقدم، وإعدادات المستوى والخطة والصوت.{' '}
            <span className="font-semibold text-slate-800">
              مفتاح Gemini API الخاص بك لا يغادر جهازك أبداً ولا يُخزَّن في السحابة.
            </span>
          </p>
        </div>
      </section>

      {/* Section 1: Personal Study Plan (Goal + Daily Minutes) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
              خطتي الدراسية
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              اختر هدفك ووقتك اليومي لتحديث قائمة «خطتي اليوم» على الشاشة الرئيسية فوراً بما يناسب
              جدولك.
            </p>
          </div>
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
            <CalendarCheck2 className="w-6 h-6" />
          </div>
        </div>

        {/* Study Goal Picker */}
        <div className="space-y-3">
          <p className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Target className="w-4 h-4 text-teal-700 shrink-0" />
            <span>هدفك من التعلم</span>
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {STUDY_GOALS.map((goalId) => {
              const meta = STUDY_GOAL_META[goalId];
              const isSelected = studyGoal === goalId;
              return (
                <button
                  key={goalId}
                  type="button"
                  onClick={() => onSelectStudyGoal(goalId)}
                  aria-pressed={isSelected}
                  className={`rounded-xl border p-4 text-right transition-colors cursor-pointer space-y-1.5 ${
                    isSelected
                      ? 'border-teal-600 bg-teal-50/70'
                      : 'border-slate-200 bg-white hover:border-teal-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">{meta.labelAr}</span>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />}
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">{meta.shortDescAr}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Daily Study Minutes Picker */}
        <div className="space-y-3 border-t border-slate-100 pt-5">
          <p className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-teal-700 shrink-0" />
            <span>الوقت اليومي المخصّص للدراسة</span>
          </p>
          <div className="grid grid-cols-3 gap-3">
            {DAILY_MINUTES_OPTIONS.map((mins) => {
              const isSelected = dailyMinutes === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  onClick={() => onSelectDailyMinutes(mins)}
                  aria-pressed={isSelected}
                  className={`min-h-12 rounded-xl border px-3 py-3 text-center transition-colors cursor-pointer tabular-nums flex flex-col items-center justify-center gap-0.5 ${
                    isSelected
                      ? 'border-teal-600 bg-teal-50/70 text-teal-950'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:bg-slate-50/60'
                  }`}
                >
                  <span className="text-base font-bold">{mins} دقيقة</span>
                  <span className="text-[11px] text-slate-500">
                    {mins === 15 ? 'خفيفة وسريعة' : mins === 30 ? 'متوازنة يومياً' : 'مكثّفة'}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            خطتك النشطة الآن: <span className="font-bold text-slate-900">{currentGoalMeta.labelAr}</span>{' '}
            · <span className="font-bold text-slate-900 tabular-nums">{dailyMinutes} دقيقة يومياً</span>{' '}
            · مستوى <span className="font-bold text-slate-900">{learnerLevel}</span>.
          </p>
        </div>
      </section>

      {/* Section 2: Learner English Level (CEFR A1–B2) + Placement Test */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
              مستوى اللغة الإنجليزية (CEFR)
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              اختر مستواك من A1 إلى B2 ليضبط التطبيق تلقائياً توصيات الوحدات، وقصة اليوم، وصعوبة
              «مدرب المحادثة»، وأمثلة «الملء التلقائي» بما يناسبك.
            </p>
          </div>
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
            <GraduationCap className="w-6 h-6" />
          </div>
        </div>

        {/* Interactive Level Selector (A1 / A2 / B1 / B2) */}
        <div className="grid gap-3 sm:grid-cols-2">
          {CEFR_LEVELS.map((lvl) => {
            const meta = CEFR_LEVEL_META[lvl];
            const isSelected = learnerLevel === lvl;
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => onSelectLearnerLevel(lvl)}
                aria-pressed={isSelected}
                className={`rounded-xl border p-4 text-right transition-colors cursor-pointer space-y-1.5 ${
                  isSelected
                    ? 'border-teal-600 bg-teal-50/70'
                    : 'border-slate-200 bg-white hover:border-teal-300 hover:bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center justify-center rounded-md border px-2 py-0.5 text-xs font-bold ${meta.badgeClass}`}
                    >
                      {lvl}
                    </span>
                    <span className="text-sm font-bold text-slate-900">{meta.labelAr}</span>
                  </div>
                  {isSelected && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />}
                </div>
                <p className="text-xs leading-relaxed text-slate-600">{meta.shortDescAr}</p>
              </button>
            );
          })}
        </div>

        {/* Active Level Summary + Placement Test CTA */}
        <div className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0 flex-1">
            <p className="text-sm font-bold text-slate-900">
              مستواك الحالي: {learnerLevel} — {currentMeta.labelAr}
            </p>
            <p className="text-xs leading-relaxed text-slate-600">
              {placementResult
                ? `آخر اختبار تحديد مستوى (${placementResult.completedAt}): ${placementResult.score}/${placementResult.total} — المستوى المقترح كان ${placementResult.suggestedLevel}.`
                : 'لست متأكداً من مستواك؟ جرّب اختبار تحديد المستوى السريع (12 سؤالاً في دقيقتين).'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenPlacementTest}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>{placementResult ? 'إعادة اختبار تحديد المستوى' : 'اختبار تحديد المستوى'}</span>
          </button>
        </div>
      </section>

      {/* Section 3: Gemini Near-Human TTS Voice Settings */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
              صوت Gemini (شبه بشري)
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              فعّل صوت Gemini الطبيعي لنطق الكلمات والجمل والقصص وردود «مدرب المحادثة» بصوت واضح
              وقريب للبشر، مع حفظ المقاطع محلياً على جهازك لإعادة تشغيلها فوراً بدون استهلاك إضافي.
            </p>
          </div>
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
            <Volume2 className="w-6 h-6" />
          </div>
        </div>

        {/* On / Off Toggle Row */}
        <div className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0 flex-1">
            <p className="text-sm font-bold text-slate-900">تفعيل صوت Gemini (شبه بشري)</p>
            <p className="text-xs leading-relaxed text-slate-600">
              {geminiTtsEnabled
                ? isUsingPersonalKey
                  ? `الصوت النشط الآن: Gemini — ${currentVoiceMeta.id} (${currentVoiceMeta.toneAr})${
                      lastVerifiedTtsModel ? ` · ${lastVerifiedTtsModel}` : ''
                    }`
                  : 'صوت Gemini مفعّل، ويعمل بمفتاحك المجاني فقط — يُستخدم صوت الجهاز تلقائياً حتى إضافة مفتاحك أدناه.'
                : 'الصوت النشط الآن: صوت الجهاز الافتراضي (SpeechSynthesis).'}
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={geminiTtsEnabled}
            aria-label="تفعيل صوت Gemini شبه البشري"
            onClick={() => {
              stopSpeaking();
              setPreviewVoice(null);
              setPreviewLoadingVoice(null);
              onToggleGeminiTts(!geminiTtsEnabled);
            }}
            className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-2 ${
              geminiTtsEnabled
                ? 'border-teal-600 bg-teal-600'
                : 'border-slate-300 bg-slate-200'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                geminiTtsEnabled ? '-translate-x-1' : '-translate-x-7'
              }`}
            />
          </button>
        </div>

        {/* Voice Picker (4 natural verified voices) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-slate-900">اختر نبرة صوت Gemini</p>
            {!geminiTtsEnabled && (
              <span className="text-xs text-slate-500">فعّل الصوت أعلاه لاستخدامه أثناء الدراسة</span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {GEMINI_TTS_VOICES.map((voiceId) => {
              const meta = GEMINI_TTS_VOICE_META[voiceId];
              const isSelected = geminiTtsVoice === voiceId;
              const isPreviewing = previewVoice === voiceId;
              const isLoadingPreview = previewLoadingVoice === voiceId;

              return (
                <div
                  key={voiceId}
                  className={`rounded-xl border p-4 transition-colors space-y-3 ${
                    isSelected && geminiTtsEnabled
                      ? 'border-teal-600 bg-teal-50/70'
                      : isSelected
                        ? 'border-teal-300 bg-slate-50/70'
                        : 'border-slate-200 bg-white hover:border-teal-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectGeminiTtsVoice(voiceId)}
                    aria-pressed={isSelected}
                    className="w-full text-right space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span dir="ltr" className="font-en text-sm font-bold text-slate-900">
                          {meta.id}
                        </span>
                        <span className="text-xs font-semibold text-teal-800">{meta.toneAr}</span>
                      </div>
                      {isSelected && <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600">{meta.descAr}</p>
                  </button>

                  <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      {isSelected ? 'الصوت المختار' : 'اضغط للاختيار'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handlePreviewVoice(voiceId)}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        isPreviewing || isLoadingPreview
                          ? 'border-teal-600 bg-teal-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-800'
                      }`}
                    >
                      {isLoadingPreview ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {isLoadingPreview
                          ? 'جارٍ التحضير'
                          : isPreviewing
                            ? 'إيقاف'
                            : 'جرّب الصوت'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 4: Gemini API Key Settings */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
              إعدادات مفتاح الذكاء الاصطناعي
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              تعمل مميزات الذكاء الاصطناعي في «مسار» (مدرب المحادثة، قصة اليوم، تفريغ الصوت ويوتيوب،
              الملء التلقائي، وصوت Gemini شبه البشري) بمفتاح Google Gemini API المجاني الخاص بك فقط.
              الوحدات التعليمية والمراجعة والبطاقات والخطة اليومية تعمل دائماً بدون مفتاح.
            </p>
          </div>
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
            <KeyRound className="w-5 h-5" />
          </div>
        </div>

        {/* Active Status Line */}
        <div
          className={`rounded-xl border px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
            isUsingPersonalKey
              ? 'border-teal-200 bg-teal-50/70 text-teal-950'
              : 'border-amber-200 bg-amber-50/60 text-amber-950'
          }`}
        >
          <div className="text-sm">
            <span className="text-slate-600">الحالة الحالية: </span>
            <span className="font-bold">
              {isUsingPersonalKey
                ? 'مفتاحك الخاص محفوظ ومفعّل'
                : 'لم يتم إدخال مفتاح بعد (مطلوب لمميزات الذكاء الاصطناعي)'}
            </span>
          </div>

          {userApiKey ? (
            <span
              dir="ltr"
              className="text-xs font-mono text-teal-800 bg-white border border-teal-200/80 rounded-lg px-2.5 py-1"
            >
              {maskApiKey(userApiKey)}
            </span>
          ) : (
            <button
              type="button"
              onClick={onOpenKeyPromptSheet}
              className="text-xs font-semibold text-teal-700 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              خطوات التفعيل السريع
            </button>
          )}
        </div>

        {/* API Key Input Form */}
        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-2">
            <label
              htmlFor="user-gemini-api-key"
              className="block text-sm font-bold text-slate-900"
            >
              مفتاح Gemini API الخاص بك
            </label>

            <div className="relative">
              <input
                id="user-gemini-api-key"
                type={showKey ? 'text' : 'password'}
                dir="ltr"
                value={draftKey}
                onChange={(e) => {
                  setDraftKey(e.target.value);
                  if (feedback) setFeedback(null);
                }}
                placeholder="AIzaSy..."
                autoComplete="off"
                spellCheck={false}
                className="w-full min-h-12 rounded-xl border border-slate-200 bg-slate-50/50 pl-12 pr-4 py-2.5 text-left text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                title={showKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                className="absolute inset-y-0 left-1.5 my-auto flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Save & Remove Buttons */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>حفظ</span>
            </button>

            <button
              type="button"
              onClick={handleRemove}
              disabled={!isUsingPersonalKey && !draftKey.trim()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-rose-700 hover:border-rose-300 hover:bg-rose-50 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>مسح</span>
            </button>
          </div>

          {feedback && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium ${
                feedback.tone === 'teal'
                  ? 'border-teal-200 bg-teal-50 text-teal-900'
                  : feedback.tone === 'amber'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </form>

        {/* Arabic Help & Privacy Note */}
        <div className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-5 space-y-4">
          <div className="flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div className="space-y-1.5 text-xs sm:text-sm leading-relaxed text-slate-700">
              <p className="font-bold text-slate-900">كيف تحصل على مفتاح مجاني؟</p>
              <p>
                افتح{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline underline-offset-4"
                >
                  <span>Google AI Studio</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>{' '}
                ← اختر <span dir="ltr" className="font-semibold text-slate-900">Get API key</span> ←
                أنشئ مفتاحاً جديداً ثم الصقه في الحقل أعلاه واضغط «حفظ».
              </p>
            </div>
          </div>

          <div className="border-t border-slate-200/80 pt-4 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs sm:text-sm leading-relaxed text-slate-700">
              <p className="font-bold text-slate-900">الخصوصية والأمان</p>
              <p>
                يُحفظ مفتاحك محلياً على جهازك داخل المتصفح فقط (
                <span dir="ltr" className="font-mono text-xs">
                  localStorage
                </span>
                )، ولا يُرسل أبداً إلى مطوّر التطبيق أو أي خادم آخر سوى خادم{' '}
                <span dir="ltr" className="font-semibold text-slate-900">
                  Google Gemini
                </span>{' '}
                مباشرة عند استخدامك لميزات الذكاء الاصطناعي (مدرب المحادثة، تفريغ الصوت، وتفريغ
                يوتيوب). إذا كنت تستخدم جهازاً مشتركاً، اضغط «مسح» بعد الانتهاء.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: Install App (PWA) Section */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">تثبيت التطبيق على هاتفك</h2>
            <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
              يمكنك تثبيت «مسار» كتطبيق مستقل على أندرويد أو آيفون للوصول السريع من الشاشة الرئيسية.
            </p>
          </div>
        </div>
        <div>
          <PWAInstallButton variant="card" />
        </div>
      </section>

      {/* Section 4: Feedback & Bug Report */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
            <MessageSquarePlus className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-slate-900">ملاحظاتك تهمّنا</h2>
            <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
              هل واجهت مشكلة أو لديك اقتراح لتحسين «مسار»؟ أرسل لنا ملاحظتك في أقل من دقيقة.
            </p>
          </div>
        </div>
        <div>
          <a
            href={FEEDBACK_FORM_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-5 py-2.5 text-sm font-semibold text-teal-800 hover:bg-teal-100/70 hover:border-teal-300 transition-colors"
          >
            <span>💬 إرسال ملاحظة أو الإبلاغ عن مشكلة</span>
            <ExternalLink className="w-4 h-4 shrink-0" />
          </a>
        </div>
      </section>
    </div>
  );
}

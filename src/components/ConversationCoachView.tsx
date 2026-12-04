import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  Briefcase,
  CheckCircle2,
  Clock,
  Headphones,
  KeyRound,
  Lightbulb,
  Loader2,
  MapPin,
  MessageCircle,
  MessageSquare,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Trophy,
  UtensilsCrossed,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { COACH_SCENARIOS } from '../data/coachScenarios';
import {
  CEFRLevel,
  CoachCorrection,
  CoachMessage,
  CoachScenario,
  CoachScenarioId,
  CoachSentence,
} from '../types/learning';
import { CEFR_LEVEL_META } from '../utils/levelSettings';
import { SaveCandidate } from '../hooks/useLearningStore';
import { SaveToggleButton, SpeakButton } from './ActionButtons';
import {
  isSpeechRecognitionSupported,
  speakEnglish,
  SpeechRecognitionInstance,
  startEnglishRecognition,
  stopSpeaking,
} from '../utils/speech';
import { callUserGeminiCoachChat } from '../utils/userGemini';

const XP_PER_EXCHANGE = 5;
const XP_COMPLETION_BONUS = 15;

interface ConversationCoachViewProps {
  learnerLevel: CEFRLevel;
  userApiKey: string | null;
  onRequestApiKey: (hint?: string) => void;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string, silent?: boolean) => void;
  onOpenSaved: () => void;
  onOpenSettings: () => void;
}

interface ChatApiResponse {
  replySentences?: Array<{ english: string; arabic: string }>;
  replyText?: string;
  correction?: {
    hasMistake: boolean;
    correctedEnglish: string;
    correctedArabic: string;
    explanationAr: string;
  };
  model?: string;
  error?: string;
}

function getScenarioIcon(id: CoachScenarioId) {
  switch (id) {
    case 'it-interview':
      return Briefcase;
    case 'helpdesk-call':
      return Headphones;
    case 'small-talk':
      return MessageCircle;
    case 'restaurant':
      return UtensilsCrossed;
    case 'travel-directions':
      return MapPin;
  }
}

function formatDurationAr(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) {
    return `${secs} ثانية`;
  }
  return `${mins} د ${secs.toString().padStart(2, '0')} ث`;
}

function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function ConversationCoachView({
  learnerLevel,
  userApiKey,
  onRequestApiKey,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onOpenSaved,
  onOpenSettings,
}: ConversationCoachViewProps) {
  const levelMeta = CEFR_LEVEL_META[learnerLevel];
  const [stage, setStage] = useState<'picker' | 'chat' | 'summary'>('picker');
  const [selectedScenario, setSelectedScenario] = useState<CoachScenario | null>(null);
  const [sessionId, setSessionId] = useState<string>('');
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStatusText, setLoadingStatusText] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<
    { type: 'start'; scenario: CoachScenario } | { type: 'reply'; text: string } | null
  >(null);

  const [inputText, setInputText] = useState('');
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [showTranslations, setShowTranslations] = useState(true);
  const [showHints, setShowHints] = useState(false);

  // Voice input state
  const speechSupported = useMemo(() => isSpeechRecognitionSupported(), []);
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [micNote, setMicNote] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  // Session metrics
  const [sessionStartedAt, setSessionStartedAt] = useState<number>(0);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [finalDurationSec, setFinalDurationSec] = useState<number>(0);
  const [exchangesCount, setExchangesCount] = useState<number>(0);
  const [sessionXpEarned, setSessionXpEarned] = useState<number>(0);
  const [completionBonusAwarded, setCompletionBonusAwarded] = useState<number>(0);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const autoPromptedKeyRef = useRef(false);

  // Prompt immediately when opening Coach with no personal Gemini API key
  useEffect(() => {
    if (userApiKey) {
      autoPromptedKeyRef.current = false;
      return;
    }
    if (!autoPromptedKeyRef.current) {
      autoPromptedKeyRef.current = true;
      onRequestApiKey('لتشغيل «مدرب المحادثة التفاعلي»، أضف مفتاح Gemini المجاني الخاص بك.');
    }
  }, [userApiKey, onRequestApiKey]);

  // Clean up speech recognition & TTS on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // Ignore cleanup errors
      }
      stopSpeaking();
    };
  }, []);

  // Live timer while in active chat
  useEffect(() => {
    if (stage !== 'chat' || !sessionStartedAt) return;
    const interval = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - sessionStartedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [stage, sessionStartedAt]);

  // Smooth scroll to latest message
  useEffect(() => {
    if (stage === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, isLoading, stage]);

  const stopListening = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;
    setIsListening(false);
    setInterimText('');
  };

  const handleToggleMic = () => {
    if (!speechSupported) {
      setMicNote('التعرّف على الصوت غير مدعوم في هذا المتصفح. يمكنك الكتابة مباشرة بالأسفل.');
      return;
    }

    if (isListening) {
      stopListening();
      return;
    }

    stopSpeaking();
    setMicNote(null);
    setInterimText('');
    setIsListening(true);

    const instance = startEnglishRecognition({
      onInterim: (interim) => {
        setInterimText(interim);
      },
      onFinal: (finalText) => {
        setInputText((prev) => {
          const trimmedPrev = prev.trim();
          return trimmedPrev ? `${trimmedPrev} ${finalText}` : finalText;
        });
        setInterimText('');
      },
      onError: (code) => {
        setIsListening(false);
        setInterimText('');
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setMicNote('يرجى السماح بصلاحية الميكروفون في المتصفح، أو اكتب ردك مباشرة.');
        } else if (code === 'no-speech') {
          setMicNote('لم يُلتقط صوت واضح. اضغط على الميكروفون وحاول التحدث بوضوح أو اكتب ردك.');
        } else if (code !== 'aborted') {
          setMicNote('تعذّر التقاط الصوت حالياً. يمكنك الكتابة مباشرة في مربع الرد.');
        }
      },
      onEnd: () => {
        setIsListening(false);
        setInterimText('');
        recognitionRef.current = null;
      },
    });

    recognitionRef.current = instance;
  };

  const fetchOpeningMessage = async (scenario: CoachScenario) => {
    if (!userApiKey) {
      onRequestApiKey('لبدء المحادثة مع المدرب الذكي، أضف مفتاح Gemini المجاني الخاص بك.');
      return;
    }

    setIsLoading(true);
    setLoadingStatusText('المدرب يبدأ المحادثة ويجهّز السؤال الأول...');
    setErrorMsg(null);
    setLastFailedAction(null);

    const slowTimer1 = window.setTimeout(() => {
      setLoadingStatusText('الخادم مضغوط، بنعيد المحاولة تلقائيًا... يرجى الانتظار لحظات.');
    }, 5500);
    const slowTimer2 = window.setTimeout(() => {
      setLoadingStatusText('ما زال الخادم مضغوطاً، نجرّب إعادة المحاولة ونموذجاً بديلاً تلقائياً...');
    }, 14000);

    try {
      const data: ChatApiResponse = await callUserGeminiCoachChat(
        userApiKey,
        {
          scenarioId: scenario.id,
          mode: 'start',
          level: learnerLevel,
          history: [],
        },
        (msg) => setLoadingStatusText(msg)
      );

      if (!data.replySentences?.length) {
        throw new Error('تعذّر بدء المحادثة مع المدرب.');
      }

      const now = Date.now();
      const sentences: CoachSentence[] = data.replySentences.map((s, idx) => ({
        id: `ai-open-${now}-${idx}`,
        english: s.english,
        arabic: s.arabic,
      }));
      const fullText = data.replyText || sentences.map((s) => s.english).join(' ');

      const aiMsg: CoachMessage = {
        id: `msg-ai-${now}`,
        role: 'assistant',
        text: fullText,
        sentences,
        createdAt: now,
      };

      setMessages([aiMsg]);
      if (autoSpeak) {
        speakEnglish(fullText, { rate: levelMeta.ttsRate });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء الاتصال بالخادم.';
      setErrorMsg(msg);
      setLastFailedAction({ type: 'start', scenario });
    } finally {
      window.clearTimeout(slowTimer1);
      window.clearTimeout(slowTimer2);
      setIsLoading(false);
      setLoadingStatusText('');
    }
  };

  const handleStartScenario = (scenario: CoachScenario) => {
    if (!userApiKey) {
      onRequestApiKey('لبدء المحادثة مع المدرب الذكي، أضف مفتاح Gemini المجاني الخاص بك.');
      return;
    }
    stopListening();
    stopSpeaking();
    const now = Date.now();
    setSelectedScenario(scenario);
    setSessionId(`coach-${scenario.id}-${now}`);
    setMessages([]);
    setInputText('');
    setMicNote(null);
    setShowHints(false);
    setSessionStartedAt(now);
    setElapsedSec(0);
    setFinalDurationSec(0);
    setExchangesCount(0);
    setSessionXpEarned(0);
    setCompletionBonusAwarded(0);
    setStage('chat');
    void fetchOpeningMessage(scenario);
  };

  const sendLearnerReply = async (rawText: string, isRetry = false) => {
    if (!selectedScenario || isLoading) return;
    if (!userApiKey) {
      onRequestApiKey('لإرسال ردك والحصول على تقييم المدرب الذكي، أضف مفتاح Gemini المجاني الخاص بك.');
      return;
    }
    const trimmed = rawText.trim();
    if (!trimmed) return;

    stopListening();
    stopSpeaking();
    setErrorMsg(null);
    setLastFailedAction(null);

    const now = Date.now();
    const userMsgId = `msg-user-${now}`;

    // Build history before adding current user message
    const historyForApi = messages.map((m) => ({
      role: m.role,
      text: m.text,
    }));

    // If not retrying an already-appended message, append user bubble immediately
    let activeUserMsgId = userMsgId;
    if (!isRetry) {
      const userMsg: CoachMessage = {
        id: userMsgId,
        role: 'user',
        text: trimmed,
        correction: null,
        createdAt: now,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInputText('');
    } else {
      const lastUser = [...messages].reverse().find((m) => m.role === 'user');
      if (lastUser) {
        activeUserMsgId = lastUser.id;
      }
    }

    setIsLoading(true);
    setLoadingStatusText('المدرب يراجع ردك ويجهّز الرد التالي...');

    const slowTimer1 = window.setTimeout(() => {
      setLoadingStatusText('الخادم مضغوط، بنعيد المحاولة تلقائيًا... يرجى الانتظار لحظات.');
    }, 5500);
    const slowTimer2 = window.setTimeout(() => {
      setLoadingStatusText('ما زال الخادم مضغوطاً، نجرّب إعادة المحاولة ونموذجاً بديلاً تلقائياً...');
    }, 14000);

    try {
      const historyPayload = isRetry ? historyForApi.slice(0, -1) : historyForApi;
      const data: ChatApiResponse = await callUserGeminiCoachChat(
        userApiKey,
        {
          scenarioId: selectedScenario.id,
          mode: 'reply',
          userMessage: trimmed,
          level: learnerLevel,
          history: historyPayload,
        },
        (msg) => setLoadingStatusText(msg)
      );

      if (!data.replySentences?.length) {
        throw new Error('تعذّر الحصول على رد المدرب.');
      }

      const replyNow = Date.now();
      const correctionObj: CoachCorrection | null =
        data.correction?.hasMistake && data.correction.correctedEnglish.trim()
          ? {
              id: `corr-${replyNow}`,
              originalEnglish: trimmed,
              correctedEnglish: data.correction.correctedEnglish.trim(),
              correctedArabic: data.correction.correctedArabic.trim(),
              explanationAr: data.correction.explanationAr.trim(),
            }
          : null;

      const aiSentences: CoachSentence[] = data.replySentences.map((s, idx) => ({
        id: `ai-sent-${replyNow}-${idx}`,
        english: s.english,
        arabic: s.arabic,
      }));
      const fullReplyText = data.replyText || aiSentences.map((s) => s.english).join(' ');

      const aiMsg: CoachMessage = {
        id: `msg-ai-${replyNow}`,
        role: 'assistant',
        text: fullReplyText,
        sentences: aiSentences,
        createdAt: replyNow,
      };

      setMessages((prev) => {
        const updated = prev.map((m) =>
          m.id === activeUserMsgId ? { ...m, correction: correctionObj } : m
        );
        return [...updated, aiMsg];
      });

      // Award +5 XP per completed exchange immediately and persist in store
      const nextExchangeNumber = exchangesCount + 1;
      setExchangesCount(nextExchangeNumber);
      setSessionXpEarned((prev) => prev + XP_PER_EXCHANGE);
      onAwardXp(XP_PER_EXCHANGE, `${sessionId}-ex-${nextExchangeNumber}`, true);

      if (autoSpeak) {
        speakEnglish(fullReplyText, { rate: levelMeta.ttsRate });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء إرسال ردك.';
      setErrorMsg(msg);
      setLastFailedAction({ type: 'reply', text: trimmed });
    } finally {
      window.clearTimeout(slowTimer1);
      window.clearTimeout(slowTimer2);
      setIsLoading(false);
      setLoadingStatusText('');
    }
  };

  const handleEndAndSummarize = () => {
    stopListening();
    stopSpeaking();
    const duration = sessionStartedAt
      ? Math.max(1, Math.floor((Date.now() - sessionStartedAt) / 1000))
      : elapsedSec;
    setFinalDurationSec(duration);

    if (exchangesCount >= 1 && completionBonusAwarded === 0) {
      setCompletionBonusAwarded(XP_COMPLETION_BONUS);
      setSessionXpEarned((prev) => prev + XP_COMPLETION_BONUS);
      onAwardXp(XP_COMPLETION_BONUS, `${sessionId}-complete`);
    }

    setStage('summary');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackToPicker = () => {
    stopListening();
    stopSpeaking();
    setStage('picker');
    setSelectedScenario(null);
    setMessages([]);
    setErrorMsg(null);
    setLastFailedAction(null);
  };

  const allSessionCorrections = useMemo(() => {
    return messages
      .map((m) => m.correction)
      .filter((c): c is CoachCorrection => Boolean(c));
  }, [messages]);

  const handleSaveSentence = (english: string, arabic: string, noteAr?: string) => {
    const label = selectedScenario
      ? `مدرب المحادثة: ${selectedScenario.titleAr}`
      : 'مدرب المحادثة';
    onToggleSave({
      english,
      arabic: arabic.trim() || 'جملة من مدرب المحادثة',
      kind: 'sentence',
      sourceLabelAr: label,
      noteAr,
    });
  };

  // ==================== STAGE 1: SCENARIO PICKER ====================
  if (stage === 'picker') {
    return (
      <div className="space-y-8">
        {/* Header Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-4">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-medium text-teal-700">
              تدريب محادثة تفاعلي بالذكاء الاصطناعي
              <span className="mx-2 text-slate-300">·</span>
              مستوى {learnerLevel} ({levelMeta.labelAr})
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">
              مدرب المحادثة التفاعلي
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600">
              اختر موقفاً واقعياً وتحدث بالإنجليزية بصوتك أو بالكتابة. يتكيّف المدرب تلقائياً مع
              مستواك الحالي ({learnerLevel}): {levelMeta.coachSummaryAr}
            </p>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 text-slate-600">
              <span className="font-semibold text-slate-800">
                المستوى النشط: {learnerLevel} ({levelMeta.labelAr})
              </span>
              <span className="text-slate-300">·</span>
              <span className={`font-semibold ${userApiKey ? 'text-teal-700' : 'text-amber-800'}`}>
                {userApiKey ? 'مفتاحك الخاص مفعّل' : 'يتطلب مفتاح Gemini مجاني'}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="font-medium text-teal-700 hover:underline underline-offset-4 cursor-pointer"
            >
              تغيير المستوى أو المفتاح من الإعدادات
            </button>
          </div>
        </section>

        {!userApiKey && (
          <section className="rounded-2xl border border-teal-200 bg-teal-50/60 p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-teal-700 border border-teal-200">
                <KeyRound className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h2 className="text-base font-bold text-slate-900">
                  فعّل مميزات الذكاء الاصطناعي بمفتاحك المجاني
                </h2>
                <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
                  يعمل «مدرب المحادثة» بمفتاح Google Gemini المجاني الخاص بك فقط (يُحفظ على جهازك
                  ويُرسل إلى Google مباشرة).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onRequestApiKey('لتشغيل «مدرب المحادثة التفاعلي»، أضف مفتاح Gemini المجاني الخاص بك.')
              }
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>إضافة مفتاحك المجاني</span>
            </button>
          </section>
        )}

        {/* 5 Scenario Cards */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold text-slate-900">اختر سيناريو المحادثة</h2>
              <p className="mt-1 text-sm text-slate-600">
                5 مواقف عملية تغطي مقابلات الـ IT والدعم الفني والمحادثات اليومية والسفر.
              </p>
            </div>
            <p className="text-xs text-slate-500 tabular-nums">
              +{XP_PER_EXCHANGE} XP لكل تبادل · +{XP_COMPLETION_BONUS} XP عند الإنهاء
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            {COACH_SCENARIOS.map((scenario) => {
              const Icon = getScenarioIcon(scenario.id);
              return (
                <article
                  key={scenario.id}
                  className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 transition-colors hover:border-teal-300"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
                          <Icon className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="text-xs font-medium text-slate-500 tabular-nums">
                            سيناريو {scenario.number} · {scenario.levelTag}
                          </p>
                          <h3 className="text-lg font-bold text-slate-900">{scenario.titleAr}</h3>
                        </div>
                      </div>
                    </div>

                    <p
                      dir="ltr"
                      className="text-left text-xs font-medium text-teal-700/90"
                    >
                      {scenario.titleEn}
                    </p>

                    <p className="text-sm leading-relaxed text-slate-600">
                      {scenario.descriptionAr}
                    </p>

                    <div className="rounded-xl border border-slate-100 bg-slate-50/80 px-3.5 py-2.5 text-xs text-slate-600 space-y-1">
                      <p>
                        <span className="font-semibold text-slate-800">دور المدرب: </span>
                        {scenario.aiRoleAr}
                      </p>
                      <p>
                        <span className="font-semibold text-slate-800">دورك: </span>
                        {scenario.learnerRoleAr}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => handleStartScenario(scenario)}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>ابدأ المحادثة</span>
                    </button>
                    <span className="text-xs text-slate-400">صوت أو كتابة</span>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  // ==================== STAGE 3: SESSION SUMMARY ====================
  if (stage === 'summary' && selectedScenario) {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-teal-700">ملخص جلسة المحادثة</p>
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">
                أحسنت! انتهت جلسة «{selectedScenario.titleAr}»
              </h1>
              <p dir="ltr" className="text-left text-xs text-slate-500">
                {selectedScenario.titleEn}
              </p>
            </div>
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 border border-amber-200">
              <Trophy className="w-6 h-6" />
            </div>
          </div>

          {/* 4 Metric Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-1">
              <p className="text-xs text-slate-500 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <span>مدة الجلسة</span>
              </p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">
                {formatDurationAr(finalDurationSec)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-1">
              <p className="text-xs text-slate-500 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                <span>عدد التبادلات</span>
              </p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">
                {exchangesCount}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-1">
              <p className="text-xs text-slate-500 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-slate-400" />
                <span>التصحيحات</span>
              </p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">
                {allSessionCorrections.length}
              </p>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-1">
              <p className="text-xs text-amber-800 flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5 text-amber-600" />
                <span>نقاط الخبرة (XP)</span>
              </p>
              <p className="text-lg font-bold text-amber-900 tabular-nums">
                +{sessionXpEarned} XP
              </p>
            </div>
          </div>

          {exchangesCount >= 1 ? (
            <p className="text-xs text-slate-600 tabular-nums">
              تفصيل النقاط: +{exchangesCount * XP_PER_EXCHANGE} XP ({exchangesCount} تبادلات ×{' '}
              {XP_PER_EXCHANGE} XP)
              {completionBonusAwarded > 0
                ? ` + ${completionBonusAwarded} XP مكافأة إنهاء الجلسة.`
                : '.'}
            </p>
          ) : (
            <p className="text-xs text-slate-500">
              لم ترسل أي إجابة خلال هذه الجلسة بعد — أجب عن سؤال واحد على الأقل لكسب نقاط XP.
            </p>
          )}
        </section>

        {/* Full List of Corrections Made */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">قائمة التصحيحات في الجلسة</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                احفظ أي جملة مصحّحة في «محفوظاتي» لمراجعتها لاحقاً بجدول التكرار المتباعد.
              </p>
            </div>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              {allSessionCorrections.length} تصحيح
            </span>
          </div>

          {allSessionCorrections.length === 0 ? (
            <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-5 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-teal-950">
                  {exchangesCount > 0
                    ? 'عمل رائع! لم تُسجَّل أخطاء لغوية في إجاباتك خلال هذه الجلسة.'
                    : 'لا توجد تصحيحات مسجّلة في هذه الجلسة.'}
                </p>
                <p className="text-xs text-teal-800/80">
                  يمكنك بدء جلسة جديدة وتجربة جمل أطول أو سيناريو مختلف لتوسيع مفرداتك.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {allSessionCorrections.map((corr, idx) => (
                <div
                  key={corr.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-700">تصحيح #{idx + 1}</span>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs text-slate-500">
                      <span className="font-medium text-slate-600">إجابتك: </span>
                      <span dir="ltr" className="inline-block line-through text-slate-500">
                        {corr.originalEnglish}
                      </span>
                    </div>

                    <div className="rounded-lg border border-teal-200 bg-white px-3.5 py-2.5 space-y-1">
                      <p dir="ltr" className="text-left text-sm sm:text-base font-semibold text-teal-900">
                        {corr.correctedEnglish}
                      </p>
                      {corr.correctedArabic && (
                        <p className="text-xs text-slate-600">{corr.correctedArabic}</p>
                      )}
                    </div>

                    {corr.explanationAr && (
                      <p className="text-xs leading-relaxed text-amber-900 bg-amber-50/80 border border-amber-200/70 rounded-lg px-3 py-2">
                        {corr.explanationAr}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <SpeakButton text={corr.correctedEnglish} size="sm" labelAr="استمع" />
                    <SaveToggleButton
                      compact
                      saved={isItemSaved(corr.correctedEnglish)}
                      onToggle={() =>
                        handleSaveSentence(
                          corr.correctedEnglish,
                          corr.correctedArabic || corr.explanationAr,
                          corr.explanationAr
                        )
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => handleStartScenario(selectedScenario)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>إعادة نفس السيناريو</span>
          </button>

          <button
            type="button"
            onClick={handleBackToPicker}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>اختيار سيناريو آخر</span>
          </button>

          <button
            type="button"
            onClick={onOpenSaved}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:border-teal-300 hover:text-teal-800 transition-colors cursor-pointer"
          >
            <Bookmark className="w-4 h-4 text-teal-700" />
            <span>الانتقال إلى محفوظاتي</span>
          </button>
        </div>
      </div>
    );
  }

  // ==================== STAGE 2: ACTIVE CONVERSATION ====================
  return (
    <div className="mx-auto w-full max-w-4xl min-w-0 space-y-4">
      {/* Top Session Control Bar */}
      <section className="w-full min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <button
              type="button"
              onClick={handleBackToPicker}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-teal-700 transition-colors cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>كل السيناريوهات</span>
            </button>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              {selectedScenario?.titleAr}
            </h1>
            <p className="text-xs text-slate-500">
              تتحدث مع: <span className="font-medium text-slate-700">{selectedScenario?.aiRoleAr}</span>
              <span className="mx-2 text-slate-300">·</span>
              <span className="font-semibold text-teal-800">مستوى {learnerLevel}</span>
              <span className="mx-2 text-slate-300">·</span>
              <span className="tabular-nums">التبادلات: {exchangesCount}</span>
              <span className="mx-2 text-slate-300">·</span>
              <span className="tabular-nums">{formatTimerClock(elapsedSec)}</span>
              {sessionXpEarned > 0 && (
                <>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="font-semibold text-amber-700 tabular-nums">
                    +{sessionXpEarned} XP
                  </span>
                </>
              )}
              <span className="mx-2 text-slate-300">·</span>
              <span className={userApiKey ? 'font-semibold text-teal-700' : 'text-amber-800'}>
                {userApiKey ? 'مفتاحك الخاص مفعّل' : 'يتطلب مفتاح Gemini مجاني'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !autoSpeak;
                setAutoSpeak(next);
                if (!next) stopSpeaking();
              }}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                autoSpeak
                  ? 'border-teal-200 bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
              title="تشغيل أو إيقاف النطق التلقائي لردود المدرب"
            >
              {autoSpeak ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{autoSpeak ? 'النطق التلقائي مفعل' : 'النطق التلقائي متوقف'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowTranslations((prev) => !prev)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-slate-300 transition-colors cursor-pointer"
            >
              <span>{showTranslations ? 'إخفاء الترجمة' : 'إظهار الترجمة'}</span>
            </button>

            <button
              type="button"
              onClick={handleEndAndSummarize}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>إنهاء وتلخيص</span>
            </button>
          </div>
        </div>
      </section>

      {/* Conversation Thread */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-5 min-h-[340px]">
        {messages.length === 0 && isLoading && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col items-center justify-center py-14 text-center space-y-3"
          >
            <Loader2 className="w-7 h-7 animate-spin text-teal-600" />
            <p className="text-sm font-medium text-slate-700">
              {loadingStatusText || 'المدرب يبدأ المحادثة ويجهّز السؤال الأول...'}
            </p>
          </div>
        )}

        {messages.map((msg) => {
          if (msg.role === 'assistant') {
            const sentences =
              msg.sentences && msg.sentences.length > 0
                ? msg.sentences
                : [{ id: `${msg.id}-s0`, english: msg.text, arabic: '' }];

            return (
              <div key={msg.id} className="flex flex-col items-start space-y-2 min-w-0">
                <div className="w-full max-w-2xl min-w-0 rounded-2xl border border-slate-200 bg-[#FAFBFD] p-4 sm:p-5 space-y-3.5">
                  {/* AI Role Header + Replay Whole Message */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/80 min-w-0">
                    <span className="text-xs font-semibold text-teal-800 break-safe">
                      {selectedScenario?.aiRoleAr}
                    </span>
                    <SpeakButton
                      text={msg.text}
                      showSlow
                      size="sm"
                      labelAr="إعادة الاستماع"
                    />
                  </div>

                  {/* Individual AI Sentences — Each with Bookmark & Listen */}
                  <div className="space-y-3 min-w-0">
                    {sentences.map((sentence) => (
                      <div
                        key={sentence.id}
                        className="min-w-0 rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 space-y-2"
                      >
                        <p
                          dir="ltr"
                          className="break-safe text-left text-base font-medium leading-relaxed text-slate-900"
                        >
                          {sentence.english}
                        </p>

                        {showTranslations && sentence.arabic && (
                          <p className="break-safe text-xs leading-relaxed text-slate-500">
                            {sentence.arabic}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                          {sentences.length > 1 && (
                            <SpeakButton
                              text={sentence.english}
                              size="sm"
                              labelAr="استمع للجملة"
                            />
                          )}
                          <SaveToggleButton
                            compact
                            saved={isItemSaved(sentence.english)}
                            onToggle={() =>
                              handleSaveSentence(sentence.english, sentence.arabic)
                            }
                            ariaLabel={`حفظ الجملة في محفوظاتي: ${sentence.english}`}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          }

          // Learner message + optional gentle correction note
          return (
            <div key={msg.id} className="flex flex-col items-end space-y-2 min-w-0">
              <div className="w-full max-w-xl min-w-0 rounded-2xl border border-teal-200 bg-teal-50/70 px-4 py-3.5 space-y-1">
                <p className="text-[11px] font-semibold text-teal-800">أنت</p>
                <p
                  dir="ltr"
                  className="break-safe text-left text-sm sm:text-base font-medium leading-relaxed text-slate-900"
                >
                  {msg.text}
                </p>
              </div>

              {msg.correction && (
                <div className="w-full max-w-xl min-w-0 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>ملاحظة تصحيح لطيفة:</span>
                  </div>

                  <p
                    dir="ltr"
                    className="break-safe text-left text-sm sm:text-base font-semibold text-slate-900 bg-white/90 rounded-lg border border-amber-200/70 px-3 py-2"
                  >
                    {msg.correction.correctedEnglish}
                  </p>

                  {msg.correction.explanationAr && (
                    <p className="break-safe text-xs leading-relaxed text-amber-950">
                      {msg.correction.explanationAr}
                    </p>
                  )}

                  {showTranslations && msg.correction.correctedArabic && (
                    <p className="text-xs text-slate-600">
                      المعنى: {msg.correction.correctedArabic}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <SpeakButton
                      text={msg.correction.correctedEnglish}
                      size="sm"
                      labelAr="استمع للصحيحة"
                    />
                    <SaveToggleButton
                      compact
                      saved={isItemSaved(msg.correction.correctedEnglish)}
                      onToggle={() =>
                        handleSaveSentence(
                          msg.correction!.correctedEnglish,
                          msg.correction!.correctedArabic || msg.correction!.explanationAr,
                          msg.correction!.explanationAr
                        )
                      }
                      ariaLabel={`حفظ الجملة المصححة: ${msg.correction.correctedEnglish}`}
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Waiting for AI reply indicator */}
        {messages.length > 0 && isLoading && (
          <div className="flex items-start" role="status" aria-live="polite">
            <div className="inline-flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-teal-600 shrink-0" />
              <span>{loadingStatusText || 'المدرب يراجع ردك ويجهّز الرد التالي...'}</span>
            </div>
          </div>
        )}

        {/* Error banner with retry */}
        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-sm text-rose-900">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
            {lastFailedAction && (
              <button
                type="button"
                onClick={() => {
                  if (lastFailedAction.type === 'start') {
                    void fetchOpeningMessage(lastFailedAction.scenario);
                  } else {
                    void sendLearnerReply(lastFailedAction.text, true);
                  }
                }}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            )}
          </div>
        )}

        <div ref={chatEndRef} />
      </section>

      {/* Reply Composer — Both Microphone & Typing clearly shown */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
        {/* Optional Helpful Starters */}
        {selectedScenario && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowHints((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:underline underline-offset-4 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              <span>{showHints ? 'إخفاء العبارات المساعدة' : 'تحتاج فكرة للرد؟ عبارات مساعدة'}</span>
            </button>

            {showHints && (
              <div className="flex flex-wrap gap-2">
                {selectedScenario.helpfulStartersEn.map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    dir="ltr"
                    onClick={() => {
                      setInputText(starter);
                      inputRef.current?.focus();
                    }}
                    className="max-w-full break-safe rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs text-slate-700 hover:border-teal-300 hover:bg-teal-50/50 transition-colors cursor-pointer"
                  >
                    {starter}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Voice recognition live status */}
        {isListening && (
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-teal-900">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
              <span>
                جارٍ الاستماع لصوتك بالإنجليزية...
                {interimText ? (
                  <span dir="ltr" className="mx-2 font-semibold text-teal-950">
                    "{interimText}"
                  </span>
                ) : null}
              </span>
            </div>
            <button
              type="button"
              onClick={stopListening}
              className="text-xs font-semibold text-teal-800 hover:underline cursor-pointer shrink-0"
            >
              إيقاف
            </button>
          </div>
        )}

        {micNote && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-3 py-2">
            {micNote}
          </p>
        )}

        {/* Input + Mic + Send Controls */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendLearnerReply(inputText);
          }}
          className="space-y-3"
        >
          <textarea
            ref={inputRef}
            dir="ltr"
            rows={2}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (inputText.trim() && !isLoading) {
                  void sendLearnerReply(inputText);
                }
              }
            }}
            disabled={isLoading}
            placeholder="Type your reply in English here, or use the microphone button below..."
            aria-label="اكتب إجابتك بالإنجليزية"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-3 text-left text-sm sm:text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none resize-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
              <button
                type="button"
                onClick={handleToggleMic}
                disabled={isLoading}
                className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                  isListening
                    ? 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700'
                    : speechSupported
                      ? 'border-slate-300 bg-white text-slate-800 hover:border-teal-400 hover:text-teal-800'
                      : 'border-slate-200 bg-slate-50 text-slate-400'
                }`}
              >
                {isListening ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    <span>إيقاف الميكروفون</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4 text-teal-700" />
                    <span>تحدث بالإنجليزية (ميكروفون)</span>
                  </>
                )}
              </button>

              {!speechSupported && (
                <span className="text-xs text-slate-500">
                  الميكروفون غير متاح في هذا المتصفح — استخدم الكتابة أعلاه
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={isLoading || !inputText.trim()}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>إرسال الرد</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

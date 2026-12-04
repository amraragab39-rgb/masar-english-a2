import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Lightbulb,
  Mic,
  MicOff,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import { LearningUnit } from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import {
  evaluateSpokenPhrase,
  evaluateWrittenAnswer,
  isSpeechRecognitionSupported,
  SpeechEvaluation,
  SpeechRecognitionInstance,
  startEnglishRecognition,
} from '../utils/speech';
import { SaveToggleButton, SpeakButton } from './ActionButtons';

interface WritingSectionProps {
  unit: LearningUnit;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onCompleteSkill: () => void;
  isCompleted: boolean;
}

export function WritingSection({
  unit,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onCompleteSkill,
  isCompleted,
}: WritingSectionProps) {
  const sourceLabel = `الوحدة ${unit.number}: ${unit.titleAr}`;
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [results, setResults] = useState<
    Record<string, { checked: boolean; isCorrect: boolean; showModel: boolean }>
  >({});

  const solvedCount = unit.writing.filter((item) => results[item.id]?.isCorrect).length;

  const appendHint = (itemId: string, word: string) => {
    setInputs((prev) => {
      const current = (prev[itemId] ?? '').trim();
      const nextValue = current ? `${current} ${word}` : word;
      return { ...prev, [itemId]: nextValue };
    });
  };

  const handleCheck = (itemId: string, modelAnswer: string, accepted?: string[]) => {
    const userVal = inputs[itemId] ?? '';
    const evaluation = evaluateWrittenAnswer(userVal, modelAnswer, accepted);

    const nextResults = {
      ...results,
      [itemId]: {
        checked: true,
        isCorrect: evaluation.isCorrect,
        showModel: true,
      },
    };
    setResults(nextResults);

    if (evaluation.isCorrect) {
      onAwardXp(10, `writing-${itemId}`);
      const totalSolved = unit.writing.filter((w) => nextResults[w.id]?.isCorrect).length;
      if (totalSolved === unit.writing.length) {
        onCompleteSkill();
      }
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">تدريب الكتابة وبناء الجمل</h2>
        <p className="mt-1 text-sm text-slate-600 tabular-nums">
          اكتب الجملة بالإنجليزية أو اضغط على الكلمات المساعدة لبنائها بسرعة
          <span className="mx-2 text-slate-300">·</span>
          أنجزت {solvedCount} من {unit.writing.length}
          {isCompleted && (
            <>
              <span className="mx-2 text-slate-300">·</span>
              <span className="font-medium text-teal-700">مكتملة</span>
            </>
          )}
        </p>
      </div>

      <div className="space-y-5">
        {unit.writing.map((item, idx) => {
          const val = inputs[item.id] ?? '';
          const state = results[item.id];
          const cleanPromptArabic = item.promptAr.replace('اكتب بالإنجليزية:', '').trim();

          return (
            <article
              key={item.id}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-slate-500 tabular-nums">
                    تمرين {idx + 1} من {unit.writing.length}
                  </p>
                  <h3 className="text-base sm:text-lg font-semibold text-slate-900">
                    {item.promptAr}
                  </h3>
                </div>

                <SaveToggleButton
                  compact
                  saved={isItemSaved(item.modelAnswerEn)}
                  ariaLabel="حفظ الجملة النموذجية"
                  onToggle={() =>
                    onToggleSave({
                      english: item.modelAnswerEn,
                      arabic: cleanPromptArabic,
                      kind: 'sentence',
                      sourceLabelAr: sourceLabel,
                      unitId: unit.id,
                    })
                  }
                />
              </div>

              {/* Word Bank Hints */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500 ml-1">كلمات مساعدة:</span>
                {item.hintWordsEn.map((word) => (
                  <button
                    key={word}
                    type="button"
                    onClick={() => appendHint(item.id, word)}
                    className="font-en min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:border-teal-300 hover:bg-white hover:text-teal-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    + {word}
                  </button>
                ))}
              </div>

              {/* English Input */}
              <div className="space-y-3">
                <input
                  type="text"
                  dir="ltr"
                  value={val}
                  onChange={(e) =>
                    setInputs((prev) => ({ ...prev, [item.id]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && val.trim()) {
                      handleCheck(item.id, item.modelAnswerEn, item.acceptedAnswersEn);
                    }
                  }}
                  placeholder="Type your English sentence here..."
                  className="font-en w-full min-h-12 rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!val.trim()}
                      onClick={() =>
                        handleCheck(item.id, item.modelAnswerEn, item.acceptedAnswersEn)
                      }
                      className="inline-flex min-h-11 items-center justify-center rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      تحقّق من الإجابة
                    </button>

                    {val && (
                      <button
                        type="button"
                        onClick={() => {
                          setInputs((prev) => ({ ...prev, [item.id]: '' }));
                          setResults((prev) => {
                            const copy = { ...prev };
                            delete copy[item.id];
                            return copy;
                          });
                        }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>مسح</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setResults((prev) => ({
                        ...prev,
                        [item.id]: {
                          checked: prev[item.id]?.checked ?? false,
                          isCorrect: prev[item.id]?.isCorrect ?? false,
                          showModel: !(prev[item.id]?.showModel ?? false),
                        },
                      }))
                    }
                    className="text-xs font-medium text-slate-600 underline underline-offset-4 hover:text-teal-700 cursor-pointer whitespace-nowrap"
                  >
                    {state?.showModel ? 'إخفاء الإجابة النموذجية' : 'عرض الإجابة النموذجية'}
                  </button>
                </div>
              </div>

              {/* Feedback & Model Answer */}
              {state?.checked && (
                <div
                  className={`rounded-xl border px-4 py-3 text-sm space-y-1.5 ${
                    state.isCorrect
                      ? 'border-teal-200 bg-teal-50/70 text-teal-950'
                      : 'border-amber-200 bg-amber-50/70 text-amber-950'
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold">
                    {state.isCorrect ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                        <span>ممتاز! إجابتك صحيحة وواضحة.</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>قريب جداً! قارن جملتك بالإجابة النموذجية وحاول مجدداً.</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs opacity-90 flex items-center gap-1.5">
                    <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.tipAr}</span>
                  </p>
                </div>
              )}

              {state?.showModel && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3">
                  <div className="space-y-0.5">
                    <p className="text-xs text-slate-500">الإجابة النموذجية:</p>
                    <p className="font-en text-base font-semibold text-slate-900 text-left">
                      {item.modelAnswerEn}
                    </p>
                  </div>
                  <SpeakButton text={item.modelAnswerEn} showSlow size="sm" />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

interface SpeakingSectionProps {
  unit: LearningUnit;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onCompleteSkill: () => void;
  isCompleted: boolean;
}

export function SpeakingSection({
  unit,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onCompleteSkill,
  isCompleted,
}: SpeakingSectionProps) {
  const sourceLabel = `الوحدة ${unit.number}: ${unit.titleAr}`;
  const speechRecAvailable = isSpeechRecognitionSupported();
  const [practiceMode, setPracticeMode] = useState<'mic' | 'self'>(
    speechRecAvailable ? 'mic' : 'self'
  );
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [interimText, setInterimText] = useState('');
  const [transcripts, setTranscripts] = useState<Record<string, string>>({});
  const [evaluations, setEvaluations] = useState<Record<string, SpeechEvaluation>>({});
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [micError, setMicError] = useState<string | null>(null);

  const recognizerRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    return () => {
      recognizerRef.current?.abort();
    };
  }, []);

  const markPhraseCompleted = (phraseId: string) => {
    setCompletedIds((prev) => {
      if (prev.includes(phraseId)) return prev;
      const next = [...prev, phraseId];
      onAwardXp(10, `speaking-${phraseId}`);
      if (next.length === unit.speaking.length) {
        onCompleteSkill();
      }
      return next;
    });
  };

  const stopMic = () => {
    recognizerRef.current?.stop();
    recognizerRef.current = null;
    setRecordingId(null);
    setInterimText('');
  };

  const startMic = (phraseId: string, expectedEnglish: string) => {
    setMicError(null);
    if (recordingId) {
      stopMic();
      if (recordingId === phraseId) return;
    }

    setRecordingId(phraseId);
    setInterimText('');

    const instance = startEnglishRecognition({
      onInterim: (text) => setInterimText(text),
      onFinal: (spokenText) => {
        setTranscripts((prev) => ({ ...prev, [phraseId]: spokenText }));
        const evalResult = evaluateSpokenPhrase(expectedEnglish, spokenText);
        setEvaluations((prev) => ({ ...prev, [phraseId]: evalResult }));
        if (evalResult.passed) {
          markPhraseCompleted(phraseId);
        }
      },
      onError: (code) => {
        setRecordingId(null);
        setInterimText('');
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setMicError(
            'لم يتم منح إذن الميكروفون. يمكنك السماح للميكروفون أو التبديل فوراً إلى «التقييم الذاتي».'
          );
        } else if (code === 'no-speech') {
          setMicError('لم يتم التقاط صوت واضح. اضغط على زر التحدث وجرّب الاقتراب من الميكروفون.');
        } else {
          setMicError(
            'التعرّف الصوتي غير متاح حالياً في هذا المتصفح. يمكنك استخدام وضع «التقييم الذاتي».'
          );
          setPracticeMode('self');
        }
      },
      onEnd: () => {
        setRecordingId(null);
        setInterimText('');
      },
    });

    recognizerRef.current = instance;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">تدريب المحادثة والنطق</h2>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            استمع للنطق النموذجي ثم ردد الجملة بصوتك
            <span className="mx-2 text-slate-300">·</span>
            أتقنت {completedIds.length} من {unit.speaking.length}
            {isCompleted && (
              <>
                <span className="mx-2 text-slate-300">·</span>
                <span className="font-medium text-teal-700">مكتملة</span>
              </>
            )}
          </p>
        </div>

        {/* Mode Switcher: Mic vs Self-Check Fallback */}
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            disabled={!speechRecAvailable}
            onClick={() => {
              setMicError(null);
              setPracticeMode('mic');
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              practiceMode === 'mic'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span>التعرّف الصوتي</span>
          </button>
          <button
            type="button"
            onClick={() => {
              stopMic();
              setPracticeMode('self');
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              practiceMode === 'self'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>التقييم الذاتي</span>
          </button>
        </div>
      </div>

      {!speechRecAvailable && (
        <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
          <MicOff className="w-4 h-4 mt-0.5 text-slate-500 shrink-0" />
          <p>
            متصفحك الحالي لا يدعم التعرّف الصوتي التلقائي؛ تم تفعيل{' '}
            <strong className="font-semibold text-slate-900">التقييم الذاتي</strong> لتستمع
            للنطق النموذجي وتردد العبارة ثم تؤكد إتقانك لها.
          </p>
        </div>
      )}

      {micError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-950">
          <span>{micError}</span>
          {practiceMode === 'mic' && (
            <button
              type="button"
              onClick={() => {
                setMicError(null);
                setPracticeMode('self');
              }}
              className="text-xs font-semibold text-amber-900 underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              التبديل إلى التقييم الذاتي
            </button>
          )}
        </div>
      )}

      <div className="space-y-5">
        {unit.speaking.map((phrase, idx) => {
          const isRecording = recordingId === phrase.id;
          const spoken = transcripts[phrase.id];
          const evaluation = evaluations[phrase.id];
          const isDone = completedIds.includes(phrase.id);

          return (
            <article
              key={phrase.id}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                <div className="space-y-1 w-full sm:w-auto sm:flex-1 sm:min-w-[220px] min-w-0">
                  <p className="text-xs font-medium text-slate-500 tabular-nums">
                    عبارة {idx + 1} من {unit.speaking.length}
                    <span className="mx-2 text-slate-300">·</span>
                    {phrase.contextAr}
                    {isDone && (
                      <>
                        <span className="mx-2 text-slate-300">·</span>
                        <span className="text-teal-700 font-semibold">تم الإتقان</span>
                      </>
                    )}
                  </p>
                  <p className="font-en break-safe text-lg sm:text-xl font-bold text-slate-900 text-left pt-1">
                    {phrase.english}
                  </p>
                  <p className="text-sm text-slate-700">{phrase.arabic}</p>
                </div>

                <SaveToggleButton
                  compact
                  saved={isItemSaved(phrase.english)}
                  ariaLabel="حفظ عبارة المحادثة"
                  onToggle={() =>
                    onToggleSave({
                      english: phrase.english,
                      arabic: phrase.arabic,
                      kind: 'sentence',
                      sourceLabelAr: sourceLabel,
                      unitId: unit.id,
                      noteAr: phrase.pronunciationTipAr,
                    })
                  }
                />
              </div>

              <p className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 flex items-start gap-2">
                <Lightbulb className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                <span>ملاحظة نطق: {phrase.pronunciationTipAr}</span>
              </p>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <SpeakButton text={phrase.english} showSlow labelAr="استمع للنطق" />

                {practiceMode === 'mic' ? (
                  <button
                    type="button"
                    onClick={() =>
                      isRecording ? stopMic() : startMic(phrase.id, phrase.english)
                    }
                    className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-5 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isRecording
                        ? 'bg-red-600 text-white hover:bg-red-700'
                        : 'bg-teal-600 text-white hover:bg-teal-700'
                    }`}
                  >
                    {isRecording ? (
                      <>
                        <Square className="w-4 h-4 fill-current" />
                        <span>جارٍ الاستماع… إيقاف</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4" />
                        <span>اضغط وتحدث بالإنجليزية</span>
                      </>
                    )}
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => markPhraseCompleted(phrase.id)}
                      className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isDone
                          ? 'border border-teal-600 bg-teal-50 text-teal-800'
                          : 'bg-teal-600 text-white hover:bg-teal-700'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{isDone ? 'تم التأكيد (+10 XP)' : 'نطقتها بوضوح (+10 XP)'}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Live interim speech */}
              {isRecording && interimText && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm text-slate-600">
                  <span className="text-xs text-slate-500 ml-2">نسمع الآن:</span>
                  <span className="font-en font-medium text-slate-800">{interimText}</span>
                </div>
              )}

              {/* Speech Evaluation Result */}
              {evaluation && spoken && (
                <div
                  className={`rounded-xl border p-4 space-y-3 ${
                    evaluation.passed
                      ? 'border-teal-200 bg-teal-50/70'
                      : 'border-amber-200 bg-amber-50/70'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        evaluation.passed ? 'text-teal-900' : 'text-amber-900'
                      }`}
                    >
                      {evaluation.passed ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-teal-700" />
                          <span>نطق رائع وواضح!</span>
                        </>
                      ) : (
                        <>
                          <RotateCcw className="w-4 h-4 text-amber-700" />
                          <span>جيد! جرّب التركيز على الكلمات غير المطابقة وأعد المحاولة.</span>
                        </>
                      )}
                    </span>
                    <span className="tabular-nums text-xs text-slate-700">
                      نسبة التطابق: {evaluation.scorePercent}%
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5 font-en text-sm" dir="ltr">
                    {evaluation.wordResults.map((w, wordIdx) => (
                      <span
                        key={`${w.word}-${wordIdx}`}
                        className={`rounded px-1.5 py-0.5 font-medium ${
                          w.matched
                            ? 'bg-teal-100/90 text-teal-900'
                            : 'bg-amber-100 text-amber-900 underline decoration-amber-500 decoration-dotted underline-offset-4'
                        }`}
                      >
                        {w.word}
                      </span>
                    ))}
                  </div>

                  <p className="text-xs text-slate-600">
                    ما تم التقاطه: <span className="font-en text-slate-800">{spoken}</span>
                  </p>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

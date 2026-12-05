import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Languages,
  Loader2,
  Volume2,
  XCircle,
} from 'lucide-react';
import { LearningUnit } from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import {
  speakEnglishSequence,
  stopSpeaking,
  subscribePlaybackSession,
} from '../utils/speech';
import { SaveToggleButton, SpeakButton } from './ActionButtons';

interface ListeningSectionProps {
  unit: LearningUnit;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onCompleteSkill: () => void;
  isCompleted: boolean;
}

export function ListeningSection({
  unit,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onCompleteSkill,
  isCompleted,
}: ListeningSectionProps) {
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const sourceLabel = `الوحدة ${unit.number}: ${unit.titleAr}`;

  const correctCount = unit.listening.filter(
    (item) => selectedAnswers[item.id] === item.correctIndex
  ).length;

  const handleSelectOption = (itemId: string, optionIdx: number, correctIndex: number) => {
    const next = { ...selectedAnswers, [itemId]: optionIdx };
    setSelectedAnswers(next);

    if (optionIdx === correctIndex) {
      onAwardXp(10, `listening-${itemId}`);
      const solvedCount = unit.listening.filter((item) => next[item.id] === item.correctIndex).length;
      if (solvedCount === unit.listening.length) {
        onCompleteSkill();
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">تدريب الاستماع والفهم السماعي</h2>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            استمع لكل جملة بالسرعة العادية أو البطيئة ثم اختر المعنى الصحيح
            <span className="mx-2 text-slate-300">·</span>
            أجبت بشكل صحيح على {correctCount} من {unit.listening.length}
            {isCompleted && (
              <>
                <span className="mx-2 text-slate-300">·</span>
                <span className="font-medium text-teal-700">مكتملة</span>
              </>
            )}
          </p>
        </div>
      </div>

      <div className="space-y-5">
        {unit.listening.map((item, idx) => {
          const chosen = selectedAnswers[item.id];
          const hasAnswered = chosen !== undefined;
          const isRight = chosen === item.correctIndex;
          const showTranscript = revealedIds[item.id] || isRight;

          return (
            <article
              key={item.id}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-slate-500 tabular-nums">
                    جملة {idx + 1} من {unit.listening.length}
                    <span className="mx-2 text-slate-300">·</span>
                    {item.speakerContextAr}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <SpeakButton text={item.english} showSlow labelAr="تشغيل الجملة" />
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                    }
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {showTranscript ? (
                      <>
                        <EyeOff className="w-4 h-4" />
                        <span>إخفاء النص</span>
                      </>
                    ) : (
                      <>
                        <Eye className="w-4 h-4" />
                        <span>إظهار النص</span>
                      </>
                    )}
                  </button>
                  <SaveToggleButton
                    saved={isItemSaved(item.english)}
                    ariaLabel="حفظ جملة الاستماع"
                    onToggle={() =>
                      onToggleSave({
                        english: item.english,
                        arabic: item.arabic,
                        kind: 'sentence',
                        sourceLabelAr: sourceLabel,
                        unitId: unit.id,
                      })
                    }
                  />
                </div>
              </div>

              {showTranscript && (
                <div className="rounded-xl bg-slate-50 px-4 py-3 space-y-1">
                  <p className="font-en text-base font-semibold text-slate-900 text-left">
                    {item.english}
                  </p>
                  {isRight && <p className="text-sm text-slate-600">{item.arabic}</p>}
                </div>
              )}

              <div className="grid gap-2.5">
                {item.optionsAr.map((option, optIdx) => {
                  const isSelected = chosen === optIdx;
                  const isCorrectOpt = optIdx === item.correctIndex;

                  let styleClass =
                    'border-slate-200 bg-white text-slate-800 hover:border-teal-300 hover:bg-slate-50/70';

                  if (isSelected && isCorrectOpt) {
                    styleClass = 'border-teal-600 bg-teal-50/80 text-teal-950 font-medium';
                  } else if (isSelected && !isCorrectOpt) {
                    styleClass = 'border-red-300 bg-red-50/80 text-red-900';
                  }

                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => handleSelectOption(item.id, optIdx, item.correctIndex)}
                      className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-right text-sm transition-colors cursor-pointer ${styleClass}`}
                    >
                      <span>{option}</span>
                      {isSelected && isCorrectOpt && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                          إجابة صحيحة
                        </span>
                      )}
                      {isSelected && !isCorrectOpt && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 shrink-0">
                          <XCircle className="w-4 h-4" />
                          حاول مجدداً
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {hasAnswered && !isRight && (
                <p className="text-xs text-slate-600">
                  استمع مجدداً باستخدام زر «بطيء» أو أظهر النص لمراجعة الكلمات بدقة.
                </p>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

interface ReadingSectionProps {
  unit: LearningUnit;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onCompleteSkill: () => void;
  isCompleted: boolean;
}

export function ReadingSection({
  unit,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onCompleteSkill,
  isCompleted,
}: ReadingSectionProps) {
  const { reading } = unit;
  const sourceLabel = `الوحدة ${unit.number}: ${unit.titleAr}`;
  const [showAllTranslations, setShowAllTranslations] = useState(true);
  const [visibleSentenceIds, setVisibleSentenceIds] = useState<Record<string, boolean>>({});
  const [playingAll, setPlayingAll] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const ownedSessionIdRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = subscribePlaybackSession((sessionId) => {
      if (ownedSessionIdRef.current !== null && ownedSessionIdRef.current !== sessionId) {
        ownedSessionIdRef.current = null;
        setPlayingAll(false);
        setLoadingAll(false);
      }
    });
    return () => {
      unsubscribe();
    };
  }, []);

  const handleListenPassage = () => {
    if (playingAll || loadingAll) {
      ownedSessionIdRef.current = null;
      stopSpeaking();
      setPlayingAll(false);
      setLoadingAll(false);
      return;
    }
    speakEnglishSequence(
      reading.sentences.map((s) => s.english),
      {
        rate: 0.9,
        onSessionStart: (sessionId) => {
          ownedSessionIdRef.current = sessionId;
        },
        onLoadingChange: (loading) => setLoadingAll(loading),
        onStart: () => {
          setLoadingAll(false);
          setPlayingAll(true);
        },
        onEnd: () => {
          ownedSessionIdRef.current = null;
          setLoadingAll(false);
          setPlayingAll(false);
        },
        onError: () => {
          ownedSessionIdRef.current = null;
          setLoadingAll(false);
          setPlayingAll(false);
        },
      }
    );
  };

  const handleAnswer = (qId: string, optionIdx: number, correctIndex: number) => {
    const next = { ...answers, [qId]: optionIdx };
    setAnswers(next);

    if (optionIdx === correctIndex) {
      onAwardXp(10, `reading-${qId}`);
      const solved = reading.questions.filter((q) => next[q.id] === q.correctIndex).length;
      if (solved === reading.questions.length) {
        onCompleteSkill();
      }
    }
  };

  return (
    <div className="space-y-8">
      {/* Reading Passage Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="space-y-1">
            <p className="text-xs font-medium text-slate-500">
              نص القراءة
              <span className="mx-2 text-slate-300">·</span>
              {reading.readingTimeAr}
              {isCompleted && (
                <>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-teal-700 font-semibold">مكتملة</span>
                </>
              )}
            </p>
            <h2 className="text-xl font-bold text-slate-900">{reading.titleAr}</h2>
            <p className="font-en text-base font-semibold text-slate-600 text-left">
              {reading.titleEn}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleListenPassage}
              className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                playingAll || loadingAll
                  ? 'border-teal-600 bg-teal-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-700'
              }`}
            >
              {loadingAll ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
              <span>
                {loadingAll
                  ? 'جارٍ التحضير'
                  : playingAll
                    ? 'جارٍ قراءة النص'
                    : 'استمع للنص كاملاً'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowAllTranslations((prev) => !prev)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Languages className="w-4 h-4" />
              <span>{showAllTranslations ? 'إخفاء الترجمة' : 'إظهار الترجمة'}</span>
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-500">
          يمكنك الاستماع لأي جملة بمفردها أو حفظها مباشرة في قائمة «المحفوظات» للمراجعة لاحقاً.
        </p>

        <div className="divide-y divide-slate-100">
          {reading.sentences.map((sentence, idx) => {
            const translationVisible = showAllTranslations || !!visibleSentenceIds[sentence.id];
            return (
              <div key={sentence.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                  <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[220px] min-w-0 space-y-1.5">
                    <p className="font-en break-safe text-base sm:text-lg leading-relaxed font-medium text-slate-900 text-left">
                      <span className="text-xs font-normal text-slate-400 mr-2 tabular-nums">
                        {idx + 1}.
                      </span>
                      {sentence.english}
                    </p>
                    {translationVisible && (
                      <p className="text-sm leading-relaxed text-slate-600">{sentence.arabic}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!showAllTranslations && (
                      <button
                        type="button"
                        onClick={() =>
                          setVisibleSentenceIds((prev) => ({
                            ...prev,
                            [sentence.id]: !prev[sentence.id],
                          }))
                        }
                        className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                      >
                        <Languages className="w-3.5 h-3.5" />
                        <span>{translationVisible ? 'إخفاء' : 'ترجمة'}</span>
                      </button>
                    )}
                    <SpeakButton text={sentence.english} size="sm" labelAr="نطق" />
                    <SaveToggleButton
                      compact
                      saved={isItemSaved(sentence.english)}
                      ariaLabel="حفظ جملة من النص"
                      onToggle={() =>
                        onToggleSave({
                          english: sentence.english,
                          arabic: sentence.arabic,
                          kind: 'sentence',
                          sourceLabelAr: sourceLabel,
                          unitId: unit.id,
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Comprehension Questions */}
      <section className="space-y-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900">أسئلة فهم المقروء</h3>
          <p className="text-sm text-slate-600">
            أجب عن الأسئلة التالية للتأكد من فهمك للنص وكسب نقاط الخبرة.
          </p>
        </div>

        <div className="space-y-4">
          {reading.questions.map((q, idx) => {
            const chosen = answers[q.id];
            const isCorrect = chosen === q.correctIndex;
            return (
              <div
                key={q.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4"
              >
                <p className="text-base font-semibold text-slate-900">
                  <span className="text-teal-700 ml-2 tabular-nums">{idx + 1}.</span>
                  {q.questionAr}
                </p>

                <div className="grid gap-2.5">
                  {q.optionsAr.map((opt, optIdx) => {
                    const isSelected = chosen === optIdx;
                    const isRightOpt = optIdx === q.correctIndex;
                    let cls =
                      'border-slate-200 bg-white text-slate-800 hover:border-teal-300 hover:bg-slate-50/70';
                    if (isSelected && isRightOpt) {
                      cls = 'border-teal-600 bg-teal-50/80 text-teal-950 font-medium';
                    } else if (isSelected && !isRightOpt) {
                      cls = 'border-red-300 bg-red-50/80 text-red-900';
                    }

                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => handleAnswer(q.id, optIdx, q.correctIndex)}
                        className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-right text-sm transition-colors cursor-pointer ${cls}`}
                      >
                        <span>{opt}</span>
                        {isSelected && isRightOpt && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 shrink-0">
                            <CheckCircle2 className="w-4 h-4" />
                            صحيح
                          </span>
                        )}
                        {isSelected && !isRightOpt && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 shrink-0">
                            <XCircle className="w-4 h-4" />
                            غير صحيح
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {isCorrect && (
                  <p className="rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                    {q.explanationAr}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

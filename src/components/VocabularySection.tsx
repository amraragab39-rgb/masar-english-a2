import { useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Layers,
  RotateCcw,
} from 'lucide-react';
import { LearningUnit } from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import { SaveToggleButton, SpeakButton } from './ActionButtons';

interface VocabularySectionProps {
  unit: LearningUnit;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onCompleteSkill: () => void;
  isCompleted: boolean;
}

export function VocabularySection({
  unit,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onCompleteSkill,
  isCompleted,
}: VocabularySectionProps) {
  const [viewMode, setViewMode] = useState<'flashcards' | 'list'>('flashcards');
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [knownIds, setKnownIds] = useState<string[]>([]);

  const items = unit.vocabulary;
  const current = items[index];
  const sourceLabel = `الوحدة ${unit.number}: ${unit.titleAr}`;

  const goTo = (nextIdx: number) => {
    setFlipped(false);
    setIndex((nextIdx + items.length) % items.length);
  };

  const handleMarkKnown = () => {
    if (!knownIds.includes(current.id)) {
      const updated = [...knownIds, current.id];
      setKnownIds(updated);
      onAwardXp(5, `vocab-${current.id}`);
      if (updated.length === items.length) {
        onCompleteSkill();
      }
    }
    if (index < items.length - 1) {
      goTo(index + 1);
    } else {
      setFlipped(false);
    }
  };

  const handleReviewAgain = () => {
    setKnownIds((prev) => prev.filter((id) => id !== current.id));
    if (index < items.length - 1) {
      goTo(index + 1);
    } else {
      setFlipped(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">مفردات الوحدة والبطاقات التعليمية</h2>
          <p className="mt-1 text-sm text-slate-600 tabular-nums">
            {items.length} مفردات أساسية
            <span className="mx-2 text-slate-300">·</span>
            تم إتقان {knownIds.length} من {items.length}
            {isCompleted && (
              <>
                <span className="mx-2 text-slate-300">·</span>
                <span className="font-medium text-teal-700">مكتملة</span>
              </>
            )}
          </p>
        </div>

        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setViewMode('flashcards')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'flashcards'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>وضع البطاقات</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'list'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
            <span>عرض القائمة</span>
          </button>
        </div>
      </div>

      {viewMode === 'flashcards' ? (
        <div className="mx-auto max-w-2xl space-y-5">
          {/* Progress bar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
              <span>
                البطاقة {index + 1} من {items.length}
              </span>
              <span>اضغط على البطاقة لقلبها ورؤية الترجمة والمثال</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
              <div
                className="h-full rounded-full bg-teal-600 transition-all duration-200"
                style={{ width: `${((index + 1) / items.length) * 100}%` }}
              />
            </div>
          </div>

          {/* Interactive Flashcard */}
          <div className="card-perspective">
            <div
              role="button"
              tabIndex={0}
              onClick={() => setFlipped((prev) => !prev)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setFlipped((prev) => !prev);
                }
              }}
              aria-label="اقلب البطاقة التعليمية"
              className={`card-inner min-h-[300px] sm:min-h-[320px] cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-4 rounded-2xl ${
                flipped ? 'is-flipped' : ''
              }`}
            >
              {/* Front: English */}
              <div className="card-face flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-8 max-h-[75dvh] overflow-y-auto">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="text-xs font-medium text-slate-500 min-w-0 break-safe">
                    {current.partOfSpeechAr}
                    <span className="mx-1.5 text-slate-300">·</span>
                    الوجه الإنجليزي
                  </span>
                  <SaveToggleButton
                    compact
                    saved={isItemSaved(current.english)}
                    onToggle={() =>
                      onToggleSave({
                        english: current.english,
                        arabic: current.arabic,
                        kind: 'word',
                        sourceLabelAr: sourceLabel,
                        unitId: unit.id,
                        exampleEn: current.exampleEn,
                        exampleAr: current.exampleAr,
                      })
                    }
                  />
                </div>

                <div className="my-auto py-3 sm:py-5 text-center space-y-3 min-w-0">
                  <p
                    className={`font-en font-bold tracking-tight text-slate-900 break-safe ${
                      current.english.length > 36
                        ? 'text-xl sm:text-2xl leading-snug'
                        : current.english.length > 18
                          ? 'text-2xl sm:text-3xl leading-snug'
                          : 'text-3xl sm:text-4xl'
                    }`}
                  >
                    {current.english}
                  </p>
                  <p className="text-xs sm:text-sm text-slate-500 break-safe">
                    النطق التقريبي: {current.pronunciationAr}
                  </p>
                  <div className="pt-1 flex flex-wrap justify-center">
                    <SpeakButton text={current.english} showSlow />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
                  <span className="break-safe">اضغط في أي مكان على البطاقة لعرض المعنى والمثال</span>
                  {knownIds.includes(current.id) && (
                    <span className="inline-flex items-center gap-1 font-medium text-teal-700 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      تمت المراجعة
                    </span>
                  )}
                </div>
              </div>

              {/* Back: Arabic & Example */}
              <div className="card-face card-face-back flex flex-col justify-between gap-4 rounded-2xl border border-teal-200 bg-white p-4 sm:p-8 max-h-[75dvh] overflow-y-auto">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="text-xs font-medium text-teal-700 shrink-0">المعنى والمثال</span>
                  <SaveToggleButton
                    compact
                    saved={isItemSaved(current.english)}
                    onToggle={() =>
                      onToggleSave({
                        english: current.english,
                        arabic: current.arabic,
                        kind: 'word',
                        sourceLabelAr: sourceLabel,
                        unitId: unit.id,
                        exampleEn: current.exampleEn,
                        exampleAr: current.exampleAr,
                      })
                    }
                  />
                </div>

                <div className="my-auto py-2 space-y-4 min-w-0">
                  <div className="text-center space-y-1 min-w-0">
                    <p
                      className={`font-bold text-slate-900 break-safe leading-snug ${
                        current.arabic.length > 40
                          ? 'text-lg sm:text-2xl'
                          : 'text-xl sm:text-3xl'
                      }`}
                    >
                      {current.arabic}
                    </p>
                    <p className="font-en text-sm sm:text-base font-medium text-slate-500 break-safe">
                      {current.english}
                    </p>
                  </div>

                  <div className="rounded-xl bg-slate-50 p-3.5 sm:p-4 space-y-2.5 min-w-0">
                    <div className="space-y-1 text-right min-w-0">
                      <p className="font-en text-sm sm:text-base font-medium text-slate-900 text-left leading-relaxed break-safe">
                        {current.exampleEn}
                      </p>
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed break-safe">
                        {current.exampleAr}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <SpeakButton text={current.exampleEn} size="sm" labelAr="استمع للمثال" />
                      <SaveToggleButton
                        compact
                        saved={isItemSaved(current.exampleEn)}
                        ariaLabel="حفظ جملة المثال"
                        onToggle={() =>
                          onToggleSave({
                            english: current.exampleEn,
                            arabic: current.exampleAr,
                            kind: 'sentence',
                            sourceLabelAr: sourceLabel,
                            unitId: unit.id,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-100 pt-3 text-center text-xs text-slate-500">
                  اضغط مرة أخرى للعودة إلى الوجه الإنجليزي
                </div>
              </div>
            </div>
          </div>

          {/* Action Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => goTo(index - 1)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
                <span>السابق</span>
              </button>
              <button
                type="button"
                onClick={() => goTo(index + 1)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReviewAgain}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:border-amber-300 hover:text-amber-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>أعد لاحقاً</span>
              </button>
              <button
                type="button"
                onClick={handleMarkKnown}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>أعرفها (+5 XP)</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Vocabulary Table / List View */
        <div className="divide-y divide-slate-200/80 rounded-2xl border border-slate-200 bg-white">
          {items.map((item) => {
            const wordSaved = isItemSaved(item.english);
            const exampleSaved = isItemSaved(item.exampleEn);
            return (
              <div key={item.id} className="p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-baseline gap-3">
                      <span className="font-en text-xl font-bold text-slate-900">
                        {item.english}
                      </span>
                      <span className="text-base font-semibold text-teal-800">{item.arabic}</span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {item.partOfSpeechAr}
                      <span className="mx-2 text-slate-300">·</span>
                      النطق: {item.pronunciationAr}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <SpeakButton text={item.english} showSlow size="sm" />
                    <SaveToggleButton
                      compact
                      saved={wordSaved}
                      onToggle={() =>
                        onToggleSave({
                          english: item.english,
                          arabic: item.arabic,
                          kind: 'word',
                          sourceLabelAr: sourceLabel,
                          unitId: unit.id,
                          exampleEn: item.exampleEn,
                          exampleAr: item.exampleAr,
                        })
                      }
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <p className="font-en text-sm font-medium text-slate-800 text-left">
                      {item.exampleEn}
                    </p>
                    <p className="text-xs text-slate-600">{item.exampleAr}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <SpeakButton text={item.exampleEn} size="sm" labelAr="المثال" />
                    <SaveToggleButton
                      compact
                      saved={exampleSaved}
                      ariaLabel="حفظ جملة المثال"
                      onToggle={() =>
                        onToggleSave({
                          english: item.exampleEn,
                          arabic: item.exampleAr,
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
      )}
    </div>
  );
}

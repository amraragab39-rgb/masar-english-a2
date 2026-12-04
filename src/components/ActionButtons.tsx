import { useState } from 'react';
import { Bookmark, BookmarkCheck, Loader2, Volume2, Snail } from 'lucide-react';
import { speakEnglish, stopSpeaking } from '../utils/speech';

interface SpeakButtonProps {
  text: string;
  showSlow?: boolean;
  size?: 'sm' | 'md';
  labelAr?: string;
}

export function SpeakButton({
  text,
  showSlow = false,
  size = 'md',
  labelAr,
}: SpeakButtonProps) {
  const [activeMode, setActiveMode] = useState<'normal' | 'slow' | null>(null);
  const [loadingMode, setLoadingMode] = useState<'normal' | 'slow' | null>(null);

  const handlePlay = (rate: number, mode: 'normal' | 'slow') => {
    if (activeMode === mode || loadingMode === mode) {
      stopSpeaking();
      setActiveMode(null);
      setLoadingMode(null);
      return;
    }

    speakEnglish(text, {
      rate,
      onLoadingChange: (isLoading) => {
        setLoadingMode(isLoading ? mode : null);
      },
      onStart: () => {
        setLoadingMode(null);
        setActiveMode(mode);
      },
      onEnd: () => {
        setLoadingMode(null);
        setActiveMode(null);
      },
      onError: () => {
        setLoadingMode(null);
        setActiveMode(null);
      },
    });
  };

  const baseSize = size === 'sm' ? 'min-h-10 px-3 py-1.5 text-xs' : 'min-h-11 px-4 py-2 text-sm';

  return (
    <div className="inline-flex flex-wrap items-center gap-2 max-w-full shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handlePlay(0.95, 'normal');
        }}
        aria-label={`استمع إلى النطق: ${text}`}
        className={`inline-flex items-center justify-center gap-2 rounded-lg border font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-2 ${baseSize} ${
          activeMode === 'normal' || loadingMode === 'normal'
            ? 'border-teal-600 bg-teal-600 text-white'
            : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:text-teal-700'
        }`}
      >
        {loadingMode === 'normal' ? (
          <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
        ) : (
          <Volume2 className="w-4 h-4 shrink-0" />
        )}
        <span>
          {loadingMode === 'normal'
            ? 'جارٍ التحضير'
            : activeMode === 'normal'
              ? 'جارٍ النطق'
              : (labelAr ?? 'استمع')}
        </span>
      </button>

      {showSlow && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handlePlay(0.68, 'slow');
          }}
          aria-label={`استمع ببطء: ${text}`}
          title="استمع بسرعة بطيئة"
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-2 ${baseSize} ${
            activeMode === 'slow' || loadingMode === 'slow'
              ? 'border-teal-600 bg-teal-50 text-teal-800'
              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
          }`}
        >
          {loadingMode === 'slow' ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Snail className="w-4 h-4 shrink-0" />
          )}
          <span>{loadingMode === 'slow' ? 'جارٍ التحضير' : 'بطيء'}</span>
        </button>
      )}
    </div>
  );
}

interface SaveToggleButtonProps {
  saved: boolean;
  onToggle: () => void;
  compact?: boolean;
  ariaLabel?: string;
}

export function SaveToggleButton({
  saved,
  onToggle,
  compact = false,
  ariaLabel,
}: SaveToggleButtonProps) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-pressed={saved}
      aria-label={ariaLabel ?? (saved ? 'إزالة من المحفوظات' : 'حفظ في محفوظاتي')}
      title={saved ? 'محفوظ في قائمة المراجعة — اضغط للإزالة' : 'حفظ في محفوظاتي للمراجعة'}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-2 ${
        compact ? 'min-h-10 px-2.5 py-1.5 text-xs' : 'min-h-11 px-3.5 py-2 text-sm'
      } ${
        saved
          ? 'border-teal-600 bg-teal-50 text-teal-800 hover:bg-teal-100/80'
          : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:text-teal-700'
      }`}
    >
      {saved ? (
        <BookmarkCheck className="w-4 h-4 shrink-0 text-teal-700" />
      ) : (
        <Bookmark className="w-4 h-4 shrink-0" />
      )}
      <span>{saved ? 'محفوظ' : 'حفظ'}</span>
    </button>
  );
}

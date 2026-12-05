import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Loader2, Repeat, Volume2, Snail } from 'lucide-react';
import {
  getActivePlaybackSessionId,
  speakEnglish,
  stopSpeaking,
  subscribePlaybackSession,
} from '../utils/speech';

interface SpeakButtonProps {
  text: string;
  showSlow?: boolean;
  showRepeat?: boolean;
  rate?: number;
  size?: 'sm' | 'md';
  labelAr?: string;
}

type SpeakMode = 'normal' | 'slow' | 'loop';

export function SpeakButton({
  text,
  showSlow = false,
  showRepeat = true,
  rate = 0.95,
  size = 'md',
  labelAr,
}: SpeakButtonProps) {
  const [activeMode, setActiveMode] = useState<SpeakMode | null>(null);
  const [loadingMode, setLoadingMode] = useState<SpeakMode | null>(null);
  const ownedSessionIdRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribePlaybackSession((sessionId) => {
      if (ownedSessionIdRef.current !== null && ownedSessionIdRef.current !== sessionId) {
        ownedSessionIdRef.current = null;
        if (mountedRef.current) {
          setActiveMode(null);
          setLoadingMode(null);
        }
      }
    });

    return () => {
      mountedRef.current = false;
      unsubscribe();
      if (
        ownedSessionIdRef.current !== null &&
        ownedSessionIdRef.current === getActivePlaybackSessionId()
      ) {
        ownedSessionIdRef.current = null;
        stopSpeaking();
      }
    };
  }, []);

  const handlePlay = (playbackRate: number, mode: SpeakMode, loop = false) => {
    if (activeMode === mode || loadingMode === mode) {
      ownedSessionIdRef.current = null;
      stopSpeaking();
      setActiveMode(null);
      setLoadingMode(null);
      return;
    }

    setActiveMode(null);
    setLoadingMode(null);

    speakEnglish(text, {
      rate: playbackRate,
      loop,
      onSessionStart: (sessionId) => {
        ownedSessionIdRef.current = sessionId;
      },
      onLoadingChange: (isLoading) => {
        if (!mountedRef.current) return;
        setLoadingMode(isLoading ? mode : null);
      },
      onStart: () => {
        if (!mountedRef.current) return;
        setLoadingMode(null);
        setActiveMode(mode);
      },
      onEnd: () => {
        ownedSessionIdRef.current = null;
        if (!mountedRef.current) return;
        setLoadingMode(null);
        setActiveMode(null);
      },
      onError: () => {
        ownedSessionIdRef.current = null;
        if (!mountedRef.current) return;
        setLoadingMode(null);
        setActiveMode(null);
      },
    });
  };

  const baseSize = size === 'sm' ? 'min-h-10 px-3 py-1.5 text-xs' : 'min-h-11 px-4 py-2 text-sm';
  const repeatSize = size === 'sm' ? 'min-h-10 px-2.5 py-1.5 text-xs' : 'min-h-11 px-3 py-2 text-sm';
  const isLoopActive = activeMode === 'loop' || loadingMode === 'loop';

  return (
    <div className="inline-flex flex-wrap items-center gap-2 max-w-full shrink-0">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handlePlay(rate, 'normal', false);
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

      {showRepeat && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const loopRate = activeMode === 'slow' ? 0.68 : rate;
            handlePlay(loopRate, 'loop', true);
          }}
          aria-pressed={isLoopActive}
          aria-label={isLoopActive ? `إيقاف تكرار الجملة: ${text}` : `تكرار الجملة باستمرار: ${text}`}
          title={isLoopActive ? 'إيقاف التكرار' : 'تكرار الجملة باستمرار'}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-teal-600 focus-visible:outline-offset-2 ${repeatSize} ${
            isLoopActive
              ? 'border-teal-600 bg-teal-600 text-white shadow-xs'
              : 'border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:text-teal-700'
          }`}
        >
          {loadingMode === 'loop' ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Repeat className="w-4 h-4 shrink-0" />
          )}
          <span>
            {loadingMode === 'loop'
              ? 'جارٍ التحضير'
              : activeMode === 'loop'
                ? 'إيقاف التكرار'
                : 'تكرار'}
          </span>
        </button>
      )}

      {showSlow && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handlePlay(0.68, 'slow', false);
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

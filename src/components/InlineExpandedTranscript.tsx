import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Pause, Play } from 'lucide-react';
import { SavedTranscriptRecord, TranscriptSentence } from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import { useTtsPrefetch } from '../hooks/useTtsPrefetch';
import { getStoredAudioClip } from '../utils/audioStorage';
import { stopSpeaking, subscribePlaybackSession } from '../utils/speech';
import { attachEstimatedTimings, formatDuration } from '../utils/transcript';
import { SaveToggleButton, SpeakButton } from './ActionButtons';

interface InlineExpandedTranscriptProps {
  record: SavedTranscriptRecord;
  hasStoredAudio: boolean;
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onOpenFullView: () => void;
}

export function InlineExpandedTranscript({
  record,
  hasStoredAudio,
  isItemSaved,
  onToggleSave,
  onOpenFullView,
}: InlineExpandedTranscriptProps) {
  const [inlineAudioUrl, setInlineAudioUrl] = useState<string | null>(null);
  const [inlineAudioDuration, setInlineAudioDuration] = useState<number>(0);
  const [isLoadingAudio, setIsLoadingAudio] = useState<boolean>(hasStoredAudio);
  const [inlinePlaybackRate, setInlinePlaybackRate] = useState<number>(1);
  const [playingOriginalId, setPlayingOriginalId] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const segmentEndRef = useRef<number | null>(null);

  // Stop any playing/looping sentence when this accordion collapses or unmounts,
  // and pause original audio if TTS playback starts elsewhere
  useEffect(() => {
    const unsubscribe = subscribePlaybackSession(() => {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
      segmentEndRef.current = null;
      setPlayingOriginalId(null);
    });
    return () => {
      unsubscribe();
      stopSpeaking();
    };
  }, [record.id]);

  // Background prefetch Gemini TTS for the expanded record's sentences (max 20, concurrency 2)
  const prefetchTexts = useMemo(
    () => record.sentences.map((s) => s.english),
    [record.sentences]
  );
  useTtsPrefetch(prefetchTexts, record.sentences.length > 0);

  // Lazy-load original audio from IndexedDB when expanded (if this record has stored audio)
  useEffect(() => {
    if (!hasStoredAudio) {
      setInlineAudioUrl(null);
      setInlineAudioDuration(0);
      setIsLoadingAudio(false);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setIsLoadingAudio(true);

    void getStoredAudioClip(record.id)
      .then((clip) => {
        if (cancelled) return;
        if (clip && clip.blob.size > 0) {
          createdUrl = URL.createObjectURL(clip.blob);
          setInlineAudioUrl(createdUrl);
          const dur =
            clip.duration && Number.isFinite(clip.duration) && clip.duration > 0
              ? clip.duration
              : 0;
          setInlineAudioDuration(dur);
        } else {
          setInlineAudioUrl(null);
          setInlineAudioDuration(0);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingAudio(false);
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        try {
          URL.revokeObjectURL(createdUrl);
        } catch {
          // Ignore revoke errors
        }
      }
    };
  }, [record.id, hasStoredAudio]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = inlinePlaybackRate;
    }
  }, [inlinePlaybackRate, inlineAudioUrl]);

  const timedSentences: TranscriptSentence[] = useMemo(() => {
    if (inlineAudioUrl && inlineAudioDuration > 0) {
      return attachEstimatedTimings(record.sentences, inlineAudioDuration);
    }
    return record.sentences;
  }, [record.sentences, inlineAudioUrl, inlineAudioDuration]);

  const handleLoadedMetadata = () => {
    const dur = audioRef.current?.duration ?? 0;
    if (Number.isFinite(dur) && dur > 0) {
      setInlineAudioDuration(dur);
    }
  };

  const handleTimeUpdate = () => {
    const el = audioRef.current;
    if (!el || segmentEndRef.current === null) return;
    if (el.currentTime >= segmentEndRef.current) {
      el.pause();
      segmentEndRef.current = null;
      setPlayingOriginalId(null);
    }
  };

  const togglePlayOriginalSentence = (sentence: TranscriptSentence) => {
    const el = audioRef.current;
    if (!el || !inlineAudioUrl || sentence.startSec === undefined || sentence.endSec === undefined) {
      return;
    }

    stopSpeaking();

    if (playingOriginalId === sentence.id) {
      el.pause();
      segmentEndRef.current = null;
      setPlayingOriginalId(null);
      return;
    }

    el.currentTime = Math.max(0, sentence.startSec);
    el.playbackRate = inlinePlaybackRate;
    segmentEndRef.current = sentence.endSec;
    setPlayingOriginalId(sentence.id);
    void el.play().catch(() => {
      setPlayingOriginalId(null);
      segmentEndRef.current = null;
    });
  };

  return (
    <div className="mt-3 rounded-xl border border-slate-200/90 bg-[#FAFBFD] p-4 sm:p-5 space-y-4">
      {/* Inline Original Audio Player (for audio uploads / recordings with stored clip) */}
      {hasStoredAudio && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-2.5">
          {isLoadingAudio ? (
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-teal-700 shrink-0" />
              <span>جارٍ تحميل المقطع الصوتي الأصلي…</span>
            </div>
          ) : inlineAudioUrl ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700">
                  المقطع الصوتي الأصلي
                  {inlineAudioDuration > 0 && (
                    <span className="mr-1.5 font-normal text-slate-500 tabular-nums">
                      ({formatDuration(inlineAudioDuration)})
                    </span>
                  )}
                </p>

                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  {[
                    { rate: 0.75, label: 'بطيء 0.75x' },
                    { rate: 1, label: 'عادي 1x' },
                  ].map((opt) => (
                    <button
                      key={opt.rate}
                      type="button"
                      onClick={() => setInlinePlaybackRate(opt.rate)}
                      className={`min-h-8 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        inlinePlaybackRate === opt.rate
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <audio
                ref={audioRef}
                src={inlineAudioUrl}
                controls
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onEnded={() => {
                  setPlayingOriginalId(null);
                  segmentEndRef.current = null;
                }}
                className="w-full h-10"
              />
            </>
          ) : (
            <p className="text-xs text-slate-500">
              المقطع الصوتي الأصلي غير متوفر محلياً — يمكنك الاستماع لجميع الجمل بالنطق الصوتي أدناه.
            </p>
          )}
        </div>
      )}

      {/* Inline Sentences List */}
      {timedSentences.length === 0 ? (
        <p className="text-xs text-slate-500">لا توجد جمل محفوظة داخل هذا التفريغ.</p>
      ) : (
        <div className="divide-y divide-slate-200/70 rounded-xl border border-slate-200/80 bg-white overflow-hidden">
          {timedSentences.map((sentence, idx) => {
            const canPlayOriginal = Boolean(
              inlineAudioUrl &&
                sentence.startSec !== undefined &&
                sentence.endSec !== undefined &&
                sentence.endSec > sentence.startSec
            );
            const isPlayingOriginal = playingOriginalId === sentence.id;
            const saved = isItemSaved(sentence.english);

            return (
              <div key={sentence.id} className="p-3.5 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3 min-w-0">
                  <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[210px] min-w-0 space-y-1">
                    <p
                      dir="ltr"
                      className="font-en break-safe text-sm sm:text-base font-medium leading-relaxed text-slate-900 text-left"
                    >
                      <span className="text-xs font-normal text-slate-400 mr-2 tabular-nums">
                        {idx + 1}.
                      </span>
                      {sentence.english}
                    </p>
                    {sentence.arabic ? (
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {sentence.arabic}
                      </p>
                    ) : (
                      <p className="text-xs text-slate-400">بدون ترجمة عربية بعد</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canPlayOriginal && (
                      <button
                        type="button"
                        onClick={() => togglePlayOriginalSentence(sentence)}
                        className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isPlayingOriginal
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white'
                        }`}
                      >
                        {isPlayingOriginal ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>إيقاف الأصلي</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>الصوت الأصلي</span>
                          </>
                        )}
                      </button>
                    )}

                    <SpeakButton
                      text={sentence.english}
                      rate={inlinePlaybackRate}
                      size="sm"
                      showSlow
                      labelAr={canPlayOriginal ? 'نطق واضح' : 'استمع'}
                    />

                    <SaveToggleButton
                      compact
                      saved={saved}
                      ariaLabel={`حفظ الجملة في محفوظاتي: ${sentence.english}`}
                      onToggle={() =>
                        onToggleSave({
                          english: sentence.english,
                          arabic:
                            sentence.arabic.trim() ||
                            (record.sourceType === 'youtube'
                              ? 'جملة محفوظة من فيديو يوتيوب (يمكنك تعديل الترجمة من المحفوظات)'
                              : 'جملة محفوظة من مقطع صوتي (يمكنك تعديل الترجمة من المحفوظات)'),
                          kind: 'sentence',
                          sourceLabelAr:
                            record.sourceType === 'youtube'
                              ? `يوتيوب: ${record.title || 'فيديو يوتيوب'}`
                              : `مقطع صوتي: ${record.title || 'تفريغ صوتي'}`,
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

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
        <span className="tabular-nums">{record.sentences.length} جملة</span>
        <button
          type="button"
          onClick={onOpenFullView}
          className="font-semibold text-teal-700 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
        >
          فتح في العرض الكامل للتعديل والترجمة
        </button>
      </div>
    </div>
  );
}

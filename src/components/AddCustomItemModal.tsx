import { FocusEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Sparkles, Volume2, X } from 'lucide-react';
import { CEFRLevel, SavedItemKind } from '../types/learning';
import { CustomItemInput } from '../hooks/useLearningStore';
import { speakEnglish } from '../utils/speech';
import { callUserGeminiAutoFillItem } from '../utils/userGemini';

interface AddCustomItemModalProps {
  isOpen: boolean;
  learnerLevel: CEFRLevel;
  userApiKey: string | null;
  onClose: () => void;
  onAdd: (input: CustomItemInput) => boolean;
}

export function AddCustomItemModal({
  isOpen,
  learnerLevel,
  userApiKey,
  onClose,
  onAdd,
}: AddCustomItemModalProps) {
  const [english, setEnglish] = useState('');
  const [arabic, setArabic] = useState('');
  const [kind, setKind] = useState<SavedItemKind>('word');
  const [exampleEn, setExampleEn] = useState('');
  const [noteAr, setNoteAr] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [isAutoFilling, setIsAutoFilling] = useState(false);
  const [autoFillStatus, setAutoFillStatus] = useState<string | null>(null);
  const [autoFillError, setAutoFillError] = useState<string | null>(null);

  const requestNonceRef = useRef(0);
  const lastBlurKeyRef = useRef<string | null>(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  useEffect(() => {
    if (!isOpen) {
      // Cancel any in-flight auto-fill cleanly when closed
      requestNonceRef.current += 1;
      setIsAutoFilling(false);
      setAutoFillStatus(null);
      setAutoFillError(null);
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const runAutoFill = async (trigger: 'button' | 'blur') => {
    const trimmedEn = english.trim();
    if (!trimmedEn) {
      if (trigger === 'button') {
        setAutoFillError('اكتب الكلمة أو الجملة بالإنجليزية أولاً ثم اضغط «ملء تلقائي».');
      }
      return;
    }

    if (isAutoFilling) return;

    const targetKind = kind;
    const hasEmptyTarget =
      targetKind === 'word'
        ? !arabic.trim() || !exampleEn.trim() || !noteAr.trim()
        : !arabic.trim() || !noteAr.trim();

    if (!hasEmptyTarget) {
      if (trigger === 'button') {
        setAutoFillError('جميع الحقول ممتلئة بالفعل — امسح أي حقل تريد إعادة ملئه تلقائياً.');
      }
      return;
    }

    const nonce = ++requestNonceRef.current;
    setIsAutoFilling(true);
    setAutoFillError(null);
    setAutoFillStatus(null);
    setError(null);

    const slowTimer = window.setTimeout(() => {
      if (isOpenRef.current && requestNonceRef.current === nonce) {
        setAutoFillStatus('الخادم مضغوط، بنعيد المحاولة تلقائيًا...');
      }
    }, 5500);

    try {
      let result: { arabic: string; exampleEn: string; noteAr: string };

      if (userApiKey) {
        result = await callUserGeminiAutoFillItem(
          userApiKey,
          { english: trimmedEn, kind: targetKind, level: learnerLevel },
          (msg) => {
            if (isOpenRef.current && requestNonceRef.current === nonce) {
              setAutoFillStatus(msg);
            }
          }
        );
      } else {
        const res = await fetch('/api/autofill-item', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            english: trimmedEn,
            kind: targetKind,
            level: learnerLevel,
          }),
        });

        const payload = (await res.json().catch(() => null)) as {
          arabic?: string;
          exampleEn?: string;
          noteAr?: string;
          error?: string;
        } | null;

        if (!res.ok || !payload || !payload.arabic) {
          throw new Error(
            payload?.error || 'تعذّر الملء التلقائي حالياً. يمكنك إكمال الحقول يدوياً.'
          );
        }

        result = {
          arabic: payload.arabic,
          exampleEn: payload.exampleEn ?? '',
          noteAr: payload.noteAr ?? '',
        };
      }

      if (!isOpenRef.current || requestNonceRef.current !== nonce) {
        return;
      }

      // Only fill fields that are still empty — never overwrite manual input
      if (result.arabic) {
        setArabic((prev) => (prev.trim() ? prev : result.arabic));
      }
      if (targetKind === 'word' && result.exampleEn) {
        setExampleEn((prev) => (prev.trim() ? prev : result.exampleEn));
      }
      if (result.noteAr) {
        setNoteAr((prev) => (prev.trim() ? prev : result.noteAr));
      }
    } catch (err: unknown) {
      if (!isOpenRef.current || requestNonceRef.current !== nonce) {
        return;
      }
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'تعذّر الملء التلقائي حالياً. يمكنك إكمال الحقول يدوياً.';
      setAutoFillError(msg);
    } finally {
      window.clearTimeout(slowTimer);
      if (requestNonceRef.current === nonce) {
        setIsAutoFilling(false);
        setAutoFillStatus(null);
      }
    }
  };

  const handleEnglishBlur = (e: FocusEvent<HTMLInputElement>) => {
    const nextTarget = e.relatedTarget as HTMLElement | null;
    if (
      nextTarget?.dataset?.modalClose === 'true' ||
      nextTarget?.dataset?.autofillBtn === 'true' ||
      nextTarget?.dataset?.kindBtn === 'true'
    ) {
      return;
    }

    const trimmedEn = english.trim();
    if (trimmedEn.length < 2 || arabic.trim() || isAutoFilling) {
      return;
    }

    const blurKey = `${kind}::${trimmedEn.toLowerCase()}`;
    if (lastBlurKeyRef.current === blurKey) {
      return;
    }
    lastBlurKeyRef.current = blurKey;
    void runAutoFill('blur');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!english.trim() || !arabic.trim()) {
      setError('يرجى إدخال النص الإنجليزي والترجمة العربية معاً.');
      return;
    }

    const ok = onAdd({
      english: english.trim(),
      arabic: arabic.trim(),
      kind,
      exampleEn: kind === 'word' ? exampleEn.trim() || undefined : undefined,
      noteAr: noteAr.trim() || undefined,
    });

    if (ok) {
      requestNonceRef.current += 1;
      lastBlurKeyRef.current = null;
      setEnglish('');
      setArabic('');
      setKind('word');
      setExampleEn('');
      setNoteAr('');
      setError(null);
      setAutoFillError(null);
      setAutoFillStatus(null);
      setIsAutoFilling(false);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-custom-title"
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 shadow-xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 id="add-custom-title" className="text-xl font-bold text-slate-900">
              إضافة كلمة أو جملة خاصة بك
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              تُحفظ مباشرة في «المحفوظات» لتتمكن من سماع نطقها ومراجعتها كبطاقات تعليمية.
            </p>
          </div>
          <button
            type="button"
            data-modal-close="true"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Kind segmented control */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">النوع</label>
            <div className="inline-flex w-full items-center gap-1 rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                data-kind-btn="true"
                onClick={() => {
                  setKind('word');
                  setAutoFillError(null);
                }}
                className={`flex-1 min-h-10 rounded-md px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                  kind === 'word'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                كلمة أو تعبير
              </button>
              <button
                type="button"
                data-kind-btn="true"
                onClick={() => {
                  setKind('sentence');
                  setAutoFillError(null);
                }}
                className={`flex-1 min-h-10 rounded-md px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                  kind === 'sentence'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                جملة كاملة
              </button>
            </div>
          </div>

          {/* English Input + Preview Audio + Auto-fill */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="custom-en" className="text-xs font-semibold text-slate-700">
                النص بالإنجليزية *
              </label>
              <button
                type="button"
                disabled={!english.trim()}
                onClick={() => speakEnglish(english.trim())}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800 disabled:opacity-40 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>اختبار النطق</span>
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="custom-en"
                type="text"
                dir="ltr"
                value={english}
                onChange={(e) => {
                  setEnglish(e.target.value);
                  if (error) setError(null);
                  if (autoFillError) setAutoFillError(null);
                }}
                onBlur={handleEnglishBlur}
                placeholder={
                  kind === 'word' ? 'e.g. appointment' : 'e.g. I have an appointment at three.'
                }
                className="font-en flex-1 min-w-0 min-h-12 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
              <button
                type="button"
                data-autofill-btn="true"
                disabled={isAutoFilling || !english.trim()}
                onClick={() => void runAutoFill('button')}
                className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/80 px-4 py-2.5 text-xs sm:text-sm font-semibold text-teal-800 hover:bg-teal-100/80 hover:border-teal-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isAutoFilling ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>جارٍ الملء...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>ملء تلقائي</span>
                  </>
                )}
              </button>
            </div>

            {isAutoFilling && autoFillStatus && (
              <p role="status" aria-live="polite" className="text-xs font-medium text-teal-800">
                {autoFillStatus}
              </p>
            )}
            {autoFillError && !isAutoFilling && (
              <p role="alert" className="text-xs font-medium text-amber-800">
                {autoFillError}
              </p>
            )}
          </div>

          {/* Arabic Translation */}
          <div className="space-y-1.5">
            <label htmlFor="custom-ar" className="block text-xs font-semibold text-slate-700">
              الترجمة بالعربية *
            </label>
            <input
              id="custom-ar"
              type="text"
              dir="rtl"
              value={arabic}
              onChange={(e) => {
                setArabic(e.target.value);
                if (error) setError(null);
              }}
              placeholder={kind === 'word' ? 'مثال: موعد' : 'مثال: لدي موعد في الساعة الثالثة.'}
              className="w-full min-h-12 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          {/* Optional Example */}
          {kind === 'word' && (
            <div className="space-y-1.5">
              <label htmlFor="custom-ex" className="block text-xs font-semibold text-slate-700">
                جملة مثال بالإنجليزية (اختياري)
              </label>
              <input
                id="custom-ex"
                type="text"
                dir="ltr"
                value={exampleEn}
                onChange={(e) => setExampleEn(e.target.value)}
                placeholder="e.g. I booked an appointment for tomorrow."
                className="font-en w-full min-h-11 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>
          )}

          {/* Optional Note */}
          <div className="space-y-1.5">
            <label htmlFor="custom-note" className="block text-xs font-semibold text-slate-700">
              ملاحظة شخصية أو طريقة نطق (اختياري)
            </label>
            <input
              id="custom-note"
              type="text"
              dir="rtl"
              value={noteAr}
              onChange={(e) => setNoteAr(e.target.value)}
              placeholder={
                kind === 'word'
                  ? 'مثال: اسم — تُستخدم في الاجتماعات الرسمية'
                  : 'مثال: appointment = موعد · at three = في الثالثة'
              }
              className="w-full min-h-11 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-700">{error}</p>}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              data-modal-close="true"
              onClick={onClose}
              className="min-h-11 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white hover:bg-teal-700 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>حفظ في محفوظاتي</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

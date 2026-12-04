import { FormEvent, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';

interface GeminiKeyPromptModalProps {
  isOpen: boolean;
  initialKey?: string | null;
  contextHintAr?: string | null;
  onClose: () => void;
  onSaveKey: (rawKey: string) => void;
}

export function GeminiKeyPromptModal({
  isOpen,
  initialKey,
  contextHintAr,
  onClose,
  onSaveKey,
}: GeminiKeyPromptModalProps) {
  const [draftKey, setDraftKey] = useState(initialKey ?? '');
  const [showKey, setShowKey] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftKey(initialKey ?? '');
      setShowKey(false);
      setErrorText(null);
    }
  }, [isOpen, initialKey]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = draftKey.trim();
    if (!cleaned) {
      setErrorText('يرجى لصق مفتاح Gemini API أولاً ثم الضغط على «حفظ».');
      return;
    }
    onSaveKey(cleaned);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gemini-key-sheet-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5 sm:p-6">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 border border-teal-100">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2
                id="gemini-key-sheet-title"
                className="text-lg sm:text-xl font-bold text-slate-900 leading-snug"
              >
                فعّل مميزات الذكاء الاصطناعي بمفتاحك المجاني
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {contextHintAr ||
                  'تعمل مميزات الذكاء الاصطناعي (مدرب المحادثة، قصة اليوم، تفريغ الصوت، الترجمة، الملء التلقائي، وصوت Gemini) بمفتاحك المجاني الخاص فقط.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* (a) Short Steps to Get a Free Key */}
          <div className="rounded-xl border border-slate-200 bg-[#FAFBFD] p-4 space-y-3">
            <p className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
              <span>خطوات الحصول على مفتاح مجاني في دقيقة واحدة:</span>
            </p>
            <ol className="space-y-2 text-xs sm:text-sm text-slate-700 leading-relaxed list-decimal pr-5">
              <li>
                افتح{' '}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline underline-offset-4"
                >
                  <span>Google AI Studio</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>{' '}
                وسجّل الدخول بحساب Google.
              </li>
              <li>
                اضغط على{' '}
                <span dir="ltr" className="font-semibold text-slate-900">
                  Get API key
                </span>{' '}
                ثم{' '}
                <span dir="ltr" className="font-semibold text-slate-900">
                  Create API key
                </span>{' '}
                وانسخ المفتاح.
              </li>
              <li>الصق المفتاح في الحقل أدناه واضغط «حفظ» للبدء فوراً.</li>
            </ol>
          </div>

          {/* (b) Paste Field + Save Button right in the sheet */}
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="sheet-gemini-api-key"
                className="block text-sm font-bold text-slate-900"
              >
                مفتاح Gemini API الخاص بك
              </label>
              <div className="relative">
                <input
                  id="sheet-gemini-api-key"
                  type={showKey ? 'text' : 'password'}
                  dir="ltr"
                  value={draftKey}
                  onChange={(e) => {
                    setDraftKey(e.target.value);
                    if (errorText) setErrorText(null);
                  }}
                  placeholder="AIzaSy..."
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  className="w-full min-h-12 rounded-xl border border-slate-200 bg-slate-50/50 pl-12 pr-4 py-2.5 text-left text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                  className="absolute inset-y-0 left-1.5 my-auto flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {errorText && (
                <p role="alert" className="text-xs font-medium text-amber-800">
                  {errorText}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                className="flex-1 min-h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>حفظ</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors cursor-pointer"
              >
                لاحقاً
              </button>
            </div>
          </form>

          {/* (c) Privacy Note */}
          <div className="flex items-start gap-2.5 rounded-xl border border-teal-200/70 bg-teal-50/50 p-3.5 text-xs leading-relaxed text-teal-950">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <p>
              <strong>خصوصيتك محفوظة:</strong> يبقى مفتاحك على جهازك فقط (داخل المتصفح) ويُرسل
              مباشرة إلى خوادم <span dir="ltr" className="font-semibold">Google</span> فقط عند
              استخدامك لمميزات الذكاء الاصطناعي، ولا يصل إلى مطوّر التطبيق أو أي خادم آخر.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

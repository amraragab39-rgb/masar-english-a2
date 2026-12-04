import { FormEvent, useEffect, useState } from 'react';
import {
  AlertCircle,
  Cloud,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import { mapFirebaseAuthErrorAr } from '../utils/firebase';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSignInGoogle: () => Promise<{ redirected: boolean }>;
  onSignInEmail: (email: string, password: string) => Promise<void>;
  onCreateAccount: (email: string, password: string, displayName?: string) => Promise<void>;
}

export function AuthModal({
  isOpen,
  onClose,
  onSignInGoogle,
  onSignInEmail,
  onCreateAccount,
}: AuthModalProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmittingGoogle, setIsSubmittingGoogle] = useState(false);
  const [isSubmittingEmail, setIsSubmittingEmail] = useState(false);
  const [errorAr, setErrorAr] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setErrorAr(null);
    setIsSubmittingGoogle(false);
    setIsSubmittingEmail(false);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isBusy = isSubmittingGoogle || isSubmittingEmail;

  const handleGoogleClick = async () => {
    if (isBusy) return;
    setErrorAr(null);
    setIsSubmittingGoogle(true);
    try {
      const res = await onSignInGoogle();
      if (!res.redirected) {
        onClose();
      }
    } catch (err: unknown) {
      setErrorAr(mapFirebaseAuthErrorAr(err));
    } finally {
      setIsSubmittingGoogle(false);
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorAr('يرجى إدخال بريد إلكتروني صحيح.');
      return;
    }
    if (password.length < 6) {
      setErrorAr('يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.');
      return;
    }

    setErrorAr(null);
    setIsSubmittingEmail(true);
    try {
      if (mode === 'signin') {
        await onSignInEmail(trimmedEmail, password);
      } else {
        await onCreateAccount(trimmedEmail, password, displayName.trim() || undefined);
      }
      setPassword('');
      onClose();
    } catch (err: unknown) {
      setErrorAr(mapFirebaseAuthErrorAr(err));
    } finally {
      setIsSubmittingEmail(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 shadow-xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-100">
              <Cloud className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 id="auth-modal-title" className="text-lg sm:text-xl font-bold text-slate-900">
                تسجيل الدخول ومزامنة تقدمك
              </h2>
              <p className="text-xs sm:text-sm leading-relaxed text-slate-600">
                احفظ كلماتك وتقدمك وخطتك في السحابة لتكمل التعلم من أي جهاز بدون فقدان بياناتك.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Google Sign-In Button */}
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void handleGoogleClick()}
          className="w-full min-h-12 inline-flex items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 hover:border-slate-400 disabled:opacity-55 transition-colors cursor-pointer"
        >
          {isSubmittingGoogle ? (
            <Loader2 className="w-4 h-4 animate-spin text-teal-700 shrink-0" />
          ) : (
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.81-.07-1.6-.21-2.36H12v4.48h6.45a5.52 5.52 0 0 1-2.39 3.62v3.01h3.87c2.26-2.08 3.56-5.15 3.56-8.75z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3.01c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1z"
              />
              <path
                fill="#EA4335"
                d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1c.95-2.84 3.6-4.95 6.72-4.95z"
              />
            </svg>
          )}
          <span>المتابعة بحساب Google</span>
        </button>

        {/* Divider */}
        <div className="relative flex items-center justify-center">
          <div className="w-full border-t border-slate-200" />
          <span className="bg-white px-3 text-xs text-slate-400 whitespace-nowrap">
            أو بالبريد الإلكتروني
          </span>
          <div className="w-full border-t border-slate-200" />
        </div>

        {/* Sign-in / Create-account Mode Toggle */}
        <div className="inline-flex w-full items-center gap-1 rounded-xl bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setErrorAr(null);
            }}
            className={`flex-1 min-h-10 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
              mode === 'signin'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            تسجيل الدخول
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setErrorAr(null);
            }}
            className={`flex-1 min-h-10 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors cursor-pointer ${
              mode === 'signup'
                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            إنشاء حساب جديد
          </button>
        </div>

        {/* Email & Password Form */}
        <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3.5">
          {mode === 'signup' && (
            <div className="space-y-1.5">
              <label htmlFor="auth-display-name" className="block text-xs font-semibold text-slate-700">
                الاسم (اختياري)
              </label>
              <div className="relative">
                <UserIcon className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  id="auth-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="مثال: أحمد"
                  autoComplete="name"
                  className="w-full min-h-11 rounded-xl border border-slate-300 bg-white pr-10 pl-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700">
              البريد الإلكتروني
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                id="auth-email"
                type="email"
                dir="ltr"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errorAr) setErrorAr(null);
                }}
                placeholder="name@example.com"
                autoComplete="email"
                className="w-full min-h-11 rounded-xl border border-slate-300 bg-white pr-10 pl-4 py-2 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700">
              كلمة المرور
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                required
                minLength={6}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorAr) setErrorAr(null);
                }}
                placeholder="••••••••"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                className="w-full min-h-11 rounded-xl border border-slate-300 bg-white pr-10 pl-11 py-2 text-left text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                className="absolute inset-y-0 left-1.5 my-auto flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {mode === 'signup' && (
              <p className="text-[11px] text-slate-500">
                6 أحرف على الأقل لحماية حسابك.
              </p>
            )}
          </div>

          {errorAr && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorAr}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isBusy}
            className="w-full min-h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-55 transition-colors cursor-pointer"
          >
            {isSubmittingEmail && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
            <span>{mode === 'signin' ? 'تسجيل الدخول' : 'إنشاء الحساب والبدء'}</span>
          </button>
        </form>

        {/* Privacy & Local Mode Assurance */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 flex items-start gap-2.5 text-xs leading-relaxed text-slate-600">
          <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
          <p>
            تُحفظ محفوظاتك وتقدمك وإعداداتك في حسابك الخاص، ولن تُمسح بياناتك المحلية عند تسجيل
            الدخول. مفتاح Gemini API الخاص بك يبقى على جهازك فقط ولا يُرسل للسحابة أبداً.
          </p>
        </div>

        <div className="text-center">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 hover:underline underline-offset-4 cursor-pointer"
          >
            المتابعة بدون حساب (الوضع المحلي)
          </button>
        </div>
      </div>
    </div>
  );
}

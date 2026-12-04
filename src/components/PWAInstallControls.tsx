import { useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    if (variant === 'card') {
      return (
        <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-3 flex items-center gap-2.5 text-sm text-teal-900">
          <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
          <span className="font-medium">التطبيق مثبّت بالفعل ويعمل كوضع تطبيق مستقل.</span>
        </div>
      );
    }
    return null;
  }

  // Chromium / Android / Desktop native install prompt
  if (isInstallable) {
    if (variant === 'card') {
      return (
        <button
          type="button"
          onClick={() => void install()}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-700 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>تثبيت التطبيق على جهازك</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={() => void install()}
        title="تثبيت تطبيق مسار على جهازك"
        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 sm:px-3 py-2 text-xs sm:text-sm font-medium text-teal-800 hover:bg-teal-100/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span className="hidden sm:inline">تثبيت التطبيق</span>
      </button>
    );
  }

  // iOS Safari guided instructions
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'card'
              ? 'inline-flex min-h-11 items-center gap-2 rounded-xl border border-teal-200 bg-teal-50 px-5 py-2.5 text-sm font-semibold text-teal-800 hover:bg-teal-100/80 transition-colors cursor-pointer'
              : 'inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 sm:px-3 py-2 text-xs font-medium text-teal-800 hover:bg-teal-100/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer'
          }
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>تثبيت التطبيق</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="تثبيت مسار على آيفون أو آيباد"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base font-bold text-slate-900">تثبيت «مسار» على آيفون / آيباد</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="إغلاق"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-2.5 text-sm leading-relaxed text-slate-600 list-decimal list-inside">
                <li>
                  اضغط على زر <strong className="text-slate-900 inline-flex items-center gap-1">المشاركة <Share className="w-3.5 h-3.5 inline" /></strong> في شريط متصفح Safari.
                </li>
                <li>
                  اختر <strong className="text-slate-900">إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                </li>
                <li>
                  اضغط <strong className="text-slate-900">إضافة</strong> ليظهر تطبيق «مسار» على شاشتك.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-10 rounded-xl bg-slate-100 py-2 text-sm font-medium text-slate-800 hover:bg-slate-200 transition-colors cursor-pointer"
              >
                حسناً
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  // In Settings card variant, show concise Android Chrome install note when browser hasn't fired prompt yet
  if (variant === 'card') {
    return (
      <p className="text-xs leading-relaxed text-slate-600">
        على أندرويد (Chrome)، افتح قائمة المتصفح (⋮) واختر{' '}
        <strong className="text-slate-800">تثبيت التطبيق (Install app)</strong> لإضافة «مسار»
        كتطبيق مستقل على شاشتك الرئيسية.
      </p>
    );
  }

  return null;
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-16 md:bottom-6 right-4 z-40 inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-950 shadow-md"
    >
      <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
      <span>أنت غير متصل بالإنترنت — تعمل الوحدات ومحفوظاتك محلياً</span>
    </div>
  );
}

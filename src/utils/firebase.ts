import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

/**
 * Firebase Web Client Configuration for project: masar-english-80e3e (Spark / free plan).
 * These are public client identifiers intended for browser SDK initialization.
 * Firestore security rules on this project restrict reads/writes strictly to users/{uid}.
 */
export const firebaseConfig = {
  apiKey: 'AIzaSyCczCC3b5PwgydmRHOAoweE8fDKB9-OOTw',
  authDomain: 'masar-english-80e3e.firebaseapp.com',
  projectId: 'masar-english-80e3e',
  storageBucket: 'masar-english-80e3e.firebasestorage.app',
  messagingSenderId: '174989620498',
  appId: '1:174989620498:web:98c59f6df564f188782fcb',
};

export const firebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export function extractFirebaseErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return '';
}

export function mapFirebaseAuthErrorAr(error: unknown): string {
  const code = extractFirebaseErrorCode(error);

  switch (code) {
    case 'auth/invalid-email':
      return 'صيغة البريد الإلكتروني غير صحيحة. يرجى التحقق والمحاولة مجدداً.';
    case 'auth/user-not-found':
      return 'لا يوجد حساب مسجّل بهذا البريد الإلكتروني. يمكنك إنشاء حساب جديد.';
    case 'auth/wrong-password':
      return 'كلمة المرور غير صحيحة. يرجى المحاولة مرة أخرى.';
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
    case 'auth/email-already-in-use':
      return 'هذا البريد الإلكتروني مستخدم بالفعل. جرّب تسجيل الدخول بدلاً من إنشاء حساب جديد.';
    case 'auth/weak-password':
      return 'كلمة المرور ضعيفة جداً. يجب أن تتكون من 6 أحرف على الأقل.';
    case 'auth/too-many-requests':
      return 'تم إيقاف المحاولات مؤقتاً بسبب كثرة المحاولات الخاطئة. انتظر قليلاً ثم حاول مجدداً.';
    case 'auth/network-request-failed':
      return 'تعذّر الاتصال بالإنترنت. تحقق من اتصالك وحاول مرة أخرى.';
    case 'auth/popup-closed-by-user':
      return 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.';
    case 'auth/popup-blocked':
      return 'حظر المتصفح النافذة المنبثقة — جارٍ التحويل لتسجيل الدخول المباشر...';
    case 'auth/account-exists-with-different-credential':
      return 'يوجد حساب مسجّل بنفس البريد الإلكتروني بطريقة دخول مختلفة.';
    case 'auth/user-disabled':
      return 'تم تعطيل هذا الحساب. يرجى التواصل مع الدعم.';
    case 'auth/operation-not-allowed':
      return 'طريقة تسجيل الدخول هذه غير مفعّلة حالياً.';
    case 'auth/unauthorized-domain':
      return 'هذا النطاق غير مصرح له بتسجيل الدخول عبر Firebase حالياً.';
    default:
      return 'تعذّر إتمام تسجيل الدخول حالياً. يرجى المحاولة مرة أخرى.';
  }
}

export interface GoogleSignInResult {
  user: User | null;
  redirected: boolean;
}

/**
 * Signs in with Google via signInWithPopup first, and automatically falls back
 * to signInWithRedirect if popups are blocked or unsupported in the current environment.
 */
export async function signInWithGoogleSmart(): Promise<GoogleSignInResult> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    return { user: credential.user, redirected: false };
  } catch (err: unknown) {
    const code = extractFirebaseErrorCode(err);

    // If user explicitly closed the popup, do not hijack navigation with a redirect
    if (code === 'auth/popup-closed-by-user') {
      throw err;
    }

    const shouldFallbackToRedirect =
      code === 'auth/popup-blocked' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/operation-not-supported-in-this-environment' ||
      code === 'auth/web-storage-unsupported' ||
      code === 'auth/internal-error';

    if (shouldFallbackToRedirect) {
      await signInWithRedirect(auth, googleProvider);
      return { user: null, redirected: true };
    }

    throw err;
  }
}

export async function consumePendingRedirectResult(): Promise<User | null> {
  const result = await getRedirectResult(auth);
  return result?.user ?? null;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return credential.user;
}

export async function registerWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const trimmedName = displayName?.trim();
  if (trimmedName) {
    try {
      await updateProfile(credential.user, { displayName: trimmedName });
    } catch {
      // Non-fatal: account is already created
    }
  }
  return credential.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function getUserDisplayLabel(user: User): string {
  if (user.displayName && user.displayName.trim()) {
    return user.displayName.trim();
  }
  if (user.email && user.email.trim()) {
    return user.email.split('@')[0];
  }
  return 'مستخدم مسار';
}

export function getUserInitials(user: User): string {
  const label = getUserDisplayLabel(user);
  const parts = label.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return label.slice(0, 2).toUpperCase();
}

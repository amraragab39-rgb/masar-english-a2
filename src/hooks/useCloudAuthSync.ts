import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { onSnapshot } from 'firebase/firestore';
import {
  auth,
  consumePendingRedirectResult,
  mapFirebaseAuthErrorAr,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogleSmart,
  signOutFirebase,
} from '../utils/firebase';
import {
  buildInitialSignInMerge,
  CloudUserDoc,
  computeBundleFingerprint,
  deleteCloudUserDoc,
  getUserCloudDocRef,
  LocalSyncMeta,
  parseCloudUserDoc,
  readCloudUserDoc,
  resolveRemoteSnapshotUpdate,
  SyncableLearningBundle,
  SyncStatus,
  writeCloudUserDoc,
} from '../utils/cloudSync';

interface UseCloudAuthSyncParams {
  bundle: SyncableLearningBundle;
  syncMeta: LocalSyncMeta;
  onHydrateFromCloud: (bundle: SyncableLearningBundle, nextMeta: LocalSyncMeta) => void;
  onUpdateSyncMeta: (nextMeta: LocalSyncMeta) => void;
  onNotify?: (text: string, tone?: 'teal' | 'amber' | 'slate') => void;
}

export interface CloudAuthSyncController {
  user: User | null;
  authReady: boolean;
  syncStatus: SyncStatus;
  lastSyncedAt: number | null;
  syncErrorAr: string | null;
  signInGoogle: () => Promise<{ redirected: boolean }>;
  signInWithEmailPassword: (email: string, password: string) => Promise<void>;
  createAccountWithEmailPassword: (
    email: string,
    password: string,
    displayName?: string
  ) => Promise<void>;
  signOut: () => Promise<void>;
  retrySyncNow: () => Promise<void>;
  deleteMyCloudData: () => Promise<boolean>;
}

const SYNC_DEBOUNCE_MS = 1000;

export function useCloudAuthSync({
  bundle,
  syncMeta,
  onHydrateFromCloud,
  onUpdateSyncMeta,
  onNotify,
}: UseCloudAuthSyncParams): CloudAuthSyncController {
  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncErrorAr, setSyncErrorAr] = useState<string | null>(null);

  // Latest refs so async listeners/callbacks always read fresh state without restarting subscriptions
  const bundleRef = useRef<SyncableLearningBundle>(bundle);
  bundleRef.current = bundle;

  const syncMetaRef = useRef<LocalSyncMeta>(syncMeta);
  syncMetaRef.current = syncMeta;

  const hydrateRef = useRef(onHydrateFromCloud);
  hydrateRef.current = onHydrateFromCloud;

  const updateMetaRef = useRef(onUpdateSyncMeta);
  updateMetaRef.current = onUpdateSyncMeta;

  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  const initialMergeDoneUidRef = useRef<string | null>(null);
  const lastUploadedFingerprintRef = useRef<string>('');
  const debounceTimerRef = useRef<number | null>(null);

  // Check if returning from a Google signInWithRedirect flow
  useEffect(() => {
    void consumePendingRedirectResult().catch((err) => {
      const msg = mapFirebaseAuthErrorAr(err);
      notifyRef.current?.(msg, 'amber');
    });
  }, []);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        initialMergeDoneUidRef.current = null;
        lastUploadedFingerprintRef.current = '';
        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        setSyncStatus('idle');
        setSyncErrorAr(null);
        setLastSyncedAt(null);
      }
    });
    return () => unsubscribe();
  }, []);

  const uploadCurrentBundle = useCallback(async (uid: string): Promise<boolean> => {
    const currentBundle = bundleRef.current;
    const currentMeta = syncMetaRef.current;
    const now = Date.now();

    const payload: CloudUserDoc = {
      schemaVersion: 1,
      updatedAt: now,
      savedItemsUpdatedAt: currentMeta.savedItemsUpdatedAt || now,
      progressUpdatedAt: currentMeta.progressUpdatedAt || now,
      settingsUpdatedAt: currentMeta.settingsUpdatedAt || now,
      savedItems: currentBundle.savedItems,
      progress: currentBundle.progress,
      settings: currentBundle.settings,
    };

    const nextFingerprint = computeBundleFingerprint(currentBundle);
    setSyncStatus('syncing');
    setSyncErrorAr(null);

    try {
      await writeCloudUserDoc(uid, payload);
      lastUploadedFingerprintRef.current = nextFingerprint;
      updateMetaRef.current({
        savedItemsUpdatedAt: payload.savedItemsUpdatedAt,
        progressUpdatedAt: payload.progressUpdatedAt,
        settingsUpdatedAt: payload.settingsUpdatedAt,
        lastSyncedUid: uid,
      });
      setSyncStatus('synced');
      setLastSyncedAt(Date.now());
      return true;
    } catch {
      setSyncStatus('error');
      setSyncErrorAr('تعذّرت المزامنة مع السحابة حالياً. بياناتك محفوظة محلياً على جهازك.');
      return false;
    }
  }, []);

  // Initial merge on sign-in + live two-way Firestore listener on users/{uid}
  useEffect(() => {
    if (!user) return;
    const uid = user.uid;
    let cancelled = false;
    let unsubscribeSnapshot: (() => void) | null = null;

    const runInitialSyncAndSubscribe = async () => {
      setSyncStatus('syncing');
      setSyncErrorAr(null);

      try {
        const cloudDoc = await readCloudUserDoc(uid);
        if (cancelled) return;

        const mergeResult = buildInitialSignInMerge(
          uid,
          bundleRef.current,
          syncMetaRef.current,
          cloudDoc
        );

        const localFp = computeBundleFingerprint(bundleRef.current);
        const mergedFp = computeBundleFingerprint(mergeResult.merged);

        if (localFp !== mergedFp) {
          hydrateRef.current(mergeResult.merged, mergeResult.nextMeta);
        } else {
          updateMetaRef.current(mergeResult.nextMeta);
        }

        if (mergeResult.shouldUpload) {
          await writeCloudUserDoc(uid, mergeResult.cloudPayload);
        }

        if (cancelled) return;

        lastUploadedFingerprintRef.current = mergedFp;
        initialMergeDoneUidRef.current = uid;
        setSyncStatus('synced');
        setLastSyncedAt(Date.now());

        // Attach real-time listener strictly on users/{uid}
        unsubscribeSnapshot = onSnapshot(
          getUserCloudDocRef(uid),
          (snapshot) => {
            if (cancelled || !snapshot.exists() || snapshot.metadata.hasPendingWrites) {
              return;
            }
            const remoteDoc = parseCloudUserDoc(snapshot.data());
            if (!remoteDoc) return;

            const resolution = resolveRemoteSnapshotUpdate(
              bundleRef.current,
              syncMetaRef.current,
              remoteDoc
            );

            if (resolution.changed) {
              const nextFp = computeBundleFingerprint(resolution.nextBundle);
              lastUploadedFingerprintRef.current = nextFp;
              hydrateRef.current(resolution.nextBundle, resolution.nextMeta);
              setSyncStatus('synced');
              setLastSyncedAt(Date.now());
            }
          },
          () => {
            if (!cancelled) {
              setSyncStatus('error');
              setSyncErrorAr('انقطع اتصال المزامنة المباشرة مؤقتاً. بياناتك محفوظة محلياً.');
            }
          }
        );
      } catch {
        if (!cancelled) {
          initialMergeDoneUidRef.current = uid;
          setSyncStatus('error');
          setSyncErrorAr('تعذّرت المزامنة مع السحابة. تحقق من الاتصال واضغط إعادة المحاولة.');
        }
      }
    };

    void runInitialSyncAndSubscribe();

    return () => {
      cancelled = true;
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
      }
    };
  }, [user]);

  // Debounced upload of local edits while signed in (quota-efficient, skips no-op writes)
  useEffect(() => {
    if (!user) return;
    if (initialMergeDoneUidRef.current !== user.uid) return;

    const currentFp = computeBundleFingerprint(bundle);
    if (currentFp === lastUploadedFingerprintRef.current) {
      return;
    }

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    setSyncStatus('syncing');
    const targetUid = user.uid;
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void uploadCurrentBundle(targetUid);
    }, SYNC_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [user, bundle, uploadCurrentBundle]);

  const signInGoogle = useCallback(async () => {
    const result = await signInWithGoogleSmart();
    if (!result.redirected && result.user) {
      notifyRef.current?.('تم تسجيل الدخول بنجاح وجارٍ مزامنة بياناتك', 'teal');
    }
    return { redirected: result.redirected };
  }, []);

  const signInWithEmailPassword = useCallback(async (email: string, password: string) => {
    await signInWithEmail(email, password);
    notifyRef.current?.('تم تسجيل الدخول بنجاح وجارٍ مزامنة بياناتك', 'teal');
  }, []);

  const createAccountWithEmailPassword = useCallback(
    async (email: string, password: string, displayName?: string) => {
      await registerWithEmail(email, password, displayName);
      notifyRef.current?.('تم إنشاء حسابك بنجاح وجارٍ مزامنة بياناتك', 'teal');
    },
    []
  );

  const signOut = useCallback(async () => {
    // Flush any pending unsynced local edit before signing out
    if (user && debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      await uploadCurrentBundle(user.uid);
    }

    await signOutFirebase();
    // Local data in localStorage stays completely intact (local mode)
    notifyRef.current?.('تم تسجيل الخروج. بياناتك لا تزال محفوظة محلياً على جهازك.', 'slate');
  }, [user, uploadCurrentBundle]);

  const retrySyncNow = useCallback(async () => {
    if (!user) return;
    const ok = await uploadCurrentBundle(user.uid);
    if (ok) {
      notifyRef.current?.('تمت المزامنة مع السحابة بنجاح', 'teal');
    }
  }, [user, uploadCurrentBundle]);

  const deleteMyCloudData = useCallback(async (): Promise<boolean> => {
    if (!user) return false;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setSyncStatus('syncing');
    setSyncErrorAr(null);
    try {
      await deleteCloudUserDoc(user.uid);
      await signOutFirebase();
      notifyRef.current?.(
        'تم حذف بياناتك من السحابة وتسجيل الخروج. النسخة المحلية على جهازك لم تُمس.',
        'slate'
      );
      return true;
    } catch {
      setSyncStatus('error');
      setSyncErrorAr('تعذّر حذف بيانات السحابة حالياً. يرجى المحاولة مجدداً.');
      return false;
    }
  }, [user]);

  return {
    user,
    authReady,
    syncStatus,
    lastSyncedAt,
    syncErrorAr,
    signInGoogle,
    signInWithEmailPassword,
    createAccountWithEmailPassword,
    signOut,
    retrySyncNow,
    deleteMyCloudData,
  };
}

import { deleteDoc, doc, DocumentReference, getDoc, setDoc } from 'firebase/firestore';
import {
  ProgressState,
  SavedItem,
  SkillKey,
  UserSettings,
} from '../types/learning';
import {
  normalizeCefrLevel,
  normalizeDailyMinutes,
  normalizeGeminiTtsVoice,
  normalizeStudyGoal,
} from './levelSettings';
import { ensureItemSchedule, getLocalDateKey } from './srs';
import { db } from './firebase';

/**
 * Local sync metadata key.
 * Existing localStorage keys (masar_a2_progress_v1, masar_a2_saved_items_v1,
 * masar_user_settings_v1, masar_user_gemini_api_key_v1) are NEVER renamed or wiped.
 */
const SYNC_META_STORAGE_KEY = 'masar_cloud_sync_meta_v1';

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface LocalSyncMeta {
  savedItemsUpdatedAt: number;
  progressUpdatedAt: number;
  settingsUpdatedAt: number;
  lastSyncedUid: string | null;
}

/**
 * Cloud document stored strictly at users/{uid}.
 * Security rules deny any other collection or document path.
 * CRITICAL: Personal Gemini API key is NEVER included here — it stays device-only.
 */
export interface CloudUserDoc {
  schemaVersion: 1;
  updatedAt: number;
  savedItemsUpdatedAt: number;
  progressUpdatedAt: number;
  settingsUpdatedAt: number;
  savedItems: SavedItem[];
  progress: ProgressState;
  settings: UserSettings;
}

export interface SyncableLearningBundle {
  savedItems: SavedItem[];
  progress: ProgressState;
  settings: UserSettings;
}

const DEFAULT_SYNC_META: LocalSyncMeta = {
  savedItemsUpdatedAt: 0,
  progressUpdatedAt: 0,
  settingsUpdatedAt: 0,
  lastSyncedUid: null,
};

export function loadLocalSyncMeta(): LocalSyncMeta {
  if (typeof window === 'undefined') return { ...DEFAULT_SYNC_META };
  try {
    const raw = window.localStorage.getItem(SYNC_META_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SYNC_META };
    const parsed = JSON.parse(raw) as Partial<LocalSyncMeta>;
    return {
      savedItemsUpdatedAt:
        typeof parsed.savedItemsUpdatedAt === 'number' && Number.isFinite(parsed.savedItemsUpdatedAt)
          ? parsed.savedItemsUpdatedAt
          : 0,
      progressUpdatedAt:
        typeof parsed.progressUpdatedAt === 'number' && Number.isFinite(parsed.progressUpdatedAt)
          ? parsed.progressUpdatedAt
          : 0,
      settingsUpdatedAt:
        typeof parsed.settingsUpdatedAt === 'number' && Number.isFinite(parsed.settingsUpdatedAt)
          ? parsed.settingsUpdatedAt
          : 0,
      lastSyncedUid: typeof parsed.lastSyncedUid === 'string' ? parsed.lastSyncedUid : null,
    };
  } catch {
    return { ...DEFAULT_SYNC_META };
  }
}

export function saveLocalSyncMeta(meta: LocalSyncMeta): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}

export function getUserCloudDocRef(uid: string): DocumentReference {
  // ONLY allowed Firestore path under owner-only security rules: users/{uid}
  return doc(db, 'users', uid);
}

/**
 * Recursively removes `undefined` fields so Firestore never rejects writes.
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        clean[key] = stripUndefined(val);
      }
    }
    return clean as T;
  }
  return value;
}

/**
 * Strictly whitelists non-sensitive UserSettings fields for cloud storage.
 * Guarantees the personal Gemini API key can NEVER be written to Firestore.
 */
export function sanitizeSettingsForCloud(settings: UserSettings): UserSettings {
  const safe: UserSettings = {
    level: normalizeCefrLevel(settings.level),
    placementResult:
      settings.placementResult &&
      typeof settings.placementResult.score === 'number' &&
      typeof settings.placementResult.total === 'number'
        ? {
            score: settings.placementResult.score,
            total: settings.placementResult.total,
            suggestedLevel: normalizeCefrLevel(settings.placementResult.suggestedLevel),
            completedAt: String(settings.placementResult.completedAt || ''),
            bandScores: settings.placementResult.bandScores,
          }
        : null,
    studyGoal: normalizeStudyGoal(settings.studyGoal),
    dailyMinutes: normalizeDailyMinutes(settings.dailyMinutes),
    planSetupCompleted: Boolean(settings.planSetupCompleted),
    geminiTtsEnabled:
      typeof settings.geminiTtsEnabled === 'boolean' ? settings.geminiTtsEnabled : true,
    geminiTtsVoice: normalizeGeminiTtsVoice(settings.geminiTtsVoice),
  };
  return stripUndefined(safe);
}

export function sanitizeSavedItemsForCloud(items: SavedItem[]): SavedItem[] {
  const today = getLocalDateKey(new Date());
  const sanitized = items
    .filter((item) => item && typeof item.english === 'string' && item.english.trim().length > 0)
    .slice(0, 1500)
    .map((item) => {
      const withSchedule = ensureItemSchedule(item, today);
      return stripUndefined({
        id: String(withSchedule.id || `saved-${Date.now()}`),
        english: withSchedule.english.trim(),
        arabic: String(withSchedule.arabic ?? '').trim(),
        kind: withSchedule.kind === 'sentence' ? ('sentence' as const) : ('word' as const),
        sourceLabelAr: String(withSchedule.sourceLabelAr ?? ''),
        unitId: withSchedule.unitId,
        isCustom: Boolean(withSchedule.isCustom),
        exampleEn: withSchedule.exampleEn,
        exampleAr: withSchedule.exampleAr,
        noteAr: withSchedule.noteAr,
        createdAt:
          typeof withSchedule.createdAt === 'number' && Number.isFinite(withSchedule.createdAt)
            ? withSchedule.createdAt
            : Date.now(),
        srs: withSchedule.srs,
      });
    });
  return sanitized;
}

export function sanitizeProgressForCloud(progress: ProgressState): ProgressState {
  return stripUndefined({
    totalXp: Math.max(0, Number(progress.totalXp) || 0),
    dailyXp: Math.max(0, Number(progress.dailyXp) || 0),
    dailyGoal: Math.max(10, Number(progress.dailyGoal) || 50),
    streak: Math.max(0, Number(progress.streak) || 0),
    longestStreak: Math.max(0, Number(progress.longestStreak) || 0),
    lastActiveDate: progress.lastActiveDate ?? null,
    completedSkills: progress.completedSkills ?? {},
    completedExerciseIds: Array.isArray(progress.completedExerciseIds)
      ? Array.from(new Set(progress.completedExerciseIds)).slice(-2000)
      : [],
    dailyHistory: progress.dailyHistory ?? {},
    totalReviewsCompleted: Math.max(0, Number(progress.totalReviewsCompleted) || 0),
    reviewHistory: progress.reviewHistory ?? {},
    skillCompletedHistory: progress.skillCompletedHistory ?? {},
    coachExchangesHistory: progress.coachExchangesHistory ?? {},
    coachSessionsHistory: progress.coachSessionsHistory ?? {},
    practiceHistory: progress.practiceHistory ?? {},
  });
}

export function computeBundleFingerprint(bundle: SyncableLearningBundle): string {
  return JSON.stringify({
    savedItems: sanitizeSavedItemsForCloud(bundle.savedItems),
    progress: sanitizeProgressForCloud(bundle.progress),
    settings: sanitizeSettingsForCloud(bundle.settings),
  });
}

function isUntouchedStarterSavedList(items: SavedItem[], savedItemsUpdatedAt: number): boolean {
  if (savedItemsUpdatedAt > 0) return false;
  if (items.length === 0) return true;
  return items.every(
    (item) =>
      (item.id === 'starter-saved-1' || item.id === 'starter-saved-2') &&
      (item.srs?.reviewCount ?? 0) === 0
  );
}

function mergeCountMaps(
  localMap?: Record<string, number>,
  cloudMap?: Record<string, number>
): Record<string, number> {
  const merged: Record<string, number> = { ...(cloudMap ?? {}) };
  for (const [dateKey, val] of Object.entries(localMap ?? {})) {
    const safeVal = Number(val) || 0;
    const prevVal = Number(merged[dateKey]) || 0;
    merged[dateKey] = Math.max(prevVal, safeVal);
  }
  return merged;
}

function mergeSavedItemsOnInitialSignIn(
  localItems: SavedItem[],
  cloudItems: SavedItem[],
  localSavedUpdatedAt: number
): SavedItem[] {
  if (cloudItems.length > 0 && isUntouchedStarterSavedList(localItems, localSavedUpdatedAt)) {
    return sanitizeSavedItemsForCloud(cloudItems);
  }
  if (cloudItems.length === 0) {
    return sanitizeSavedItemsForCloud(localItems);
  }

  const today = getLocalDateKey(new Date());
  const byKey = new Map<string, SavedItem>();

  // Put cloud items first
  for (const raw of cloudItems) {
    const item = ensureItemSchedule(raw, today);
    const key = item.english.trim().toLowerCase();
    if (!key) continue;
    byKey.set(key, item);
  }

  // Merge local items: local wins for items cloud lacks; for duplicates pick richer/more reviewed state
  for (const raw of localItems) {
    const localItem = ensureItemSchedule(raw, today);
    const key = localItem.english.trim().toLowerCase();
    if (!key) continue;

    const cloudItem = byKey.get(key);
    if (!cloudItem) {
      byKey.set(key, localItem);
      continue;
    }

    const localReviews = localItem.srs?.reviewCount ?? 0;
    const cloudReviews = cloudItem.srs?.reviewCount ?? 0;
    const localLastRev = localItem.srs?.lastReviewedDate ?? '';
    const cloudLastRev = cloudItem.srs?.lastReviewedDate ?? '';

    const preferLocal =
      localReviews > cloudReviews ||
      (localReviews === cloudReviews && localLastRev > cloudLastRev) ||
      (localReviews === cloudReviews &&
        localLastRev === cloudLastRev &&
        localItem.createdAt >= cloudItem.createdAt);

    const winner = preferLocal ? localItem : cloudItem;
    const fallback = preferLocal ? cloudItem : localItem;

    byKey.set(key, {
      ...winner,
      arabic: winner.arabic || fallback.arabic,
      exampleEn: winner.exampleEn || fallback.exampleEn,
      exampleAr: winner.exampleAr || fallback.exampleAr,
      noteAr: winner.noteAr || fallback.noteAr,
      unitId: winner.unitId || fallback.unitId,
    });
  }

  return sanitizeSavedItemsForCloud(
    Array.from(byKey.values()).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
  );
}

function mergeProgressOnInitialSignIn(
  local: ProgressState,
  cloud: ProgressState,
  localUpdatedAt: number,
  cloudUpdatedAt: number
): ProgressState {
  const today = getLocalDateKey(new Date());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = getLocalDateKey(yesterdayDate);

  const mergedSkills: Record<string, SkillKey[]> = {};
  const allUnitIds = new Set([
    ...Object.keys(cloud.completedSkills ?? {}),
    ...Object.keys(local.completedSkills ?? {}),
  ]);
  for (const unitId of allUnitIds) {
    const combined = new Set<SkillKey>([
      ...(cloud.completedSkills?.[unitId] ?? []),
      ...(local.completedSkills?.[unitId] ?? []),
    ]);
    mergedSkills[unitId] = Array.from(combined);
  }

  const mergedExercises = Array.from(
    new Set([
      ...(cloud.completedExerciseIds ?? []),
      ...(local.completedExerciseIds ?? []),
    ])
  );

  const mergedDailyHistory = mergeCountMaps(local.dailyHistory, cloud.dailyHistory);
  const mergedReviewHistory = mergeCountMaps(local.reviewHistory, cloud.reviewHistory);
  const mergedSkillHistory = mergeCountMaps(
    local.skillCompletedHistory,
    cloud.skillCompletedHistory
  );
  const mergedCoachExchanges = mergeCountMaps(
    local.coachExchangesHistory,
    cloud.coachExchangesHistory
  );
  const mergedCoachSessions = mergeCountMaps(
    local.coachSessionsHistory,
    cloud.coachSessionsHistory
  );
  const mergedPracticeHistory = mergeCountMaps(local.practiceHistory, cloud.practiceHistory);

  const lastActiveDate =
    local.lastActiveDate && cloud.lastActiveDate
      ? local.lastActiveDate >= cloud.lastActiveDate
        ? local.lastActiveDate
        : cloud.lastActiveDate
      : local.lastActiveDate ?? cloud.lastActiveDate ?? null;

  const dailyXp = mergedDailyHistory[today] ?? 0;

  let streak = 0;
  const localValidStreak =
    local.lastActiveDate === today || local.lastActiveDate === yesterday ? local.streak : 0;
  const cloudValidStreak =
    cloud.lastActiveDate === today || cloud.lastActiveDate === yesterday ? cloud.streak : 0;
  streak = Math.max(localValidStreak, cloudValidStreak);
  if (dailyXp > 0 && streak === 0) {
    streak = 1;
  }

  const dailyGoal =
    localUpdatedAt > cloudUpdatedAt
      ? local.dailyGoal
      : cloudUpdatedAt > 0
        ? cloud.dailyGoal
        : local.dailyGoal;

  return sanitizeProgressForCloud({
    totalXp: Math.max(local.totalXp, cloud.totalXp),
    dailyXp,
    dailyGoal,
    streak,
    longestStreak: Math.max(local.longestStreak, cloud.longestStreak, streak),
    lastActiveDate,
    completedSkills: mergedSkills,
    completedExerciseIds: mergedExercises,
    dailyHistory: mergedDailyHistory,
    totalReviewsCompleted: Math.max(
      local.totalReviewsCompleted ?? 0,
      cloud.totalReviewsCompleted ?? 0
    ),
    reviewHistory: mergedReviewHistory,
    skillCompletedHistory: mergedSkillHistory,
    coachExchangesHistory: mergedCoachExchanges,
    coachSessionsHistory: mergedCoachSessions,
    practiceHistory: mergedPracticeHistory,
  });
}

function mergeSettingsOnInitialSignIn(
  local: UserSettings,
  cloud: UserSettings,
  localUpdatedAt: number,
  cloudUpdatedAt: number
): UserSettings {
  const winner = localUpdatedAt > cloudUpdatedAt ? local : cloud;
  const fallback = localUpdatedAt > cloudUpdatedAt ? cloud : local;

  return sanitizeSettingsForCloud({
    ...winner,
    placementResult: winner.placementResult ?? fallback.placementResult ?? null,
    planSetupCompleted: Boolean(winner.planSetupCompleted || fallback.planSetupCompleted),
  });
}

export function parseCloudUserDoc(raw: unknown): CloudUserDoc | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<CloudUserDoc>;
  if (!data.progress && !data.savedItems && !data.settings) {
    return null;
  }

  const fallbackTs = typeof data.updatedAt === 'number' ? data.updatedAt : Date.now();
  return {
    schemaVersion: 1,
    updatedAt: fallbackTs,
    savedItemsUpdatedAt:
      typeof data.savedItemsUpdatedAt === 'number' ? data.savedItemsUpdatedAt : fallbackTs,
    progressUpdatedAt:
      typeof data.progressUpdatedAt === 'number' ? data.progressUpdatedAt : fallbackTs,
    settingsUpdatedAt:
      typeof data.settingsUpdatedAt === 'number' ? data.settingsUpdatedAt : fallbackTs,
    savedItems: Array.isArray(data.savedItems) ? sanitizeSavedItemsForCloud(data.savedItems) : [],
    progress: data.progress
      ? sanitizeProgressForCloud(data.progress)
      : sanitizeProgressForCloud({
          totalXp: 0,
          dailyXp: 0,
          dailyGoal: 50,
          streak: 0,
          longestStreak: 0,
          lastActiveDate: null,
          completedSkills: {},
          completedExerciseIds: [],
          dailyHistory: {},
        }),
    settings: data.settings
      ? sanitizeSettingsForCloud(data.settings)
      : sanitizeSettingsForCloud({
          level: 'A2',
          placementResult: null,
          studyGoal: 'general',
          dailyMinutes: 30,
          planSetupCompleted: false,
          geminiTtsEnabled: true,
          geminiTtsVoice: 'Kore',
        }),
  };
}

export async function readCloudUserDoc(uid: string): Promise<CloudUserDoc | null> {
  const snap = await getDoc(getUserCloudDocRef(uid));
  if (!snap.exists()) return null;
  return parseCloudUserDoc(snap.data());
}

export async function writeCloudUserDoc(uid: string, docPayload: CloudUserDoc): Promise<void> {
  // Strictly sanitize every field and guarantee no API key is ever written
  const safeDoc: CloudUserDoc = {
    schemaVersion: 1,
    updatedAt: docPayload.updatedAt,
    savedItemsUpdatedAt: docPayload.savedItemsUpdatedAt,
    progressUpdatedAt: docPayload.progressUpdatedAt,
    settingsUpdatedAt: docPayload.settingsUpdatedAt,
    savedItems: sanitizeSavedItemsForCloud(docPayload.savedItems),
    progress: sanitizeProgressForCloud(docPayload.progress),
    settings: sanitizeSettingsForCloud(docPayload.settings),
  };

  await setDoc(getUserCloudDocRef(uid), stripUndefined(safeDoc), { merge: true });
}

export async function deleteCloudUserDoc(uid: string): Promise<void> {
  await deleteDoc(getUserCloudDocRef(uid));
}

export interface InitialSignInMergeResult {
  merged: SyncableLearningBundle;
  nextMeta: LocalSyncMeta;
  cloudPayload: CloudUserDoc;
  shouldUpload: boolean;
}

/**
 * Performs initial merge when a user signs in on this device:
 * - If cloud doc is absent: uploads local data immediately.
 * - If cloud doc exists: merges local + cloud non-destructively (local wins for items
 *   the cloud lacks, progress merges monotonically, settings use updatedAt last-write-wins),
 *   and uploads the merged state if it differs from cloud.
 */
export function buildInitialSignInMerge(
  uid: string,
  localBundle: SyncableLearningBundle,
  localMeta: LocalSyncMeta,
  cloudDoc: CloudUserDoc | null
): InitialSignInMergeResult {
  const now = Date.now();

  if (!cloudDoc) {
    const safeSaved = sanitizeSavedItemsForCloud(localBundle.savedItems);
    const safeProgress = sanitizeProgressForCloud(localBundle.progress);
    const safeSettings = sanitizeSettingsForCloud(localBundle.settings);

    const savedTs = localMeta.savedItemsUpdatedAt || now;
    const progressTs = localMeta.progressUpdatedAt || now;
    const settingsTs = localMeta.settingsUpdatedAt || now;

    const payload: CloudUserDoc = {
      schemaVersion: 1,
      updatedAt: now,
      savedItemsUpdatedAt: savedTs,
      progressUpdatedAt: progressTs,
      settingsUpdatedAt: settingsTs,
      savedItems: safeSaved,
      progress: safeProgress,
      settings: safeSettings,
    };

    return {
      merged: { savedItems: safeSaved, progress: safeProgress, settings: safeSettings },
      nextMeta: {
        savedItemsUpdatedAt: savedTs,
        progressUpdatedAt: progressTs,
        settingsUpdatedAt: settingsTs,
        lastSyncedUid: uid,
      },
      cloudPayload: payload,
      shouldUpload: true,
    };
  }

  const mergedSaved = mergeSavedItemsOnInitialSignIn(
    localBundle.savedItems,
    cloudDoc.savedItems,
    localMeta.savedItemsUpdatedAt
  );
  const mergedProgress = mergeProgressOnInitialSignIn(
    localBundle.progress,
    cloudDoc.progress,
    localMeta.progressUpdatedAt,
    cloudDoc.progressUpdatedAt
  );
  const mergedSettings = mergeSettingsOnInitialSignIn(
    localBundle.settings,
    cloudDoc.settings,
    localMeta.settingsUpdatedAt,
    cloudDoc.settingsUpdatedAt
  );

  const cloudFingerprint = computeBundleFingerprint({
    savedItems: cloudDoc.savedItems,
    progress: cloudDoc.progress,
    settings: cloudDoc.settings,
  });
  const mergedFingerprint = computeBundleFingerprint({
    savedItems: mergedSaved,
    progress: mergedProgress,
    settings: mergedSettings,
  });

  const shouldUpload = cloudFingerprint !== mergedFingerprint;

  const savedTs = shouldUpload
    ? Math.max(now, localMeta.savedItemsUpdatedAt, cloudDoc.savedItemsUpdatedAt)
    : cloudDoc.savedItemsUpdatedAt;
  const progressTs = shouldUpload
    ? Math.max(now, localMeta.progressUpdatedAt, cloudDoc.progressUpdatedAt)
    : cloudDoc.progressUpdatedAt;
  const settingsTs = shouldUpload
    ? Math.max(now, localMeta.settingsUpdatedAt, cloudDoc.settingsUpdatedAt)
    : cloudDoc.settingsUpdatedAt;

  const payload: CloudUserDoc = {
    schemaVersion: 1,
    updatedAt: shouldUpload ? now : cloudDoc.updatedAt,
    savedItemsUpdatedAt: savedTs,
    progressUpdatedAt: progressTs,
    settingsUpdatedAt: settingsTs,
    savedItems: mergedSaved,
    progress: mergedProgress,
    settings: mergedSettings,
  };

  return {
    merged: {
      savedItems: mergedSaved,
      progress: mergedProgress,
      settings: mergedSettings,
    },
    nextMeta: {
      savedItemsUpdatedAt: savedTs,
      progressUpdatedAt: progressTs,
      settingsUpdatedAt: settingsTs,
      lastSyncedUid: uid,
    },
    cloudPayload: payload,
    shouldUpload,
  };
}

/**
 * Applies incoming real-time Firestore snapshot updates using last-write-wins per record set.
 */
export function resolveRemoteSnapshotUpdate(
  localBundle: SyncableLearningBundle,
  localMeta: LocalSyncMeta,
  remoteDoc: CloudUserDoc
): {
  changed: boolean;
  nextBundle: SyncableLearningBundle;
  nextMeta: LocalSyncMeta;
} {
  let changed = false;
  let nextSaved = localBundle.savedItems;
  let nextProgress = localBundle.progress;
  let nextSettings = localBundle.settings;

  const nextMeta: LocalSyncMeta = { ...localMeta };

  if (remoteDoc.savedItemsUpdatedAt > localMeta.savedItemsUpdatedAt) {
    nextSaved = remoteDoc.savedItems;
    nextMeta.savedItemsUpdatedAt = remoteDoc.savedItemsUpdatedAt;
    changed = true;
  }

  if (remoteDoc.progressUpdatedAt > localMeta.progressUpdatedAt) {
    nextProgress = remoteDoc.progress;
    nextMeta.progressUpdatedAt = remoteDoc.progressUpdatedAt;
    changed = true;
  }

  if (remoteDoc.settingsUpdatedAt > localMeta.settingsUpdatedAt) {
    nextSettings = remoteDoc.settings;
    nextMeta.settingsUpdatedAt = remoteDoc.settingsUpdatedAt;
    changed = true;
  }

  return {
    changed,
    nextBundle: {
      savedItems: nextSaved,
      progress: nextProgress,
      settings: nextSettings,
    },
    nextMeta,
  };
}

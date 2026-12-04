import { ReviewRating, ReviewSchedule, SavedItem } from '../types/learning';

export const REVIEW_XP_PER_ITEM = 5;
export const DAILY_REVIEW_BONUS_XP = 20;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Return local calendar date key in YYYY-MM-DD format */
export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Parse a YYYY-MM-DD local date key into a Date at local midnight */
function parseLocalDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

/** Add `days` to a YYYY-MM-DD local date key */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const dt = parseLocalDateKey(dateKey);
  dt.setDate(dt.getDate() + days);
  return getLocalDateKey(dt);
}

/** Whole calendar days from `fromDateKey` to `toDateKey` (can be negative if overdue) */
export function diffCalendarDays(fromDateKey: string, toDateKey: string): number {
  const from = parseLocalDateKey(fromDateKey);
  const to = parseLocalDateKey(toDateKey);
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.round((to.getTime() - from.getTime()) / msPerDay);
}

/** Create initial schedule for a new or migrated saved item (due today) */
export function createInitialSchedule(todayKey: string = getLocalDateKey()): ReviewSchedule {
  return {
    repetitions: 0,
    intervalDays: 0,
    easeFactor: 2.3,
    nextReviewDate: todayKey,
    reviewCount: 0,
  };
}

/** Ensure any SavedItem (including migrated pre-SRS items) has a valid ReviewSchedule */
export function ensureItemSchedule(
  item: SavedItem,
  todayKey: string = getLocalDateKey()
): SavedItem {
  const srs = item.srs;
  if (
    srs &&
    typeof srs.repetitions === 'number' &&
    Number.isFinite(srs.repetitions) &&
    typeof srs.intervalDays === 'number' &&
    Number.isFinite(srs.intervalDays) &&
    typeof srs.easeFactor === 'number' &&
    Number.isFinite(srs.easeFactor) &&
    typeof srs.nextReviewDate === 'string' &&
    DATE_KEY_RE.test(srs.nextReviewDate)
  ) {
    return {
      ...item,
      srs: {
        repetitions: Math.max(0, Math.floor(srs.repetitions)),
        intervalDays: Math.max(0, Math.floor(srs.intervalDays)),
        easeFactor: Math.min(2.8, Math.max(1.5, srs.easeFactor)),
        nextReviewDate: srs.nextReviewDate,
        lastReviewedDate:
          typeof srs.lastReviewedDate === 'string' && DATE_KEY_RE.test(srs.lastReviewedDate)
            ? srs.lastReviewedDate
            : undefined,
        reviewCount:
          typeof srs.reviewCount === 'number' && Number.isFinite(srs.reviewCount)
            ? Math.max(0, Math.floor(srs.reviewCount))
            : 0,
      },
    };
  }

  return {
    ...item,
    srs: createInitialSchedule(todayKey),
  };
}

/**
 * SM-2-lite interval calculation:
 * - "known": 1 day -> 3 days -> 7 days -> round(prev * easeFactor) (e.g. 16d -> 38d -> ...)
 * - "forgot": resets repetitions to 0, interval to 1 day (due tomorrow), reduces ease slightly
 */
export function computeNextReviewSchedule(
  current: ReviewSchedule | undefined,
  rating: ReviewRating,
  todayKey: string = getLocalDateKey()
): ReviewSchedule {
  const base = current ?? createInitialSchedule(todayKey);

  if (rating === 'forgot') {
    const nextEase = Math.max(1.5, Number((base.easeFactor - 0.15).toFixed(2)));
    return {
      repetitions: 0,
      intervalDays: 1,
      easeFactor: nextEase,
      nextReviewDate: addDaysToDateKey(todayKey, 1),
      lastReviewedDate: todayKey,
      reviewCount: base.reviewCount + 1,
    };
  }

  // rating === 'known'
  const nextReps = base.repetitions + 1;
  let nextInterval: number;
  let nextEase = base.easeFactor;

  if (nextReps === 1) {
    nextInterval = 1;
  } else if (nextReps === 2) {
    nextInterval = 3;
  } else if (nextReps === 3) {
    nextInterval = 7;
  } else {
    nextEase = Math.min(2.8, Number((base.easeFactor + 0.1).toFixed(2)));
    const prevInterval = Math.max(7, base.intervalDays);
    nextInterval = Math.min(180, Math.max(prevInterval + 7, Math.round(prevInterval * nextEase)));
  }

  return {
    repetitions: nextReps,
    intervalDays: nextInterval,
    easeFactor: nextEase,
    nextReviewDate: addDaysToDateKey(todayKey, nextInterval),
    lastReviewedDate: todayKey,
    reviewCount: base.reviewCount + 1,
  };
}

/** Check whether a saved item is due for review today (or overdue) */
export function isItemDueToday(
  item: SavedItem,
  todayKey: string = getLocalDateKey()
): boolean {
  const nextDate = item.srs?.nextReviewDate ?? todayKey;
  return nextDate <= todayKey;
}

/** Return all saved items due today, prioritizing overdue & new items first */
export function getDueItems(
  items: SavedItem[],
  todayKey: string = getLocalDateKey()
): SavedItem[] {
  return items
    .filter((item) => isItemDueToday(item, todayKey))
    .sort((a, b) => {
      const dateA = a.srs?.nextReviewDate ?? todayKey;
      const dateB = b.srs?.nextReviewDate ?? todayKey;
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return a.createdAt - b.createdAt;
    });
}

/** Format an interval in days in natural Arabic (used for button previews) */
export function formatIntervalDaysAr(days: number): string {
  if (days <= 1) return 'غداً (بعد يوم)';
  if (days === 2) return 'بعد يومين';
  if (days <= 10) return `بعد ${days} أيام`;
  return `بعد ${days} يوماً`;
}

/** Format an item's next review date cleanly in Arabic for the saved list */
export function formatNextReviewLabelAr(
  schedule: ReviewSchedule | undefined,
  todayKey: string = getLocalDateKey()
): {
  label: string;
  isDue: boolean;
  isNew: boolean;
  daysUntil: number;
} {
  if (!schedule) {
    return { label: 'اليوم', isDue: true, isNew: true, daysUntil: 0 };
  }

  const daysUntil = diffCalendarDays(todayKey, schedule.nextReviewDate);
  const isNew = schedule.reviewCount === 0;

  if (daysUntil <= 0) {
    return {
      label: daysUntil < 0 ? 'اليوم (مستحقة)' : 'اليوم',
      isDue: true,
      isNew,
      daysUntil,
    };
  }
  if (daysUntil === 1) {
    return { label: 'غداً', isDue: false, isNew: false, daysUntil };
  }
  if (daysUntil === 2) {
    return { label: 'بعد يومين', isDue: false, isNew: false, daysUntil };
  }
  if (daysUntil <= 10) {
    return { label: `بعد ${daysUntil} أيام`, isDue: false, isNew: false, daysUntil };
  }
  return { label: `بعد ${daysUntil} يوماً`, isDue: false, isNew: false, daysUntil };
}

/** Find the earliest upcoming review date label among non-due items */
export function getNextUpcomingReviewAr(
  items: SavedItem[],
  todayKey: string = getLocalDateKey()
): string | null {
  const futureDates = items
    .map((i) => i.srs?.nextReviewDate)
    .filter((d): d is string => Boolean(d && d > todayKey))
    .sort();

  if (futureDates.length === 0) return null;
  const earliest = futureDates[0];
  return formatNextReviewLabelAr(
    {
      repetitions: 1,
      intervalDays: 1,
      easeFactor: 2.3,
      nextReviewDate: earliest,
      reviewCount: 1,
    },
    todayKey
  ).label;
}

/** Return a short Arabic mastery stage label for a saved item */
export function getReviewStageLabelAr(schedule: ReviewSchedule | undefined): string {
  if (!schedule || schedule.reviewCount === 0) return 'جديد';
  if (schedule.repetitions === 0) return 'قيد التثبيت';
  if (schedule.repetitions === 1) return 'المستوى 1';
  if (schedule.repetitions === 2) return 'المستوى 2';
  if (schedule.repetitions === 3) return 'المستوى 3';
  return 'متقَن';
}

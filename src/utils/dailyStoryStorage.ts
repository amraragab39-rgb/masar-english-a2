import { DailyStoryRecord } from '../types/learning';

export const DAILY_STORIES_STORAGE_KEY = 'masar_daily_stories_v1';
const MAX_ARCHIVED_STORIES = 60;

export interface DailyStoryTopic {
  id: string;
  topicEn: string;
  topicAr: string;
  promptHint: string;
}

/**
 * 7 rotating topics matching the daily story curriculum rotation.
 */
export const DAILY_STORY_TOPICS: DailyStoryTopic[] = [
  {
    id: 'daily-life',
    topicEn: 'Daily life',
    topicAr: 'الحياة اليومية',
    promptHint: 'an everyday routine, morning commute, neighborhood café, or small unexpected moment in daily life',
  },
  {
    id: 'it-work',
    topicEn: 'IT work',
    topicAr: 'العمل في تقنية المعلومات (IT)',
    promptHint: 'an IT support or software team solving a real technical issue, system update, or user ticket at the office',
  },
  {
    id: 'travel',
    topicEn: 'Travel',
    topicAr: 'السفر والرحلات',
    promptHint: 'catching a train or flight, checking into a hotel, exploring a new city, or asking locals for help',
  },
  {
    id: 'shopping',
    topicEn: 'Shopping',
    topicAr: 'التسوق والاختيار',
    promptHint: 'shopping at a market, comparing prices, returning an item, or buying a thoughtful gift',
  },
  {
    id: 'job-interview',
    topicEn: 'Job interview',
    topicAr: 'مقابلة العمل',
    promptHint: 'preparing for or attending a job interview, sharing a career story, and handling an interview question',
  },
  {
    id: 'family',
    topicEn: 'Family',
    topicAr: 'العائلة والأهل',
    promptHint: 'a warm family dinner, weekend visit, helping a relative, or celebrating a family milestone',
  },
  {
    id: 'health',
    topicEn: 'Health',
    topicAr: 'الصحة والعافية',
    promptHint: 'building a healthier habit, visiting a clinic or pharmacy, taking a refreshing walk, or recovering energy',
  },
];

/**
 * Deterministically picks one of the 7 rotating topics for a YYYY-MM-DD date key.
 */
export function getTopicForDate(dateKey: string): DailyStoryTopic {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    return DAILY_STORY_TOPICS[0];
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const utcDays = Math.floor(Date.UTC(year, month, day) / (1000 * 60 * 60 * 24));
  const idx = ((utcDays % DAILY_STORY_TOPICS.length) + DAILY_STORY_TOPICS.length) % DAILY_STORY_TOPICS.length;
  return DAILY_STORY_TOPICS[idx];
}

export function loadDailyStories(): DailyStoryRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(DAILY_STORIES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as DailyStoryRecord[])
      .filter(
        (item) =>
          Boolean(item) &&
          typeof item.dateKey === 'string' &&
          typeof item.titleEn === 'string' &&
          Array.isArray(item.sentences) &&
          item.sentences.length > 0
      )
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  } catch {
    return [];
  }
}

function persistDailyStories(stories: DailyStoryRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    const sorted = [...stories]
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      .slice(0, MAX_ARCHIVED_STORIES);
    window.localStorage.setItem(DAILY_STORIES_STORAGE_KEY, JSON.stringify(sorted));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function saveDailyStory(story: DailyStoryRecord): DailyStoryRecord[] {
  const existing = loadDailyStories();
  const filtered = existing.filter((s) => s.dateKey !== story.dateKey);
  const next = [story, ...filtered].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  persistDailyStories(next);
  return next;
}

export function markDailyStoryCompleted(
  dateKey: string,
  completedDateKey: string
): DailyStoryRecord[] {
  const existing = loadDailyStories();
  const next = existing.map((story) =>
    story.dateKey === dateKey && !story.completedAt
      ? { ...story, completedAt: completedDateKey }
      : story
  );
  persistDailyStories(next);
  return next;
}

export function formatStoryDateAr(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return 'اليوم';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(d);
  } catch {
    return dateKey;
  }
}

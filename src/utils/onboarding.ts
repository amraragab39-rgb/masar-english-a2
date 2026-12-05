export const ONBOARDING_COMPLETED_KEY = 'masar_onboarding_completed_v1';

const STARTER_SAVED_IDS = new Set(['starter-saved-1', 'starter-saved-2']);

/**
 * Checks whether the current browser already belongs to an existing Masar learner
 * (progress, saved items beyond starters, custom settings, transcripts, stories, or API key).
 */
export function hasExistingLearnerData(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const ls = window.localStorage;

    // 1. Personal Gemini API key already saved
    if ((ls.getItem('masar_user_gemini_api_key_v1') ?? '').trim().length > 0) {
      return true;
    }

    // 2. Saved transcripts or daily stories
    const rawTranscripts = ls.getItem('masar_a2_transcripts_v1');
    if (rawTranscripts) {
      const parsed = JSON.parse(rawTranscripts);
      if (Array.isArray(parsed) && parsed.length > 0) return true;
    }

    const rawStories = ls.getItem('masar_daily_stories_v1');
    if (rawStories) {
      const parsed = JSON.parse(rawStories);
      if (Array.isArray(parsed) && parsed.length > 0) return true;
    }

    // 3. Existing progress (XP, streak, completed skills, exercises, or any active date)
    const rawProgress = ls.getItem('masar_a2_progress_v1');
    if (rawProgress) {
      const p = JSON.parse(rawProgress) as {
        totalXp?: number;
        streak?: number;
        lastActiveDate?: string | null;
        completedSkills?: Record<string, unknown[]>;
        completedExerciseIds?: unknown[];
        totalReviewsCompleted?: number;
      };
      if (
        (typeof p.totalXp === 'number' && p.totalXp > 0) ||
        (typeof p.streak === 'number' && p.streak > 0) ||
        Boolean(p.lastActiveDate) ||
        (p.completedSkills && Object.keys(p.completedSkills).length > 0) ||
        (Array.isArray(p.completedExerciseIds) && p.completedExerciseIds.length > 0) ||
        (typeof p.totalReviewsCompleted === 'number' && p.totalReviewsCompleted > 0)
      ) {
        return true;
      }
    }

    // 4. Existing user settings already configured
    const rawSettings = ls.getItem('masar_user_settings_v1');
    if (rawSettings) {
      const s = JSON.parse(rawSettings) as {
        planSetupCompleted?: boolean;
        placementResult?: unknown;
        level?: string;
        studyGoal?: string;
        dailyMinutes?: number;
      };
      if (
        s.planSetupCompleted === true ||
        Boolean(s.placementResult) ||
        (s.level && s.level !== 'A2') ||
        (s.studyGoal && s.studyGoal !== 'general') ||
        (typeof s.dailyMinutes === 'number' && s.dailyMinutes !== 30)
      ) {
        return true;
      }
    }

    // 5. Saved items modified beyond the 2 default starter items
    const rawSaved = ls.getItem('masar_a2_saved_items_v1');
    if (rawSaved) {
      const parsed = JSON.parse(rawSaved);
      if (Array.isArray(parsed)) {
        if (parsed.length > 2) return true;
        if (
          parsed.some(
            (item) =>
              item &&
              typeof item === 'object' &&
              typeof (item as { id?: unknown }).id === 'string' &&
              !STARTER_SAVED_IDS.has((item as { id: string }).id)
          )
        ) {
          return true;
        }
      }
    }
  } catch {
    // On storage parse error, err on the side of not disrupting the learner
    return false;
  }

  return false;
}

export function markOnboardingCompleted(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ONBOARDING_COMPLETED_KEY, '1');
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Returns true ONLY on a genuine first run for a brand-new user.
 * Automatically marks existing users as onboarded without touching any of their data.
 */
export function shouldShowFirstRunOnboarding(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem(ONBOARDING_COMPLETED_KEY) === '1') {
      return false;
    }
    if (hasExistingLearnerData()) {
      markOnboardingCompleted();
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

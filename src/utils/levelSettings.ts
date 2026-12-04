import {
  CEFRLevel,
  DailyStudyMinutes,
  GeminiTtsVoice,
  LearningUnit,
  PlacementTestResult,
  SkillKey,
  StudyGoal,
  UserSettings,
} from '../types/learning';

export const USER_SETTINGS_STORAGE_KEY = 'masar_user_settings_v1';

export const CEFR_LEVELS: CEFRLevel[] = ['A1', 'A2', 'B1', 'B2'];

export const STUDY_GOALS: StudyGoal[] = ['general', 'interviews', 'it-work', 'travel'];

export const DAILY_MINUTES_OPTIONS: DailyStudyMinutes[] = [15, 30, 45];

export const GEMINI_TTS_VOICES: GeminiTtsVoice[] = ['Kore', 'Puck', 'Charon', 'Zephyr'];

export interface GeminiTtsVoiceMeta {
  id: GeminiTtsVoice;
  nameAr: string;
  toneAr: string;
  descAr: string;
}

export const GEMINI_TTS_VOICE_META: Record<GeminiTtsVoice, GeminiTtsVoiceMeta> = {
  Kore: {
    id: 'Kore',
    nameAr: 'Kore (افتراضي)',
    toneAr: 'واضح وهادئ',
    descAr: 'نطق واضح ومتزن، مثالي للتعلم اليومي وتثبيت مخارج الحروف.',
  },
  Puck: {
    id: 'Puck',
    nameAr: 'Puck',
    toneAr: 'حيوي وودود',
    descAr: 'نبرة طبيعية نشطة مناسبة للمحادثات اليومية والقصص.',
  },
  Charon: {
    id: 'Charon',
    nameAr: 'Charon',
    toneAr: 'عميق ومهني',
    descAr: 'صوت هادئ ورصين مناسب لمقابلات العمل واجتماعات الـ IT.',
  },
  Zephyr: {
    id: 'Zephyr',
    nameAr: 'Zephyr',
    toneAr: 'مشرق وسلس',
    descAr: 'إيقاع سلس ومريح للاستماع الطويل ومراجعة البطاقات.',
  },
};

export interface StudyGoalMeta {
  id: StudyGoal;
  labelAr: string;
  shortDescAr: string;
  coachFocusAr: string;
  emphasizeCoach: boolean;
  priorityUnitIds: string[];
}

export const STUDY_GOAL_META: Record<StudyGoal, StudyGoalMeta> = {
  general: {
    id: 'general',
    labelAr: 'عام',
    shortDescAr: 'تطوير متوازن للاستماع والقراءة والمحادثة اليومية.',
    coachFocusAr: 'محادثة يومية خفيفة أو موقف حياتي',
    emphasizeCoach: false,
    priorityUnitIds: [],
  },
  interviews: {
    id: 'interviews',
    labelAr: 'مقابلات عمل',
    shortDescAr: 'التركيز على أسئلة المقابلات والتعريف بخبرتك ومهاراتك بثقة.',
    coachFocusAr: 'تدريب مقابلة عمل واقعية بالصوت أو الكتابة',
    emphasizeCoach: true,
    priorityUnitIds: [
      'unit-interview',
      'unit-greetings',
      'unit-work',
      'unit-opinions-storytelling',
      'unit-business-meetings',
    ],
  },
  'it-work': {
    id: 'it-work',
    labelAr: 'شغل IT',
    shortDescAr: 'إنجليزية الدعم الفني، الاجتماعات التقنية، والتواصل مع الفريق والعملاء.',
    coachFocusAr: 'مكالمة دعم فني (Help Desk) أو مقابلة IT',
    emphasizeCoach: true,
    priorityUnitIds: [
      'unit-tech-it',
      'unit-work',
      'unit-interview',
      'unit-business-meetings',
      'unit-opinions-storytelling',
    ],
  },
  travel: {
    id: 'travel',
    labelAr: 'سفر',
    shortDescAr: 'المطار، الفنادق، الاتجاهات، المطاعم، والتسوق أثناء السفر.',
    coachFocusAr: 'السفر والاتجاهات أو الطلب في المطعم',
    emphasizeCoach: false,
    priorityUnitIds: [
      'unit-travel',
      'unit-food',
      'unit-shopping',
      'unit-plans-weather',
      'unit-health',
    ],
  },
};

export interface CefrLevelMeta {
  level: CEFRLevel;
  labelAr: string;
  labelEn: string;
  shortDescAr: string;
  recommendationNoteAr: string;
  coachSummaryAr: string;
  badgeClass: string;
  ttsRate: number;
}

export const CEFR_LEVEL_META: Record<CEFRLevel, CefrLevelMeta> = {
  A1: {
    level: 'A1',
    labelAr: 'مبتدئ',
    labelEn: 'Beginner',
    shortDescAr: 'جمل قصيرة جداً ومفردات يومية أساسية للبدء بثقة.',
    recommendationNoteAr: 'ننصحك بالبدء بالوحدات التأسيسية 1–3 لبناء قاعدة قوية في التحية والروتين والعمل.',
    coachSummaryAr: 'جمل قصيرة وبسيطة جداً مع تصحيحات لطيفة لأهم القواعد الأساسية.',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    ttsRate: 0.88,
  },
  A2: {
    level: 'A2',
    labelAr: 'مبتدئ متقدم',
    labelEn: 'Elementary',
    shortDescAr: 'المحادثات اليومية، السفر، التسوق، والصحة بوضوح.',
    recommendationNoteAr: 'ننصحك بالتركيز على وحدات A2 (الوحدات 5–8) لتقوية مواقف الحياة اليومية والسفر.',
    coachSummaryAr: 'جمل يومية واضحة بمفردات شائعة وأسئلة مباشرة مناسبة لمستوى A2.',
    badgeClass: 'border-teal-200 bg-teal-50 text-teal-800',
    ttsRate: 0.94,
  },
  B1: {
    level: 'B1',
    labelAr: 'متوسط',
    labelEn: 'Intermediate',
    shortDescAr: 'العمل، مقابلات التوظيف، التعبير عن الآراء، وسرد القصص.',
    recommendationNoteAr: 'ننصحك بالوحدات 4 و9 و10 و11 لتطوير الإنجليزية في العمل والـ IT والنقاشات.',
    coachSummaryAr: 'جمل طبيعية مترابطة ومفردات عملية مع اقتراحات لصياغات أكثر سلاسة.',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-800',
    ttsRate: 0.98,
  },
  B2: {
    level: 'B2',
    labelAr: 'فوق المتوسط',
    labelEn: 'Upper-Intermediate',
    shortDescAr: 'اجتماعات العمل، العروض التقديمية، والتفاوض بطلاقة.',
    recommendationNoteAr:
      'ننصحك بالوحدتين 11 و12 (النقاش واجتماعات العمل)، إلى جانب التدريب المستمر مع «مدرب المحادثة» والنصوص والمقاطع الواقعية.',
    coachSummaryAr: 'إنجليزية مهنية وطبيعية غنية بالتعبيرات الدقيقة مع تصحيحات للأسلوب والدقة.',
    badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-800',
    ttsRate: 1.0,
  },
};

export function normalizeCefrLevel(value: unknown): CEFRLevel {
  if (value === 'A1' || value === 'A2' || value === 'B1' || value === 'B2') {
    return value;
  }
  return 'A2';
}

export function normalizeStudyGoal(value: unknown): StudyGoal {
  if (value === 'general' || value === 'interviews' || value === 'it-work' || value === 'travel') {
    return value;
  }
  return 'general';
}

export function normalizeDailyMinutes(value: unknown): DailyStudyMinutes {
  if (value === 15 || value === 30 || value === 45) {
    return value;
  }
  return 30;
}

export function normalizeGeminiTtsVoice(value: unknown): GeminiTtsVoice {
  if (value === 'Kore' || value === 'Puck' || value === 'Charon' || value === 'Zephyr') {
    return value;
  }
  return 'Kore';
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  level: 'A2',
  placementResult: null,
  studyGoal: 'general',
  dailyMinutes: 30,
  planSetupCompleted: false,
  geminiTtsEnabled: true,
  geminiTtsVoice: 'Kore',
};

export function loadUserSettings(): UserSettings {
  if (typeof window === 'undefined') return DEFAULT_USER_SETTINGS;
  try {
    const raw = window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_USER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    const level = normalizeCefrLevel(parsed?.level);
    const studyGoal = normalizeStudyGoal(parsed?.studyGoal);
    const dailyMinutes = normalizeDailyMinutes(parsed?.dailyMinutes);
    const planSetupCompleted = Boolean(parsed?.planSetupCompleted);
    const geminiTtsEnabled =
      typeof parsed?.geminiTtsEnabled === 'boolean' ? parsed.geminiTtsEnabled : true;
    const geminiTtsVoice = normalizeGeminiTtsVoice(parsed?.geminiTtsVoice);
    const placementResult: PlacementTestResult | null =
      parsed?.placementResult &&
      typeof parsed.placementResult.score === 'number' &&
      typeof parsed.placementResult.total === 'number'
        ? {
            ...parsed.placementResult,
            suggestedLevel: normalizeCefrLevel(parsed.placementResult.suggestedLevel),
          }
        : null;
    return {
      level,
      placementResult,
      studyGoal,
      dailyMinutes,
      planSetupCompleted,
      geminiTtsEnabled,
      geminiTtsVoice,
    };
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

export function saveUserSettings(settings: UserSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

/**
 * Canonical CEFR level assignment for all units without mutating existing Units 1–10 content.
 */
const UNIT_CEFR_BY_ID: Record<string, CEFRLevel> = {
  'unit-greetings': 'A1',
  'unit-routine': 'A1',
  'unit-work': 'A1',
  'unit-interview': 'B1',
  'unit-travel': 'A2',
  'unit-shopping': 'A2',
  'unit-health': 'A2',
  'unit-food': 'A2',
  'unit-tech-it': 'B1',
  'unit-plans-weather': 'B1',
  'unit-opinions-storytelling': 'B1',
  'unit-business-meetings': 'B2',
};

export function getUnitCefrLevel(unit: LearningUnit): CEFRLevel {
  if (unit.cefrLevel) return unit.cefrLevel;
  if (UNIT_CEFR_BY_ID[unit.id]) return UNIT_CEFR_BY_ID[unit.id];
  const upper = unit.level.toUpperCase();
  if (upper.includes('B2')) return 'B2';
  if (upper.includes('B1')) return 'B1';
  if (upper.includes('A1')) return 'A1';
  return 'A2';
}

/**
 * Priority unit IDs recommended first for each learner level.
 */
export const RECOMMENDED_UNIT_IDS_BY_LEVEL: Record<CEFRLevel, string[]> = {
  A1: ['unit-greetings', 'unit-routine', 'unit-work'],
  A2: ['unit-travel', 'unit-shopping', 'unit-health', 'unit-food'],
  B1: ['unit-interview', 'unit-tech-it', 'unit-plans-weather', 'unit-opinions-storytelling'],
  B2: ['unit-business-meetings', 'unit-opinions-storytelling'],
};

const FULL_PRIORITY_ORDER_BY_LEVEL: Record<CEFRLevel, string[]> = {
  A1: [
    'unit-greetings',
    'unit-routine',
    'unit-work',
    'unit-travel',
    'unit-shopping',
    'unit-health',
    'unit-food',
    'unit-interview',
    'unit-tech-it',
    'unit-plans-weather',
    'unit-opinions-storytelling',
    'unit-business-meetings',
  ],
  A2: [
    'unit-travel',
    'unit-shopping',
    'unit-health',
    'unit-food',
    'unit-greetings',
    'unit-routine',
    'unit-work',
    'unit-interview',
    'unit-tech-it',
    'unit-plans-weather',
    'unit-opinions-storytelling',
    'unit-business-meetings',
  ],
  B1: [
    'unit-interview',
    'unit-tech-it',
    'unit-plans-weather',
    'unit-opinions-storytelling',
    'unit-business-meetings',
    'unit-travel',
    'unit-shopping',
    'unit-health',
    'unit-food',
    'unit-greetings',
    'unit-routine',
    'unit-work',
  ],
  B2: [
    'unit-business-meetings',
    'unit-opinions-storytelling',
    'unit-interview',
    'unit-tech-it',
    'unit-plans-weather',
    'unit-travel',
    'unit-shopping',
    'unit-health',
    'unit-food',
    'unit-greetings',
    'unit-routine',
    'unit-work',
  ],
};

export function isUnitRecommendedForLevel(unitId: string, level: CEFRLevel): boolean {
  return RECOMMENDED_UNIT_IDS_BY_LEVEL[level].includes(unitId);
}

export function getNextRecommendedUnitSkill(
  units: LearningUnit[],
  skillOrder: SkillKey[],
  level: CEFRLevel,
  completedSkills: Record<string, SkillKey[]>
): { unit: LearningUnit; skillKey: SkillKey; isLevelMatch: boolean } {
  const unitById = new Map(units.map((u) => [u.id, u]));
  const orderedIds = FULL_PRIORITY_ORDER_BY_LEVEL[level];
  const prioritizedUnits: LearningUnit[] = [];

  for (const id of orderedIds) {
    const found = unitById.get(id);
    if (found) prioritizedUnits.push(found);
  }
  for (const u of units) {
    if (!prioritizedUnits.some((p) => p.id === u.id)) {
      prioritizedUnits.push(u);
    }
  }

  for (const unit of prioritizedUnits) {
    const done = completedSkills[unit.id] ?? [];
    for (const skillKey of skillOrder) {
      if (!done.includes(skillKey)) {
        return {
          unit,
          skillKey,
          isLevelMatch: isUnitRecommendedForLevel(unit.id, level),
        };
      }
    }
  }

  const fallbackUnit = prioritizedUnits[0] ?? units[0];
  return {
    unit: fallbackUnit,
    skillKey: skillOrder[0],
    isLevelMatch: isUnitRecommendedForLevel(fallbackUnit.id, level),
  };
}

import { CEFRLevel, PlacementTestResult } from '../types/learning';
import { getLocalDateKey } from '../utils/srs';

export interface PlacementQuestion {
  id: string;
  band: CEFRLevel;
  categoryAr: 'قواعد' | 'مفردات';
  promptAr: string;
  questionEn: string;
  options: string[];
  correctIndex: number;
}

/**
 * 12 static multiple-choice placement questions (3 per CEFR band: A1 -> A2 -> B1 -> B2).
 * Zero AI calls required; scored deterministically in-app.
 */
export const PLACEMENT_QUESTIONS: PlacementQuestion[] = [
  // ==================== A1 (Questions 1–3) ====================
  {
    id: 'pt-1',
    band: 'A1',
    categoryAr: 'قواعد',
    promptAr: 'اختر الكلمة الصحيحة لإكمال الجملة:',
    questionEn: 'Hello! My name ___ Sami, and I live in Amman.',
    options: ['am', 'is', 'are', 'be'],
    correctIndex: 1,
  },
  {
    id: 'pt-2',
    band: 'A1',
    categoryAr: 'قواعد',
    promptAr: 'اختر الصيغة الصحيحة للفعل:',
    questionEn: 'Every morning, she ___ coffee before work.',
    options: ['drink', 'drinking', 'drinks', 'drank'],
    correctIndex: 2,
  },
  {
    id: 'pt-3',
    band: 'A1',
    categoryAr: 'مفردات',
    promptAr: 'اختر الكلمة الأنسب للمعنى:',
    questionEn: 'My sister works at a hospital. She is a ___.',
    options: ['kitchen', 'nurse', 'ticket', 'window'],
    correctIndex: 1,
  },

  // ==================== A2 (Questions 4–6) ====================
  {
    id: 'pt-4',
    band: 'A2',
    categoryAr: 'قواعد',
    promptAr: 'اختر الزمن الصحيح للجملة:',
    questionEn: 'We ___ to the museum yesterday afternoon.',
    options: ['go', 'going', 'went', 'have go'],
    correctIndex: 2,
  },
  {
    id: 'pt-5',
    band: 'A2',
    categoryAr: 'قواعد',
    promptAr: 'اختر صيغة المقارنة الصحيحة:',
    questionEn: 'Taking the train is usually ___ than driving in heavy traffic.',
    options: ['fast', 'faster', 'more fast', 'fastest'],
    correctIndex: 1,
  },
  {
    id: 'pt-6',
    band: 'A2',
    categoryAr: 'مفردات',
    promptAr: 'اختر الكلمة الصحيحة في سياق السفر:',
    questionEn: 'Please show your passport and ___ at the airport gate.',
    options: ['boarding pass', 'receipt book', 'keyboard', 'medicine'],
    correctIndex: 0,
  },

  // ==================== B1 (Questions 7–9) ====================
  {
    id: 'pt-7',
    band: 'B1',
    categoryAr: 'قواعد',
    promptAr: 'اختر التركيب النحوي الصحيح:',
    questionEn: 'I ___ in this IT department since 2022.',
    options: ['work', 'am working', 'have worked', 'worked'],
    correctIndex: 2,
  },
  {
    id: 'pt-8',
    band: 'B1',
    categoryAr: 'قواعد',
    promptAr: 'اختر الإكمال الصحيح للجملة الشرطية:',
    questionEn: 'If I ___ more free time, I would join an English speaking club.',
    options: ['have', 'had', 'will have', 'am having'],
    correctIndex: 1,
  },
  {
    id: 'pt-9',
    band: 'B1',
    categoryAr: 'مفردات',
    promptAr: 'اختر الكلمة المناسبة للنقاش والعمل:',
    questionEn: 'We had different opinions at first, so we tried to find a fair ___.',
    options: ['compromise', 'luggage', 'forecast', 'salary'],
    correctIndex: 0,
  },

  // ==================== B2 (Questions 10–12) ====================
  {
    id: 'pt-10',
    band: 'B2',
    categoryAr: 'قواعد',
    promptAr: 'اختر أداة الربط الصحيحة نحويّاً:',
    questionEn: '___ the tight deadline, the engineering team delivered the update without errors.',
    options: ['Although', 'Despite', 'However', 'Even though'],
    correctIndex: 1,
  },
  {
    id: 'pt-11',
    band: 'B2',
    categoryAr: 'قواعد',
    promptAr: 'اختر الصيغة الصحيحة للشرط الماضي:',
    questionEn: 'Had we reviewed the contract more carefully, we ___ that costly mistake.',
    options: ['would avoid', 'will avoid', 'would have avoided', 'had avoided'],
    correctIndex: 2,
  },
  {
    id: 'pt-12',
    band: 'B2',
    categoryAr: 'مفردات',
    promptAr: 'اختر التعبير المهني الأدق في سياق الاجتماعات:',
    questionEn: 'Before approving the proposal, we need to verify whether the timeline is truly ___.',
    options: ['feasible', 'cheerful', 'borrowed', 'delayed'],
    correctIndex: 0,
  },
];

export function scorePlacementTest(selectedAnswers: Record<string, number>): PlacementTestResult {
  const bandScores: Record<CEFRLevel, { correct: number; total: number }> = {
    A1: { correct: 0, total: 0 },
    A2: { correct: 0, total: 0 },
    B1: { correct: 0, total: 0 },
    B2: { correct: 0, total: 0 },
  };

  let score = 0;

  for (const q of PLACEMENT_QUESTIONS) {
    bandScores[q.band].total += 1;
    if (selectedAnswers[q.id] === q.correctIndex) {
      score += 1;
      bandScores[q.band].correct += 1;
    }
  }

  let suggestedLevel: CEFRLevel = 'A1';
  if (score >= 10) {
    suggestedLevel = 'B2';
  } else if (score >= 7) {
    suggestedLevel = 'B1';
  } else if (score >= 4) {
    suggestedLevel = 'A2';
  } else {
    suggestedLevel = 'A1';
  }

  return {
    score,
    total: PLACEMENT_QUESTIONS.length,
    suggestedLevel,
    completedAt: getLocalDateKey(new Date()),
    bandScores,
  };
}

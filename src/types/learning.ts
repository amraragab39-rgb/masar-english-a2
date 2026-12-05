export type SkillKey = 'vocabulary' | 'listening' | 'reading' | 'writing' | 'speaking';

export type NavSection = 'units' | 'saved' | 'coach' | 'audio' | 'practice' | 'progress' | 'settings';

export type CoachScenarioId =
  | 'it-interview'
  | 'helpdesk-call'
  | 'small-talk'
  | 'restaurant'
  | 'travel-directions';

export interface CoachSentence {
  id: string;
  english: string;
  arabic: string;
}

export interface CoachCorrection {
  id: string;
  originalEnglish: string;
  correctedEnglish: string;
  correctedArabic: string;
  explanationAr: string;
}

export interface CoachMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  sentences?: CoachSentence[];
  correction?: CoachCorrection | null;
  createdAt: number;
}

export interface CoachScenario {
  id: CoachScenarioId;
  number: string;
  titleAr: string;
  titleEn: string;
  aiRoleAr: string;
  aiRoleEn: string;
  learnerRoleAr: string;
  descriptionAr: string;
  levelTag: string;
  helpfulStartersEn: string[];
}

export type SavedItemKind = 'word' | 'sentence';

export interface TranscriptSentence {
  id: string;
  english: string;
  arabic: string;
  startSec?: number;
  endSec?: number;
}

export interface TranscriptCoverageInfo {
  isComplete: boolean;
  coveredPercent: number;
  coveredSeconds?: number;
  totalSeconds?: number;
  processedChunks: number;
  totalChunks: number;
  noteAr?: string;
}

export interface SavedTranscriptRecord {
  id: string;
  title: string;
  sourceType: 'upload' | 'record' | 'speech' | 'youtube';
  engine: 'gemini' | 'webspeech' | 'manual' | 'youtube-captions' | 'youtube-gemini' | 'pasted';
  sourceUrl?: string;
  sourceTag?: string;
  coverage?: TranscriptCoverageInfo;
  hasStoredAudio?: boolean;
  sentences: TranscriptSentence[];
  createdAt: number;
}

export interface VocabItem {
  id: string;
  english: string;
  arabic: string;
  pronunciationAr: string;
  partOfSpeechAr: string;
  exampleEn: string;
  exampleAr: string;
}

export interface ListeningItem {
  id: string;
  english: string;
  arabic: string;
  speakerContextAr: string;
  optionsAr: string[];
  correctIndex: number;
}

export interface ReadingSentence {
  id: string;
  english: string;
  arabic: string;
}

export interface ReadingQuestion {
  id: string;
  questionAr: string;
  optionsAr: string[];
  correctIndex: number;
  explanationAr: string;
}

export interface ReadingPassage {
  id: string;
  titleEn: string;
  titleAr: string;
  readingTimeAr: string;
  sentences: ReadingSentence[];
  questions: ReadingQuestion[];
}

export interface WritingItem {
  id: string;
  promptAr: string;
  modelAnswerEn: string;
  acceptedAnswersEn?: string[];
  hintWordsEn: string[];
  tipAr: string;
}

export interface SpeakingItem {
  id: string;
  english: string;
  arabic: string;
  contextAr: string;
  pronunciationTipAr: string;
}

export type CEFRLevel = 'A1' | 'A2' | 'B1' | 'B2';

export type StudyGoal = 'general' | 'interviews' | 'it-work' | 'travel';

export type DailyStudyMinutes = 15 | 30 | 45;

export type GeminiTtsVoice = 'Kore' | 'Puck' | 'Charon' | 'Zephyr';

export interface PlacementTestResult {
  score: number;
  total: number;
  suggestedLevel: CEFRLevel;
  completedAt: string; // YYYY-MM-DD
  bandScores: Record<CEFRLevel, { correct: number; total: number }>;
}

export interface UserSettings {
  level: CEFRLevel;
  placementResult?: PlacementTestResult | null;
  studyGoal: StudyGoal;
  dailyMinutes: DailyStudyMinutes;
  planSetupCompleted: boolean;
  geminiTtsEnabled: boolean;
  geminiTtsVoice: GeminiTtsVoice;
}

export interface LearningUnit {
  id: string;
  number: string;
  titleAr: string;
  titleEn: string;
  level: string;
  cefrLevel?: CEFRLevel;
  descriptionAr: string;
  imageUrl: string;
  estimatedMinutes: number;
  vocabulary: VocabItem[];
  listening: ListeningItem[];
  reading: ReadingPassage;
  writing: WritingItem[];
  speaking: SpeakingItem[];
}

export type ReviewRating = 'known' | 'forgot';

export interface ReviewSchedule {
  /** Number of consecutive successful "known" reviews (0 = new or reset) */
  repetitions: number;
  /** Scheduled interval in days (0 before first review, then 1 -> 3 -> 7 -> longer) */
  intervalDays: number;
  /** SM-2-lite ease factor (starts at 2.3) */
  easeFactor: number;
  /** Local calendar date YYYY-MM-DD when the item is next due */
  nextReviewDate: string;
  /** Local calendar date YYYY-MM-DD when the item was last reviewed */
  lastReviewedDate?: string;
  /** Total number of times reviewed */
  reviewCount: number;
}

export interface SavedItem {
  id: string;
  english: string;
  arabic: string;
  kind: SavedItemKind;
  sourceLabelAr: string;
  unitId?: string;
  isCustom: boolean;
  exampleEn?: string;
  exampleAr?: string;
  noteAr?: string;
  createdAt: number;
  srs?: ReviewSchedule;
}

export interface ProgressState {
  totalXp: number;
  dailyXp: number;
  dailyGoal: number;
  streak: number;
  longestStreak: number;
  lastActiveDate: string | null;
  completedSkills: Record<string, SkillKey[]>;
  completedExerciseIds: string[];
  dailyHistory: Record<string, number>;
  totalReviewsCompleted?: number;
  reviewHistory?: Record<string, number>;
  skillCompletedHistory?: Record<string, number>;
  coachExchangesHistory?: Record<string, number>;
  coachSessionsHistory?: Record<string, number>;
  practiceHistory?: Record<string, number>;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: 'teal' | 'amber' | 'slate';
}

export interface DailyStorySentence {
  id: string;
  english: string;
  arabic: string;
}

export interface DailyStoryKeyWord {
  id: string;
  english: string;
  arabic: string;
  exampleEn?: string;
  noteAr?: string;
}

export interface DailyStoryRecord {
  id: string;
  dateKey: string; // Local calendar date YYYY-MM-DD
  level: CEFRLevel;
  topicId: string;
  topicAr: string;
  topicEn: string;
  titleEn: string;
  titleAr: string;
  sentences: DailyStorySentence[];
  keyWords: DailyStoryKeyWord[];
  wovenWords: string[];
  wordCount: number;
  createdAt: number;
  completedAt?: string;
}

import { useEffect, useMemo } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Headphones,
  Layers,
  Mic,
  PenLine,
} from 'lucide-react';
import { SKILL_META } from '../data/curriculum';
import { LearningUnit, SkillKey } from '../types/learning';
import { SaveCandidate } from '../hooks/useLearningStore';
import { useTtsPrefetch } from '../hooks/useTtsPrefetch';
import { CEFR_LEVEL_META, getUnitCefrLevel } from '../utils/levelSettings';
import { stopSpeaking } from '../utils/speech';
import { VocabularySection } from './VocabularySection';
import { ListeningSection, ReadingSection } from './ListeningReadingSections';
import { SpeakingSection, WritingSection } from './WritingSpeakingSections';

interface LessonWorkspaceProps {
  unit: LearningUnit;
  activeSkill: SkillKey;
  onSelectSkill: (skill: SkillKey) => void;
  onBackToUnits: () => void;
  completedSkills: SkillKey[];
  isItemSaved: (english: string) => boolean;
  onToggleSave: (candidate: SaveCandidate) => void;
  onAwardXp: (amount: number, exerciseId?: string) => void;
  onMarkSkillCompleted: (unitId: string, skill: SkillKey) => void;
}

const SKILL_ICONS: Record<SkillKey, typeof Layers> = {
  vocabulary: Layers,
  listening: Headphones,
  reading: BookOpen,
  writing: PenLine,
  speaking: Mic,
};

export function LessonWorkspace({
  unit,
  activeSkill,
  onSelectSkill,
  onBackToUnits,
  completedSkills,
  isItemSaved,
  onToggleSave,
  onAwardXp,
  onMarkSkillCompleted,
}: LessonWorkspaceProps) {
  const unitCefr = getUnitCefrLevel(unit);
  const unitCefrMeta = CEFR_LEVEL_META[unitCefr];

  // Stop any playing/looping sentence when switching skills or leaving the lesson
  useEffect(() => {
    stopSpeaking();
    return () => {
      stopSpeaking();
    };
  }, [unit.id, activeSkill]);

  // Background prefetch playable items for the currently open lesson skill (max 20, concurrency 2)
  const lessonPrefetchTexts = useMemo(() => {
    if (activeSkill === 'vocabulary') {
      return unit.vocabulary.flatMap((v) =>
        v.exampleEn ? [v.english, v.exampleEn] : [v.english]
      );
    }
    if (activeSkill === 'listening') {
      return unit.listening.map((item) => item.english);
    }
    if (activeSkill === 'reading') {
      return unit.reading.sentences.map((s) => s.english);
    }
    if (activeSkill === 'writing') {
      return unit.writing.map((w) => w.modelAnswerEn);
    }
    return unit.speaking.map((s) => s.english);
  }, [unit, activeSkill]);

  useTtsPrefetch(lessonPrefetchTexts, true);

  return (
    <div className="space-y-6">
      {/* Unit Header & Navigation */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              onBackToUnits();
            }}
            className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-slate-600 hover:text-teal-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة إلى جميع الوحدات</span>
          </button>

          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 tabular-nums">
            <span
              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold ${unitCefrMeta.badgeClass}`}
            >
              {unitCefr}
            </span>
            <span>الوحدة {unit.number}</span>
            <span className="text-slate-300">·</span>
            <span>{completedSkills.length} من 5 مهارات مكتملة</span>
          </div>
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 text-balance">
            {unit.titleAr}
          </h1>
          <p className="font-en text-sm font-medium text-slate-500 text-left sm:text-right">
            {unit.titleEn}
          </p>
        </div>

        {/* 5-Skill Segmented Bar */}
        <div className="flex w-full max-w-full items-center gap-1.5 overflow-x-auto pb-1">
          {SKILL_META.map((skill) => {
            const Icon = SKILL_ICONS[skill.key];
            const isActive = activeSkill === skill.key;
            const isDone = completedSkills.includes(skill.key);

            return (
              <button
                key={skill.key}
                type="button"
                onClick={() => onSelectSkill(skill.key)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-teal-300 hover:bg-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{skill.labelAr}</span>
                {isDone && (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-teal-100' : 'text-teal-600'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Skill Canvas */}
      <div>
        {activeSkill === 'vocabulary' && (
          <VocabularySection
            unit={unit}
            isItemSaved={isItemSaved}
            onToggleSave={onToggleSave}
            onAwardXp={onAwardXp}
            onCompleteSkill={() => onMarkSkillCompleted(unit.id, 'vocabulary')}
            isCompleted={completedSkills.includes('vocabulary')}
          />
        )}

        {activeSkill === 'listening' && (
          <ListeningSection
            unit={unit}
            isItemSaved={isItemSaved}
            onToggleSave={onToggleSave}
            onAwardXp={onAwardXp}
            onCompleteSkill={() => onMarkSkillCompleted(unit.id, 'listening')}
            isCompleted={completedSkills.includes('listening')}
          />
        )}

        {activeSkill === 'reading' && (
          <ReadingSection
            unit={unit}
            isItemSaved={isItemSaved}
            onToggleSave={onToggleSave}
            onAwardXp={onAwardXp}
            onCompleteSkill={() => onMarkSkillCompleted(unit.id, 'reading')}
            isCompleted={completedSkills.includes('reading')}
          />
        )}

        {activeSkill === 'writing' && (
          <WritingSection
            unit={unit}
            isItemSaved={isItemSaved}
            onToggleSave={onToggleSave}
            onAwardXp={onAwardXp}
            onCompleteSkill={() => onMarkSkillCompleted(unit.id, 'writing')}
            isCompleted={completedSkills.includes('writing')}
          />
        )}

        {activeSkill === 'speaking' && (
          <SpeakingSection
            unit={unit}
            isItemSaved={isItemSaved}
            onToggleSave={onToggleSave}
            onAwardXp={onAwardXp}
            onCompleteSkill={() => onMarkSkillCompleted(unit.id, 'speaking')}
            isCompleted={completedSkills.includes('speaking')}
          />
        )}
      </div>
    </div>
  );
}

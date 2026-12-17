import type { FileSystem } from '../../filesystem.js';
import { writeText } from '../../filesystem.js';

import { handoffSlotsOf, lessonsOf } from './paths.js';

export interface HandoffAssembly {
  readonly lessonCount: number;
  readonly outputPath: string;
  readonly status: 'written';
}

const HANDOFF_SLOTS = ['goal', 'placement', 'skills', 'done'] as const;

const handoffPromptFor = (
  slots: Readonly<Record<string, string>>,
  lessons: readonly string[],
): string => `# HANDOFF PROMPT - ${slots.goal}

## The task

${slots.goal}

## Why it exists

${lessons.map((lesson) => `- ${lesson}`).join('\n')}

## Placement decision

${slots.placement}

## Skills to use for the work itself

${slots.skills}

## Deterministic versus prose

Anything a session could get wrong by memory becomes a script; anything that needs judgement stays
prose in the owning skill.

## Definition of done

${slots.done}
`;

/**
 * Assembles one self-contained tangent handoff prompt from the ledger's distilled lessons. Richer
 * is safer than shorter: the receiving session owns none of this conversation.
 */
export const assembleHandoff = async (
  fileSystem: FileSystem,
  ledgerPath: string,
  outputPath: string,
): Promise<HandoffAssembly> => {
  const ledger = await fileSystem.readFile(ledgerPath, 'utf8');
  const slots = handoffSlotsOf(ledger);
  const lessons = lessonsOf(ledger);
  const missing = HANDOFF_SLOTS.filter((slot) => !(slots[slot] ?? '').trim());
  if (missing.length > 0) {
    throw new Error(`The handoff slots are empty: ${missing.join(', ')}.`);
  }
  if (lessons.length === 0) {
    throw new Error(
      'The ledger has no distilled lessons section, so the handoff would lose its content.',
    );
  }
  const prompt = handoffPromptFor(slots, lessons);
  await writeText(fileSystem, outputPath, prompt);
  return { lessonCount: lessons.length, outputPath, status: 'written' };
};

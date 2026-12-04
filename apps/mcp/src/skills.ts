import { SKILL_FILES } from "./skills.generated.ts";

/**
 * Agent skills bundled with the server (skills/ at the repository root,
 * embedded by `pnpm gen:skills`): workflows and known traps for an agent that
 * knows nothing about Torvel. Served from memory, never from disk, so a
 * name can only pick one of these texts.
 */

export const SKILL_NAMES = [
  "torvel-modeling",
  "torvel-experiments",
  "torvel-movement",
  "torvel-reporting",
  "torvel-dynamics",
] as const;
export type SkillName = (typeof SKILL_NAMES)[number];

// A skill folder without a name here (or the reverse) fails to compile.
const FILES: Readonly<Record<SkillName, Readonly<Record<string, string>>>> = SKILL_FILES;
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _sameNames: Exact<keyof typeof SKILL_FILES, SkillName> = true;
void _sameNames;

const DEFAULT_FILE = "SKILL.md";

const isSkill = (name: string): name is SkillName =>
  (SKILL_NAMES as readonly string[]).includes(name);

export type SkillReference =
  | {
      readonly ok: true;
      readonly skill: SkillName;
      readonly file: string;
      readonly text: string;
      readonly files: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

/** One file of one skill; unknown names list the valid ones. */
export function skillReference(input: { skill: string; file?: string }): SkillReference {
  if (!isSkill(input.skill)) {
    return {
      ok: false,
      message: `Unknown skill "${input.skill}". Skills: ${SKILL_NAMES.join(", ")}.`,
    };
  }
  const files = FILES[input.skill];
  const names = Object.keys(files);
  const file = input.file ?? DEFAULT_FILE;
  const text = files[file];
  if (text === undefined) {
    return {
      ok: false,
      message: `Skill ${input.skill} has no file "${file}". Files: ${names.join(", ")}.`,
    };
  }
  return { ok: true, skill: input.skill, file, text, files: names };
}

/**
 * Skill directories that every deterministic scan must skip.
 *
 * An installed runtime plugin writes generated skill packages directly into the skills directory:
 * `dsh-continual-evolve` regenerates each `SKILL.md` on every patrol and treats its central store as
 * the source of truth. Those packages carry no atom map, no comprehension set, and no rubric by
 * design, and no instruction lifecycle can produce them, so auditing one reports a failure the
 * owner cannot repair. Every scan therefore skips the whole directory instead.
 *
 * The list is a default, not a lock: one run can widen its own scope through the environment
 * variable below.
 */

/** Directory-name prefixes skipped by every scan in the runtime. */
export const IGNORED_SKILL_DIRECTORY_PREFIXES: readonly string[] = ['evolve-'];

/** Comma-separated override for {@link ignoredSkillDirectoryPrefixes}. */
export const SCAN_IGNORE_SKILLS_ENV = 'AGENTS_SCAN_IGNORE_SKILLS';

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * The prefixes a scan must skip. An unset or empty override means the default list; a set override
 * replaces it, so a scan that wants the default list back must pass it explicitly.
 */
export const ignoredSkillDirectoryPrefixes = (
  environment: Environment = process.env,
): readonly string[] => {
  const override = environment[SCAN_IGNORE_SKILLS_ENV];
  if (override === undefined) {
    return [...IGNORED_SKILL_DIRECTORY_PREFIXES];
  }
  return override
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value !== '');
};

/** Whether a skill directory name is excluded from deterministic scanning. */
export const isIgnoredSkillDirectory = (
  name: string,
  environment: Environment = process.env,
): boolean => ignoredSkillDirectoryPrefixes(environment).some((prefix) => name.startsWith(prefix));

/** Keep only the skill directory names a scan must audit. */
export const keptSkillDirectoryNames = (
  entries: readonly { readonly name: string }[],
  environment: Environment = process.env,
): readonly string[] =>
  entries.map((entry) => entry.name).filter((name) => !isIgnoredSkillDirectory(name, environment));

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

/**
 * Repository-relative path prefixes skipped by every scan in the runtime.
 *
 * `templates/loom/` holds the channel prompt assets the loom engine owns. The engine records their
 * hashes in its own manifest, so a skill scan that walked them would demand an atom map and a
 * receipt the owner deliberately never writes. The namespace is excluded from every deterministic
 * scan instead.
 */
export const IGNORED_PATH_PREFIXES: readonly string[] = ['templates/loom'];

/** Comma-separated override for {@link ignoredSkillDirectoryPrefixes}. */
export const SCAN_IGNORE_SKILLS_ENV = 'AGENTS_SCAN_IGNORE_SKILLS';

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * The ambient environment, read once from the host object rather than through a per-call global
 * read. Every caller and every test injects an explicit environment; this snapshot only serves a
 * production call that omits one, and it keeps the module free of a live ambient boundary.
 */
const ambientEnvironment: Environment =
  (globalThis as { readonly process?: { readonly env?: Environment } }).process?.env ?? {};

/**
 * The prefixes a scan must skip. An unset or empty override means the default list; a set override
 * replaces it, so a scan that wants the default list back must pass it explicitly.
 */
export const ignoredSkillDirectoryPrefixes = (
  environment: Environment = ambientEnvironment,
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

/** Whether an absolute or agents-root-relative path sits inside an ignored scan namespace. */
export const isIgnoredPath = (
  path: string,
  prefixes: readonly string[] = IGNORED_PATH_PREFIXES,
): boolean => {
  const normalized = path.replaceAll('\\', '/').replace(/^\.\//u, '');
  const trimmed = prefixes.map((prefix) => prefix.replace(/\/+$/u, ''));
  return trimmed.some(
    (prefix) =>
      normalized === prefix
      || normalized.startsWith(`${prefix}/`)
      || normalized.endsWith(`/${prefix}`)
      || normalized.includes(`/${prefix}/`),
  );
};

/** Whether a skill directory name is excluded from deterministic scanning. */
export const isIgnoredSkillDirectory = (
  name: string,
  environment: Environment = ambientEnvironment,
): boolean => ignoredSkillDirectoryPrefixes(environment).some((prefix) => name.startsWith(prefix));

/** Keep only the skill directory names a scan must audit. */
export const keptSkillDirectoryNames = (
  entries: readonly { readonly name: string }[],
  environment: Environment = ambientEnvironment,
): readonly string[] =>
  entries.map((entry) => entry.name).filter((name) => !isIgnoredSkillDirectory(name, environment));

import { basename, dirname, resolve } from 'node:path';
/** Shared checks of the two plan validators: a plan before execution and a completed plan. */
export const nonEmptyString = (value: unknown, label: string, issues: string[]): string => {
  if (typeof value !== 'string' || !value.trim()) {
    issues.push(`${label} must be a non-empty string.`);
    return '';
  }
  return value.trim();
};
export const requireSection = (
  sections: Readonly<Record<string, string>>,
  heading: string,
  issues: string[],
  placeholder: RegExp,
  allowSchemaPlaceholders = false,
): string => {
  const value = sections[heading] ?? '';
  if (!value) {
    issues.push(`${heading} must contain content.`);
  }
  if (!allowSchemaPlaceholders && placeholder.test(value)) {
    issues.push(`${heading} contains an unresolved placeholder.`);
  }
  return value;
};
export const validateH1MatchesTitle = (body: string, title: string, issues: string[]): void => {
  const h1Matches = [...body.matchAll(/^# (.+)$/gmu)];
  if (h1Matches.length === 0) {
    issues.push(
      'Plan body must begin with exactly one H1 (# <title>) on the first line after the YAML frontmatter.',
    );
    return;
  }
  if (h1Matches.length > 1) {
    issues.push(`Plan body must contain exactly one H1; found ${h1Matches.length}.`);
    return;
  }
  const h1Text = h1Matches[0][1].trim();
  if (h1Text !== title.trim()) {
    issues.push(
      `Document H1 ("${h1Text}") must equal the frontmatter title ("${title.trim()}") verbatim.`,
    );
  }
};
export const validatePlanPath = (
  planPath: string,
  expectedIndex: string,
  issues: string[],
): void => {
  const canonical = resolve(planPath);
  const marker = '/.agents/plans/';
  const markerIndex = canonical.lastIndexOf(marker);
  if (markerIndex <= 0 || !canonical.endsWith('.md')) {
    issues.push('Plan path must be an absolute Markdown file under .agents/plans/<plan-index>.');
    return;
  }
  const route = canonical.slice(markerIndex + marker.length).split('/');
  if (route.length !== 2 || route[0] !== expectedIndex || !route[1]) {
    issues.push('Plan path must use the matching .agents/plans/<plan-index>/<plan>.md route.');
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(expectedIndex)) {
    issues.push('plan_index must be one safe path segment.');
  }
  if (basename(canonical) !== route.at(-1) || dirname(canonical).endsWith('/.agents/plans')) {
    issues.push('Plan path must identify one named plan file inside its index directory.');
  }
};
export const validDate = (value: string, label: string, issues: string[]): void => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    issues.push(`${label} must use YYYY-MM-DD.`);
    return;
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    issues.push(`${label} must be a real calendar date.`);
  }
};

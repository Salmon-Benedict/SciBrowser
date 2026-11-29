import { execFile } from 'child_process';
import { promisify } from 'util';
import { resolveBin } from './binResolver';

const execFileAsync = promisify(execFile);
export const CLAUDE_BIN = resolveBin('claude');

/**
 * Observed once in testing: a structured-output string field came back with
 * stray trailing tag-like artifacts (e.g. "...text</note>\n</invoke>\n"),
 * not reproducible on retry. Strip anything that looks like trailing
 * closing tags before this text reaches the UI.
 */
function sanitizeText(s: string): string {
  return s.replace(/(\s*<\/[^>]{1,40}>)+\s*$/g, '').trimEnd();
}

function sanitizeFields<T>(obj: T, keys: (keyof T)[]): T {
  const copy: T = { ...obj };
  for (const key of keys) {
    const value = copy[key];
    if (typeof value === 'string') {
      (copy[key] as unknown) = sanitizeText(value);
    }
  }
  return copy;
}

export interface TriageResult {
  difficulty: number;
  rationale: string;
}

export interface ProposedSolution {
  title: string;
  summary: string;
  details: string;
}

const TRIAGE_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    difficulty: { type: 'integer', minimum: 1, maximum: 5 },
    rationale: { type: 'string' }
  },
  required: ['difficulty', 'rationale']
});

const SOLUTIONS_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    solutions: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          summary: { type: 'string' },
          details: { type: 'string' }
        },
        required: ['title', 'summary', 'details']
      }
    }
  },
  required: ['solutions']
});

const SINGLE_SOLUTION_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    details: { type: 'string' }
  },
  required: ['title', 'summary', 'details']
});

export interface ProjectValidation {
  fits: boolean;
  note: string;
}

const VALIDATION_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    fits: { type: 'boolean' },
    note: { type: 'string' }
  },
  required: ['fits', 'note']
});

/**
 * Both calls pass the prompt as a single execFile argument (no shell), so
 * untrusted issue/problem text can't be interpreted as shell syntax.
 */
export async function triageIssue(issueText: string): Promise<TriageResult> {
  const prompt =
    'Read this GitHub issue and rate its difficulty to fix on a 1-5 scale ' +
    '(1 = trivial/lint-level, 5 = very hard/deep algorithmic).\n\n' + issueText;

  const { stdout } = await execFileAsync(
    CLAUDE_BIN,
    ['-p', prompt, '--output-format', 'json', '--json-schema', TRIAGE_SCHEMA],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout);
  return sanitizeFields(parsed.structured_output as TriageResult, ['rationale']);
}

export async function proposeSolutions(problemText: string): Promise<ProposedSolution[]> {
  const prompt =
    'Read this GitHub issue and propose 1-3 distinct candidate solutions. For each, ' +
    'give a short title, a one-to-two sentence summary, and a longer "details" ' +
    'write-up of the approach and reasoning. This is a proposal stage, not execution ' +
    '— do not write final code.\n\n' + problemText;

  const { stdout } = await execFileAsync(
    CLAUDE_BIN,
    ['-p', prompt, '--output-format', 'json', '--json-schema', SOLUTIONS_SCHEMA],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout);
  const result = parsed.structured_output as { solutions: ProposedSolution[] };
  return result.solutions.map(s => sanitizeFields(s, ['title', 'summary', 'details']));
}

/** One additional solution, optionally steered by the user's own guidance. */
export async function proposeOneSolution(
  problemText: string,
  steering: string
): Promise<ProposedSolution> {
  const focus = steering.trim()
    ? `The user wants this one focused on/considering: "${steering.trim()}".`
    : 'The user wants one more distinct candidate solution beyond whatever has already been proposed.';

  const prompt =
    `Read this GitHub issue. ${focus} Propose exactly one candidate solution: a short ` +
    'title, a one-to-two sentence summary, and a longer "details" write-up of the ' +
    'approach and reasoning. This is a proposal stage, not execution — do not write ' +
    'final code.\n\n' + problemText;

  const { stdout } = await execFileAsync(
    CLAUDE_BIN,
    ['-p', prompt, '--output-format', 'json', '--json-schema', SINGLE_SOLUTION_SCHEMA],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout);
  return sanitizeFields(parsed.structured_output as ProposedSolution, ['title', 'summary', 'details']);
}

/** Sanity-check a repo someone is about to add to the allowlist. */
export async function validateProject(repo: string, ghDescription: string): Promise<ProjectValidation> {
  const prompt =
    `A user wants to add the GitHub repo "${repo}" (description: "${ghDescription}") ` +
    'to a curated list of open-source scientific-software projects to triage issues on. ' +
    'Say whether it plausibly fits that theme, and give a one-sentence note on what kind ' +
    'of project it is / what easy-fix opportunities it might have.';

  const { stdout } = await execFileAsync(
    CLAUDE_BIN,
    ['-p', prompt, '--output-format', 'json', '--json-schema', VALIDATION_SCHEMA],
    { maxBuffer: 10 * 1024 * 1024 }
  );

  const parsed = JSON.parse(stdout);
  return sanitizeFields(parsed.structured_output as ProjectValidation, ['note']);
}

import { execFile } from 'child_process';
import { promisify } from 'util';
import { resolveBin } from './binResolver';

const execFileAsync = promisify(execFile);
export const CLAUDE_BIN = resolveBin('claude');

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
  return parsed.structured_output as TriageResult;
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
  return result.solutions;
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
  return parsed.structured_output as ProposedSolution;
}

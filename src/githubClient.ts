import { execFile } from 'child_process';
import { promisify } from 'util';
import { Problem, RepoSearchResult } from './models';
import { resolveBin } from './binResolver';

const execFileAsync = promisify(execFile);
const GH_BIN = resolveBin('gh');

export async function fetchIssue(repo: string, number: number): Promise<Problem> {
  const { stdout } = await execFileAsync(GH_BIN, [
    'issue', 'view', String(number),
    '--repo', repo,
    '--json', 'number,title,body,url'
  ]);
  return { ...(JSON.parse(stdout) as Omit<Problem, 'repo'>), repo };
}

export async function fetchOpenIssues(repo: string, limit = 8): Promise<Problem[]> {
  const { stdout } = await execFileAsync(GH_BIN, [
    'issue', 'list',
    '--repo', repo,
    '--state', 'open',
    '--limit', String(limit),
    '--json', 'number,title,body,url'
  ]);
  const items = JSON.parse(stdout) as Omit<Problem, 'repo'>[];
  return items.map(i => ({ ...i, repo }));
}

export async function searchRepos(query: string, limit = 15): Promise<RepoSearchResult[]> {
  const { stdout } = await execFileAsync(GH_BIN, [
    'search', 'repos', query,
    '--limit', String(limit),
    '--json', 'fullName,description,stargazersCount'
  ]);
  const items = JSON.parse(stdout) as { fullName: string; description: string; stargazersCount: number }[];
  return items.map(i => ({ fullName: i.fullName, description: i.description, stars: i.stargazersCount }));
}

// A plain query (e.g. "LISP") is dominated by generic tutorials/interpreters;
// scientific projects in that ecosystem rarely surface in the top results.
// Fanning out across science-flavored variants and merging surfaces them —
// verified empirically: "LISP science"/"LISP research"/"LISP numerical" each
// turn up genuinely scientific repos a bare "LISP" search misses entirely.
const SCIENCE_MODIFIERS = ['science', 'scientific computing', 'research', 'numerical'];

export async function searchCandidateRepos(query: string, limitPerQuery = 8): Promise<RepoSearchResult[]> {
  const queries = [query, ...SCIENCE_MODIFIERS.map(m => `${query} ${m}`)];
  const batches = await Promise.all(
    queries.map(q => searchRepos(q, limitPerQuery).catch(() => [] as RepoSearchResult[]))
  );
  const seen = new Map<string, RepoSearchResult>();
  for (const batch of batches) {
    for (const r of batch) {
      if (!seen.has(r.fullName)) {
        seen.set(r.fullName, r);
      }
    }
  }
  return [...seen.values()];
}

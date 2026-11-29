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

export async function searchRepos(query: string, limit = 8): Promise<RepoSearchResult[]> {
  const { stdout } = await execFileAsync(GH_BIN, [
    'search', 'repos', query,
    '--limit', String(limit),
    '--json', 'fullName,description,stargazersCount'
  ]);
  const items = JSON.parse(stdout) as { fullName: string; description: string; stargazersCount: number }[];
  return items.map(i => ({ fullName: i.fullName, description: i.description, stars: i.stargazersCount }));
}

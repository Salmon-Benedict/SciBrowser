import { execFile } from 'child_process';
import { promisify } from 'util';
import { Problem } from './models';
import { resolveBin } from './binResolver';

const execFileAsync = promisify(execFile);

export async function fetchIssue(repo: string, number: number): Promise<Problem> {
  const { stdout } = await execFileAsync(resolveBin('gh'), [
    'issue', 'view', String(number),
    '--repo', repo,
    '--json', 'number,title,body,url'
  ]);
  return JSON.parse(stdout) as Problem;
}

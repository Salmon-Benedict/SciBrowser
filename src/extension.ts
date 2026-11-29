import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';

import { fetchIssue } from './githubClient';
import { triageIssue, proposeSolutions, proposeOneSolution, CLAUDE_BIN } from './claudeClient';
import { Problem, Solution } from './models';
import { ProblemsSummaryProvider, ProblemItem } from './problemsProvider';
import { SolutionsSummaryProvider, SolutionItem } from './solutionsProvider';
import { DetailsViewProvider, openBigDetailsPane } from './detailsView';
import { resolveBin } from './binResolver';

const execFileAsync = promisify(execFile);
const GH_BIN = resolveBin('gh');
const GIT_BIN = resolveBin('git');

// MVP: one hardcoded project/issue. See "Sci Browser — plan.md" for the phased
// plan to generalize this into a real allowlist + multi-issue pull.
const REPO = 'sympy/sympy';
const ISSUE_NUMBER = 31365;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Sci Browser');
  context.subscriptions.push(output);
  output.appendLine(`Sci Browser activating. gh=${GH_BIN} git=${GIT_BIN} claude=${CLAUDE_BIN}`);

  function reportError(prefix: string, err: unknown): void {
    output.appendLine(`${prefix}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    output.show(true);
    vscode.window.showErrorMessage(`Sci Browser: ${prefix} — ${String(err)}`);
  }

  const problemsProvider = new ProblemsSummaryProvider();
  const problemDetails = new DetailsViewProvider();
  const solutionsProvider = new SolutionsSummaryProvider();
  const solutionDetails = new DetailsViewProvider();

  let currentProblem: Problem | undefined;
  let currentSolutions: Solution[] = [];
  // Draft solutions the user is writing themselves, keyed by the untitled
  // document's URI, until they run "Submit My Solution".
  const pendingOwnDrafts = new Map<string, { title: string; summary: string }>();

  const problemsView = vscode.window.createTreeView('sciBrowserProblemsSummary', {
    treeDataProvider: problemsProvider
  });
  const solutionsView = vscode.window.createTreeView('sciBrowserSolutionsSummary', {
    treeDataProvider: solutionsProvider
  });

  context.subscriptions.push(
    problemsView,
    solutionsView,
    vscode.window.registerWebviewViewProvider('sciBrowserProblemDetails', problemDetails),
    vscode.window.registerWebviewViewProvider('sciBrowserSolutionDetails', solutionDetails)
  );

  problemDetails.clear();
  solutionDetails.clear();

  problemsView.onDidChangeSelection(e => {
    const item = e.selection[0];
    if (item) {
      problemDetails.show(`#${item.problem.number}: ${item.problem.title}`, item.problem.body);
    }
  });

  solutionsView.onDidChangeSelection(e => {
    const item = e.selection[0];
    if (item) {
      solutionDetails.show(item.solution.title, item.solution.details);
    }
  });

  solutionsView.onDidChangeCheckboxState(e => {
    for (const [item, state] of e.items) {
      solutionsProvider.setVerified(
        item.solution.id,
        state === vscode.TreeItemCheckboxState.Checked
      );
    }
  });

  async function refreshProblems(): Promise<void> {
    const problem = await fetchIssue(REPO, ISSUE_NUMBER);
    if (currentProblem) {
      // preserve any existing triage result across a refresh
      problem.difficulty = currentProblem.difficulty;
      problem.rationale = currentProblem.rationale;
    }
    currentProblem = problem;
    problemsProvider.setProblems([problem]);
    problemDetails.show(`#${problem.number}: ${problem.title}`, problem.body);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('sciBrowser.refreshProblems', async () => {
      await refreshProblems();
    }),

    // Bound as each ProblemItem/SolutionItem's `command`, so VS Code invokes
    // it per the user's "List: Open Mode" setting (workbench.list.openMode;
    // default singleClick, set to doubleClick for literal double-click-to-
    // open). Also reachable via the inline "Open" icon on each row.
    vscode.commands.registerCommand('sciBrowser.openProblemBig', (item?: ProblemItem) => {
      const problem = item?.problem ?? currentProblem;
      if (!problem) {
        return;
      }
      openBigDetailsPane(`#${problem.number}: ${problem.title}`, problem.body);
    }),

    vscode.commands.registerCommand('sciBrowser.openSolutionBig', (item?: SolutionItem) => {
      const solution = item?.solution ?? currentSolutions[0];
      if (!solution) {
        return;
      }
      openBigDetailsPane(solution.title, `${solution.summary}\n\n${solution.details}`);
    }),

    vscode.commands.registerCommand('sciBrowser.triageProblem', async (item?: ProblemItem) => {
      const problem = item?.problem ?? currentProblem;
      if (!problem) {
        return;
      }
      vscode.window.showInformationMessage('Sci Browser: triaging problem…');
      try {
        const triage = await triageIssue(`${problem.title}\n\n${problem.body}`);
        problem.difficulty = triage.difficulty;
        problem.rationale = triage.rationale;
        currentProblem = problem;
        problemsProvider.updateProblem(problem);
      } catch (err) {
        reportError('triage failed', err);
      }
    }),

    vscode.commands.registerCommand('sciBrowser.proposeSolutions', async (item?: ProblemItem) => {
      const problem = item?.problem ?? currentProblem;
      if (!problem) {
        return;
      }
      vscode.window.showInformationMessage('Sci Browser: proposing solutions…');
      try {
        const proposed = await proposeSolutions(`${problem.title}\n\n${problem.body}`);
        const newOnes: Solution[] = proposed.map(p => ({
          id: crypto.randomUUID(),
          title: p.title,
          summary: p.summary,
          details: p.details,
          verified: false,
          source: 'auto'
        }));
        currentSolutions = currentSolutions.concat(newOnes);
        solutionsProvider.setSolutions(currentSolutions);
        solutionDetails.show(newOnes[0].title, newOnes[0].details);
      } catch (err) {
        reportError('propose solutions failed', err);
      }
    }),

    vscode.commands.registerCommand('sciBrowser.askClaudeForSolution', async (item?: ProblemItem) => {
      const problem = item?.problem ?? currentProblem;
      if (!problem) {
        return;
      }
      const steering = await vscode.window.showInputBox({
        prompt: 'What should this solution focus on or consider? (leave blank for "another distinct approach")',
        ignoreFocusOut: true
      });
      if (steering === undefined) {
        return; // cancelled
      }
      vscode.window.showInformationMessage('Sci Browser: asking Claude for a solution…');
      try {
        const proposed = await proposeOneSolution(`${problem.title}\n\n${problem.body}`, steering);
        const newOne: Solution = {
          id: crypto.randomUUID(),
          title: proposed.title,
          summary: proposed.summary,
          details: proposed.details,
          verified: false,
          source: 'asked'
        };
        currentSolutions = currentSolutions.concat([newOne]);
        solutionsProvider.setSolutions(currentSolutions);
        solutionDetails.show(newOne.title, newOne.details);
      } catch (err) {
        reportError('ask Claude for a solution failed', err);
      }
    }),

    vscode.commands.registerCommand('sciBrowser.addOwnSolution', async () => {
      const title = await vscode.window.showInputBox({
        prompt: 'Title for your solution',
        ignoreFocusOut: true
      });
      if (!title) {
        return;
      }
      const summary = await vscode.window.showInputBox({
        prompt: 'One-line summary',
        ignoreFocusOut: true
      });
      if (summary === undefined) {
        return;
      }

      const doc = await vscode.workspace.openTextDocument({
        language: 'markdown',
        content:
          `<!-- Write the details of your solution below, then run ` +
          `"Sci Browser: Submit My Solution" (Cmd/Ctrl+Shift+P) from this editor. -->\n\n`
      });
      pendingOwnDrafts.set(doc.uri.toString(), { title, summary });
      await vscode.window.showTextDocument(doc);
      vscode.window.showInformationMessage(
        'Sci Browser: write your solution details, then run "Sci Browser: Submit My Solution".'
      );
    }),

    vscode.commands.registerCommand('sciBrowser.submitOwnSolution', async () => {
      const editor = vscode.window.activeTextEditor;
      const key = editor?.document.uri.toString();
      const draft = key ? pendingOwnDrafts.get(key) : undefined;
      if (!editor || !draft) {
        vscode.window.showErrorMessage(
          'Sci Browser: no pending solution draft in the active editor. Run "Add My Own Solution" first.'
        );
        return;
      }

      const details = editor.document.getText();
      const newOne: Solution = {
        id: crypto.randomUUID(),
        title: draft.title,
        summary: draft.summary,
        details,
        verified: false,
        source: 'user'
      };
      currentSolutions = currentSolutions.concat([newOne]);
      solutionsProvider.setSolutions(currentSolutions);
      solutionDetails.show(newOne.title, newOne.details);
      pendingOwnDrafts.delete(key!);
      vscode.window.showInformationMessage(`Sci Browser: added your solution "${draft.title}".`);
    }),

    vscode.commands.registerCommand('sciBrowser.workOnSolution', async (item?: SolutionItem) => {
      const solution = item?.solution ?? currentSolutions[0];
      if (!currentProblem || !solution) {
        return;
      }
      try {
        await workOnSolution(currentProblem, solution);
      } catch (err) {
        reportError('work on solution failed', err);
      }
    }),

    vscode.commands.registerCommand('sciBrowser.sendToPR', async (item?: SolutionItem) => {
      const solution = item?.solution ?? currentSolutions.find(s => s.verified);
      if (!currentProblem || !solution) {
        return;
      }
      if (!solution.verified) {
        vscode.window.showErrorMessage(
          'Sci Browser: check the verification box on the solution before sending to PR.'
        );
        return;
      }
      try {
        await sendToPR(currentProblem, solution);
      } catch (err) {
        reportError('send to PR failed', err);
      }
    })
  );

  refreshProblems().catch(err => reportError('failed to load problem', err));
}

function cacheDir(): string {
  return path.join(os.homedir(), '.sci-browser');
}

function repoCachePath(repo: string): string {
  return path.join(cacheDir(), 'repos', repo.replace('/', '__'));
}

function worktreePath(repo: string, issueNumber: number): string {
  return path.join(cacheDir(), 'worktrees', `${repo.replace('/', '__')}-issue-${issueNumber}`);
}

async function ensureBaseClone(repo: string): Promise<string> {
  const dest = repoCachePath(repo);
  if (!fs.existsSync(dest)) {
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await execFileAsync(GH_BIN, ['repo', 'clone', repo, dest]);
  }
  return dest;
}

async function workOnSolution(problem: Problem, solution: Solution): Promise<void> {
  const base = await ensureBaseClone(REPO);
  const wt = worktreePath(REPO, problem.number);
  const branch = `sci-browser/issue-${problem.number}`;

  if (!fs.existsSync(wt)) {
    await execFileAsync(GIT_BIN, ['worktree', 'add', '-b', branch, wt], { cwd: base });
  }

  // Problem/solution text (untrusted, external content) is written to a file
  // rather than interpolated into the shell command below — the terminal
  // command sent via sendText is a fixed string, so nothing in that content
  // can be interpreted as shell syntax. Claude reads the file itself.
  const briefFile = path.join(wt, '.sci-browser-brief.md');
  await fs.promises.writeFile(
    briefFile,
    `# ${REPO} issue #${problem.number}\n\n${problem.title}\n\n${problem.body}\n\n` +
      `## Chosen solution: ${solution.title}\n\n${solution.summary}\n\n${solution.details}\n`
  );

  const terminal = vscode.window.createTerminal({
    name: `Sci Browser: issue #${problem.number}`,
    cwd: wt
  });
  terminal.show();
  terminal.sendText(
    'claude "Read .sci-browser-brief.md for the issue and the chosen solution approach, then implement and verify a fix in this worktree."',
    true
  );
}

async function sendToPR(problem: Problem, solution: Solution): Promise<void> {
  const wt = worktreePath(REPO, problem.number);
  const branch = `sci-browser/issue-${problem.number}`;

  if (!fs.existsSync(wt)) {
    throw new Error('No worktree found — run "Work on Solution" first.');
  }

  await execFileAsync(GIT_BIN, ['push', '-u', 'origin', branch], { cwd: wt });
  await execFileAsync(
    GH_BIN,
    [
      'pr', 'create',
      '--repo', REPO,
      '--title', `Fix #${problem.number}: ${solution.title}`,
      '--body', `Fixes #${problem.number}.\n\n${solution.summary}\n\nProposed and verified via Sci Browser.`,
      '--head', branch
    ],
    { cwd: wt }
  );

  vscode.window.showInformationMessage(`Sci Browser: PR opened for issue #${problem.number}.`);
}

export function deactivate(): void {}

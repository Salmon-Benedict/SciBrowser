import * as vscode from 'vscode';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';

import { fetchIssue, fetchOpenIssues, searchCandidateRepos } from './githubClient';
import {
  triageIssue,
  proposeSolutions,
  proposeOneSolution,
  filterScientificRepos,
  CLAUDE_BIN
} from './claudeClient';
import { Problem, Solution, ProjectEntry, RepoSearchResult } from './models';
import { ProblemsSummaryProvider, ProblemItem } from './problemsProvider';
import { SolutionsSummaryProvider, SolutionItem } from './solutionsProvider';
import { ProjectsProvider, ProjectItem } from './projectsProvider';
import { SearchViewProvider } from './searchView';
import { DetailsViewProvider, openBigDetailsPane } from './detailsView';
import { resolveBin } from './binResolver';

const execFileAsync = promisify(execFile);
const GH_BIN = resolveBin('gh');
const GIT_BIN = resolveBin('git');

const PROJECTS_KEY = 'sciBrowser.projects';
const DISMISSED_PROBLEMS_KEY = 'sciBrowser.dismissedProblems';
// Seed allowlist: just the project/issue this MVP was built and validated
// against. "Sci Browser — plan.md" has the full plan for growing this list.
const DEFAULT_PROJECTS: ProjectEntry[] = [
  { repo: 'sympy/sympy', description: 'Symbolic mathematics library', active: true }
];
// Kept pinned/merged into sympy/sympy's issue list so earlier manual testing
// against this specific issue stays reachable even as the list grows.
const PINNED_SYMPY_ISSUE = 31365;

function problemKey(p: Problem): string {
  return `${p.repo}#${p.number}`;
}

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Sci Browser');
  context.subscriptions.push(output);
  output.appendLine(`Sci Browser activating. gh=${GH_BIN} git=${GIT_BIN} claude=${CLAUDE_BIN}`);

  function reportError(prefix: string, err: unknown): void {
    output.appendLine(`${prefix}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    output.show(true);
    vscode.window.showErrorMessage(`Sci Browser: ${prefix} — ${String(err)}`);
  }

  const projectsProvider = new ProjectsProvider();
  const problemsProvider = new ProblemsSummaryProvider();
  const problemDetails = new DetailsViewProvider();
  const solutionsProvider = new SolutionsSummaryProvider();
  const solutionDetails = new DetailsViewProvider();

  let selectedProblem: Problem | undefined;
  const solutionsByProblem = new Map<string, Solution[]>();
  // Draft solutions the user is writing themselves, keyed by the untitled
  // document's URI, until they run "Submit My Solution".
  const pendingOwnDrafts = new Map<string, { title: string; summary: string }>();

  function getProjects(): ProjectEntry[] {
    return context.globalState.get<ProjectEntry[]>(PROJECTS_KEY, DEFAULT_PROJECTS);
  }

  async function saveProjects(projects: ProjectEntry[]): Promise<void> {
    await context.globalState.update(PROJECTS_KEY, projects);
    projectsProvider.setProjects(projects);
  }

  function getDismissedProblems(): Set<string> {
    return new Set(context.globalState.get<string[]>(DISMISSED_PROBLEMS_KEY, []));
  }

  async function dismissProblem(problem: Problem): Promise<void> {
    const dismissed = getDismissedProblems();
    dismissed.add(problemKey(problem));
    await context.globalState.update(DISMISSED_PROBLEMS_KEY, [...dismissed]);
  }

  function solutionsFor(problem: Problem): Solution[] {
    return solutionsByProblem.get(problemKey(problem)) ?? [];
  }

  function addSolutions(problem: Problem, newOnes: Solution[]): void {
    const updated = solutionsFor(problem).concat(newOnes);
    solutionsByProblem.set(problemKey(problem), updated);
    if (selectedProblem && problemKey(selectedProblem) === problemKey(problem)) {
      solutionsProvider.setSolutions(updated);
    }
  }

  const projectsView = vscode.window.createTreeView('sciBrowserProjects', {
    treeDataProvider: projectsProvider
  });
  const problemsView = vscode.window.createTreeView('sciBrowserProblemsSummary', {
    treeDataProvider: problemsProvider
  });
  const solutionsView = vscode.window.createTreeView('sciBrowserSolutionsSummary', {
    treeDataProvider: solutionsProvider
  });

  const searchView = new SearchViewProvider(
    async (query: string) => {
      const raw = await searchCandidateRepos(query);
      if (raw.length === 0) {
        return [];
      }
      let matches: { fullName: string; note: string }[];
      try {
        matches = await filterScientificRepos(query, raw);
      } catch (err) {
        output.appendLine(`filterScientificRepos failed, showing unfiltered results: ${String(err)}`);
        return raw; // fail open rather than show nothing
      }
      return matches
        .map((m): RepoSearchResult | undefined => {
          const orig = raw.find(r => r.fullName === m.fullName);
          return orig ? { ...orig, note: m.note } : undefined;
        })
        .filter((r): r is RepoSearchResult => r !== undefined);
    },
    async (result: RepoSearchResult) => {
      const projects = getProjects();
      if (projects.some(p => p.repo === result.fullName)) {
        throw new Error('Already in the project list.');
      }
      const description = result.note ?? result.description ?? '(no description)';
      const updated = projects.concat([{ repo: result.fullName, description, active: true }]);
      await saveProjects(updated);
      await refreshProblems();
    },
    (result: RepoSearchResult) => {
      const body = [result.description || '(no description)', result.note ? `\nFit note: ${result.note}` : '']
        .join('\n');
      openBigDetailsPane(`${result.fullName} (${result.stars}★)`, body);
    }
  );

  context.subscriptions.push(
    projectsView,
    problemsView,
    solutionsView,
    vscode.window.registerWebviewViewProvider('sciBrowserSearch', searchView),
    vscode.window.registerWebviewViewProvider('sciBrowserProblemDetails', problemDetails),
    vscode.window.registerWebviewViewProvider('sciBrowserSolutionDetails', solutionDetails)
  );

  projectsProvider.setProjects(getProjects());
  problemDetails.clear();
  solutionDetails.clear();

  projectsView.onDidChangeCheckboxState(e => {
    for (const [item, state] of e.items) {
      projectsProvider.setActive(item.project.repo, state === vscode.TreeItemCheckboxState.Checked);
    }
    void saveProjects(projectsProvider.getProjects()).then(() => refreshProblems());
  });

  problemsView.onDidChangeCheckboxState(e => {
    for (const [item, state] of e.items) {
      problemsProvider.setCompleted(
        item.problem.repo,
        item.problem.number,
        state === vscode.TreeItemCheckboxState.Checked
      );
    }
  });

  problemsView.onDidChangeSelection(e => {
    const item = e.selection[0];
    if (item) {
      selectedProblem = item.problem;
      problemDetails.show(`${item.problem.repo} #${item.problem.number}: ${item.problem.title}`, item.problem.body);
      solutionsProvider.setSolutions(solutionsFor(item.problem));
      solutionDetails.clear();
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
    const activeProjects = getProjects().filter(p => p.active);
    const problemLists = await Promise.all(
      activeProjects.map(async p => {
        const issues = await fetchOpenIssues(p.repo);
        if (p.repo === 'sympy/sympy' && !issues.some(i => i.number === PINNED_SYMPY_ISSUE)) {
          try {
            issues.unshift(await fetchIssue(p.repo, PINNED_SYMPY_ISSUE));
          } catch (err) {
            output.appendLine(`Failed to fetch pinned sympy issue: ${String(err)}`);
          }
        }
        return issues;
      })
    );

    const dismissed = getDismissedProblems();
    const problems = problemLists.flat().filter(p => !dismissed.has(problemKey(p)));
    // preserve any existing triage result and completed flag across a refresh
    for (const problem of problems) {
      const existing = problemsProvider.getItems().find(i => problemKey(i.problem) === problemKey(problem));
      if (existing) {
        problem.difficulty = existing.problem.difficulty;
        problem.rationale = existing.problem.rationale;
        problem.completed = existing.problem.completed;
      }
    }

    problemsProvider.setProblems(problems);

    if (selectedProblem) {
      const stillThere = problems.find(p => problemKey(p) === problemKey(selectedProblem!));
      if (stillThere) {
        selectedProblem = stillThere;
        problemDetails.show(`${stillThere.repo} #${stillThere.number}: ${stillThere.title}`, stillThere.body);
        return;
      }
    }

    const first = problems[0];
    selectedProblem = first;
    if (first) {
      problemDetails.show(`${first.repo} #${first.number}: ${first.title}`, first.body);
      solutionsProvider.setSolutions(solutionsFor(first));
    } else {
      problemDetails.clear();
      solutionsProvider.setSolutions([]);
    }
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('sciBrowser.refreshProblems', async () => {
      await refreshProblems();
    }),

    vscode.commands.registerCommand('sciBrowser.removeProject', async (item?: ProjectItem) => {
      if (!item) {
        return;
      }
      const remaining = getProjects().filter(p => p.repo !== item.project.repo);
      await saveProjects(remaining);
      await refreshProblems();
    }),

    // Bound as each ProblemItem/SolutionItem's `command`, so VS Code invokes
    // it per the user's "List: Open Mode" setting (workbench.list.openMode;
    // default singleClick, set to doubleClick for literal double-click-to-
    // open). Also reachable via the inline "Open" icon on each row.
    vscode.commands.registerCommand('sciBrowser.openProblemBig', (item?: ProblemItem) => {
      const problem = item?.problem ?? selectedProblem;
      if (!problem) {
        return;
      }
      openBigDetailsPane(`${problem.repo} #${problem.number}: ${problem.title}`, problem.body);
    }),

    // Writes the problem to a stable file and copies "@<path>" to the
    // clipboard, so it can be pasted into ANY running `claude` terminal
    // (Claude Code reads an @-referenced file's content into context) —
    // not just the one "Work on Solution" opens.
    vscode.commands.registerCommand('sciBrowser.copyProblemReference', async (item?: ProblemItem) => {
      const problem = item?.problem ?? selectedProblem;
      if (!problem) {
        return;
      }
      try {
        const refPath = await writeProblemReferenceFile(problem);
        await vscode.env.clipboard.writeText(`@${refPath}`);
        vscode.window.showInformationMessage(
          `Sci Browser: copied @-reference for ${problem.repo}#${problem.number} — paste into any Claude terminal.`
        );
      } catch (err) {
        reportError('copy problem reference failed', err);
      }
    }),

    // Hides the problem locally (persisted dismiss list) — does not touch the
    // GitHub issue itself. A later refresh re-pulls open issues from GitHub,
    // so the dismiss list keeps it from reappearing.
    vscode.commands.registerCommand('sciBrowser.deleteProblem', async (item?: ProblemItem) => {
      const problem = item?.problem ?? selectedProblem;
      if (!problem) {
        return;
      }
      await dismissProblem(problem);
      problemsProvider.removeProblem(problem.repo, problem.number);
      solutionsByProblem.delete(problemKey(problem));

      if (selectedProblem && problemKey(selectedProblem) === problemKey(problem)) {
        const next = problemsProvider.getItems()[0]?.problem;
        selectedProblem = next;
        if (next) {
          problemDetails.show(`${next.repo} #${next.number}: ${next.title}`, next.body);
          solutionsProvider.setSolutions(solutionsFor(next));
        } else {
          problemDetails.clear();
          solutionsProvider.setSolutions([]);
        }
        solutionDetails.clear();
      }
    }),

    vscode.commands.registerCommand('sciBrowser.openSolutionBig', (item?: SolutionItem) => {
      const solution = item?.solution ?? (selectedProblem && solutionsFor(selectedProblem)[0]);
      if (!solution) {
        return;
      }
      openBigDetailsPane(solution.title, `${solution.summary}\n\n${solution.details}`);
    }),

    vscode.commands.registerCommand('sciBrowser.triageProblem', async (item?: ProblemItem) => {
      const problem = item?.problem ?? selectedProblem;
      if (!problem) {
        return;
      }
      vscode.window.showInformationMessage('Sci Browser: triaging problem…');
      try {
        const triage = await triageIssue(`${problem.title}\n\n${problem.body}`);
        problem.difficulty = triage.difficulty;
        problem.rationale = triage.rationale;
        problemsProvider.updateProblem(problem);
      } catch (err) {
        reportError('triage failed', err);
      }
    }),

    vscode.commands.registerCommand('sciBrowser.proposeSolutions', async (item?: ProblemItem) => {
      const problem = item?.problem ?? selectedProblem;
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
        addSolutions(problem, newOnes);
        solutionDetails.show(newOnes[0].title, newOnes[0].details);
      } catch (err) {
        reportError('propose solutions failed', err);
      }
    }),

    vscode.commands.registerCommand('sciBrowser.askClaudeForSolution', async (item?: ProblemItem) => {
      const problem = item?.problem ?? selectedProblem;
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
        addSolutions(problem, [newOne]);
        solutionDetails.show(newOne.title, newOne.details);
      } catch (err) {
        reportError('ask Claude for a solution failed', err);
      }
    }),

    vscode.commands.registerCommand('sciBrowser.addOwnSolution', async () => {
      if (!selectedProblem) {
        return;
      }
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
      if (!editor || !draft || !selectedProblem) {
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
      addSolutions(selectedProblem, [newOne]);
      solutionDetails.show(newOne.title, newOne.details);
      pendingOwnDrafts.delete(key!);
      vscode.window.showInformationMessage(`Sci Browser: added your solution "${draft.title}".`);
    }),

    vscode.commands.registerCommand('sciBrowser.workOnSolution', async (item?: SolutionItem) => {
      const problem = selectedProblem;
      const solution = item?.solution ?? (problem && solutionsFor(problem)[0]);
      if (!problem || !solution) {
        return;
      }
      try {
        await workOnSolution(problem, solution);
      } catch (err) {
        reportError('work on solution failed', err);
      }
    }),

    // Reachable from either pane: a ProblemItem (Problems pane) resolves to
    // that problem's own verified solution, a SolutionItem (Solutions pane)
    // is used directly, and no item (command palette) falls back to
    // whichever problem is currently selected.
    vscode.commands.registerCommand('sciBrowser.sendToPR', async (item?: ProblemItem | SolutionItem) => {
      let problem: Problem | undefined;
      let solution: Solution | undefined;

      if (item instanceof ProblemItem) {
        problem = item.problem;
        solution = solutionsFor(problem).find(s => s.verified);
      } else if (item instanceof SolutionItem) {
        problem = selectedProblem;
        solution = item.solution;
      } else {
        problem = selectedProblem;
        solution = problem && solutionsFor(problem).find(s => s.verified);
      }

      if (!problem || !solution) {
        vscode.window.showErrorMessage('Sci Browser: no verified solution to send to PR for this problem.');
        return;
      }
      if (!solution.verified) {
        vscode.window.showErrorMessage(
          'Sci Browser: check the verification box on the solution before sending to PR.'
        );
        return;
      }
      try {
        await sendToPR(problem, solution);
      } catch (err) {
        reportError('send to PR failed', err);
      }
    })
  );

  refreshProblems().catch(err => reportError('failed to load problems', err));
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

function problemReferencePath(problem: Problem): string {
  return path.join(cacheDir(), 'problems', `${problem.repo.replace('/', '__')}-issue-${problem.number}.md`);
}

/** Writes (or rewrites) the stable file that `@`-references point at. */
async function writeProblemReferenceFile(problem: Problem): Promise<string> {
  const refPath = problemReferencePath(problem);
  await fs.promises.mkdir(path.dirname(refPath), { recursive: true });
  const triage = problem.difficulty
    ? `\n## Sci Browser triage\n\nDifficulty: ${problem.difficulty}/5\n${problem.rationale ?? ''}\n`
    : '';
  await fs.promises.writeFile(
    refPath,
    `# ${problem.repo} issue #${problem.number}\n\n${problem.title}\n\n${problem.body}\n${triage}`
  );
  return refPath;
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
  const base = await ensureBaseClone(problem.repo);
  const wt = worktreePath(problem.repo, problem.number);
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
    `# ${problem.repo} issue #${problem.number}\n\n${problem.title}\n\n${problem.body}\n\n` +
      `## Chosen solution: ${solution.title}\n\n${solution.summary}\n\n${solution.details}\n`
  );

  const terminal = vscode.window.createTerminal({
    name: `Sci Browser: ${problem.repo}#${problem.number}`,
    cwd: wt
  });
  terminal.show();
  terminal.sendText(
    'claude "Read .sci-browser-brief.md for the issue and the chosen solution approach, then implement and verify a fix in this worktree."',
    true
  );
}

async function sendToPR(problem: Problem, solution: Solution): Promise<void> {
  const wt = worktreePath(problem.repo, problem.number);
  const branch = `sci-browser/issue-${problem.number}`;

  if (!fs.existsSync(wt)) {
    throw new Error('No worktree found — run "Work on Solution" first.');
  }

  await execFileAsync(GIT_BIN, ['push', '-u', 'origin', branch], { cwd: wt });
  await execFileAsync(
    GH_BIN,
    [
      'pr', 'create',
      '--repo', problem.repo,
      '--title', `Fix #${problem.number}: ${solution.title}`,
      '--body', `Fixes #${problem.number}.\n\n${solution.summary}\n\nProposed and verified via Sci Browser.`,
      '--head', branch
    ],
    { cwd: wt }
  );

  vscode.window.showInformationMessage(`Sci Browser: PR opened for ${problem.repo}#${problem.number}.`);
}

export function deactivate(): void {}

import * as vscode from 'vscode';
import { Problem } from './models';
import { truncateWords } from './utils';

export class ProblemItem extends vscode.TreeItem {
  constructor(public readonly problem: Problem) {
    super(`#${problem.number}: ${truncateWords(problem.title)}`, vscode.TreeItemCollapsibleState.None);
    const difficulty = problem.difficulty ? `difficulty ${problem.difficulty}/5` : 'not triaged';
    this.description = `${problem.repo} · ${difficulty}`;
    this.tooltip = problem.rationale ?? problem.body.slice(0, 200);
    this.contextValue = 'sciBrowserProblem';
    this.command = {
      command: 'sciBrowser.openProblemBig',
      title: 'Open',
      arguments: [this]
    };
  }
}

export class ProblemsSummaryProvider implements vscode.TreeDataProvider<ProblemItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<ProblemItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private items: ProblemItem[] = [];

  setProblems(problems: Problem[]): void {
    this.items = problems.map(p => new ProblemItem(p));
    this._onDidChangeTreeData.fire(undefined);
  }

  updateProblem(problem: Problem): void {
    this.items = this.items.map(i =>
      i.problem.repo === problem.repo && i.problem.number === problem.number
        ? new ProblemItem(problem)
        : i
    );
    this._onDidChangeTreeData.fire(undefined);
  }

  getItems(): ProblemItem[] {
    return this.items;
  }

  getTreeItem(element: ProblemItem): vscode.TreeItem {
    return element;
  }

  getChildren(): ProblemItem[] {
    return this.items;
  }
}

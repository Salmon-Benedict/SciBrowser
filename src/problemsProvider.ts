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
    this.checkboxState = problem.completed
      ? vscode.TreeItemCheckboxState.Checked
      : vscode.TreeItemCheckboxState.Unchecked;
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

  setCompleted(repo: string, number: number, completed: boolean): void {
    const item = this.items.find(i => i.problem.repo === repo && i.problem.number === number);
    if (item) {
      item.problem.completed = completed;
      item.checkboxState = completed
        ? vscode.TreeItemCheckboxState.Checked
        : vscode.TreeItemCheckboxState.Unchecked;
      this._onDidChangeTreeData.fire(undefined);
    }
  }

  removeProblem(repo: string, number: number): void {
    this.items = this.items.filter(i => !(i.problem.repo === repo && i.problem.number === number));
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

import * as vscode from 'vscode';
import { Solution } from './models';
import { truncateWords } from './utils';

const SOURCE_ICON: Record<Solution['source'], string> = {
  auto: 'lightbulb',
  asked: 'comment-discussion',
  user: 'account'
};

export class SolutionItem extends vscode.TreeItem {
  constructor(public readonly solution: Solution) {
    super(truncateWords(solution.title), vscode.TreeItemCollapsibleState.None);
    this.description = truncateWords(solution.summary);
    this.iconPath = new vscode.ThemeIcon(SOURCE_ICON[solution.source]);
    this.checkboxState = solution.verified
      ? vscode.TreeItemCheckboxState.Checked
      : vscode.TreeItemCheckboxState.Unchecked;
    this.contextValue = 'sciBrowserSolution';
    this.command = {
      command: 'sciBrowser.openSolutionBig',
      title: 'Open',
      arguments: [this]
    };
  }
}

export class SolutionsSummaryProvider implements vscode.TreeDataProvider<SolutionItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<SolutionItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private items: SolutionItem[] = [];

  setSolutions(solutions: Solution[]): void {
    this.items = solutions.map(s => new SolutionItem(s));
    this._onDidChangeTreeData.fire(undefined);
  }

  setVerified(id: string, verified: boolean): void {
    const item = this.items.find(i => i.solution.id === id);
    if (item) {
      item.solution.verified = verified;
      item.checkboxState = verified
        ? vscode.TreeItemCheckboxState.Checked
        : vscode.TreeItemCheckboxState.Unchecked;
      this._onDidChangeTreeData.fire(undefined);
    }
  }

  getItems(): SolutionItem[] {
    return this.items;
  }

  getTreeItem(element: SolutionItem): vscode.TreeItem {
    return element;
  }

  getChildren(): SolutionItem[] {
    return this.items;
  }
}

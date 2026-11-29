import * as vscode from 'vscode';
import { ProjectEntry } from './models';
import { truncateWords } from './utils';

export class ProjectItem extends vscode.TreeItem {
  constructor(public readonly project: ProjectEntry) {
    super(project.repo, vscode.TreeItemCollapsibleState.None);
    this.description = truncateWords(project.description, 8);
    this.checkboxState = project.active
      ? vscode.TreeItemCheckboxState.Checked
      : vscode.TreeItemCheckboxState.Unchecked;
    this.contextValue = 'sciBrowserProject';
  }
}

export class ProjectsProvider implements vscode.TreeDataProvider<ProjectItem> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<ProjectItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private items: ProjectItem[] = [];

  setProjects(projects: ProjectEntry[]): void {
    this.items = projects.map(p => new ProjectItem(p));
    this._onDidChangeTreeData.fire(undefined);
  }

  setActive(repo: string, active: boolean): void {
    const item = this.items.find(i => i.project.repo === repo);
    if (item) {
      item.project.active = active;
      item.checkboxState = active
        ? vscode.TreeItemCheckboxState.Checked
        : vscode.TreeItemCheckboxState.Unchecked;
      this._onDidChangeTreeData.fire(undefined);
    }
  }

  getProjects(): ProjectEntry[] {
    return this.items.map(i => i.project);
  }

  getTreeItem(element: ProjectItem): vscode.TreeItem {
    return element;
  }

  getChildren(): ProjectItem[] {
    return this.items;
  }
}

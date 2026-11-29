import * as vscode from 'vscode';

/**
 * Shared renderer for both the sidebar Details webviews and the "big pane"
 * editor-tab webview. Content is untrusted (GitHub issue text, Claude
 * output), so it's HTML-escaped even though scripts are disabled.
 */
export function renderDetailsHtml(title: string, body: string): string {
  const esc = (s: string): string =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  return `<!DOCTYPE html>
<html>
<body style="font-family: var(--vscode-font-family); padding: 4px 10px;">
${title ? `<h3>${esc(title)}</h3>` : ''}
<pre style="white-space: pre-wrap; font-family: var(--vscode-font-family);">${esc(body)}</pre>
</body>
</html>`;
}

/** Small details pane shown in the sidebar, under a Problems/Solutions list. */
export class DetailsViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private title = '';
  private body = '';

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: false };
    this.render();
  }

  show(title: string, body: string): void {
    this.title = title;
    this.body = body;
    this.render();
  }

  clear(): void {
    this.show('', 'Nothing selected.');
  }

  private render(): void {
    if (!this.view) {
      return;
    }
    this.view.webview.html = renderDetailsHtml(this.title, this.body);
  }
}

/** Opens a full-size editor-tab webview — the "big pane" view of an item. */
export function openBigDetailsPane(title: string, body: string): void {
  const panel = vscode.window.createWebviewPanel(
    'sciBrowserBigDetails',
    title,
    vscode.ViewColumn.Active,
    { enableScripts: false }
  );
  panel.webview.html = renderDetailsHtml(title, body);
}

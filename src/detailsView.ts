import * as vscode from 'vscode';

/**
 * Generic read-only details pane, reused for both Problem Details and
 * Solution Details. Content is untrusted (GitHub issue text, Claude output),
 * so it's HTML-escaped before being placed in the webview even though
 * scripts are disabled.
 */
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
    const esc = (s: string): string =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    this.view.webview.html = `<!DOCTYPE html>
<html>
<body style="font-family: var(--vscode-font-family); padding: 4px 10px;">
${this.title ? `<h3>${esc(this.title)}</h3>` : ''}
<pre style="white-space: pre-wrap; font-family: var(--vscode-font-family);">${esc(this.body)}</pre>
</body>
</html>`;
  }
}

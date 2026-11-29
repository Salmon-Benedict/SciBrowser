import * as vscode from 'vscode';
import { RepoSearchResult } from './models';

/**
 * Interactive "Search" pane for finding and adding new projects to the
 * allowlist. Scripts are enabled (needed for the search form), but the page
 * itself is static HTML/JS written here — no external or untrusted content
 * is ever executed as script; search results are inserted as escaped text.
 */
export class SearchViewProvider implements vscode.WebviewViewProvider {
  constructor(
    private readonly onSearch: (query: string) => Promise<RepoSearchResult[]>,
    private readonly onAdd: (result: RepoSearchResult) => Promise<void>,
    private readonly onOpen: (result: RepoSearchResult) => void
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this.html();

    webviewView.webview.onDidReceiveMessage(async (msg: { type: string; query?: string; result?: RepoSearchResult }) => {
      if (msg.type === 'search' && msg.query) {
        try {
          const results = await this.onSearch(msg.query);
          webviewView.webview.postMessage({ type: 'results', results });
        } catch (err) {
          webviewView.webview.postMessage({ type: 'error', message: String(err) });
        }
      } else if (msg.type === 'add' && msg.result) {
        try {
          await this.onAdd(msg.result);
          webviewView.webview.postMessage({ type: 'added', fullName: msg.result.fullName });
        } catch (err) {
          webviewView.webview.postMessage({ type: 'error', message: String(err) });
        }
      } else if (msg.type === 'open' && msg.result) {
        this.onOpen(msg.result);
      }
    });
  }

  private html(): string {
    return `<!DOCTYPE html>
<html>
<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
</head>
<body style="font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 4px 10px;">
  <input id="q" type="text" placeholder="Search GitHub repos…"
    style="width: 100%; box-sizing: border-box; margin-bottom: 6px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, var(--vscode-widget-border)); padding: 4px;" />
  <button id="go" style="background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 4px 10px; cursor: pointer;">Search</button>
  <div id="status" style="margin-top: 6px; opacity: 0.8;"></div>
  <div id="results"></div>
  <script>
  try {
    const vscodeApi = acquireVsCodeApi();
    const q = document.getElementById('q');
    const go = document.getElementById('go');
    const status = document.getElementById('status');
    const results = document.getElementById('results');

    function esc(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function search() {
      const query = q.value.trim();
      if (!query) { return; }
      status.textContent = 'Searching…';
      results.innerHTML = '';
      vscodeApi.postMessage({ type: 'search', query });
    }

    go.addEventListener('click', search);
    q.addEventListener('keydown', e => { if (e.key === 'Enter') { search(); } });

    window.addEventListener('message', event => {
      const msg = event.data;
      if (msg.type === 'results') {
        status.textContent = msg.results.length + ' scientific project(s) found. Click a row for the full description.';
        results.innerHTML = '';
        for (const r of msg.results) {
          const row = document.createElement('div');
          row.style.margin = '6px 0';
          row.style.borderBottom = '1px solid var(--vscode-widget-border)';
          row.style.paddingBottom = '6px';
          row.style.cursor = 'pointer';
          row.addEventListener('click', () => {
            vscodeApi.postMessage({ type: 'open', result: r });
          });

          const title = document.createElement('div');
          title.innerHTML = '<strong>' + esc(r.fullName) + '</strong> (' + Number(r.stars) + ' ★)';

          const desc = document.createElement('div');
          desc.style.opacity = '0.85';
          desc.textContent = r.note || r.description || '(no description)';

          const btn = document.createElement('button');
          btn.textContent = 'Add to project list';
          btn.addEventListener('click', e => {
            e.stopPropagation();
            btn.disabled = true;
            btn.textContent = 'Adding…';
            vscodeApi.postMessage({ type: 'add', result: r });
          });

          row.appendChild(title);
          row.appendChild(desc);
          row.appendChild(btn);
          results.appendChild(row);
        }
      } else if (msg.type === 'added') {
        status.textContent = 'Added ' + msg.fullName + '.';
      } else if (msg.type === 'error') {
        status.textContent = 'Error: ' + msg.message;
      }
    });

    status.textContent = 'Ready.';
  } catch (e) {
    document.body.innerHTML = '<div style="color: var(--vscode-errorForeground, red);">Sci Browser Search page failed to load: '
      + String(e && e.message ? e.message : e) + '</div>';
  }
  </script>
</body>
</html>`;
  }
}

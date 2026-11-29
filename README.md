# Sci Browser

VS Code extension that formalizes the manual workflow used for EternaFold,
testing-chaldene, and the SymPy meijerint dig: survey an open-source scientific
project's issues, triage difficulty, propose and verify a fix with Claude Code, and
open a PR — with the user gating every irreversible step.

Design history and decisions: see "Sci Browser — outline.txt" and
"Sci Browser — plan.md" in `~/Documents/CS2/Science projects/`.

## Build stage

**Phase 1+ (past MVP), working.** Six panes: Projects, Search, Problems, Problem
Details, Solutions, Solution Details.

Implemented:
- **Projects** pane: a persisted (`globalState`), checkbox-driven allowlist. Seeded
  with `sympy/sympy`. Toggling a checkbox includes/excludes that project's issues from
  the Problems pane. Inline trash icon removes a project.
- **Search** pane: interactive webview — search GitHub repos (`gh search repos`), get
  a short Claude-written fit note per result (`validateProject`), add to the allowlist.
- **Problems** pane: pulls open issues (`gh issue list`) from every active project,
  each with a Claude-assigned 1-5 difficulty score. Labels/descriptions are truncated
  to 5 words for scannability; full text is in Problem Details or the big-pane "Open"
  action.
- **Solutions** pane, scoped per-problem: candidates from three sources — Claude's own
  auto-batch, one more on request with optional steering, or the user's own write-up
  via a scratch doc. A checkbox per solution gates "Send to PR".
- Work on Solution: creates a git worktree + branch for the issue, opens an integrated
  terminal there, and starts a real interactive `claude` session scoped to that
  worktree (full tool access — this *is* a real Claude Code session).
- Send to PR: gated on the verification checkbox; pushes the branch and runs
  `gh pr create`.
- `gh`/`git`/`claude` are resolved by absolute path (`binResolver.ts`) rather than bare
  PATH lookup, since a GUI-launched VS Code doesn't inherit a login shell's PATH.

Design history: see "Sci Browser — outline.txt" and "Sci Browser — plan.md" in
`~/Documents/CS2/Science projects/` — both predate the Projects/Search panes and the
per-problem solutions scoping, so treat this README as the current source of truth
for what's actually built.

## Running it

```
npm install
npm run package
```

Produces an installable `sci-browser-<version>.vsix`. In VS Code: Extensions view →
"..." → "Install from VSIX...". Requires `gh` (authenticated) and `claude` to be
installed somewhere findable by `binResolver.ts` (PATH, or one of the common install
dirs it checks).

For dev-loop iteration instead: `npm run compile`, then F5 in VS Code (or Run → Start
Debugging) for an Extension Development Host.

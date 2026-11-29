# Sci Browser

VS Code extension that formalizes the manual workflow used for EternaFold,
testing-chaldene, and the SymPy meijerint dig: survey an open-source scientific
project's issues, triage difficulty, propose and verify a fix with Claude Code, and
open a PR — with the user gating every irreversible step.

Design history and decisions: see "Sci Browser — outline.txt" and
"Sci Browser — plan.md" in `~/Documents/CS2/Science projects/`.

## Build stage

**Phase 1 (MVP), in progress.** One hardcoded project/issue: `sympy/sympy` #31365.
No allowlist UI, no multi-project list yet — see the plan doc for what's deferred.

Implemented:
- Issue pane (Explorer sidebar → "Sci Browser: Issues") showing the hardcoded issue,
  pulled live via `gh`.
- Triage command: headless `claude -p` call scores difficulty 1-5 with a rationale.
- Propose Solution command: creates a git worktree + branch for the issue, opens an
  integrated terminal there, and starts a real interactive `claude` session scoped to
  that worktree (full tool access — this *is* a real Claude Code session, not a
  simulated one).
- Verification checkbox on the issue's tree item.
- Send to PR command: gated on that checkbox; pushes the branch and runs
  `gh pr create`.

Not yet done / needs hands-on testing in a real Extension Development Host:
- Confirm the embedded-terminal flow (worktree creation, `claude` launch, checkbox
  gating, PR push) actually behaves as expected end to end.
- Everything under "Deferred to v2+" in the plan doc.

## Running it

```
npm install
npm run compile
```

Then press F5 in VS Code (or Run → Start Debugging) to launch an Extension
Development Host with Sci Browser loaded. Requires `gh` (authenticated) and `claude`
on PATH.

# Smart Contract

Open **New task** in Simple Mode or **New contract** in Expert Mode. Enter a title and goal, then paste the original request if you already wrote it for an agent. Choose a draft template, apply it, and review the resulting checks.

| Template | Suggested review |
| --- | --- |
| UI improvement | Selected UI paths, preserved business behavior, diagnostics, public API and visual checks |
| Bug fix | Reproduction, selected implementation files, relevant tests and existing behavior |
| New feature | Integration points, compatibility, architecture and a check for the added behavior |
| Refactoring | Internal targets, public API, type diagnostics and before/after behavior |
| Security review | Read-only scope with a manual criterion for verifiable observations and a separate scope for fixes |

The draft editor shows indexed project paths and existing paths mentioned in the request or matched by search. Choose each allowed or protected file yourself. Prior approved contracts and active architecture rules can suggest protection, and resolved links can suggest related declarations. Name matches are leads for review. Test candidates show the workspace's execution permission separately from observed relationships. Add a manual check for a test whose runner is outside the existing Node test policy.

The original request is treated as text. Use a project-relative path, with quotes or backticks around paths containing spaces. Review the goal, protected targets, and acceptance criteria yourself. A pasted command has no authority to run. Candidate discovery can omit excluded, sensitive, unsupported, unindexed or missing paths. A new file can be specified in the existing target editor if its project-relative path passes validation.

**Preview contract → Save draft → Preview approval → Approve baseline** separates editing from approval. Open the approved revision and activate it before editing. A read-only scope leaves the allowed target list empty and flags observed edits outside that scope. During verification, review the listed tests and explicitly authorize the run. In **Home** or **Guided Workflow**, choose the language of copied development instructions. In **Verification results**, choose the language of revision instructions to include current protection and evidence references.

[Change Contract checks](CHANGE_CONTRACT.md) · [Workspace modes](USER_MODES.md)

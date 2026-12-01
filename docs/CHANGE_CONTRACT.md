# Change Contract

Change Contract compares the worktree with what the user approved before an edit. It tracks the permitted changes, protected targets, acceptance criteria, and evidence for each revision. The report informs the user's decision. External agents retain their existing OS file permissions.

## Create and approve a contract

1. Open a project in CodeMind Desktop. Select **Verification → Change Contract → New contract**, or start from a task in **Task Center**.
2. Enter the original request, goal, and assignee. Choose unrestricted changes or set a restricted list. Add protections and criteria. An optional template fills in a draft for review. Code Map and Impact Analysis can add a selected target to the draft.
3. Select **Preview contract → Save draft**. The preview flags a missing target, an overlap, or a coverage gap. It rejects invalid paths, unknown symbol IDs, and unapproved test files.
4. Select **Preview approval → Approve baseline → Activate contract**. Approval records the project fingerprint at the selected scope. If the inputs change before approval or activation, capture a fresh revision.
5. Change the code or let the assigned agent work. In its MCP session, use `get_active_contract`, then `get_contract_details` with the returned ID and revision.

File and directory targets use project-relative paths. A glob such as `src/ui/**` matches files below that directory. A package target uses the discovered package name and the nearest package boundary recorded by the index or manifest. A symbol target uses the exact indexed ID from Code Map. Symbol-only permission compares declaration spans and the surrounding file. Unsupported or unbounded declaration changes may require review. Protection takes precedence. A move checks both paths. The manifest includes scoped non-TypeScript files. See which generated, private, external, or skipped paths are outside the checked area in the coverage details.

## Run verification and decide

| Criterion | Evidence |
| --- | --- |
| File integrity | File presence, absence, or raw SHA-256 match |
| API | Selected signature or public declaration hashes from the indexed compiler. An empty public target list checks the baseline's scoped public declaration set. |
| Diagnostics | New built-in TypeScript errors or resolution of a specified diagnostic in the selected scope |
| Architecture | New or resolved Guardian violations under the approved policy, or new compiler-resolved static cycles |
| Tests | Listed Node test files, per-run approval, command, exit code, timeout, and test file hashes |
| Manual review | A user's recorded assessment and note for the current report |

**Validate contract** runs the static checks. To include tests, review the command and choose **Approve and run contract tests**. The tests are project code and execute with your local OS permissions. Use this action in a project you trust. CodeMind checks test file hashes against the approved baseline. An edited, missing, unapproved, skipped, or timed-out mandatory test cannot produce a verified result. Results observed during source changes become stale. A fresh new report is required after the source, index inputs, branch, approval, or analysis scope changes.

Inspect **Validation results**, then use **Review evidence** to view the recorded file, symbol, or Guardian finding. For a manual requirement, open **Record user review** and enter a judgment. The result can be accepted, sent back for revision, or accepted with a recorded exception. Acceptance with exception preserves the observed failure or open condition. Creating a revision places it in Draft and retains the previous definitions, evidence, and decisions in history.

**Preview export** shows what is included before downloading Markdown or JSON. The export uses relative paths and omits source bodies, raw Git patches and test output, and free-form agent and reviewer notes. A title or criterion can still contain private wording. Review the displayed payload before sharing it.

## Try the built-in demo

Open **Try Demo**, select **Change Contract**, and click **Prepare contract demo**. Preview, save, approve, and activate the supplied draft. Apply an allowed UI edit, an out-of-scope edit, a protected price edit, or an architecture violation and verify after each. Run the protected-price variant with approved tests to see the behavior check fail. **Repair demo changes** restores the allowed presentation edit and provides a clean recheck, with visual quality remaining for manual review. These are scripted edits in the managed Inventory demo copy. The original verification history is retained until the demo copy is reset.

[Evidence fields and provenance](EVIDENCE_MODEL.md) · [Validation results](0.6_VALIDATION.md) · [MCP setup](MCP_SETUP.md)
